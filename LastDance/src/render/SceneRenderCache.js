/**
 * SceneRenderCache：管理单个 Scene 在 DeferredRenderer 中的专属 GPU 缓存、
 * 间接绘制参数缓冲、灯光/视锥脏检查快照及预录制 GPURenderBundle。
 */

import { DirectionalLightSchema, PointLightSchema } from '../rhi/StructSchema.js';
import { Mat4 } from '../math/Math.js';

export const VIEW_UNIFORM_STRIDE = 512; // >= ViewUniformSchema.byteSize (352) 且 256 对齐
export const DRAW_OFFSET_STRIDE = 256;
export const MAX_VIEWS = 8;

export class SceneRenderCache {
  /**
   * @param {GPUDevice} device
   * @param {import('../scene/Scene.js').Scene} scene
   */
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

    this.sceneViewDrawGroup1 = null;
    this.resetBindGroup = null;
    this.cullingGroup2 = null;
    this.dirLightGroup1 = null;
    this.pointLightGroup1 = null;
    /** @type {WeakMap<import('./GBuffer.js').GBuffer, { depthView: GPUTextureView, bindGroup: GPUBindGroup }>} */
    this.forwardViewGroup1Cache = new WeakMap();
    this.lastSceneBindGroupVersion = -1;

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
    this.lastBakeGroupVersion = -1;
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
