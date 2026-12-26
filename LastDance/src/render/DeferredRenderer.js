/**
 * DeferredRenderer：采用四层 BindGroup 架构的多 Scene + 多 Camera 延迟渲染器。
 *
 * - @group(0): Engine Tier   (uEngine)
 * - @group(1): Scene Tier    (uScene, nodes[]) —— 由各 Scene 独立持有
 * - @group(2): View/Pass Tier (uView, visibleInstanceIds, uDrawOffset / uDirLight / pointLights)
 * - @group(3): Material / Target Tier (uMaterial+贴图 / GBuffer+Shadow)
 *
 * 具体缓存与 Pass 编码委托给 SceneRenderCache、SurfacePipelineCache 与 RenderPasses。
 */

import {
  EngineUniformSchema,
  ViewUniformSchema,
  FrustumSchema,
  DirectionalLightSchema,
  PointLightSchema,
  BakeEnvUniformSchema,
} from '../rhi/StructSchema.js';
import { getSharedLayouts } from '../rhi/SharedLayouts.js';
import { createSphereMesh } from '../resource/ResourceManager.js';
import { GBuffer } from './GBuffer.js';
import {
  SceneRenderCache,
  VIEW_UNIFORM_STRIDE,
  DRAW_OFFSET_STRIDE,
  MAX_VIEWS,
} from './SceneRenderCache.js';
import { SurfacePipelineCache } from './SurfacePipelineCache.js';
import { TerrainRenderer } from './TerrainRenderer.js';
import {
  encodeResetAndCullingPasses,
  encodeShadowPass,
  encodeGBufferPass,
  encodeLightingPass,
  encodeForwardTransparentPass,
  encodePostProcessPass,
  encodePipOverlayPass,
} from './RenderPasses.js';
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
import { GPUProfiler } from '../rhi/GPUProfiler.js';
import { Mat4, Frustum } from '../math/Math.js';

export class DeferredRenderer {
  /**
   * @param {import('../rhi/GPUContext.js').GPUContext} gpu
   * @param {import('../resource/ResourceManager.js').ResourceManager} resources
   */
  constructor(gpu, resources) {
    this.gpu = gpu;
    this.profiler = new GPUProfiler(gpu.device);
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
    this.surfacePipelines = new SurfacePipelineCache(this);
    this.terrainRenderer = new TerrainRenderer(this);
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
      emitterCount: 0,
      cameraCount: 1,
    };
  }

  get pipelineCache() {
    return this.surfacePipelines.pipelineCache;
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

    // 1. 构建 4 层显式 BindGroupLayouts & PipelineLayouts（Geometry Pass @group(3) 挂接场景烘焙图集与地形纹理数组）
    this.geometryPipelineLayout = device.createPipelineLayout({
      label: 'SharedGeometryPipelineLayout',
      bindGroupLayouts: [
        this.layouts.engineGroupLayout,
        this.layouts.sceneViewDrawGroup1Layout,
        this.layouts.materialGroup2Layout,
        this.layouts.sceneBakeGroup3Layout,
      ],
    });

    this.bakeSampler = this.resources.getSampler({
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
      magFilter: 'linear',
      minFilter: 'linear',
      mipmapFilter: 'linear',
    });

    this.defaultBakeEnvBuffer = device.createBuffer({
      label: 'DefaultBakeEnvUniform',
      size: BakeEnvUniformSchema.byteSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    {
      const stg = BakeEnvUniformSchema.createArray(1);
      const o = BakeEnvUniformSchema.f32Offsets;
      stg.f32.set([0.0, 0.0, 0.0], o.skyShL0);
      stg.f32[o.bakeLightScale] = 1.0;
      stg.f32[o.envScale] = 1.0;
      stg.f32[o.dirBounceScale] = 1.0;
      stg.f32[o.skyBounceScale] = 1.0;
      stg.f32.set([1.0, 0.96, 0.88], o.sunColor);
      stg.f32[o.bakeAoRate] = 1.0;
      stg.f32.set([0.0, 0.0, 0.0], o.ambientFallback);
      stg.f32[o.bakeGiRate] = 0.0;
      device.queue.writeBuffer(this.defaultBakeEnvBuffer, 0, stg.buffer);
    }

    this.defaultInstanceBakeSTBuffer = device.createBuffer({
      label: 'DefaultInstanceBakeST',
      size: 16,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(this.defaultInstanceBakeSTBuffer, 0, new Float32Array([1, 1, 0, 0]));

    const dt = this.resources.defaultTextures;
    this.defaultBakeGroup3 = device.createBindGroup({
      label: 'Tier3_DefaultSceneBakeGroup',
      layout: this.layouts.sceneBakeGroup3Layout,
      entries: [
        { binding: 0, resource: { buffer: this.defaultBakeEnvBuffer } },
        { binding: 1, resource: { buffer: this.defaultInstanceBakeSTBuffer } },
        { binding: 2, resource: dt.linearWhite.view },
        { binding: 3, resource: dt.blackArray3.view },
        { binding: 4, resource: dt.neutralDirArray3.view },
        { binding: 5, resource: this.bakeSampler },
        { binding: 6, resource: dt.whiteArray1.view },
        { binding: 7, resource: dt.flatNormalArray1.view },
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

    this.dirLightGroup1Layout = device.createBindGroupLayout({
      label: 'Tier1_SceneViewDirLightGroupLayout',
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: ViewUniformSchema.byteSize } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      ],
    });

    this.dirLightGroup2Layout = device.createBindGroupLayout({
      label: 'Tier2_DirLightGBufferLayout',
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth', viewDimension: '2d-array' } },
        { binding: 5, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'comparison' } },
      ],
    });

    this.pointLightGroup1Layout = device.createBindGroupLayout({
      label: 'Tier1_SceneViewPointLightGroupLayout',
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: ViewUniformSchema.byteSize } },
        { binding: 3, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
      ],
    });

    this.pointLightGroup2Layout = device.createBindGroupLayout({
      label: 'Tier2_PointLightGBufferLayout',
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
            this.dirLightGroup1Layout,
            this.dirLightGroup2Layout,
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
            this.pointLightGroup1Layout,
            this.pointLightGroup2Layout,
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
    await this.terrainRenderer.init();
  }

  async warmUpPipelines() {
    return this.surfacePipelines.warmUpPipelines();
  }

  async warmUpScene(scene) {
    return this.surfacePipelines.warmUpScene(scene);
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
    if (gbuf.dirLightGroup2 && gbuf.pointLightGroup2 && gbuf.postGroup1) {
      return;
    }
    const { device } = this.gpu;
    const v = gbuf.views;

    gbuf.dirLightGroup2 = device.createBindGroup({
      layout: this.dirLightGroup2Layout,
      entries: [
        { binding: 0, resource: v.rt0 },
        { binding: 1, resource: v.rt1 },
        { binding: 2, resource: v.rt2 },
        { binding: 3, resource: v.depth },
        { binding: 4, resource: this.shadowArrayView },
        { binding: 5, resource: this.shadowCmpSampler },
      ],
    });

    gbuf.pointLightGroup2 = device.createBindGroup({
      layout: this.pointLightGroup2Layout,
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
  }

  _getForwardViewGroup1(scene, cache, gbuf) {
    const depthView = gbuf.views.depth;
    const cached = cache.forwardViewGroup1Cache.get(gbuf);
    if (cached && cached.depthView === depthView) {
      return cached.bindGroup;
    }
    const bindGroup = this.gpu.device.createBindGroup({
      label: `${scene.name}_ForwardViewGroup1_${gbuf.label}`,
      layout: this.layouts.forwardViewGroup1Layout,
      entries: [
        { binding: 0, resource: { buffer: scene.sceneUniformBuffer } },
        { binding: 1, resource: { buffer: scene.nodesBuffer } },
        { binding: 2, resource: { buffer: this.viewUniformBuffer, offset: 0, size: ViewUniformSchema.byteSize } },
        { binding: 3, resource: depthView },
      ],
    });
    cache.forwardViewGroup1Cache.set(gbuf, { depthView, bindGroup });
    return bindGroup;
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

    cache.sceneViewDrawGroup1 = device.createBindGroup({
      label: `${scene.name}_SceneViewDrawGroup1`,
      layout: this.layouts.sceneViewDrawGroup1Layout,
      entries: [
        { binding: 0, resource: { buffer: scene.sceneUniformBuffer } },
        { binding: 1, resource: { buffer: scene.nodesBuffer } },
        { binding: 2, resource: { buffer: scene.boneMatricesBuffer } },
        { binding: 3, resource: { buffer: this.viewUniformBuffer, offset: 0, size: ViewUniformSchema.byteSize } },
        { binding: 4, resource: { buffer: cache.visibleInstanceIdsBuffer } },
        { binding: 5, resource: { buffer: cache.drawOffsetBuffer, offset: 0, size: 16 } },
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

    cache.dirLightGroup1 = device.createBindGroup({
      label: `${scene.name}_SceneViewDirLightGroup1`,
      layout: this.dirLightGroup1Layout,
      entries: [
        { binding: 0, resource: { buffer: scene.sceneUniformBuffer } },
        { binding: 1, resource: { buffer: scene.nodesBuffer } },
        { binding: 2, resource: { buffer: this.viewUniformBuffer, offset: 0, size: ViewUniformSchema.byteSize } },
        { binding: 3, resource: { buffer: cache.dirLightBuffer } },
      ],
    });

    cache.pointLightGroup1 = device.createBindGroup({
      label: `${scene.name}_SceneViewPointLightGroup1`,
      layout: this.pointLightGroup1Layout,
      entries: [
        { binding: 0, resource: { buffer: scene.sceneUniformBuffer } },
        { binding: 1, resource: { buffer: scene.nodesBuffer } },
        { binding: 2, resource: { buffer: this.viewUniformBuffer, offset: 0, size: ViewUniformSchema.byteSize } },
        { binding: 3, resource: { buffer: cache.pointLightBuffer } },
      ],
    });

    cache.forwardViewGroup1Cache = new WeakMap();
    cache.lastSceneBindGroupVersion = scene.bindGroupVersion;
    cache.invalidateRenderBundles();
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
      const variant = this.surfacePipelines.resolveSurfaceVariant(mat, mesh);
      if (!this.surfacePipelines.pipelineCache.has(`${variant.variantKey}:gbuffer`) ||
          !this.surfacePipelines.pipelineCache.has(`${variant.variantKey}:shadow`)) {
        this.surfacePipelines.requestSurfacePipeline(variant);
      }
    }

    cache.sortedBuckets = [...buckets].sort((a, b) => {
      const va = mats[a.materialId] ? this.surfacePipelines.resolveSurfaceVariant(mats[a.materialId], meshes[a.meshId]).variantKey : '';
      const vb = mats[b.materialId] ? this.surfacePipelines.resolveSurfaceVariant(mats[b.materialId], meshes[b.meshId]).variantKey : '';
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

  _uploadShadowAndLights(scene, cache, cameras, shadowViewId, viewCount) {
    const { device } = this.gpu;

    for (let i = 0; i < cameras.length; i++) {
      const cam = cameras[i];
      this._writeViewUniform(
        i, cam.viewMat, cam.projMat, cam.viewProjMat, cam.invViewProjMat, cam.invProjMat,
        cam.eyePos, cam.near, cam.far, false
      );
    }

    const dirLight = scene.dirLight;
    const dir = dirLight.direction;
    const sc = cache.shadowCache;
    if (dir[0] !== sc.dirX || dir[1] !== sc.dirY || dir[2] !== sc.dirZ || dirLight.shadowExtent !== sc.shadowExtent) {
      const dLen = Math.hypot(dir[0], dir[1], dir[2]) || 1.0;
      const nx = dir[0] / dLen, ny = dir[1] / dLen, nz = dir[2] / dLen;
      const ext = dirLight.shadowExtent;

      sc.dirX = dir[0]; sc.dirY = dir[1]; sc.dirZ = dir[2]; sc.shadowExtent = ext;
      sc.nx = nx; sc.ny = ny; sc.nz = nz;
      sc.shadowEye[0] = -nx * 25; sc.shadowEye[1] = -ny * 25; sc.shadowEye[2] = -nz * 25;
      const shadowUp = Math.abs(ny) > 0.99 ? [0, 0, 1] : [0, 1, 0];
      Mat4.lookAt(sc.shadowView, sc.shadowEye, [0, 0, 0], shadowUp);
      Mat4.orthoReversedZ(sc.shadowProj, -ext, ext, -ext, ext, 1.0, 60.0);
      Mat4.multiply(sc.shadowVP, sc.shadowProj, sc.shadowView);
      Mat4.invert(sc.shadowInvVP, sc.shadowVP);
      Mat4.invert(sc.shadowInvP, sc.shadowProj);
    }

    this._writeViewUniform(
      shadowViewId, sc.shadowView, sc.shadowProj, sc.shadowVP, sc.shadowInvVP, sc.shadowInvP,
      sc.shadowEye, 1.0, 60.0, true
    );

    device.queue.writeBuffer(this.viewUniformBuffer, 0, this.viewUniformStaging, 0, viewCount * VIEW_UNIFORM_STRIDE);
    device.queue.writeBuffer(this.frustumsBuffer, 0, this.frustumsStaging.buffer, 0, viewCount * FrustumSchema.byteSize);

    const ld = cache.lastDirLight;
    if (
      sc.nx !== ld.nx || sc.ny !== ld.ny || sc.nz !== ld.nz || sc.shadowExtent !== ld.shadowExtent ||
      dirLight.color[0] !== ld.colorR || dirLight.color[1] !== ld.colorG || dirLight.color[2] !== ld.colorB ||
      dirLight.intensity !== ld.intensity || dirLight.shadowLayer !== ld.shadowLayer ||
      dirLight.shadowBias !== ld.shadowBias || dirLight.normalBias !== ld.normalBias
    ) {
      ld.nx = sc.nx; ld.ny = sc.ny; ld.nz = sc.nz; ld.shadowExtent = sc.shadowExtent;
      ld.colorR = dirLight.color[0]; ld.colorG = dirLight.color[1]; ld.colorB = dirLight.color[2];
      ld.intensity = dirLight.intensity; ld.shadowLayer = dirLight.shadowLayer;
      ld.shadowBias = dirLight.shadowBias; ld.normalBias = dirLight.normalBias;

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
          f32[b + fOff.color + 0] !== c0 || f32[b + fOff.color + 1] !== c1 || f32[b + fOff.color + 2] !== c2 ||
          f32[b + fOff.intensity] !== l.intensity ||
          f32[b + fOff.localOffset + 0] !== ox || f32[b + fOff.localOffset + 1] !== oy || f32[b + fOff.localOffset + 2] !== oz ||
          f32[b + fOff.radius] !== l.radius || u32[b + uOff.nodeId] !== l.nodeId || u32[b + uOff.flags] !== l.flags
        ) {
          f32[b + fOff.color + 0] = c0; f32[b + fOff.color + 1] = c1; f32[b + fOff.color + 2] = c2;
          f32[b + fOff.intensity] = l.intensity;
          f32[b + fOff.localOffset + 0] = ox; f32[b + fOff.localOffset + 1] = oy; f32[b + fOff.localOffset + 2] = oz;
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

    return ptCount;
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

    this.profileFrameId = frameId;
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
    this.resources.streaming?.update(scene,cameras[0]?.eyePos,scene.streamingFocusNodeId);
    this.profiler.beginFrame(this.profileFrameId, scene, cameras.length);
    const shadowViewId = cameras.length;
    const viewCount = cameras.length + 1;
    if (viewCount > MAX_VIEWS) {
      throw new Error(`[DeferredRenderer] Exceeded MAX_VIEWS=${MAX_VIEWS}`);
    }

    const cache = this._getSceneCache(scene);
    const bucketCount = scene.buckets.length;

    if (cache.lastSceneBindGroupVersion !== scene.bindGroupVersion) {
      this._rebuildSceneBindGroups(scene, cache);
    }

    scene.syncBakeResources?.(this);
    if (cache.lastBakeGroupVersion !== (scene.bakeGroupVersion ?? 0)) {
      cache.invalidateRenderBundles();
      cache.lastBakeGroupVersion = scene.bakeGroupVersion ?? 0;
    }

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

    const ptCount = this._uploadShadowAndLights(scene, cache, cameras, shadowViewId, viewCount);
    scene.terrain?.update(cameras[0]);

    const encoder = device.createCommandEncoder({ label: 'TieredDeferredFrameEncoder' });
    const track = !this._validatedFirstFrame
      ? (label, fn) => this.gpu.trackValidation(label, fn)
      : (_label, fn) => fn();

    track('SceneUpdate', () => {
      scene.encodeUpdate(encoder, this.engineGroup0, viewCount, deltaSec, this.profiler);
    });
    track('ParticleSimulate', () => {
      scene.particles?.encodeSimulate(encoder, this.engineGroup0, deltaSec, this.profiler);
    });

    encodeResetAndCullingPasses(this, encoder, scene, cache, viewCount, shadowViewId, track);
    const shadowEnabled = (scene.dirLight?.shadowLayer ?? 0) >= 0;
    if (shadowEnabled) {
      encodeShadowPass(this, encoder, scene, cache, shadowViewId, track);
    }

    const swapView = this.gpu.context.getCurrentTexture().createView();
    for (let camIdx = 0; camIdx < cameras.length; camIdx++) {
      const cam = cameras[camIdx];
      const gbuf = this._getCameraGBuffer(cam);
      const camDynOffset = camIdx * VIEW_UNIFORM_STRIDE;

      encodeGBufferPass(this, encoder, scene, cache, gbuf, camIdx, track);
      encodeLightingPass(this, encoder, scene, cache, gbuf, camIdx, camDynOffset, ptCount, track);
      encodeForwardTransparentPass(this, encoder, scene, cache, gbuf, cam, camIdx, camDynOffset, track);
      encodePostProcessPass(this, encoder, gbuf, cam, camIdx, swapView, track);
    }

    encodePipOverlayPass(this, encoder, options.pipTarget, swapView, track);

    this.profiler.resolve(encoder, cache.indirectArgsBuffer,
      scene.dispatchTable.totalActivePages ? bucketCount : 0, shadowEnabled);
    track('CommandEncoderFinish', () => {
      device.queue.submit([encoder.finish()]);
    });
    this.profiler.afterSubmit();
    this._validatedFirstFrame = true;
    this.resources.flushPendingDestroys();
    scene.particles?.swapBuffers();

    const dispatchTable = scene.dispatchTable;
    this.lastStats = {
      sceneName: scene.name,
      activeNodes: scene.allocator.activeNodeCount,
      activePages: dispatchTable.totalActivePages,
      maxDepth: dispatchTable.maxDepth,
      buckets: bucketCount,
      pointLights: ptCount,
      emitterCount: scene.particles ? scene.particles.emitters.length : 0,
      cameraCount: cameras.length,
    };
  }

  dispose() {
    this.profiler.dispose();
    this.terrainRenderer?.dispose();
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
