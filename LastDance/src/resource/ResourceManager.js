/**
 * ResourceManager：管理跨场景共享的网格与材质资产（DrawBucket 按 Scene 独立管理）。
 */

import { MaterialDataSchema, SkeletonBoneMetaSchema } from '../rhi/StructSchema.js';
import { getSharedLayouts } from '../rhi/SharedLayouts.js';
import { PagedSlabAllocator } from '../rhi/PagedSlabAllocator.js';

const INVALID_ID = 0xFFFFFFFF;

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

export class ResourceManager {
  /**
   * @param {import('../rhi/GPUContext.js').GPUContext} gpu
   */
  constructor(gpu) {
    this.gpu = gpu;
    this.meshes = [];
    this.materials = [];
    this.textures = [];
    this.skeletons = [];

    this._freeMeshIds = [];
    this._freeMaterialIds = [];
    this._freeTextureIds = [];
    this._freeSkeletonIds = [];
    this._samplerCache = new Map();
    this._textureCache = new Map();
    this._meshCache = new Map();
    this._skeletonCache = new Map();
    this._pendingTextureLoads = new Map();
    this._pendingMeshLoads = new Map();
    this._pendingDestroyResources = [];

    this.skeletonSlabAllocator = new PagedSlabAllocator(2);
    this.sharedSkeletonBuffer = null;
    this._skeletonCpuMirror = null;

    this.materialDirtyVersion = 0;
    this.gpuTextureBytes = 0;
  }

  /**
   * 构造贴图共享缓存键（GPUSampler 已解耦在 Material 上，此处只区分路径、色彩空间与 Mip）
   */
  makeTextureCacheKey(key, { colorSpace = 'linear', mipmapped = true } = {}) {
    return `${key}|${colorSpace}|${mipmapped ? 'mip' : 'nomip'}`;
  }

  init() {
    const { device } = this.gpu;
    this.materialBindGroupLayout = getSharedLayouts(this.gpu).materialGroup3Layout;

    this.defaultSampler = this.getSampler();

    this.defaultTextures = {
      white: this._createSolidTexture('DefaultWhite', [255, 255, 255, 255], 'rgba8unorm-srgb'),
      linearWhite: this._createSolidTexture('DefaultLinearWhite', [255, 255, 255, 255], 'rgba8unorm'),
      flatNormal: this._createSolidTexture('DefaultNormal', [128, 128, 255, 255], 'rgba8unorm'),
      mrDefault: this._createSolidTexture('DefaultMR', [255, 255, 255, 255], 'rgba8unorm'),
      black: this._createSolidTexture('DefaultBlack', [0, 0, 0, 255], 'rgba8unorm'),
    };

    this._ensureSkeletonBuffer(this.skeletonSlabAllocator.totalCapacityBones);
  }

  _ensureSkeletonBuffer(capacityBones) {
    const byteSize = capacityBones * SkeletonBoneMetaSchema.byteSize;
    if (this.sharedSkeletonBuffer && this._skeletonCpuMirror && this._skeletonCpuMirror.byteLength >= byteSize) {
      return;
    }

    const nextMirror = new Uint8Array(byteSize);
    if (this._skeletonCpuMirror) {
      nextMirror.set(this._skeletonCpuMirror);
    }
    this._skeletonCpuMirror = nextMirror;

    if (this.sharedSkeletonBuffer) {
      this._pendingDestroyResources.push(this.sharedSkeletonBuffer);
    }
    const storageFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.STORAGE ? GPUBufferUsage.STORAGE : 128;
    const copyDstFlag = typeof GPUBufferUsage !== 'undefined' && GPUBufferUsage.COPY_DST ? GPUBufferUsage.COPY_DST : 8;
    this.sharedSkeletonBuffer = this.gpu.device.createBuffer({
      label: 'SharedSkeletonBuffer',
      size: byteSize,
      usage: storageFlag | copyDstFlag,
    });
    this.gpu.device.queue.writeBuffer(this.sharedSkeletonBuffer, 0, nextMirror);
  }

  /**
   * 按采样参数缓存并复用 GPUSampler
   */
  getSampler({
    addressModeU = 'repeat',
    addressModeV = 'repeat',
    addressModeW = 'repeat',
    magFilter = 'linear',
    minFilter = 'linear',
    mipmapFilter = 'linear',
    maxAnisotropy = 1,
  } = {}) {
    const key = `${addressModeU}:${addressModeV}:${addressModeW}:${magFilter}:${minFilter}:${mipmapFilter}:${maxAnisotropy}`;
    let sampler = this._samplerCache.get(key);
    if (!sampler) {
      sampler = this.gpu.device.createSampler({
        label: `Sampler_${key}`,
        addressModeU,
        addressModeV,
        addressModeW,
        magFilter,
        minFilter,
        mipmapFilter,
        maxAnisotropy,
      });
      this._samplerCache.set(key, sampler);
    }
    return sampler;
  }

  _createSolidTexture(label, rgba, format) {
    const { device } = this.gpu;
    const tex = device.createTexture({
      label,
      size: [1, 1],
      format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    device.queue.writeTexture(
      { texture: tex },
      new Uint8Array(rgba),
      { bytesPerRow: 4 },
      [1, 1]
    );
    return { texture: tex, view: tex.createView() };
  }

  /**
   * 注册受管纹理资源（支持按 key 全局共享、引用计数、字节预算统计与槽位回收）
   */
  registerTexture({
    key = null,
    label = 'Texture',
    texture,
    view = null,
    width = 1,
    height = 1,
    format = 'rgba8unorm',
    byteSize = 0,
    persistent = false,
  }) {
    if (key) {
      const existing = this._textureCache.get(key);
      if (existing && !existing.disposed) {
        return existing;
      }
    }

    const textureId = this._freeTextureIds.length > 0 ? this._freeTextureIds.pop() : this.textures.length;
    const entry = {
      textureId,
      key,
      label,
      texture,
      view: view || texture.createView(),
      width,
      height,
      format,
      byteSize,
      persistent,
      refCount: 0,
      disposed: false,
    };
    this.textures[textureId] = entry;
    this.gpuTextureBytes += byteSize;
    if (key) {
      this._textureCache.set(key, entry);
    }
    return entry;
  }

  getSharedTexture(key, options) {
    const cacheKey = options ? this.makeTextureCacheKey(key, options) : key;
    const hit = this._textureCache.get(cacheKey);
    return hit && !hit.disposed ? hit : null;
  }

  /**
   * 共享异步加载纹理（同键并发请求合并为同一次解码与上传）
   */
  loadSharedTexture(key, options = {}, asyncLoader) {
    if (typeof options === 'function') {
      asyncLoader = options;
      options = {};
    }
    const cacheKey = this.makeTextureCacheKey(key, options);
    const cached = this._textureCache.get(cacheKey);
    if (cached && !cached.disposed) {
      return Promise.resolve(cached);
    }
    const pending = this._pendingTextureLoads.get(cacheKey);
    if (pending) {
      return pending;
    }

    const promise = (async () => {
      const result = await asyncLoader(key, options, cacheKey);
      if (result && 'textureId' in result && !result.disposed) {
        if (!result.key) {
          result.key = cacheKey;
          this._textureCache.set(cacheKey, result);
        }
        return result;
      }
      return this.registerTexture({ ...result, key: cacheKey });
    })().finally(() => {
      this._pendingTextureLoads.delete(cacheKey);
    });

    this._pendingTextureLoads.set(cacheKey, promise);
    return promise;
  }

  acquireTexture(texOrId) {
    const entry = typeof texOrId === 'number' ? this.textures[texOrId] : texOrId;
    if (entry && !entry.disposed) {
      entry.refCount++;
    }
    return entry;
  }

  releaseTexture(texOrId, force = false) {
    const entry = typeof texOrId === 'number' ? this.textures[texOrId] : texOrId;
    if (!entry || entry.disposed) return;
    entry.refCount = Math.max(0, entry.refCount - 1);
    if (force || (!entry.persistent && entry.refCount === 0)) {
      entry.disposed = true;
      if (entry.key && this._textureCache.get(entry.key) === entry) {
        this._textureCache.delete(entry.key);
      }
      this.gpuTextureBytes = Math.max(0, this.gpuTextureBytes - entry.byteSize);
      this.textures[entry.textureId] = null;
      this._freeTextureIds.push(entry.textureId);
      if (entry.texture) {
        this._pendingDestroyResources.push(entry.texture);
      }
    }
  }

  /**
   * 从独立属性数组构建交错顶点缓冲（固定 48B/顶点：pos3 + norm3 + uv2 + tangent4；
   * 若提供 joints/weights 则额外构建 Stream 1 蒙皮缓冲：16B/顶点 uint16x4 + unorm16x4）
   */
  registerMesh({
    key = null,
    label = 'Mesh',
    positions,
    normals,
    uvs,
    tangents,
    indices,
    joints = null,
    weights = null,
    boneCount = 0,
    skeleton = null,
    bounds,
    persistent = false,
  }) {
    if (key) {
      const existing = this._meshCache.get(key);
      if (existing && !existing.disposed) {
        return existing;
      }
    }

    const { device } = this.gpu;
    const vertexCount = positions.length / 3;
    const strideFloats = 12; // 48 bytes
    const interleaved = new Float32Array(vertexCount * strideFloats);

    for (let i = 0; i < vertexCount; i++) {
      const dst = i * strideFloats;
      interleaved[dst + 0] = positions[i * 3 + 0];
      interleaved[dst + 1] = positions[i * 3 + 1];
      interleaved[dst + 2] = positions[i * 3 + 2];

      interleaved[dst + 3] = normals[i * 3 + 0];
      interleaved[dst + 4] = normals[i * 3 + 1];
      interleaved[dst + 5] = normals[i * 3 + 2];

      interleaved[dst + 6] = uvs ? uvs[i * 2 + 0] : 0;
      interleaved[dst + 7] = uvs ? uvs[i * 2 + 1] : 0;

      if (tangents) {
        interleaved[dst + 8]  = tangents[i * 4 + 0];
        interleaved[dst + 9]  = tangents[i * 4 + 1];
        interleaved[dst + 10] = tangents[i * 4 + 2];
        interleaved[dst + 11] = tangents[i * 4 + 3];
      } else {
        interleaved[dst + 8] = 1;
        interleaved[dst + 9] = 0;
        interleaved[dst + 10] = 0;
        interleaved[dst + 11] = 1;
      }
    }

    const vertexBuffer = device.createBuffer({
      label: `${label}_VB`,
      size: interleaved.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(vertexBuffer, 0, interleaved);

    let skinVertexBuffer = null;
    let resolvedBoneCount = boneCount | 0;
    const isSkinned = Boolean(joints && weights);
    if (isSkinned) {
      // Stream 1 (16 B/vertex): uint16x4 joints + unorm16x4 weights
      const skinInterleaved = new Uint16Array(vertexCount * 8);
      let maxJoint = 0;
      for (let i = 0; i < vertexCount; i++) {
        const jSrc = i * 4;
        const dst = i * 8;
        const j0 = Math.max(0, joints[jSrc + 0] | 0);
        const j1 = Math.max(0, joints[jSrc + 1] | 0);
        const j2 = Math.max(0, joints[jSrc + 2] | 0);
        const j3 = Math.max(0, joints[jSrc + 3] | 0);
        skinInterleaved[dst + 0] = j0;
        skinInterleaved[dst + 1] = j1;
        skinInterleaved[dst + 2] = j2;
        skinInterleaved[dst + 3] = j3;
        if (j0 > maxJoint) maxJoint = j0;
        if (j1 > maxJoint) maxJoint = j1;
        if (j2 > maxJoint) maxJoint = j2;
        if (j3 > maxJoint) maxJoint = j3;

        let w0 = Math.max(0, weights[jSrc + 0]);
        let w1 = Math.max(0, weights[jSrc + 1]);
        let w2 = Math.max(0, weights[jSrc + 2]);
        let w3 = Math.max(0, weights[jSrc + 3]);
        const sum = w0 + w1 + w2 + w3;
        if (sum > 1e-6) {
          const inv = 65535 / sum;
          const q = [
            Math.round(w0 * inv),
            Math.round(w1 * inv),
            Math.round(w2 * inv),
            Math.round(w3 * inv),
          ];
          // 修正舍入误差，确保定点数权重总和精确等于 65535
          let maxIdx = 0;
          for (let k = 1; k < 4; k++) {
            if (q[k] > q[maxIdx]) maxIdx = k;
          }
          q[maxIdx] = Math.max(0, Math.min(65535, q[maxIdx] + (65535 - (q[0] + q[1] + q[2] + q[3]))));
          skinInterleaved[dst + 4] = q[0];
          skinInterleaved[dst + 5] = q[1];
          skinInterleaved[dst + 6] = q[2];
          skinInterleaved[dst + 7] = q[3];
        } else {
          skinInterleaved[dst + 4] = 65535;
          skinInterleaved[dst + 5] = 0;
          skinInterleaved[dst + 6] = 0;
          skinInterleaved[dst + 7] = 0;
        }
      }
      if (resolvedBoneCount <= 0) {
        resolvedBoneCount = skeleton ? skeleton.boneCount : (maxJoint + 1);
      }

      skinVertexBuffer = device.createBuffer({
        label: `${label}_SkinVB`,
        size: skinInterleaved.byteLength,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
      });
      device.queue.writeBuffer(skinVertexBuffer, 0, skinInterleaved);
    }

    const indexArray = indices instanceof Uint16Array || indices instanceof Uint32Array
      ? indices
      : (vertexCount > 65535 ? new Uint32Array(indices) : new Uint16Array(indices));
    const alignedIndexBytes = Math.ceil(indexArray.byteLength / 4) * 4;
    const indexBuffer = device.createBuffer({
      label: `${label}_IB`,
      size: alignedIndexBytes,
      usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(indexBuffer, 0, indexArray);

    const meshId = this._freeMeshIds.length > 0 ? this._freeMeshIds.pop() : this.meshes.length;
    const mesh = {
      meshId,
      key,
      label,
      vertexBuffer,
      skinVertexBuffer,
      indexBuffer,
      indexFormat: indexArray instanceof Uint32Array ? 'uint32' : 'uint16',
      indexCount: indexArray.length,
      isSkinned,
      boneCount: resolvedBoneCount,
      skeletonId: skeleton ? skeleton.skeletonId : INVALID_ID,
      bounds: bounds || [0, 0, 0, 1],
      persistent,
      refCount: 0,
      disposed: false,
    };
    this.meshes[meshId] = mesh;
    if (key) {
      this._meshCache.set(key, mesh);
    }
    return mesh;
  }

  getSharedMesh(key) {
    const hit = this._meshCache.get(key);
    return hit && !hit.disposed ? hit : null;
  }

  /**
   * 共享异步加载 Mesh（确保同模型跨场景/跨实例获得同一 meshId，保持 DrawBucket 合批）
   */
  loadSharedMesh(key, asyncLoader) {
    const cached = this._meshCache.get(key);
    if (cached && !cached.disposed) {
      return Promise.resolve(cached);
    }
    const pending = this._pendingMeshLoads.get(key);
    if (pending) {
      return pending;
    }

    const promise = (async () => {
      const result = await asyncLoader(key);
      if (result && 'meshId' in result && !result.disposed) {
        if (!result.key) {
          result.key = key;
          this._meshCache.set(key, result);
        }
        return result;
      }
      return this.registerMesh({ ...result, key });
    })().finally(() => {
      this._pendingMeshLoads.delete(key);
    });

    this._pendingMeshLoads.set(key, promise);
    return promise;
  }

  retainMesh(meshOrId) {
    const mesh = typeof meshOrId === 'number' ? this.meshes[meshOrId] : meshOrId;
    if (mesh && !mesh.disposed) mesh.refCount++;
    return mesh;
  }

  releaseMesh(meshOrId, force = false) {
    const mesh = typeof meshOrId === 'number' ? this.meshes[meshOrId] : meshOrId;
    if (!mesh || mesh.disposed) return;
    mesh.refCount = Math.max(0, mesh.refCount - 1);
    if (force || (!mesh.persistent && mesh.refCount === 0)) {
      mesh.disposed = true;
      if (mesh.key && this._meshCache.get(mesh.key) === mesh) {
        this._meshCache.delete(mesh.key);
      }
      this.meshes[mesh.meshId] = null;
      this._freeMeshIds.push(mesh.meshId);
      if (mesh.vertexBuffer) this._pendingDestroyResources.push(mesh.vertexBuffer);
      if (mesh.skinVertexBuffer) this._pendingDestroyResources.push(mesh.skinVertexBuffer);
      if (mesh.indexBuffer) this._pendingDestroyResources.push(mesh.indexBuffer);
    }
  }

  /**
   * 注册跨场景共享的骨架资产（使用 PagedSlabAllocator 管理 sharedSkeletonBuffer，按 16 骨对齐）
   */
  registerSkeleton({
    key = null,
    label = 'Skeleton',
    parentIndices,
    restPos = null,
    restRot = null,
    restScale = null,
    inverseBindMatrices = null,
    jointNames = null,
    persistent = false,
  }) {
    if (key) {
      const existing = this._skeletonCache.get(key);
      if (existing && !existing.disposed) {
        return existing;
      }
    }

    const boneCount = parentIndices.length;
    const parents = new Uint32Array(boneCount);
    const depths = new Uint16Array(boneCount);
    let maxDepth = 0;

    for (let i = 0; i < boneCount; i++) {
      const p = parentIndices[i];
      const normalizedParent = (p === undefined || p === null || p < 0 || p === INVALID_ID) ? INVALID_ID : (p >>> 0);
      if (normalizedParent !== INVALID_ID && normalizedParent >= i) {
        throw new Error(`[ResourceManager] Skeleton "${label}" must be topologically sorted (parent ${normalizedParent} >= bone ${i})`);
      }
      parents[i] = normalizedParent;
      const d = normalizedParent === INVALID_ID ? 0 : depths[normalizedParent] + 1;
      depths[i] = d;
      if (d > maxDepth) maxDepth = d;
    }

    const rPos = new Float32Array(boneCount * 3);
    const rRot = new Float32Array(boneCount * 4);
    const rScale = new Float32Array(boneCount * 3);
    const ibm = new Float32Array(boneCount * 16);

    for (let i = 0; i < boneCount; i++) {
      if (restPos) {
        rPos[i * 3 + 0] = restPos[i * 3 + 0];
        rPos[i * 3 + 1] = restPos[i * 3 + 1];
        rPos[i * 3 + 2] = restPos[i * 3 + 2];
      }
      if (restRot) {
        rRot[i * 4 + 0] = restRot[i * 4 + 0];
        rRot[i * 4 + 1] = restRot[i * 4 + 1];
        rRot[i * 4 + 2] = restRot[i * 4 + 2];
        rRot[i * 4 + 3] = restRot[i * 4 + 3];
      } else {
        rRot[i * 4 + 3] = 1;
      }
      if (restScale) {
        rScale[i * 3 + 0] = restScale[i * 3 + 0];
        rScale[i * 3 + 1] = restScale[i * 3 + 1];
        rScale[i * 3 + 2] = restScale[i * 3 + 2];
      } else {
        rScale[i * 3 + 0] = 1;
        rScale[i * 3 + 1] = 1;
        rScale[i * 3 + 2] = 1;
      }
      if (inverseBindMatrices) {
        ibm.set(inverseBindMatrices.subarray(i * 16, i * 16 + 16), i * 16);
      } else {
        ibm[i * 16 + 0] = 1;
        ibm[i * 16 + 5] = 1;
        ibm[i * 16 + 10] = 1;
        ibm[i * 16 + 15] = 1;
      }
    }

    const alloc = this.skeletonSlabAllocator.alloc(boneCount);
    this._ensureSkeletonBuffer(this.skeletonSlabAllocator.totalCapacityBones);

    const staging = SkeletonBoneMetaSchema.createArray(boneCount);
    const fOff = SkeletonBoneMetaSchema.f32Offsets;
    const uOff = SkeletonBoneMetaSchema.u32Offsets;
    const strideF = SkeletonBoneMetaSchema.f32Length;
    for (let i = 0; i < boneCount; i++) {
      const base = i * strideF;
      staging.f32[base + fOff.restPos + 0] = rPos[i * 3 + 0];
      staging.f32[base + fOff.restPos + 1] = rPos[i * 3 + 1];
      staging.f32[base + fOff.restPos + 2] = rPos[i * 3 + 2];
      staging.u32[base + uOff.parentIndex] = parents[i];
      staging.f32[base + fOff.restRot + 0] = rRot[i * 4 + 0];
      staging.f32[base + fOff.restRot + 1] = rRot[i * 4 + 1];
      staging.f32[base + fOff.restRot + 2] = rRot[i * 4 + 2];
      staging.f32[base + fOff.restRot + 3] = rRot[i * 4 + 3];
      staging.f32[base + fOff.restScale + 0] = rScale[i * 3 + 0];
      staging.f32[base + fOff.restScale + 1] = rScale[i * 3 + 1];
      staging.f32[base + fOff.restScale + 2] = rScale[i * 3 + 2];
      staging.u32[base + uOff.depth] = depths[i];
      staging.f32.set(ibm.subarray(i * 16, i * 16 + 16), base + fOff.inverseBindMatrix);
    }

    const byteOffset = alloc.offset * SkeletonBoneMetaSchema.byteSize;
    const bytes = new Uint8Array(staging.buffer);
    this._skeletonCpuMirror.set(bytes, byteOffset);
    this.gpu.device.queue.writeBuffer(this.sharedSkeletonBuffer, byteOffset, bytes);

    const jointNameMap = new Map();
    if (jointNames) {
      for (let i = 0; i < jointNames.length; i++) {
        if (jointNames[i]) jointNameMap.set(jointNames[i], i);
      }
    }

    const skeletonId = this._freeSkeletonIds.length > 0 ? this._freeSkeletonIds.pop() : this.skeletons.length;
    const skel = {
      skeletonId,
      key,
      label,
      boneCount,
      alignedBoneCount: alloc.alignedCount,
      skeletonOffset: alloc.offset,
      parentIndices: parents,
      depths,
      maxDepth,
      restPos: rPos,
      restRot: rRot,
      restScale: rScale,
      inverseBindMatrices: ibm,
      jointNames: jointNames ? Array.from(jointNames) : null,
      jointNameMap,
      persistent,
      refCount: 0,
      disposed: false,
    };

    this.skeletons[skeletonId] = skel;
    if (key) {
      this._skeletonCache.set(key, skel);
    }
    return skel;
  }

  retainSkeleton(skelOrId) {
    const skel = typeof skelOrId === 'number' ? this.skeletons[skelOrId] : skelOrId;
    if (skel && !skel.disposed) skel.refCount++;
    return skel;
  }

  releaseSkeleton(skelOrId, force = false) {
    const skel = typeof skelOrId === 'number' ? this.skeletons[skelOrId] : skelOrId;
    if (!skel || skel.disposed) return;
    skel.refCount = Math.max(0, skel.refCount - 1);
    if (force || (!skel.persistent && skel.refCount === 0)) {
      skel.disposed = true;
      if (skel.key && this._skeletonCache.get(skel.key) === skel) {
        this._skeletonCache.delete(skel.key);
      }
      this.skeletons[skel.skeletonId] = null;
      this._freeSkeletonIds.push(skel.skeletonId);
      this.skeletonSlabAllocator.free(skel.skeletonOffset, skel.alignedBoneCount);
    }
  }

  _retainTextureSlot(texInput) {
    if (texInput && typeof texInput === 'object' && 'textureId' in texInput) {
      this.acquireTexture(texInput);
      return texInput;
    }
    return texInput || null;
  }

  _releaseTextureSlot(texSlot) {
    if (texSlot && typeof texSlot === 'object' && 'textureId' in texSlot) {
      this.releaseTexture(texSlot);
    }
  }

  _extractTextureView(texSlot, fallbackView) {
    if (!texSlot) return fallbackView;
    if (typeof texSlot === 'object' && 'view' in texSlot) {
      return texSlot.view;
    }
    return texSlot;
  }

  _rebuildMaterialBindGroup(mat) {
    const d = this.defaultTextures;
    const t = mat.textures;
    mat.bindGroup = this.gpu.device.createBindGroup({
      label: `${mat.label}_BindGroup`,
      layout: this.materialBindGroupLayout,
      entries: [
        { binding: 0, resource: { buffer: mat.uniformBuffer } },
        { binding: 1, resource: this._extractTextureView(t.albedo, d.white.view) },
        { binding: 2, resource: this._extractTextureView(t.normal, d.flatNormal.view) },
        { binding: 3, resource: this._extractTextureView(t.mr, d.mrDefault.view) },
        { binding: 4, resource: this._extractTextureView(t.emissive, d.linearWhite.view) },
        { binding: 5, resource: this._extractTextureView(t.custom0, d.black.view) },
        { binding: 6, resource: this._extractTextureView(t.custom1, d.black.view) },
        { binding: 7, resource: mat.sampler },
      ],
    });
  }

  createMaterial({
    label = 'Material',
    effect = DefaultPBRShader,
    baseColor = [1, 1, 1, 1],
    emissive = [0, 0, 0],
    metallic = 0.0,
    roughness = 0.5,
    ao = 1.0,
    alphaCutoff = 0.5,
    shadingModelId = 0,
    custom0 = [0, 0, 0, 0],
    custom1 = [0, 0, 0, 0],
    textures = {},
    sampler = null,
    samplerOptions = null,
    persistent = false,
  } = {}) {
    const { device } = this.gpu;
    const materialId = this._freeMaterialIds.length > 0 ? this._freeMaterialIds.pop() : this.materials.length;

    const staging = MaterialDataSchema.createArray(1);
    const uniformBuffer = device.createBuffer({
      label: `${label}_UBO`,
      size: MaterialDataSchema.byteSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    const resolvedSampler = sampler || (samplerOptions ? this.getSampler(samplerOptions) : this.defaultSampler);
    const mat = {
      materialId,
      label,
      effect,
      staging,
      uniformBuffer,
      params: { baseColor, emissive, metallic, roughness, ao, alphaCutoff, shadingModelId, custom0, custom1 },
      textures: {
        albedo: this._retainTextureSlot(textures.albedo),
        normal: this._retainTextureSlot(textures.normal),
        mr: this._retainTextureSlot(textures.mr),
        emissive: this._retainTextureSlot(textures.emissive),
        custom0: this._retainTextureSlot(textures.custom0),
        custom1: this._retainTextureSlot(textures.custom1),
      },
      sampler: resolvedSampler,
      bindGroup: null,
      dirty: false,
      dirtyVersion: 0,
      persistent,
      refCount: 0,
      disposed: false,
    };

    this._writeMaterialUniform(mat);
    this._rebuildMaterialBindGroup(mat);

    this.materials[materialId] = mat;
    return mat;
  }

  retainMaterial(matOrId) {
    const mat = typeof matOrId === 'number' ? this.materials[matOrId] : matOrId;
    if (mat && !mat.disposed) mat.refCount++;
    return mat;
  }

  releaseMaterial(matOrId, force = false) {
    const mat = typeof matOrId === 'number' ? this.materials[matOrId] : matOrId;
    if (!mat || mat.disposed) return;
    mat.refCount = Math.max(0, mat.refCount - 1);
    if (force || (!mat.persistent && mat.refCount === 0)) {
      mat.disposed = true;
      for (const slot of Object.keys(mat.textures)) {
        this._releaseTextureSlot(mat.textures[slot]);
        mat.textures[slot] = null;
      }
      this.materials[mat.materialId] = null;
      this._freeMaterialIds.push(mat.materialId);
      if (mat.uniformBuffer) {
        this._pendingDestroyResources.push(mat.uniformBuffer);
      }
    }
  }

  _markMaterialDirty(mat) {
    this.materialDirtyVersion++;
    mat.dirty = true;
    mat.dirtyVersion = this.materialDirtyVersion;
  }

  /**
   * 替换材质贴图或采样器并触发逐级 Dirty（重建 bindGroup -> 通知受影响 Scene 的 bucketsDirty）
   */
  setMaterialTextures(materialId, texturePatch = {}, sampler = null) {
    const mat = this.materials[materialId];
    if (!mat || mat.disposed) return;

    let changed = false;
    for (const slot of ['albedo', 'normal', 'mr', 'emissive', 'custom0', 'custom1']) {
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
      this._rebuildMaterialBindGroup(mat);
      this._markMaterialDirty(mat);
    }
  }

  updateMaterial(materialId, patch) {
    const mat = this.materials[materialId];
    if (!mat || mat.disposed) return;

    const { textures, sampler, samplerOptions, effect, ...uniformPatch } = patch;
    if (Object.keys(uniformPatch).length > 0) {
      Object.assign(mat.params, uniformPatch);
      this._writeMaterialUniform(mat);
    }

    let needRebuild = false;
    if (effect && effect !== mat.effect) {
      mat.effect = effect;
      needRebuild = true;
    }
    if (textures) {
      for (const slot of ['albedo', 'normal', 'mr', 'emissive', 'custom0', 'custom1']) {
        if (slot in textures) {
          const nextTex = this._retainTextureSlot(textures[slot]);
          this._releaseTextureSlot(mat.textures[slot]);
          mat.textures[slot] = nextTex;
          needRebuild = true;
        }
      }
    }
    const nextSampler = sampler || (samplerOptions ? this.getSampler(samplerOptions) : null);
    if (nextSampler && nextSampler !== mat.sampler) {
      mat.sampler = nextSampler;
      needRebuild = true;
    }

    if (needRebuild) {
      if (textures || nextSampler) {
        this._rebuildMaterialBindGroup(mat);
      }
      this._markMaterialDirty(mat);
    }
  }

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

  _writeMaterialUniform(mat) {
    const { f32, u32, buffer } = mat.staging;
    const fOff = MaterialDataSchema.f32Offsets;
    const uOff = MaterialDataSchema.u32Offsets;
    const p = mat.params;

    f32.set(p.baseColor, fOff.baseColor);
    f32.set(p.emissive, fOff.emissive);
    f32[fOff.metallic] = p.metallic;
    f32[fOff.roughness] = p.roughness;
    f32[fOff.ao] = p.ao;
    f32[fOff.alphaCutoff] = p.alphaCutoff;
    u32[uOff.shadingModelId] = p.shadingModelId;
    f32.set(p.custom0, fOff.custom0);
    f32.set(p.custom1, fOff.custom1);

    this.gpu.device.queue.writeBuffer(mat.uniformBuffer, 0, buffer);
  }

  dispose() {
    for (const m of this.meshes) {
      if (!m) continue;
      m.vertexBuffer?.destroy();
      m.skinVertexBuffer?.destroy();
      m.indexBuffer?.destroy();
    }
    this.sharedSkeletonBuffer?.destroy();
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

/**
 * 常用内置几何体构建辅助
 */
export function createBoxMesh(resourceMgr, label = 'UnitBox') {
  const faces = [
    // +Z
    { n: [0, 0, 1], t: [1, 0, 0, 1], p: [[-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]] },
    // -Z
    { n: [0, 0, -1], t: [-1, 0, 0, 1], p: [[0.5, -0.5, -0.5], [-0.5, -0.5, -0.5], [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5]] },
    // +Y
    { n: [0, 1, 0], t: [1, 0, 0, 1], p: [[-0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5]] },
    // -Y
    { n: [0, -1, 0], t: [1, 0, 0, 1], p: [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [-0.5, -0.5, 0.5]] },
    // +X
    { n: [1, 0, 0], t: [0, 0, -1, 1], p: [[0.5, -0.5, 0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5]] },
    // -X
    { n: [-1, 0, 0], t: [0, 0, 1, 1], p: [[-0.5, -0.5, -0.5], [-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5], [-0.5, 0.5, -0.5]] },
  ];

  const positions = [];
  const normals = [];
  const uvs = [];
  const tangents = [];
  const indices = [];
  const faceUV = [[0, 1], [1, 1], [1, 0], [0, 0]];

  faces.forEach((f, fi) => {
    const base = fi * 4;
    for (let i = 0; i < 4; i++) {
      positions.push(...f.p[i]);
      normals.push(...f.n);
      uvs.push(...faceUV[i]);
      tangents.push(...f.t);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });

  return resourceMgr.registerMesh({
    label,
    positions,
    normals,
    uvs,
    tangents,
    indices,
    bounds: [0, 0, 0, Math.sqrt(0.75)],
    persistent: true,
  });
}

export function createSphereMesh(resourceMgr, label = 'UnitSphere', rings = 12, segments = 20) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const tangents = [];
  const indices = [];

  for (let y = 0; y <= rings; y++) {
    const v = y / rings;
    const phi = v * Math.PI;
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);

    for (let x = 0; x <= segments; x++) {
      const u = x / segments;
      const theta = u * Math.PI * 2;
      const nx = -sinPhi * Math.cos(theta);
      const ny = cosPhi;
      const nz = sinPhi * Math.sin(theta);

      positions.push(nx, ny, nz);
      normals.push(nx, ny, nz);
      uvs.push(u, v);
      tangents.push(Math.sin(theta), 0, Math.cos(theta), 1);
    }
  }

  for (let y = 0; y < rings; y++) {
    for (let x = 0; x < segments; x++) {
      const a = y * (segments + 1) + x;
      const b = a + segments + 1;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }

  return resourceMgr.registerMesh({
    label,
    positions,
    normals,
    uvs,
    tangents,
    indices,
    bounds: [0, 0, 0, 1.0],
    persistent: true,
  });
}
