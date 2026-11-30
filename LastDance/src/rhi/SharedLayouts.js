/**
 * SharedLayouts：按 4 层频率集中定义并缓存跨模块共享的 GPUBindGroupLayout：
 * - @group(0): Engine Tier (uEngine)
 * - @group(1): Scene Tier  (uScene + nodes[])
 * - @group(3): Material Tier (uMaterial + 6 textures + sampler)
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

  // @group(1) 读写版：供 Scene TransformUpdate Compute Pass 写入 nodes[]
  const sceneComputeGroup1Layout = device.createBindGroupLayout({
    label: 'Tier1_SceneComputeGroupLayout',
    entries: [
      { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
    ],
  });

  // @group(1) 只读版：供 Culling / Geometry / Shadow / Lighting / Particle 跨管线共享
  // 注意：@binding(2) boneMatrices 仅开放 VERTEX 阶段可见性，避免挤占 MultiFrustumCullingPipeline COMPUTE 阶段已用满的 8 个 Storage Buffer 配额
  const sceneReadGroup1Layout = device.createBindGroupLayout({
    label: 'Tier1_SceneReadGroupLayout',
    entries: [
      { binding: 0, visibility: ALL_STAGES, buffer: { type: 'uniform' } },
      { binding: 1, visibility: ALL_STAGES, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
    ],
  });

  // @group(2) 几何阶段视图与实例寻址
  const viewDrawGroup2Layout = device.createBindGroupLayout({
    label: 'Tier2_ViewDrawGroupLayout',
    entries: [
      {
        binding: 0,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: ViewUniformSchema.byteSize },
      },
      { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      {
        binding: 2,
        visibility: GPUShaderStage.VERTEX,
        buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 16 },
      },
    ],
  });

  // @group(3) 材质参数与贴图槽位
  const materialGroup3Layout = device.createBindGroupLayout({
    label: 'Tier3_MaterialGroupLayout',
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

  // @group(2) Particle 渲染阶段相机与深度绑定（供 Soft Particles 与 Billboard 使用）
  const particleRenderViewGroup2Layout = device.createBindGroupLayout({
    label: 'Tier2_ParticleRenderViewGroupLayout',
    entries: [
      {
        binding: 0,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: ViewUniformSchema.byteSize },
      },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
    ],
  });

  cached = {
    engineGroupLayout,
    sceneComputeGroup1Layout,
    sceneReadGroup1Layout,
    viewDrawGroup2Layout,
    materialGroup3Layout,
    particleRenderViewGroup2Layout,
  };
  layoutCache.set(gpu, cached);
  return cached;
}
