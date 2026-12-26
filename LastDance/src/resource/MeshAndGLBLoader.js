/**
 * MeshAndGLBLoader：负责网格 GPU 缓冲构建、原生 SubMesh 打包、共享网格缓存、GLB 资产装配及内置几何体生成。
 */

import { normalizeLogicalPath } from './VirtualFileSystem.js';
import { parseGLB } from './GLBParser.js';
import { applyAnimSidecarExtras } from './AnimationResourceStore.js';

const INVALID_ID = 0xFFFFFFFF;

export class MeshAndGLBLoader {
  /**
   * @param {import('./ResourceManager.js').ResourceManager} rm
   */
  constructor(rm) {
    this.rm = rm;
  }

  /**
   * 从独立属性数组（或多图元 primitives[]）构建交错顶点缓冲（固定 48B/顶点：pos3 + norm3 + uv2 + tangent4；
   * 若提供 joints/weights 则额外构建 Stream 1 蒙皮缓冲：16B/顶点 uint16x4 + unorm16x4）。
   * 支持原生 SubMesh（共享单份 VB / SkinVB / IB + 每 SubMesh 独立 firstIndex / indexCount / baseVertex）。
   */
  registerMesh({
    key = null,
    label = 'Mesh',
    positions = null,
    normals = null,
    uvs = null,
    tangents = null,
    uv1 = null,
    uvBake = null,
    color0 = null,
    color1 = null,
    indices = null,
    joints = null,
    weights = null,
    primitives = null,
    subMeshes = null,
    boneCount = 0,
    skeleton = null,
    bounds = null,
    persistent = false,
  }) {
    const rm = this.rm;
    if (key) {
      const existing = rm._meshCache.get(key);
      if (existing && !existing.disposed) {
        return existing;
      }
    }

    const { device } = rm.gpu;
    const strideFloats = 12;

    const primList = Array.isArray(primitives) && primitives.length > 0
      ? primitives
      : [{
          name: label,
          positions,
          normals,
          uvs,
          tangents,
          uv1,
          uvBake,
          color0,
          color1,
          indices,
          joints,
          weights,
          bounds,
          materialIndex: 0,
        }];

    let totalVertexCount = 0;
    let totalIndexCount = 0;
    let isSkinned = false;
    let hasExtAttrs = false;
    let useU32Index = false;

    for (let p = 0; p < primList.length; p++) {
      const pr = primList[p];
      const vc = pr.positions.length / 3;
      totalVertexCount += vc;
      totalIndexCount += pr.indices.length;
      if (pr.joints && pr.weights) isSkinned = true;
      if (pr.uv1 || pr.uvBake || pr.color0 || pr.color1) hasExtAttrs = true;
      if (vc > 65535 || pr.indices instanceof Uint32Array) {
        useU32Index = true;
      }
    }

    const interleaved = new Float32Array(totalVertexCount * strideFloats);
    const skinInterleaved = isSkinned ? new Uint16Array(totalVertexCount * 8) : null;
    const extBufferData = hasExtAttrs ? new ArrayBuffer(totalVertexCount * 24) : null;
    const extF32 = extBufferData ? new Float32Array(extBufferData) : null;
    const extU8 = extBufferData ? new Uint8Array(extBufferData) : null;
    const indexArray = useU32Index ? new Uint32Array(totalIndexCount) : new Uint16Array(totalIndexCount);

    let maxJoint = 0;
    let vertexCursor = 0;
    let indexCursor = 0;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    const builtSubMeshes = [];

    for (let p = 0; p < primList.length; p++) {
      const pr = primList[p];
      const pos = pr.positions;
      const nrm = pr.normals;
      const uv = pr.uvs;
      const tan = pr.tangents;
      const idxArr = pr.indices;
      const vc = pos.length / 3;
      const ic = idxArr.length;
      const baseVertex = vertexCursor;
      const firstIndex = indexCursor;

      for (let i = 0; i < vc; i++) {
        const dst = (vertexCursor + i) * strideFloats;
        const px = pos[i * 3 + 0];
        const py = pos[i * 3 + 1];
        const pz = pos[i * 3 + 2];
        interleaved[dst + 0] = px;
        interleaved[dst + 1] = py;
        interleaved[dst + 2] = pz;

        if (px < minX) minX = px;
        if (py < minY) minY = py;
        if (pz < minZ) minZ = pz;
        if (px > maxX) maxX = px;
        if (py > maxY) maxY = py;
        if (pz > maxZ) maxZ = pz;

        interleaved[dst + 3] = nrm[i * 3 + 0];
        interleaved[dst + 4] = nrm[i * 3 + 1];
        interleaved[dst + 5] = nrm[i * 3 + 2];

        interleaved[dst + 6] = uv ? uv[i * 2 + 0] : 0;
        interleaved[dst + 7] = uv ? uv[i * 2 + 1] : 0;

        if (tan) {
          interleaved[dst + 8]  = tan[i * 4 + 0];
          interleaved[dst + 9]  = tan[i * 4 + 1];
          interleaved[dst + 10] = tan[i * 4 + 2];
          interleaved[dst + 11] = tan[i * 4 + 3];
        } else {
          interleaved[dst + 8] = 1;
          interleaved[dst + 9] = 0;
          interleaved[dst + 10] = 0;
          interleaved[dst + 11] = 1;
        }
      }

      if (skinInterleaved) {
        const prJoints = pr.joints;
        const prWeights = pr.weights;
        for (let i = 0; i < vc; i++) {
          const dst = (vertexCursor + i) * 8;
          if (prJoints && prWeights) {
            const jSrc = i * 4;
            const j0 = Math.max(0, prJoints[jSrc + 0] | 0);
            const j1 = Math.max(0, prJoints[jSrc + 1] | 0);
            const j2 = Math.max(0, prJoints[jSrc + 2] | 0);
            const j3 = Math.max(0, prJoints[jSrc + 3] | 0);
            skinInterleaved[dst + 0] = j0;
            skinInterleaved[dst + 1] = j1;
            skinInterleaved[dst + 2] = j2;
            skinInterleaved[dst + 3] = j3;
            if (j0 > maxJoint) maxJoint = j0;
            if (j1 > maxJoint) maxJoint = j1;
            if (j2 > maxJoint) maxJoint = j2;
            if (j3 > maxJoint) maxJoint = j3;

            const w0 = Math.max(0, prWeights[jSrc + 0]);
            const w1 = Math.max(0, prWeights[jSrc + 1]);
            const w2 = Math.max(0, prWeights[jSrc + 2]);
            const w3 = Math.max(0, prWeights[jSrc + 3]);
            const sum = w0 + w1 + w2 + w3;
            if (sum > 1e-6) {
              const inv = 65535 / sum;
              const q = [
                Math.round(w0 * inv),
                Math.round(w1 * inv),
                Math.round(w2 * inv),
                Math.round(w3 * inv),
              ];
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
          } else {
            skinInterleaved[dst + 4] = 65535;
          }
        }
      }

      if (extF32 && extU8) {
        const prUv1 = pr.uv1;
        const prUvBake = pr.uvBake;
        const prColor0 = pr.color0;
        const prColor1 = pr.color1;
        for (let i = 0; i < vc; i++) {
          const fDst = (vertexCursor + i) * 6;
          const bDst = (vertexCursor + i) * 24;
          if (prUv1) {
            extF32[fDst + 0] = prUv1[i * 2 + 0];
            extF32[fDst + 1] = prUv1[i * 2 + 1];
          } else if (uv) {
            extF32[fDst + 0] = uv[i * 2 + 0];
            extF32[fDst + 1] = uv[i * 2 + 1];
          }
          if (prUvBake) {
            extF32[fDst + 2] = prUvBake[i * 2 + 0];
            extF32[fDst + 3] = prUvBake[i * 2 + 1];
          }
          if (prColor0) {
            extU8[bDst + 16] = Math.round(Math.max(0, Math.min(1, prColor0[i * 4 + 0])) * 255);
            extU8[bDst + 17] = Math.round(Math.max(0, Math.min(1, prColor0[i * 4 + 1])) * 255);
            extU8[bDst + 18] = Math.round(Math.max(0, Math.min(1, prColor0[i * 4 + 2])) * 255);
            extU8[bDst + 19] = Math.round(Math.max(0, Math.min(1, prColor0[i * 4 + 3])) * 255);
          } else {
            extU8[bDst + 16] = 255;
            extU8[bDst + 17] = 255;
            extU8[bDst + 18] = 255;
            extU8[bDst + 19] = 255;
          }
          if (prColor1) {
            extU8[bDst + 20] = Math.round(Math.max(0, Math.min(1, prColor1[i * 4 + 0])) * 255);
            extU8[bDst + 21] = Math.round(Math.max(0, Math.min(1, prColor1[i * 4 + 1])) * 255);
            extU8[bDst + 22] = Math.round(Math.max(0, Math.min(1, prColor1[i * 4 + 2])) * 255);
            extU8[bDst + 23] = Math.round(Math.max(0, Math.min(1, prColor1[i * 4 + 3])) * 255);
          }
        }
      }

      for (let i = 0; i < ic; i++) {
        indexArray[indexCursor + i] = idxArr[i];
      }

      builtSubMeshes.push({
        name: pr.name || pr.label || `${label}_sub${p}`,
        firstIndex,
        indexCount: ic,
        baseVertex,
        materialIndex: pr.materialIndex !== undefined ? pr.materialIndex : p,
        bounds: pr.bounds || null,
      });

      vertexCursor += vc;
      indexCursor += ic;
    }

    let resolvedBounds = bounds;
    if (!resolvedBounds) {
      if (totalVertexCount > 0 && Number.isFinite(minX)) {
        const cx = (minX + maxX) * 0.5;
        const cy = (minY + maxY) * 0.5;
        const cz = (minZ + maxZ) * 0.5;
        let maxR2 = 0;
        for (let i = 0; i < totalVertexCount; i++) {
          const base = i * strideFloats;
          const dx = interleaved[base + 0] - cx;
          const dy = interleaved[base + 1] - cy;
          const dz = interleaved[base + 2] - cz;
          const r2 = dx * dx + dy * dy + dz * dz;
          if (r2 > maxR2) maxR2 = r2;
        }
        resolvedBounds = [cx, cy, cz, Math.max(Math.sqrt(maxR2), 1e-4)];
      } else {
        resolvedBounds = [0, 0, 0, 1];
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
    if (skinInterleaved) {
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

    let extVertexBuffer = null;
    if (extBufferData) {
      extVertexBuffer = device.createBuffer({
        label: `${label}_ExtVB`,
        size: extBufferData.byteLength,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
      });
      device.queue.writeBuffer(extVertexBuffer, 0, extBufferData);
    }

    const alignedIndexBytes = Math.ceil(indexArray.byteLength / 4) * 4;
    const indexBuffer = device.createBuffer({
      label: `${label}_IB`,
      size: alignedIndexBytes,
      usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
    });
    if (alignedIndexBytes === indexArray.byteLength) {
      device.queue.writeBuffer(indexBuffer, 0, indexArray);
    } else {
      const padded = new Uint8Array(alignedIndexBytes);
      padded.set(new Uint8Array(indexArray.buffer, indexArray.byteOffset, indexArray.byteLength));
      device.queue.writeBuffer(indexBuffer, 0, padded);
    }

    const resolvedSubMeshes = Array.isArray(subMeshes) && subMeshes.length > 0
      ? subMeshes.map((s, idx) => ({
          name: s.name || `${label}_sub${idx}`,
          firstIndex: s.firstIndex | 0,
          indexCount: s.indexCount | 0,
          baseVertex: s.baseVertex | 0,
          materialIndex: s.materialIndex !== undefined ? s.materialIndex : idx,
          bounds: s.bounds || resolvedBounds,
        }))
      : builtSubMeshes.map((s) => ({
          ...s,
          bounds: s.bounds || resolvedBounds,
        }));

    const meshId = rm._freeMeshIds.length > 0 ? rm._freeMeshIds.pop() : rm.meshes.length;
    const mesh = {
      meshId,
      key,
      label,
      vertexBuffer,
      skinVertexBuffer,
      extVertexBuffer,
      hasExtAttrs,
      indexBuffer,
      indexFormat: useU32Index ? 'uint32' : 'uint16',
      indexCount: indexArray.length,
      vertexCount: totalVertexCount,
      subMeshes: resolvedSubMeshes,
      isSkinned,
      boneCount: resolvedBoneCount,
      skeletonId: skeleton ? skeleton.skeletonId : INVALID_ID,
      bounds: resolvedBounds,
      persistent,
      refCount: 0,
      disposed: false,
    };
    rm.meshes[meshId] = mesh;
    if (key) {
      rm._meshCache.set(key, mesh);
    }
    return mesh;
  }

  getSharedMesh(key) {
    const hit = this.rm._meshCache.get(key);
    return hit && !hit.disposed ? hit : null;
  }

  loadSharedMesh(key, asyncLoader) {
    const rm = this.rm;
    const cached = rm._meshCache.get(key);
    if (cached && !cached.disposed) {
      return Promise.resolve(cached);
    }
    const pending = rm._pendingMeshLoads.get(key);
    if (pending) {
      return pending;
    }

    const promise = (async () => {
      const result = await asyncLoader(key);
      if (result && 'meshId' in result && !result.disposed) {
        if (!result.key) {
          result.key = key;
          rm._meshCache.set(key, result);
        }
        return result;
      }
      return this.registerMesh({ ...result, key });
    })().finally(() => {
      rm._pendingMeshLoads.delete(key);
    });

    rm._pendingMeshLoads.set(key, promise);
    return promise;
  }

  retainMesh(meshOrId) {
    const mesh = typeof meshOrId === 'number' ? this.rm.meshes[meshOrId] : meshOrId;
    if (mesh && !mesh.disposed) mesh.refCount++;
    return mesh;
  }

  releaseMesh(meshOrId, force = false) {
    const rm = this.rm;
    const mesh = typeof meshOrId === 'number' ? rm.meshes[meshOrId] : meshOrId;
    if (!mesh || mesh.disposed) return;
    mesh.refCount = Math.max(0, mesh.refCount - 1);
    if (force || (!mesh.persistent && mesh.refCount === 0)) {
      mesh.disposed = true;
      if (mesh.key && rm._meshCache.get(mesh.key) === mesh) {
        rm._meshCache.delete(mesh.key);
      }
      rm.meshes[mesh.meshId] = null;
      rm._freeMeshIds.push(mesh.meshId);
      if (mesh.vertexBuffer) rm._pendingDestroyResources.push(mesh.vertexBuffer);
      if (mesh.skinVertexBuffer) rm._pendingDestroyResources.push(mesh.skinVertexBuffer);
      if (mesh.extVertexBuffer) rm._pendingDestroyResources.push(mesh.extVertexBuffer);
      if (mesh.indexBuffer) rm._pendingDestroyResources.push(mesh.indexBuffer);
    }
  }

  /**
   * 通过 VFS 加载 .glb 资产并完成全链路装配（骨架、材质、纹理、网格/SubMesh 与动画索引）
   * @param {string} logicalPath
   * @param {{ persistent?: boolean, decodeTextures?: boolean, shader?: string, lazyAnimations?: boolean, mergeSubMeshes?: boolean }} [options]
   */
  async loadGLB(logicalPath, {
    persistent = false,
    decodeTextures = true,
    shader,
    lazyAnimations = false,
    mergeSubMeshes = false,
  } = {}) {
    const rm = this.rm;
    const normPath = normalizeLogicalPath(logicalPath);
    const glbDir = normPath.slice(0, normPath.lastIndexOf('/'));
    const rawBuf = await rm.vfs.readAll(normPath);
    const parsed = parseGLB(rawBuf, { lazyAnimations });
    await applyAnimSidecarExtras(rm.vfs, normPath, parsed.animations);
    const shaderObj = await rm.loadShader(shader);

    const skeletons = parsed.skins.map((skin, idx) => {
      const skel = rm.registerSkeleton({
        key: `${normPath}#skin:${idx}`,
        label: skin.name,
        parentIndices: skin.parentIndices,
        restPos: skin.restPos,
        restRot: skin.restRot,
        restScale: skin.restScale,
        inverseBindMatrices: skin.inverseBindMatrices,
        jointNames: skin.jointNames,
        persistent,
      });
      skel.jointNodes = skin.jointNodes;
      skel.nodeToJoint = new Map();
      for (let j = 0; j < skin.jointNodes.length; j++) {
        skel.nodeToJoint.set(skin.jointNodes[j], j);
      }
      return skel;
    });

    const textures = new Map();
    const decodeEmbeddedImage = async (imgIdx, colorSpace) => {
      if (imgIdx < 0 || !decodeTextures || typeof createImageBitmap !== 'function') return null;
      const img = parsed.images[imgIdx];
      if (!img) return null;
      if (!img.bytes) {
        if (img.uri && !img.uri.startsWith('data:')) {
          const extPath = normalizeLogicalPath(`${glbDir}/${img.uri}`);
          if (await rm.vfs.existsAsync(extPath)) {
            return rm.loadTexture(extPath, { colorSpace, mipmapped: true, persistent });
          }
        }
        return null;
      }
      const key = `${normPath}#img:${imgIdx}`;
      const cacheKey = rm.makeTextureCacheKey(key, { colorSpace, mipmapped: true });
      if (textures.has(cacheKey)) return textures.get(cacheKey);

      const tex = await rm.loadSharedTexture(key, { colorSpace, mipmapped: true }, async () => {
        const blob = new Blob([img.bytes], { type: img.mimeType || 'image/png' });
        const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
        const width = bitmap.width;
        const height = bitmap.height;
        const format = colorSpace === 'srgb' ? 'rgba8unorm-srgb' : 'rgba8unorm';
        const mipLevelCount = Math.floor(Math.log2(Math.max(width, height))) + 1;
        const renderAttachmentFlag = typeof GPUTextureUsage !== 'undefined' && GPUTextureUsage.RENDER_ATTACHMENT
          ? GPUTextureUsage.RENDER_ATTACHMENT
          : 16;

        const gpuTex = rm.gpu.device.createTexture({
          label: `${normPath}#img:${imgIdx}`,
          size: [width, height, 1],
          mipLevelCount,
          format,
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | renderAttachmentFlag,
        });
        rm.gpu.device.queue.copyExternalImageToTexture({ source: bitmap }, { texture: gpuTex, mipLevel: 0 }, [width, height]);
        bitmap.close?.();
        if (mipLevelCount > 1) {
          rm._generateMipmaps(gpuTex, format, mipLevelCount);
        }

        let byteSize = 0;
        let w = width;
        let h = height;
        for (let m = 0; m < mipLevelCount; m++) {
          byteSize += w * h * 4;
          w = Math.max(1, w >> 1);
          h = Math.max(1, h >> 1);
        }
        return { label: img.name, texture: gpuTex, width, height, format, byteSize, persistent };
      });
      textures.set(cacheKey, tex);
      return tex;
    };

    const materials = [];
    for (let i = 0; i < parsed.materials.length; i++) {
      const m = parsed.materials[i];
      const [albedoTex, normalTex, mrTex, emissiveTex] = await Promise.all([
        decodeEmbeddedImage(m.textureIndices.albedo, 'srgb'),
        decodeEmbeddedImage(m.textureIndices.normal, 'linear'),
        decodeEmbeddedImage(m.textureIndices.mr, 'linear'),
        decodeEmbeddedImage(m.textureIndices.emissive, 'srgb'),
      ]);

      const mat = rm.createMaterial({
        key: `${normPath}#mat:${i}`,
        label: m.name,
        effect: shaderObj,
        renderState: m.renderState,
        ...m.params,
        textures: {
          albedo: albedoTex,
          normal: normalTex,
          mr: mrTex,
          emissive: emissiveTex,
        },
        samplerOptions: m.samplerOptions,
        persistent,
      });
      materials.push(mat);
    }

    const registerPrimGroup = (groupKey, groupLabel, skinIndex, prims) => {
      const skel = skinIndex >= 0 ? skeletons[skinIndex] : null;
      const gpuMesh = this.registerMesh({
        key: groupKey,
        label: groupLabel,
        primitives: prims,
        skeleton: skel,
        persistent,
      });
      const primMaterials = prims.map((prim) => (prim.materialIndex >= 0 ? materials[prim.materialIndex] : null));
      return {
        name: groupLabel,
        skinIndex,
        mesh: gpuMesh,
        materials: primMaterials,
        skeleton: skel,
        primitives: prims.map((prim, pIdx) => ({
          mesh: gpuMesh,
          subMeshIndex: pIdx,
          subMesh: gpuMesh.subMeshes[pIdx],
          materialIndex: prim.materialIndex,
          material: primMaterials[pIdx],
          skeleton: skel,
        })),
      };
    };

    let meshes;
    if (mergeSubMeshes) {
      const groupsBySkin = new Map();
      for (let mIdx = 0; mIdx < parsed.meshes.length; mIdx++) {
        const meshDef = parsed.meshes[mIdx];
        if (!meshDef.primitives || meshDef.primitives.length === 0) continue;
        const sIdx = meshDef.skinIndex;
        let grp = groupsBySkin.get(sIdx);
        if (!grp) {
          grp = [];
          groupsBySkin.set(sIdx, grp);
        }
        for (const prim of meshDef.primitives) {
          grp.push(prim);
        }
      }
      meshes = [];
      for (const [sIdx, prims] of groupsBySkin.entries()) {
        const label = sIdx >= 0 ? `${skeletons[sIdx]?.label || `skin_${sIdx}`}_Merged` : `${normPath}_StaticMerged`;
        meshes.push(registerPrimGroup(`${normPath}#merged:skin_${sIdx}`, label, sIdx, prims));
      }
    } else {
      meshes = parsed.meshes
        .filter((meshDef) => meshDef.primitives && meshDef.primitives.length > 0)
        .map((meshDef, mIdx) =>
          registerPrimGroup(`${normPath}#mesh:${mIdx}`, meshDef.name, meshDef.skinIndex, meshDef.primitives)
        );
    }

    const animationNameMap = new Map();
    const allAnimationNames = [];
    const allAnimNameSet = new Set();
    for (let i = 0; i < (parsed.animations?.length ?? 0); i++) {
      const n = parsed.animations[i]?.name;
      if (n && !animationNameMap.has(n)) {
        animationNameMap.set(n, i);
        allAnimationNames.push(n);
        allAnimNameSet.add(n);
      }
    }

    let externalAnimations = null;
    const rawExtAnims = parsed.extras?.externalAnimations;
    if (rawExtAnims && Array.isArray(rawExtAnims.files) && rawExtAnims.clips && typeof rawExtAnims.clips === 'object') {
      const resolvedFiles = rawExtAnims.files.map((rel) =>
        rel.startsWith('/') ? normalizeLogicalPath(rel) : normalizeLogicalPath(`${glbDir}/${rel}`)
      );
      const extClipsMap = new Map();
      for (const [clipName, tuple] of Object.entries(rawExtAnims.clips)) {
        if (!Array.isArray(tuple) || tuple.length < 2) continue;
        const filePath = resolvedFiles[tuple[0]];
        if (!filePath) continue;
        extClipsMap.set(clipName, {
          path: filePath,
          animIndex: tuple[1] | 0,
          duration: typeof tuple[2] === 'number' ? tuple[2] : 0,
        });
        if (!allAnimNameSet.has(clipName)) {
          allAnimationNames.push(clipName);
          allAnimNameSet.add(clipName);
        }
      }
      externalAnimations = {
        files: resolvedFiles,
        clips: extClipsMap,
      };
    }

    let modelConfig = null;
    if (rm.vfs?.existsAsync) {
      const modelSidecarPath = /\.(glb|gltf)$/i.test(normPath)
        ? normPath.replace(/\.(glb|gltf)$/i, '.model.json')
        : `${normPath}.model.json`;
      if (await rm.vfs.existsAsync(modelSidecarPath)) {
        try {
          const text = await rm.vfs.readText(modelSidecarPath);
          const parsedModel = JSON.parse(text);
          if (parsedModel && typeof parsedModel === 'object') {
            modelConfig = parsedModel;
          }
        } catch (err) {
          console.warn(`[MeshAndGLBLoader] Failed to parse model sidecar "${modelSidecarPath}":`, err);
        }
      }
    }

    return {
      path: normPath,
      extras: parsed.extras ?? null,
      modelConfig,
      meshes,
      skeletons,
      materials,
      textures: Array.from(textures.values()),
      nodes: parsed.nodes,
      scenes: parsed.scenes,
      animations: parsed.animations,
      animationNameMap,
      externalAnimations,
      allAnimationNames,
      _allAnimNameSet: allAnimNameSet,
      _loadedAnimGlbPaths: new Set(),
      hasAnimation(name) {
        return allAnimNameSet.has(name);
      },
      decodeAnimation: parsed.decodeAnimation,
      raw: parsed,
    };
  }
}

export function createBoxMesh(resourceMgr, label = 'UnitBox') {
  const faces = [
    { n: [0, 0, 1], t: [1, 0, 0, 1], p: [[-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]] },
    { n: [0, 0, -1], t: [-1, 0, 0, 1], p: [[0.5, -0.5, -0.5], [-0.5, -0.5, -0.5], [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5]] },
    { n: [0, 1, 0], t: [1, 0, 0, 1], p: [[-0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5]] },
    { n: [0, -1, 0], t: [1, 0, 0, 1], p: [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [-0.5, -0.5, 0.5]] },
    { n: [1, 0, 0], t: [0, 0, -1, 1], p: [[0.5, -0.5, 0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5]] },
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

/**
 * 创建沿 Y 轴的圆柱体网格（支持双 SubMesh：SubMesh 0 为侧面与底面，SubMesh 1 为顶面）。
 * - 传入单个材质时整体统一着色；传入 `[bodyMat, topCapMat]` 时可为顶面独立贴图（如棋子/硬币/桌面印记）。
 * - 顶面 UV 采用平面圆盘映射（+X 为 u 增方向，-Z 为 v=0 上方，+Z 为 v=1 下方）。
 *
 * @param {import('./ResourceManager.js').ResourceManager} resourceMgr
 * @param {string} [label='UnitCylinder']
 * @param {{
 *   radiusTop?: number,
 *   radiusBottom?: number,
 *   height?: number,
 *   segments?: number,
 *   splitTopCap?: boolean,
 * }} [options]
 */
export function createCylinderMesh(
  resourceMgr,
  label = 'UnitCylinder',
  {
    radiusTop = 0.5,
    radiusBottom = 0.5,
    height = 1.0,
    segments = 32,
    splitTopCap = true,
  } = {}
) {
  const seg = Math.max(3, segments | 0);
  const halfH = height * 0.5;
  const slope = (radiusBottom - radiusTop) / Math.max(height, 1e-6);
  const slopeLen = Math.hypot(1, slope);
  const nySlope = slope / slopeLen;
  const nrSlope = 1 / slopeLen;

  // SubMesh 0: 侧面 + 底面
  const bodyPos = [];
  const bodyNorm = [];
  const bodyUv = [];
  const bodyTan = [];
  const bodyIdx = [];

  for (let i = 0; i <= seg; i++) {
    const u = i / seg;
    const theta = u * Math.PI * 2;
    const ca = Math.cos(theta);
    const sa = Math.sin(theta);
    const nx = ca * nrSlope;
    const nz = sa * nrSlope;
    const tx = -sa;
    const tz = ca;

    // bottom ring vertex
    bodyPos.push(ca * radiusBottom, -halfH, sa * radiusBottom);
    bodyNorm.push(nx, nySlope, nz);
    bodyUv.push(u, 1);
    bodyTan.push(tx, 0, tz, 1);

    // top ring vertex
    bodyPos.push(ca * radiusTop, halfH, sa * radiusTop);
    bodyNorm.push(nx, nySlope, nz);
    bodyUv.push(u, 0);
    bodyTan.push(tx, 0, tz, 1);
  }

  for (let i = 0; i < seg; i++) {
    const b0 = i * 2;
    const t0 = b0 + 1;
    const b1 = b0 + 2;
    const t1 = b0 + 3;
    bodyIdx.push(b0, t0, t1, b0, t1, b1);
  }

  // 底面 (-Y)
  if (radiusBottom > 0) {
    const bottomCenterIdx = bodyPos.length / 3;
    bodyPos.push(0, -halfH, 0);
    bodyNorm.push(0, -1, 0);
    bodyUv.push(0.5, 0.5);
    bodyTan.push(1, 0, 0, 1);

    const ringStart = bodyPos.length / 3;
    for (let i = 0; i <= seg; i++) {
      const theta = (i / seg) * Math.PI * 2;
      const ca = Math.cos(theta);
      const sa = Math.sin(theta);
      bodyPos.push(ca * radiusBottom, -halfH, sa * radiusBottom);
      bodyNorm.push(0, -1, 0);
      bodyUv.push(0.5 + 0.5 * ca, 0.5 - 0.5 * sa);
      bodyTan.push(1, 0, 0, 1);
    }
    for (let i = 0; i < seg; i++) {
      bodyIdx.push(bottomCenterIdx, ringStart + i, ringStart + i + 1);
    }
  }

  // SubMesh 1 (或合并进 body): 顶面 (+Y)
  const topPos = splitTopCap ? [] : bodyPos;
  const topNorm = splitTopCap ? [] : bodyNorm;
  const topUv = splitTopCap ? [] : bodyUv;
  const topTan = splitTopCap ? [] : bodyTan;
  const topIdx = splitTopCap ? [] : bodyIdx;

  if (radiusTop > 0) {
    const topCenterIdx = topPos.length / 3;
    topPos.push(0, halfH, 0);
    topNorm.push(0, 1, 0);
    topUv.push(0.5, 0.5);
    topTan.push(1, 0, 0, 1);

    const ringStart = topPos.length / 3;
    for (let i = 0; i <= seg; i++) {
      const theta = (i / seg) * Math.PI * 2;
      const ca = Math.cos(theta);
      const sa = Math.sin(theta);
      topPos.push(ca * radiusTop, halfH, sa * radiusTop);
      topNorm.push(0, 1, 0);
      topUv.push(0.5 + 0.5 * ca, 0.5 + 0.5 * sa);
      topTan.push(1, 0, 0, 1);
    }
    for (let i = 0; i < seg; i++) {
      topIdx.push(topCenterIdx, ringStart + i + 1, ringStart + i);
    }
  }

  const maxR = Math.max(radiusTop, radiusBottom);
  const boundRadius = Math.hypot(maxR, halfH);

  if (splitTopCap && topIdx.length > 0) {
    return resourceMgr.registerMesh({
      label,
      primitives: [
        {
          name: `${label}_Body`,
          positions: bodyPos,
          normals: bodyNorm,
          uvs: bodyUv,
          tangents: bodyTan,
          indices: bodyIdx,
          materialIndex: 0,
        },
        {
          name: `${label}_TopCap`,
          positions: topPos,
          normals: topNorm,
          uvs: topUv,
          tangents: topTan,
          indices: topIdx,
          materialIndex: 1,
        },
      ],
      bounds: [0, 0, 0, boundRadius],
      persistent: true,
    });
  }

  return resourceMgr.registerMesh({
    label,
    positions: bodyPos,
    normals: bodyNorm,
    uvs: bodyUv,
    tangents: bodyTan,
    indices: bodyIdx,
    bounds: [0, 0, 0, boundRadius],
    persistent: true,
  });
}
