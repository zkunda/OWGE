/**
 * AnimationResourceStore：管理 Skeleton Slab 分配与上传、AnimationClip Arena 分配、
 * 稀疏 glTF 动画重采样烘焙、Root Motion 剥离及外部动画 GLB 按需加载。
 */

import {
  SkeletonBoneMetaSchema,
  LocalBonePoseSchema,
  ClipMetaSchema,
} from '../rhi/StructSchema.js';
import { normalizeLogicalPath } from './VirtualFileSystem.js';
import { parseGLB } from './GLBParser.js';

const INVALID_ID = 0xFFFFFFFF;
const CLIP_BLOCK_ALIGN = 256;
const VALID_ROOT_MOTION_MODES = new Set(['NONE', 'XZ_ONLY', 'XZ_YAW', 'FULL_3D']);

export const ANIM_SIDECAR_SUFFIX = '.anim.json';

/**
 * 规范化动作同步标记列表（`at ∈ [0, 1)`，按 `at` 升序）。
 * @param {Array<{ at: number, name: string }> | null | undefined} rawList
 */
export function normalizeSyncMarkers(rawList) {
  if (!Array.isArray(rawList) || rawList.length === 0) return null;
  const out = [];
  for (let i = 0; i < rawList.length; i++) {
    const m = rawList[i];
    if (!m || typeof m.name !== 'string' || !m.name.trim()) continue;
    const rawAt = Number(m.at);
    if (!Number.isFinite(rawAt)) continue;
    let at = rawAt - Math.floor(rawAt);
    if (at < 0) at += 1.0;
    if (at >= 1.0 - 1e-6) at = 0;
    out.push({ at: Number(at.toFixed(4)), name: m.name.trim() });
  }
  if (out.length === 0) return null;
  out.sort((a, b) => a.at - b.at);
  return out;
}

/**
 * 规范化持续区间型事件轨（如 FootLocking 所需的 `FloorContact` Hold Event）。
 * 每项格式：`{ type: string, foot?: 'L' | 'R' | null, start: number, end: number }`（`start / end ∈ [0, 1]`，支持跨尾帧环绕 `start > end`）。
 * @param {Array<{ type: string, foot?: string | null, start: number, end: number }> | null | undefined} rawList
 */
export function normalizeHoldEvents(rawList) {
  if (!Array.isArray(rawList) || rawList.length === 0) return null;
  const out = [];
  for (let i = 0; i < rawList.length; i++) {
    const ev = rawList[i];
    if (!ev || typeof ev.type !== 'string' || !ev.type.trim()) continue;
    const s = Number(ev.start);
    const e = Number(ev.end);
    if (!Number.isFinite(s) || !Number.isFinite(e)) continue;
    const start = Math.max(0, Math.min(1, s));
    const end = Math.max(0, Math.min(1, e));
    const foot = typeof ev.foot === 'string' && ev.foot.trim() ? ev.foot.trim().toUpperCase() : null;
    out.push({ type: ev.type.trim(), foot, start, end });
  }
  return out.length > 0 ? out : null;
}

/**
 * 查询归一化相位 `phase ∈ [0, 1)` 是否落在指定 Hold Event 区间内（支持跨尾帧环绕）。
 */
export function isHoldEventActive(holdEvents, phase, type, foot = null) {
  if (!Array.isArray(holdEvents) || holdEvents.length === 0) return false;
  let p = Number(phase) || 0;
  p = p - Math.floor(p);
  if (p < 0) p += 1.0;
  const wantFoot = typeof foot === 'string' && foot.trim() ? foot.trim().toUpperCase() : null;
  for (let i = 0; i < holdEvents.length; i++) {
    const ev = holdEvents[i];
    if (ev.type !== type) continue;
    if (wantFoot !== null && ev.foot !== wantFoot) continue;
    if (ev.start <= ev.end) {
      if (p >= ev.start && p <= ev.end) return true;
    } else {
      if (p >= ev.start || p <= ev.end) return true;
    }
  }
  return false;
}

/**
 * 由 `.glb` / `.gltf` 逻辑路径推导同目录纯文本动画配置路径（如 `Move.glb` -> `Move.anim.json`）。
 * @param {string} glbPath
 */
export function getAnimSidecarPath(glbPath) {
  if (!glbPath || typeof glbPath !== 'string') return '';
  if (/\.(glb|gltf)$/i.test(glbPath)) {
    return glbPath.replace(/\.(glb|gltf)$/i, ANIM_SIDECAR_SUFFIX);
  }
  return `${glbPath}${ANIM_SIDECAR_SUFFIX}`;
}

/**
 * 若 `.glb` 同目录存在同名 `*.anim.json`（纯文本 AI/Git 友好侧车文件），
 * 自动读取并将其 `clips[clipName]` 合并覆写到对应动画的 `extras` 上。
 * @param {object | null} vfs
 * @param {string} glbLogicalPath
 * @param {Array<object>} animations
 */
export async function applyAnimSidecarExtras(vfs, glbLogicalPath, animations) {
  if (!vfs || !glbLogicalPath || !Array.isArray(animations) || animations.length === 0) {
    return 0;
  }
  const sidecarPath = normalizeLogicalPath(getAnimSidecarPath(glbLogicalPath));
  if (!sidecarPath || !await vfs.existsAsync(sidecarPath)) {
    return 0;
  }
  let doc = null;
  try {
    const text = await vfs.readText(sidecarPath);
    doc = JSON.parse(text);
  } catch (err) {
    if (typeof console !== 'undefined') {
      console.warn(`[AnimationResourceStore] Failed to parse sidecar "${sidecarPath}":`, err);
    }
    return 0;
  }
  const clipsMap = doc?.clips;
  if (!clipsMap || typeof clipsMap !== 'object') return 0;

  let applied = 0;
  for (let i = 0; i < animations.length; i++) {
    const anim = animations[i];
    if (!anim?.name) continue;
    const patch = clipsMap[anim.name];
    if (!patch || typeof patch !== 'object') continue;
    const prev = (anim.extras && typeof anim.extras === 'object') ? anim.extras : {};
    anim.extras = { ...prev, ...patch };
    applied++;
  }
  return applied;
}

/**
 * 连续内存池空闲块合并分配器（用于 sharedClipPosesBuffer 帧表显存管理）
 */
export class ClipPosePoolAllocator {
  constructor(initialPoses = 65536) {
    const cap = Math.max(CLIP_BLOCK_ALIGN, Math.ceil(initialPoses / CLIP_BLOCK_ALIGN) * CLIP_BLOCK_ALIGN);
    this.totalCapacityPoses = cap;
    this.allocatedPoses = 0;
    /** @type {Array<{ offset: number, count: number }>} 按 offset 升序维护 */
    this.freeBlocks = [{ offset: 0, count: cap }];
  }

  alloc(poseCount) {
    const aligned = Math.max(CLIP_BLOCK_ALIGN, Math.ceil(poseCount / CLIP_BLOCK_ALIGN) * CLIP_BLOCK_ALIGN);
    for (let i = 0; i < this.freeBlocks.length; i++) {
      const blk = this.freeBlocks[i];
      if (blk.count >= aligned) {
        const offset = blk.offset;
        blk.offset += aligned;
        blk.count -= aligned;
        if (blk.count === 0) this.freeBlocks.splice(i, 1);
        this.allocatedPoses += aligned;
        return { offset, alignedPoses: aligned, expanded: false };
      }
    }

    const prevCap = this.totalCapacityPoses;
    let nextCap = prevCap * 2;
    while (nextCap - prevCap < aligned) {
      nextCap *= 2;
    }
    this.totalCapacityPoses = nextCap;
    const tail = this.freeBlocks[this.freeBlocks.length - 1];
    if (tail && tail.offset + tail.count === prevCap) {
      tail.count += (nextCap - prevCap);
    } else {
      this.freeBlocks.push({ offset: prevCap, count: nextCap - prevCap });
    }

    const res = this.alloc(aligned);
    return { ...res, expanded: true };
  }

  free(offset, alignedPoses) {
    if (offset < 0 || alignedPoses <= 0) return;
    this.allocatedPoses = Math.max(0, this.allocatedPoses - alignedPoses);
    let insertIdx = 0;
    while (insertIdx < this.freeBlocks.length && this.freeBlocks[insertIdx].offset < offset) {
      insertIdx++;
    }
    this.freeBlocks.splice(insertIdx, 0, { offset, count: alignedPoses });
    if (insertIdx + 1 < this.freeBlocks.length) {
      const cur = this.freeBlocks[insertIdx];
      const next = this.freeBlocks[insertIdx + 1];
      if (cur.offset + cur.count === next.offset) {
        cur.count += next.count;
        this.freeBlocks.splice(insertIdx + 1, 1);
      }
    }
    if (insertIdx > 0) {
      const prev = this.freeBlocks[insertIdx - 1];
      const cur = this.freeBlocks[insertIdx];
      if (prev.offset + prev.count === cur.offset) {
        prev.count += cur.count;
        this.freeBlocks.splice(insertIdx, 1);
      }
    }
  }
}

function findKeyIndex(times, t) {
  const n = times.length;
  if (n <= 1 || t <= times[0]) return 0;
  if (t >= times[n - 1]) return n - 1;
  let lo = 0;
  let hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1;
    if (times[mid] <= t) lo = mid;
    else hi = mid;
  }
  return lo;
}

function slerpInto(out, outOff, values, off0, off1, alpha) {
  let ax = values[off0 + 0], ay = values[off0 + 1], az = values[off0 + 2], aw = values[off0 + 3];
  let bx = values[off1 + 0], by = values[off1 + 1], bz = values[off1 + 2], bw = values[off1 + 3];
  let dot = ax * bx + ay * by + az * bz + aw * bw;
  if (dot < 0) {
    dot = -dot;
    bx = -bx; by = -by; bz = -bz; bw = -bw;
  }
  let s0, s1;
  if (dot > 0.9995) {
    s0 = 1.0 - alpha;
    s1 = alpha;
  } else {
    const omega = Math.acos(Math.min(1.0, dot));
    const invSin = 1.0 / Math.sin(omega);
    s0 = Math.sin((1.0 - alpha) * omega) * invSin;
    s1 = Math.sin(alpha * omega) * invSin;
  }
  const rx = s0 * ax + s1 * bx;
  const ry = s0 * ay + s1 * by;
  const rz = s0 * az + s1 * bz;
  const rw = s0 * aw + s1 * bw;
  const invLen = 1.0 / (Math.hypot(rx, ry, rz, rw) || 1.0);
  out[outOff + 0] = rx * invLen;
  out[outOff + 1] = ry * invLen;
  out[outOff + 2] = rz * invLen;
  out[outOff + 3] = rw * invLen;
}

function resolveClipRootMotionConfig(glbAnim, skeleton, {
  rootMotionMode = null,
  rootBone = null,
  useGravity = undefined,
} = {}) {
  const rawCfg = glbAnim?.extras?.rootMotion ?? glbAnim?.userData?.rootMotion ?? null;

  let mode = 'NONE';
  if (rootMotionMode !== null && rootMotionMode !== undefined) {
    mode = VALID_ROOT_MOTION_MODES.has(rootMotionMode) ? rootMotionMode : 'NONE';
  } else if (rawCfg && typeof rawCfg === 'object') {
    if (rawCfg.enabled === false || rawCfg.usage === 'OFF') {
      mode = 'NONE';
    } else if (typeof rawCfg.mode === 'string' && VALID_ROOT_MOTION_MODES.has(rawCfg.mode)) {
      mode = rawCfg.mode;
    } else if (rawCfg.enabled === true) {
      mode = 'FULL_3D';
    }
  }

  let rootBoneIndex = 0;
  const boneSpec = (rootBone !== null && rootBone !== undefined) ? rootBone : rawCfg?.rootBone;
  if (typeof boneSpec === 'string' && skeleton?.jointNameMap) {
    const mapped = skeleton.jointNameMap.get(boneSpec);
    if (mapped !== undefined) rootBoneIndex = mapped;
  } else if (typeof boneSpec === 'number' && Number.isFinite(boneSpec)) {
    const idx = boneSpec | 0;
    if (idx >= 0 && idx < (skeleton?.boneCount || 0)) {
      rootBoneIndex = idx;
    }
  }

  const resolvedGravity = useGravity !== undefined
    ? Boolean(useGravity)
    : (rawCfg && rawCfg.useGravity !== undefined ? Boolean(rawCfg.useGravity) : true);

  const bakeRootRotToChildren = rawCfg && typeof rawCfg === 'object'
    ? Boolean(rawCfg.bakeRootRotToChildren)
    : false;

  return { mode, rootBoneIndex, useGravity: resolvedGravity, bakeRootRotToChildren };
}

function rotateVec3ByQuat(vx, vy, vz, qx, qy, qz, qw) {
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return [
    vx + qw * tx + (qy * tz - qz * ty),
    vy + qw * ty + (qz * tx - qx * tz),
    vz + qw * tz + (qx * ty - qy * tx),
  ];
}

function quatConjMul(ax, ay, az, aw, bx, by, bz, bw) {
  const iax = -ax, iay = -ay, iaz = -az, iaw = aw;
  const rx = iaw * bx + iax * bw + iay * bz - iaz * by;
  const ry = iaw * by - iax * bz + iay * bw + iaz * bx;
  const rz = iaw * bz + iax * by - iay * bx + iaz * bw;
  const rw = iaw * bw - iax * bx - iay * by - iaz * bz;
  const invLen = 1.0 / (Math.hypot(rx, ry, rz, rw) || 1.0);
  return [rx * invLen, ry * invLen, rz * invLen, rw * invLen];
}

function quatMulRaw(ax, ay, az, aw, bx, by, bz, bw) {
  const rx = aw * bx + ax * bw + ay * bz - az * by;
  const ry = aw * by - ax * bz + ay * bw + az * bx;
  const rz = aw * bz + ax * by - ay * bx + az * bw;
  const rw = aw * bw - ax * bx - ay * by - az * bz;
  const invLen = 1.0 / (Math.hypot(rx, ry, rz, rw) || 1.0);
  return [rx * invLen, ry * invLen, rz * invLen, rw * invLen];
}

function extractTwistY(qx, qy, qz, qw) {
  const len = Math.hypot(qy, qw);
  if (len < 1e-6) return [0, 0, 0, 1];
  return [0, qy / len, 0, qw / len];
}

export class AnimationResourceStore {
  /**
   * @param {import('./ResourceManager.js').ResourceManager} rm
   */
  constructor(rm) {
    this.rm = rm;
    /** @type {Map<number, object>} refCount === 0 且非 persistent 的空闲 Clip（Map 插入序即 LRU 顺序：队头最久未用） */
    this._lruIdleClips = new Map();
  }

  ensureSkeletonBuffer(capacityBones) {
    const rm = this.rm;
    const byteSize = capacityBones * SkeletonBoneMetaSchema.byteSize;
    if (rm.sharedSkeletonBuffer && rm._skeletonCpuMirror && rm._skeletonCpuMirror.byteLength >= byteSize) {
      return;
    }

    const nextMirror = new Uint8Array(byteSize);
    if (rm._skeletonCpuMirror) {
      nextMirror.set(rm._skeletonCpuMirror);
    }
    rm._skeletonCpuMirror = nextMirror;

    if (rm.sharedSkeletonBuffer) {
      rm._pendingDestroyResources.push(rm.sharedSkeletonBuffer);
    }
    const storageFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.STORAGE ? GPUBufferUsage.STORAGE : 128;
    const copyDstFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.COPY_DST ? GPUBufferUsage.COPY_DST : 8;
    rm.sharedSkeletonBuffer = rm.gpu.device.createBuffer({
      label: 'SharedSkeletonBuffer',
      size: byteSize,
      usage: storageFlag | copyDstFlag,
    });
    rm.gpu.device.queue.writeBuffer(rm.sharedSkeletonBuffer, 0, nextMirror);
    rm.gpuClipBufferVersion++;
  }

  ensureClipPosesBuffer(capacityPoses) {
    const rm = this.rm;
    if (rm.sharedClipPosesBuffer && rm._clipPosesCapacity >= capacityPoses) {
      return;
    }
    const { device } = rm.gpu;
    const prevBuf = rm.sharedClipPosesBuffer;
    const prevCap = rm._clipPosesCapacity;
    const storageFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.STORAGE ? GPUBufferUsage.STORAGE : 128;
    const copyDstFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.COPY_DST ? GPUBufferUsage.COPY_DST : 8;
    const copySrcFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.COPY_SRC ? GPUBufferUsage.COPY_SRC : 4;

    const nextBuf = device.createBuffer({
      label: 'SharedClipPosesArenaBuffer',
      size: capacityPoses * LocalBonePoseSchema.byteSize,
      usage: storageFlag | copyDstFlag | copySrcFlag,
    });
    if (prevBuf && prevCap > 0 && typeof device.createCommandEncoder === 'function') {
      const enc = device.createCommandEncoder({ label: 'GrowSharedClipPoses' });
      enc.copyBufferToBuffer(prevBuf, 0, nextBuf, 0, prevCap * LocalBonePoseSchema.byteSize);
      device.queue.submit([enc.finish()]);
      rm._pendingDestroyResources.push(prevBuf);
    }
    rm.sharedClipPosesBuffer = nextBuf;
    rm._clipPosesCapacity = capacityPoses;
    rm.gpuClipBufferVersion++;
  }

  ensureClipMetaBuffer(minClips) {
    const rm = this.rm;
    if (rm.sharedClipMetaBuffer && rm._clipMetaCapacity >= minClips) {
      return;
    }
    const { device } = rm.gpu;
    const prevBuf = rm.sharedClipMetaBuffer;
    const prevCap = rm._clipMetaCapacity;
    const nextCap = Math.max(64, prevCap > 0 ? prevCap * 2 : 64, minClips);
    const storageFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.STORAGE ? GPUBufferUsage.STORAGE : 128;
    const copyDstFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.COPY_DST ? GPUBufferUsage.COPY_DST : 8;
    const copySrcFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.COPY_SRC ? GPUBufferUsage.COPY_SRC : 4;

    const nextBuf = device.createBuffer({
      label: 'SharedClipMetaBuffer',
      size: nextCap * ClipMetaSchema.byteSize,
      usage: storageFlag | copyDstFlag | copySrcFlag,
    });
    if (prevBuf && prevCap > 0 && typeof device.createCommandEncoder === 'function') {
      const enc = device.createCommandEncoder({ label: 'GrowSharedClipMeta' });
      enc.copyBufferToBuffer(prevBuf, 0, nextBuf, 0, prevCap * ClipMetaSchema.byteSize);
      device.queue.submit([enc.finish()]);
      rm._pendingDestroyResources.push(prevBuf);
    }
    rm.sharedClipMetaBuffer = nextBuf;
    rm._clipMetaCapacity = nextCap;
    rm.gpuClipBufferVersion++;
  }

  /**
   * 注册跨场景共享的骨架资产（使用 PagedSlabAllocator 管理 sharedSkeletonBuffer，按 16 骨对齐）
   */
  registerSkeleton({
    key = null,
    label = 'Skeleton',
    parentIndices,
    restPos = null,
    restRot = null,
    restScale = null,
    inverseBindMatrices = null,
    jointNames = null,
    persistent = false,
  }) {
    const rm = this.rm;
    if (key) {
      const existing = rm._skeletonCache.get(key);
      if (existing && !existing.disposed) {
        return existing;
      }
    }

    const boneCount = parentIndices.length;
    const parents = new Uint32Array(boneCount);
    const depths = new Uint16Array(boneCount);
    let maxDepth = 0;

    for (let i = 0; i < boneCount; i++) {
      const p = parentIndices[i];
      const normalizedParent = (p === undefined || p === null || p < 0 || p === INVALID_ID) ? INVALID_ID : (p >>> 0);
      if (normalizedParent !== INVALID_ID && normalizedParent >= i) {
        throw new Error(`[ResourceManager] Skeleton "${label}" must be topologically sorted (parent ${normalizedParent} >= bone ${i})`);
      }
      parents[i] = normalizedParent;
      const d = normalizedParent === INVALID_ID ? 0 : depths[normalizedParent] + 1;
      depths[i] = d;
      if (d > maxDepth) maxDepth = d;
    }

    const rPos = new Float32Array(boneCount * 3);
    const rRot = new Float32Array(boneCount * 4);
    const rScale = new Float32Array(boneCount * 3);
    const ibm = new Float32Array(boneCount * 16);

    for (let i = 0; i < boneCount; i++) {
      if (restPos) {
        rPos[i * 3 + 0] = restPos[i * 3 + 0];
        rPos[i * 3 + 1] = restPos[i * 3 + 1];
        rPos[i * 3 + 2] = restPos[i * 3 + 2];
      }
      if (restRot) {
        rRot[i * 4 + 0] = restRot[i * 4 + 0];
        rRot[i * 4 + 1] = restRot[i * 4 + 1];
        rRot[i * 4 + 2] = restRot[i * 4 + 2];
        rRot[i * 4 + 3] = restRot[i * 4 + 3];
      } else {
        rRot[i * 4 + 3] = 1;
      }
      if (restScale) {
        rScale[i * 3 + 0] = restScale[i * 3 + 0];
        rScale[i * 3 + 1] = restScale[i * 3 + 1];
        rScale[i * 3 + 2] = restScale[i * 3 + 2];
      } else {
        rScale[i * 3 + 0] = 1;
        rScale[i * 3 + 1] = 1;
        rScale[i * 3 + 2] = 1;
      }
      if (inverseBindMatrices) {
        ibm.set(inverseBindMatrices.subarray(i * 16, i * 16 + 16), i * 16);
      } else {
        ibm[i * 16 + 0] = 1;
        ibm[i * 16 + 5] = 1;
        ibm[i * 16 + 10] = 1;
        ibm[i * 16 + 15] = 1;
      }
    }

    const alloc = rm.skeletonSlabAllocator.alloc(boneCount);
    this.ensureSkeletonBuffer(rm.skeletonSlabAllocator.totalCapacityBones);

    const staging = SkeletonBoneMetaSchema.createArray(boneCount);
    const fOff = SkeletonBoneMetaSchema.f32Offsets;
    const uOff = SkeletonBoneMetaSchema.u32Offsets;
    const strideF = SkeletonBoneMetaSchema.f32Length;
    for (let i = 0; i < boneCount; i++) {
      const base = i * strideF;
      staging.f32[base + fOff.restPos + 0] = rPos[i * 3 + 0];
      staging.f32[base + fOff.restPos + 1] = rPos[i * 3 + 1];
      staging.f32[base + fOff.restPos + 2] = rPos[i * 3 + 2];
      staging.u32[base + uOff.parentIndex] = parents[i];
      staging.f32[base + fOff.restRot + 0] = rRot[i * 4 + 0];
      staging.f32[base + fOff.restRot + 1] = rRot[i * 4 + 1];
      staging.f32[base + fOff.restRot + 2] = rRot[i * 4 + 2];
      staging.f32[base + fOff.restRot + 3] = rRot[i * 4 + 3];
      staging.f32[base + fOff.restScale + 0] = rScale[i * 3 + 0];
      staging.f32[base + fOff.restScale + 1] = rScale[i * 3 + 1];
      staging.f32[base + fOff.restScale + 2] = rScale[i * 3 + 2];
      staging.u32[base + uOff.depth] = depths[i];
      staging.f32.set(ibm.subarray(i * 16, i * 16 + 16), base + fOff.inverseBindMatrix);
    }

    const byteOffset = alloc.offset * SkeletonBoneMetaSchema.byteSize;
    const bytes = new Uint8Array(staging.buffer);
    rm._skeletonCpuMirror.set(bytes, byteOffset);
    rm.gpu.device.queue.writeBuffer(rm.sharedSkeletonBuffer, byteOffset, bytes);

    const jointNameMap = new Map();
    if (jointNames) {
      for (let i = 0; i < jointNames.length; i++) {
        if (jointNames[i]) jointNameMap.set(jointNames[i], i);
      }
    }

    const skeletonId = rm._freeSkeletonIds.length > 0 ? rm._freeSkeletonIds.pop() : rm.skeletons.length;
    const skel = {
      skeletonId,
      key,
      label,
      boneCount,
      alignedBoneCount: alloc.alignedCount,
      skeletonOffset: alloc.offset,
      parentIndices: parents,
      depths,
      maxDepth,
      restPos: rPos,
      restRot: rRot,
      restScale: rScale,
      inverseBindMatrices: ibm,
      jointNames: jointNames ? Array.from(jointNames) : null,
      jointNameMap,
      persistent,
      refCount: 0,
      disposed: false,
    };

    rm.skeletons[skeletonId] = skel;
    if (key) {
      rm._skeletonCache.set(key, skel);
    }
    return skel;
  }

  retainSkeleton(skelOrId) {
    const skel = typeof skelOrId === 'number' ? this.rm.skeletons[skelOrId] : skelOrId;
    if (skel && !skel.disposed) skel.refCount++;
    return skel;
  }

  releaseSkeleton(skelOrId, force = false) {
    const rm = this.rm;
    const skel = typeof skelOrId === 'number' ? rm.skeletons[skelOrId] : skelOrId;
    if (!skel || skel.disposed) return;
    skel.refCount = Math.max(0, skel.refCount - 1);
    if (force || (!skel.persistent && skel.refCount === 0)) {
      skel.disposed = true;
      if (skel.key && rm._skeletonCache.get(skel.key) === skel) {
        rm._skeletonCache.delete(skel.key);
      }
      rm.skeletons[skel.skeletonId] = null;
      rm._freeSkeletonIds.push(skel.skeletonId);
      rm.skeletonSlabAllocator.free(skel.skeletonOffset, skel.alignedBoneCount);
    }
  }

  /**
   * 将 glTF 稀疏动画定频重采样为密集 LocalBonePose 帧表并上传至 sharedClipPosesBuffer（支持 Root Motion 剥离）
   */
  registerAnimationClip({
    key = null,
    label = 'Clip',
    skeleton,
    glbAnim,
    sourceNodes = null,
    sampleRate = 30,
    loop = true,
    rootMotionMode = null,
    rootBone = null,
    useGravity = undefined,
    persistent = false,
  }) {
    const rm = this.rm;
    if (key) {
      const existing = rm._clipCache.get(key);
      if (existing && !existing.disposed) {
        this._lruIdleClips.delete(existing.clipId);
        return existing;
      }
    }

    const anim = (glbAnim?.lazy && typeof glbAnim.decode === 'function')
      ? glbAnim.decode()
      : glbAnim;
    // 确保运行期（如 *.anim.json 侧车或编辑器实时修改）覆写到 glbAnim.extras 的配置在 lazy 解码后仍生效
    if (anim && glbAnim && anim !== glbAnim && glbAnim.extras !== undefined) {
      anim.extras = glbAnim.extras;
    }
    const boneCount = skeleton.boneCount;
    const alignedBoneCount = Math.ceil(boneCount / 16) * 16;
    const rawDuration = anim && anim.duration > 0 ? anim.duration : 0;
    const rawScale = Number(
      anim?.extras?.durationScale ??
      glbAnim?.extras?.durationScale ??
      anim?.extras?.timeScale ??
      glbAnim?.extras?.timeScale ??
      1.0
    );
    const durationScale = Number.isFinite(rawScale) && rawScale > 1e-4 ? rawScale : 1.0;
    const duration = rawDuration * durationScale;
    const rate = Math.max(1, Number(sampleRate) || 30);
    const frameCount = duration > 1e-5 ? Math.max(2, Math.ceil(duration * rate) + 1) : 1;

    const rmCfg = resolveClipRootMotionConfig(anim ?? glbAnim, skeleton, {
      rootMotionMode,
      rootBone,
      useGravity,
    });
    const resolvedMode = rmCfg.mode;
    const rootBoneIndex = rmCfg.rootBoneIndex;
    const resolvedGravity = rmCfg.useGravity;

    const extNodes = sourceNodes ?? glbAnim?._sourceNodes ?? null;
    const jointNameMap = skeleton.jointNameMap;
    const nodeToJoint = skeleton.nodeToJoint;
    const channels = [];
    for (const ch of anim?.channels || []) {
      let boneIdx;
      if (extNodes && jointNameMap) {
        const nodeName = extNodes[ch.targetNode]?.name;
        if (nodeName) boneIdx = jointNameMap.get(nodeName);
      } else if (nodeToJoint) {
        boneIdx = nodeToJoint.get(ch.targetNode);
      }
      if (boneIdx === undefined || !ch.times || ch.times.length === 0) continue;
      if (ch.path !== 'translation' && ch.path !== 'rotation' && ch.path !== 'scale') continue;
      channels.push({
        boneIdx,
        path: ch.path,
        interp: ch.interpolation || 'LINEAR',
        times: ch.times,
        values: ch.values,
      });
    }

    const totalPoses = frameCount * alignedBoneCount;
    const poseFloats = LocalBonePoseSchema.f32Length;
    const poseData = new Float32Array(totalPoses * poseFloats);

    const hasRootMotion = resolvedMode !== 'NONE' && boneCount > 0;
    const shouldBakeRootRotToChildren = Boolean(rmCfg.bakeRootRotToChildren)
      && boneCount > 0
      && (resolvedMode === 'XZ_ONLY' || resolvedMode === 'NONE');
    const rootDirectChildren = [];
    if (shouldBakeRootRotToChildren && skeleton.parentIndices) {
      for (let b = 0; b < boneCount; b++) {
        if (b !== rootBoneIndex && skeleton.parentIndices[b] === rootBoneIndex) {
          rootDirectChildren.push(b);
        }
      }
    }
    const rootPosTrack = hasRootMotion ? new Float32Array(frameCount * 3) : null;
    const rootRotTrack = hasRootMotion ? new Float32Array(frameCount * 4) : null;
    let basePosX = 0, basePosY = 0, basePosZ = 0;
    let baseRotX = 0, baseRotY = 0, baseRotZ = 0, baseRotW = 1;

    const restPos = skeleton.restPos;
    const restRot = skeleton.restRot;
    const restScale = skeleton.restScale;

    for (let f = 0; f < frameCount; f++) {
      const tNorm = frameCount > 1 ? Math.min(duration, f / rate) : 0;
      const t = durationScale !== 1.0 ? Math.min(rawDuration, tNorm / durationScale) : tNorm;
      const frameBase = f * alignedBoneCount;

      for (let b = 0; b < boneCount; b++) {
        const dst = (frameBase + b) * poseFloats;
        poseData[dst + 0] = restPos[b * 3 + 0];
        poseData[dst + 1] = restPos[b * 3 + 1];
        poseData[dst + 2] = restPos[b * 3 + 2];
        poseData[dst + 3] = 0;
        poseData[dst + 4] = restRot[b * 4 + 0];
        poseData[dst + 5] = restRot[b * 4 + 1];
        poseData[dst + 6] = restRot[b * 4 + 2];
        poseData[dst + 7] = restRot[b * 4 + 3];
        poseData[dst + 8] = restScale[b * 3 + 0];
        poseData[dst + 9] = restScale[b * 3 + 1];
        poseData[dst + 10] = restScale[b * 3 + 2];
        poseData[dst + 11] = 0;
      }

      for (let c = 0; c < channels.length; c++) {
        const ch = channels[c];
        const times = ch.times;
        const values = ch.values;
        const n = times.length;
        const stride = ch.path === 'rotation' ? 4 : 3;
        const dstBase = (frameBase + ch.boneIdx) * poseFloats;
        const fieldOff = ch.path === 'translation' ? 0 : (ch.path === 'rotation' ? 4 : 8);

        if (n === 1 || t <= times[0]) {
          const sOff = ch.interp === 'CUBICSPLINE' ? stride : 0;
          for (let k = 0; k < stride; k++) poseData[dstBase + fieldOff + k] = values[sOff + k];
        } else if (t >= times[n - 1]) {
          const last = n - 1;
          const sOff = ch.interp === 'CUBICSPLINE' ? (last * 3 + 1) * stride : last * stride;
          for (let k = 0; k < stride; k++) poseData[dstBase + fieldOff + k] = values[sOff + k];
        } else {
          const k0 = findKeyIndex(times, t);
          const k1 = Math.min(k0 + 1, n - 1);
          if (ch.interp === 'STEP' || k0 === k1) {
            const sOff = k0 * stride;
            for (let k = 0; k < stride; k++) poseData[dstBase + fieldOff + k] = values[sOff + k];
          } else {
            const dt = times[k1] - times[k0];
            const u = dt > 1e-8 ? (t - times[k0]) / dt : 0;
            if (ch.interp === 'CUBICSPLINE') {
              const u2 = u * u, u3 = u2 * u;
              const h00 = 2 * u3 - 3 * u2 + 1;
              const h10 = u3 - 2 * u2 + u;
              const h01 = -2 * u3 + 3 * u2;
              const h11 = u3 - u2;
              const p0 = (k0 * 3 + 1) * stride;
              const b0 = (k0 * 3 + 2) * stride;
              const a1 = (k1 * 3 + 0) * stride;
              const p1 = (k1 * 3 + 1) * stride;
              for (let k = 0; k < stride; k++) {
                poseData[dstBase + fieldOff + k] =
                  h00 * values[p0 + k] + h10 * dt * values[b0 + k] + h01 * values[p1 + k] + h11 * dt * values[a1 + k];
              }
              if (stride === 4) {
                const len = Math.hypot(
                  poseData[dstBase + 4], poseData[dstBase + 5], poseData[dstBase + 6], poseData[dstBase + 7]
                ) || 1.0;
                poseData[dstBase + 4] /= len;
                poseData[dstBase + 5] /= len;
                poseData[dstBase + 6] /= len;
                poseData[dstBase + 7] /= len;
              }
            } else if (stride === 4) {
              slerpInto(poseData, dstBase + 4, values, k0 * 4, k1 * 4, u);
            } else {
              const o0 = k0 * 3, o1 = k1 * 3;
              poseData[dstBase + fieldOff + 0] = values[o0 + 0] + (values[o1 + 0] - values[o0 + 0]) * u;
              poseData[dstBase + fieldOff + 1] = values[o0 + 1] + (values[o1 + 1] - values[o0 + 1]) * u;
              poseData[dstBase + fieldOff + 2] = values[o0 + 2] + (values[o1 + 2] - values[o0 + 2]) * u;
            }
          }
        }
      }

      if (hasRootMotion || shouldBakeRootRotToChildren) {
        const rootDst = (frameBase + rootBoneIndex) * poseFloats;
        const rx = poseData[rootDst + 0];
        const ry = poseData[rootDst + 1];
        const rz = poseData[rootDst + 2];
        const qx = poseData[rootDst + 4];
        const qy = poseData[rootDst + 5];
        const qz = poseData[rootDst + 6];
        const qw = poseData[rootDst + 7];

        if (f === 0) {
          basePosX = rx;
          basePosY = ry;
          basePosZ = rz;
          const qLen = Math.hypot(qx, qy, qz, qw) || 1.0;
          baseRotX = qx / qLen;
          baseRotY = qy / qLen;
          baseRotZ = qz / qLen;
          baseRotW = qw / qLen;
        }

        if (hasRootMotion) {
          rootPosTrack[f * 3 + 0] = rx - basePosX;
          rootPosTrack[f * 3 + 1] = resolvedMode === 'FULL_3D' ? (ry - basePosY) : 0;
          rootPosTrack[f * 3 + 2] = rz - basePosZ;

          // 水平 XZ 已剥离交给胶囊体驱动，GPU 姿态统一归位到 restPos.xz（胶囊体中心），
          // 避免 frame0 带非零偏移（如 Move_Run_Ed_FootL 的 z=-0.1）在切入/过渡到 Wait 时产生前后漂移
          poseData[rootDst + 0] = restPos[rootBoneIndex * 3 + 0];
          poseData[rootDst + 2] = restPos[rootBoneIndex * 3 + 2];

          if (resolvedMode === 'FULL_3D') {
            const [rqx, rqy, rqz, rqw] = quatConjMul(baseRotX, baseRotY, baseRotZ, baseRotW, qx, qy, qz, qw);
            rootRotTrack[f * 4 + 0] = rqx;
            rootRotTrack[f * 4 + 1] = rqy;
            rootRotTrack[f * 4 + 2] = rqz;
            rootRotTrack[f * 4 + 3] = rqw;

            poseData[rootDst + 1] = basePosY;
            poseData[rootDst + 4] = baseRotX;
            poseData[rootDst + 5] = baseRotY;
            poseData[rootDst + 6] = baseRotZ;
            poseData[rootDst + 7] = baseRotW;
          } else if (resolvedMode === 'XZ_YAW') {
            const [rqx, rqy, rqz, rqw] = quatConjMul(baseRotX, baseRotY, baseRotZ, baseRotW, qx, qy, qz, qw);
            const [tyx, tyy, tyz, tyw] = extractTwistY(rqx, rqy, rqz, rqw);
            rootRotTrack[f * 4 + 0] = tyx;
            rootRotTrack[f * 4 + 1] = tyy;
            rootRotTrack[f * 4 + 2] = tyz;
            rootRotTrack[f * 4 + 3] = tyw;

            const [sx, sy, sz, sw] = quatConjMul(tyx, tyy, tyz, tyw, rqx, rqy, rqz, rqw);
            const [gx, gy, gz, gw] = quatMulRaw(baseRotX, baseRotY, baseRotZ, baseRotW, sx, sy, sz, sw);
            poseData[rootDst + 4] = gx;
            poseData[rootDst + 5] = gy;
            poseData[rootDst + 6] = gz;
            poseData[rootDst + 7] = gw;
          } else {
            rootRotTrack[f * 4 + 0] = 0;
            rootRotTrack[f * 4 + 1] = 0;
            rootRotTrack[f * 4 + 2] = 0;
            rootRotTrack[f * 4 + 3] = 1;
          }
        }

        if (shouldBakeRootRotToChildren && rootDirectChildren.length > 0) {
          const [dqx, dqy, dqz, dqw] = quatConjMul(baseRotX, baseRotY, baseRotZ, baseRotW, qx, qy, qz, qw);
          poseData[rootDst + 4] = baseRotX;
          poseData[rootDst + 5] = baseRotY;
          poseData[rootDst + 6] = baseRotZ;
          poseData[rootDst + 7] = baseRotW;

          for (let ci = 0; ci < rootDirectChildren.length; ci++) {
            const cDst = (frameBase + rootDirectChildren[ci]) * poseFloats;
            const [nx, ny, nz] = rotateVec3ByQuat(
              poseData[cDst + 0],
              poseData[cDst + 1],
              poseData[cDst + 2],
              dqx, dqy, dqz, dqw
            );
            poseData[cDst + 0] = nx;
            poseData[cDst + 1] = ny;
            poseData[cDst + 2] = nz;

            const [nrx, nry, nrz, nrw] = quatMulRaw(
              dqx, dqy, dqz, dqw,
              poseData[cDst + 4],
              poseData[cDst + 5],
              poseData[cDst + 6],
              poseData[cDst + 7]
            );
            poseData[cDst + 4] = nrx;
            poseData[cDst + 5] = nry;
            poseData[cDst + 6] = nrz;
            poseData[cDst + 7] = nrw;
          }
        }
      }
    }

    // 分配前若即将超出 LRU 预算，先淘汰最久未用的空闲 Clip 腾出连续空间
    const budget = rm.clipCacheBudgetPoses ?? 524288;
    if (rm.clipPosePool.allocatedPoses + totalPoses > budget && this._lruIdleClips.size > 0) {
      this.evictIdleClipsToBudget(Math.max(0, budget - totalPoses));
    }
    const alloc = rm.clipPosePool.alloc(totalPoses);
    this.ensureClipPosesBuffer(rm.clipPosePool.totalCapacityPoses);

    const clipId = rm._freeClipIds.length > 0 ? rm._freeClipIds.pop() : rm.animationClips.length;
    this.ensureClipMetaBuffer(clipId + 1);

    rm.gpu.device.queue.writeBuffer(
      rm.sharedClipPosesBuffer,
      alloc.offset * LocalBonePoseSchema.byteSize,
      poseData
    );

    const metaStaging = ClipMetaSchema.createArray(1);
    const mf = ClipMetaSchema.f32Offsets;
    const mu = ClipMetaSchema.u32Offsets;
    metaStaging.u32[mu.poseOffset] = alloc.offset;
    metaStaging.u32[mu.frameCount] = frameCount;
    metaStaging.u32[mu.alignedBoneCount] = alignedBoneCount;
    metaStaging.f32[mf.sampleRate] = rate;
    metaStaging.f32[mf.duration] = duration;
    metaStaging.u32[mu.flags] = loop ? 1 : 0;
    metaStaging.u32[mu.pad0] = 0;
    metaStaging.u32[mu.pad1] = 0;

    rm.gpu.device.queue.writeBuffer(
      rm.sharedClipMetaBuffer,
      clipId * ClipMetaSchema.byteSize,
      metaStaging.buffer
    );

    let rootRefSpeed = 0;
    let rootTotalDist = 0;
    let rootCumDist = null;
    if (hasRootMotion && rootPosTrack && frameCount >= 2 && duration > 1e-5) {
      rootCumDist = new Float32Array(frameCount);
      rootCumDist[0] = 0;
      let acc = 0;
      for (let f = 1; f < frameCount; f++) {
        const p0 = (f - 1) * 3;
        const p1 = f * 3;
        acc += Math.hypot(
          rootPosTrack[p1 + 0] - rootPosTrack[p0 + 0],
          rootPosTrack[p1 + 2] - rootPosTrack[p0 + 2]
        );
        rootCumDist[f] = acc;
      }
      rootTotalDist = acc;
      const endOff = (frameCount - 1) * 3;
      const chordDist = Math.hypot(rootPosTrack[endOff + 0], rootPosTrack[endOff + 2]);
      rootRefSpeed = Math.max(rootTotalDist, chordDist) / duration;
    }

    const syncMarkers = normalizeSyncMarkers(anim?.extras?.syncMarkers ?? glbAnim?.extras?.syncMarkers ?? null);
    const holdEvents = normalizeHoldEvents(anim?.extras?.holdEvents ?? glbAnim?.extras?.holdEvents ?? null);
    const ignoreRootMotion = Boolean(anim?.extras?.ignoreRootMotion ?? glbAnim?.extras?.ignoreRootMotion ?? false);

    const clip = {
      clipId,
      key,
      label: anim?.name || label,
      skeletonId: skeleton.skeletonId,
      boneCount,
      alignedBoneCount,
      poseOffset: alloc.offset,
      alignedPoses: alloc.alignedPoses,
      frameCount,
      sampleRate: rate,
      duration,
      durationScale,
      loop,
      syncMarkers,
      holdEvents,
      ignoreRootMotion,
      rootMotionTrack: hasRootMotion
        ? {
            mode: resolvedMode,
            rootBoneIndex,
            useGravity: resolvedGravity,
            sampleRate: rate,
            frameCount,
            duration,
            refSpeed: rootRefSpeed,
            totalDist: rootTotalDist,
            cumDist: rootCumDist,
            pos: rootPosTrack,
            rot: rootRotTrack,
          }
        : null,
      persistent,
      refCount: 0,
      disposed: false,
    };

    rm.animationClips[clipId] = clip;
    if (key) {
      rm._clipCache.set(key, clip);
    }
    return clip;
  }

  ensureGLBAnimationClip(glbAsset, animIndexOrName, {
    sampleRate = 30,
    loop = true,
    rootMotionMode = null,
    rootBone = null,
    useGravity = undefined,
    persistent = false,
  } = {}) {
    const rm = this.rm;
    const skeleton = glbAsset.skeletons?.[0];
    if (!skeleton || !glbAsset.animations || glbAsset.animations.length === 0) return null;

    let idx = -1;
    if (typeof animIndexOrName === 'string') {
      if (glbAsset.animationNameMap?.has(animIndexOrName)) {
        idx = glbAsset.animationNameMap.get(animIndexOrName);
      } else {
        idx = glbAsset.animations.findIndex((a) => a?.name === animIndexOrName);
      }
      if (idx < 0) return null;
    } else {
      idx = ((animIndexOrName | 0) % glbAsset.animations.length + glbAsset.animations.length) % glbAsset.animations.length;
    }

    const glbAnim = glbAsset.animations[idx];
    const rmCfg = resolveClipRootMotionConfig(glbAnim, skeleton, { rootMotionMode, rootBone, useGravity });
    const sourceKey = glbAnim?._sourcePath || glbAsset.path;
    const clipTag = glbAnim?._sourcePath ? `${glbAnim.name || idx}@${idx}` : `${idx}`;
    const key = `${sourceKey}#clip:${clipTag}:${sampleRate}:${loop ? 1 : 0}:${rmCfg.mode}:${rmCfg.rootBoneIndex}:${rmCfg.useGravity ? 1 : 0}:${rmCfg.bakeRootRotToChildren ? 1 : 0}`;
    const existing = rm._clipCache.get(key);
    if (existing && !existing.disposed) return existing;

    return this.registerAnimationClip({
      key,
      label: glbAnim?.name || `clip_${idx}`,
      skeleton,
      glbAnim,
      sourceNodes: glbAnim?._sourceNodes ?? null,
      sampleRate,
      loop,
      rootMotionMode: rmCfg.mode,
      rootBone: rmCfg.rootBoneIndex,
      useGravity: rmCfg.useGravity,
      persistent,
    });
  }

  async ensureGLBAnimationClipAsync(glbAsset, animIndexOrName, {
    sampleRate = 30,
    loop = true,
    rootMotionMode = null,
    rootBone = null,
    useGravity = undefined,
    persistent = false,
  } = {}) {
    if (!glbAsset?.skeletons?.[0]) return null;
    const clipOpts = { sampleRate, loop, rootMotionMode, rootBone, useGravity, persistent };

    if (typeof animIndexOrName === 'string') {
      if (glbAsset.animationNameMap?.has(animIndexOrName)) {
        return this.ensureGLBAnimationClip(glbAsset, animIndexOrName, clipOpts);
      }
    } else if (glbAsset.animations?.length > 0 && !glbAsset.externalAnimations) {
      return this.ensureGLBAnimationClip(glbAsset, animIndexOrName, clipOpts);
    }

    const ext = glbAsset.externalAnimations;
    if (!ext) {
      return this.ensureGLBAnimationClip(glbAsset, animIndexOrName, clipOpts);
    }

    let clipName = null;
    if (typeof animIndexOrName === 'string') {
      clipName = animIndexOrName;
    } else if (glbAsset.allAnimationNames?.length > 0) {
      const len = glbAsset.allAnimationNames.length;
      const idx = ((animIndexOrName | 0) % len + len) % len;
      clipName = glbAsset.allAnimationNames[idx];
    }

    if (!clipName) return null;
    if (glbAsset.animationNameMap?.has(clipName)) {
      return this.ensureGLBAnimationClip(glbAsset, clipName, clipOpts);
    }

    const extInfo = ext.clips.get(clipName);
    if (!extInfo) return null;

    await this.loadAnimationGLB(extInfo.path, glbAsset, { lazyAnimations: true });
    return this.ensureGLBAnimationClip(glbAsset, clipName, clipOpts);
  }

  async loadAnimationGLB(logicalPath, targetGlbAsset = null, {
    lazyAnimations = true,
    dedupeByName = true,
  } = {}) {
    const rm = this.rm;
    const normPath = normalizeLogicalPath(logicalPath);
    if (targetGlbAsset?._loadedAnimGlbPaths?.has(normPath)) {
      return {
        path: normPath,
        animations: [],
        startIndex: targetGlbAsset.animations.length,
        count: 0,
        totalAnimations: targetGlbAsset.animations.length,
        cached: true,
      };
    }

    const inflightKey = `${normPath}::${targetGlbAsset?.path ?? ''}`;
    const existingPromise = rm._pendingAnimGlbLoads.get(inflightKey);
    if (existingPromise) {
      return existingPromise;
    }

    const task = (async () => {
      const rawBuf = await rm.vfs.readAll(normPath);
      const parsed = parseGLB(rawBuf, { lazyAnimations });
      const sourceNodes = parsed.nodes || [];

      const taggedAnims = (parsed.animations || []).map((anim) => ({
        ...anim,
        _sourceNodes: sourceNodes,
        _sourcePath: normPath,
      }));
      await applyAnimSidecarExtras(rm.vfs, normPath, taggedAnims);

      if (targetGlbAsset && Array.isArray(targetGlbAsset.animations)) {
        if (!targetGlbAsset.animationNameMap) {
          targetGlbAsset.animationNameMap = new Map();
          for (let i = 0; i < targetGlbAsset.animations.length; i++) {
            const n = targetGlbAsset.animations[i]?.name;
            if (n && !targetGlbAsset.animationNameMap.has(n)) {
              targetGlbAsset.animationNameMap.set(n, i);
            }
          }
        }
        if (!targetGlbAsset._loadedAnimGlbPaths) {
          targetGlbAsset._loadedAnimGlbPaths = new Set();
        }
        const startIndex = targetGlbAsset.animations.length;
        const added = [];
        for (const anim of taggedAnims) {
          if (dedupeByName && anim.name && targetGlbAsset.animationNameMap.has(anim.name)) {
            continue;
          }
          const newIdx = targetGlbAsset.animations.length;
          targetGlbAsset.animations.push(anim);
          if (anim.name) {
            targetGlbAsset.animationNameMap.set(anim.name, newIdx);
            if (targetGlbAsset.allAnimationNames && !targetGlbAsset._allAnimNameSet?.has(anim.name)) {
              targetGlbAsset.allAnimationNames.push(anim.name);
              targetGlbAsset._allAnimNameSet?.add(anim.name);
            }
          }
          added.push(anim);
        }
        targetGlbAsset._loadedAnimGlbPaths.add(normPath);
        return {
          path: normPath,
          animations: added,
          startIndex,
          count: added.length,
          totalAnimations: targetGlbAsset.animations.length,
          cached: false,
        };
      }

      return {
        path: normPath,
        animations: taggedAnims,
        nodes: sourceNodes,
        startIndex: 0,
        count: taggedAnims.length,
        totalAnimations: taggedAnims.length,
        cached: false,
      };
    })();

    rm._pendingAnimGlbLoads.set(inflightKey, task);
    try {
      return await task;
    } finally {
      rm._pendingAnimGlbLoads.delete(inflightKey);
    }
  }

  ensureBoneMaskBuffer(capacityFloats = 64) {
    const rm = this.rm;
    const cap = Math.max(64, capacityFloats);
    if (rm.sharedBoneMaskBuffer && rm._boneMaskCpuMirror && rm._boneMaskCpuMirror.length >= cap) {
      return;
    }
    const nextCap = Math.max(cap, (rm._boneMaskCpuMirror?.length || 64) * 2);
    const nextMirror = new Float32Array(nextCap);
    nextMirror.fill(1.0);
    if (rm._boneMaskCpuMirror) {
      nextMirror.set(rm._boneMaskCpuMirror);
    }
    rm._boneMaskCpuMirror = nextMirror;

    if (rm.sharedBoneMaskBuffer) {
      rm._pendingDestroyResources.push(rm.sharedBoneMaskBuffer);
    }
    const storageFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.STORAGE ? GPUBufferUsage.STORAGE : 128;
    const copyDstFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.COPY_DST ? GPUBufferUsage.COPY_DST : 8;
    rm.sharedBoneMaskBuffer = rm.gpu.device.createBuffer({
      label: 'SharedBoneMaskBuffer',
      size: nextCap * 4,
      usage: storageFlag | copyDstFlag,
    });
    rm.gpu.device.queue.writeBuffer(rm.sharedBoneMaskBuffer, 0, nextMirror);
    rm.gpuClipBufferVersion++;
  }

  /**
   * 为骨架注册 0/1 骨骼遮罩（拓扑序线性扫描，支持 rootBone + includeChildren）。
   * 相同 (skeleton, rootBone, includeChildren) 自动去重复用显存偏移。
   * @param {object} skeleton
   * @param {{ rootBone: string | number, includeChildren?: boolean }} maskDef
   */
  registerBoneMask(skeleton, { rootBone, includeChildren = true } = {}) {
    const rm = this.rm;
    if (!skeleton || !skeleton.boneCount) {
      throw new Error('[AnimationResourceStore] registerBoneMask requires a valid skeleton.');
    }
    const rootIndex = typeof rootBone === 'number'
      ? (rootBone | 0)
      : (skeleton.jointNameMap?.get(rootBone) ?? -1);
    if (rootIndex < 0 || rootIndex >= skeleton.boneCount) {
      throw new Error(`[AnimationResourceStore] BoneMask rootBone "${rootBone}" not found in skeleton.`);
    }

    const cacheKey = `${skeleton.skeletonOffset ?? skeleton.skeletonId ?? 0}:${rootIndex}:${includeChildren ? 1 : 0}`;
    const cached = rm._boneMaskCache.get(cacheKey);
    if (cached) return cached;

    const boneCount = skeleton.boneCount;
    const alignedCount = Math.ceil(boneCount / 16) * 16;
    const weights = new Float32Array(alignedCount);
    const parentIndices = skeleton.parentIndices;
    weights[rootIndex] = 1.0;

    if (includeChildren && parentIndices) {
      // 骨架已按拓扑排序（parentIndex < boneIndex），一次顺序扫描即可标记全部子孙骨骼
      for (let b = rootIndex + 1; b < boneCount; b++) {
        const p = parentIndices[b];
        if (p !== undefined && p !== INVALID_ID && p >= 0 && weights[p] > 0.5) {
          weights[b] = 1.0;
        }
      }
    }

    const offset = rm._boneMaskCursor;
    rm._boneMaskCursor += alignedCount;
    this.ensureBoneMaskBuffer(rm._boneMaskCursor);
    rm._boneMaskCpuMirror.set(weights, offset);
    if (rm.sharedBoneMaskBuffer) {
      rm.gpu.device.queue.writeBuffer(rm.sharedBoneMaskBuffer, offset * 4, weights);
    }

    const entry = {
      offset,
      boneCount,
      alignedCount,
      rootBone,
      rootIndex,
      includeChildren: !!includeChildren,
      weights,
    };
    rm._boneMaskCache.set(cacheKey, entry);
    return entry;
  }

  _disposeClipImmediate(clip) {
    const rm = this.rm;
    if (!clip || clip.disposed) return;
    this._lruIdleClips.delete(clip.clipId);
    clip.disposed = true;
    if (clip.key && rm._clipCache.get(clip.key) === clip) {
      rm._clipCache.delete(clip.key);
    }
    rm.animationClips[clip.clipId] = null;
    rm._freeClipIds.push(clip.clipId);
    rm.clipPosePool.free(clip.poseOffset, clip.alignedPoses);
  }

  /**
   * 按 LRU 顺序淘汰 refCount === 0 的空闲 Clip，直至已分配姿态数 <= targetPoses。
   * @param {number} [targetPoses]
   * @returns {number} 实际淘汰的 Clip 数量
   */
  evictIdleClipsToBudget(targetPoses = this.rm.clipCacheBudgetPoses ?? 524288) {
    const rm = this.rm;
    let evicted = 0;
    while (rm.clipPosePool.allocatedPoses > targetPoses && this._lruIdleClips.size > 0) {
      const oldest = this._lruIdleClips.values().next().value;
      if (!oldest) break;
      this._lruIdleClips.delete(oldest.clipId);
      if (oldest.disposed || oldest.persistent || oldest.refCount > 0) continue;
      this._disposeClipImmediate(oldest);
      evicted++;
    }
    return evicted;
  }

  retainAnimationClip(clipOrId) {
    const clip = typeof clipOrId === 'number' ? this.rm.animationClips[clipOrId] : clipOrId;
    if (clip && !clip.disposed) {
      clip.refCount++;
      this._lruIdleClips.delete(clip.clipId);
    }
    return clip;
  }

  releaseAnimationClip(clipOrId, force = false) {
    const rm = this.rm;
    const clip = typeof clipOrId === 'number' ? rm.animationClips[clipOrId] : clipOrId;
    if (!clip || clip.disposed) return;
    clip.refCount = Math.max(0, clip.refCount - 1);
    if (force) {
      this._disposeClipImmediate(clip);
      return;
    }
    if (!clip.persistent && clip.refCount === 0) {
      // 放入 LRU 队尾（先删再插确保更新为最近使用），仅超出预算时才淘汰最久未用的空闲 Clip
      this._lruIdleClips.delete(clip.clipId);
      this._lruIdleClips.set(clip.clipId, clip);
      this.evictIdleClipsToBudget(rm.clipCacheBudgetPoses ?? 524288);
    }
  }
}
