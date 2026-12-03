/**
 * DeferredRenderer：采用四层 BindGroup 架构的多 Scene + 多 Camera 延迟渲染器。
 *
 * - @group(0): Engine Tier   (uEngine)
 * - @group(1): Scene Tier    (uScene, nodes[]) —— 由各 Scene 独立持有
 * - @group(2): View/Pass Tier (uView, visibleInstanceIds, uDrawOffset / uDirLight / pointLights)
 * - @group(3): Material / Target Tier (uMaterial+贴图 / GBuffer+Shadow)
 */

import {
  EngineUniformSchema,
  ViewUniformSchema,
  FrustumSchema,
  DirectionalLightSchema,
  PointLightSchema,
} from '../rhi/StructSchema.js';
import { getSharedLayouts } from '../rhi/SharedLayouts.js';
import { ShaderAssembler } from './ShaderAssembler.js';
import { createSphereMesh } from '../resource/ResourceManager.js';
import { GBuffer } from './GBuffer.js';
import {
  buildResetIndirectWGSL,
  buildCullingWGSL,
} from '../shaders/compute/scene_compute.wgsl.js';
import {
  buildDirectionalLightingWGSL,
  buildPointLightVolumeWGSL,
  buildPostProcessWGSL,
  buildPipOverlayWGSL,
} from '../shaders/render/lighting_post.wgsl.js';
import { Mat4, Frustum } from '../math/Math.js';

const VIEW_UNIFORM_STRIDE = 512; // >= ViewUniformSchema.byteSize (352) 且 256 对齐
const DRAW_OFFSET_STRIDE = 256;
const MAX_VIEWS = 8;

class SceneRenderCache {
  constructor(device, scene) {
    this.device = device;
    this.scene = scene;
    this.bucketBaseOffsets = new Uint32Array(0);
    this.totalInstancesPerView = 0;
    this.indirectCapacityArgs = 0;
    this.visibleCapacity = 0;
    this.drawOffsetCapacity = 256;
    this.pointLightCapacity = 32;
    this.lastViewCount = 0;
    this.pointLightStaging = PointLightSchema.createArray(this.pointLightCapacity);

    this.activePageIdsBuffer = device.createBuffer({
      label: `${scene.name}_ActivePageIds`,
      size: scene.maxPages * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });

    this.resetParamsBuffer = device.createBuffer({
      label: `${scene.name}_ResetIndirectParams`,
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this.cullingParamsBuffer = device.createBuffer({
      label: `${scene.name}_CullingParams`,
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this.drawOffsetBuffer = device.createBuffer({
      label: `${scene.name}_DrawOffsetDynamicUniform`,
      size: this.drawOffsetCapacity * DRAW_OFFSET_STRIDE,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this.dirLightBuffer = device.createBuffer({
      label: `${scene.name}_DirectionalLight`,
      size: DirectionalLightSchema.byteSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this.pointLightBuffer = device.createBuffer({
      label: `${scene.name}_PointLights`,
      size: this.pointLightCapacity * PointLightSchema.byteSize,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });

    this.indirectArgsBuffer = null;
    this.bucketBaseOffsetsBuffer = null;
    this.visibleInstanceIdsBuffer = null;

    this.viewDrawGroup2 = null;
    this.resetBindGroup = null;
    this.cullingGroup2 = null;
    this.dirLightGroup2 = null;
    this.pointLightGroup2 = null;

    // 脏检查与预录制缓存
    this.lastDispatchTable = null;
    this.lastResetTotalArgs = -1;
    this.lastCullingTotalInstances = -1;
    this.lastCullingActivePages = -1;
    this.lastCullingShadowMask = -1;

    this.shadowCache = {
      dirX: NaN,
      dirY: NaN,
      dirZ: NaN,
      shadowExtent: NaN,
      nx: 0,
      ny: 0,
      nz: 0,
      shadowEye: [0, 0, 0],
      shadowView: Mat4.create(),
      shadowProj: Mat4.create(),
      shadowVP: Mat4.create(),
      shadowInvVP: Mat4.create(),
      shadowInvP: Mat4.create(),
    };
    this.lastDirLight = {
      nx: NaN,
      ny: NaN,
      nz: NaN,
      shadowExtent: NaN,
      colorR: NaN,
      colorG: NaN,
      colorB: NaN,
      intensity: NaN,
      shadowLayer: -1,
      shadowBias: NaN,
      normalBias: NaN,
    };
    this.lastPointLightCount = -1;

    this.sortedBuckets = [];
    this.shadowBundle = null;
    this.gbufferBundles = [];
    this.bundlePipelineVersion = -1;
    this.lastMaterialDirtyVersion = -1;
  }

  invalidateRenderBundles() {
    this.shadowBundle = null;
    this.gbufferBundles.length = 0;
  }

  dispose() {
    this.activePageIdsBuffer?.destroy();
    this.resetParamsBuffer?.destroy();
    this.cullingParamsBuffer?.destroy();
    this.drawOffsetBuffer?.destroy();
    this.dirLightBuffer?.destroy();
    this.pointLightBuffer?.destroy();
    this.indirectArgsBuffer?.destroy();
    this.bucketBaseOffsetsBuffer?.destroy();
    this.visibleInstanceIdsBuffer?.destroy();
  }
}

export class DeferredRenderer {
  /**
   * @param {import('../rhi/GPUContext.js').GPUContext} gpu
   * @param {import('../resource/ResourceManager.js').ResourceManager} resources
   */
  constructor(gpu, resources) {
    this.gpu = gpu;
    this.resources = resources;
    this.shadowSize = 2048;

    this.mainGBuffer = new GBuffer(gpu, 'Main');
    /** @type {WeakMap<import('./RenderTarget.js').RenderTarget, GBuffer>} */
    this.rtGBuffers = new WeakMap();
    this._allRtGBuffers = [];

    this.debugMode = 0;
    this.useRenderBundles = typeof location !== 'undefined'
      ? !new URLSearchParams(location.search).has('nobundle')
      : true;
    this.pipelineCache = new Map();
    this._pendingPipelines = new Map();
    this.pipelineVersion = 0;
    this._validatedFirstFrame = false;

    this.engineStaging = EngineUniformSchema.createArray(1);
    this._frameDeltaSec = 0;
    this.resetParamsStaging = new Uint32Array(4);
    this.cullingParamsStaging = new Uint32Array(4);
    this.viewUniformStaging = new ArrayBuffer(MAX_VIEWS * VIEW_UNIFORM_STRIDE);
    this.viewUniformF32 = new Float32Array(this.viewUniformStaging);
    this.viewUniformU32 = new Uint32Array(this.viewUniformStaging);
    this.frustumsStaging = FrustumSchema.createArray(MAX_VIEWS);
    this.dirLightStaging = DirectionalLightSchema.createArray(1);

    this.lastStats = {
      sceneName: '',
      activeNodes: 0,
      activePages: 0,
      maxDepth: -1,
      buckets: 0,
      pointLights: 0,
      cameraCount: 1,
    };
  }

  async init(engineUniformBuffer) {
    const { device } = this.gpu;
    this.engineUniformBuffer = engineUniformBuffer;
    this.layouts = getSharedLayouts(this.gpu);
    this.mainGBuffer.resize(this.gpu.width, this.gpu.height);

    // 单层 Shadow Map 纹理（同帧跨相机共享）
    this.shadowTex = device.createTexture({
      label: 'ShadowMapArray',
      size: [this.shadowSize, this.shadowSize, 1],
      format: 'depth32float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.shadowLayerView = this.shadowTex.createView({
      label: 'ShadowLayer0_RenderView',
      dimension: '2d',
      baseArrayLayer: 0,
      arrayLayerCount: 1,
    });
    this.shadowArrayView = this.shadowTex.createView({
      label: 'ShadowArray_SampleView',
      dimension: '2d-array',
      baseArrayLayer: 0,
      arrayLayerCount: 1,
    });

    this.sphereMesh = createSphereMesh(this.resources, 'LightVolumeSphere', 10, 16);

    // 1. 构建 4 层显式 BindGroupLayouts & PipelineLayouts
    this.geometryPipelineLayout = device.createPipelineLayout({
      label: 'SharedGeometryPipelineLayout',
      bindGroupLayouts: [
        this.layouts.engineGroupLayout,
        this.layouts.sceneReadGroup1Layout,
        this.layouts.viewDrawGroup2Layout,
        this.layouts.materialGroup3Layout,
      ],
    });

    this.cullingGroup2Layout = device.createBindGroupLayout({
      label: 'Tier2_CullingGroupLayout',
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 6, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 7, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      ],
    });

    this.dirLightGroup2Layout = device.createBindGroupLayout({
      label: 'Tier2_DirLightGroupLayout',
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: ViewUniformSchema.byteSize } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      ],
    });

    this.dirLightGroup3Layout = device.createBindGroupLayout({
      label: 'Tier3_DirLightGBufferLayout',
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth', viewDimension: '2d-array' } },
        { binding: 5, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'comparison' } },
      ],
    });

    this.pointLightGroup2Layout = device.createBindGroupLayout({
      label: 'Tier2_PointLightGroupLayout',
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: ViewUniformSchema.byteSize } },
        { binding: 1, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
      ],
    });

    this.pointLightGroup3Layout = device.createBindGroupLayout({
      label: 'Tier3_PointLightGBufferLayout',
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
      ],
    });

    this.postGroup1Layout = device.createBindGroupLayout({
      label: 'Tier1_PostGBufferLayout',
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
      ],
    });

    // 2. 全局缓冲
    this.viewUniformBuffer = device.createBuffer({
      label: 'ViewsDynamicUniform',
      size: MAX_VIEWS * VIEW_UNIFORM_STRIDE,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this.frustumsBuffer = device.createBuffer({
      label: 'FrustumsBuffer',
      size: MAX_VIEWS * FrustumSchema.byteSize,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });

    this.pipRectBuffer = device.createBuffer({
      label: 'PipRectUniform',
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    {
      const wRatio = 0.28;
      const hRatio = 0.28;
      const margin = 0.04;
      device.queue.writeBuffer(
        this.pipRectBuffer,
        0,
        new Float32Array([
          1.0 - margin - wRatio * 2,
          1.0 - margin - hRatio * 2,
          1.0 - margin,
          1.0 - margin,
        ])
      );
    }

    // 3. 编译管线
    const resetMod = await this.gpu.createShaderModule('ResetIndirectCS', buildResetIndirectWGSL());
    const cullMod = await this.gpu.createShaderModule('CullingCS', buildCullingWGSL());
    const dirLightMod = await this.gpu.createShaderModule('DirLightFS', buildDirectionalLightingWGSL());
    const pointLightMod = await this.gpu.createShaderModule('PointLightVolume', buildPointLightVolumeWGSL());
    const isSrgbSwapchain = this.gpu.presentationFormat.endsWith('-srgb');
    const postMod = await this.gpu.createShaderModule('PostProcess', buildPostProcessWGSL(isSrgbSwapchain));
    const pipMod = await this.gpu.createShaderModule('PipOverlay', buildPipOverlayWGSL());

    this.resetPipeline = this.gpu.trackValidation('Create_ResetIndirectPipeline', () =>
      device.createComputePipeline({
        label: 'ResetIndirectPipeline',
        layout: 'auto',
        compute: { module: resetMod, entryPoint: 'cs_reset_indirect' },
      })
    );

    this.cullingPipeline = this.gpu.trackValidation('Create_MultiFrustumCullingPipeline', () =>
      device.createComputePipeline({
        label: 'MultiFrustumCullingPipeline',
        layout: device.createPipelineLayout({
          label: 'CullingPipelineLayout',
          bindGroupLayouts: [
            this.layouts.engineGroupLayout,
            this.layouts.sceneReadGroup1Layout,
            this.cullingGroup2Layout,
          ],
        }),
        compute: { module: cullMod, entryPoint: 'cs_cull' },
      })
    );

    this.shadowCmpSampler = device.createSampler({
      label: 'ShadowCompareSamplerReversedZ',
      compare: 'greater-equal',
      magFilter: 'linear',
      minFilter: 'linear',
    });

    this.pipSampler = device.createSampler({
      label: 'PipOverlaySampler',
      magFilter: 'linear',
      minFilter: 'linear',
    });

    this.dirLightPipeline = this.gpu.trackValidation('Create_DirectionalLightPipeline', () =>
      device.createRenderPipeline({
        label: 'DirectionalLightPipeline',
        layout: device.createPipelineLayout({
          label: 'DirLightPipelineLayout',
          bindGroupLayouts: [
            this.layouts.engineGroupLayout,
            this.layouts.sceneReadGroup1Layout,
            this.dirLightGroup2Layout,
            this.dirLightGroup3Layout,
          ],
        }),
        vertex: { module: dirLightMod, entryPoint: 'vs_fullscreen' },
        fragment: {
          module: dirLightMod,
          entryPoint: 'fs_dir_lighting',
          targets: [{
            format: 'rgba16float',
            blend: {
              color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
              alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
            },
          }],
        },
        primitive: { topology: 'triangle-list' },
        depthStencil: {
          format: 'depth32float',
          depthWriteEnabled: false,
          depthCompare: 'always',
        },
      })
    );

    this.pointLightPipeline = this.gpu.trackValidation('Create_PointLightVolumePipeline', () =>
      device.createRenderPipeline({
        label: 'PointLightVolumePipeline',
        layout: device.createPipelineLayout({
          label: 'PointLightPipelineLayout',
          bindGroupLayouts: [
            this.layouts.engineGroupLayout,
            this.layouts.sceneReadGroup1Layout,
            this.pointLightGroup2Layout,
            this.pointLightGroup3Layout,
          ],
        }),
        vertex: {
          module: pointLightMod,
          entryPoint: 'vs_light_volume',
          buffers: [{
            arrayStride: 48,
            attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }],
          }],
        },
        fragment: {
          module: pointLightMod,
          entryPoint: 'fs_light_volume',
          targets: [{
            format: 'rgba16float',
            blend: {
              color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
              alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
            },
          }],
        },
        primitive: {
          topology: 'triangle-list',
          cullMode: 'front',
        },
        depthStencil: {
          format: 'depth32float',
          depthWriteEnabled: false,
          depthCompare: 'less-equal',
        },
      })
    );

    this.postPipeline = this.gpu.trackValidation('Create_PostProcessPipeline', () =>
      device.createRenderPipeline({
        label: 'PostProcessPipeline',
        layout: device.createPipelineLayout({
          label: 'PostProcessPipelineLayout',
          bindGroupLayouts: [
            this.layouts.engineGroupLayout,
            this.postGroup1Layout,
          ],
        }),
        vertex: { module: postMod, entryPoint: 'vs_post' },
        fragment: {
          module: postMod,
          entryPoint: 'fs_post',
          targets: [{ format: this.gpu.presentationFormat }],
        },
        primitive: { topology: 'triangle-list' },
      })
    );

    this.pipPipeline = this.gpu.trackValidation('Create_PipOverlayPipeline', () =>
      device.createRenderPipeline({
        label: 'PipOverlayPipeline',
        layout: 'auto',
        vertex: { module: pipMod, entryPoint: 'vs_pip' },
        fragment: {
          module: pipMod,
          entryPoint: 'fs_pip',
          targets: [{ format: this.gpu.presentationFormat }],
        },
        primitive: { topology: 'triangle-list' },
      })
    );

    // Tier 0: 全引擎唯一全局 BindGroup
    this.engineGroup0 = device.createBindGroup({
      label: 'Tier0_EngineBindGroup',
      layout: this.layouts.engineGroupLayout,
      entries: [{ binding: 0, resource: { buffer: this.engineUniformBuffer } }],
    });

    this._ensureGBufferBindGroups(this.mainGBuffer);
  }

  _getSceneCache(scene) {
    if (!scene._renderCache) {
      const cache = new SceneRenderCache(this.gpu.device, scene);
      scene._renderCache = cache;
      this._ensureSceneIndirectCapacity(scene, cache, 32, 256);
    }
    return scene._renderCache;
  }

  _getCameraGBuffer(camera) {
    if (!camera.renderTarget) {
      this.mainGBuffer.resize(this.gpu.width, this.gpu.height);
      this._ensureGBufferBindGroups(this.mainGBuffer);
      return this.mainGBuffer;
    }

    const rt = camera.renderTarget;
    let gbuf = this.rtGBuffers.get(rt);
    if (!gbuf) {
      gbuf = new GBuffer(this.gpu, `RT_${rt.label}`);
      this.rtGBuffers.set(rt, gbuf);
      this._allRtGBuffers.push(gbuf);
    }
    gbuf.resize(rt.width, rt.height);
    this._ensureGBufferBindGroups(gbuf);
    return gbuf;
  }

  _ensureGBufferBindGroups(gbuf) {
    if (gbuf.dirLightGroup3 && gbuf.pointLightGroup3 && gbuf.postGroup1 && gbuf.particleViewGroup2) {
      return;
    }
    const { device } = this.gpu;
    const v = gbuf.views;

    gbuf.dirLightGroup3 = device.createBindGroup({
      layout: this.dirLightGroup3Layout,
      entries: [
        { binding: 0, resource: v.rt0 },
        { binding: 1, resource: v.rt1 },
        { binding: 2, resource: v.rt2 },
        { binding: 3, resource: v.depth },
        { binding: 4, resource: this.shadowArrayView },
        { binding: 5, resource: this.shadowCmpSampler },
      ],
    });

    gbuf.pointLightGroup3 = device.createBindGroup({
      layout: this.pointLightGroup3Layout,
      entries: [
        { binding: 0, resource: v.rt0 },
        { binding: 1, resource: v.rt1 },
        { binding: 2, resource: v.rt2 },
        { binding: 3, resource: v.depth },
      ],
    });

    gbuf.postGroup1 = device.createBindGroup({
      layout: this.postGroup1Layout,
      entries: [
        { binding: 0, resource: v.hdr },
        { binding: 1, resource: v.rt0 },
        { binding: 2, resource: v.rt1 },
        { binding: 3, resource: v.rt2 },
        { binding: 4, resource: v.depth },
      ],
    });

    gbuf.particleViewGroup2 = device.createBindGroup({
      layout: this.layouts.particleRenderViewGroup2Layout,
      entries: [
        { binding: 0, resource: { buffer: this.viewUniformBuffer, offset: 0, size: ViewUniformSchema.byteSize } },
        { binding: 1, resource: v.depth },
      ],
    });
  }

  _ensureSceneIndirectCapacity(scene, cache, requiredArgs, requiredVisibleIds) {
    const { device } = this.gpu;
    let reallocated = false;

    if (requiredArgs > cache.indirectCapacityArgs) {
      cache.indirectCapacityArgs = Math.max(32, requiredArgs * 2);
      cache.indirectArgsBuffer?.destroy();
      cache.indirectArgsBuffer = device.createBuffer({
        label: `${scene.name}_IndirectDrawArgs`,
        size: cache.indirectCapacityArgs * 20,
        usage: GPUBufferUsage.INDIRECT | GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
      });

      cache.bucketBaseOffsetsBuffer?.destroy();
      cache.bucketBaseOffsetsBuffer = device.createBuffer({
        label: `${scene.name}_BucketBaseOffsets`,
        size: Math.max(16, cache.indirectCapacityArgs * 4),
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      reallocated = true;
    }

    if (requiredVisibleIds > cache.visibleCapacity) {
      cache.visibleCapacity = Math.max(256, requiredVisibleIds * 2);
      cache.visibleInstanceIdsBuffer?.destroy();
      cache.visibleInstanceIdsBuffer = device.createBuffer({
        label: `${scene.name}_VisibleInstanceIds`,
        size: cache.visibleCapacity * 4,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
      });
      reallocated = true;
    }

    if (reallocated) {
      this._rebuildSceneBindGroups(scene, cache);
    }
  }

  _rebuildSceneBindGroups(scene, cache) {
    const { device } = this.gpu;

    cache.viewDrawGroup2 = device.createBindGroup({
      label: `${scene.name}_ViewDrawGroup2`,
      layout: this.layouts.viewDrawGroup2Layout,
      entries: [
        { binding: 0, resource: { buffer: this.viewUniformBuffer, offset: 0, size: ViewUniformSchema.byteSize } },
        { binding: 1, resource: { buffer: cache.visibleInstanceIdsBuffer } },
        { binding: 2, resource: { buffer: cache.drawOffsetBuffer, offset: 0, size: 16 } },
      ],
    });

    cache.resetBindGroup = device.createBindGroup({
      layout: this.resetPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: cache.resetParamsBuffer } },
        { binding: 1, resource: { buffer: cache.indirectArgsBuffer } },
      ],
    });

    cache.cullingGroup2 = device.createBindGroup({
      layout: this.cullingGroup2Layout,
      entries: [
        { binding: 0, resource: { buffer: cache.cullingParamsBuffer } },
        { binding: 1, resource: { buffer: cache.activePageIdsBuffer } },
        { binding: 2, resource: { buffer: scene.pageNodeIdsBuffer } },
        { binding: 3, resource: { buffer: this.frustumsBuffer } },
        { binding: 4, resource: { buffer: cache.bucketBaseOffsetsBuffer } },
        { binding: 5, resource: { buffer: cache.indirectArgsBuffer } },
        { binding: 6, resource: { buffer: cache.visibleInstanceIdsBuffer } },
        { binding: 7, resource: { buffer: scene.nodeVisibilityBuffer } },
      ],
    });

    cache.dirLightGroup2 = device.createBindGroup({
      layout: this.dirLightGroup2Layout,
      entries: [
        { binding: 0, resource: { buffer: this.viewUniformBuffer, offset: 0, size: ViewUniformSchema.byteSize } },
        { binding: 1, resource: { buffer: cache.dirLightBuffer } },
      ],
    });

    cache.pointLightGroup2 = device.createBindGroup({
      layout: this.pointLightGroup2Layout,
      entries: [
        { binding: 0, resource: { buffer: this.viewUniformBuffer, offset: 0, size: ViewUniformSchema.byteSize } },
        { binding: 1, resource: { buffer: cache.pointLightBuffer } },
      ],
    });

    cache.invalidateRenderBundles();
  }

  _resolveSurfaceVariant(mat, mesh = null) {
    const effect = mat.effect;
    const rs = mat.renderState;
    const alphaMode = rs?.alphaMode ?? (effect.alphaMask ? 'mask' : 'opaque');
    const doubleSided = Boolean(rs?.doubleSided ?? effect.doubleSided ?? false);
    const skinned = Boolean((mesh && mesh.isSkinned) || effect.skinned);
    const variantKey = `${effect.id}|${alphaMode}|${doubleSided ? 'ds' : 'ccw'}|${skinned ? 'skin' : 'static'}`;
    return {
      ...effect,
      id: effect.id,
      alphaMode,
      alphaMask: alphaMode === 'mask',
      doubleSided,
      skinned,
      variantKey,
    };
  }

  async _getOrCreateSurfacePipeline(effect, passMode) {
    const baseKey = effect.variantKey || effect.id;
    const key = `${baseKey}:${passMode}`;
    if (this.pipelineCache.has(key)) {
      return this.pipelineCache.get(key);
    }

    const { device } = this.gpu;
    const assembled = ShaderAssembler.buildSurfaceShader(
      effect,
      passMode,
      this.gpu.supportsIndirectFirstInstance
    );
    const module = await this.gpu.createShaderModule(key, assembled.code, assembled.sections);

    const vertexBuffers = [{
      arrayStride: 48,
      attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x3' },
        { shaderLocation: 1, offset: 12, format: 'float32x3' },
        { shaderLocation: 2, offset: 24, format: 'float32x2' },
        { shaderLocation: 3, offset: 32, format: 'float32x4' },
      ],
    }];
    if (effect.skinned) {
      vertexBuffers.push({
        arrayStride: 16,
        attributes: [
          { shaderLocation: 4, offset: 0, format: 'uint16x4' },
          { shaderLocation: 5, offset: 8, format: 'unorm16x4' },
        ],
      });
    }

    const cullMode = effect.doubleSided ? 'none' : 'back';
    let pipeline;

    if (passMode === 'gbuffer') {
      pipeline = this.gpu.trackValidation(`Create_GBuffer_${baseKey}`, () =>
        device.createRenderPipeline({
          label: `GBuffer_${baseKey}`,
          layout: this.geometryPipelineLayout,
          vertex: { module, entryPoint: 'vs_main', buffers: vertexBuffers },
          fragment: {
            module,
            entryPoint: 'fs_main',
            targets: [
              { format: 'rgba8unorm-srgb' },
              { format: 'rg16float' },
              { format: 'rgba8unorm' },
              { format: 'rgba16float' },
            ],
          },
          primitive: { topology: 'triangle-list', cullMode },
          depthStencil: {
            format: 'depth32float',
            depthWriteEnabled: true,
            depthCompare: 'greater',
          },
        })
      );
    } else {
      pipeline = this.gpu.trackValidation(`Create_Shadow_${baseKey}`, () =>
        device.createRenderPipeline({
          label: `Shadow_${baseKey}`,
          layout: this.geometryPipelineLayout,
          vertex: { module, entryPoint: 'vs_main', buffers: vertexBuffers },
          fragment: { module, entryPoint: 'fs_shadow', targets: [] },
          primitive: { topology: 'triangle-list', cullMode },
          depthStencil: {
            format: 'depth32float',
            depthWriteEnabled: true,
            depthCompare: 'greater',
          },
        })
      );
    }

    this.pipelineCache.set(key, pipeline);
    this.pipelineVersion++;
    return pipeline;
  }

  async warmUpPipelines() {
    for (const mat of this.resources.materials) {
      if (!mat) continue;
      const variant = this._resolveSurfaceVariant(mat);
      await this._getOrCreateSurfacePipeline(variant, 'gbuffer');
      await this._getOrCreateSurfacePipeline(variant, 'shadow');
    }
  }

  async warmUpScene(scene) {
    if (!scene) return;
    for (const b of scene.buckets) {
      if (!b || b.refCount === 0) continue;
      const mat = this.resources.materials[b.materialId];
      const mesh = this.resources.meshes[b.meshId];
      if (!mat || !mesh) continue;
      const variant = this._resolveSurfaceVariant(mat, mesh);
      await this._getOrCreateSurfacePipeline(variant, 'gbuffer');
      await this._getOrCreateSurfacePipeline(variant, 'shadow');
    }
  }

  _requestSurfacePipeline(variant) {
    const baseKey = variant?.variantKey || variant?.id;
    if (!variant || this._pendingPipelines.has(baseKey)) return;
    const promise = (async () => {
      try {
        await this._getOrCreateSurfacePipeline(variant, 'gbuffer');
        await this._getOrCreateSurfacePipeline(variant, 'shadow');
      } catch (err) {
        console.error(`[DeferredRenderer] Failed to compile surface pipeline "${baseKey}":`, err);
      } finally {
        this._pendingPipelines.delete(baseKey);
      }
    })();
    this._pendingPipelines.set(baseKey, promise);
  }

  _syncSceneIndirectTemplates(scene, cache, viewCount) {
    const buckets = scene.buckets;
    const bucketCount = buckets.length;
    if (bucketCount === 0) {
      scene.bucketsDirty = false;
      cache.totalInstancesPerView = 0;
      cache.lastViewCount = viewCount;
      cache.sortedBuckets = [];
      cache.invalidateRenderBundles();
      return;
    }

    let totalInstances = 0;
    const baseOffsets = new Uint32Array(bucketCount);
    for (let b = 0; b < bucketCount; b++) {
      baseOffsets[b] = totalInstances;
      totalInstances += buckets[b].refCount;
    }
    cache.totalInstancesPerView = totalInstances;

    const totalArgs = viewCount * bucketCount;
    const neededVisible = Math.max(1, viewCount * totalInstances);
    this._ensureSceneIndirectCapacity(scene, cache, totalArgs, neededVisible);

    const { device } = this.gpu;
    const argsData = new Uint32Array(totalArgs * 5);
    const argsI32 = new Int32Array(argsData.buffer);
    for (let v = 0; v < viewCount; v++) {
      for (let b = 0; b < bucketCount; b++) {
        const argIdx = v * bucketCount + b;
        const bucket = buckets[b];
        const mesh = this.resources.meshes[bucket.meshId];
        const sub = mesh?.subMeshes?.[bucket.subMeshIndex ?? 0] || null;
        const firstInst = v * totalInstances + baseOffsets[b];
        const base = argIdx * 5;
        argsData[base + 0] = sub ? sub.indexCount : (mesh ? mesh.indexCount : 0);
        argsData[base + 1] = 0;
        argsData[base + 2] = sub ? sub.firstIndex : 0;
        argsI32[base + 3] = sub ? sub.baseVertex : 0;
        argsData[base + 4] = this.gpu.supportsIndirectFirstInstance ? firstInst : 0;
      }
    }

    if (!this.gpu.supportsIndirectFirstInstance && totalArgs > cache.drawOffsetCapacity) {
      cache.drawOffsetCapacity = totalArgs * 2;
      cache.drawOffsetBuffer.destroy();
      cache.drawOffsetBuffer = device.createBuffer({
        label: `${scene.name}_DrawOffsetDynamicUniform`,
        size: cache.drawOffsetCapacity * DRAW_OFFSET_STRIDE,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      this._rebuildSceneBindGroups(scene, cache);
    }

    if (!this.gpu.supportsIndirectFirstInstance) {
      const offsetData = new Uint32Array((totalArgs * DRAW_OFFSET_STRIDE) >>> 2);
      const strideU32 = DRAW_OFFSET_STRIDE >>> 2;
      for (let v = 0; v < viewCount; v++) {
        for (let b = 0; b < bucketCount; b++) {
          const argIdx = v * bucketCount + b;
          offsetData[argIdx * strideU32] = v * totalInstances + baseOffsets[b];
        }
      }
      device.queue.writeBuffer(cache.drawOffsetBuffer, 0, offsetData);
    }

    const mats = this.resources.materials;
    const meshes = this.resources.meshes;
    for (const b of buckets) {
      const mat = mats[b.materialId];
      const mesh = meshes[b.meshId];
      if (!mat) continue;
      const variant = this._resolveSurfaceVariant(mat, mesh);
      if (!this.pipelineCache.has(`${variant.variantKey}:gbuffer`) || !this.pipelineCache.has(`${variant.variantKey}:shadow`)) {
        this._requestSurfacePipeline(variant);
      }
    }

    cache.sortedBuckets = [...buckets].sort((a, b) => {
      const va = mats[a.materialId] ? this._resolveSurfaceVariant(mats[a.materialId], meshes[a.meshId]).variantKey : '';
      const vb = mats[b.materialId] ? this._resolveSurfaceVariant(mats[b.materialId], meshes[b.meshId]).variantKey : '';
      if (va !== vb) return va < vb ? -1 : 1;
      if (a.meshId !== b.meshId) return a.meshId - b.meshId;
      return a.materialId - b.materialId;
    });
    cache.invalidateRenderBundles();

    cache.bucketBaseOffsets = baseOffsets;
    cache.lastViewCount = viewCount;
    device.queue.writeBuffer(cache.bucketBaseOffsetsBuffer, 0, baseOffsets);
    device.queue.writeBuffer(cache.indirectArgsBuffer, 0, argsData);
    scene.bucketsDirty = false;
  }

  _writeViewUniform(viewId, viewMat, projMat, viewProjMat, invViewProjMat, invProjMat, pos, near, far, isShadow) {
    const strideF = VIEW_UNIFORM_STRIDE >>> 2;
    const base = viewId * strideF;
    const fOff = ViewUniformSchema.f32Offsets;
    const uOff = ViewUniformSchema.u32Offsets;

    this.viewUniformF32.set(viewMat, base + fOff.view);
    this.viewUniformF32.set(projMat, base + fOff.proj);
    this.viewUniformF32.set(viewProjMat, base + fOff.viewProj);
    this.viewUniformF32.set(invViewProjMat, base + fOff.invViewProj);
    this.viewUniformF32.set(invProjMat, base + fOff.invProj);
    this.viewUniformF32.set(pos, base + fOff.position);
    this.viewUniformF32[base + fOff.near] = near;
    this.viewUniformF32[base + fOff.far] = far;
    this.viewUniformU32[base + uOff.viewId] = viewId;
    this.viewUniformU32[base + uOff.isShadow] = isShadow ? 1 : 0;

    const fBase = viewId * FrustumSchema.f32Length;
    const planesView = this.frustumsStaging.f32.subarray(fBase, fBase + 24);
    Frustum.extractPlanesFromViewProj(planesView, viewProjMat);
  }

  /**
   * 帧首上传 Tier 0 EngineUniforms（全引擎全局唯一，每帧调用 1 次）
   * @param {number} timeSec
   * @param {number} deltaSec
   * @param {number} frameId
   */
  beginFrame(timeSec, deltaSec, frameId) {
    const { device } = this.gpu;
    const { f32, u32, buffer } = this.engineStaging;
    const fOff = EngineUniformSchema.f32Offsets;
    const uOff = EngineUniformSchema.u32Offsets;

    this._frameDeltaSec = deltaSec;
    f32[fOff.time] = timeSec;
    f32[fOff.deltaTime] = deltaSec;
    u32[uOff.frameId] = frameId;
    u32[uOff.debugMode] = this.debugMode;
    device.queue.writeBuffer(this.engineUniformBuffer, 0, buffer);
  }

  render(scene, camerasInput, options = {}) {
    const { device } = this.gpu;
    const deltaSec = options.deltaSec ?? this._frameDeltaSec;
    const cameras = Array.isArray(camerasInput) ? camerasInput : [camerasInput];
    const shadowViewId = cameras.length;
    const viewCount = cameras.length + 1;
    if (viewCount > MAX_VIEWS) {
      throw new Error(`[DeferredRenderer] Exceeded MAX_VIEWS=${MAX_VIEWS}`);
    }

    const cache = this._getSceneCache(scene);
    const bucketCount = scene.buckets.length;

    // 逐级 Dirty：若全局共享材质发生变更，检查本场景引用的桶是否受影响并置位 bucketsDirty
    if (cache.lastMaterialDirtyVersion !== this.resources.materialDirtyVersion) {
      const mats = this.resources.materials;
      for (const b of scene.buckets) {
        const mat = mats[b.materialId];
        if (mat && mat.dirtyVersion > cache.lastMaterialDirtyVersion) {
          scene.bucketsDirty = true;
          break;
        }
      }
      cache.lastMaterialDirtyVersion = this.resources.materialDirtyVersion;
    }

    if (scene.bucketsDirty || cache.lastViewCount !== viewCount) {
      this._syncSceneIndirectTemplates(scene, cache, viewCount);
    }

    // 1. 写入全部 Camera (0..N-1) 与 Shadow (N) 的视图矩阵与视锥
    for (let i = 0; i < cameras.length; i++) {
      const cam = cameras[i];
      this._writeViewUniform(
        i,
        cam.viewMat,
        cam.projMat,
        cam.viewProjMat,
        cam.invViewProjMat,
        cam.invProjMat,
        cam.eyePos,
        cam.near,
        cam.far,
        false
      );
    }

    const dirLight = scene.dirLight;
    const dir = dirLight.direction;
    const sc = cache.shadowCache;
    if (
      dir[0] !== sc.dirX ||
      dir[1] !== sc.dirY ||
      dir[2] !== sc.dirZ ||
      dirLight.shadowExtent !== sc.shadowExtent
    ) {
      const dLen = Math.hypot(dir[0], dir[1], dir[2]) || 1.0;
      const nx = dir[0] / dLen;
      const ny = dir[1] / dLen;
      const nz = dir[2] / dLen;
      const ext = dirLight.shadowExtent;

      sc.dirX = dir[0];
      sc.dirY = dir[1];
      sc.dirZ = dir[2];
      sc.shadowExtent = ext;
      sc.nx = nx;
      sc.ny = ny;
      sc.nz = nz;
      sc.shadowEye[0] = -nx * 25;
      sc.shadowEye[1] = -ny * 25;
      sc.shadowEye[2] = -nz * 25;
      const shadowUp = Math.abs(ny) > 0.99 ? [0, 0, 1] : [0, 1, 0];
      Mat4.lookAt(sc.shadowView, sc.shadowEye, [0, 0, 0], shadowUp);
      Mat4.orthoReversedZ(sc.shadowProj, -ext, ext, -ext, ext, 1.0, 60.0);
      Mat4.multiply(sc.shadowVP, sc.shadowProj, sc.shadowView);
      Mat4.invert(sc.shadowInvVP, sc.shadowVP);
      Mat4.invert(sc.shadowInvP, sc.shadowProj);
    }

    this._writeViewUniform(
      shadowViewId,
      sc.shadowView,
      sc.shadowProj,
      sc.shadowVP,
      sc.shadowInvVP,
      sc.shadowInvP,
      sc.shadowEye,
      1.0,
      60.0,
      true
    );

    device.queue.writeBuffer(this.viewUniformBuffer, 0, this.viewUniformStaging, 0, viewCount * VIEW_UNIFORM_STRIDE);
    device.queue.writeBuffer(this.frustumsBuffer, 0, this.frustumsStaging.buffer, 0, viewCount * FrustumSchema.byteSize);

    // 仅在方向光参数变化时上传
    const ld = cache.lastDirLight;
    if (
      sc.nx !== ld.nx ||
      sc.ny !== ld.ny ||
      sc.nz !== ld.nz ||
      sc.shadowExtent !== ld.shadowExtent ||
      dirLight.color[0] !== ld.colorR ||
      dirLight.color[1] !== ld.colorG ||
      dirLight.color[2] !== ld.colorB ||
      dirLight.intensity !== ld.intensity ||
      dirLight.shadowLayer !== ld.shadowLayer ||
      dirLight.shadowBias !== ld.shadowBias ||
      dirLight.normalBias !== ld.normalBias
    ) {
      ld.nx = sc.nx;
      ld.ny = sc.ny;
      ld.nz = sc.nz;
      ld.shadowExtent = sc.shadowExtent;
      ld.colorR = dirLight.color[0];
      ld.colorG = dirLight.color[1];
      ld.colorB = dirLight.color[2];
      ld.intensity = dirLight.intensity;
      ld.shadowLayer = dirLight.shadowLayer;
      ld.shadowBias = dirLight.shadowBias;
      ld.normalBias = dirLight.normalBias;

      const { f32, i32, buffer } = this.dirLightStaging;
      const fOff = DirectionalLightSchema.f32Offsets;
      const iOff = DirectionalLightSchema.i32Offsets;
      f32.set(sc.shadowVP, fOff.lightViewProj);
      f32[fOff.direction + 0] = sc.nx;
      f32[fOff.direction + 1] = sc.ny;
      f32[fOff.direction + 2] = sc.nz;
      f32[fOff.intensity] = dirLight.intensity;
      f32.set(dirLight.color, fOff.color);
      i32[iOff.shadowLayer] = dirLight.shadowLayer;
      f32[fOff.shadowBias] = dirLight.shadowBias;
      f32[fOff.normalBias] = dirLight.normalBias;
      f32[fOff.shadowTexelSize] = 1.0 / this.shadowSize;
      device.queue.writeBuffer(cache.dirLightBuffer, 0, buffer);
    }

    // 仅在点光源数量或属性变化时上传
    const ptCount = scene.pointLights.length;
    if (ptCount > cache.pointLightCapacity) {
      cache.pointLightCapacity = Math.max(cache.pointLightCapacity * 2, ptCount);
      cache.pointLightStaging = PointLightSchema.createArray(cache.pointLightCapacity);
      cache.pointLightBuffer.destroy();
      cache.pointLightBuffer = device.createBuffer({
        label: `${scene.name}_PointLights`,
        size: cache.pointLightCapacity * PointLightSchema.byteSize,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      cache.lastPointLightCount = -1;
      this._rebuildSceneBindGroups(scene, cache);
    }
    if (ptCount > 0) {
      const { f32, u32, buffer } = cache.pointLightStaging;
      const fOff = PointLightSchema.f32Offsets;
      const uOff = PointLightSchema.u32Offsets;
      const stride = PointLightSchema.f32Length;
      let ptChanged = ptCount !== cache.lastPointLightCount;

      for (let i = 0; i < ptCount; i++) {
        const l = scene.pointLights[i];
        const b = i * stride;
        const c0 = l.color[0], c1 = l.color[1], c2 = l.color[2];
        const ox = l.localOffset[0], oy = l.localOffset[1], oz = l.localOffset[2];
        if (
          f32[b + fOff.color + 0] !== c0 ||
          f32[b + fOff.color + 1] !== c1 ||
          f32[b + fOff.color + 2] !== c2 ||
          f32[b + fOff.intensity] !== l.intensity ||
          f32[b + fOff.localOffset + 0] !== ox ||
          f32[b + fOff.localOffset + 1] !== oy ||
          f32[b + fOff.localOffset + 2] !== oz ||
          f32[b + fOff.radius] !== l.radius ||
          u32[b + uOff.nodeId] !== l.nodeId ||
          u32[b + uOff.flags] !== l.flags
        ) {
          f32[b + fOff.color + 0] = c0;
          f32[b + fOff.color + 1] = c1;
          f32[b + fOff.color + 2] = c2;
          f32[b + fOff.intensity] = l.intensity;
          f32[b + fOff.localOffset + 0] = ox;
          f32[b + fOff.localOffset + 1] = oy;
          f32[b + fOff.localOffset + 2] = oz;
          f32[b + fOff.radius] = l.radius;
          u32[b + uOff.nodeId] = l.nodeId;
          u32[b + uOff.flags] = l.flags;
          ptChanged = true;
        }
      }
      if (ptChanged) {
        cache.lastPointLightCount = ptCount;
        device.queue.writeBuffer(cache.pointLightBuffer, 0, buffer, 0, ptCount * PointLightSchema.byteSize);
      }
    } else {
      cache.lastPointLightCount = 0;
    }

    const encoder = device.createCommandEncoder({ label: 'TieredDeferredFrameEncoder' });

    const track = !this._validatedFirstFrame
      ? (label, fn) => this.gpu.trackValidation(label, fn)
      : (_label, fn) => fn();

    // 3. Patch + Scene 层级 Transform Update（写 Tier 1 SceneUniforms + 更新矩阵）
    track('SceneUpdate', () => {
      scene.encodeUpdate(encoder, this.engineGroup0, viewCount, deltaSec);
    });
    // 3.5 GPU Particle 3-Pass 自驱模拟（此时 nodesBuffer 已有本帧最新 worldMatrix）
    track('ParticleSimulate', () => {
      scene.particles?.encodeSimulate(encoder, this.engineGroup0, deltaSec);
    });
    const dispatchTable = scene.dispatchTable;
    const activePageCount = dispatchTable.totalActivePages;

    // 4. ResetIndirectPass + One-Pass Multi-Frustum Culling（参数与页表按变化脏上传）
    if (bucketCount > 0 && activePageCount > 0) {
      const totalArgs = viewCount * bucketCount;
      const shadowViewMask = 1 << shadowViewId;

      if (cache.lastResetTotalArgs !== totalArgs) {
        cache.lastResetTotalArgs = totalArgs;
        this.resetParamsStaging[0] = totalArgs;
        device.queue.writeBuffer(cache.resetParamsBuffer, 0, this.resetParamsStaging);
      }

      if (cache.lastDispatchTable !== dispatchTable) {
        cache.lastDispatchTable = dispatchTable;
        if (dispatchTable.packedPageIds.length > 0) {
          device.queue.writeBuffer(cache.activePageIdsBuffer, 0, dispatchTable.packedPageIds);
        }
      }

      if (
        cache.lastCullingTotalInstances !== cache.totalInstancesPerView ||
        cache.lastCullingActivePages !== activePageCount ||
        cache.lastCullingShadowMask !== shadowViewMask
      ) {
        cache.lastCullingTotalInstances = cache.totalInstancesPerView;
        cache.lastCullingActivePages = activePageCount;
        cache.lastCullingShadowMask = shadowViewMask;
        this.cullingParamsStaging[0] = cache.totalInstancesPerView;
        this.cullingParamsStaging[1] = activePageCount;
        this.cullingParamsStaging[2] = shadowViewMask;
        device.queue.writeBuffer(cache.cullingParamsBuffer, 0, this.cullingParamsStaging);
      }

      track('ResetIndirectPass', () => {
        const resetPass = encoder.beginComputePass({ label: 'ResetIndirectPass' });
        resetPass.setPipeline(this.resetPipeline);
        resetPass.setBindGroup(0, cache.resetBindGroup);
        resetPass.dispatchWorkgroups(Math.ceil(totalArgs / 64));
        resetPass.end();
      });

      track('MultiFrustumCullingPass', () => {
        const cullPass = encoder.beginComputePass({ label: 'MultiFrustumCullingPass' });
        cullPass.setPipeline(this.cullingPipeline);
        cullPass.setBindGroup(0, this.engineGroup0);
        cullPass.setBindGroup(1, scene.sharedReadGroup1);
        cullPass.setBindGroup(2, cache.cullingGroup2);
        cullPass.dispatchWorkgroups(activePageCount);
        cullPass.end();
      });
    }

    // 5. Shadow Pass（单层，消费 viewId = shadowViewId，使用预录 RenderBundle）
    {
      const shadowBundle = this.useRenderBundles
        ? track('ShadowBundle', () => this._getOrCreateRenderBundle(scene, cache, shadowViewId, 'shadow'))
        : null;
      track('ShadowPass', () => {
        const shadowPass = encoder.beginRenderPass({
          label: 'ShadowPass_Layer0',
          colorAttachments: [],
          depthStencilAttachment: {
            view: this.shadowLayerView,
            depthClearValue: 0.0,
            depthLoadOp: 'clear',
            depthStoreOp: 'store',
          },
        });
        if (this.useRenderBundles) {
          if (shadowBundle) shadowPass.executeBundles([shadowBundle]);
        } else {
          this._recordBucketDraws(scene, cache, shadowPass, shadowViewId, 'shadow');
        }
        shadowPass.end();
      });
    }

    // 6. 遍历所有 Camera 输出到各自 GBuffer -> Lighting -> 目标 RenderTarget/SwapChain
    const swapView = this.gpu.context.getCurrentTexture().createView();

    for (let camIdx = 0; camIdx < cameras.length; camIdx++) {
      const cam = cameras[camIdx];
      const gbuf = this._getCameraGBuffer(cam);
      const v = gbuf.views;
      const camDynOffset = camIdx * VIEW_UNIFORM_STRIDE;

      // 6a. Thin G-Buffer Geometry Pass（使用预录 RenderBundle）
      const gbufferBundle = this.useRenderBundles
        ? track(`GBufferBundle_Cam${camIdx}`, () => this._getOrCreateRenderBundle(scene, cache, camIdx, 'gbuffer'))
        : null;
      track(`ThinGBufferPass_Cam${camIdx}`, () => {
        const gbufferPass = encoder.beginRenderPass({
          label: `ThinGBufferPass_Cam${camIdx}`,
          colorAttachments: [
            { view: v.rt0, clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' },
            { view: v.rt1, clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: 'clear', storeOp: 'store' },
            { view: v.rt2, clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: 'clear', storeOp: 'store' },
            { view: v.hdr, clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' },
          ],
          depthStencilAttachment: {
            view: v.depth,
            depthClearValue: 0.0,
            depthLoadOp: 'clear',
            depthStoreOp: 'store',
          },
        });
        if (this.useRenderBundles) {
          if (gbufferBundle) gbufferPass.executeBundles([gbufferBundle]);
        } else {
          this._recordBucketDraws(scene, cache, gbufferPass, camIdx, 'gbuffer');
        }
        gbufferPass.end();
      });

      // 6b. Deferred Lighting Pass
      track(`DeferredLightingPass_Cam${camIdx}`, () => {
        const lightPass = encoder.beginRenderPass({
          label: `DeferredLightingPass_Cam${camIdx}`,
          colorAttachments: [{
            view: v.hdr,
            loadOp: 'load',
            storeOp: 'store',
          }],
          depthStencilAttachment: {
            view: v.depth,
            depthReadOnly: true,
          },
        });

        lightPass.setPipeline(this.dirLightPipeline);
        lightPass.setBindGroup(0, this.engineGroup0);
        lightPass.setBindGroup(1, scene.sharedReadGroup1);
        lightPass.setBindGroup(2, cache.dirLightGroup2, [camDynOffset]);
        lightPass.setBindGroup(3, gbuf.dirLightGroup3);
        lightPass.draw(3, 1, 0, 0);

        if (ptCount > 0) {
          lightPass.setPipeline(this.pointLightPipeline);
          // 与 dirLightPipeline 共用 @group(0)/@group(1) 布局，直接延续绑定
          lightPass.setBindGroup(2, cache.pointLightGroup2, [camDynOffset]);
          lightPass.setBindGroup(3, gbuf.pointLightGroup3);
          lightPass.setVertexBuffer(0, this.sphereMesh.vertexBuffer);
          lightPass.setIndexBuffer(this.sphereMesh.indexBuffer, this.sphereMesh.indexFormat);
          lightPass.drawIndexed(this.sphereMesh.indexCount, ptCount, 0, 0, 0);
        }

        lightPass.end();
      });

      // 6c. Forward Transparent Pass（GPU Particle + 可插拔自定义 Forward Renderables，如 Lines3D / Gizmo）
      const hasParticles = !!(scene.particles && scene.particles.emitters.length > 0);
      const hasForwardRenderables = !!(scene.forwardRenderables && scene.forwardRenderables.length > 0);
      if (hasParticles || hasForwardRenderables) {
        track(`ForwardTransparentPass_Cam${camIdx}`, () => {
          const forwardPass = encoder.beginRenderPass({
            label: `ForwardTransparentPass_Cam${camIdx}`,
            colorAttachments: [{
              view: v.hdr,
              loadOp: 'load',
              storeOp: 'store',
            }],
            depthStencilAttachment: {
              view: v.depth,
              depthReadOnly: true,
            },
          });
          if (hasParticles) {
            scene.particles.encodeRender(forwardPass, this.engineGroup0, gbuf.particleViewGroup2, camDynOffset);
          }
          if (hasForwardRenderables) {
            const forwardCtx = {
              gpu: this.gpu,
              scene,
              engineGroup0: this.engineGroup0,
              sceneReadGroup1: scene.sharedReadGroup1,
              viewGroup2: gbuf.particleViewGroup2,
              viewDynOffset: camDynOffset,
              camera: cam,
              camIdx,
            };
            for (let i = 0; i < scene.forwardRenderables.length; i++) {
              const renderable = scene.forwardRenderables[i];
              if (renderable && renderable.visible !== false) {
                renderable.encodeRender(forwardPass, forwardCtx);
              }
            }
          }
          forwardPass.end();
        });
      }

      // 6d. Post-Process 输出
      const targetView = cam.renderTarget ? cam.renderTarget.view : swapView;
      track(`PostProcessPass_Cam${camIdx}`, () => {
        const postPass = encoder.beginRenderPass({
          label: `PostProcessPass_Cam${camIdx}`,
          colorAttachments: [{
            view: targetView,
            clearValue: { r: 0, g: 0, b: 0, a: 1 },
            loadOp: 'clear',
            storeOp: 'store',
          }],
        });
        postPass.setPipeline(this.postPipeline);
        postPass.setBindGroup(0, this.engineGroup0);
        postPass.setBindGroup(1, gbuf.postGroup1);
        postPass.draw(3, 1, 0, 0);
        postPass.end();
      });
    }

    // 7. PIP 叠加预览
    if (options.pipTarget && options.pipTarget.view) {
      if (!this._cachedPipGroup || this._cachedPipView !== options.pipTarget.view) {
        this._cachedPipView = options.pipTarget.view;
        this._cachedPipGroup = device.createBindGroup({
          layout: this.pipPipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: this.pipRectBuffer } },
            { binding: 1, resource: options.pipTarget.view },
            { binding: 2, resource: this.pipSampler },
          ],
        });
      }

      track('PipOverlayPass', () => {
        const pipPass = encoder.beginRenderPass({
          label: 'PipOverlayPass',
          colorAttachments: [{
            view: swapView,
            loadOp: 'load',
            storeOp: 'store',
          }],
        });
        pipPass.setPipeline(this.pipPipeline);
        pipPass.setBindGroup(0, this._cachedPipGroup);
        pipPass.draw(6, 1, 0, 0);
        pipPass.end();
      });
    }

    track('CommandEncoderFinish', () => {
      device.queue.submit([encoder.finish()]);
    });
    this._validatedFirstFrame = true;
    this.resources.flushPendingDestroys();
    scene.particles?.swapBuffers();

    this.lastStats = {
      sceneName: scene.name,
      activeNodes: scene.allocator.activeNodeCount,
      activePages: activePageCount,
      maxDepth: dispatchTable.maxDepth,
      buckets: bucketCount,
      pointLights: ptCount,
      emitterCount: scene.particles ? scene.particles.emitters.length : 0,
      cameraCount: cameras.length,
    };
  }

  _getOrCreateRenderBundle(scene, cache, viewId, passMode) {
    if (cache.bundlePipelineVersion !== this.pipelineVersion) {
      cache.invalidateRenderBundles();
      cache.bundlePipelineVersion = this.pipelineVersion;
    }

    if (passMode === 'shadow') {
      if (cache.shadowBundle) return cache.shadowBundle;
    } else if (cache.gbufferBundles[viewId]) {
      return cache.gbufferBundles[viewId];
    }

    const sorted = cache.sortedBuckets;
    const bucketCount = scene.buckets.length;
    if (bucketCount === 0 || sorted.length === 0) return null;

    const { device } = this.gpu;
    const bundleEncoder = device.createRenderBundleEncoder(
      passMode === 'shadow'
        ? {
            label: `${scene.name}_ShadowBundle_V${viewId}`,
            colorFormats: [],
            depthStencilFormat: 'depth32float',
          }
        : {
            label: `${scene.name}_GBufferBundle_V${viewId}`,
            colorFormats: ['rgba8unorm-srgb', 'rg16float', 'rgba8unorm', 'rgba16float'],
            depthStencilFormat: 'depth32float',
          }
    );

    const drawCount = this._recordBucketDraws(scene, cache, bundleEncoder, viewId, passMode, true);
    if (drawCount === 0) return null;

    const bundle = bundleEncoder.finish({
      label: `${scene.name}_${passMode}Bundle_V${viewId}`,
    });
    if (passMode === 'shadow') {
      cache.shadowBundle = bundle;
    } else {
      cache.gbufferBundles[viewId] = bundle;
    }
    return bundle;
  }

  /**
   * 录制所有 DrawBucket 的间接绘制指令。
   * 注意：当 `isBundle === true`（Safari GPURenderBundle 兼容路径）时，必须对每次 draw
   * 显式重绑 pipeline、bindGroup(0..3) 与 vertex/index buffer，切勿“优化”为跨 draw 去重；
   * 否则在 Safari/WebKit WebGPU 的 GPURenderBundle 编码/执行路径下会触发状态丢失或校验异常。
   * （直绘路径 `isBundle === false` 仍保留去重优化。）
   */
  _recordBucketDraws(scene, cache, passEncoder, viewId, passMode, isBundle = false) {
    const sorted = cache.sortedBuckets;
    const bucketCount = scene.buckets.length;
    if (bucketCount === 0 || sorted.length === 0) return 0;

    const viewDynOffset = viewId * VIEW_UNIFORM_STRIDE;
    const supportsFirstInst = this.gpu.supportsIndirectFirstInstance;

    let lastPipeline = null;
    let lastMaterialId = -1;
    let lastMeshId = -1;
    let drawCount = 0;

    for (const b of sorted) {
      if (b.refCount === 0) continue;
      const mat = this.resources.materials[b.materialId];
      const mesh = this.resources.meshes[b.meshId];
      if (!mat || !mesh) continue;
      const variant = this._resolveSurfaceVariant(mat, mesh);
      const pipeline = this.pipelineCache.get(`${variant.variantKey}:${passMode}`);
      if (!pipeline) {
        this._requestSurfacePipeline(variant);
        continue;
      }
      if (variant.skinned && !mesh.skinVertexBuffer) {
        continue;
      }

      // Safari GPURenderBundle 兼容要求（见 commit 63d003e）：Bundle 内每次 draw 必须显式重绑全套状态，不可省去 `isBundle ||`
      if (isBundle || pipeline !== lastPipeline) {
        passEncoder.setPipeline(pipeline);
        lastPipeline = pipeline;
      }

      const argIdx = viewId * bucketCount + b.bucketId;
      if (isBundle || drawCount === 0) {
        passEncoder.setBindGroup(0, this.engineGroup0);
        passEncoder.setBindGroup(1, scene.sharedReadGroup1);
        if (supportsFirstInst) {
          passEncoder.setBindGroup(2, cache.viewDrawGroup2, [viewDynOffset, 0]);
        }
      }

      if (!supportsFirstInst) {
        passEncoder.setBindGroup(2, cache.viewDrawGroup2, [viewDynOffset, argIdx * DRAW_OFFSET_STRIDE]);
      }

      if (isBundle || b.materialId !== lastMaterialId) {
        passEncoder.setBindGroup(3, mat.bindGroup);
        lastMaterialId = b.materialId;
      }

      if (isBundle || b.meshId !== lastMeshId) {
        passEncoder.setVertexBuffer(0, mesh.vertexBuffer);
        if (mesh.skinVertexBuffer) {
          passEncoder.setVertexBuffer(1, mesh.skinVertexBuffer);
        }
        passEncoder.setIndexBuffer(mesh.indexBuffer, mesh.indexFormat);
        lastMeshId = b.meshId;
      }

      passEncoder.drawIndexedIndirect(cache.indirectArgsBuffer, argIdx * 20);
      drawCount++;
    }

    return drawCount;
  }

  dispose() {
    this.mainGBuffer.dispose();
    for (const g of this._allRtGBuffers) {
      g.dispose();
    }
    this.shadowTex?.destroy();
    this.viewUniformBuffer?.destroy();
    this.frustumsBuffer?.destroy();
    this.pipRectBuffer?.destroy();
  }
}
