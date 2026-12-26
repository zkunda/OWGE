/**
 * TerrainRenderer：管理四叉树地形共享 Grid Mesh、GPU 剔除/GBuffer/Shadow 管线与 Pass 编码。
 *
 * 搭车策略（零额外 Pass 开销、零侵入 SceneNode / DrawBucket / SurfacePipelineCache）：
 * - 剔除：在现有 `ResetIndirectPass` 与 `MultiFrustumCullingPass` 结束前追加 1 次地形 dispatch
 * - 绘制：在现有 `ShadowPass` 与 `ThinGBufferPass` 的 `executeBundles` 之后追加 1 次 `drawIndexedIndirect`
 */

import { ViewUniformSchema } from '../rhi/StructSchema.js';
import {
  VIEW_UNIFORM_STRIDE,
  DRAW_OFFSET_STRIDE,
  MAX_VIEWS,
} from './SceneRenderCache.js';
import { TERRAIN_MAX_PATCHES } from '../scene/TerrainSystem.js';
import {
  buildResetTerrainIndirectWGSL,
  buildTerrainCullingWGSL,
} from '../shaders/compute/terrain_cull.wgsl.js';
import { buildTerrainSurfaceWGSL } from '../shaders/terrain/terrain_surface.wgsl.js';

export class TerrainRenderer {
  /**
   * @param {import('./DeferredRenderer.js').DeferredRenderer} renderer
   */
  constructor(renderer) {
    this.renderer = renderer;
    this.gpu = renderer.gpu;
    this.initialized = false;

    this.gridSegments = 32;
    this.gridVertexBuffer = null;
    this.gridIndexBuffer = null;
    this.gridIndexCount = 0;

    this.resetPipeline = null;
    this.cullPipeline = null;
    this.gbufferPipeline = null;
    this.shadowPipeline = null;

    this.cullGroup1Layout = null;
    this.viewGroup1Layout = null;
    this.dataGroup2Layout = null;
    this.linearSampler = null;

    /** @type {WeakMap<import('../scene/TerrainSystem.js').TerrainSystem, object>} */
    this._terrainStates = new WeakMap();
    this._resetParamsStaging = new Uint32Array(4);
    this._cullParamsStaging = new Uint32Array(4);
  }

  async init(gridSegments = 32) {
    const { device } = this.gpu;
    this.gridSegments = gridSegments;

    // 1. 共享规则 Grid Mesh (gridSegments x gridSegments 格，CCW 法线朝 +Y)
    const vertsPerSide = gridSegments + 1;
    const verts = new Float32Array(vertsPerSide * vertsPerSide * 2);
    let vi = 0;
    for (let z = 0; z < vertsPerSide; z++) {
      for (let x = 0; x < vertsPerSide; x++) {
        verts[vi++] = x;
        verts[vi++] = z;
      }
    }
    const indices = new Uint16Array(gridSegments * gridSegments * 6);
    let ii = 0;
    for (let z = 0; z < gridSegments; z++) {
      for (let x = 0; x < gridSegments; x++) {
        const i00 = z * vertsPerSide + x;
        const i10 = i00 + 1;
        const i01 = i00 + vertsPerSide;
        const i11 = i01 + 1;
        indices[ii++] = i00;
        indices[ii++] = i01;
        indices[ii++] = i10;
        indices[ii++] = i10;
        indices[ii++] = i01;
        indices[ii++] = i11;
      }
    }
    this.gridIndexCount = indices.length;

    this.gridVertexBuffer = device.createBuffer({
      label: 'TerrainSharedGrid_VB',
      size: verts.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(this.gridVertexBuffer, 0, verts);

    const alignedIdxBytes = (indices.byteLength + 3) & ~3;
    this.gridIndexBuffer = device.createBuffer({
      label: 'TerrainSharedGrid_IB',
      size: alignedIdxBytes,
      usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(this.gridIndexBuffer, 0, indices);

    this.linearSampler = this.renderer.resources.getSampler({
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
      magFilter: 'linear',
      minFilter: 'linear',
      mipmapFilter: 'nearest',
    });

    // 2. BindGroupLayouts
    this.cullGroup1Layout = device.createBindGroupLayout({
      label: 'TerrainCullGroup1Layout',
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      ],
    });

    this.viewGroup1Layout = device.createBindGroupLayout({
      label: 'TerrainViewGroup1Layout',
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        {
          binding: 1,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: ViewUniformSchema.byteSize },
        },
        { binding: 2, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
        {
          binding: 3,
          visibility: GPUShaderStage.VERTEX,
          buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 16 },
        },
      ],
    });

    this.dataGroup2Layout = device.createBindGroupLayout({
      label: 'TerrainDataGroup2Layout',
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: GPUShaderStage.VERTEX, texture: { sampleType: 'uint', viewDimension: '2d-array' } },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'uint', viewDimension: '2d-array' } },
        { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d-array' } },
        { binding: 6, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d-array' } },
        { binding: 7, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
      ],
    });

    // 3. 编译 Compute & Render Pipelines
    const [resetMod, cullMod, gbufMod, shadowMod] = await Promise.all([
      this.gpu.createShaderModule('TerrainResetIndirectCS', buildResetTerrainIndirectWGSL()),
      this.gpu.createShaderModule('TerrainCullingCS', buildTerrainCullingWGSL()),
      this.gpu.createShaderModule('TerrainGBufferVSFS', buildTerrainSurfaceWGSL('gbuffer')),
      this.gpu.createShaderModule('TerrainShadowVSFS', buildTerrainSurfaceWGSL('shadow')),
    ]);

    this.resetPipeline = this.gpu.trackValidation('Create_TerrainResetPipeline', () =>
      device.createComputePipeline({
        label: 'TerrainResetIndirectPipeline',
        layout: 'auto',
        compute: { module: resetMod, entryPoint: 'cs_reset_terrain_indirect' },
      })
    );

    this.cullPipeline = this.gpu.trackValidation('Create_TerrainCullPipeline', () =>
      device.createComputePipeline({
        label: 'TerrainMultiFrustumCullingPipeline',
        layout: device.createPipelineLayout({
          label: 'TerrainCullPipelineLayout',
          bindGroupLayouts: [
            this.renderer.layouts.engineGroupLayout,
            this.cullGroup1Layout,
          ],
        }),
        compute: { module: cullMod, entryPoint: 'cs_cull_terrain' },
      })
    );

    const surfacePipelineLayout = device.createPipelineLayout({
      label: 'TerrainSurfacePipelineLayout',
      bindGroupLayouts: [
        this.renderer.layouts.engineGroupLayout,
        this.viewGroup1Layout,
        this.dataGroup2Layout,
        this.renderer.layouts.sceneBakeGroup3Layout,
      ],
    });

    const vertexLayout = [{
      arrayStride: 8,
      attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }],
    }];

    this.gbufferPipeline = this.gpu.trackValidation('Create_TerrainGBufferPipeline', () =>
      device.createRenderPipeline({
        label: 'TerrainGBufferPipeline',
        layout: surfacePipelineLayout,
        vertex: { module: gbufMod, entryPoint: 'vs_terrain', buffers: vertexLayout },
        fragment: {
          module: gbufMod,
          entryPoint: 'fs_terrain_gbuffer',
          targets: [
            { format: 'rgba8unorm-srgb' },
            { format: 'rg16float' },
            { format: 'rgba8unorm' },
            { format: 'rgba16float' },
          ],
        },
        primitive: { topology: 'triangle-list', cullMode: 'back' },
        depthStencil: {
          format: 'depth32float',
          depthWriteEnabled: true,
          depthCompare: 'greater',
        },
      })
    );

    this.shadowPipeline = this.gpu.trackValidation('Create_TerrainShadowPipeline', () =>
      device.createRenderPipeline({
        label: 'TerrainShadowPipeline',
        layout: surfacePipelineLayout,
        vertex: { module: shadowMod, entryPoint: 'vs_terrain', buffers: vertexLayout },
        fragment: { module: shadowMod, entryPoint: 'fs_terrain_shadow', targets: [] },
        primitive: { topology: 'triangle-list', cullMode: 'back' },
        depthStencil: {
          format: 'depth32float',
          depthWriteEnabled: true,
          depthCompare: 'greater',
        },
      })
    );

    this.initialized = true;
  }

  _getTerrainState(scene, terrain) {
    let st = this._terrainStates.get(terrain);
    if (st && st.scene === scene && st.version === terrain.version) {
      return st;
    }

    const { device } = this.gpu;
    if (st) {
      st.resetParamsBuffer?.destroy();
      st.cullParamsBuffer?.destroy();
      st.indirectArgsBuffer?.destroy();
      st.visibleIdsBuffer?.destroy();
      st.drawOffsetBuffer?.destroy();
    }

    const resetParamsBuffer = device.createBuffer({
      label: `Terrain_${terrain.meta.name}_ResetParams`,
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const cullParamsBuffer = device.createBuffer({
      label: `Terrain_${terrain.meta.name}_CullParams`,
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const indirectArgsBuffer = device.createBuffer({
      label: `Terrain_${terrain.meta.name}_IndirectArgs`,
      size: MAX_VIEWS * 20,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_DST,
    });
    // 预填充每个视角的 indexCount / firstIndex / baseVertex / firstInstance
    const initArgs = new Uint32Array(MAX_VIEWS * 5);
    for (let v = 0; v < MAX_VIEWS; v++) {
      initArgs[v * 5 + 0] = this.gridIndexCount;
      initArgs[v * 5 + 1] = 0;
      initArgs[v * 5 + 2] = 0;
      initArgs[v * 5 + 3] = 0;
      initArgs[v * 5 + 4] = 0;
    }
    device.queue.writeBuffer(indirectArgsBuffer, 0, initArgs);

    const visibleIdsBuffer = device.createBuffer({
      label: `Terrain_${terrain.meta.name}_VisibleIds`,
      size: MAX_VIEWS * TERRAIN_MAX_PATCHES * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });

    const drawOffsetBuffer = device.createBuffer({
      label: `Terrain_${terrain.meta.name}_DrawOffsets`,
      size: MAX_VIEWS * DRAW_OFFSET_STRIDE,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const offsetData = new Uint32Array((MAX_VIEWS * DRAW_OFFSET_STRIDE) >>> 2);
    const strideU32 = DRAW_OFFSET_STRIDE >>> 2;
    for (let v = 0; v < MAX_VIEWS; v++) {
      offsetData[v * strideU32] = v * TERRAIN_MAX_PATCHES;
    }
    device.queue.writeBuffer(drawOffsetBuffer, 0, offsetData);

    const resetBindGroup = device.createBindGroup({
      label: `Terrain_${terrain.meta.name}_ResetBG`,
      layout: this.resetPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: resetParamsBuffer } },
        { binding: 1, resource: { buffer: indirectArgsBuffer } },
      ],
    });

    const cullGroup1 = device.createBindGroup({
      label: `Terrain_${terrain.meta.name}_CullGroup1`,
      layout: this.cullGroup1Layout,
      entries: [
        { binding: 0, resource: { buffer: scene.sceneUniformBuffer } },
        { binding: 1, resource: { buffer: cullParamsBuffer } },
        { binding: 2, resource: { buffer: this.renderer.frustumsBuffer } },
        { binding: 3, resource: { buffer: terrain.patchesBuffer } },
        { binding: 4, resource: { buffer: indirectArgsBuffer } },
        { binding: 5, resource: { buffer: visibleIdsBuffer } },
      ],
    });

    const viewGroup1 = device.createBindGroup({
      label: `Terrain_${terrain.meta.name}_ViewGroup1`,
      layout: this.viewGroup1Layout,
      entries: [
        { binding: 0, resource: { buffer: scene.sceneUniformBuffer } },
        { binding: 1, resource: { buffer: this.renderer.viewUniformBuffer, offset: 0, size: ViewUniformSchema.byteSize } },
        { binding: 2, resource: { buffer: visibleIdsBuffer } },
        { binding: 3, resource: { buffer: drawOffsetBuffer, offset: 0, size: 16 } },
      ],
    });

    const dataGroup2 = device.createBindGroup({
      label: `Terrain_${terrain.meta.name}_DataGroup2`,
      layout: this.dataGroup2Layout,
      entries: [
        { binding: 0, resource: { buffer: terrain.paramsBuffer } },
        { binding: 1, resource: { buffer: terrain.patchesBuffer } },
        { binding: 2, resource: { buffer: terrain.materialsBuffer } },
        { binding: 3, resource: terrain.heightPool.view },
        { binding: 4, resource: terrain.materialPool.view },
        { binding: 5, resource: terrain.aoPool.view },
        { binding: 6, resource: terrain.giPool.view },
        { binding: 7, resource: this.linearSampler },
      ],
    });

    st = {
      scene,
      version: terrain.version,
      resetParamsBuffer,
      cullParamsBuffer,
      indirectArgsBuffer,
      visibleIdsBuffer,
      drawOffsetBuffer,
      resetBindGroup,
      cullGroup1,
      viewGroup1,
      dataGroup2,
      lastViewCount: -1,
      lastPatchCount: -1,
      lastShadowMask: -1,
    };
    this._terrainStates.set(terrain, st);
    return st;
  }

  /**
   * 搭车 `ResetIndirectPass`：清零地形多视角 instanceCount
   */
  encodeReset(resetPass, scene, viewCount) {
    const terrain = scene.terrain;
    if (!this.initialized || !terrain?.ready || terrain.activePatchCount === 0) return;

    const st = this._getTerrainState(scene, terrain);
    if (st.lastViewCount !== viewCount) {
      st.lastViewCount = viewCount;
      this._resetParamsStaging[0] = viewCount;
      this.gpu.device.queue.writeBuffer(st.resetParamsBuffer, 0, this._resetParamsStaging);
    }
    resetPass.setPipeline(this.resetPipeline);
    resetPass.setBindGroup(0, st.resetBindGroup);
    resetPass.dispatchWorkgroups(Math.ceil(viewCount / 64));
  }

  /**
   * 搭车 `MultiFrustumCullingPass`：执行 1 次地形多视锥精确 AABB 剔除 dispatch
   */
  encodeCull(cullPass, scene, viewCount, shadowViewMask) {
    const terrain = scene.terrain;
    if (!this.initialized || !terrain?.ready || terrain.activePatchCount === 0) return;

    const st = this._getTerrainState(scene, terrain);
    const patchCount = terrain.activePatchCount;
    if (
      st.lastPatchCount !== patchCount ||
      st.lastShadowMask !== shadowViewMask ||
      st.lastViewCount !== viewCount
    ) {
      st.lastPatchCount = patchCount;
      st.lastShadowMask = shadowViewMask;
      st.lastViewCount = viewCount;
      this._cullParamsStaging[0] = patchCount;
      this._cullParamsStaging[1] = viewCount;
      this._cullParamsStaging[2] = shadowViewMask;
      this._cullParamsStaging[3] = TERRAIN_MAX_PATCHES;
      this.gpu.device.queue.writeBuffer(st.cullParamsBuffer, 0, this._cullParamsStaging);
    }

    cullPass.setPipeline(this.cullPipeline);
    cullPass.setBindGroup(0, this.renderer.engineGroup0);
    cullPass.setBindGroup(1, st.cullGroup1);
    cullPass.dispatchWorkgroups(Math.ceil(patchCount / 64));
  }

  /**
   * 搭车 `ShadowPass` / `ThinGBufferPass`：1 次 drawIndexedIndirect 绘制全部可见地形块
   */
  encodeDraw(renderPass, scene, viewId, passMode) {
    const terrain = scene.terrain;
    if (!this.initialized || !terrain?.ready || terrain.activePatchCount === 0) return;
    if (passMode === 'shadow' && !terrain.castShadow) return;

    const st = this._getTerrainState(scene, terrain);
    const pipeline = passMode === 'shadow' ? this.shadowPipeline : this.gbufferPipeline;
    const bakeGroup3 = scene.getBakeGroup3
      ? scene.getBakeGroup3(0, this.renderer)
      : this.renderer.defaultBakeGroup3;

    renderPass.setPipeline(pipeline);
    renderPass.setBindGroup(0, this.renderer.engineGroup0);
    renderPass.setBindGroup(1, st.viewGroup1, [
      viewId * VIEW_UNIFORM_STRIDE,
      viewId * DRAW_OFFSET_STRIDE,
    ]);
    renderPass.setBindGroup(2, st.dataGroup2);
    renderPass.setBindGroup(3, bakeGroup3);
    renderPass.setVertexBuffer(0, this.gridVertexBuffer);
    renderPass.setIndexBuffer(this.gridIndexBuffer, 'uint16');
    renderPass.drawIndexedIndirect(st.indirectArgsBuffer, viewId * 20);
  }

  dispose() {
    this.gridVertexBuffer?.destroy();
    this.gridIndexBuffer?.destroy();
    this.initialized = false;
  }
}
