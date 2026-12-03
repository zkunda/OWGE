/**
 * ResourceManager：管理跨场景共享的网格与材质资产（DrawBucket 按 Scene 独立管理）。
 */

import {
  MaterialDataSchema,
  SkeletonBoneMetaSchema,
  LocalBonePoseSchema,
  ClipMetaSchema,
} from '../rhi/StructSchema.js';
import { getSharedLayouts } from '../rhi/SharedLayouts.js';
import { PagedSlabAllocator } from '../rhi/PagedSlabAllocator.js';
import { VirtualFileSystem, MemoryFileSystem, normalizeLogicalPath } from './VirtualFileSystem.js';
import { ElectronLocalFileSystem } from './ElectronLocalFileSystem.js';
import { ManifestManager } from './ManifestManager.js';
import { readKTX2HeaderFromHandle, readKTX2LevelData } from './KTX2Parser.js';
import { parseGLB } from './GLBParser.js';
import { ShaderAssembler } from '../render/ShaderAssembler.js';

const INVALID_ID = 0xFFFFFFFF;
const CLIP_BLOCK_ALIGN = 256; // 256 poses = 12 KB 量子对齐（见 AnimationSystem.md 2.2 节）

/**
 * 连续 Arena 空闲块合并分配器（用于 sharedClipPosesBuffer 帧表显存管理）
 */
class ClipPoseArenaAllocator {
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
    // 向后合并
    if (insertIdx + 1 < this.freeBlocks.length) {
      const cur = this.freeBlocks[insertIdx];
      const next = this.freeBlocks[insertIdx + 1];
      if (cur.offset + cur.count === next.offset) {
        cur.count += next.count;
        this.freeBlocks.splice(insertIdx + 1, 1);
      }
    }
    // 向前合并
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

const VALID_ROOT_MOTION_MODES = new Set(['NONE', 'XZ_ONLY', 'XZ_YAW', 'FULL_3D']);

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
    if (rawCfg.enabled === false) {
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

  return { mode, rootBoneIndex, useGravity: resolvedGravity };
}

function quatConjMul(ax, ay, az, aw, bx, by, bz, bw) {
  // conj(a) * b，假设 a、b 为单位四元数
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

export const DEFAULT_PBR_SHADER_PATH = '/engine/shaders/pbr.wgsl';

const BUILTIN_PBR_WGSL = /* wgsl */ `
fn user_vertex(in : VertexInput, node : SceneNode, instanceIdx : u32) -> VertexSurface {
    return default_vertex(in);
}

fn user_fragment(in : VertexOut, mat : MaterialData) -> SurfaceOutput {
    return default_fragment(in, mat);
}
`;

const TEXTURE_SLOT_DEFAULT_COLORSPACE = Object.freeze({
  albedo: 'srgb',
  normal: 'linear',
  mr: 'linear',
  emissive: 'srgb',
  custom0: 'linear',
  custom1: 'linear',
});

export const DefaultPBRShader = {
  id: 'default_pbr',
  alphaMask: false,
  doubleSided: false,
  skinned: false,
};

export const DefaultSkinnedPBRShader = {
  id: 'default_skinned_pbr',
  alphaMask: false,
  doubleSided: false,
  skinned: true,
};

export class ResourceManager {
  /**
   * @param {import('../rhi/GPUContext.js').GPUContext} gpu
   * @param {{ vfs?: VirtualFileSystem }} [options]
   */
  constructor(gpu, options = {}) {
    this.gpu = gpu;
    this.vfs = options.vfs || new VirtualFileSystem();
    this.engineFS = new MemoryFileSystem('EngineBuiltins');
    this.engineFS.setFile(DEFAULT_PBR_SHADER_PATH, BUILTIN_PBR_WGSL);
    this.vfs.mount('/engine/', this.engineFS, -100);
    this.electronLocalFS = null;
    this.manifestManager = null;
    this.meshes = [];
    this.materials = [];
    this.textures = [];
    this.skeletons = [];
    this.animationClips = [];

    this._freeMeshIds = [];
    this._freeMaterialIds = [];
    this._freeTextureIds = [];
    this._freeSkeletonIds = [];
    this._freeClipIds = [];
    this._samplerCache = new Map();
    this._textureCache = new Map();
    this._meshCache = new Map();
    this._skeletonCache = new Map();
    this._clipCache = new Map();
    this._shaderCache = new Map();
    this._materialCache = new Map();
    this._pendingTextureLoads = new Map();
    this._pendingMeshLoads = new Map();
    this._pendingShaderLoads = new Map();
    this._pendingMaterialLoads = new Map();
    this._pendingAnimGlbLoads = new Map();
    this._pendingDestroyResources = [];

    this.skeletonSlabAllocator = new PagedSlabAllocator(2);
    this.sharedSkeletonBuffer = null;
    this._skeletonCpuMirror = null;

    this.clipPoseArena = new ClipPoseArenaAllocator(65536);
    this.sharedClipPosesBuffer = null;
    this._clipPosesCapacity = 0;
    this.sharedClipMetaBuffer = null;
    this._clipMetaCapacity = 0;
    this.gpuClipBufferVersion = 0;

    this.materialDirtyVersion = 0;
    this.gpuTextureBytes = 0;

    this._mipmapShaderModule = null;
    this._mipmapBindGroupLayout = null;
    this._mipmapPipelines = new Map();
  }

  /**
   * 构造贴图共享缓存键（GPUSampler 已解耦在 Material 上，此处只区分路径、色彩空间与 Mip）
   */
  makeTextureCacheKey(key, { colorSpace = 'linear', mipmapped = true } = {}) {
    return `${key}|${colorSpace}|${mipmapped ? 'mip' : 'nomip'}`;
  }

  init() {
    const { device } = this.gpu;
    this.materialBindGroupLayout = getSharedLayouts(this.gpu).materialGroup3Layout;

    this.defaultSampler = this.getSampler();

    this.defaultTextures = {
      white: this._createSolidTexture('DefaultWhite', [255, 255, 255, 255], 'rgba8unorm-srgb'),
      linearWhite: this._createSolidTexture('DefaultLinearWhite', [255, 255, 255, 255], 'rgba8unorm'),
      flatNormal: this._createSolidTexture('DefaultNormal', [128, 128, 255, 255], 'rgba8unorm'),
      mrDefault: this._createSolidTexture('DefaultMR', [255, 255, 255, 255], 'rgba8unorm'),
      black: this._createSolidTexture('DefaultBlack', [0, 0, 0, 255], 'rgba8unorm'),
    };

    this._ensureSkeletonBuffer(this.skeletonSlabAllocator.totalCapacityBones);
    this._ensureClipPosesBuffer(this.clipPoseArena.totalCapacityPoses);
    this._ensureClipMetaBuffer(64);
  }

  /**
   * 若当前运行于 Electron 环境且 preload 暴露了 window.lastdanceFS，则自动挂载本地白名单资产目录作为高优先级 VFS Overlay
   * @param {{ priority?: number, bridge?: object }} [options]
   */
  async mountElectronLocalFS({ priority = 1000, bridge = globalThis.lastdanceFS } = {}) {
    if (!ElectronLocalFileSystem.isAvailable(bridge)) {
      return null;
    }
    const localFS = new ElectronLocalFileSystem({ bridge });
    await localFS.init();
    this.vfs.mountOverlay(localFS, priority);
    this.electronLocalFS = localFS;
    return localFS;
  }

  /**
   * Web / 移动端浏览器资产引导：加载根 manifest.json，命中 IndexedDB 或下载 .pak 并挂载到 VFS
   * @param {{ manifestUrl?: string, fetchImpl?: typeof fetch, cacheDB?: import('./PakCacheDB.js').PakCacheDB, baseUrl?: string }} [options]
   */
  async mountWebAssets({ manifestUrl = './manifest.json', fetchImpl, cacheDB, baseUrl } = {}) {
    const manager = new ManifestManager(this.vfs, { fetchImpl, cacheDB, baseUrl });
    await manager.loadRootManifest(manifestUrl);
    this.manifestManager = manager;
    return manager;
  }

  _ensureSkeletonBuffer(capacityBones) {
    const byteSize = capacityBones * SkeletonBoneMetaSchema.byteSize;
    if (this.sharedSkeletonBuffer && this._skeletonCpuMirror && this._skeletonCpuMirror.byteLength >= byteSize) {
      return;
    }

    const nextMirror = new Uint8Array(byteSize);
    if (this._skeletonCpuMirror) {
      nextMirror.set(this._skeletonCpuMirror);
    }
    this._skeletonCpuMirror = nextMirror;

    if (this.sharedSkeletonBuffer) {
      this._pendingDestroyResources.push(this.sharedSkeletonBuffer);
    }
    const storageFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.STORAGE ? GPUBufferUsage.STORAGE : 128;
    const copyDstFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.COPY_DST ? GPUBufferUsage.COPY_DST : 8;
    this.sharedSkeletonBuffer = this.gpu.device.createBuffer({
      label: 'SharedSkeletonBuffer',
      size: byteSize,
      usage: storageFlag | copyDstFlag,
    });
    this.gpu.device.queue.writeBuffer(this.sharedSkeletonBuffer, 0, nextMirror);
    this.gpuClipBufferVersion++;
  }

  _ensureClipPosesBuffer(capacityPoses) {
    if (this.sharedClipPosesBuffer && this._clipPosesCapacity >= capacityPoses) {
      return;
    }
    const { device } = this.gpu;
    const prevBuf = this.sharedClipPosesBuffer;
    const prevCap = this._clipPosesCapacity;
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
      this._pendingDestroyResources.push(prevBuf);
    }
    this.sharedClipPosesBuffer = nextBuf;
    this._clipPosesCapacity = capacityPoses;
    this.gpuClipBufferVersion++;
  }

  _ensureClipMetaBuffer(minClips) {
    if (this.sharedClipMetaBuffer && this._clipMetaCapacity >= minClips) {
      return;
    }
    const { device } = this.gpu;
    const prevBuf = this.sharedClipMetaBuffer;
    const prevCap = this._clipMetaCapacity;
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
      this._pendingDestroyResources.push(prevBuf);
    }
    this.sharedClipMetaBuffer = nextBuf;
    this._clipMetaCapacity = nextCap;
    this.gpuClipBufferVersion++;
  }

  /**
   * 按采样参数缓存并复用 GPUSampler
   */
  getSampler({
    addressModeU = 'repeat',
    addressModeV = 'repeat',
    addressModeW = 'repeat',
    magFilter = 'linear',
    minFilter = 'linear',
    mipmapFilter = 'linear',
    maxAnisotropy = 1,
  } = {}) {
    const key = `${addressModeU}:${addressModeV}:${addressModeW}:${magFilter}:${minFilter}:${mipmapFilter}:${maxAnisotropy}`;
    let sampler = this._samplerCache.get(key);
    if (!sampler) {
      sampler = this.gpu.device.createSampler({
        label: `Sampler_${key}`,
        addressModeU,
        addressModeV,
        addressModeW,
        magFilter,
        minFilter,
        mipmapFilter,
        maxAnisotropy,
      });
      this._samplerCache.set(key, sampler);
    }
    return sampler;
  }

  _createSolidTexture(label, rgba, format) {
    const { device } = this.gpu;
    const tex = device.createTexture({
      label,
      size: [1, 1],
      format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    device.queue.writeTexture(
      { texture: tex },
      new Uint8Array(rgba),
      { bytesPerRow: 4 },
      [1, 1]
    );
    return { texture: tex, view: tex.createView() };
  }

  /**
   * 注册受管纹理资源（支持按 key 全局共享、引用计数、字节预算统计与槽位回收）
   */
  registerTexture({
    key = null,
    label = 'Texture',
    texture,
    view = null,
    width = 1,
    height = 1,
    format = 'rgba8unorm',
    byteSize = 0,
    persistent = false,
  }) {
    if (key) {
      const existing = this._textureCache.get(key);
      if (existing && !existing.disposed) {
        return existing;
      }
    }

    const textureId = this._freeTextureIds.length > 0 ? this._freeTextureIds.pop() : this.textures.length;
    const entry = {
      textureId,
      key,
      label,
      texture,
      view: view || texture.createView(),
      width,
      height,
      format,
      byteSize,
      persistent,
      refCount: 0,
      disposed: false,
    };
    this.textures[textureId] = entry;
    this.gpuTextureBytes += byteSize;
    if (key) {
      this._textureCache.set(key, entry);
    }
    return entry;
  }

  getSharedTexture(key, options) {
    const cacheKey = options ? this.makeTextureCacheKey(key, options) : key;
    const hit = this._textureCache.get(cacheKey);
    return hit && !hit.disposed ? hit : null;
  }

  /**
   * 通过 VFS 加载纹理（支持开源 .ktx2 容器按 Mip readRange 流式上传，以及 PNG/WebP/JPG + GPU Blit Mipmap 生成）
   * @param {string} logicalPath
   * @param {{ colorSpace?: 'linear' | 'srgb', mipmapped?: boolean, persistent?: boolean }} [options]
   */
  async loadTexture(logicalPath, { colorSpace = 'linear', mipmapped = true, persistent = false } = {}) {
    const normPath = normalizeLogicalPath(logicalPath);
    const isKTX2 = normPath.toLowerCase().endsWith('.ktx2');

    // .ktx2 自身携带精确 vkFormat（含 sRGB/Linear 与 Mip 级数），按规范化路径缓存
    const cacheOpts = isKTX2 ? { colorSpace: 'ktx2', mipmapped: true } : { colorSpace, mipmapped };

    return this.loadSharedTexture(normPath, cacheOpts, async () => {
      const handle = this.vfs.resolveHandle(normPath);
      if (!handle) {
        throw new Error(`[ResourceManager] Texture not found in VFS: ${normPath}`);
      }

      if (isKTX2) {
        return this._loadKTX2Texture(normPath, handle, persistent);
      }
      return this._loadImageTexture(normPath, handle, { colorSpace, mipmapped, persistent });
    });
  }

  async _loadKTX2Texture(normPath, handle, persistent) {
    const { device } = this.gpu;
    const header = await readKTX2HeaderFromHandle(handle);
    const { formatInfo } = header;

    if (formatInfo.isASTC && !this.gpu.supportsASTC) {
      throw new Error(
        `[ResourceManager] Device does not support ASTC texture format "${formatInfo.gpuFormat}" for ${normPath}`
      );
    }

    const texture = device.createTexture({
      label: normPath,
      size: [header.width, header.height, 1],
      mipLevelCount: header.levelCount,
      format: formatInfo.gpuFormat,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });

    let totalBytes = 0;
    // 按 KTX2 文件物理顺序（从小 Mip 到大 Mip）逐级 readRange 上传，对顺序 I/O 更友好
    for (let level = header.levelCount - 1; level >= 0; level--) {
      const lvl = header.levels[level];
      const buf = await readKTX2LevelData(handle, header, level);
      totalBytes += buf.byteLength;
      device.queue.writeTexture(
        { texture, mipLevel: level },
        new Uint8Array(buf),
        { bytesPerRow: lvl.bytesPerRow, rowsPerImage: lvl.rowsPerImage },
        [lvl.copyWidth, lvl.copyHeight, 1]
      );
    }

    return {
      label: normPath,
      texture,
      width: header.width,
      height: header.height,
      format: formatInfo.gpuFormat,
      byteSize: totalBytes,
      persistent,
    };
  }

  async _loadImageTexture(normPath, handle, { colorSpace, mipmapped, persistent }) {
    const { device } = this.gpu;
    if (typeof createImageBitmap !== 'function') {
      throw new Error(`[ResourceManager] createImageBitmap is unavailable in this environment for ${normPath}`);
    }

    const rawBuf = await handle.readAll();
    const bitmap = await createImageBitmap(new Blob([rawBuf]), { colorSpaceConversion: 'none' });
    const width = bitmap.width;
    const height = bitmap.height;
    const format = colorSpace === 'srgb' ? 'rgba8unorm-srgb' : 'rgba8unorm';
    const mipLevelCount = mipmapped ? (Math.floor(Math.log2(Math.max(width, height))) + 1) : 1;

    const renderAttachmentFlag = typeof GPUTextureUsage !== 'undefined' && GPUTextureUsage.RENDER_ATTACHMENT
      ? GPUTextureUsage.RENDER_ATTACHMENT
      : 16;

    const texture = device.createTexture({
      label: normPath,
      size: [width, height, 1],
      mipLevelCount,
      format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | renderAttachmentFlag,
    });

    device.queue.copyExternalImageToTexture(
      { source: bitmap },
      { texture, mipLevel: 0 },
      [width, height]
    );
    if (typeof bitmap.close === 'function') {
      bitmap.close();
    }

    if (mipLevelCount > 1) {
      this._generateMipmaps(texture, format, mipLevelCount);
    }

    let totalBytes = 0;
    let w = width;
    let h = height;
    for (let i = 0; i < mipLevelCount; i++) {
      totalBytes += w * h * 4;
      w = Math.max(1, w >> 1);
      h = Math.max(1, h >> 1);
    }

    return {
      label: normPath,
      texture,
      width,
      height,
      format,
      byteSize: totalBytes,
      persistent,
    };
  }

  _getMipmapBlitPipeline(format) {
    let pipeline = this._mipmapPipelines.get(format);
    if (pipeline) return pipeline;

    const { device } = this.gpu;
    if (!this._mipmapShaderModule) {
      this._mipmapShaderModule = device.createShaderModule({
        label: 'ResourceManager_MipmapBlit',
        code: /* wgsl */ `
          struct VSOut {
            @builtin(position) pos : vec4f,
            @location(0) uv : vec2f,
          };
          @vertex
          fn vs_main(@builtin(vertex_index) vid : u32) -> VSOut {
            var pos = array<vec2f, 3>(
              vec2f(-1.0, -1.0),
              vec2f( 3.0, -1.0),
              vec2f(-1.0,  3.0)
            );
            var out : VSOut;
            let p = pos[vid];
            out.pos = vec4f(p, 0.0, 1.0);
            out.uv = vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
            return out;
          }
          @group(0) @binding(0) var srcTex : texture_2d<f32>;
          @group(0) @binding(1) var srcSampler : sampler;
          @fragment
          fn fs_main(in : VSOut) -> @location(0) vec4f {
            return textureSample(srcTex, srcSampler, in.uv);
          }
        `,
      });
    }

    if (!this._mipmapBindGroupLayout) {
      this._mipmapBindGroupLayout = device.createBindGroupLayout({
        label: 'ResourceManager_MipmapBlit_BGL',
        entries: [
          { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
          { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        ],
      });
    }

    const layout = device.createPipelineLayout({
      label: 'ResourceManager_MipmapBlit_PL',
      bindGroupLayouts: [this._mipmapBindGroupLayout],
    });

    pipeline = device.createRenderPipeline({
      label: `ResourceManager_MipmapBlit_${format}`,
      layout,
      vertex: { module: this._mipmapShaderModule, entryPoint: 'vs_main' },
      fragment: {
        module: this._mipmapShaderModule,
        entryPoint: 'fs_main',
        targets: [{ format }],
      },
      primitive: { topology: 'triangle-list' },
    });

    this._mipmapPipelines.set(format, pipeline);
    return pipeline;
  }

  _generateMipmaps(texture, format, mipLevelCount) {
    const { device } = this.gpu;
    const pipeline = this._getMipmapBlitPipeline(format);
    const sampler = this.getSampler({
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
      magFilter: 'linear',
      minFilter: 'linear',
      mipmapFilter: 'nearest',
    });

    const encoder = device.createCommandEncoder({ label: 'ResourceManager_GenerateMipmaps' });
    for (let mip = 1; mip < mipLevelCount; mip++) {
      const srcView = texture.createView({ baseMipLevel: mip - 1, mipLevelCount: 1 });
      const dstView = texture.createView({ baseMipLevel: mip, mipLevelCount: 1 });
      const bindGroup = device.createBindGroup({
        layout: this._mipmapBindGroupLayout,
        entries: [
          { binding: 0, resource: srcView },
          { binding: 1, resource: sampler },
        ],
      });
      const pass = encoder.beginRenderPass({
        colorAttachments: [{
          view: dstView,
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
        }],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      pass.draw(3);
      pass.end();
    }
    device.queue.submit([encoder.finish()]);
  }

  /**
   * 共享异步加载纹理（同键并发请求合并为同一次解码与上传）
   */
  loadSharedTexture(key, options = {}, asyncLoader) {
    if (typeof options === 'function') {
      asyncLoader = options;
      options = {};
    }
    const cacheKey = this.makeTextureCacheKey(key, options);
    const cached = this._textureCache.get(cacheKey);
    if (cached && !cached.disposed) {
      return Promise.resolve(cached);
    }
    const pending = this._pendingTextureLoads.get(cacheKey);
    if (pending) {
      return pending;
    }

    const promise = (async () => {
      const result = await asyncLoader(key, options, cacheKey);
      if (result && 'textureId' in result && !result.disposed) {
        if (!result.key) {
          result.key = cacheKey;
          this._textureCache.set(cacheKey, result);
        }
        return result;
      }
      return this.registerTexture({ ...result, key: cacheKey });
    })().finally(() => {
      this._pendingTextureLoads.delete(cacheKey);
    });

    this._pendingTextureLoads.set(cacheKey, promise);
    return promise;
  }

  acquireTexture(texOrId) {
    const entry = typeof texOrId === 'number' ? this.textures[texOrId] : texOrId;
    if (entry && !entry.disposed) {
      entry.refCount++;
    }
    return entry;
  }

  releaseTexture(texOrId, force = false) {
    const entry = typeof texOrId === 'number' ? this.textures[texOrId] : texOrId;
    if (!entry || entry.disposed) return;
    entry.refCount = Math.max(0, entry.refCount - 1);
    if (force || (!entry.persistent && entry.refCount === 0)) {
      entry.disposed = true;
      if (entry.key && this._textureCache.get(entry.key) === entry) {
        this._textureCache.delete(entry.key);
      }
      this.gpuTextureBytes = Math.max(0, this.gpuTextureBytes - entry.byteSize);
      this.textures[entry.textureId] = null;
      this._freeTextureIds.push(entry.textureId);
      if (entry.texture) {
        this._pendingDestroyResources.push(entry.texture);
      }
    }
  }

  /**
   * 从独立属性数组（或多图元 primitives[]）构建交错顶点缓冲（固定 48B/顶点：pos3 + norm3 + uv2 + tangent4；
   * 若提供 joints/weights 则额外构建 Stream 1 蒙皮缓冲：16B/顶点 uint16x4 + unorm16x4）。
   * 支持原生 SubMesh（共享单份 VB / SkinVB / IB + 每 SubMesh 独立 firstIndex / indexCount / baseVertex）。
   */
  registerMesh({
    key = null,
    label = 'Mesh',
    positions = null,
    normals = null,
    uvs = null,
    tangents = null,
    indices = null,
    joints = null,
    weights = null,
    primitives = null,
    subMeshes = null,
    boneCount = 0,
    skeleton = null,
    bounds = null,
    persistent = false,
  }) {
    if (key) {
      const existing = this._meshCache.get(key);
      if (existing && !existing.disposed) {
        return existing;
      }
    }

    const { device } = this.gpu;
    const strideFloats = 12; // 48 bytes

    // 统一归一化为 primitives 列表：单图元走 1 元素数组，多图元自动合入单份共享 VB / SkinVB / IB
    const primList = Array.isArray(primitives) && primitives.length > 0
      ? primitives
      : [{
          name: label,
          positions,
          normals,
          uvs,
          tangents,
          indices,
          joints,
          weights,
          bounds,
          materialIndex: 0,
        }];

    let totalVertexCount = 0;
    let totalIndexCount = 0;
    let isSkinned = false;
    let useU32Index = false;

    for (let p = 0; p < primList.length; p++) {
      const pr = primList[p];
      const vc = pr.positions.length / 3;
      totalVertexCount += vc;
      totalIndexCount += pr.indices.length;
      if (pr.joints && pr.weights) isSkinned = true;
      if (vc > 65535 || pr.indices instanceof Uint32Array) {
        useU32Index = true;
      }
    }

    const interleaved = new Float32Array(totalVertexCount * strideFloats);
    const skinInterleaved = isSkinned ? new Uint16Array(totalVertexCount * 8) : null;
    const indexArray = useU32Index ? new Uint32Array(totalIndexCount) : new Uint16Array(totalIndexCount);

    let maxJoint = 0;
    let vertexCursor = 0;
    let indexCursor = 0;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    const builtSubMeshes = [];

    for (let p = 0; p < primList.length; p++) {
      const pr = primList[p];
      const pos = pr.positions;
      const nrm = pr.normals;
      const uv = pr.uvs;
      const tan = pr.tangents;
      const idxArr = pr.indices;
      const vc = pos.length / 3;
      const ic = idxArr.length;
      const baseVertex = vertexCursor;
      const firstIndex = indexCursor;

      for (let i = 0; i < vc; i++) {
        const dst = (vertexCursor + i) * strideFloats;
        const px = pos[i * 3 + 0];
        const py = pos[i * 3 + 1];
        const pz = pos[i * 3 + 2];
        interleaved[dst + 0] = px;
        interleaved[dst + 1] = py;
        interleaved[dst + 2] = pz;

        if (px < minX) minX = px;
        if (py < minY) minY = py;
        if (pz < minZ) minZ = pz;
        if (px > maxX) maxX = px;
        if (py > maxY) maxY = py;
        if (pz > maxZ) maxZ = pz;

        interleaved[dst + 3] = nrm[i * 3 + 0];
        interleaved[dst + 4] = nrm[i * 3 + 1];
        interleaved[dst + 5] = nrm[i * 3 + 2];

        interleaved[dst + 6] = uv ? uv[i * 2 + 0] : 0;
        interleaved[dst + 7] = uv ? uv[i * 2 + 1] : 0;

        if (tan) {
          interleaved[dst + 8]  = tan[i * 4 + 0];
          interleaved[dst + 9]  = tan[i * 4 + 1];
          interleaved[dst + 10] = tan[i * 4 + 2];
          interleaved[dst + 11] = tan[i * 4 + 3];
        } else {
          interleaved[dst + 8] = 1;
          interleaved[dst + 9] = 0;
          interleaved[dst + 10] = 0;
          interleaved[dst + 11] = 1;
        }
      }

      if (skinInterleaved) {
        const prJoints = pr.joints;
        const prWeights = pr.weights;
        for (let i = 0; i < vc; i++) {
          const dst = (vertexCursor + i) * 8;
          if (prJoints && prWeights) {
            const jSrc = i * 4;
            const j0 = Math.max(0, prJoints[jSrc + 0] | 0);
            const j1 = Math.max(0, prJoints[jSrc + 1] | 0);
            const j2 = Math.max(0, prJoints[jSrc + 2] | 0);
            const j3 = Math.max(0, prJoints[jSrc + 3] | 0);
            skinInterleaved[dst + 0] = j0;
            skinInterleaved[dst + 1] = j1;
            skinInterleaved[dst + 2] = j2;
            skinInterleaved[dst + 3] = j3;
            if (j0 > maxJoint) maxJoint = j0;
            if (j1 > maxJoint) maxJoint = j1;
            if (j2 > maxJoint) maxJoint = j2;
            if (j3 > maxJoint) maxJoint = j3;

            const w0 = Math.max(0, prWeights[jSrc + 0]);
            const w1 = Math.max(0, prWeights[jSrc + 1]);
            const w2 = Math.max(0, prWeights[jSrc + 2]);
            const w3 = Math.max(0, prWeights[jSrc + 3]);
            const sum = w0 + w1 + w2 + w3;
            if (sum > 1e-6) {
              const inv = 65535 / sum;
              const q = [
                Math.round(w0 * inv),
                Math.round(w1 * inv),
                Math.round(w2 * inv),
                Math.round(w3 * inv),
              ];
              // 修正舍入误差，确保定点数权重总和精确等于 65535
              let maxIdx = 0;
              for (let k = 1; k < 4; k++) {
                if (q[k] > q[maxIdx]) maxIdx = k;
              }
              q[maxIdx] = Math.max(0, Math.min(65535, q[maxIdx] + (65535 - (q[0] + q[1] + q[2] + q[3]))));
              skinInterleaved[dst + 4] = q[0];
              skinInterleaved[dst + 5] = q[1];
              skinInterleaved[dst + 6] = q[2];
              skinInterleaved[dst + 7] = q[3];
            } else {
              skinInterleaved[dst + 4] = 65535;
              skinInterleaved[dst + 5] = 0;
              skinInterleaved[dst + 6] = 0;
              skinInterleaved[dst + 7] = 0;
            }
          } else {
            skinInterleaved[dst + 4] = 65535;
          }
        }
      }

      for (let i = 0; i < ic; i++) {
        indexArray[indexCursor + i] = idxArr[i];
      }

      builtSubMeshes.push({
        name: pr.name || pr.label || `${label}_sub${p}`,
        firstIndex,
        indexCount: ic,
        baseVertex,
        materialIndex: pr.materialIndex !== undefined ? pr.materialIndex : p,
        bounds: pr.bounds || null,
      });

      vertexCursor += vc;
      indexCursor += ic;
    }

    // 整体包围球（单 SceneNode 整体裁剪用）
    let resolvedBounds = bounds;
    if (!resolvedBounds) {
      if (totalVertexCount > 0 && Number.isFinite(minX)) {
        const cx = (minX + maxX) * 0.5;
        const cy = (minY + maxY) * 0.5;
        const cz = (minZ + maxZ) * 0.5;
        let maxR2 = 0;
        for (let i = 0; i < totalVertexCount; i++) {
          const base = i * strideFloats;
          const dx = interleaved[base + 0] - cx;
          const dy = interleaved[base + 1] - cy;
          const dz = interleaved[base + 2] - cz;
          const r2 = dx * dx + dy * dy + dz * dz;
          if (r2 > maxR2) maxR2 = r2;
        }
        resolvedBounds = [cx, cy, cz, Math.max(Math.sqrt(maxR2), 1e-4)];
      } else {
        resolvedBounds = [0, 0, 0, 1];
      }
    }

    const vertexBuffer = device.createBuffer({
      label: `${label}_VB`,
      size: interleaved.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(vertexBuffer, 0, interleaved);

    let skinVertexBuffer = null;
    let resolvedBoneCount = boneCount | 0;
    if (skinInterleaved) {
      if (resolvedBoneCount <= 0) {
        resolvedBoneCount = skeleton ? skeleton.boneCount : (maxJoint + 1);
      }
      skinVertexBuffer = device.createBuffer({
        label: `${label}_SkinVB`,
        size: skinInterleaved.byteLength,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
      });
      device.queue.writeBuffer(skinVertexBuffer, 0, skinInterleaved);
    }

    const alignedIndexBytes = Math.ceil(indexArray.byteLength / 4) * 4;
    const indexBuffer = device.createBuffer({
      label: `${label}_IB`,
      size: alignedIndexBytes,
      usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(indexBuffer, 0, indexArray);

    const resolvedSubMeshes = Array.isArray(subMeshes) && subMeshes.length > 0
      ? subMeshes.map((s, idx) => ({
          name: s.name || `${label}_sub${idx}`,
          firstIndex: s.firstIndex | 0,
          indexCount: s.indexCount | 0,
          baseVertex: s.baseVertex | 0,
          materialIndex: s.materialIndex !== undefined ? s.materialIndex : idx,
          bounds: s.bounds || resolvedBounds,
        }))
      : builtSubMeshes.map((s) => ({
          ...s,
          bounds: s.bounds || resolvedBounds,
        }));

    const meshId = this._freeMeshIds.length > 0 ? this._freeMeshIds.pop() : this.meshes.length;
    const mesh = {
      meshId,
      key,
      label,
      vertexBuffer,
      skinVertexBuffer,
      indexBuffer,
      indexFormat: useU32Index ? 'uint32' : 'uint16',
      indexCount: indexArray.length,
      vertexCount: totalVertexCount,
      subMeshes: resolvedSubMeshes,
      isSkinned,
      boneCount: resolvedBoneCount,
      skeletonId: skeleton ? skeleton.skeletonId : INVALID_ID,
      bounds: resolvedBounds,
      persistent,
      refCount: 0,
      disposed: false,
    };
    this.meshes[meshId] = mesh;
    if (key) {
      this._meshCache.set(key, mesh);
    }
    return mesh;
  }

  getSharedMesh(key) {
    const hit = this._meshCache.get(key);
    return hit && !hit.disposed ? hit : null;
  }

  /**
   * 共享异步加载 Mesh（确保同模型跨场景/跨实例获得同一 meshId，保持 DrawBucket 合批）
   */
  loadSharedMesh(key, asyncLoader) {
    const cached = this._meshCache.get(key);
    if (cached && !cached.disposed) {
      return Promise.resolve(cached);
    }
    const pending = this._pendingMeshLoads.get(key);
    if (pending) {
      return pending;
    }

    const promise = (async () => {
      const result = await asyncLoader(key);
      if (result && 'meshId' in result && !result.disposed) {
        if (!result.key) {
          result.key = key;
          this._meshCache.set(key, result);
        }
        return result;
      }
      return this.registerMesh({ ...result, key });
    })().finally(() => {
      this._pendingMeshLoads.delete(key);
    });

    this._pendingMeshLoads.set(key, promise);
    return promise;
  }

  retainMesh(meshOrId) {
    const mesh = typeof meshOrId === 'number' ? this.meshes[meshOrId] : meshOrId;
    if (mesh && !mesh.disposed) mesh.refCount++;
    return mesh;
  }

  releaseMesh(meshOrId, force = false) {
    const mesh = typeof meshOrId === 'number' ? this.meshes[meshOrId] : meshOrId;
    if (!mesh || mesh.disposed) return;
    mesh.refCount = Math.max(0, mesh.refCount - 1);
    if (force || (!mesh.persistent && mesh.refCount === 0)) {
      mesh.disposed = true;
      if (mesh.key && this._meshCache.get(mesh.key) === mesh) {
        this._meshCache.delete(mesh.key);
      }
      this.meshes[mesh.meshId] = null;
      this._freeMeshIds.push(mesh.meshId);
      if (mesh.vertexBuffer) this._pendingDestroyResources.push(mesh.vertexBuffer);
      if (mesh.skinVertexBuffer) this._pendingDestroyResources.push(mesh.skinVertexBuffer);
      if (mesh.indexBuffer) this._pendingDestroyResources.push(mesh.indexBuffer);
    }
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
    if (key) {
      const existing = this._skeletonCache.get(key);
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

    const alloc = this.skeletonSlabAllocator.alloc(boneCount);
    this._ensureSkeletonBuffer(this.skeletonSlabAllocator.totalCapacityBones);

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
    this._skeletonCpuMirror.set(bytes, byteOffset);
    this.gpu.device.queue.writeBuffer(this.sharedSkeletonBuffer, byteOffset, bytes);

    const jointNameMap = new Map();
    if (jointNames) {
      for (let i = 0; i < jointNames.length; i++) {
        if (jointNames[i]) jointNameMap.set(jointNames[i], i);
      }
    }

    const skeletonId = this._freeSkeletonIds.length > 0 ? this._freeSkeletonIds.pop() : this.skeletons.length;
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

    this.skeletons[skeletonId] = skel;
    if (key) {
      this._skeletonCache.set(key, skel);
    }
    return skel;
  }

  retainSkeleton(skelOrId) {
    const skel = typeof skelOrId === 'number' ? this.skeletons[skelOrId] : skelOrId;
    if (skel && !skel.disposed) skel.refCount++;
    return skel;
  }

  releaseSkeleton(skelOrId, force = false) {
    const skel = typeof skelOrId === 'number' ? this.skeletons[skelOrId] : skelOrId;
    if (!skel || skel.disposed) return;
    skel.refCount = Math.max(0, skel.refCount - 1);
    if (force || (!skel.persistent && skel.refCount === 0)) {
      skel.disposed = true;
      if (skel.key && this._skeletonCache.get(skel.key) === skel) {
        this._skeletonCache.delete(skel.key);
      }
      this.skeletons[skel.skeletonId] = null;
      this._freeSkeletonIds.push(skel.skeletonId);
      this.skeletonSlabAllocator.free(skel.skeletonOffset, skel.alignedBoneCount);
    }
  }

  /**
   * 将 glTF 稀疏动画定频重采样为密集 LocalBonePose 帧表并上传至 sharedClipPosesBuffer（支持 Root Motion 剥离）
   * - 同文件自带动画：沿用 `skeleton.nodeToJoint`（按节点下标绑定）
   * - 外部纯动画 GLB（`sourceNodes` 或 `glbAnim._sourceNodes` 存在）：按骨骼名称 `node.name -> skeleton.jointNameMap` 绑定
   */
  registerAnimationClip({
    key = null,
    label = 'Clip',
    skeleton,
    glbAnim,
    sourceNodes = null,
    sampleRate = 30,
    loop = true,
    rootMotionMode = null, // null -> 读取 anim.extras.rootMotion；或显式传入 'NONE' | 'XZ_ONLY' | 'XZ_YAW' | 'FULL_3D'
    rootBone = null,       // null -> 读取 anim.extras.rootMotion.rootBone，缺省 0
    useGravity = undefined,
    persistent = false,
  }) {
    if (key) {
      const existing = this._clipCache.get(key);
      if (existing && !existing.disposed) {
        return existing;
      }
    }

    const anim = (glbAnim?.lazy && typeof glbAnim.decode === 'function')
      ? glbAnim.decode()
      : glbAnim;
    const boneCount = skeleton.boneCount;
    const alignedBoneCount = Math.ceil(boneCount / 16) * 16;
    const duration = anim && anim.duration > 0 ? anim.duration : 0;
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

    // 预解析命中当前骨架的通道（外部动画 GLB 按骨骼名匹配，同文件自带动画沿用 nodeIndex 匹配）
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
    const poseFloats = LocalBonePoseSchema.f32Length; // 12 floats = 48 B
    const poseData = new Float32Array(totalPoses * poseFloats);

    const hasRootMotion = resolvedMode !== 'NONE' && boneCount > 0;
    const rootPosTrack = hasRootMotion ? new Float32Array(frameCount * 3) : null;
    const rootRotTrack = hasRootMotion ? new Float32Array(frameCount * 4) : null;
    let basePosX = 0, basePosY = 0, basePosZ = 0;
    let baseRotX = 0, baseRotY = 0, baseRotZ = 0, baseRotW = 1;

    const restPos = skeleton.restPos;
    const restRot = skeleton.restRot;
    const restScale = skeleton.restScale;

    for (let f = 0; f < frameCount; f++) {
      const t = frameCount > 1 ? Math.min(duration, f / rate) : 0;
      const frameBase = f * alignedBoneCount;

      // 先填充 Rest Pose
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

      // 叠加采样每个活跃轨道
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

      // Root Motion 剥离（严格以 frame0 为基准提取相对变化，并将 GPU 对应自由度锁回 frame0）
      if (hasRootMotion) {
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

        rootPosTrack[f * 3 + 0] = rx - basePosX;
        rootPosTrack[f * 3 + 1] = resolvedMode === 'FULL_3D' ? (ry - basePosY) : 0;
        rootPosTrack[f * 3 + 2] = rz - basePosZ;

        // GPU 侧水平位移锁回 frame0
        poseData[rootDst + 0] = basePosX;
        poseData[rootDst + 2] = basePosZ;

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

          // GPU 侧剥离相对 frame0 的 Yaw，保留 Pitch/Roll 与 frame0 基础朝向：q0 * (conj(qYaw) * qRel)
          const [sx, sy, sz, sw] = quatConjMul(tyx, tyy, tyz, tyw, rqx, rqy, rqz, rqw);
          const [gx, gy, gz, gw] = quatMulRaw(baseRotX, baseRotY, baseRotZ, baseRotW, sx, sy, sz, sw);
          poseData[rootDst + 4] = gx;
          poseData[rootDst + 5] = gy;
          poseData[rootDst + 6] = gz;
          poseData[rootDst + 7] = gw;
        } else {
          // XZ_ONLY：不提取旋转
          rootRotTrack[f * 4 + 0] = 0;
          rootRotTrack[f * 4 + 1] = 0;
          rootRotTrack[f * 4 + 2] = 0;
          rootRotTrack[f * 4 + 3] = 1;
        }
      }
    }

    const alloc = this.clipPoseArena.alloc(totalPoses);
    this._ensureClipPosesBuffer(this.clipPoseArena.totalCapacityPoses);

    const clipId = this._freeClipIds.length > 0 ? this._freeClipIds.pop() : this.animationClips.length;
    this._ensureClipMetaBuffer(clipId + 1);

    this.gpu.device.queue.writeBuffer(
      this.sharedClipPosesBuffer,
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

    this.gpu.device.queue.writeBuffer(
      this.sharedClipMetaBuffer,
      clipId * ClipMetaSchema.byteSize,
      metaStaging.buffer
    );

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
      loop,
      rootMotionTrack: hasRootMotion
        ? {
            mode: resolvedMode,
            rootBoneIndex,
            useGravity: resolvedGravity,
            sampleRate: rate,
            frameCount,
            duration,
            pos: rootPosTrack,
            rot: rootRotTrack,
          }
        : null,
      persistent,
      refCount: 0,
      disposed: false,
    };

    this.animationClips[clipId] = clip;
    if (key) {
      this._clipCache.set(key, clip);
    }
    return clip;
  }

  /**
   * 按需将 GLB 中指定索引或名称的动作烘焙并上传到 GPU Clip Arena（同资产+同动作自动缓存复用）
   * @param {object} glbAsset
   * @param {number | string} animIndexOrName
   */
  ensureGLBAnimationClip(glbAsset, animIndexOrName, {
    sampleRate = 30,
    loop = true,
    rootMotionMode = null,
    rootBone = null,
    useGravity = undefined,
    persistent = false,
  } = {}) {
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
    const key = `${sourceKey}#clip:${clipTag}:${sampleRate}:${loop ? 1 : 0}:${rmCfg.mode}:${rmCfg.rootBoneIndex}:${rmCfg.useGravity ? 1 : 0}`;
    const existing = this._clipCache.get(key);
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

  /**
   * 异步按需获取 GLB 动作：
   * 1. 若动作已在 `glbAsset.animations` 中（内置或已加载外部包），直接同步命中返回；
   * 2. 否则自动查 `glbAsset.externalAnimations`（来自主模型 glTF `extras.externalAnimations`），
   *    异步调用 `loadAnimationGLB` 拉取对应外部纯动画 `.glb`（自动并发去重），再按骨骼名绑定烘焙。
   *
   * @param {object} glbAsset
   * @param {number | string} animIndexOrName
   */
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

    // 1. 优先命中已加载（含内置动画或已挂载的外部动画）
    if (typeof animIndexOrName === 'string') {
      if (glbAsset.animationNameMap?.has(animIndexOrName)) {
        return this.ensureGLBAnimationClip(glbAsset, animIndexOrName, clipOpts);
      }
    } else if (glbAsset.animations?.length > 0 && !glbAsset.externalAnimations) {
      return this.ensureGLBAnimationClip(glbAsset, animIndexOrName, clipOpts);
    }

    // 2. 通过主模型 extras.externalAnimations 自动寻址并异步加载外部纯动画 GLB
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

  /**
   * 从外部纯动画 `.glb` 加载动画，并通过骨骼名称匹配绑定到目标 `glbAsset`（或返回独立动画列表）。
   * - 原模型自带动画仍按原 `nodeIndex` 流程加载；
   * - 通过本函数追加的外部动画带有 `_sourceNodes`，在烘焙时自动按 `node.name -> skeleton.jointNameMap` 绑定；
   * - 内置并发去重（同路径对同一目标资产的并发调用共享同一个 Promise，已加载过直接跳过）。
   *
   * @param {string} logicalPath 外部纯动画 `.glb` 路径（例如 `/Player_Child/Animations/Move.glb`）
   * @param {object | null} [targetGlbAsset=null] 由 `loadGLB()` 返回的模型资产对象；传入时自动追加到 `targetGlbAsset.animations` 与 `animationNameMap`
   * @param {{ lazyAnimations?: boolean, dedupeByName?: boolean }} [options]
   */
  async loadAnimationGLB(logicalPath, targetGlbAsset = null, {
    lazyAnimations = true,
    dedupeByName = true,
  } = {}) {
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
    const existingPromise = this._pendingAnimGlbLoads.get(inflightKey);
    if (existingPromise) {
      return existingPromise;
    }

    const task = (async () => {
      const rawBuf = await this.vfs.readAll(normPath);
      const parsed = parseGLB(rawBuf, { lazyAnimations });
      const sourceNodes = parsed.nodes || [];

      const taggedAnims = (parsed.animations || []).map((anim) => ({
        ...anim,
        _sourceNodes: sourceNodes,
        _sourcePath: normPath,
      }));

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

    this._pendingAnimGlbLoads.set(inflightKey, task);
    try {
      return await task;
    } finally {
      this._pendingAnimGlbLoads.delete(inflightKey);
    }
  }

  retainAnimationClip(clipOrId) {
    const clip = typeof clipOrId === 'number' ? this.animationClips[clipOrId] : clipOrId;
    if (clip && !clip.disposed) clip.refCount++;
    return clip;
  }

  releaseAnimationClip(clipOrId, force = false) {
    const clip = typeof clipOrId === 'number' ? this.animationClips[clipOrId] : clipOrId;
    if (!clip || clip.disposed) return;
    clip.refCount = Math.max(0, clip.refCount - 1);
    if (force || (!clip.persistent && clip.refCount === 0)) {
      clip.disposed = true;
      if (clip.key && this._clipCache.get(clip.key) === clip) {
        this._clipCache.delete(clip.key);
      }
      this.animationClips[clip.clipId] = null;
      this._freeClipIds.push(clip.clipId);
      this.clipPoseArena.free(clip.poseOffset, clip.alignedPoses);
    }
  }

  _retainTextureSlot(texInput) {
    if (texInput && typeof texInput === 'object' && 'textureId' in texInput) {
      this.acquireTexture(texInput);
      return texInput;
    }
    return texInput || null;
  }

  _releaseTextureSlot(texSlot) {
    if (texSlot && typeof texSlot === 'object' && 'textureId' in texSlot) {
      this.releaseTexture(texSlot);
    }
  }

  _extractTextureView(texSlot, fallbackView) {
    if (!texSlot) return fallbackView;
    if (typeof texSlot === 'object' && 'view' in texSlot) {
      return texSlot.view;
    }
    return texSlot;
  }

  _rebuildMaterialBindGroup(mat) {
    const d = this.defaultTextures;
    const t = mat.textures;
    mat.bindGroup = this.gpu.device.createBindGroup({
      label: `${mat.label}_BindGroup`,
      layout: this.materialBindGroupLayout,
      entries: [
        { binding: 0, resource: { buffer: mat.uniformBuffer } },
        { binding: 1, resource: this._extractTextureView(t.albedo, d.white.view) },
        { binding: 2, resource: this._extractTextureView(t.normal, d.flatNormal.view) },
        { binding: 3, resource: this._extractTextureView(t.mr, d.mrDefault.view) },
        { binding: 4, resource: this._extractTextureView(t.emissive, d.linearWhite.view) },
        { binding: 5, resource: this._extractTextureView(t.custom0, d.black.view) },
        { binding: 6, resource: this._extractTextureView(t.custom1, d.black.view) },
        { binding: 7, resource: mat.sampler },
      ],
    });
  }

  createMaterial({
    key = null,
    label = 'Material',
    effect = DefaultPBRShader,
    renderState = null,
    baseColor = [1, 1, 1, 1],
    emissive = [0, 0, 0],
    metallic = 0.0,
    roughness = 0.5,
    ao = 1.0,
    normalScale = 1.0,
    alphaCutoff = 0.5,
    shadingModelId = 0,
    uvTransform = null,
    custom0 = [0, 0, 0, 0],
    custom1 = [0, 0, 0, 0],
    textures = {},
    sampler = null,
    samplerOptions = null,
    persistent = false,
  } = {}) {
    if (key) {
      const existing = this._materialCache.get(key);
      if (existing && !existing.disposed) {
        return existing;
      }
    }

    const { device } = this.gpu;
    const materialId = this._freeMaterialIds.length > 0 ? this._freeMaterialIds.pop() : this.materials.length;

    const staging = MaterialDataSchema.createArray(1);
    const uniformBuffer = device.createBuffer({
      label: `${label}_UBO`,
      size: MaterialDataSchema.byteSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    const normalizedRenderState = {
      alphaMode: renderState?.alphaMode ?? (effect?.alphaMask ? 'mask' : 'opaque'),
      doubleSided: Boolean(renderState?.doubleSided ?? effect?.doubleSided ?? false),
      castShadow: renderState?.castShadow !== undefined ? Boolean(renderState.castShadow) : true,
    };

    const normalizedUvTransform = {
      offset: uvTransform?.offset ? [uvTransform.offset[0] ?? 0, uvTransform.offset[1] ?? 0] : [0, 0],
      scale: uvTransform?.scale ? [uvTransform.scale[0] ?? 1, uvTransform.scale[1] ?? 1] : [1, 1],
      rotation: uvTransform?.rotation ?? 0.0,
    };

    const resolvedSampler = sampler || (samplerOptions ? this.getSampler(samplerOptions) : this.defaultSampler);
    const mat = {
      materialId,
      key,
      label,
      effect,
      shaderPath: effect?.path || effect?.id || DEFAULT_PBR_SHADER_PATH,
      renderState: normalizedRenderState,
      staging,
      uniformBuffer,
      params: {
        baseColor: [...baseColor],
        emissive: [...emissive],
        metallic,
        roughness,
        ao,
        normalScale,
        alphaCutoff,
        shadingModelId,
        uvTransform: normalizedUvTransform,
        custom0: [...custom0],
        custom1: [...custom1],
      },
      textures: {
        albedo: this._retainTextureSlot(textures.albedo),
        normal: this._retainTextureSlot(textures.normal),
        mr: this._retainTextureSlot(textures.mr),
        emissive: this._retainTextureSlot(textures.emissive),
        custom0: this._retainTextureSlot(textures.custom0),
        custom1: this._retainTextureSlot(textures.custom1),
      },
      sampler: resolvedSampler,
      bindGroup: null,
      dirty: false,
      dirtyVersion: 0,
      persistent,
      refCount: 0,
      disposed: false,
    };

    this._writeMaterialUniform(mat);
    this._rebuildMaterialBindGroup(mat);

    this.materials[materialId] = mat;
    if (key) {
      this._materialCache.set(key, mat);
    }
    return mat;
  }

  /**
   * 通过 VFS 加载并校验单文件 `.wgsl` Hook 着色器（按规范化路径缓存与并发去重）
   * @param {string} logicalPath
   */
  async loadShader(logicalPath) {
    const normPath = normalizeLogicalPath(logicalPath);
    const cached = this._shaderCache.get(normPath);
    if (cached) {
      return cached;
    }
    const pending = this._pendingShaderLoads.get(normPath);
    if (pending) {
      return pending;
    }

    const promise = (async () => {
      const code = await this.vfs.readText(normPath);
      if (code.trim()) {
        ShaderAssembler.validateHookCode(normPath, code);
      }
      const shaderObj = {
        id: normPath,
        path: normPath,
        code,
      };
      this._shaderCache.set(normPath, shaderObj);
      return shaderObj;
    })();

    this._pendingShaderLoads.set(normPath, promise);
    try {
      return await promise;
    } finally {
      this._pendingShaderLoads.delete(normPath);
    }
  }

  /**
   * 通过 VFS 加载 `*.material.json` 资产（支持占位纹理立即可用 + 贴图异步热替换与按路径共享合批）
   * @param {string} logicalPath
   * @param {{ persistent?: boolean, awaitTextures?: boolean }} [options]
   */
  async loadMaterial(logicalPath, { persistent = false, awaitTextures = true } = {}) {
    const normPath = normalizeLogicalPath(logicalPath);
    const cached = this._materialCache.get(normPath);
    if (cached && !cached.disposed) {
      return cached;
    }
    const pending = this._pendingMaterialLoads.get(normPath);
    if (pending) {
      return pending;
    }

    const promise = (async () => {
      const json = await this.vfs.readJSON(normPath);
      if (json.version !== undefined && json.version !== 1) {
        throw new Error(`[ResourceManager] Unsupported material version ${json.version} in ${normPath}`);
      }

      const shaderPath = json.shader || DEFAULT_PBR_SHADER_PATH;
      const shader = await this.loadShader(shaderPath);

      const p = json.params || {};
      const rs = json.renderState || {};
      const defaultName = normPath.slice(normPath.lastIndexOf('/') + 1).replace(/\.material\.json$/i, '');

      // 先以 1x1 占位纹理立刻创建材质，保证首帧零等待
      const mat = this.createMaterial({
        key: normPath,
        label: json.name || defaultName || 'Material',
        effect: shader,
        renderState: {
          alphaMode: rs.alphaMode ?? 'opaque',
          doubleSided: Boolean(rs.doubleSided ?? false),
          castShadow: rs.castShadow !== undefined ? Boolean(rs.castShadow) : true,
        },
        baseColor: p.baseColor ?? [1, 1, 1, 1],
        emissive: p.emissive ?? [0, 0, 0],
        metallic: p.metallic ?? 0.0,
        roughness: p.roughness ?? 0.5,
        ao: p.ao ?? 1.0,
        normalScale: p.normalScale ?? 1.0,
        alphaCutoff: p.alphaCutoff ?? 0.5,
        shadingModelId: p.shadingModelId ?? 0,
        uvTransform: p.uvTransform ?? null,
        custom0: p.custom0 ?? [0, 0, 0, 0],
        custom1: p.custom1 ?? [0, 0, 0, 0],
        samplerOptions: json.sampler ?? null,
        persistent,
      });

      const texConfig = json.textures || {};
      const loadTasks = [];
      for (const slot of Object.keys(TEXTURE_SLOT_DEFAULT_COLORSPACE)) {
        const entry = texConfig[slot];
        if (!entry) continue;

        const texPath = typeof entry === 'string' ? entry : entry.path;
        if (!texPath) continue;

        const colorSpace = (typeof entry === 'object' && entry.colorSpace)
          ? entry.colorSpace
          : TEXTURE_SLOT_DEFAULT_COLORSPACE[slot];
        const mipmapped = (typeof entry === 'object' && entry.mipmapped !== undefined)
          ? Boolean(entry.mipmapped)
          : true;

        loadTasks.push(
          this.loadTexture(texPath, { colorSpace, mipmapped, persistent }).then((tex) => [slot, tex])
        );
      }

      if (loadTasks.length > 0) {
        const applyTextures = Promise.all(loadTasks).then((pairs) => {
          if (mat.disposed) return;
          const patch = {};
          for (const [slot, tex] of pairs) {
            patch[slot] = tex;
          }
          this.setMaterialTextures(mat.materialId, patch);
        });
        mat.texturesReadyPromise = applyTextures;
        if (awaitTextures) {
          await applyTextures;
        }
      } else {
        mat.texturesReadyPromise = Promise.resolve();
      }

      return mat;
    })();

    this._pendingMaterialLoads.set(normPath, promise);
    try {
      return await promise;
    } finally {
      this._pendingMaterialLoads.delete(normPath);
    }
  }

  /**
   * 通过 VFS 加载 `.glb`（glTF 2.0）资产，并自动注册 Skeleton、Embedded Texture、Material 与原生 SubMesh
   * @param {string} logicalPath
   * @param {{ persistent?: boolean, decodeTextures?: boolean, shader?: string, lazyAnimations?: boolean, mergeSubMeshes?: boolean }} [options]
   */
  async loadGLB(logicalPath, {
    persistent = false,
    decodeTextures = true,
    shader = DEFAULT_PBR_SHADER_PATH,
    lazyAnimations = false,
    mergeSubMeshes = false,
  } = {}) {
    const normPath = normalizeLogicalPath(logicalPath);
    const glbDir = normPath.slice(0, normPath.lastIndexOf('/'));
    const rawBuf = await this.vfs.readAll(normPath);
    const parsed = parseGLB(rawBuf, { lazyAnimations });
    const shaderObj = await this.loadShader(shader);

    // 1. 注册骨架（GLBParser 已完成拓扑排序）
    const skeletons = parsed.skins.map((skin, idx) => {
      const skel = this.registerSkeleton({
        key: `${normPath}#skin:${idx}`,
        label: skin.name,
        parentIndices: skin.parentIndices,
        restPos: skin.restPos,
        restRot: skin.restRot,
        restScale: skin.restScale,
        inverseBindMatrices: skin.inverseBindMatrices,
        jointNames: skin.jointNames,
        persistent,
      });
      skel.jointNodes = skin.jointNodes;
      skel.nodeToJoint = new Map();
      for (let j = 0; j < skin.jointNodes.length; j++) {
        skel.nodeToJoint.set(skin.jointNodes[j], j);
      }
      return skel;
    });

    // 2. 按需解码内嵌或外部图片纹理（区分 sRGB / linear 缓存键）
    const textures = new Map();
    const decodeEmbeddedImage = async (imgIdx, colorSpace) => {
      if (imgIdx < 0 || !decodeTextures || typeof createImageBitmap !== 'function') return null;
      const img = parsed.images[imgIdx];
      if (!img) return null;
      if (!img.bytes) {
        if (img.uri && !img.uri.startsWith('data:')) {
          const extPath = normalizeLogicalPath(`${glbDir}/${img.uri}`);
          if (this.vfs.exists(extPath)) {
            return this.loadTexture(extPath, { colorSpace, mipmapped: true, persistent });
          }
        }
        return null;
      }
      const key = `${normPath}#img:${imgIdx}`;
      const cacheKey = this.makeTextureCacheKey(key, { colorSpace, mipmapped: true });
      if (textures.has(cacheKey)) return textures.get(cacheKey);

      const tex = await this.loadSharedTexture(key, { colorSpace, mipmapped: true }, async () => {
        const blob = new Blob([img.bytes], { type: img.mimeType || 'image/png' });
        const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
        const width = bitmap.width;
        const height = bitmap.height;
        const format = colorSpace === 'srgb' ? 'rgba8unorm-srgb' : 'rgba8unorm';
        const mipLevelCount = Math.floor(Math.log2(Math.max(width, height))) + 1;
        const renderAttachmentFlag = typeof GPUTextureUsage !== 'undefined' && GPUTextureUsage.RENDER_ATTACHMENT
          ? GPUTextureUsage.RENDER_ATTACHMENT
          : 16;

        const gpuTex = this.gpu.device.createTexture({
          label: `${normPath}#img:${imgIdx}`,
          size: [width, height, 1],
          mipLevelCount,
          format,
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | renderAttachmentFlag,
        });
        this.gpu.device.queue.copyExternalImageToTexture({ source: bitmap }, { texture: gpuTex, mipLevel: 0 }, [width, height]);
        bitmap.close?.();
        if (mipLevelCount > 1) {
          this._generateMipmaps(gpuTex, format, mipLevelCount);
        }

        let byteSize = 0;
        let w = width;
        let h = height;
        for (let m = 0; m < mipLevelCount; m++) {
          byteSize += w * h * 4;
          w = Math.max(1, w >> 1);
          h = Math.max(1, h >> 1);
        }
        return { label: img.name, texture: gpuTex, width, height, format, byteSize, persistent };
      });
      textures.set(cacheKey, tex);
      return tex;
    };

    // 3. 创建材质（遵循 MaterialFormat.md 的 glTF 映射规范）
    const materials = [];
    for (let i = 0; i < parsed.materials.length; i++) {
      const m = parsed.materials[i];
      const [albedoTex, normalTex, mrTex, emissiveTex] = await Promise.all([
        decodeEmbeddedImage(m.textureIndices.albedo, 'srgb'),
        decodeEmbeddedImage(m.textureIndices.normal, 'linear'),
        decodeEmbeddedImage(m.textureIndices.mr, 'linear'),
        decodeEmbeddedImage(m.textureIndices.emissive, 'srgb'),
      ]);

      const mat = this.createMaterial({
        key: `${normPath}#mat:${i}`,
        label: m.name,
        effect: shaderObj,
        renderState: m.renderState,
        ...m.params,
        textures: {
          albedo: albedoTex,
          normal: normalTex,
          mr: mrTex,
          emissive: emissiveTex,
        },
        samplerOptions: m.samplerOptions,
        persistent,
      });
      materials.push(mat);
    }

    // 4. 注册网格与原生 SubMesh（同 meshDef 的多图元自动合入单份 VB/SkinVB/IB；mergeSubMeshes=true 时按同骨架跨 mesh 合并）
    const registerPrimGroup = (groupKey, groupLabel, skinIndex, prims) => {
      const skel = skinIndex >= 0 ? skeletons[skinIndex] : null;
      const gpuMesh = this.registerMesh({
        key: groupKey,
        label: groupLabel,
        primitives: prims,
        skeleton: skel,
        persistent,
      });
      const primMaterials = prims.map((prim) => (prim.materialIndex >= 0 ? materials[prim.materialIndex] : null));
      return {
        name: groupLabel,
        skinIndex,
        mesh: gpuMesh,
        materials: primMaterials,
        skeleton: skel,
        primitives: prims.map((prim, pIdx) => ({
          mesh: gpuMesh,
          subMeshIndex: pIdx,
          subMesh: gpuMesh.subMeshes[pIdx],
          materialIndex: prim.materialIndex,
          material: primMaterials[pIdx],
          skeleton: skel,
        })),
      };
    };

    let meshes;
    if (mergeSubMeshes) {
      const groupsBySkin = new Map();
      for (let mIdx = 0; mIdx < parsed.meshes.length; mIdx++) {
        const meshDef = parsed.meshes[mIdx];
        if (!meshDef.primitives || meshDef.primitives.length === 0) continue;
        const sIdx = meshDef.skinIndex;
        let grp = groupsBySkin.get(sIdx);
        if (!grp) {
          grp = [];
          groupsBySkin.set(sIdx, grp);
        }
        for (const prim of meshDef.primitives) {
          grp.push(prim);
        }
      }
      meshes = [];
      for (const [sIdx, prims] of groupsBySkin.entries()) {
        const label = sIdx >= 0 ? `${skeletons[sIdx]?.label || `skin_${sIdx}`}_Merged` : `${normPath}_StaticMerged`;
        meshes.push(registerPrimGroup(`${normPath}#merged:skin_${sIdx}`, label, sIdx, prims));
      }
    } else {
      meshes = parsed.meshes
        .filter((meshDef) => meshDef.primitives && meshDef.primitives.length > 0)
        .map((meshDef, mIdx) =>
          registerPrimGroup(`${normPath}#mesh:${mIdx}`, meshDef.name, meshDef.skinIndex, meshDef.primitives)
        );
    }

    const animationNameMap = new Map();
    const allAnimationNames = [];
    const allAnimNameSet = new Set();
    for (let i = 0; i < (parsed.animations?.length ?? 0); i++) {
      const n = parsed.animations[i]?.name;
      if (n && !animationNameMap.has(n)) {
        animationNameMap.set(n, i);
        allAnimationNames.push(n);
        allAnimNameSet.add(n);
      }
    }

    // 解析主模型 glTF extras.externalAnimations（由 GLBEditor 写入的外部动画自动索引）
    let externalAnimations = null;
    const rawExtAnims = parsed.extras?.externalAnimations;
    if (rawExtAnims && Array.isArray(rawExtAnims.files) && rawExtAnims.clips && typeof rawExtAnims.clips === 'object') {
      const resolvedFiles = rawExtAnims.files.map((rel) =>
        rel.startsWith('/') ? normalizeLogicalPath(rel) : normalizeLogicalPath(`${glbDir}/${rel}`)
      );
      const extClipsMap = new Map();
      for (const [clipName, tuple] of Object.entries(rawExtAnims.clips)) {
        if (!Array.isArray(tuple) || tuple.length < 2) continue;
        const filePath = resolvedFiles[tuple[0]];
        if (!filePath) continue;
        extClipsMap.set(clipName, {
          path: filePath,
          animIndex: tuple[1] | 0,
          duration: typeof tuple[2] === 'number' ? tuple[2] : 0,
        });
        if (!allAnimNameSet.has(clipName)) {
          allAnimationNames.push(clipName);
          allAnimNameSet.add(clipName);
        }
      }
      externalAnimations = {
        files: resolvedFiles,
        clips: extClipsMap,
      };
    }

    return {
      path: normPath,
      extras: parsed.extras ?? null,
      meshes,
      skeletons,
      materials,
      textures: Array.from(textures.values()),
      nodes: parsed.nodes,
      scenes: parsed.scenes,
      animations: parsed.animations,
      animationNameMap,
      externalAnimations,
      allAnimationNames,
      _allAnimNameSet: allAnimNameSet,
      _loadedAnimGlbPaths: new Set(),
      hasAnimation(name) {
        return allAnimNameSet.has(name);
      },
      decodeAnimation: parsed.decodeAnimation,
      raw: parsed,
    };
  }

  retainMaterial(matOrId) {
    const mat = typeof matOrId === 'number' ? this.materials[matOrId] : matOrId;
    if (mat && !mat.disposed) mat.refCount++;
    return mat;
  }

  releaseMaterial(matOrId, force = false) {
    const mat = typeof matOrId === 'number' ? this.materials[matOrId] : matOrId;
    if (!mat || mat.disposed) return;
    mat.refCount = Math.max(0, mat.refCount - 1);
    if (force || (!mat.persistent && mat.refCount === 0)) {
      mat.disposed = true;
      if (mat.key && this._materialCache.get(mat.key) === mat) {
        this._materialCache.delete(mat.key);
      }
      for (const slot of Object.keys(mat.textures)) {
        this._releaseTextureSlot(mat.textures[slot]);
        mat.textures[slot] = null;
      }
      this.materials[mat.materialId] = null;
      this._freeMaterialIds.push(mat.materialId);
      if (mat.uniformBuffer) {
        this._pendingDestroyResources.push(mat.uniformBuffer);
      }
    }
  }

  _markMaterialDirty(mat) {
    this.materialDirtyVersion++;
    mat.dirty = true;
    mat.dirtyVersion = this.materialDirtyVersion;
  }

  /**
   * 替换材质贴图或采样器并触发逐级 Dirty（重建 bindGroup -> 通知受影响 Scene 的 bucketsDirty）
   */
  setMaterialTextures(materialId, texturePatch = {}, sampler = null) {
    const mat = this.materials[materialId];
    if (!mat || mat.disposed) return;

    let changed = false;
    for (const slot of ['albedo', 'normal', 'mr', 'emissive', 'custom0', 'custom1']) {
      if (slot in texturePatch) {
        const nextTex = this._retainTextureSlot(texturePatch[slot]);
        this._releaseTextureSlot(mat.textures[slot]);
        mat.textures[slot] = nextTex;
        changed = true;
      }
    }
    if (sampler && sampler !== mat.sampler) {
      mat.sampler = sampler;
      changed = true;
    }

    if (changed) {
      this._rebuildMaterialBindGroup(mat);
      this._markMaterialDirty(mat);
    }
  }

  updateMaterial(materialId, patch) {
    const mat = this.materials[materialId];
    if (!mat || mat.disposed) return;

    const { textures, sampler, samplerOptions, effect, ...uniformPatch } = patch;
    if (Object.keys(uniformPatch).length > 0) {
      Object.assign(mat.params, uniformPatch);
      this._writeMaterialUniform(mat);
    }

    let needRebuild = false;
    if (effect && effect !== mat.effect) {
      mat.effect = effect;
      needRebuild = true;
    }
    if (textures) {
      for (const slot of ['albedo', 'normal', 'mr', 'emissive', 'custom0', 'custom1']) {
        if (slot in textures) {
          const nextTex = this._retainTextureSlot(textures[slot]);
          this._releaseTextureSlot(mat.textures[slot]);
          mat.textures[slot] = nextTex;
          needRebuild = true;
        }
      }
    }
    const nextSampler = sampler || (samplerOptions ? this.getSampler(samplerOptions) : null);
    if (nextSampler && nextSampler !== mat.sampler) {
      mat.sampler = nextSampler;
      needRebuild = true;
    }

    if (needRebuild) {
      if (textures || nextSampler) {
        this._rebuildMaterialBindGroup(mat);
      }
      this._markMaterialDirty(mat);
    }
  }

  /**
   * 在命令提交后安全延迟销毁已替换/释放的 GPU 资源，确保队列中正在执行的命令不受影响
   */
  flushPendingDestroys() {
    if (this._pendingDestroyResources.length === 0) return;
    const batch = this._pendingDestroyResources;
    this._pendingDestroyResources = [];

    const destroyBatch = () => {
      for (const res of batch) {
        res?.destroy?.();
      }
    };

    const queue = this.gpu.device?.queue;
    if (queue && typeof queue.onSubmittedWorkDone === 'function') {
      queue.onSubmittedWorkDone().then(destroyBatch).catch(destroyBatch);
    } else {
      destroyBatch();
    }
  }

  _writeMaterialUniform(mat) {
    const { f32, u32, buffer } = mat.staging;
    const fOff = MaterialDataSchema.f32Offsets;
    const uOff = MaterialDataSchema.u32Offsets;
    const p = mat.params;
    const uvT = p.uvTransform || { offset: [0, 0], scale: [1, 1], rotation: 0.0 };

    f32.set(p.baseColor, fOff.baseColor);
    f32.set(p.emissive, fOff.emissive);
    f32[fOff.metallic] = p.metallic;
    f32[fOff.roughness] = p.roughness;
    f32[fOff.ao] = p.ao;
    f32[fOff.alphaCutoff] = p.alphaCutoff;
    u32[uOff.shadingModelId] = p.shadingModelId;

    f32[fOff.uvOffsetScale + 0] = uvT.offset[0] ?? 0.0;
    f32[fOff.uvOffsetScale + 1] = uvT.offset[1] ?? 0.0;
    f32[fOff.uvOffsetScale + 2] = uvT.scale[0] ?? 1.0;
    f32[fOff.uvOffsetScale + 3] = uvT.scale[1] ?? 1.0;
    f32[fOff.uvRotation] = uvT.rotation ?? 0.0;
    f32[fOff.normalScale] = p.normalScale ?? 1.0;
    u32[uOff.pad0] = 0;
    u32[uOff.pad1] = 0;

    f32.set(p.custom0, fOff.custom0);
    f32.set(p.custom1, fOff.custom1);

    this.gpu.device.queue.writeBuffer(mat.uniformBuffer, 0, buffer);
  }

  dispose() {
    for (const m of this.meshes) {
      if (!m) continue;
      m.vertexBuffer?.destroy();
      m.skinVertexBuffer?.destroy();
      m.indexBuffer?.destroy();
    }
    this.sharedSkeletonBuffer?.destroy();
    this.sharedClipPosesBuffer?.destroy();
    this.sharedClipMetaBuffer?.destroy();
    for (const mat of this.materials) {
      if (!mat) continue;
      mat.uniformBuffer?.destroy();
    }
    for (const tex of this.textures) {
      if (!tex) continue;
      tex.texture?.destroy();
    }
    for (const res of this._pendingDestroyResources) {
      res?.destroy?.();
    }
    this._pendingDestroyResources.length = 0;
    for (const key of Object.keys(this.defaultTextures)) {
      this.defaultTextures[key].texture.destroy();
    }
  }
}

/**
 * 常用内置几何体构建辅助
 */
export function createBoxMesh(resourceMgr, label = 'UnitBox') {
  const faces = [
    // +Z
    { n: [0, 0, 1], t: [1, 0, 0, 1], p: [[-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]] },
    // -Z
    { n: [0, 0, -1], t: [-1, 0, 0, 1], p: [[0.5, -0.5, -0.5], [-0.5, -0.5, -0.5], [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5]] },
    // +Y
    { n: [0, 1, 0], t: [1, 0, 0, 1], p: [[-0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5]] },
    // -Y
    { n: [0, -1, 0], t: [1, 0, 0, 1], p: [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [-0.5, -0.5, 0.5]] },
    // +X
    { n: [1, 0, 0], t: [0, 0, -1, 1], p: [[0.5, -0.5, 0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5]] },
    // -X
    { n: [-1, 0, 0], t: [0, 0, 1, 1], p: [[-0.5, -0.5, -0.5], [-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5], [-0.5, 0.5, -0.5]] },
  ];

  const positions = [];
  const normals = [];
  const uvs = [];
  const tangents = [];
  const indices = [];
  const faceUV = [[0, 1], [1, 1], [1, 0], [0, 0]];

  faces.forEach((f, fi) => {
    const base = fi * 4;
    for (let i = 0; i < 4; i++) {
      positions.push(...f.p[i]);
      normals.push(...f.n);
      uvs.push(...faceUV[i]);
      tangents.push(...f.t);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });

  return resourceMgr.registerMesh({
    label,
    positions,
    normals,
    uvs,
    tangents,
    indices,
    bounds: [0, 0, 0, Math.sqrt(0.75)],
    persistent: true,
  });
}

export function createSphereMesh(resourceMgr, label = 'UnitSphere', rings = 12, segments = 20) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const tangents = [];
  const indices = [];

  for (let y = 0; y <= rings; y++) {
    const v = y / rings;
    const phi = v * Math.PI;
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);

    for (let x = 0; x <= segments; x++) {
      const u = x / segments;
      const theta = u * Math.PI * 2;
      const nx = -sinPhi * Math.cos(theta);
      const ny = cosPhi;
      const nz = sinPhi * Math.sin(theta);

      positions.push(nx, ny, nz);
      normals.push(nx, ny, nz);
      uvs.push(u, v);
      tangents.push(Math.sin(theta), 0, Math.cos(theta), 1);
    }
  }

  for (let y = 0; y < rings; y++) {
    for (let x = 0; x < segments; x++) {
      const a = y * (segments + 1) + x;
      const b = a + segments + 1;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }

  return resourceMgr.registerMesh({
    label,
    positions,
    normals,
    uvs,
    tangents,
    indices,
    bounds: [0, 0, 0, 1.0],
    persistent: true,
  });
}
