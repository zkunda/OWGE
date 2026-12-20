/**
 * GPUAnimationSystem：基于 Compute Shader 的全 GPU 骨骼动画采样与层级 FK 系统（对齐 AnimationSystem.md）。
 *
 * 每帧在 Scene.encodeUpdate 中位于 PatchNodesCS 之后、TransformUpdate 之前执行：
 * 1. `cs_anim_sample`：骨骼级并行采样 Clip A / Clip B（淡入淡出混合）/ Layer Clip，写入 `localBonePoses[skinOffset + b]`
 * 2. `cs_anim_hierarchy`：1 Workgroup = 1 角色骨架，按拓扑深度逐层计算全局矩阵、可选回写 BoneSocket 至 SceneNode，
 *    最后乘 IBM 写出至 `scene.boneMatricesBuffer[skinOffset + b]`。
 */

import { INVALID_ID } from './LevelPageAllocator.js';
import {
  LocalBonePoseSchema,
  AnimInstanceSchema,
  BoneSocketSchema,
  SpringChainMetaSchema,
  SpringBoneMetaSchema,
  SpringBoneStateSchema,
} from '../rhi/StructSchema.js';
import {
  buildAnimSampleWGSL,
  buildAnimHierarchyWGSL,
  buildAnimSpringWGSL,
  buildAnimFinalizeWGSL,
} from '../shaders/compute/anim_compute.wgsl.js';

export const ANIM_FLAG_PLAYING = 1 << 0;
export const ANIM_FLAG_HAS_SPRING = 1 << 1;

/**
 * 将 `*.model.json` 中的 `springBoneChains` 编译为适合 GPU `cs_anim_spring` 消费的扁平链结构。
 * - 优先按 `boneName` 匹配，其次回退 `boneIndex`；
 * - 按深度升序处理，跳过被外层链覆盖的子根，保证并行 chain dispatch 零数据竞争；
 * - 每条链按 DFS 前序排列，确保父骨先于子骨积分与旋转。
 *
 * @param {object | null | undefined} skeleton
 * @param {Array<object> | null | undefined} rawChains
 */
export function compileSpringChainsForSkeleton(skeleton, rawChains) {
  if (!skeleton?.parentIndices || !Array.isArray(rawChains) || rawChains.length === 0) {
    return { chains: [], totalBones: 0, topologyKey: '' };
  }
  const parents = skeleton.parentIndices;
  const boneCount = skeleton.boneCount ?? parents.length;
  const depths = skeleton.depths || null;
  const restPos = skeleton.restPos || null;
  const jointNameMap = skeleton.jointNameMap || null;

  const children = Array.from({ length: boneCount }, () => []);
  for (let i = 0; i < boneCount; i++) {
    const p = parents[i];
    if (p == null || p < 0 || p === INVALID_ID || p >= boneCount || p === i) continue;
    children[p].push(i);
  }

  const getDepth = (i) => {
    if (depths) return depths[i] | 0;
    let d = 0;
    let cur = i;
    const guard = new Set();
    while (cur >= 0 && cur < boneCount && !guard.has(cur)) {
      guard.add(cur);
      const p = parents[cur];
      if (p == null || p < 0 || p === INVALID_ID || p >= boneCount || p === cur) break;
      d++;
      cur = p;
    }
    return d;
  };

  const candidates = [];
  const seenRoots = new Set();
  for (const raw of rawChains) {
    if (!raw || typeof raw !== 'object' || raw.enabled === false) continue;
    let rootIdx = -1;
    if (typeof raw.boneName === 'string' && jointNameMap?.has(raw.boneName)) {
      rootIdx = jointNameMap.get(raw.boneName);
    } else if (Number.isInteger(raw.boneIndex) && raw.boneIndex >= 0 && raw.boneIndex < boneCount) {
      rootIdx = raw.boneIndex;
    }
    if (rootIdx < 0 || rootIdx >= boneCount || seenRoots.has(rootIdx)) continue;
    seenRoots.add(rootIdx);
    candidates.push({ rootIdx, depth: getDepth(rootIdx), raw });
  }

  candidates.sort((a, b) => a.depth - b.depth || a.rootIdx - b.rootIdx);

  const covered = new Uint8Array(boneCount);
  const clamp = (v, min, max, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  };

  const chains = [];
  const keyParts = [];
  let totalBones = 0;

  for (const cand of candidates) {
    if (covered[cand.rootIdx]) continue;
    const raw = cand.raw;
    const weight = clamp(raw.weight, 0, 1, 1.0);
    const stiffness = clamp(raw.stiffness, 0, 1, 0.35);
    const drag = clamp(raw.drag, 0, 1, 0.25);
    const gravityScale = clamp(raw.gravityScale, -5, 5, 1.0);
    const windScale = clamp(raw.windScale, 0, 5, 0.5);
    const maxAngleDeg = clamp(raw.maxAngleDeg, 0, 180, 60);
    const maxAngleRad = (maxAngleDeg * Math.PI) / 180;
    const tailEndOffset = clamp(raw.tailEndOffset, 0, 2, 0.15);
    const radius = clamp(raw.radius, 0, 1, 0.05);

    const bones = [];
    const stack = [cand.rootIdx];
    while (stack.length > 0) {
      const b = stack.pop();
      if (covered[b]) continue;
      covered[b] = 1;
      const kids = children[b];
      const childBoneIndex = kids.length > 0 ? kids[0] : INVALID_ID;

      // 叶骨默认沿自身局部 restPos 方向延伸虚拟尾点（自动适配 +X/+Y/+Z 任意骨骼朝向）
      let tx = 0;
      let ty = -tailEndOffset;
      let tz = 0;
      if (childBoneIndex === INVALID_ID && restPos) {
        const rx = restPos[b * 3 + 0] || 0;
        const ry = restPos[b * 3 + 1] || 0;
        const rz = restPos[b * 3 + 2] || 0;
        const rLen = Math.hypot(rx, ry, rz);
        if (rLen > 1e-5) {
          tx = (rx / rLen) * tailEndOffset;
          ty = (ry / rLen) * tailEndOffset;
          tz = (rz / rLen) * tailEndOffset;
        }
      }

      bones.push({
        boneIndex: b,
        childBoneIndex,
        gravityScale,
        windScale,
        tailOffset: [tx, ty, tz],
        radius,
      });

      for (let k = kids.length - 1; k >= 0; k--) {
        stack.push(kids[k]);
      }
    }

    if (bones.length > 0) {
      chains.push({
        rootBoneIndex: cand.rootIdx,
        weight,
        stiffness,
        drag,
        maxAngleRad,
        bones,
      });
      keyParts.push(bones.map((b) => b.boneIndex).join(','));
      totalBones += bones.length;
    }
  }

  return {
    chains,
    totalBones,
    topologyKey: keyParts.join('|'),
  };
}

// === Root Motion 纯数学辅助（热路径零 GC） ===
const _rmTmpPos0 = new Float32Array(3);
const _rmTmpPos1 = new Float32Array(3);
const _rmTmpRot0 = new Float32Array(4);
const _rmTmpRot1 = new Float32Array(4);
const _rmTmpRotEnd = new Float32Array(4);
const _rmTmpQuat = new Float32Array(4);

function rmQuatMul(out, a, b) {
  const ax = a[0], ay = a[1], az = a[2], aw = a[3];
  const bx = b[0], by = b[1], bz = b[2], bw = b[3];
  const rx = aw * bx + ax * bw + ay * bz - az * by;
  const ry = aw * by - ax * bz + ay * bw + az * bx;
  const rz = aw * bz + ax * by - ay * bx + az * bw;
  const rw = aw * bw - ax * bx - ay * by - az * bz;
  const invLen = 1.0 / (Math.hypot(rx, ry, rz, rw) || 1.0);
  out[0] = rx * invLen;
  out[1] = ry * invLen;
  out[2] = rz * invLen;
  out[3] = rw * invLen;
}

function rmQuatConjMul(out, a, b) {
  const ax = -a[0], ay = -a[1], az = -a[2], aw = a[3];
  const bx = b[0], by = b[1], bz = b[2], bw = b[3];
  const rx = aw * bx + ax * bw + ay * bz - az * by;
  const ry = aw * by - ax * bz + ay * bw + az * bx;
  const rz = aw * bz + ax * by - ay * bx + az * bw;
  const rw = aw * bw - ax * bx - ay * by - az * bz;
  const invLen = 1.0 / (Math.hypot(rx, ry, rz, rw) || 1.0);
  out[0] = rx * invLen;
  out[1] = ry * invLen;
  out[2] = rz * invLen;
  out[3] = rw * invLen;
}

function rmQuatNlerp(out, a, b, w) {
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  if (a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw < 0) {
    bx = -bx; by = -by; bz = -bz; bw = -bw;
  }
  const rx = a[0] + (bx - a[0]) * w;
  const ry = a[1] + (by - a[1]) * w;
  const rz = a[2] + (bz - a[2]) * w;
  const rw = a[3] + (bw - a[3]) * w;
  const invLen = 1.0 / (Math.hypot(rx, ry, rz, rw) || 1.0);
  out[0] = rx * invLen;
  out[1] = ry * invLen;
  out[2] = rz * invLen;
  out[3] = rw * invLen;
}

function rmQuatRotateVec3(out, q, vx, vy, vz) {
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  out[0] = vx + qw * tx + (qy * tz - qz * ty);
  out[1] = vy + qw * ty + (qz * tx - qx * tz);
  out[2] = vz + qw * tz + (qx * ty - qy * tx);
}

function rmQuatConjRotateVec3(out, q, vx, vy, vz) {
  const qx = -q[0], qy = -q[1], qz = -q[2], qw = q[3];
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  out[0] = vx + qw * tx + (qy * tz - qz * ty);
  out[1] = vy + qw * ty + (qz * tx - qx * tz);
  out[2] = vz + qw * tz + (qx * ty - qy * tx);
}

function rmQuatToYaw(q) {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  return Math.atan2(2 * (w * y + x * z), 1 - 2 * (y * y + z * z));
}

function sampleRootTrackAt(track, tClamped, outPos, outRot) {
  const maxFrame = track.frameCount - 1;
  const fPos = tClamped * track.sampleRate;
  const f0 = Math.min(Math.max(0, Math.floor(fPos)), maxFrame);
  const f1 = Math.min(f0 + 1, maxFrame);
  const frac = Math.min(1, Math.max(0, fPos - f0));

  const pArr = track.pos;
  const rArr = track.rot;
  const p0 = f0 * 3;
  const r0 = f0 * 4;
  if (f0 === f1 || frac <= 1e-6) {
    outPos[0] = pArr[p0 + 0];
    outPos[1] = pArr[p0 + 1];
    outPos[2] = pArr[p0 + 2];
    outRot[0] = rArr[r0 + 0];
    outRot[1] = rArr[r0 + 1];
    outRot[2] = rArr[r0 + 2];
    outRot[3] = rArr[r0 + 3];
    return;
  }

  const p1 = f1 * 3;
  outPos[0] = pArr[p0 + 0] + (pArr[p1 + 0] - pArr[p0 + 0]) * frac;
  outPos[1] = pArr[p0 + 1] + (pArr[p1 + 1] - pArr[p0 + 1]) * frac;
  outPos[2] = pArr[p0 + 2] + (pArr[p1 + 2] - pArr[p0 + 2]) * frac;

  const r1 = f1 * 4;
  let bx = rArr[r1 + 0], by = rArr[r1 + 1], bz = rArr[r1 + 2], bw = rArr[r1 + 3];
  const ax = rArr[r0 + 0], ay = rArr[r0 + 1], az = rArr[r0 + 2], aw = rArr[r0 + 3];
  if (ax * bx + ay * by + az * bz + aw * bw < 0) {
    bx = -bx; by = -by; bz = -bz; bw = -bw;
  }
  const rx = ax + (bx - ax) * frac;
  const ry = ay + (by - ay) * frac;
  const rz = az + (bz - az) * frac;
  const rw = aw + (bw - aw) * frac;
  const invLen = 1.0 / (Math.hypot(rx, ry, rz, rw) || 1.0);
  outRot[0] = rx * invLen;
  outRot[1] = ry * invLen;
  outRot[2] = rz * invLen;
  outRot[3] = rw * invLen;
}

/**
 * 采样 [prevTime, currTime] 区间内的局部 Root Motion 增量（自动处理循环回绕与倒放）。
 * track 相对 frame0 存储，故 pos(0)=(0,0,0), rot(0)=(0,0,0,1)。
 */
function sampleRootTrackDelta(track, prevTime, currTime, loop, outPos, outRot) {
  outPos[0] = 0; outPos[1] = 0; outPos[2] = 0;
  outRot[0] = 0; outRot[1] = 0; outRot[2] = 0; outRot[3] = 1;
  if (!track || track.mode === 'NONE' || track.duration <= 1e-6 || track.frameCount <= 1) {
    return false;
  }

  const dur = track.duration;
  if (!loop) {
    const t0 = Math.min(dur, Math.max(0, prevTime));
    const t1 = Math.min(dur, Math.max(0, currTime));
    if (Math.abs(t1 - t0) <= 1e-7) return true;
    sampleRootTrackAt(track, t0, _rmTmpPos0, _rmTmpRot0);
    sampleRootTrackAt(track, t1, _rmTmpPos1, _rmTmpRot1);
    // track.pos 相对 frame0 存储，需左乘 conj(rot(t0)) 转到 t0 时刻局部坐标系，
    // 避免 XZ_YAW/FULL_3D 累加 rm.yaw 到节点朝向后再旋转位移时产生双重旋转（如 180° 转身向后退）
    rmQuatConjRotateVec3(
      outPos,
      _rmTmpRot0,
      _rmTmpPos1[0] - _rmTmpPos0[0],
      _rmTmpPos1[1] - _rmTmpPos0[1],
      _rmTmpPos1[2] - _rmTmpPos0[2]
    );
    rmQuatConjMul(outRot, _rmTmpRot0, _rmTmpRot1);
    return true;
  }

  const c0 = Math.floor(prevTime / dur);
  const c1 = Math.floor(currTime / dur);
  const cycles = c1 - c0;
  const t0 = prevTime - c0 * dur;
  const t1 = currTime - c1 * dur;

  sampleRootTrackAt(track, t0, _rmTmpPos0, _rmTmpRot0);
  sampleRootTrackAt(track, t1, _rmTmpPos1, _rmTmpRot1);

  if (cycles === 0) {
    rmQuatConjRotateVec3(
      outPos,
      _rmTmpRot0,
      _rmTmpPos1[0] - _rmTmpPos0[0],
      _rmTmpPos1[1] - _rmTmpPos0[1],
      _rmTmpPos1[2] - _rmTmpPos0[2]
    );
    rmQuatConjMul(outRot, _rmTmpRot0, _rmTmpRot1);
    return true;
  }

  const endIdx = track.frameCount - 1;
  const endPosX = track.pos[endIdx * 3 + 0];
  const endPosY = track.pos[endIdx * 3 + 1];
  const endPosZ = track.pos[endIdx * 3 + 2];
  rmQuatConjRotateVec3(
    outPos,
    _rmTmpRot0,
    (_rmTmpPos1[0] - _rmTmpPos0[0]) + cycles * endPosX,
    (_rmTmpPos1[1] - _rmTmpPos0[1]) + cycles * endPosY,
    (_rmTmpPos1[2] - _rmTmpPos0[2]) + cycles * endPosZ
  );

  // 跨循环边界旋转组合：conj(rot(t0)) * rot(dur)^cycles * rot(t1)
  _rmTmpRotEnd[0] = track.rot[endIdx * 4 + 0];
  _rmTmpRotEnd[1] = track.rot[endIdx * 4 + 1];
  _rmTmpRotEnd[2] = track.rot[endIdx * 4 + 2];
  _rmTmpRotEnd[3] = track.rot[endIdx * 4 + 3];
  if (cycles < 0) {
    _rmTmpRotEnd[0] = -_rmTmpRotEnd[0];
    _rmTmpRotEnd[1] = -_rmTmpRotEnd[1];
    _rmTmpRotEnd[2] = -_rmTmpRotEnd[2];
  }

  // outRot = conj(rot(t0))
  outRot[0] = -_rmTmpRot0[0];
  outRot[1] = -_rmTmpRot0[1];
  outRot[2] = -_rmTmpRot0[2];
  outRot[3] = _rmTmpRot0[3];
  const absCycles = Math.abs(cycles);
  for (let i = 0; i < absCycles; i++) {
    rmQuatMul(_rmTmpQuat, outRot, _rmTmpRotEnd);
    outRot.set(_rmTmpQuat);
  }
  rmQuatMul(_rmTmpQuat, outRot, _rmTmpRot1);
  outRot.set(_rmTmpQuat);
  return true;
}

/** @type {WeakMap<import('../rhi/GPUContext.js').GPUContext, Promise<object>>} */
const sharedAnimPipelineCache = new WeakMap();

async function getSharedAnimPipelines(gpu) {
  let promise = sharedAnimPipelineCache.get(gpu);
  if (promise) return promise;

  promise = (async () => {
    const { device } = gpu;
    const sampleMod = await gpu.createShaderModule('AnimSampleCS', buildAnimSampleWGSL());
    const hierMod = await gpu.createShaderModule('AnimHierarchyCS', buildAnimHierarchyWGSL());
    const springMod = await gpu.createShaderModule('AnimSpringCS', buildAnimSpringWGSL());
    const finMod = await gpu.createShaderModule('AnimFinalizeCS', buildAnimFinalizeWGSL());

    const sampleGroup0Layout = device.createBindGroupLayout({
      label: 'AnimSampleGroup0Layout',
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 6, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
      ],
    });

    const hierGroup0Layout = device.createBindGroupLayout({
      label: 'AnimHierarchyGroup0Layout',
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 6, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      ],
    });

    const samplePipeline = gpu.trackValidation('Create_AnimSamplePipeline', () =>
      device.createComputePipeline({
        label: 'AnimSamplePipeline',
        layout: device.createPipelineLayout({
          label: 'AnimSamplePipelineLayout',
          bindGroupLayouts: [sampleGroup0Layout],
        }),
        compute: { module: sampleMod, entryPoint: 'cs_anim_sample' },
      })
    );

    const hierarchyPipeline = gpu.trackValidation('Create_AnimHierarchyPipeline', () =>
      device.createComputePipeline({
        label: 'AnimHierarchyPipeline',
        layout: device.createPipelineLayout({
          label: 'AnimHierarchyPipelineLayout',
          bindGroupLayouts: [hierGroup0Layout],
        }),
        compute: { module: hierMod, entryPoint: 'cs_anim_hierarchy' },
      })
    );

    const springGroup0Layout = device.createBindGroupLayout({
      label: 'AnimSpringGroup0Layout',
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 6, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 7, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 8, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      ],
    });

    const finalizeGroup0Layout = device.createBindGroupLayout({
      label: 'AnimFinalizeGroup0Layout',
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      ],
    });

    const springPipeline = gpu.trackValidation('Create_AnimSpringPipeline', () =>
      device.createComputePipeline({
        label: 'AnimSpringPipeline',
        layout: device.createPipelineLayout({
          label: 'AnimSpringPipelineLayout',
          bindGroupLayouts: [springGroup0Layout],
        }),
        compute: { module: springMod, entryPoint: 'cs_anim_spring' },
      })
    );

    const finalizePipeline = gpu.trackValidation('Create_AnimFinalizePipeline', () =>
      device.createComputePipeline({
        label: 'AnimFinalizePipeline',
        layout: device.createPipelineLayout({
          label: 'AnimFinalizePipelineLayout',
          bindGroupLayouts: [finalizeGroup0Layout],
        }),
        compute: { module: finMod, entryPoint: 'cs_anim_finalize' },
      })
    );

    return {
      sampleGroup0Layout,
      hierGroup0Layout,
      springGroup0Layout,
      finalizeGroup0Layout,
      samplePipeline,
      hierarchyPipeline,
      springPipeline,
      finalizePipeline,
    };
  })();

  sharedAnimPipelineCache.set(gpu, promise);
  return promise;
}

export class GPUAnimInstance {
  constructor(system, {
    skeleton,
    nodeId = INVALID_ID,
    skinOffset,
    alignedBoneCount,
    ownsSkinSlot = true,
    clip = null,
    time = 0,
    speed = 1.0,
    loop = true,
    glbAsset = null,
    sampleRate = 30,
    rootMotionMode = null,
    rootBone = null,
  }) {
    this.system = system;
    this.scene = system.scene;
    this.skeleton = skeleton;
    this.nodeId = nodeId;
    this.rootNodeId = nodeId;
    this.skinOffset = skinOffset;
    this.alignedBoneCount = alignedBoneCount;
    this.boneCount = skeleton.boneCount;
    this.ownsSkinSlot = ownsSkinSlot;
    this.glbAsset = glbAsset;
    this.sampleRate = sampleRate;
    this.rootMotionMode = rootMotionMode;
    this.rootBone = rootBone;

    this.clipA = clip;
    this.clipATime = time;
    this.clipB = null;
    this.clipBTime = 0;
    this.blendWeight = 0;
    this.blendDuration = 0;
    this.blendElapsed = 0;

    this.layerClip = null;
    this.layerTime = 0;
    this.layerWeight = 0;
    this.layerMaskOffset = INVALID_ID;

    // 4 路 Base 混合槽（兼容原有 A/B 路径与 AnimSM 多路 BlendPlan）
    this._useBlendPlan = false;
    this._baseClipCount = clip ? 1 : 0;
    this._baseClips = [clip || null, null, null, null];
    this._baseClipTimes = new Float32Array([time, 0, 0, 0]);
    this._baseClipWeights = new Float32Array([clip ? 1 : 0, 0, 0, 0]);
    this._rmTmpSlotPos = new Float32Array(3);
    this._rmTmpSlotRot = new Float32Array([0, 0, 0, 1]);
    this._rmAccRot = new Float32Array([0, 0, 0, 1]);

    this.speed = speed;
    this.loop = loop;
    this.playing = true;
    this.disposed = false;
    this._gpuSlot = -1;
    this._clipRequestToken = 0;
    this._advancedThisFrame = false;

    this._springChains = [];
    this._springTotalBones = 0;
    this._springTopologyKey = '';
    this._springStateOffset = INVALID_ID;
    this._springStateCount = 0;
    this._springNeedsReset = false;

    this._rmPosA = new Float32Array(3);
    this._rmRotA = new Float32Array([0, 0, 0, 1]);
    this._rmPosB = new Float32Array(3);
    this._rmRotB = new Float32Array([0, 0, 0, 1]);
    this._rootMotionDelta = {
      pos: new Float32Array(3),
      rot: new Float32Array([0, 0, 0, 1]),
      yaw: 0,
      dt: 0,
      active: false,
      mode: 'NONE',
      useGravity: true,
    };

    if (this.clipA) {
      this.scene.resources?.retainAnimationClip?.(this.clipA);
    }
  }

  get currentClip() {
    return this.clipA;
  }

  /**
   * @param {object} nextClip
   * @param {{ time?: number, speed?: number, loop?: boolean, blendDuration?: number }} [options]
   */
  _applyClip(nextClip, { time = 0, speed, loop, blendDuration = 0 } = {}) {
    if (!nextClip || this.disposed) return null;
    this._useBlendPlan = false;
    this.scene.resources?.retainAnimationClip?.(nextClip);
    if (blendDuration > 1e-4 && this.clipA) {
      if (this.clipB) {
        this.scene.resources?.releaseAnimationClip?.(this.clipB);
      }
      this.clipB = nextClip;
      this.clipBTime = time;
      this.blendDuration = blendDuration;
      this.blendElapsed = 0;
      this.blendWeight = 0;
    } else {
      if (this.clipA) {
        this.scene.resources?.releaseAnimationClip?.(this.clipA);
      }
      if (this.clipB) {
        this.scene.resources?.releaseAnimationClip?.(this.clipB);
        this.clipB = null;
      }
      this.clipA = nextClip;
      this.clipATime = time;
      this.blendWeight = 0;
      this.blendDuration = 0;
    }

    if (speed !== undefined) this.speed = speed;
    if (loop !== undefined) this.loop = loop;
    return nextClip;
  }

  /**
   * @param {number | string | object} clipOrAnimIndex
   * @param {{ time?: number, speed?: number, loop?: boolean, blendDuration?: number, rootMotionMode?: string | null, rootBone?: string | number | null }} [options]
   */
  setClip(clipOrAnimIndex, {
    time = 0,
    speed,
    loop,
    blendDuration = 0,
    rootMotionMode = this.rootMotionMode,
    rootBone = this.rootBone,
  } = {}) {
    if (this.disposed) return null;
    this._clipRequestToken++;
    let nextClip = null;
    if ((typeof clipOrAnimIndex === 'number' || typeof clipOrAnimIndex === 'string') && this.glbAsset) {
      nextClip = this.scene.resources?.ensureGLBAnimationClip(this.glbAsset, clipOrAnimIndex, {
        sampleRate: this.sampleRate,
        loop: loop ?? this.loop,
        rootMotionMode,
        rootBone,
        persistent: false,
      });
    } else if (clipOrAnimIndex && typeof clipOrAnimIndex === 'object' && 'clipId' in clipOrAnimIndex) {
      nextClip = clipOrAnimIndex;
    }
    return this._applyClip(nextClip, { time, speed, loop, blendDuration });
  }

  /**
   * 异步切换动作：若目标动作尚未加载，自动查 `glbAsset.externalAnimations` 按需加载对应外部 `.glb` 后平滑切换。
   * 内置 `_clipRequestToken` 防止连续切动作时慢请求乱序覆盖新动作。
   * @param {number | string | object} clipOrAnimIndex
   * @param {{ time?: number, speed?: number, loop?: boolean, blendDuration?: number, rootMotionMode?: string | null, rootBone?: string | number | null }} [options]
   */
  async setClipAsync(clipOrAnimIndex, {
    time = 0,
    speed,
    loop,
    blendDuration = 0,
    rootMotionMode = this.rootMotionMode,
    rootBone = this.rootBone,
  } = {}) {
    if (this.disposed) return null;
    const token = ++this._clipRequestToken;

    let nextClip = null;
    if (clipOrAnimIndex && typeof clipOrAnimIndex === 'object' && 'clipId' in clipOrAnimIndex) {
      nextClip = clipOrAnimIndex;
    } else if ((typeof clipOrAnimIndex === 'number' || typeof clipOrAnimIndex === 'string') && this.glbAsset) {
      nextClip = await this.scene.resources?.ensureGLBAnimationClipAsync(this.glbAsset, clipOrAnimIndex, {
        sampleRate: this.sampleRate,
        loop: loop ?? this.loop,
        rootMotionMode,
        rootBone,
        persistent: false,
      });
    }

    if (this.disposed || token !== this._clipRequestToken || !nextClip) {
      return null;
    }
    return this._applyClip(nextClip, { time, speed, loop, blendDuration });
  }

  attachSocket(boneNameOrIndex, targetNodeId, { localPos = [0, 0, 0], localRot = [0, 0, 0, 1] } = {}) {
    const boneIndex = typeof boneNameOrIndex === 'number'
      ? boneNameOrIndex
      : (this.skeleton.jointNameMap?.get(boneNameOrIndex) ?? -1);
    if (boneIndex < 0 || boneIndex >= this.boneCount) {
      throw new Error(`[GPUAnimInstance] Invalid socket bone: ${boneNameOrIndex}`);
    }
    return this.system.addSocket({
      instance: this,
      boneIndex,
      targetNodeId,
      localOffsetPos: localPos,
      localOffsetRot: localRot,
    });
  }

  /**
   * 推进动画相位并提取本帧局部 Root Motion 增量（支持循环回绕与 A->B Crossfade 混合）。
   * 若在物理/KCC 更新前显式调用本方法，随后的 `GPUAnimationSystem.encodeCompute` 将自动复用本帧已推进的相位，避免重复步进与 1 帧错位。
   * @param {number} deltaSec
   */
  advance(deltaSec) {
    const rm = this._rootMotionDelta;
    rm.pos[0] = 0; rm.pos[1] = 0; rm.pos[2] = 0;
    rm.rot[0] = 0; rm.rot[1] = 0; rm.rot[2] = 0; rm.rot[3] = 1;
    rm.yaw = 0;
    rm.dt = deltaSec;
    rm.active = false;
    rm.mode = 'NONE';
    rm.useGravity = true;

    if (this.disposed) return rm;
    this._advancedThisFrame = true;

    if (!this.playing || deltaSec === 0) return rm;
    const dt = deltaSec * this.speed;
    const prevA = this.clipATime;
    const prevB = this.clipBTime;
    this.clipATime += dt;

    let w = 0;
    let finishBlend = false;
    if (this.clipB) {
      this.clipBTime += dt;
      this.blendElapsed += Math.abs(deltaSec);
      this.blendWeight = this.blendDuration > 1e-5
        ? Math.min(1.0, this.blendElapsed / this.blendDuration)
        : 1.0;
      w = this.blendWeight;
      if (this.blendWeight >= 1.0) {
        finishBlend = true;
      }
    }

    if (this.layerClip) {
      this.layerTime += dt;
    }

    // 采样并混合 Root Motion 局部增量（先在 clipA/clipB 各自轨内求增量，再按 blendWeight 混合，避免切动作尖峰）
    const trackA = this.clipA?.rootMotionTrack || null;
    const loopA = this.clipA ? (this.clipA.loop ?? this.loop) : this.loop;
    const hasA = sampleRootTrackDelta(trackA, prevA, this.clipATime, loopA, this._rmPosA, this._rmRotA);

    const trackB = this.clipB?.rootMotionTrack || null;
    const loopB = this.clipB ? (this.clipB.loop ?? this.loop) : this.loop;
    const hasB = this.clipB
      ? sampleRootTrackDelta(trackB, prevB, this.clipBTime, loopB, this._rmPosB, this._rmRotB)
      : false;

    if (hasA || hasB) {
      rm.active = true;
      if (this.clipB && w > 1e-4) {
        const aP = hasA ? this._rmPosA : [0, 0, 0];
        const bP = hasB ? this._rmPosB : [0, 0, 0];
        rm.pos[0] = aP[0] + (bP[0] - aP[0]) * w;
        rm.pos[1] = aP[1] + (bP[1] - aP[1]) * w;
        rm.pos[2] = aP[2] + (bP[2] - aP[2]) * w;

        const aR = hasA ? this._rmRotA : [0, 0, 0, 1];
        const bR = hasB ? this._rmRotB : [0, 0, 0, 1];
        rmQuatNlerp(rm.rot, aR, bR, w);

        const dominantTrack = (w >= 0.5 && trackB) ? trackB : (trackA || trackB);
        rm.mode = dominantTrack.mode;
        rm.useGravity = dominantTrack.useGravity;
      } else if (hasA) {
        rm.pos.set(this._rmPosA);
        rm.rot.set(this._rmRotA);
        rm.mode = trackA.mode;
        rm.useGravity = trackA.useGravity;
      }
      rm.yaw = rmQuatToYaw(rm.rot);
    }

    if (finishBlend) {
      this.scene.resources?.releaseAnimationClip?.(this.clipA);
      this.clipA = this.clipB;
      this.clipATime = this.clipBTime;
      this.clipB = null;
      this.blendWeight = 0;
      this.blendDuration = 0;
    }

    return rm;
  }

  /**
   * 由 `AnimSM` 每帧调用：直接写入扁平化后的 1~4 路 Base Clip 与 1 路 Masked Layer，
   * 并按相同权重在 CPU 端合成局部 Root Motion 增量，保证 GPU 采样与 CPU KCC 零脚滑同步。
   *
   * @param {{
   *   baseCount: number,
   *   baseClips: Array<object | null>,
   *   basePrevTimes: ArrayLike<number>,
   *   baseTimes: ArrayLike<number>,
   *   baseLoops: ArrayLike<boolean>,
   *   baseWeights: ArrayLike<number>,
   *   layerClip?: object | null,
   *   layerTime?: number,
   *   layerWeight?: number,
   *   layerMaskOffset?: number,
   * }} plan
   * @param {number} deltaSec
   */
  applyBlendPlan(plan, deltaSec) {
    const rm = this._rootMotionDelta;
    rm.pos[0] = 0; rm.pos[1] = 0; rm.pos[2] = 0;
    rm.rot[0] = 0; rm.rot[1] = 0; rm.rot[2] = 0; rm.rot[3] = 1;
    rm.yaw = 0;
    rm.dt = deltaSec;
    rm.active = false;
    rm.mode = 'NONE';
    rm.useGravity = true;

    if (this.disposed || !plan) return rm;
    this._useBlendPlan = true;
    this._advancedThisFrame = true;

    const res = this.scene?.resources;
    const nextCount = Math.min(4, Math.max(0, plan.baseCount | 0));

    // 先 retain 新槽位再 release 旧槽位，避免同 Clip 引用计数短暂归零
    for (let i = 0; i < nextCount; i++) {
      const c = plan.baseClips[i];
      if (c) res?.retainAnimationClip?.(c);
    }
    for (let i = 0; i < 4; i++) {
      if (this._baseClips[i]) {
        res?.releaseAnimationClip?.(this._baseClips[i]);
        this._baseClips[i] = null;
      }
    }
    this._baseClipCount = nextCount;
    for (let i = 0; i < 4; i++) {
      if (i < nextCount) {
        this._baseClips[i] = plan.baseClips[i] || null;
        this._baseClipTimes[i] = plan.baseTimes[i] || 0;
        this._baseClipWeights[i] = plan.baseWeights[i] || 0;
      } else {
        this._baseClipTimes[i] = 0;
        this._baseClipWeights[i] = 0;
      }
    }

    // Layer 通道引用计数更新
    const nextLayer = plan.layerClip || null;
    if (nextLayer !== this.layerClip) {
      if (nextLayer) res?.retainAnimationClip?.(nextLayer);
      if (this.layerClip) res?.releaseAnimationClip?.(this.layerClip);
      this.layerClip = nextLayer;
    }
    this.layerTime = plan.layerTime || 0;
    this.layerWeight = plan.layerWeight || 0;
    this.layerMaskOffset = plan.layerMaskOffset !== undefined && plan.layerMaskOffset !== null
      ? plan.layerMaskOffset
      : INVALID_ID;

    // 同步多路 CPU Root Motion 增量合成（支持 baseRMWeights 独立权重，用于屏蔽 Curve 等姿态层的 Root 位移）
    if (nextCount > 0 && deltaSec !== 0) {
      let accPx = 0, accPy = 0, accPz = 0;
      let accQx = 0, accQy = 0, accQz = 0, accQw = 0;
      let hasRefQ = false;
      let refQx = 0, refQy = 0, refQz = 0, refQw = 1;
      let hasAnyRM = false;
      let rmWSum = 0;
      let dominantW = -1;
      let dominantTrack = null;

      for (let i = 0; i < nextCount; i++) {
        const w = this._baseClipWeights[i];
        if (!(w > 1e-4)) continue;
        const rmW = plan.baseRMWeights ? plan.baseRMWeights[i] : w;
        if (!(rmW > 1e-4)) continue;
        const clip = this._baseClips[i];
        const track = clip?.rootMotionTrack || null;
        if (!track) continue;
        const loop = plan.baseLoops ? Boolean(plan.baseLoops[i]) : (clip?.loop ?? true);
        const prevT = plan.basePrevTimes ? plan.basePrevTimes[i] : this._baseClipTimes[i];
        const currT = this._baseClipTimes[i];
        const hit = sampleRootTrackDelta(track, prevT, currT, loop, this._rmTmpSlotPos, this._rmTmpSlotRot);
        if (!hit) continue;

        hasAnyRM = true;
        rmWSum += rmW;
        accPx += this._rmTmpSlotPos[0] * rmW;
        accPy += this._rmTmpSlotPos[1] * rmW;
        accPz += this._rmTmpSlotPos[2] * rmW;
        let qx = this._rmTmpSlotRot[0];
        let qy = this._rmTmpSlotRot[1];
        let qz = this._rmTmpSlotRot[2];
        let qw = this._rmTmpSlotRot[3];
        if (rmW > dominantW) {
          dominantW = rmW;
          dominantTrack = track;
        }
        if (!hasRefQ) {
          refQx = qx; refQy = qy; refQz = qz; refQw = qw;
          hasRefQ = true;
        } else if (refQx * qx + refQy * qy + refQz * qz + refQw * qw < 0) {
          qx = -qx; qy = -qy; qz = -qz; qw = -qw;
        }
        accQx += qx * rmW;
        accQy += qy * rmW;
        accQz += qz * rmW;
        accQw += qw * rmW;
      }

      if (hasAnyRM && dominantTrack && rmWSum > 1e-6) {
        const invRmW = 1.0 / rmWSum;
        rm.active = true;
        rm.pos[0] = accPx * invRmW;
        rm.pos[1] = accPy * invRmW;
        rm.pos[2] = accPz * invRmW;
        const qLen = Math.hypot(accQx, accQy, accQz, accQw);
        if (qLen > 1e-6) {
          rm.rot[0] = accQx / qLen;
          rm.rot[1] = accQy / qLen;
          rm.rot[2] = accQz / qLen;
          rm.rot[3] = accQw / qLen;
        }
        rm.mode = dominantTrack.mode;
        rm.useGravity = dominantTrack.useGravity;
        rm.yaw = rmQuatToYaw(rm.rot);
      }
    }

    return rm;
  }

  /**
   * 获取最近一次 `advance(dt)` 产出的局部 Root Motion 增量（只读复用对象，零 GC）。
   */
  getRootMotionDelta() {
    return this._rootMotionDelta;
  }

  /**
   * 将最近一次 `advance(dt)` 产出的局部 Root Motion 增量换算为世界空间瞬时速度（m/s），
   * 可直接传给 Crashcat KCC 的 `character.linearVelocity`。
   *
   * @param {Float32Array | number[]} [outVel] 输出速度 `[vx, vy, vz]`
   * @param {{ rot?: ArrayLike<number> | null, scale?: ArrayLike<number> | null, dt?: number | null }} [options]
   * @returns {boolean} 本帧是否有生效 Root Motion 并已写入 `outVel`
   */
  computeRootMotionVelocity(outVel = new Float32Array(3), { rot = null, scale = null, dt = null } = {}) {
    const rm = this._rootMotionDelta;
    const stepDt = dt !== null && dt !== undefined ? dt : rm.dt;
    if (!rm.active || !(stepDt > 1e-6)) {
      outVel[0] = 0;
      outVel[1] = 0;
      outVel[2] = 0;
      return false;
    }

    let sx = 1, sy = 1, sz = 1;
    if (scale) {
      sx = scale[0]; sy = scale[1]; sz = scale[2];
    } else if (this.rootNodeId !== INVALID_ID && this.scene?.localScale) {
      const p0 = this.rootNodeId * 3;
      sx = this.scene.localScale[p0 + 0];
      sy = this.scene.localScale[p0 + 1];
      sz = this.scene.localScale[p0 + 2];
    }

    let q = rot;
    if (!q && this.rootNodeId !== INVALID_ID && this.scene?.localRot) {
      const r0 = this.rootNodeId * 4;
      _rmTmpQuat[0] = this.scene.localRot[r0 + 0];
      _rmTmpQuat[1] = this.scene.localRot[r0 + 1];
      _rmTmpQuat[2] = this.scene.localRot[r0 + 2];
      _rmTmpQuat[3] = this.scene.localRot[r0 + 3];
      q = _rmTmpQuat;
    }

    const lx = rm.pos[0] * sx;
    const ly = rm.pos[1] * sy;
    const lz = rm.pos[2] * sz;
    if (q) {
      rmQuatRotateVec3(outVel, q, lx, ly, lz);
    } else {
      outVel[0] = lx;
      outVel[1] = ly;
      outVel[2] = lz;
    }

    const invDt = 1.0 / stepDt;
    outVel[0] *= invDt;
    outVel[1] *= invDt;
    outVel[2] *= invDt;
    return true;
  }

  /**
   * 配置或实时更新当前实例的 GPU SpringBone 物理链。
   * - 仅改动刚度/阻尼/重力/风力/角度等标量参数时保留现有动量（零抖动实时调参）；
   * - 拓扑变化时重新分配持久化状态槽并在首帧 reset。
   * @param {Array<object> | null | undefined} rawChains
   */
  setSpringBoneChains(rawChains) {
    if (this.disposed) return;
    const compiled = compileSpringChainsForSkeleton(this.skeleton, rawChains);
    const topologyChanged = compiled.topologyKey !== this._springTopologyKey;
    this._springChains = compiled.chains;
    this._springTotalBones = compiled.totalBones;
    this._springTopologyKey = compiled.topologyKey;

    if (topologyChanged) {
      if (this._springStateOffset !== INVALID_ID && this._springStateCount > 0) {
        this.system._freeSpringStateSlot(this._springStateOffset, this._springStateCount);
        this._springStateOffset = INVALID_ID;
        this._springStateCount = 0;
      }
      if (compiled.totalBones > 0) {
        this._springStateOffset = this.system._allocSpringStateSlot(compiled.totalBones);
        this._springStateCount = compiled.totalBones;
        this._springNeedsReset = true;
      }
    }
    this.system._springDataDirty = true;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (this._springStateOffset !== INVALID_ID && this._springStateCount > 0) {
      this.system._freeSpringStateSlot(this._springStateOffset, this._springStateCount);
      this._springStateOffset = INVALID_ID;
      this._springStateCount = 0;
    }
    this._springChains = [];
    this._springTotalBones = 0;
    this.system.removeInstance(this);
    if (this.clipA) {
      this.scene.resources?.releaseAnimationClip?.(this.clipA);
      this.clipA = null;
    }
    if (this.clipB) {
      this.scene.resources?.releaseAnimationClip?.(this.clipB);
      this.clipB = null;
    }
    for (let i = 0; i < 4; i++) {
      if (this._baseClips[i]) {
        this.scene.resources?.releaseAnimationClip?.(this._baseClips[i]);
        this._baseClips[i] = null;
      }
    }
    if (this.layerClip) {
      this.scene.resources?.releaseAnimationClip?.(this.layerClip);
      this.layerClip = null;
    }
    if (this.nodeId !== INVALID_ID) {
      this.scene.destroyNode(this.nodeId);
      this.nodeId = INVALID_ID;
      this.rootNodeId = INVALID_ID;
    }
    if (this.ownsSkinSlot && this.skinOffset !== INVALID_ID) {
      this.scene.freeSkinSlot(this.skinOffset, this.alignedBoneCount);
      this.skinOffset = INVALID_ID;
    }
    if (this.skeleton && this.scene.resources) {
      this.scene.resources.releaseSkeleton?.(this.skeleton);
    }
  }
}

export class GPUAnimationSystem {
  /**
   * @param {import('../rhi/GPUContext.js').GPUContext} gpu
   * @param {import('./Scene.js').Scene} scene
   */
  constructor(gpu, scene) {
    this.gpu = gpu;
    this.scene = scene;
    this.pipelines = null;

    /** @type {GPUAnimInstance[]} */
    this.instances = [];
    /** @type {Array<object>} */
    this.sockets = [];

    this.localBonePosesBuffer = null;
    this._localBonePosesCapacity = 0;

    this.instanceCapacity = 64;
    this.animInstancesStaging = AnimInstanceSchema.createArray(this.instanceCapacity);
    this.animInstancesBuffer = null;

    this.socketCapacity = 16;
    this.socketsStaging = BoneSocketSchema.createArray(this.socketCapacity);
    this.boneSocketsBuffer = null;

    this.sampleParamsBuffer = null;
    this.sampleParamsStaging = new Uint32Array(4);
    this.hierarchyParamsBuffer = null;
    this.hierarchyParamsStaging = new Uint32Array(4);

    this.sampleBindGroup = null;
    this.hierarchyBindGroup = null;
    this.springBindGroup = null;
    this.finalizeBindGroup = null;
    this._boundClipVersion = -1;
    this._boundBoneBuf = null;
    this._boundNodesBuf = null;

    this.springChainCapacity = 32;
    this.springChainsStaging = SpringChainMetaSchema.createArray(this.springChainCapacity);
    this.springChainsBuffer = null;

    this.springBoneCapacity = 256;
    this.springBonesStaging = SpringBoneMetaSchema.createArray(this.springBoneCapacity);
    this.springBonesBuffer = null;

    this.springStateCapacity = 256;
    this.springStatesBuffer = null;
    this._springStateNext = 0;
    this._springStateFree = [];
    this._pendingSpringStateCopy = null;

    this.springParamsBuffer = null;
    this.springParamsBufferRaw = new ArrayBuffer(48);
    this.springParamsU32 = new Uint32Array(this.springParamsBufferRaw);
    this.springParamsF32 = new Float32Array(this.springParamsBufferRaw);
    this.finalizeParamsBuffer = null;
    this.finalizeParamsStaging = new Uint32Array(4);
    this._hasActiveSpringsThisFrame = false;
    this._springDataDirty = true;
    this._springTotalChainsCache = 0;
  }

  async init() {
    const { device } = this.gpu;
    const storageFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.STORAGE ? GPUBufferUsage.STORAGE : 128;
    const copyDstFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.COPY_DST ? GPUBufferUsage.COPY_DST : 8;
    const uniformFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.UNIFORM ? GPUBufferUsage.UNIFORM : 64;

    this.pipelines = await getSharedAnimPipelines(this.gpu);

    this.sampleParamsBuffer = device.createBuffer({
      label: `${this.scene.name}_AnimSampleParams`,
      size: 16,
      usage: uniformFlag | copyDstFlag,
    });
    this.hierarchyParamsBuffer = device.createBuffer({
      label: `${this.scene.name}_AnimHierarchyParams`,
      size: 16,
      usage: uniformFlag | copyDstFlag,
    });
    this.animInstancesBuffer = device.createBuffer({
      label: `${this.scene.name}_AnimInstances`,
      size: this.instanceCapacity * AnimInstanceSchema.byteSize,
      usage: storageFlag | copyDstFlag,
    });
    this.boneSocketsBuffer = device.createBuffer({
      label: `${this.scene.name}_BoneSockets`,
      size: this.socketCapacity * BoneSocketSchema.byteSize,
      usage: storageFlag | copyDstFlag,
    });
    this.springChainsBuffer = device.createBuffer({
      label: `${this.scene.name}_SpringChains`,
      size: this.springChainCapacity * SpringChainMetaSchema.byteSize,
      usage: storageFlag | copyDstFlag,
    });
    this.springBonesBuffer = device.createBuffer({
      label: `${this.scene.name}_SpringBones`,
      size: this.springBoneCapacity * SpringBoneMetaSchema.byteSize,
      usage: storageFlag | copyDstFlag,
    });
    const copySrcFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.COPY_SRC ? GPUBufferUsage.COPY_SRC : 4;
    this.springStatesBuffer = device.createBuffer({
      label: `${this.scene.name}_SpringStates`,
      size: this.springStateCapacity * SpringBoneStateSchema.byteSize,
      usage: storageFlag | copyDstFlag | copySrcFlag,
    });
    this.springParamsBuffer = device.createBuffer({
      label: `${this.scene.name}_AnimSpringParams`,
      size: 48,
      usage: uniformFlag | copyDstFlag,
    });
    this.finalizeParamsBuffer = device.createBuffer({
      label: `${this.scene.name}_AnimFinalizeParams`,
      size: 16,
      usage: uniformFlag | copyDstFlag,
    });

    this._ensureLocalPosesCapacity(Math.max(256, this.scene._boneMatricesCapacity || 512));
  }

  _allocSpringStateSlot(count) {
    if (count <= 0) return INVALID_ID;
    for (let i = 0; i < this._springStateFree.length; i++) {
      const blk = this._springStateFree[i];
      if (blk.count >= count) {
        const offset = blk.offset;
        blk.offset += count;
        blk.count -= count;
        if (blk.count === 0) this._springStateFree.splice(i, 1);
        return offset;
      }
    }
    const offset = this._springStateNext;
    this._springStateNext += count;
    if (this._springStateNext > this.springStateCapacity) {
      this._growSpringStatesBuffer(Math.max(this.springStateCapacity * 2, this._springStateNext));
    }
    return offset;
  }

  _freeSpringStateSlot(offset, count) {
    if (offset === INVALID_ID || count <= 0) return;
    this._springStateFree.push({ offset, count });
  }

  _growSpringStatesBuffer(nextCap) {
    if (!this.gpu?.device || nextCap <= this.springStateCapacity) return;
    const { device } = this.gpu;
    const storageFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.STORAGE ? GPUBufferUsage.STORAGE : 128;
    const copyDstFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.COPY_DST ? GPUBufferUsage.COPY_DST : 8;
    const copySrcFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.COPY_SRC ? GPUBufferUsage.COPY_SRC : 4;
    const oldBuf = this.springStatesBuffer;
    const oldBytes = this.springStateCapacity * SpringBoneStateSchema.byteSize;
    this.springStateCapacity = nextCap;
    const nextBuf = device.createBuffer({
      label: `${this.scene.name}_SpringStates`,
      size: nextCap * SpringBoneStateSchema.byteSize,
      usage: storageFlag | copyDstFlag | copySrcFlag,
    });
    if (oldBuf && oldBytes > 0) {
      this._pendingSpringStateCopy = { src: oldBuf, dst: nextBuf, byteLength: oldBytes };
    }
    this.springStatesBuffer = nextBuf;
    this.springBindGroup = null;
  }

  _ensureLocalPosesCapacity(capacityBones) {
    if (this.localBonePosesBuffer && this._localBonePosesCapacity >= capacityBones) {
      return;
    }
    const { device } = this.gpu;
    const storageFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.STORAGE ? GPUBufferUsage.STORAGE : 128;
    const copyDstFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.COPY_DST ? GPUBufferUsage.COPY_DST : 8;
    if (this.localBonePosesBuffer) {
      this.scene.resources?._pendingDestroyResources?.push(this.localBonePosesBuffer);
    }
    this.localBonePosesBuffer = device.createBuffer({
      label: `${this.scene.name}_LocalBonePoses`,
      size: capacityBones * LocalBonePoseSchema.byteSize,
      usage: storageFlag | copyDstFlag,
    });
    this._localBonePosesCapacity = capacityBones;
    this.sampleBindGroup = null;
    this.hierarchyBindGroup = null;
    this.springBindGroup = null;
  }

  _rebuildBindGroups() {
    if (!this.pipelines) return;
    const res = this.scene.resources;
    if (!res?.sharedSkeletonBuffer || !res?.sharedClipMetaBuffer || !res?.sharedClipPosesBuffer) {
      return;
    }
    if (!res.sharedBoneMaskBuffer) {
      res._animStore?.ensureBoneMaskBuffer?.(64);
      if (!res.sharedBoneMaskBuffer) return;
    }
    if (!this.scene.boneMatricesBuffer || !this.scene.nodesBuffer) {
      return;
    }

    const { device } = this.gpu;
    this.sampleBindGroup = device.createBindGroup({
      label: `${this.scene.name}_AnimSampleBG`,
      layout: this.pipelines.sampleGroup0Layout,
      entries: [
        { binding: 0, resource: { buffer: this.sampleParamsBuffer } },
        { binding: 1, resource: { buffer: this.animInstancesBuffer } },
        { binding: 2, resource: { buffer: res.sharedClipMetaBuffer } },
        { binding: 3, resource: { buffer: res.sharedClipPosesBuffer } },
        { binding: 4, resource: { buffer: res.sharedSkeletonBuffer } },
        { binding: 5, resource: { buffer: this.localBonePosesBuffer } },
        { binding: 6, resource: { buffer: res.sharedBoneMaskBuffer } },
      ],
    });

    this.hierarchyBindGroup = device.createBindGroup({
      label: `${this.scene.name}_AnimHierarchyBG`,
      layout: this.pipelines.hierGroup0Layout,
      entries: [
        { binding: 0, resource: { buffer: this.hierarchyParamsBuffer } },
        { binding: 1, resource: { buffer: this.animInstancesBuffer } },
        { binding: 2, resource: { buffer: res.sharedSkeletonBuffer } },
        { binding: 3, resource: { buffer: this.localBonePosesBuffer } },
        { binding: 4, resource: { buffer: this.scene.boneMatricesBuffer } },
        { binding: 5, resource: { buffer: this.boneSocketsBuffer } },
        { binding: 6, resource: { buffer: this.scene.nodesBuffer } },
      ],
    });

    if (this.pipelines.springGroup0Layout && this.springChainsBuffer && this.springBonesBuffer && this.springStatesBuffer) {
      this.springBindGroup = device.createBindGroup({
        label: `${this.scene.name}_AnimSpringBG`,
        layout: this.pipelines.springGroup0Layout,
        entries: [
          { binding: 0, resource: { buffer: this.springParamsBuffer } },
          { binding: 1, resource: { buffer: this.animInstancesBuffer } },
          { binding: 2, resource: { buffer: res.sharedSkeletonBuffer } },
          { binding: 3, resource: { buffer: this.localBonePosesBuffer } },
          { binding: 4, resource: { buffer: this.scene.boneMatricesBuffer } },
          { binding: 5, resource: { buffer: this.scene.nodesBuffer } },
          { binding: 6, resource: { buffer: this.springChainsBuffer } },
          { binding: 7, resource: { buffer: this.springBonesBuffer } },
          { binding: 8, resource: { buffer: this.springStatesBuffer } },
        ],
      });
    }

    if (this.pipelines.finalizeGroup0Layout && this.finalizeParamsBuffer) {
      this.finalizeBindGroup = device.createBindGroup({
        label: `${this.scene.name}_AnimFinalizeBG`,
        layout: this.pipelines.finalizeGroup0Layout,
        entries: [
          { binding: 0, resource: { buffer: this.finalizeParamsBuffer } },
          { binding: 1, resource: { buffer: this.animInstancesBuffer } },
          { binding: 2, resource: { buffer: res.sharedSkeletonBuffer } },
          { binding: 3, resource: { buffer: this.scene.boneMatricesBuffer } },
          { binding: 4, resource: { buffer: this.boneSocketsBuffer } },
          { binding: 5, resource: { buffer: this.scene.nodesBuffer } },
        ],
      });
    }

    this._boundClipVersion = res.gpuClipBufferVersion;
    this._boundBoneBuf = this.scene.boneMatricesBuffer;
    this._boundNodesBuf = this.scene.nodesBuffer;
  }

  instantiateGLB(glbAsset, {
    pos = [0, 0, 0],
    rot = [0, 0, 0, 1],
    scale = [1, 1, 1],
    animIndex = 0,
    time = 0,
    speed = 1.0,
    loop = true,
    sampleRate = 30,
    rootMotionMode = null,
    rootBone = null,
    castShadow = true,
    fallbackMaterial = null,
  } = {}) {
    const skeleton = glbAsset.skeletons?.[0];
    if (!skeleton) {
      throw new Error(`[GPUAnimationSystem] GLB "${glbAsset.path}" has no skin/skeleton.`);
    }

    const res = this.scene.resources;
    res?.retainSkeleton?.(skeleton);
    const slot = this.scene.allocSkinSlot(skeleton.boneCount);
    this._ensureLocalPosesCapacity(this.scene._boneMatricesCapacity);

    const validMeshes = (glbAsset.meshes || []).filter((m) => m && (m.mesh || (m.primitives && m.primitives.length > 0)));
    let rootNodeId = INVALID_ID;

    const resolveMeshMaterials = (meshDef) => {
      if (Array.isArray(meshDef.materials) && meshDef.materials.length > 0) {
        return meshDef.materials.map((m) => m || fallbackMaterial).filter(Boolean);
      }
      return (meshDef.primitives || []).map((p) => p.material || fallbackMaterial).filter(Boolean);
    };

    if (validMeshes.length === 1 && validMeshes[0].mesh) {
      const meshDef = validMeshes[0];
      const mats = resolveMeshMaterials(meshDef);
      if (mats.length > 0) {
        rootNodeId = this.scene.createMeshNode({
          mesh: meshDef.mesh,
          materials: mats,
          pos,
          rot,
          scale,
          castShadow,
          skinOffset: meshDef.mesh.isSkinned ? slot.offset : INVALID_ID,
        });
      }
    } else {
      rootNodeId = this.scene.createNode({ pos, rot, scale });
      for (const meshDef of validMeshes) {
        if (meshDef.mesh) {
          const mats = resolveMeshMaterials(meshDef);
          if (mats.length === 0) continue;
          this.scene.createMeshNode({
            mesh: meshDef.mesh,
            materials: mats,
            parentId: rootNodeId,
            castShadow,
            skinOffset: meshDef.mesh.isSkinned ? slot.offset : INVALID_ID,
          });
        } else {
          for (const prim of meshDef.primitives || []) {
            const material = prim.material || fallbackMaterial;
            if (!material) continue;
            this.scene.createMeshNode({
              mesh: prim.mesh,
              material,
              parentId: rootNodeId,
              castShadow,
              skinOffset: prim.mesh.isSkinned ? slot.offset : INVALID_ID,
            });
          }
        }
      }
    }

    const clip = (glbAsset.animations?.length > 0 && animIndex >= 0)
      ? res.ensureGLBAnimationClip(glbAsset, animIndex, { sampleRate, loop, rootMotionMode, rootBone })
      : null;

    const inst = new GPUAnimInstance(this, {
      skeleton,
      nodeId: rootNodeId,
      skinOffset: slot.offset,
      alignedBoneCount: slot.alignedCount,
      ownsSkinSlot: true,
      clip,
      time,
      speed,
      loop,
      glbAsset,
      sampleRate,
      rootMotionMode,
      rootBone,
    });
    if (Array.isArray(glbAsset.modelConfig?.springBoneChains) && glbAsset.modelConfig.springBoneChains.length > 0) {
      inst.setSpringBoneChains(glbAsset.modelConfig.springBoneChains);
    }
    this.instances.push(inst);
    return inst;
  }

  removeInstance(inst) {
    const idx = this.instances.indexOf(inst);
    if (idx !== -1) {
      const last = this.instances[this.instances.length - 1];
      if (inst._springChains?.length > 0 || last?._springChains?.length > 0) {
        this._springDataDirty = true;
      }
      this.instances[idx] = last;
      this.instances.pop();
    }
    this.sockets = this.sockets.filter((s) => s.instance !== inst);
  }

  addSocket(socketDesc) {
    this.sockets.push(socketDesc);
    return socketDesc;
  }

  encodeCompute(encoder, deltaSec, profiler = null) {
    const count = this.instances.length;
    if (count === 0 || !this.pipelines) return;

    const { device } = this.gpu;
    const res = this.scene.resources;
    if (this.scene._boneMatricesCapacity > this._localBonePosesCapacity) {
      this._ensureLocalPosesCapacity(this.scene._boneMatricesCapacity);
    }

    if (count > this.instanceCapacity) {
      this.instanceCapacity = Math.max(this.instanceCapacity * 2, count);
      this.animInstancesStaging = AnimInstanceSchema.createArray(this.instanceCapacity);
      res?._pendingDestroyResources?.push(this.animInstancesBuffer);
      const storageFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.STORAGE ? GPUBufferUsage.STORAGE : 128;
      const copyDstFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.COPY_DST ? GPUBufferUsage.COPY_DST : 8;
      this.animInstancesBuffer = device.createBuffer({
        label: `${this.scene.name}_AnimInstances`,
        size: this.instanceCapacity * AnimInstanceSchema.byteSize,
        usage: storageFlag | copyDstFlag,
      });
      this.sampleBindGroup = null;
      this.hierarchyBindGroup = null;
      this.springBindGroup = null;
      this.finalizeBindGroup = null;
    }

    const sockCount = this.sockets.length;
    if (sockCount > this.socketCapacity) {
      this.socketCapacity = Math.max(this.socketCapacity * 2, sockCount);
      this.socketsStaging = BoneSocketSchema.createArray(this.socketCapacity);
      res?._pendingDestroyResources?.push(this.boneSocketsBuffer);
      const storageFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.STORAGE ? GPUBufferUsage.STORAGE : 128;
      const copyDstFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.COPY_DST ? GPUBufferUsage.COPY_DST : 8;
      this.boneSocketsBuffer = device.createBuffer({
        label: `${this.scene.name}_BoneSockets`,
        size: this.socketCapacity * BoneSocketSchema.byteSize,
        usage: storageFlag | copyDstFlag,
      });
      this.hierarchyBindGroup = null;
      this.finalizeBindGroup = null;
    }

    if (
      !this.sampleBindGroup ||
      !this.hierarchyBindGroup ||
      this._boundClipVersion !== res.gpuClipBufferVersion ||
      this._boundBoneBuf !== this.scene.boneMatricesBuffer ||
      this._boundNodesBuf !== this.scene.nodesBuffer
    ) {
      this._rebuildBindGroups();
    }
    if (!this.sampleBindGroup || !this.hierarchyBindGroup) return;

    const u32 = this.animInstancesStaging.u32;
    const f32 = this.animInstancesStaging.f32;
    const uOff = AnimInstanceSchema.u32Offsets;
    const fOff = AnimInstanceSchema.f32Offsets;
    const strideU = AnimInstanceSchema.u32Length;

    let maxBones = 0;
    let maxDepth = 0;
    let hasAnySpring = false;

    for (let i = 0; i < count; i++) {
      const inst = this.instances[i];
      if (inst._advancedThisFrame) {
        inst._advancedThisFrame = false;
      } else {
        inst.advance(deltaSec);
        inst._advancedThisFrame = false;
      }
      const hasSpring = inst._springChains.length > 0 && inst._springStateOffset !== INVALID_ID;
      if (hasSpring) hasAnySpring = true;
      if (inst._gpuSlot !== i) {
        inst._gpuSlot = i;
        if (hasSpring) this._springDataDirty = true;
      }
      if (inst._springNeedsReset && hasSpring) {
        this._springDataDirty = true;
      }

      if (inst.boneCount > maxBones) maxBones = inst.boneCount;
      if (inst.skeleton.maxDepth > maxDepth) maxDepth = inst.skeleton.maxDepth;

      const base = i * strideU;
      u32[base + uOff.nodeId] = inst.nodeId;
      u32[base + uOff.skeletonOffset] = inst.skeleton.skeletonOffset;
      u32[base + uOff.skinOffset] = inst.skinOffset;
      u32[base + uOff.flags] = (inst.playing ? ANIM_FLAG_PLAYING : 0) | (hasSpring ? ANIM_FLAG_HAS_SPRING : 0);

      u32[base + uOff.boneCount] = inst.boneCount;
      u32[base + uOff.maxDepth] = inst.skeleton.maxDepth;
      u32[base + uOff.pad0] = 0;

      const idOff = base + uOff.clipIds;
      const tOff = base + fOff.clipTimes;
      const wOff = base + fOff.clipWeights;

      if (inst._useBlendPlan) {
        u32[base + uOff.baseClipCount] = inst._baseClipCount;
        for (let k = 0; k < 4; k++) {
          const c = k < inst._baseClipCount ? inst._baseClips[k] : null;
          u32[idOff + k] = c ? c.clipId : INVALID_ID;
          f32[tOff + k] = inst._baseClipTimes[k];
          f32[wOff + k] = inst._baseClipWeights[k];
        }
      } else {
        const hasA = inst.clipA != null;
        const hasB = inst.clipB != null && inst.blendWeight > 1e-4;
        const bCount = hasA ? (hasB ? 2 : 1) : 0;
        u32[base + uOff.baseClipCount] = bCount;
        u32[idOff + 0] = hasA ? inst.clipA.clipId : INVALID_ID;
        u32[idOff + 1] = hasB ? inst.clipB.clipId : INVALID_ID;
        u32[idOff + 2] = INVALID_ID;
        u32[idOff + 3] = INVALID_ID;
        f32[tOff + 0] = inst.clipATime;
        f32[tOff + 1] = inst.clipBTime;
        f32[tOff + 2] = 0;
        f32[tOff + 3] = 0;
        f32[wOff + 0] = hasB ? (1.0 - inst.blendWeight) : (hasA ? 1.0 : 0.0);
        f32[wOff + 1] = hasB ? inst.blendWeight : 0.0;
        f32[wOff + 2] = 0;
        f32[wOff + 3] = 0;
      }

      u32[base + uOff.layerClipId] = inst.layerClip ? inst.layerClip.clipId : INVALID_ID;
      f32[base + fOff.layerTime] = inst.layerTime;
      f32[base + fOff.layerWeight] = inst.layerWeight;
      u32[base + uOff.layerMaskOffset] = inst.layerMaskOffset ?? INVALID_ID;
    }

    device.queue.writeBuffer(
      this.animInstancesBuffer,
      0,
      this.animInstancesStaging.buffer,
      0,
      count * AnimInstanceSchema.byteSize
    );

    if (sockCount > 0) {
      const su = this.socketsStaging.u32;
      const sf = this.socketsStaging.f32;
      const suOff = BoneSocketSchema.u32Offsets;
      const sfOff = BoneSocketSchema.f32Offsets;
      const sStride = BoneSocketSchema.u32Length;
      for (let s = 0; s < sockCount; s++) {
        const sock = this.sockets[s];
        const base = s * sStride;
        su[base + suOff.animIdx] = sock.instance?._gpuSlot ?? INVALID_ID;
        su[base + suOff.boneIndex] = sock.boneIndex;
        su[base + suOff.targetNodeId] = sock.targetNodeId;
        su[base + suOff.pad0] = 0;
        sf.set(sock.localOffsetPos, base + sfOff.localOffsetPos);
        sf[base + sfOff.pad1] = 0;
        sf.set(sock.localOffsetRot, base + sfOff.localOffsetRot);
      }
      device.queue.writeBuffer(
        this.boneSocketsBuffer,
        0,
        this.socketsStaging.buffer,
        0,
        sockCount * BoneSocketSchema.byteSize
      );
    }

    this.sampleParamsStaging[0] = count;
    device.queue.writeBuffer(this.sampleParamsBuffer, 0, this.sampleParamsStaging);

    this.hierarchyParamsStaging[0] = count;
    this.hierarchyParamsStaging[1] = sockCount;
    this.hierarchyParamsStaging[2] = maxDepth;
    this.hierarchyParamsStaging[3] = 0;
    device.queue.writeBuffer(this.hierarchyParamsBuffer, 0, this.hierarchyParamsStaging);

    // 1. AnimSampleCS：骨骼级并行采样
    const samplePass = encoder.beginComputePass({ timestampWrites: profiler?.timestamp('Anim sample'), label: `${this.scene.name}_AnimSampleCS` });
    samplePass.setPipeline(this.pipelines.samplePipeline);
    samplePass.setBindGroup(0, this.sampleBindGroup);
    samplePass.dispatchWorkgroups(Math.max(1, Math.ceil(maxBones / 64)), count, 1);
    samplePass.end();

    this._hasActiveSpringsThisFrame = hasAnySpring;

    // 2. AnimHierarchyCS：1 Workgroup = 1 角色骨架逐层 FK + BoneSocket + IBM（含 SpringBone 实例延后终化）
    const hierPass = encoder.beginComputePass({ timestampWrites: profiler?.timestamp('Anim FK'), label: `${this.scene.name}_AnimHierarchyCS` });
    hierPass.setPipeline(this.pipelines.hierarchyPipeline);
    hierPass.setBindGroup(0, this.hierarchyBindGroup);
    hierPass.dispatchWorkgroups(count, 1, 1);
    hierPass.end();
  }

  /**
   * 在 `TransformUpdate` 之后执行的 GPU SpringBone 物理模拟 + Finalize（Socket 回写 + 乘 IBM）。
   * 若本帧没有任何激活 SpringBone 的实例，直接跳过（零额外开销）。
   */
  encodeSpringFinalize(encoder, deltaSec, profiler = null) {
    if (!this._hasActiveSpringsThisFrame || !this.pipelines?.springPipeline || !this.pipelines?.finalizePipeline) {
      return;
    }
    const count = this.instances.length;
    if (count === 0) return;

    const { device } = this.gpu;
    const res = this.scene.resources;
    const storageFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.STORAGE ? GPUBufferUsage.STORAGE : 128;
    const copyDstFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.COPY_DST ? GPUBufferUsage.COPY_DST : 8;

    if (this._pendingSpringStateCopy) {
      const { src, dst, byteLength } = this._pendingSpringStateCopy;
      encoder.copyBufferToBuffer(src, 0, dst, 0, byteLength);
      res?._pendingDestroyResources?.push(src);
      this._pendingSpringStateCopy = null;
      this.springBindGroup = null;
    }

    let totalChains = this._springTotalChainsCache;
    if (this._springDataDirty) {
      totalChains = 0;
      let maxBoneEnd = 0;
      for (let i = 0; i < count; i++) {
        const inst = this.instances[i];
        if (inst._springChains.length === 0 || inst._springStateOffset === INVALID_ID) continue;
        totalChains += inst._springChains.length;
        const end = inst._springStateOffset + inst._springStateCount;
        if (end > maxBoneEnd) maxBoneEnd = end;
      }
      this._springTotalChainsCache = totalChains;
      if (totalChains === 0) {
        this._springDataDirty = false;
        return;
      }

      if (totalChains > this.springChainCapacity) {
        this.springChainCapacity = Math.max(this.springChainCapacity * 2, totalChains);
        this.springChainsStaging = SpringChainMetaSchema.createArray(this.springChainCapacity);
        res?._pendingDestroyResources?.push(this.springChainsBuffer);
        this.springChainsBuffer = device.createBuffer({
          label: `${this.scene.name}_SpringChains`,
          size: this.springChainCapacity * SpringChainMetaSchema.byteSize,
          usage: storageFlag | copyDstFlag,
        });
        this.springBindGroup = null;
      }

      if (maxBoneEnd > this.springBoneCapacity) {
        this.springBoneCapacity = Math.max(this.springBoneCapacity * 2, maxBoneEnd);
        this.springBonesStaging = SpringBoneMetaSchema.createArray(this.springBoneCapacity);
        res?._pendingDestroyResources?.push(this.springBonesBuffer);
        this.springBonesBuffer = device.createBuffer({
          label: `${this.scene.name}_SpringBones`,
          size: this.springBoneCapacity * SpringBoneMetaSchema.byteSize,
          usage: storageFlag | copyDstFlag,
        });
        this.springBindGroup = null;
      }

      const cu = this.springChainsStaging.u32;
      const cf = this.springChainsStaging.f32;
      const cuOff = SpringChainMetaSchema.u32Offsets;
      const cfOff = SpringChainMetaSchema.f32Offsets;
      const cStride = SpringChainMetaSchema.u32Length;

      const bu = this.springBonesStaging.u32;
      const bf = this.springBonesStaging.f32;
      const buOff = SpringBoneMetaSchema.u32Offsets;
      const bfOff = SpringBoneMetaSchema.f32Offsets;
      const bStride = SpringBoneMetaSchema.u32Length;

      let cIdx = 0;
      let anyReset = false;
      for (let i = 0; i < count; i++) {
        const inst = this.instances[i];
        if (inst._springChains.length === 0 || inst._springStateOffset === INVALID_ID) continue;
        const forceReset = inst._springNeedsReset ? 1 : 0;
        if (forceReset) {
          inst._springNeedsReset = false;
          anyReset = true;
        }

        let cursor = inst._springStateOffset;
        for (const ch of inst._springChains) {
          const cBase = cIdx * cStride;
          cu[cBase + cuOff.animIdx] = inst._gpuSlot;
          cu[cBase + cuOff.boneStart] = cursor;
          cu[cBase + cuOff.boneCount] = ch.bones.length;
          cu[cBase + cuOff.flags] = forceReset;
          cf[cBase + cfOff.weight] = ch.weight;
          cf[cBase + cfOff.stiffness] = ch.stiffness;
          cf[cBase + cfOff.drag] = ch.drag;
          cf[cBase + cfOff.maxAngleRad] = ch.maxAngleRad;
          cIdx++;

          for (let k = 0; k < ch.bones.length; k++) {
            const b = ch.bones[k];
            const bBase = (cursor + k) * bStride;
            bu[bBase + buOff.boneIndex] = b.boneIndex;
            bu[bBase + buOff.childBoneIndex] = b.childBoneIndex;
            bf[bBase + bfOff.gravityScale] = b.gravityScale;
            bf[bBase + bfOff.windScale] = b.windScale;
            bf[bBase + bfOff.tailOffset + 0] = b.tailOffset[0];
            bf[bBase + bfOff.tailOffset + 1] = b.tailOffset[1];
            bf[bBase + bfOff.tailOffset + 2] = b.tailOffset[2];
            bf[bBase + bfOff.radius] = b.radius;
          }
          cursor += ch.bones.length;
        }
      }

      device.queue.writeBuffer(
        this.springChainsBuffer,
        0,
        this.springChainsStaging.buffer,
        0,
        totalChains * SpringChainMetaSchema.byteSize
      );
      if (maxBoneEnd > 0) {
        device.queue.writeBuffer(
          this.springBonesBuffer,
          0,
          this.springBonesStaging.buffer,
          0,
          maxBoneEnd * SpringBoneMetaSchema.byteSize
        );
      }

      // 若本帧携带 RESET 位，下一帧再上传一次以将 GPU 端 flags 清零，之后进入零上传稳态
      this._springDataDirty = anyReset;
    }

    if (totalChains === 0) return;

    if (!this.springBindGroup || !this.finalizeBindGroup) {
      this._rebuildBindGroups();
    }
    if (!this.springBindGroup || !this.finalizeBindGroup) return;

    const g = this.scene.gravity || [0, -9.81, 0];
    const w = this.scene.wind || [1, 0, 0, 0];
    this.springParamsU32[0] = totalChains;
    this.springParamsU32[1] = 0;
    this.springParamsF32[2] = deltaSec;
    this.springParamsF32[3] = this.scene.sceneTime || 0;
    this.springParamsF32[4] = g[0];
    this.springParamsF32[5] = g[1];
    this.springParamsF32[6] = g[2];
    this.springParamsF32[7] = 0;
    this.springParamsF32[8] = w[0];
    this.springParamsF32[9] = w[1];
    this.springParamsF32[10] = w[2];
    this.springParamsF32[11] = w[3];
    device.queue.writeBuffer(this.springParamsBuffer, 0, this.springParamsBufferRaw);

    this.finalizeParamsStaging[0] = count;
    this.finalizeParamsStaging[1] = this.sockets.length;
    this.finalizeParamsStaging[2] = 0;
    this.finalizeParamsStaging[3] = 0;
    device.queue.writeBuffer(this.finalizeParamsBuffer, 0, this.finalizeParamsStaging);

    // 3. AnimSpringCS：1 线程 = 1 物理骨骼链，基于世界空间 Verlet 积分并叠加摆动增量
    const springPass = encoder.beginComputePass({ timestampWrites: profiler?.timestamp('Anim spring'), label: `${this.scene.name}_AnimSpringCS` });
    springPass.setPipeline(this.pipelines.springPipeline);
    springPass.setBindGroup(0, this.springBindGroup);
    springPass.dispatchWorkgroups(Math.max(1, Math.ceil(totalChains / 64)), 1, 1);
    springPass.end();

    // 4. AnimFinalizeCS：回写受物理影响的 BoneSocket 并乘 IBM 输出最终蒙皮矩阵
    const finPass = encoder.beginComputePass({ timestampWrites: profiler?.timestamp('Anim finalize'), label: `${this.scene.name}_AnimFinalizeCS` });
    finPass.setPipeline(this.pipelines.finalizePipeline);
    finPass.setBindGroup(0, this.finalizeBindGroup);
    finPass.dispatchWorkgroups(count, 1, 1);
    finPass.end();
  }

  dispose() {
    this.localBonePosesBuffer?.destroy();
    this.animInstancesBuffer?.destroy();
    this.boneSocketsBuffer?.destroy();
    this.sampleParamsBuffer?.destroy();
    this.hierarchyParamsBuffer?.destroy();
    this.springChainsBuffer?.destroy();
    this.springBonesBuffer?.destroy();
    this.springStatesBuffer?.destroy();
    this.springParamsBuffer?.destroy();
    this.finalizeParamsBuffer?.destroy();
    this.instances.length = 0;
    this.sockets.length = 0;
  }
}
