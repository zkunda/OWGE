/**
 * MaterialStore：管理材质 UBO 创建与更新、Shader Hook 加载校验、
 * `*.material.json` 异步加载（占位纹理立即可用 + 异步热替换）与材质 BindGroup 重建。
 */

import { MaterialDataSchema } from '../rhi/StructSchema.js';
import { normalizeLogicalPath } from './VirtualFileSystem.js';
import { ShaderAssembler } from '../render/ShaderAssembler.js';

export const DEFAULT_PBR_SHADER_PATH = '/engine/shaders/pbr.wgsl';

export const BUILTIN_PBR_WGSL = /* wgsl */ `
fn user_vertex(in : VertexInput, node : SceneNode, instanceIdx : u32) -> VertexSurface {
    return default_vertex(in);
}

fn user_fragment(in : VertexOut, mat : MaterialData) -> SurfaceOutput {
    return default_fragment(in, mat);
}
`;

export const TEXTURE_SLOT_DEFAULT_COLORSPACE = Object.freeze({
  albedo: 'srgb',
  normal: 'linear',
  mr: 'linear',
  emissive: 'srgb',
  custom0: 'linear',
  custom1: 'linear',
  custom2: 'linear',
  custom3: 'linear',
});

export const MATERIAL_TEXTURE_SLOTS = Object.freeze(Object.keys(TEXTURE_SLOT_DEFAULT_COLORSPACE));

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

export class MaterialStore {
  /**
   * @param {import('./ResourceManager.js').ResourceManager} rm
   */
  constructor(rm) {
    this.rm = rm;
  }

  _retainTextureSlot(texInput) {
    if (texInput && typeof texInput === 'object' && 'textureId' in texInput) {
      this.rm.acquireTexture(texInput);
      return texInput;
    }
    return texInput || null;
  }

  _releaseTextureSlot(texSlot) {
    if (texSlot && typeof texSlot === 'object' && 'textureId' in texSlot) {
      this.rm.releaseTexture(texSlot);
    }
  }

  _extractTextureView(texSlot, fallbackView) {
    if (!texSlot) return fallbackView;
    if (typeof texSlot === 'object' && 'view' in texSlot) {
      if (texSlot.isArray && texSlot.texture) {
        if (!texSlot.view2d) {
          texSlot.view2d = texSlot.texture.createView({
            dimension: '2d',
            baseArrayLayer: 0,
            arrayLayerCount: 1,
          });
        }
        return texSlot.view2d;
      }
      return texSlot.view ?? fallbackView;
    }
    return texSlot;
  }

  rebuildMaterialBindGroup(mat) {
    const rm = this.rm;
    const d = rm.defaultTextures;
    const t = mat.textures;
    const streams = new Set(Object.values(t).map(tex => tex?.stream).filter(Boolean));
    for (const s of mat.streams ?? []) if (!streams.has(s)) s.users.delete(mat);
    for (const s of streams) s.users.add(mat);
    mat.streams = streams;
    mat.bindGroup = rm.gpu.device.createBindGroup({
      label: `${mat.label}_BindGroup`,
      layout: rm.materialBindGroupLayout,
      entries: [
        { binding: 0, resource: { buffer: mat.uniformBuffer } },
        { binding: 1, resource: this._extractTextureView(t.albedo, d.white.view) },
        { binding: 2, resource: this._extractTextureView(t.normal, d.flatNormal.view) },
        { binding: 3, resource: this._extractTextureView(t.mr, d.mrDefault.view) },
        { binding: 4, resource: this._extractTextureView(t.emissive, d.linearWhite.view) },
        { binding: 5, resource: this._extractTextureView(t.custom0, d.black.view) },
        { binding: 6, resource: this._extractTextureView(t.custom1, d.black.view) },
        { binding: 7, resource: mat.sampler },
        { binding: 8, resource: this._extractTextureView(t.custom2, d.black.view) },
        { binding: 9, resource: this._extractTextureView(t.custom3, d.black.view) },
      ],
    });
  }

  /**
   * @param {Record<string, any>} [options]
   */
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
    const rm = this.rm;
    if (key) {
      const existing = rm._materialCache.get(key);
      if (existing && !existing.disposed) {
        return existing;
      }
    }

    const { device } = rm.gpu;
    const materialId = rm._freeMaterialIds.length > 0 ? rm._freeMaterialIds.pop() : rm.materials.length;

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

    const resolvedSampler = sampler || (samplerOptions ? rm.getSampler(samplerOptions) : rm.defaultSampler);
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
        custom2: this._retainTextureSlot(textures.custom2),
        custom3: this._retainTextureSlot(textures.custom3),
      },
      sampler: resolvedSampler,
      bindGroup: null,
      dirty: false,
      dirtyVersion: 0,
      persistent,
      refCount: 0,
      disposed: false,
    };

    this.writeMaterialUniform(mat);
    this.rebuildMaterialBindGroup(mat);

    rm.materials[materialId] = mat;
    if (key) {
      rm._materialCache.set(key, mat);
    }
    return mat;
  }

  async loadShader(logicalPath) {
    const rm = this.rm;
    const normPath = normalizeLogicalPath(logicalPath);
    const cached = rm._shaderCache.get(normPath);
    if (cached) {
      return cached;
    }
    const pending = rm._pendingShaderLoads.get(normPath);
    if (pending) {
      return pending;
    }

    const promise = (async () => {
      const code = await rm.vfs.readText(normPath);
      if (code.trim()) {
        ShaderAssembler.validateHookCode(normPath, code);
      }
      const shaderObj = {
        id: normPath,
        path: normPath,
        code,
      };
      rm._shaderCache.set(normPath, shaderObj);
      return shaderObj;
    })();

    rm._pendingShaderLoads.set(normPath, promise);
    try {
      return await promise;
    } finally {
      rm._pendingShaderLoads.delete(normPath);
    }
  }

  async loadMaterial(logicalPath, { persistent = false, awaitTextures = true } = {}) {
    const rm = this.rm;
    const normPath = normalizeLogicalPath(logicalPath);
    const cached = rm._materialCache.get(normPath);
    if (cached && !cached.disposed) {
      return cached;
    }
    const pending = rm._pendingMaterialLoads.get(normPath);
    if (pending) {
      return pending;
    }

    const promise = (async () => {
      const json = await rm.vfs.readJSON(normPath);
      if (json.version !== undefined && json.version !== 1) {
        throw new Error(`[ResourceManager] Unsupported material version ${json.version} in ${normPath}`);
      }

      const shaderPath = json.shader || DEFAULT_PBR_SHADER_PATH;
      const shader = await this.loadShader(shaderPath);

      const p = json.params || {};
      const rs = json.renderState || {};
      const defaultName = normPath.slice(normPath.lastIndexOf('/') + 1).replace(/\.material\.json$/i, '');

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
      const deferred = {};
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

        if (!awaitTextures) {
          const stream = rm._textureStore.streamingEntry(normalizeLogicalPath(texPath),persistent);
          if (stream) {
            deferred[slot] = stream;
            continue;
          }
        }
        loadTasks.push(
          rm.loadTexture(texPath, { colorSpace, mipmapped, persistent }).then((tex) => [slot, tex])
        );
      }

      if (Object.keys(deferred).length) this.setMaterialTextures(mat.materialId,deferred);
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
        } else {
          applyTextures.catch(err => console.warn('[Material] texture unavailable',normPath,err));
        }
      } else {
        mat.texturesReadyPromise = Promise.resolve();
      }

      if (Object.keys(deferred).length) {
        const immediate = mat.texturesReadyPromise;
        let ready;
        Object.defineProperty(mat,'texturesReadyPromise',{
          configurable:true, enumerable:false,
          get:()=> ready ??= Promise.all([immediate,...Object.values(deferred).map(tex=>rm.streaming.base(tex))]).then(()=>{})
        });
      }
      return mat;
    })();

    rm._pendingMaterialLoads.set(normPath, promise);
    try {
      return await promise;
    } finally {
      rm._pendingMaterialLoads.delete(normPath);
    }
  }

  retainMaterial(matOrId) {
    const mat = typeof matOrId === 'number' ? this.rm.materials[matOrId] : matOrId;
    if (mat && !mat.disposed) mat.refCount++;
    return mat;
  }

  releaseMaterial(matOrId, force = false) {
    const rm = this.rm;
    const mat = typeof matOrId === 'number' ? rm.materials[matOrId] : matOrId;
    if (!mat || mat.disposed) return;
    mat.refCount = Math.max(0, mat.refCount - 1);
    if (force || (!mat.persistent && mat.refCount === 0)) {
      mat.disposed = true;
      for (const s of mat.streams ?? []) s.users.delete(mat);
      if (mat.key && rm._materialCache.get(mat.key) === mat) {
        rm._materialCache.delete(mat.key);
      }
      for (const slot of Object.keys(mat.textures)) {
        this._releaseTextureSlot(mat.textures[slot]);
        mat.textures[slot] = null;
      }
      rm.materials[mat.materialId] = null;
      rm._freeMaterialIds.push(mat.materialId);
      if (mat.uniformBuffer) {
        rm._pendingDestroyResources.push(mat.uniformBuffer);
      }
    }
  }

  markMaterialDirty(mat) {
    this.rm.materialDirtyVersion++;
    mat.dirty = true;
    mat.dirtyVersion = this.rm.materialDirtyVersion;
  }

  setMaterialTextures(materialId, texturePatch = {}, sampler = null) {
    const mat = this.rm.materials[materialId];
    if (!mat || mat.disposed) return;

    let changed = false;
    for (const slot of MATERIAL_TEXTURE_SLOTS) {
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
      this.rebuildMaterialBindGroup(mat);
      this.markMaterialDirty(mat);
    }
  }

  updateMaterial(materialId, patch) {
    const mat = this.rm.materials[materialId];
    if (!mat || mat.disposed) return;

    const { textures, sampler, samplerOptions, effect, ...uniformPatch } = patch;
    if (Object.keys(uniformPatch).length > 0) {
      Object.assign(mat.params, uniformPatch);
      this.writeMaterialUniform(mat);
    }

    let needRebuild = false;
    if (effect && effect !== mat.effect) {
      mat.effect = effect;
      needRebuild = true;
    }
    if (textures) {
      for (const slot of MATERIAL_TEXTURE_SLOTS) {
        if (slot in textures) {
          const nextTex = this._retainTextureSlot(textures[slot]);
          this._releaseTextureSlot(mat.textures[slot]);
          mat.textures[slot] = nextTex;
          needRebuild = true;
        }
      }
    }
    const nextSampler = sampler || (samplerOptions ? this.rm.getSampler(samplerOptions) : null);
    if (nextSampler && nextSampler !== mat.sampler) {
      mat.sampler = nextSampler;
      needRebuild = true;
    }

    if (needRebuild) {
      if (textures || nextSampler) {
        this.rebuildMaterialBindGroup(mat);
      }
      this.markMaterialDirty(mat);
    }
  }

  writeMaterialUniform(mat) {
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

    this.rm.gpu.device.queue.writeBuffer(mat.uniformBuffer, 0, buffer);
  }
}
