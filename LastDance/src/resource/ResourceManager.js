/**
 * ResourceManager：跨场景共享资产门面（DrawBucket 按 Scene 独立管理）。
 * 内部职责委托给 TextureStore、MeshAndGLBLoader、AnimationResourceStore 与 MaterialStore。
 */

import { getSharedLayouts } from '../rhi/SharedLayouts.js';
import { PagedSlabAllocator } from '../rhi/PagedSlabAllocator.js';
import { VirtualFileSystem, MemoryFileSystem } from './VirtualFileSystem.js';
import { ElectronLocalFileSystem } from './ElectronLocalFileSystem.js';
import { ManifestManager } from './ManifestManager.js';
import { TextureStreaming } from './TextureStreaming.js';
import { HttpFileSystem } from './HttpFileSystem.js';
import { TextureStore } from './TextureStore.js';
import { MeshAndGLBLoader, createBoxMesh, createSphereMesh, createCylinderMesh } from './MeshAndGLBLoader.js';
import { AnimationResourceStore, ClipPosePoolAllocator } from './AnimationResourceStore.js';
import { loadAnimSMFromVFS } from '../anim/AnimSMLoader.js';
import {
  MaterialStore,
  DEFAULT_PBR_SHADER_PATH,
  BUILTIN_PBR_WGSL,
  DefaultPBRShader,
  DefaultSkinnedPBRShader,
} from './MaterialStore.js';

export {
  DEFAULT_PBR_SHADER_PATH,
  DefaultPBRShader,
  DefaultSkinnedPBRShader,
  createBoxMesh,
  createSphereMesh,
  createCylinderMesh,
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
    this._pendingAnimSMLoads = new Map();
    this._pendingDestroyResources = [];

    this.skeletonSlabAllocator = new PagedSlabAllocator(2);
    this.sharedSkeletonBuffer = null;
    this._skeletonCpuMirror = null;

    this.clipPosePool = new ClipPosePoolAllocator(65536);
    /** LRU 空闲动画缓存预算（单位：LocalBonePose 数量；524288 ≈ 24 MB） */
    this.clipCacheBudgetPoses = 524288;
    this.sharedClipPosesBuffer = null;
    this._clipPosesCapacity = 0;
    this.sharedClipMetaBuffer = null;
    this._clipMetaCapacity = 0;
    this.sharedBoneMaskBuffer = null;
    this._boneMaskCpuMirror = null;
    this._boneMaskCursor = 0;
    this._boneMaskCache = new Map();
    this._animSMCache = new Map();
    this.gpuClipBufferVersion = 0;

    this.materialDirtyVersion = 0;
    this.gpuTextureBytes = 0;

    this._mipmapShaderModule = null;
    this._mipmapBindGroupLayout = null;
    this._mipmapPipelines = new Map();

    this.streaming = new TextureStreaming(this);
    this._textureStore = new TextureStore(this);
    this._meshLoader = new MeshAndGLBLoader(this);
    this._animStore = new AnimationResourceStore(this);
    this._materialStore = new MaterialStore(this);
  }

  init() {
    this.materialBindGroupLayout = getSharedLayouts(this.gpu).materialGroup3Layout;
    this.defaultSampler = this.getSampler();

    this.defaultTextures = {
      white: this._textureStore.createSolidTexture('DefaultWhite', [255, 255, 255, 255], 'rgba8unorm-srgb'),
      linearWhite: this._textureStore.createSolidTexture('DefaultLinearWhite', [255, 255, 255, 255], 'rgba8unorm'),
      flatNormal: this._textureStore.createSolidTexture('DefaultNormal', [128, 128, 255, 255], 'rgba8unorm'),
      mrDefault: this._textureStore.createSolidTexture('DefaultMR', [255, 255, 255, 255], 'rgba8unorm'),
      black: this._textureStore.createSolidTexture('DefaultBlack', [0, 0, 0, 255], 'rgba8unorm'),
      blackArray3: this._textureStore.createSolidTextureArray('DefaultBlackArray3', [0, 0, 0, 0], 'rgba8unorm', 3),
      neutralDirArray3: this._textureStore.createSolidTextureArray('DefaultNeutralDirArray3', [128, 128, 128, 255], 'rgba8unorm', 3),
      whiteArray1: this._textureStore.createSolidTextureArray('DefaultWhiteArray1', [255, 255, 255, 255], 'rgba8unorm', 1),
      flatNormalArray1: this._textureStore.createSolidTextureArray('DefaultNormalArray1', [128, 128, 255, 255], 'rgba8unorm', 1),
    };

    this._animStore.ensureSkeletonBuffer(this.skeletonSlabAllocator.totalCapacityBones);
    this._animStore.ensureClipPosesBuffer(this.clipPosePool.totalCapacityPoses);
    this._animStore.ensureClipMetaBuffer(64);
    this._animStore.ensureBoneMaskBuffer(64);
  }

  async mountElectronLocalFS({ priority = 1000, bridge = globalThis.lastdanceFS } = {}) {
    if (!ElectronLocalFileSystem.isAvailable(bridge)) {
      return null;
    }
    const localFS = new ElectronLocalFileSystem({ bridge });
    await localFS.init();
    this.vfs.mountOverlay(localFS, priority);
    this.electronLocalFS = localFS;
    localFS.onRefresh = () => this.streaming.refresh();
    return localFS;
  }

  /**
   * @param {{ manifestUrl?: string, fetchImpl?: typeof fetch, cacheDB?: import('./PakCacheDB.js').PakCacheDB, baseUrl?: string }} [options]
   */
  async mountWebAssets({ manifestUrl = './manifest.json', fetchImpl, cacheDB, baseUrl } = {}) {
    const manager = new ManifestManager(this.vfs, { fetchImpl, cacheDB, baseUrl });
    await manager.loadRootManifest(manifestUrl);
    const spec = manager.rootManifest?.httpAssets;
    if (spec) {
      const boot = manager.mountedPaks.get('boot')?.provider;
      if (boot) boot.stripAssets = true;
      const http = new HttpFileSystem({
        baseUrl:manager._resolveUrl(spec.baseUrl), fetchImpl, batch:spec.batch, stripAssets:true
      });
      this.vfs.mount('/',http,spec.priority ?? -10);
      this.httpFS = http;
    }
    this.manifestManager = manager;
    return manager;
  }

  setTextureBudgetBytes(bytes) {
    if (Number.isFinite(bytes) && bytes > 0) {
      this.streaming.maxResidentBytes = bytes;
    }
  }

  // --- 纹理与采样器（委托 TextureStore） ---
  makeTextureCacheKey(key, opts) { return this._textureStore.makeTextureCacheKey(key, opts); }
  getSampler(opts) { return this._textureStore.getSampler(opts); }
  registerTexture(opts) { return this._textureStore.registerTexture(opts); }
  createTextureFromSource(source, opts) { return this._textureStore.createTextureFromSource(source, opts); }
  getSharedTexture(key, opts) { return this._textureStore.getSharedTexture(key, opts); }
  loadTexture(logicalPath, opts) { return this._textureStore.loadTexture(logicalPath, opts); }
  loadSharedTexture(key, opts, asyncLoader) { return this._textureStore.loadSharedTexture(key, opts, asyncLoader); }
  acquireTexture(texOrId) { return this._textureStore.acquireTexture(texOrId); }
  releaseTexture(texOrId, force = false) { return this._textureStore.releaseTexture(texOrId, force); }
  _generateMipmaps(texture, format, mipLevelCount) { return this._textureStore._generateMipmaps(texture, format, mipLevelCount); }

  // --- 网格与 GLB（委托 MeshAndGLBLoader） ---
  registerMesh(opts) { return this._meshLoader.registerMesh(opts); }
  getSharedMesh(key) { return this._meshLoader.getSharedMesh(key); }
  loadSharedMesh(key, asyncLoader) { return this._meshLoader.loadSharedMesh(key, asyncLoader); }
  retainMesh(meshOrId) { return this._meshLoader.retainMesh(meshOrId); }
  releaseMesh(meshOrId, force = false) { return this._meshLoader.releaseMesh(meshOrId, force); }
  /**
   * @param {string} logicalPath
   * @param {{ persistent?: boolean, decodeTextures?: boolean, shader?: string, lazyAnimations?: boolean, mergeSubMeshes?: boolean }} [opts]
   */
  loadGLB(logicalPath, opts = {}) {
    return this._meshLoader.loadGLB(logicalPath, { shader: DEFAULT_PBR_SHADER_PATH, ...opts });
  }

  // --- 骨架与动画剪辑（委托 AnimationResourceStore） ---
  registerSkeleton(opts) { return this._animStore.registerSkeleton(opts); }
  retainSkeleton(skelOrId) { return this._animStore.retainSkeleton(skelOrId); }
  releaseSkeleton(skelOrId, force = false) { return this._animStore.releaseSkeleton(skelOrId, force); }
  registerAnimationClip(opts) { return this._animStore.registerAnimationClip(opts); }
  ensureGLBAnimationClip(glbAsset, animIndexOrName, opts) { return this._animStore.ensureGLBAnimationClip(glbAsset, animIndexOrName, opts); }
  ensureGLBAnimationClipAsync(glbAsset, animIndexOrName, opts) { return this._animStore.ensureGLBAnimationClipAsync(glbAsset, animIndexOrName, opts); }
  loadAnimationGLB(logicalPath, targetGlbAsset = null, opts) { return this._animStore.loadAnimationGLB(logicalPath, targetGlbAsset, opts); }
  retainAnimationClip(clipOrId) { return this._animStore.retainAnimationClip(clipOrId); }
  releaseAnimationClip(clipOrId, force = false) { return this._animStore.releaseAnimationClip(clipOrId, force); }
  registerBoneMask(skeleton, maskDef) { return this._animStore.registerBoneMask(skeleton, maskDef); }

  /**
   * 从 VFS / Pak 零改码加载 `*.animSM.js` 动画状态机蓝图类
   * @param {string} logicalPath
   * @param {{ forceReload?: boolean }} [opts]
   */
  async loadAnimSM(logicalPath, { forceReload = false } = {}) {
    if (!forceReload && this._animSMCache.has(logicalPath)) {
      return this._animSMCache.get(logicalPath);
    }
    if (!forceReload && this._pendingAnimSMLoads.has(logicalPath)) {
      return this._pendingAnimSMLoads.get(logicalPath);
    }
    const task = (async () => {
      const BlueprintClass = await loadAnimSMFromVFS(this.vfs, logicalPath);
      this._animSMCache.set(logicalPath, BlueprintClass);
      return BlueprintClass;
    })();
    this._pendingAnimSMLoads.set(logicalPath, task);
    try {
      return await task;
    } finally {
      this._pendingAnimSMLoads.delete(logicalPath);
    }
  }

  async reloadAnimSM(logicalPath) {
    this._animSMCache.delete(logicalPath);
    return this.loadAnimSM(logicalPath, { forceReload: true });
  }

  // --- 材质与着色器（委托 MaterialStore） ---
  createMaterial(opts) { return this._materialStore.createMaterial(opts); }
  loadShader(logicalPath) { return this._materialStore.loadShader(logicalPath); }
  loadMaterial(logicalPath, opts) { return this._materialStore.loadMaterial(logicalPath, opts); }
  retainMaterial(matOrId) { return this._materialStore.retainMaterial(matOrId); }
  releaseMaterial(matOrId, force = false) { return this._materialStore.releaseMaterial(matOrId, force); }
  setMaterialTextures(materialId, texturePatch = {}, sampler = null) { return this._materialStore.setMaterialTextures(materialId, texturePatch, sampler); }
  updateMaterial(materialId, patch) { return this._materialStore.updateMaterial(materialId, patch); }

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

  dispose() {
    this.streaming.dispose();
    for (const m of this.meshes) {
      if (!m) continue;
      m.vertexBuffer?.destroy();
      m.skinVertexBuffer?.destroy();
      m.indexBuffer?.destroy();
    }
    this.sharedSkeletonBuffer?.destroy();
    this.sharedClipPosesBuffer?.destroy();
    this.sharedClipMetaBuffer?.destroy();
    this.sharedBoneMaskBuffer?.destroy();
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
