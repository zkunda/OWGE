/**
 * SurfacePipelineCache：管理材质/网格变体解析、表面 RenderPipeline 异步编译缓存，
 * 以及 DrawBucket 间接绘制与 Safari 兼容的 GPURenderBundle 预录制。
 */

import { ShaderAssembler } from './ShaderAssembler.js';
import { VIEW_UNIFORM_STRIDE, DRAW_OFFSET_STRIDE } from './SceneRenderCache.js';

export class SurfacePipelineCache {
  /**
   * @param {import('./DeferredRenderer.js').DeferredRenderer} renderer
   */
  constructor(renderer) {
    this.renderer = renderer;
    this.pipelineCache = new Map();
    this._pendingPipelines = new Map();
    this.pipelineVersion = 0;
  }

  resolveSurfaceVariant(mat, mesh = null) {
    const effect = mat.effect;
    const rs = mat.renderState;
    const alphaMode = rs?.alphaMode ?? (effect.alphaMask ? 'mask' : 'opaque');
    const doubleSided = Boolean(rs?.doubleSided ?? effect.doubleSided ?? false);
    const skinned = Boolean((mesh && mesh.isSkinned) || effect.skinned);
    const hasExtAttrs = Boolean((mesh && mesh.hasExtAttrs) || effect.hasExtAttrs);
    const variantKey = `${effect.id}|${alphaMode}|${doubleSided ? 'ds' : 'ccw'}|${skinned ? 'skin' : 'static'}|${hasExtAttrs ? 'ext' : 'base'}`;
    return {
      ...effect,
      id: effect.id,
      alphaMode,
      alphaMask: alphaMode === 'mask',
      doubleSided,
      skinned,
      hasExtAttrs,
      variantKey,
    };
  }

  async getOrCreateSurfacePipeline(effect, passMode) {
    const renderer = this.renderer;
    const baseKey = effect.variantKey || effect.id;
    const key = `${baseKey}:${passMode}`;
    if (this.pipelineCache.has(key)) {
      return this.pipelineCache.get(key);
    }

    const { device } = renderer.gpu;
    const assembled = ShaderAssembler.buildSurfaceShader(
      effect,
      passMode,
      renderer.gpu.supportsIndirectFirstInstance
    );
    const module = await renderer.gpu.createShaderModule(key, assembled.code, assembled.sections);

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
    if (effect.hasExtAttrs && (passMode === 'gbuffer' || effect.alphaMask)) {
      vertexBuffers.push({
        arrayStride: 24,
        attributes: [
          { shaderLocation: 6, offset: 0, format: 'float32x2' },
          { shaderLocation: 7, offset: 8, format: 'float32x2' },
          { shaderLocation: 8, offset: 16, format: 'unorm8x4' },
          { shaderLocation: 9, offset: 20, format: 'unorm8x4' },
        ],
      });
    }

    const cullMode = effect.doubleSided ? 'none' : 'back';
    let pipeline;

    if (passMode === 'gbuffer') {
      pipeline = renderer.gpu.trackValidation(`Create_GBuffer_${baseKey}`, () =>
        device.createRenderPipeline({
          label: `GBuffer_${baseKey}`,
          layout: renderer.geometryPipelineLayout,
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
      pipeline = renderer.gpu.trackValidation(`Create_Shadow_${baseKey}`, () =>
        device.createRenderPipeline({
          label: `Shadow_${baseKey}`,
          layout: renderer.geometryPipelineLayout,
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
    for (const mat of this.renderer.resources.materials) {
      if (!mat) continue;
      const variant = this.resolveSurfaceVariant(mat);
      await this.getOrCreateSurfacePipeline(variant, 'gbuffer');
      await this.getOrCreateSurfacePipeline(variant, 'shadow');
    }
  }

  async warmUpScene(scene) {
    if (!scene) return;
    const { materials, meshes } = this.renderer.resources;
    for (const b of scene.buckets) {
      if (!b || b.refCount === 0) continue;
      const mat = materials[b.materialId];
      const mesh = meshes[b.meshId];
      if (!mat || !mesh) continue;
      const variant = this.resolveSurfaceVariant(mat, mesh);
      await this.getOrCreateSurfacePipeline(variant, 'gbuffer');
      await this.getOrCreateSurfacePipeline(variant, 'shadow');
    }
  }

  requestSurfacePipeline(variant) {
    const baseKey = variant?.variantKey || variant?.id;
    if (!variant || this._pendingPipelines.has(baseKey)) return;
    const promise = (async () => {
      try {
        await this.getOrCreateSurfacePipeline(variant, 'gbuffer');
        await this.getOrCreateSurfacePipeline(variant, 'shadow');
      } catch (err) {
        console.error(`[DeferredRenderer] Failed to compile surface pipeline "${baseKey}":`, err);
      } finally {
        this._pendingPipelines.delete(baseKey);
      }
    })();
    this._pendingPipelines.set(baseKey, promise);
  }

  getOrCreateRenderBundle(scene, cache, viewId, passMode) {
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

    const { device } = this.renderer.gpu;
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

    const drawCount = this.recordBucketDraws(scene, cache, bundleEncoder, viewId, passMode, true);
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
   * 录制所有 DrawBucket 的间接绘制指令（含 Safari GPURenderBundle 全状态重绑兼容路径）。
   */
  recordBucketDraws(scene, cache, passEncoder, viewId, passMode, isBundle = false) {
    const renderer = this.renderer;
    const sorted = cache.sortedBuckets;
    const bucketCount = scene.buckets.length;
    if (bucketCount === 0 || sorted.length === 0) return 0;

    const viewDynOffset = viewId * VIEW_UNIFORM_STRIDE;
    const supportsFirstInst = renderer.gpu.supportsIndirectFirstInstance;

    let lastPipeline = null;
    let lastMaterialId = -1;
    let lastBakeTileId = -1;
    let lastMeshId = -1;
    let drawCount = 0;

    for (const b of sorted) {
      if (b.refCount === 0) continue;
      const mat = renderer.resources.materials[b.materialId];
      const mesh = renderer.resources.meshes[b.meshId];
      if (!mat || !mesh) continue;
      const variant = this.resolveSurfaceVariant(mat, mesh);
      const pipeline = this.pipelineCache.get(`${variant.variantKey}:${passMode}`);
      if (!pipeline) {
        this.requestSurfacePipeline(variant);
        continue;
      }
      if (variant.skinned && !mesh.skinVertexBuffer) {
        continue;
      }
      const needsExt = variant.hasExtAttrs && (passMode === 'gbuffer' || variant.alphaMask);
      if (needsExt && !mesh.extVertexBuffer) {
        continue;
      }

      if (isBundle || pipeline !== lastPipeline) {
        passEncoder.setPipeline(pipeline);
        lastPipeline = pipeline;
      }

      const argIdx = viewId * bucketCount + b.bucketId;
      if (isBundle || drawCount === 0) {
        passEncoder.setBindGroup(0, renderer.engineGroup0);
        if (supportsFirstInst) {
          passEncoder.setBindGroup(1, cache.sceneViewDrawGroup1, [viewDynOffset, 0]);
        }
      }

      if (!supportsFirstInst) {
        passEncoder.setBindGroup(1, cache.sceneViewDrawGroup1, [viewDynOffset, argIdx * DRAW_OFFSET_STRIDE]);
      }

      if (isBundle || b.materialId !== lastMaterialId) {
        passEncoder.setBindGroup(2, mat.bindGroup);
        lastMaterialId = b.materialId;
      }

      const bakeTileId = b.bakeTileId ?? 0;
      if (isBundle || bakeTileId !== lastBakeTileId) {
        const bakeGroup3 = scene.getBakeGroup3
          ? scene.getBakeGroup3(bakeTileId, renderer)
          : renderer.defaultBakeGroup3;
        passEncoder.setBindGroup(3, bakeGroup3);
        lastBakeTileId = bakeTileId;
      }

      const meshBindKey = `${b.meshId}:${variant.skinned ? 1 : 0}:${needsExt ? 1 : 0}`;
      if (isBundle || meshBindKey !== lastMeshId) {
        let vbSlot = 0;
        passEncoder.setVertexBuffer(vbSlot++, mesh.vertexBuffer);
        if (variant.skinned) {
          passEncoder.setVertexBuffer(vbSlot++, mesh.skinVertexBuffer);
        }
        if (needsExt) {
          passEncoder.setVertexBuffer(vbSlot++, mesh.extVertexBuffer);
        }
        passEncoder.setIndexBuffer(mesh.indexBuffer, mesh.indexFormat);
        lastMeshId = meshBindKey;
      }

      passEncoder.drawIndexedIndirect(cache.indirectArgsBuffer, argIdx * 20);
      drawCount++;
    }

    return drawCount;
  }
}
