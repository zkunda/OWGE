/**
 * Scene：独立的 GPU-Driven 场景实例（引擎支持同时创建并切换多个 Scene）。
 *
 * 四层 Uniform/BindGroup 归属：
 * - @group(1) Scene Tier：每个 Scene 独享自己的 SceneUniforms（sceneTime/gravity/wind/ambient/custom0..1）
 *   以及 SceneNode[] 存储缓冲，供本场景下所有 SceneNode / 材质 / 灯光 / 粒子共享。
 *   - computeGroup1：nodes 可读写，供 TransformUpdate Compute Pass 使用
 *   - sharedReadGroup1：nodes 只读，供 Culling / Geometry / Shadow / Lighting 共享
 */

import { LevelPageAllocator, INVALID_ID, PAGE_SIZE } from './LevelPageAllocator.js';
import { GPUParticleSystem } from './GPUParticleSystem.js';
import { GPUAnimationSystem } from './GPUAnimationSystem.js';
import { PhysicsDebugDraw } from './PhysicsDebugDraw.js';
import { SkinMesh } from './SkinMesh.js';
import { SceneUniformSchema, SceneNodeSchema, NodePatchSchema, BakeEnvUniformSchema } from '../rhi/StructSchema.js';
import { getSharedLayouts } from '../rhi/SharedLayouts.js';
import { PagedSlabAllocator } from '../rhi/PagedSlabAllocator.js';
import {
  buildPatchNodesWGSL,
  buildTransformUpdateWGSL,
} from '../shaders/compute/scene_compute.wgsl.js';

export const NODE_FLAG_ACTIVE      = 1 << 0;
export const NODE_FLAG_VISIBLE     = 1 << 1;
export const NODE_FLAG_CAST_SHADOW = 1 << 2;
export const NODE_FLAG_LOCAL_DIRTY = 1 << 3;

const LEVEL_UNIFORM_STRIDE = 256;
const MAX_LEVELS = 32;

/** @type {WeakMap<import('../rhi/GPUContext.js').GPUContext, Promise<object>>} */
const sharedPipelineCache = new WeakMap();

async function getSharedScenePipelines(gpu) {
  let promise = sharedPipelineCache.get(gpu);
  if (promise) return promise;

  promise = (async () => {
    const { device } = gpu;
    const layouts = getSharedLayouts(gpu);
    const patchModule = await gpu.createShaderModule('PatchNodesCS', buildPatchNodesWGSL());
    const transformModule = await gpu.createShaderModule('TransformUpdateCS', buildTransformUpdateWGSL());

    const patchPipeline = gpu.trackValidation('Create_PatchNodesPipeline', () =>
      device.createComputePipeline({
        label: 'PatchNodesPipeline',
        layout: 'auto',
        compute: { module: patchModule, entryPoint: 'cs_patch' },
      })
    );

    const transformLevelGroup2Layout = device.createBindGroupLayout({
      label: 'Tier2_TransformLevelGroupLayout',
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.COMPUTE,
          buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 16 },
        },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
      ],
    });

    const transformPipeline = gpu.trackValidation('Create_TransformUpdatePipeline', () =>
      device.createComputePipeline({
        label: 'TransformUpdatePipeline',
        layout: device.createPipelineLayout({
          label: 'TransformPipelineLayout',
          bindGroupLayouts: [
            layouts.engineGroupLayout,
            layouts.sceneComputeGroup1Layout,
            transformLevelGroup2Layout,
          ],
        }),
        compute: { module: transformModule, entryPoint: 'cs_transform' },
      })
    );

    return {
      patchPipeline,
      transformPipeline,
      transformLevelGroup2Layout,
    };
  })();

  sharedPipelineCache.set(gpu, promise);
  return promise;
}

export class Scene {
  /**
   * @param {import('../rhi/GPUContext.js').GPUContext} gpu
   * @param {{ name?: string, maxPages?: number, resources?: import('../resource/ResourceManager.js').ResourceManager }} [options]
   */
  constructor(gpu, { name = 'Scene', maxPages = 256, resources = null } = {}) {
    this.gpu = gpu;
    this.name = name;
    this.resources = resources;
    this.allocator = new LevelPageAllocator(maxPages);
    this.maxPages = maxPages;
    this.maxNodes = maxPages * PAGE_SIZE;

    this.localPos = new Float32Array(this.maxNodes * 3);
    this.localRot = new Float32Array(this.maxNodes * 4);
    this.localScale = new Float32Array(this.maxNodes * 3);
    this.localBounds = new Float32Array(this.maxNodes * 4);
    this.flags = new Uint32Array(this.maxNodes);
    this.meshIds = new Uint32Array(this.maxNodes).fill(INVALID_ID);
    this.streamingPlayerNodeId = INVALID_ID;
    this.renderNodes = new Set();
    this.materialIds = new Uint32Array(this.maxNodes).fill(INVALID_ID);
    this.bucketIds = new Uint32Array(this.maxNodes).fill(INVALID_ID);
    this.bucketCounts = new Uint16Array(this.maxNodes);
    this.skinOffsets = new Uint32Array(this.maxNodes).fill(INVALID_ID);
    this.animFlags = new Uint32Array(this.maxNodes);
    this.nodeCustom0 = new Uint32Array(this.maxNodes);
    this.nodeCustom1 = new Uint32Array(this.maxNodes);

    this.boneSlabAllocator = new PagedSlabAllocator(2);
    this.boneMatricesBuffer = null;
    this._boneMatricesCapacity = 0;
    this.bindGroupVersion = 0;

    /** @type {Set<number>} */
    this.dirtyNodes = new Set();
    this.dispatchTable = null;

    this.buckets = [];
    this.bucketLookup = new Map();
    this.bucketGroupLookup = new Map();
    this.bucketsDirty = true;
    /** @type {import('./TerrainSystem.js').TerrainSystem | null} */
    this.terrain = null;

    // Tier 1: Scene 独享时间、物理环境与自定义全局参数（供全场景节点/材质/粒子共享）
    this.sceneTime = 0;
    this.timeScale = 1.0;
    this.paused = false;
    this.ambient = {
      color: [0.22, 0.26, 0.34],
      intensity: 0.65,
    };
    this.gravity = [0.0, -9.81, 0.0];
    this.wind = [1.0, 0.0, 0.0, 0.4]; // xyz = direction, w = strength
    this.custom0 = [0.0, 0.0, 0.0, 0.0];
    this.custom1 = [0.0, 0.0, 0.0, 0.0];

    this.dirLight = {
      direction: [-0.55, -0.8, -0.45],
      color: [1.0, 0.96, 0.88],
      intensity: 3.2,
      shadowLayer: 0,
      shadowBias: 0.0025,
      normalBias: 0.05,
      shadowExtent: 14,
    };
    this.pointLights = [];

    this.sceneUniformStaging = SceneUniformSchema.createArray(1);
    this.bakeEnv = {
      skyShL0: [0.35, 0.45, 0.65],
      bakeLightScale: 1.0,
      skyShL1x: [0.0, 0.0, 0.0],
      envScale: 1.0,
      skyShL1y: [0.15, 0.2, 0.3],
      dirBounceScale: 1.0,
      skyShL1z: [0.0, 0.0, 0.0],
      skyBounceScale: 1.0,
      sunColor: [1.0, 0.96, 0.88],
      bakeAoRate: 1.0,
      ambientFallback: [0.22, 0.26, 0.34],
      bakeGiRate: 1.0,
    };
    this.bakeEnvStaging = BakeEnvUniformSchema.createArray(1);
    this.bakeEnvBuffer = null;
    this.bakeEnvDirty = true;
    this.instanceBakeSTBuffer = null;
    this.instanceBakeSTCount = 0;
    this.bakeTiles = new Map();
    this.terrainTextureArrays = { alb: null, cmb: null };
    this._bakeStreamObservers = new Set();
    this._retainedBakeTextures = [];
    this.bakeGroupVersion = 0;

    this.particles = new GPUParticleSystem(gpu, this);
    this.animations = new GPUAnimationSystem(gpu, this);
    this.physicsDebugDraw = new PhysicsDebugDraw(gpu, this);
    /** @type {Array<{ visible?: boolean, encodeRender: (pass: GPURenderPassEncoder, ctx: object) => void }>} */
    this.forwardRenderables = [];
    this._renderCache = null;
  }

  async createParticleEmitter(options = {}) {
    return this.particles.createEmitter(options);
  }

  /**
   * 注册自定义 Forward 阶段可渲染对象（如 Lines3D 线框、Gizmo、调试视图等）。
   * 渲染器不硬编码任何具体类型，在 ForwardTransparentPass 中统一调用 `encodeRender(pass, ctx)`。
   * @template {{ visible?: boolean, encodeRender: (pass: GPURenderPassEncoder, ctx: object) => void }} T
   * @param {T} renderable
   * @returns {T}
   */
  addForwardRenderable(renderable) {
    if (renderable && !this.forwardRenderables.includes(renderable)) {
      this.forwardRenderables.push(renderable);
    }
    return renderable;
  }

  /**
   * 移除已注册的自定义 Forward 可渲染对象。
   * @param {object} renderable
   */
  removeForwardRenderable(renderable) {
    const idx = this.forwardRenderables.indexOf(renderable);
    if (idx !== -1) {
      this.forwardRenderables.splice(idx, 1);
    }
  }

  async init() {
    const { device } = this.gpu;

    this.sceneUniformBuffer = device.createBuffer({
      label: `${this.name}_SceneUniforms`,
      size: SceneUniformSchema.byteSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this.nodesBuffer = device.createBuffer({
      label: `${this.name}_SceneNodes`,
      size: this.maxNodes * SceneNodeSchema.byteSize,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    });

    this.pageNodeIdsBuffer = device.createBuffer({
      label: `${this.name}_PageNodeIds`,
      size: this.maxPages * PAGE_SIZE * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });

    this.levelPageIdsBuffer = device.createBuffer({
      label: `${this.name}_LevelPageIds`,
      size: this.maxPages * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });

    this.levelUniformBuffer = device.createBuffer({
      label: `${this.name}_LevelDispatchUniform`,
      size: MAX_LEVELS * LEVEL_UNIFORM_STRIDE,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.levelUniformStaging = new Uint32Array((MAX_LEVELS * LEVEL_UNIFORM_STRIDE) >>> 2);

    this.patchCapacity = 1024;
    this.patchStaging = NodePatchSchema.createArray(this.patchCapacity);
    this.patchParamsBuffer = device.createBuffer({
      label: `${this.name}_PatchParams`,
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.patchBuffer = device.createBuffer({
      label: `${this.name}_NodePatchStorage`,
      size: this.patchCapacity * NodePatchSchema.byteSize,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });

    this.nodeVisibilityBuffer = device.createBuffer({
      label: `${this.name}_NodeVisibility`,
      size: this.maxNodes * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });

    this.pipelines = await getSharedScenePipelines(this.gpu);
    this._ensureBoneMatricesBuffer(this.boneSlabAllocator.totalCapacityBones);
    this._rebuildBindGroups();
    await this.animations.init();
  }

  _ensureBoneMatricesBuffer(capacityBones) {
    if (this.boneMatricesBuffer && this._boneMatricesCapacity >= capacityBones) {
      return;
    }

    const { device } = this.gpu;
    const prevBuffer = this.boneMatricesBuffer;
    const prevCapacity = this._boneMatricesCapacity;
    const nextByteSize = capacityBones * 64;

    const storageFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.STORAGE ? GPUBufferUsage.STORAGE : 128;
    const copyDstFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.COPY_DST ? GPUBufferUsage.COPY_DST : 8;
    const copySrcFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.COPY_SRC ? GPUBufferUsage.COPY_SRC : 4;

    const nextBuffer = device.createBuffer({
      label: `${this.name}_BoneMatrices`,
      size: nextByteSize,
      usage: storageFlag | copyDstFlag | copySrcFlag,
    });

    if (prevBuffer && prevCapacity > 0 && typeof device.createCommandEncoder === 'function') {
      const enc = device.createCommandEncoder({ label: `${this.name}_GrowBoneMatrices` });
      enc.copyBufferToBuffer(prevBuffer, 0, nextBuffer, 0, prevCapacity * 64);
      device.queue.submit([enc.finish()]);
    }

    this.boneMatricesBuffer = nextBuffer;
    this._boneMatricesCapacity = capacityBones;

    if (prevBuffer) {
      if (this.resources?._pendingDestroyResources) {
        this.resources._pendingDestroyResources.push(prevBuffer);
      } else {
        prevBuffer.destroy?.();
      }
      if (this.pipelines) {
        this._rebuildBindGroups();
      }
      this._renderCache?.invalidateRenderBundles?.();
    }
  }

  _rebuildBindGroups() {
    const { device } = this.gpu;
    const layouts = getSharedLayouts(this.gpu);
    const { patchPipeline, transformLevelGroup2Layout } = this.pipelines;

    this.patchBindGroup = device.createBindGroup({
      layout: patchPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.patchParamsBuffer } },
        { binding: 1, resource: { buffer: this.patchBuffer } },
        { binding: 2, resource: { buffer: this.nodesBuffer } },
      ],
    });

    // @group(1) 读写版（TransformUpdate）
    this.computeGroup1 = device.createBindGroup({
      label: `${this.name}_SceneComputeGroup1`,
      layout: layouts.sceneComputeGroup1Layout,
      entries: [
        { binding: 0, resource: { buffer: this.sceneUniformBuffer } },
        { binding: 1, resource: { buffer: this.nodesBuffer } },
      ],
    });

    // @group(1) 只读共享版（Culling / Geometry / Shadow / Lighting / Particle）
    this.sharedReadGroup1 = device.createBindGroup({
      label: `${this.name}_SceneSharedReadGroup1`,
      layout: layouts.sceneReadGroup1Layout,
      entries: [
        { binding: 0, resource: { buffer: this.sceneUniformBuffer } },
        { binding: 1, resource: { buffer: this.nodesBuffer } },
        { binding: 2, resource: { buffer: this.boneMatricesBuffer } },
      ],
    });

    // @group(2) 层级页表调度
    this.transformLevelGroup2 = device.createBindGroup({
      label: `${this.name}_TransformLevelGroup2`,
      layout: transformLevelGroup2Layout,
      entries: [
        { binding: 0, resource: { buffer: this.levelUniformBuffer, offset: 0, size: 16 } },
        { binding: 1, resource: { buffer: this.levelPageIdsBuffer } },
        { binding: 2, resource: { buffer: this.pageNodeIdsBuffer } },
      ],
    });
    this.bindGroupVersion++;
  }

  getOrCreateBucket(meshId, materialId, subMeshIndex = 0, bakeTileId = 0) {
    const tileId = bakeTileId | 0;
    const key = `${meshId}:${subMeshIndex}:${materialId}:${tileId}`;
    let bucketId = this.bucketLookup.get(key);
    if (bucketId !== undefined) return bucketId;

    bucketId = this.buckets.length;
    this.buckets.push({
      bucketId,
      meshId,
      subMeshIndex,
      materialId,
      bakeTileId: tileId,
      refCount: 0,
    });
    this.bucketLookup.set(key, bucketId);
    this.bucketsDirty = true;
    return bucketId;
  }

  /**
   * 为多 SubMesh 模型分配一段连续的 DrawBucket 区间，使单 SceneNode 经一次整体视锥裁剪后
   * 可在 GPU 端直接向 [bucketStart .. bucketStart + subMeshCount - 1] 批量发射可见实例。
   */
  getOrCreateBucketGroup(mesh, materials, bakeTileId = 0) {
    const tileId = bakeTileId | 0;
    const subMeshes = mesh.subMeshes;
    const subCount = Array.isArray(subMeshes) && subMeshes.length > 0 ? subMeshes.length : 1;
    const matList = Array.isArray(materials) ? materials : [materials];

    if (subCount === 1) {
      const mat0 = matList[0];
      return {
        bucketId: this.getOrCreateBucket(mesh.meshId, mat0.materialId, 0, tileId),
        bucketCount: 1,
      };
    }

    const matIds = new Array(subCount);
    for (let s = 0; s < subCount; s++) {
      const m = matList[s] || matList[0];
      matIds[s] = m.materialId;
    }
    const groupKey = `${mesh.meshId}|${matIds.join(',')}|${tileId}`;
    const cached = this.bucketGroupLookup.get(groupKey);
    if (cached) return cached;

    const bucketStart = this.buckets.length;
    for (let s = 0; s < subCount; s++) {
      this.buckets.push({
        bucketId: bucketStart + s,
        meshId: mesh.meshId,
        subMeshIndex: s,
        materialId: matIds[s],
        bakeTileId: tileId,
        refCount: 0,
      });
    }
    const group = { bucketId: bucketStart, bucketCount: subCount };
    this.bucketGroupLookup.set(groupKey, group);
    this.bucketsDirty = true;
    return group;
  }

  _addBucketRef(bucketId) {
    const b = this.buckets[bucketId];
    if (!b) return;
    if (b.refCount === 0 && this.resources) {
      this.resources.retainMesh?.(b.meshId);
      this.resources.retainMaterial?.(b.materialId);
    }
    b.refCount++;
    this.bucketsDirty = true;
  }

  _removeBucketRef(bucketId) {
    const b = this.buckets[bucketId];
    if (!b) return;
    const prev = b.refCount;
    b.refCount = Math.max(0, b.refCount - 1);
    if (prev > 0 && b.refCount === 0 && this.resources) {
      this.resources.releaseMesh?.(b.meshId);
      this.resources.releaseMaterial?.(b.materialId);
    }
    this.bucketsDirty = true;
  }

  createMeshNode({
    mesh,
    material = null,
    materials = null,
    bakeTileId = 0,
    parentId = INVALID_ID,
    pos = [0, 0, 0],
    rot = [0, 0, 0, 1],
    scale = [1, 1, 1],
    visible = true,
    castShadow = true,
    skinOffset = INVALID_ID,
    animFlags = 0,
    custom0 = 0,
    custom1 = 0,
  }) {
    const resolvedMaterials = materials || (material ? [material] : null);
    if (!resolvedMaterials || resolvedMaterials.length === 0 || !resolvedMaterials[0]) {
      throw new Error(`[Scene.createMeshNode] Missing material/materials for mesh "${mesh?.label || mesh?.meshId}"`);
    }
    const { bucketId, bucketCount } = this.getOrCreateBucketGroup(mesh, resolvedMaterials, bakeTileId);
    return this.createNode({
      parentId,
      pos,
      rot,
      scale,
      bounds: mesh.bounds,
      meshId: mesh.meshId,
      materialId: resolvedMaterials[0].materialId,
      bucketId,
      bucketCount,
      visible,
      castShadow,
      skinOffset,
      animFlags,
      custom0,
      custom1,
    });
  }

  setBakeEnv(patch = {}) {
    Object.assign(this.bakeEnv, patch);
    this.bakeEnvDirty = true;
  }

  /**
   * 一次性上传每实例 bakeST 表（array<vec4f>，每项 scale.xy, offset.xy），
   * 由 SceneNode.custom0 索引，加载时写一次、每帧 0 提交。
   * @param {Float32Array | number[]} data
   */
  setInstanceBakeSTTable(data) {
    const f32 = data instanceof Float32Array ? data : new Float32Array(data);
    const count = Math.max(1, f32.length >>> 2);
    const payload = f32.length >= 4 ? f32 : new Float32Array([1, 1, 0, 0]);
    const { device } = this.gpu;
    const prev = this.instanceBakeSTBuffer;
    const byteSize = Math.max(16, count * 16);
    this.instanceBakeSTBuffer = device.createBuffer({
      label: `${this.name}_InstanceBakeST`,
      size: byteSize,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(this.instanceBakeSTBuffer, 0, payload.buffer, payload.byteOffset, count * 16);
    this.instanceBakeSTCount = count;
    if (prev) {
      if (this.resources?._pendingDestroyResources) {
        this.resources._pendingDestroyResources.push(prev);
      } else {
        prev.destroy?.();
      }
    }
    for (const tile of this.bakeTiles.values()) tile.dirty = true;
    this.bakeGroupVersion++;
  }

  _subscribeBakeTexture(tex, observer) {
    if (!tex) return;
    if (this.resources?.acquireTexture && !tex.isDefault) {
      this.resources.acquireTexture(tex);
      this._retainedBakeTextures.push(tex);
    }
    if (tex.stream?.users) {
      tex.stream.users.add(observer);
      this._bakeStreamObservers.add({ stream: tex.stream, observer });
    }
  }

  setBakeTile(bakeTileId, { aoShadowTex = null, shUf3Tex = null, shUn3Tex = null } = {}) {
    const id = bakeTileId | 0;
    const tile = {
      bakeTileId: id,
      aoShadowTex,
      shUf3Tex,
      shUn3Tex,
      bindGroup: null,
      dirty: true,
    };
    const observer = {
      onTextureUpdated: () => {
        tile.dirty = true;
        this.bakeGroupVersion++;
      },
      getStreamingDistance: () => 0,
    };
    this._subscribeBakeTexture(aoShadowTex, observer);
    this._subscribeBakeTexture(shUf3Tex, observer);
    this._subscribeBakeTexture(shUn3Tex, observer);
    this.bakeTiles.set(id, tile);
    this.bakeGroupVersion++;
    return tile;
  }

  setTerrainTextureArrays({ alb = null, cmb = null } = {}) {
    this.terrainTextureArrays = { alb, cmb };
    const observer = {
      onTextureUpdated: () => {
        for (const tile of this.bakeTiles.values()) tile.dirty = true;
        this.bakeGroupVersion++;
      },
      getStreamingDistance: () => 0,
    };
    this._subscribeBakeTexture(alb, observer);
    this._subscribeBakeTexture(cmb, observer);
    if (!this.bakeTiles.has(0)) {
      this.setBakeTile(0, {});
    } else {
      for (const tile of this.bakeTiles.values()) tile.dirty = true;
    }
    this.bakeGroupVersion++;
  }

  syncBakeResources(renderer) {
    const hasCustomBake = this.bakeTiles.size > 0 || this.instanceBakeSTBuffer !== null ||
      this.terrainTextureArrays.alb !== null || this.terrainTextureArrays.cmb !== null;
    if (!hasCustomBake) return;

    const { device } = this.gpu;
    if (!this.bakeEnvBuffer) {
      this.bakeEnvBuffer = device.createBuffer({
        label: `${this.name}_BakeEnvUniform`,
        size: BakeEnvUniformSchema.byteSize,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      this.bakeEnvDirty = true;
    }

    if (this.bakeEnvDirty) {
      const { f32, buffer } = this.bakeEnvStaging;
      const o = BakeEnvUniformSchema.f32Offsets;
      const e = this.bakeEnv;
      f32.set(e.skyShL0, o.skyShL0);
      f32[o.bakeLightScale] = e.bakeLightScale;
      f32.set(e.skyShL1x, o.skyShL1x);
      f32[o.envScale] = e.envScale;
      f32.set(e.skyShL1y, o.skyShL1y);
      f32[o.dirBounceScale] = e.dirBounceScale;
      f32.set(e.skyShL1z, o.skyShL1z);
      f32[o.skyBounceScale] = e.skyBounceScale;
      f32.set(e.sunColor, o.sunColor);
      f32[o.bakeAoRate] = e.bakeAoRate;
      f32.set(e.ambientFallback, o.ambientFallback);
      f32[o.bakeGiRate] = e.bakeGiRate;
      device.queue.writeBuffer(this.bakeEnvBuffer, 0, buffer);
      this.bakeEnvDirty = false;
    }

    const dt = renderer.resources.defaultTextures;
    const stBuf = this.instanceBakeSTBuffer || renderer.defaultInstanceBakeSTBuffer;
    const albView = this.terrainTextureArrays.alb?.view || dt.whiteArray1.view;
    const cmbView = this.terrainTextureArrays.cmb?.view || dt.flatNormalArray1.view;

    for (const tile of this.bakeTiles.values()) {
      if (!tile.dirty && tile.bindGroup) continue;
      tile.bindGroup = device.createBindGroup({
        label: `${this.name}_BakeGroup3_Tile${tile.bakeTileId}`,
        layout: renderer.layouts.sceneBakeGroup3Layout,
        entries: [
          { binding: 0, resource: { buffer: this.bakeEnvBuffer } },
          { binding: 1, resource: { buffer: stBuf } },
          { binding: 2, resource: tile.aoShadowTex?.view || dt.linearWhite.view },
          { binding: 3, resource: tile.shUf3Tex?.view || dt.blackArray3.view },
          { binding: 4, resource: tile.shUn3Tex?.view || dt.neutralDirArray3.view },
          { binding: 5, resource: renderer.bakeSampler },
          { binding: 6, resource: albView },
          { binding: 7, resource: cmbView },
        ],
      });
      tile.dirty = false;
    }
  }

  getBakeGroup3(bakeTileId, renderer) {
    const tile = this.bakeTiles.get(bakeTileId | 0) || this.bakeTiles.get(0);
    return tile?.bindGroup || renderer.defaultBakeGroup3;
  }

  createSkinMesh(options) {
    return new SkinMesh(this, options);
  }

  allocSkinSlot(boneCount) {
    const alloc = this.boneSlabAllocator.alloc(boneCount);
    if (this.boneSlabAllocator.totalCapacityBones > this._boneMatricesCapacity) {
      this._ensureBoneMatricesBuffer(this.boneSlabAllocator.totalCapacityBones);
    }
    return alloc;
  }

  freeSkinSlot(skinOffset, alignedCount) {
    if (skinOffset !== INVALID_ID && alignedCount > 0) {
      this.boneSlabAllocator.free(skinOffset, alignedCount);
    }
  }

  writeBoneMatrices(skinOffset, matricesF32, boneCount = matricesF32.length >>> 4) {
    if (skinOffset === INVALID_ID || !this.boneMatricesBuffer || boneCount <= 0) return;
    this.gpu.device.queue.writeBuffer(
      this.boneMatricesBuffer,
      skinOffset * 64,
      matricesF32.buffer,
      matricesF32.byteOffset,
      boneCount * 64
    );
  }

  createNode({
    parentId = INVALID_ID,
    pos = [0, 0, 0],
    rot = [0, 0, 0, 1],
    scale = [1, 1, 1],
    bounds = [0, 0, 0, 1],
    meshId = INVALID_ID,
    materialId = INVALID_ID,
    bucketId = INVALID_ID,
    bucketCount = 1,
    visible = true,
    castShadow = true,
    skinOffset = INVALID_ID,
    animFlags = 0,
    custom0 = 0,
    custom1 = 0,
  } = {}) {
    const nodeId = this.allocator.allocNode(parentId);
    const resolvedBucketCount = bucketId !== INVALID_ID ? Math.max(1, Math.min(0xFFFF, bucketCount | 0)) : 0;
    this.localPos.set(pos, nodeId * 3);
    this.localRot.set(rot, nodeId * 4);
    this.localScale.set(scale, nodeId * 3);
    this.localBounds.set(bounds, nodeId * 4);
    this.meshIds[nodeId] = meshId;
    this.materialIds[nodeId] = materialId;
    this.bucketIds[nodeId] = bucketId;
    this.bucketCounts[nodeId] = resolvedBucketCount;
    if (resolvedBucketCount) this.renderNodes.add(nodeId);
    this.skinOffsets[nodeId] = skinOffset;
    this.animFlags[nodeId] = animFlags;
    this.nodeCustom0[nodeId] = custom0;
    this.nodeCustom1[nodeId] = custom1;

    if (bucketId !== INVALID_ID) {
      for (let s = 0; s < resolvedBucketCount; s++) {
        this._addBucketRef(bucketId + s);
      }
    }

    let flags = NODE_FLAG_ACTIVE | NODE_FLAG_LOCAL_DIRTY;
    if (visible) flags |= NODE_FLAG_VISIBLE;
    if (castShadow) flags |= NODE_FLAG_CAST_SHADOW;
    if (resolvedBucketCount > 1) {
      flags |= (resolvedBucketCount << 16);
    }
    this.flags[nodeId] = flags >>> 0;

    this.dirtyNodes.add(nodeId);
    return nodeId;
  }

  addPointLight(light) {
    this.pointLights.push({
      color: light.color || [1, 1, 1],
      intensity: light.intensity ?? 4.0,
      localOffset: light.localOffset || [0, 0, 0],
      radius: light.radius ?? 5.0,
      nodeId: light.nodeId ?? INVALID_ID,
      flags: light.flags ?? 1,
    });
  }

  /**
   * @param {number} nodeId
   * @param {{ pos?: number[] | Float32Array, rot?: number[] | Float32Array, scale?: number[] | Float32Array }} transform
   */
  setLocalTransform(nodeId, { pos, rot, scale }) {
    if (!this.allocator.active[nodeId]) return;
    if (pos) this.localPos.set(pos, nodeId * 3);
    if (rot) this.localRot.set(rot, nodeId * 4);
    if (scale) this.localScale.set(scale, nodeId * 3);
    this.dirtyNodes.add(nodeId);
  }

  /**
   * 写入节点逐实例自定义打包数据（custom0 / custom1，用于 RenderSyncSystem 零合批打断视觉参数同步）
   * @param {number} nodeId
   * @param {number} custom0
   * @param {number} [custom1]
   */
  setNodeCustom(nodeId, custom0, custom1 = undefined) {
    if (nodeId === INVALID_ID || !this.allocator.active[nodeId]) return;
    this.nodeCustom0[nodeId] = custom0 >>> 0;
    if (custom1 !== undefined) {
      this.nodeCustom1[nodeId] = custom1 >>> 0;
    }
    this.dirtyNodes.add(nodeId);
  }

  /**
   * 切换节点（及可选子树）的可见性（直接更新 NODE_FLAG_VISIBLE 并标脏同步至 GPU）。
   * @param {number} nodeId
   * @param {boolean} visible
   * @param {boolean} [recursive=true]
   */
  setNodeVisible(nodeId, visible, recursive = true) {
    if (nodeId === INVALID_ID || !this.allocator.active[nodeId]) return;
    const applyOne = (id) => {
      if (visible) {
        this.flags[id] = (this.flags[id] | NODE_FLAG_VISIBLE) >>> 0;
      } else {
        this.flags[id] = (this.flags[id] & ~NODE_FLAG_VISIBLE) >>> 0;
      }
      this.dirtyNodes.add(id);
    };
    applyOne(nodeId);
    const alloc = this.allocator;
    if (recursive && alloc.firstChild && alloc.nextSibling) {
      const stack = [];
      let child = alloc.firstChild[nodeId];
      while (child !== INVALID_ID) {
        stack.push(child);
        child = alloc.nextSibling[child];
      }
      while (stack.length > 0) {
        const cur = stack.pop();
        if (!alloc.active[cur]) continue;
        applyOne(cur);
        let c = alloc.firstChild[cur];
        while (c !== INVALID_ID) {
          stack.push(c);
          c = alloc.nextSibling[c];
        }
      }
    }
  }

  setRenderable(nodeId, { meshId, materialId, bucketId, bucketCount }) {
    if (!this.allocator.active[nodeId]) return;
    const oldBucket = this.bucketIds[nodeId];
    const oldCount = this.bucketCounts[nodeId] || (oldBucket !== INVALID_ID ? 1 : 0);
    if (bucketId !== undefined && (bucketId !== oldBucket || (bucketCount !== undefined && bucketCount !== oldCount))) {
      const nextCount = bucketId !== INVALID_ID ? Math.max(1, Math.min(0xFFFF, (bucketCount ?? 1) | 0)) : 0;
      if (oldBucket !== INVALID_ID) {
        for (let s = 0; s < oldCount; s++) {
          this._removeBucketRef(oldBucket + s);
        }
      }
      if (bucketId !== INVALID_ID) {
        for (let s = 0; s < nextCount; s++) {
          this._addBucketRef(bucketId + s);
        }
      }
      this.bucketIds[nodeId] = bucketId;
      this.bucketCounts[nodeId] = nextCount;
      if (nextCount) this.renderNodes.add(nodeId);
      else this.renderNodes.delete(nodeId);
      this.flags[nodeId] = ((this.flags[nodeId] & 0xFFFF) | (nextCount > 1 ? (nextCount << 16) : 0)) >>> 0;
    }
    if (meshId !== undefined) this.meshIds[nodeId] = meshId;
    if (materialId !== undefined) this.materialIds[nodeId] = materialId;
    this.dirtyNodes.add(nodeId);
  }

  reparent(nodeId, newParentId = INVALID_ID) {
    this.allocator.reparent(nodeId, newParentId);
    this.dirtyNodes.add(nodeId);
  }

  destroyNode(nodeId) {
    if (!this.allocator.active[nodeId]) return;
    const stack = [nodeId];
    const toZero = [];
    while (stack.length > 0) {
      const cur = stack.pop();
      toZero.push(cur);
      let c = this.allocator.firstChild[cur];
      while (c !== INVALID_ID) {
        stack.push(c);
        c = this.allocator.nextSibling[c];
      }
    }
    this.allocator.freeSubtree(nodeId);
    for (const id of toZero) {
      this.renderNodes.delete(id);
      const bId = this.bucketIds[id];
      const bCount = this.bucketCounts[id] || (bId !== INVALID_ID ? 1 : 0);
      if (bId !== INVALID_ID) {
        for (let s = 0; s < bCount; s++) {
          this._removeBucketRef(bId + s);
        }
      }
      this.flags[id] = 0;
      this.meshIds[id] = INVALID_ID;
      this.materialIds[id] = INVALID_ID;
      this.bucketIds[id] = INVALID_ID;
      this.bucketCounts[id] = 0;
      this.skinOffsets[id] = INVALID_ID;
      this.animFlags[id] = 0;
      this.nodeCustom0[id] = 0;
      this.nodeCustom1[id] = 0;
      this.dirtyNodes.add(id);
    }
  }

  /**
   * 上传 SceneUniforms（供全场景共享）并更新页表、补丁与层级矩阵
   * @param {GPUCommandEncoder} encoder
   * @param {GPUBindGroup} engineGroup0
   * @param {number} viewCount
   * @param {number} deltaSec
   */
  encodeUpdate(encoder, engineGroup0, viewCount, deltaSec, profiler = null) {
    const { device } = this.gpu;
    const sceneDt = this.paused ? 0.0 : deltaSec * this.timeScale;
    this.sceneTime += sceneDt;

    for (let p = 0; p < this.maxPages; p++) {
      const page = this.allocator.pages[p];
      if (page.dirty) {
        device.queue.writeBuffer(
          this.pageNodeIdsBuffer,
          p * PAGE_SIZE * 4,
          page.nodeIds
        );
        page.dirty = false;
      }
    }

    if (this.allocator.dispatchDirty || !this.dispatchTable) {
      this.dispatchTable = this.allocator.buildDispatchTable();
      if (this.dispatchTable.packedPageIds.length > 0) {
        device.queue.writeBuffer(
          this.levelPageIdsBuffer,
          0,
          this.dispatchTable.packedPageIds
        );
      }

      const strideU32 = LEVEL_UNIFORM_STRIDE >>> 2;
      const maxDepth = Math.min(this.dispatchTable.maxDepth, MAX_LEVELS - 1);
      for (let l = 0; l <= maxDepth; l++) {
        const base = l * strideU32;
        this.levelUniformStaging[base + 0] = this.dispatchTable.levelOffsets[l];
        this.levelUniformStaging[base + 1] = this.dispatchTable.levelCounts[l];
        this.levelUniformStaging[base + 2] = l;
        this.levelUniformStaging[base + 3] = 0;
      }
      if (maxDepth >= 0) {
        device.queue.writeBuffer(
          this.levelUniformBuffer,
          0,
          this.levelUniformStaging,
          0,
          (maxDepth + 1) * strideU32
        );
      }
    }

    // 写入第二层 SceneUniforms
    {
      const { f32, u32, buffer } = this.sceneUniformStaging;
      const fOff = SceneUniformSchema.f32Offsets;
      const uOff = SceneUniformSchema.u32Offsets;
      f32[fOff.sceneTime] = this.sceneTime;
      f32[fOff.sceneDeltaTime] = sceneDt;
      f32[fOff.ambientIntensity] = this.ambient.intensity;
      u32[uOff.viewCount] = viewCount;
      f32.set(this.ambient.color, fOff.ambientColor);
      u32[uOff.bucketCount] = this.buckets.length;
      f32.set(this.gravity, fOff.gravity);
      u32[uOff.activePageCount] = this.dispatchTable.totalActivePages;
      f32.set(this.wind, fOff.windDirAndSpeed);
      f32.set(this.custom0, fOff.custom0);
      f32.set(this.custom1, fOff.custom1);
      u32[uOff.pointLightCount] = this.pointLights.length;
      device.queue.writeBuffer(this.sceneUniformBuffer, 0, buffer);
    }

    const patchCount = this.dirtyNodes.size;
    if (patchCount > 0) {
      if (patchCount > this.patchCapacity) {
        this.patchCapacity = Math.max(this.patchCapacity * 2, patchCount);
        this.patchStaging = NodePatchSchema.createArray(this.patchCapacity);
        this.patchBuffer.destroy();
        this.patchBuffer = device.createBuffer({
          label: `${this.name}_NodePatchStorage`,
          size: this.patchCapacity * NodePatchSchema.byteSize,
          usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        });
        this._rebuildBindGroups();
      }

      const f32 = this.patchStaging.f32;
      const u32 = this.patchStaging.u32;
      const fOff = NodePatchSchema.f32Offsets;
      const uOff = NodePatchSchema.u32Offsets;
      const strideF = NodePatchSchema.f32Length;

      let i = 0;
      for (const nodeId of this.dirtyNodes) {
        const base = i * strideF;
        f32[base + fOff.localPos + 0] = this.localPos[nodeId * 3 + 0];
        f32[base + fOff.localPos + 1] = this.localPos[nodeId * 3 + 1];
        f32[base + fOff.localPos + 2] = this.localPos[nodeId * 3 + 2];
        u32[base + uOff.nodeId] = nodeId;

        f32[base + fOff.localRot + 0] = this.localRot[nodeId * 4 + 0];
        f32[base + fOff.localRot + 1] = this.localRot[nodeId * 4 + 1];
        f32[base + fOff.localRot + 2] = this.localRot[nodeId * 4 + 2];
        f32[base + fOff.localRot + 3] = this.localRot[nodeId * 4 + 3];

        f32[base + fOff.localScale + 0] = this.localScale[nodeId * 3 + 0];
        f32[base + fOff.localScale + 1] = this.localScale[nodeId * 3 + 1];
        f32[base + fOff.localScale + 2] = this.localScale[nodeId * 3 + 2];
        u32[base + uOff.parentIndex] = this.allocator.parentOf[nodeId];

        f32[base + fOff.localBounds + 0] = this.localBounds[nodeId * 4 + 0];
        f32[base + fOff.localBounds + 1] = this.localBounds[nodeId * 4 + 1];
        f32[base + fOff.localBounds + 2] = this.localBounds[nodeId * 4 + 2];
        f32[base + fOff.localBounds + 3] = this.localBounds[nodeId * 4 + 3];

        u32[base + uOff.flags] = this.flags[nodeId];
        u32[base + uOff.meshId] = this.meshIds[nodeId];
        u32[base + uOff.materialId] = this.materialIds[nodeId];
        u32[base + uOff.bucketId] = this.bucketIds[nodeId];
        u32[base + uOff.skinOffset] = this.skinOffsets[nodeId];
        u32[base + uOff.animFlags] = this.animFlags[nodeId];
        u32[base + uOff.custom0] = this.nodeCustom0[nodeId];
        u32[base + uOff.custom1] = this.nodeCustom1[nodeId];
        i++;
      }
      this.dirtyNodes.clear();

      device.queue.writeBuffer(this.patchParamsBuffer, 0, new Uint32Array([patchCount, 0, 0, 0]));
      device.queue.writeBuffer(
        this.patchBuffer,
        0,
        this.patchStaging.buffer,
        0,
        patchCount * NodePatchSchema.byteSize
      );

      const patchPass = encoder.beginComputePass({ timestampWrites: profiler?.timestamp('Node patch'), label: `${this.name}_PatchNodesPass` });
      patchPass.setPipeline(this.pipelines.patchPipeline);
      patchPass.setBindGroup(0, this.patchBindGroup);
      patchPass.dispatchWorkgroups(Math.ceil(patchCount / 64));
      patchPass.end();
    }

    // GPU 骨骼动画采样 + 层级 FK（位于 TransformUpdate 之前，以同步 BoneSocket 挂点）
    this.animations?.encodeCompute(encoder, sceneDt, profiler);

    const maxDepth = this.dispatchTable.maxDepth;
    for (let level = 0; level <= maxDepth; level++) {
      const pageCount = this.dispatchTable.levelCounts[level];
      if (pageCount === 0) continue;

      const pass = encoder.beginComputePass({ timestampWrites: profiler?.timestamp('Transform'), label: `${this.name}_TransformLevel_${level}` });
      pass.setPipeline(this.pipelines.transformPipeline);
      pass.setBindGroup(0, engineGroup0);
      pass.setBindGroup(1, this.computeGroup1);
      pass.setBindGroup(2, this.transformLevelGroup2, [level * LEVEL_UNIFORM_STRIDE]);
      pass.dispatchWorkgroups(pageCount);
      pass.end();
    }

    // GPU SpringBone 物理模拟 + IBM 终化（位于 TransformUpdate 之后，读取当帧最新世界矩阵）
    this.animations?.encodeSpringFinalize?.(encoder, sceneDt, profiler);
  }

  dispose() {
    this.renderNodes.clear();
    if (this.resources?.streaming?.scene === this) this.resources.streaming.scene = null;
    if (this.resources) {
      for (const b of this.buckets) {
        if (b.refCount > 0) {
          b.refCount = 0;
          this.resources.releaseMesh?.(b.meshId);
          this.resources.releaseMaterial?.(b.materialId);
        }
      }
    }
    for (const { stream, observer } of this._bakeStreamObservers) {
      stream?.users?.delete(observer);
    }
    this._bakeStreamObservers.clear();
    if (this.resources?.releaseTexture) {
      for (const tex of this._retainedBakeTextures) {
        this.resources.releaseTexture(tex);
      }
    }
    this._retainedBakeTextures.length = 0;
    this.bakeTiles.clear();
    this.terrainTextureArrays = { alb: null, cmb: null };
    this.instanceBakeSTBuffer?.destroy?.();
    this.instanceBakeSTBuffer = null;
    this.bakeEnvBuffer?.destroy?.();
    this.bakeEnvBuffer = null;
    this.particles?.dispose();
    this.animations?.dispose();
    this.physicsDebugDraw?.dispose();
    this.terrain?.dispose();
    this.terrain = null;
    this.forwardRenderables.length = 0;
    this.sceneUniformBuffer?.destroy();
    this.nodesBuffer?.destroy();
    this.pageNodeIdsBuffer?.destroy();
    this.levelPageIdsBuffer?.destroy();
    this.levelUniformBuffer?.destroy();
    this.patchParamsBuffer?.destroy();
    this.patchBuffer?.destroy();
    this.nodeVisibilityBuffer?.destroy();
    this.boneMatricesBuffer?.destroy();
    if (this._renderCache) {
      this._renderCache.dispose();
      this._renderCache = null;
    }
  }
}
