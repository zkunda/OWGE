/**
 * SharedLayouts：按 3+1 层频率集中定义并缓存跨模块共享的 GPUBindGroupLayout：
 * - @group(0): Engine Tier         (uEngine)
 * - @group(1): Scene + View Tier   (uScene + nodes[] + [boneMatrices/uView/visibleInstanceIds/depthTex...])
 * - @group(2): Material / Target   (uMaterial + 6 textures + sampler / GBuffer / Emitter / Lines3D)
 * - @group(3): 预留槽位            (供未来 IBL 环境贴图 / SSAO / 全局特效资源绑定)
 */

import { ViewUniformSchema } from './StructSchema.js';

/** @type {WeakMap<import('./GPUContext.js').GPUContext, object>} */
const layoutCache = new WeakMap();

export function getSharedLayouts(gpu) {
  let cached = layoutCache.get(gpu);
  if (cached) return cached;

  const { device } = gpu;
  const ALL_STAGES = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT | GPUShaderStage.COMPUTE;

  // @group(0)：全引擎全局 Uniform
  const engineGroupLayout = device.createBindGroupLayout({
    label: 'Tier0_EngineGroupLayout',
    entries: [
      { binding: 0, visibility: ALL_STAGES, buffer: { type: 'uniform' } },
    ],
  });

  // @group(1) Compute 读写版：供 Scene TransformUpdate Compute Pass 写入 nodes[]
  const sceneComputeGroup1Layout = device.createBindGroupLayout({
    label: 'Tier1_SceneComputeGroupLayout',
    entries: [
      { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
    ],
  });

  // @group(1) Compute 只读版：供 Culling / ParticleSimulate 等 Compute Pass 共享
  // 注意：@binding(2) boneMatrices 仅开放 VERTEX 阶段可见性，避免挤占 MultiFrustumCullingPipeline COMPUTE 阶段已用满的 8 个 Storage Buffer 配额
  const sceneReadGroup1Layout = device.createBindGroupLayout({
    label: 'Tier1_SceneReadGroupLayout',
    entries: [
      { binding: 0, visibility: ALL_STAGES, buffer: { type: 'uniform' } },
      { binding: 1, visibility: ALL_STAGES, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
    ],
  });

  // @group(1) 几何/阴影阶段合并版：Scene(0..2) + ViewDraw(3..5)，腾出 @group(3)
  const sceneViewDrawGroup1Layout = device.createBindGroupLayout({
    label: 'Tier1_SceneViewDrawGroupLayout',
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      {
        binding: 3,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: ViewUniformSchema.byteSize },
      },
      { binding: 4, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      {
        binding: 5,
        visibility: GPUShaderStage.VERTEX,
        buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 16 },
      },
    ],
  });

  // @group(1) Forward Transparent 阶段合并版：Scene(0..1) + View(2) + Depth(3)，供 Particle 渲染与 Lines3D 共享，腾出 @group(3)
  const forwardViewGroup1Layout = device.createBindGroupLayout({
    label: 'Tier1_ForwardViewGroupLayout',
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
      {
        binding: 2,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: ViewUniformSchema.byteSize },
      },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
    ],
  });

  // @group(2) 材质参数与贴图槽位（原 @group(3) 前移，空出 @group(3) 供 IBL/SSAO 等扩展使用）
  const materialGroup2Layout = device.createBindGroupLayout({
    label: 'Tier2_MaterialGroupLayout',
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 6, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 7, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
    ],
  });

  cached = {
    engineGroupLayout,
    sceneComputeGroup1Layout,
    sceneReadGroup1Layout,
    sceneViewDrawGroup1Layout,
    forwardViewGroup1Layout,
    materialGroup2Layout,
    // 兼容旧名称别名
    materialGroup3Layout: materialGroup2Layout,
  };
  layoutCache.set(gpu, cached);
  return cached;
}
