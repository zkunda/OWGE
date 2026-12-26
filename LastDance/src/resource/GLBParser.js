/**
 * GLBParser：零依赖纯 JS 的 glTF 2.0 二进制容器（`.glb`）解析器（无 WebGPU 依赖）。
 *
 * 输出结构直接对齐 LastDance：
 * - `meshes[]`：展开后的独立图元数组（positions/normals/uvs/tangents/indices/joints/weights/bounds/materialIndex/skinIndex）
 * - `skins[]`：已做拓扑排序的骨架数据（parentIndices/restPos/restRot/restScale/inverseBindMatrices/jointNames/jointRemap）
 * - `materials[]`：按 MaterialFormat.md 映射的 PBR 参数、renderState、samplerOptions 与贴图索引
 * - `images[]`：内嵌二进制图片切片（bytes + mimeType）或外部 uri
 * - `nodes[]`、`scenes[]`、`animations[]`：节点层级与关键帧轨道
 */

export const GLB_MAGIC = 0x46546c67; // 'glTF'
export const GLB_VERSION = 2;
export const GLB_CHUNK_JSON = 0x4e4f534a; // 'JSON'
export const GLB_CHUNK_BIN = 0x004e4942; // 'BIN\0'

const INVALID_ID = 0xFFFFFFFF;
const textDecoder = new TextDecoder('utf-8');

const TYPE_COMPONENT_COUNTS = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT2: 4,
  MAT3: 9,
  MAT4: 16,
};

const COMPONENT_BYTE_SIZES = {
  5120: 1, // BYTE
  5121: 1, // UNSIGNED_BYTE
  5122: 2, // SHORT
  5123: 2, // UNSIGNED_SHORT
  5125: 4, // UNSIGNED_INT
  5126: 4, // FLOAT
};

const WRAP_MODE_MAP = {
  33071: 'clamp-to-edge',
  33648: 'mirror-repeat',
  10497: 'repeat',
};

function readComponentValue(view, byteOffset, componentType, normalized) {
  switch (componentType) {
    case 5120: {
      const v = view.getInt8(byteOffset);
      return normalized ? Math.max(v / 127, -1.0) : v;
    }
    case 5121: {
      const v = view.getUint8(byteOffset);
      return normalized ? v / 255 : v;
    }
    case 5122: {
      const v = view.getInt16(byteOffset, true);
      return normalized ? Math.max(v / 32767, -1.0) : v;
    }
    case 5123: {
      const v = view.getUint16(byteOffset, true);
      return normalized ? v / 65535 : v;
    }
    case 5125:
      return view.getUint32(byteOffset, true);
    case 5126:
      return view.getFloat32(byteOffset, true);
    default:
      throw new Error(`[GLBParser] Unsupported accessor componentType: ${componentType}`);
  }
}

function readAccessor(json, binBytes, accessorIndex, targetArrayType = 'float32') {
  const accessor = json.accessors?.[accessorIndex];
  if (!accessor) {
    throw new Error(`[GLBParser] Invalid accessor index: ${accessorIndex}`);
  }
  const numComponents = TYPE_COMPONENT_COUNTS[accessor.type];
  const compSize = COMPONENT_BYTE_SIZES[accessor.componentType];
  if (!numComponents || !compSize) {
    throw new Error(`[GLBParser] Unsupported accessor type "${accessor.type}" / componentType ${accessor.componentType}`);
  }

  const count = accessor.count;
  const totalElems = count * numComponents;

  let out;
  if (targetArrayType === 'uint16') {
    out = new Uint16Array(totalElems);
  } else if (targetArrayType === 'uint32') {
    out = new Uint32Array(totalElems);
  } else {
    out = new Float32Array(totalElems);
  }

  if (accessor.bufferView === undefined) {
    return out; // glTF spec: omitted bufferView means zero-initialized
  }

  const bv = json.bufferViews?.[accessor.bufferView];
  if (!bv || !binBytes) {
    throw new Error(`[GLBParser] Missing bufferView ${accessor.bufferView} or BIN chunk`);
  }

  const baseOffset = (bv.byteOffset || 0) + (accessor.byteOffset || 0);
  const elemBytes = numComponents * compSize;
  const stride = bv.byteStride || elemBytes;
  const normalized = Boolean(accessor.normalized);
  const view = new DataView(binBytes.buffer, binBytes.byteOffset, binBytes.byteLength);

  // 快速路径：紧凑 Float32 / Uint16 / Uint32 且未要求跨类型归一化
  if (!normalized && stride === elemBytes) {
    const absByteOffset = binBytes.byteOffset + baseOffset;
    if (targetArrayType === 'float32' && accessor.componentType === 5126 && absByteOffset % 4 === 0) {
      out.set(new Float32Array(binBytes.buffer, absByteOffset, totalElems));
      return out;
    }
    if (targetArrayType === 'uint16' && accessor.componentType === 5123 && absByteOffset % 2 === 0) {
      out.set(new Uint16Array(binBytes.buffer, absByteOffset, totalElems));
      return out;
    }
    if (targetArrayType === 'uint32' && accessor.componentType === 5125 && absByteOffset % 4 === 0) {
      out.set(new Uint32Array(binBytes.buffer, absByteOffset, totalElems));
      return out;
    }
  }

  for (let i = 0; i < count; i++) {
    const elemOffset = baseOffset + i * stride;
    const dstBase = i * numComponents;
    for (let c = 0; c < numComponents; c++) {
      out[dstBase + c] = readComponentValue(view, elemOffset + c * compSize, accessor.componentType, normalized);
    }
  }

  return out;
}

function readColorAccessor(json, binBytes, accessorIndex) {
  const accessor = json.accessors?.[accessorIndex];
  if (!accessor) {
    throw new Error(`[GLBParser] Invalid color accessor index: ${accessorIndex}`);
  }
  const numComponents = TYPE_COMPONENT_COUNTS[accessor.type];
  if (numComponents !== 3 && numComponents !== 4) {
    throw new Error(`[GLBParser] Unsupported COLOR accessor type: ${accessor.type}`);
  }
  const raw = readAccessor(json, binBytes, accessorIndex, 'float32');
  const count = accessor.count;
  const needNorm = !accessor.normalized && (accessor.componentType === 5121 || accessor.componentType === 5123);
  const scale = needNorm ? (accessor.componentType === 5121 ? (1 / 255) : (1 / 65535)) : 1.0;

  if (numComponents === 4 && scale === 1.0) {
    return raw;
  }
  const out = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const s = i * numComponents;
    const d = i * 4;
    out[d + 0] = raw[s + 0] * scale;
    out[d + 1] = raw[s + 1] * scale;
    out[d + 2] = raw[s + 2] * scale;
    out[d + 3] = numComponents === 4 ? raw[s + 3] * scale : 1.0;
  }
  return out;
}

function computeBoundingSphere(positions) {
  const count = positions.length / 3;
  if (count === 0) return [0, 0, 0, 1];

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < count; i++) {
    const x = positions[i * 3 + 0];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const cz = (minZ + maxZ) * 0.5;

  let maxR2 = 0;
  for (let i = 0; i < count; i++) {
    const dx = positions[i * 3 + 0] - cx;
    const dy = positions[i * 3 + 1] - cy;
    const dz = positions[i * 3 + 2] - cz;
    const r2 = dx * dx + dy * dy + dz * dz;
    if (r2 > maxR2) maxR2 = r2;
  }
  return [cx, cy, cz, Math.max(Math.sqrt(maxR2), 1e-4)];
}

function computeSmoothNormals(positions, indices) {
  const vertexCount = positions.length / 3;
  const normals = new Float32Array(vertexCount * 3);

  for (let i = 0; i < indices.length; i += 3) {
    const i0 = indices[i];
    const i1 = indices[i + 1];
    const i2 = indices[i + 2];

    const ax = positions[i0 * 3], ay = positions[i0 * 3 + 1], az = positions[i0 * 3 + 2];
    const bx = positions[i1 * 3], by = positions[i1 * 3 + 1], bz = positions[i1 * 3 + 2];
    const cx = positions[i2 * 3], cy = positions[i2 * 3 + 1], cz = positions[i2 * 3 + 2];

    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const acx = cx - ax, acy = cy - ay, acz = cz - az;
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;

    normals[i0 * 3] += nx; normals[i0 * 3 + 1] += ny; normals[i0 * 3 + 2] += nz;
    normals[i1 * 3] += nx; normals[i1 * 3 + 1] += ny; normals[i1 * 3 + 2] += nz;
    normals[i2 * 3] += nx; normals[i2 * 3 + 1] += ny; normals[i2 * 3 + 2] += nz;
  }

  for (let i = 0; i < vertexCount; i++) {
    const nx = normals[i * 3], ny = normals[i * 3 + 1], nz = normals[i * 3 + 2];
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-6) {
      normals[i * 3] = nx / len;
      normals[i * 3 + 1] = ny / len;
      normals[i * 3 + 2] = nz / len;
    } else {
      normals[i * 3] = 0;
      normals[i * 3 + 1] = 1;
      normals[i * 3 + 2] = 0;
    }
  }
  return normals;
}

function mapSampler(gltfSampler) {
  if (!gltfSampler) return null;
  const magFilter = gltfSampler.magFilter === 9728 ? 'nearest' : 'linear';
  let minFilter = 'linear';
  let mipmapFilter = 'linear';
  switch (gltfSampler.minFilter) {
    case 9728: minFilter = 'nearest'; mipmapFilter = 'nearest'; break;
    case 9729: minFilter = 'linear'; mipmapFilter = 'nearest'; break;
    case 9984: minFilter = 'nearest'; mipmapFilter = 'nearest'; break;
    case 9985: minFilter = 'linear'; mipmapFilter = 'nearest'; break;
    case 9986: minFilter = 'nearest'; mipmapFilter = 'linear'; break;
    case 9987: minFilter = 'linear'; mipmapFilter = 'linear'; break;
    default: break;
  }
  return {
    addressModeU: WRAP_MODE_MAP[gltfSampler.wrapS] || 'repeat',
    addressModeV: WRAP_MODE_MAP[gltfSampler.wrapT] || 'repeat',
    magFilter,
    minFilter,
    mipmapFilter,
  };
}

function buildTopologicalSkin(json, binBytes, skinDef, skinIndex, nodeParentMap) {
  const rawJoints = skinDef.joints || [];
  const boneCount = rawJoints.length;
  const rawIndexByNode = new Map();
  for (let i = 0; i < boneCount; i++) {
    rawIndexByNode.set(rawJoints[i], i);
  }

  // 拓扑排序，确保任意骨骼的 parentIndex < boneIndex（满足 ResourceManager.registerSkeleton 不变量）
  const visited = new Uint8Array(boneCount);
  const sortedRawIndices = [];
  const visit = (rawIdx) => {
    if (visited[rawIdx]) return;
    visited[rawIdx] = 1;
    const nodeIdx = rawJoints[rawIdx];
    const parentNode = nodeParentMap.get(nodeIdx);
    if (parentNode !== undefined && rawIndexByNode.has(parentNode)) {
      visit(rawIndexByNode.get(parentNode));
    }
    sortedRawIndices.push(rawIdx);
  };
  for (let i = 0; i < boneCount; i++) {
    visit(i);
  }

  const oldToNew = new Uint16Array(boneCount);
  const sortedJointNodes = new Array(boneCount);
  const newIndexByNode = new Map();
  for (let newIdx = 0; newIdx < boneCount; newIdx++) {
    const oldIdx = sortedRawIndices[newIdx];
    oldToNew[oldIdx] = newIdx;
    const nodeIdx = rawJoints[oldIdx];
    sortedJointNodes[newIdx] = nodeIdx;
    newIndexByNode.set(nodeIdx, newIdx);
  }

  const rawIBMs = skinDef.inverseBindMatrices !== undefined
    ? readAccessor(json, binBytes, skinDef.inverseBindMatrices, 'float32')
    : null;

  const parentIndices = new Uint32Array(boneCount);
  const restPos = new Float32Array(boneCount * 3);
  const restRot = new Float32Array(boneCount * 4);
  const restScale = new Float32Array(boneCount * 3);
  const inverseBindMatrices = new Float32Array(boneCount * 16);
  const jointNames = new Array(boneCount);

  for (let newIdx = 0; newIdx < boneCount; newIdx++) {
    const oldIdx = sortedRawIndices[newIdx];
    const nodeIdx = sortedJointNodes[newIdx];
    const node = json.nodes?.[nodeIdx] || {};

    const parentNode = nodeParentMap.get(nodeIdx);
    parentIndices[newIdx] = (parentNode !== undefined && newIndexByNode.has(parentNode))
      ? newIndexByNode.get(parentNode)
      : INVALID_ID;

    const t = node.translation || [0, 0, 0];
    const r = node.rotation || [0, 0, 0, 1];
    const s = node.scale || [1, 1, 1];
    restPos.set(t, newIdx * 3);
    restRot.set(r, newIdx * 4);
    restScale.set(s, newIdx * 3);
    jointNames[newIdx] = node.name || `joint_${newIdx}`;

    if (rawIBMs) {
      inverseBindMatrices.set(rawIBMs.subarray(oldIdx * 16, oldIdx * 16 + 16), newIdx * 16);
    } else {
      inverseBindMatrices[newIdx * 16 + 0] = 1;
      inverseBindMatrices[newIdx * 16 + 5] = 1;
      inverseBindMatrices[newIdx * 16 + 10] = 1;
      inverseBindMatrices[newIdx * 16 + 15] = 1;
    }
  }

  return {
    name: skinDef.name || `skin_${skinIndex}`,
    boneCount,
    parentIndices,
    restPos,
    restRot,
    restScale,
    inverseBindMatrices,
    jointNames,
    jointNodes: sortedJointNodes,
    oldToNew,
  };
}

/**
 * 解析二进制 `.glb`（glTF 2.0）缓冲
 * @param {ArrayBuffer | ArrayBufferView} buffer
 * @param {{ lazyAnimations?: boolean }} [options]
 */
export function parseGLB(buffer, { lazyAnimations = false } = {}) {
  const bytes = buffer instanceof ArrayBuffer
    ? new Uint8Array(buffer)
    : new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);

  if (bytes.byteLength < 12) {
    throw new Error(`[GLBParser] Buffer too small (${bytes.byteLength} B)`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, true);
  const version = view.getUint32(4, true);
  const totalLength = view.getUint32(8, true);

  if (magic !== GLB_MAGIC) {
    throw new Error(`[GLBParser] Invalid GLB magic: 0x${magic.toString(16)}`);
  }
  if (version !== GLB_VERSION) {
    throw new Error(`[GLBParser] Unsupported glTF version: ${version}`);
  }
  if (totalLength > bytes.byteLength) {
    throw new Error(`[GLBParser] Truncated GLB: header declares ${totalLength} B, got ${bytes.byteLength} B`);
  }

  let json = null;
  let binBytes = null;
  let cursor = 12;

  while (cursor + 8 <= totalLength) {
    const chunkLen = view.getUint32(cursor, true);
    const chunkType = view.getUint32(cursor + 4, true);
    cursor += 8;
    if (cursor + chunkLen > totalLength) {
      throw new Error(`[GLBParser] Chunk out of bounds at offset ${cursor}`);
    }
    if (chunkType === GLB_CHUNK_JSON && !json) {
      json = JSON.parse(textDecoder.decode(bytes.subarray(cursor, cursor + chunkLen)));
    } else if (chunkType === GLB_CHUNK_BIN && !binBytes) {
      binBytes = bytes.subarray(cursor, cursor + chunkLen);
    }
    cursor += chunkLen;
  }

  if (!json) {
    throw new Error('[GLBParser] Missing JSON chunk in GLB');
  }

  // 1. 节点父子映射
  const nodeParentMap = new Map();
  const rawNodes = json.nodes || [];
  for (let i = 0; i < rawNodes.length; i++) {
    const children = rawNodes[i].children;
    if (Array.isArray(children)) {
      for (const childIdx of children) {
        nodeParentMap.set(childIdx, i);
      }
    }
  }

  // 2. 骨架（拓扑排序）
  const skins = (json.skins || []).map((skinDef, idx) =>
    buildTopologicalSkin(json, binBytes, skinDef, idx, nodeParentMap)
  );

  // 建立 meshIndex -> skinIndex 映射（用于自动重排蒙皮图元的 JOINTS_0）
  const meshToSkinMap = new Map();
  for (const node of rawNodes) {
    if (node.mesh !== undefined && node.skin !== undefined && !meshToSkinMap.has(node.mesh)) {
      meshToSkinMap.set(node.mesh, node.skin);
    }
  }

  // 3. 图片资源（内嵌 BIN 切片或外部 URI）
  const images = (json.images || []).map((imgDef, idx) => {
    let imgBytes = null;
    if (imgDef.bufferView !== undefined) {
      const bv = json.bufferViews?.[imgDef.bufferView];
      if (!bv || !binBytes) {
        throw new Error(`[GLBParser] Image ${idx} references invalid bufferView ${imgDef.bufferView}`);
      }
      const off = bv.byteOffset || 0;
      imgBytes = binBytes.subarray(off, off + bv.byteLength);
    }
    return {
      name: imgDef.name || `image_${idx}`,
      mimeType: imgDef.mimeType || 'image/png',
      bytes: imgBytes,
      uri: imgDef.uri || null,
    };
  });

  // 4. 材质（严格对齐 MaterialFormat.md 第 6 节映射表）
  const gltfTextures = json.textures || [];
  const gltfSamplers = json.samplers || [];
  const resolveImageIndex = (texInfo) => {
    if (!texInfo || texInfo.index === undefined) return -1;
    const t = gltfTextures[texInfo.index];
    return t && t.source !== undefined ? t.source : -1;
  };
  const resolveSampler = (texInfo) => {
    if (!texInfo || texInfo.index === undefined) return null;
    const t = gltfTextures[texInfo.index];
    if (!t || t.sampler === undefined) return null;
    return mapSampler(gltfSamplers[t.sampler]);
  };

  const materials = (json.materials || []).map((matDef, idx) => {
    const pbr = matDef.pbrMetallicRoughness || {};
    const emissiveStrength = matDef.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1.0;
    const rawEmissive = matDef.emissiveFactor || [0, 0, 0];
    const uvExt = pbr.baseColorTexture?.extensions?.KHR_texture_transform || null;

    const alphaMode = (matDef.alphaMode || 'OPAQUE').toLowerCase();
    const samplerOptions =
      resolveSampler(pbr.baseColorTexture) ||
      resolveSampler(matDef.normalTexture) ||
      resolveSampler(pbr.metallicRoughnessTexture) ||
      null;

    return {
      name: matDef.name || `material_${idx}`,
      renderState: {
        alphaMode,
        doubleSided: Boolean(matDef.doubleSided),
        castShadow: true,
      },
      params: {
        baseColor: pbr.baseColorFactor ? [...pbr.baseColorFactor] : [1, 1, 1, 1],
        emissive: [
          rawEmissive[0] * emissiveStrength,
          rawEmissive[1] * emissiveStrength,
          rawEmissive[2] * emissiveStrength,
        ],
        metallic: pbr.metallicFactor !== undefined ? pbr.metallicFactor : 1.0,
        roughness: pbr.roughnessFactor !== undefined ? pbr.roughnessFactor : 1.0,
        ao: matDef.occlusionTexture?.strength !== undefined ? matDef.occlusionTexture.strength : 1.0,
        normalScale: matDef.normalTexture?.scale !== undefined ? matDef.normalTexture.scale : 1.0,
        alphaCutoff: matDef.alphaCutoff !== undefined ? matDef.alphaCutoff : 0.5,
        shadingModelId: 0,
        uvTransform: uvExt
          ? {
              offset: uvExt.offset ? [...uvExt.offset] : [0, 0],
              scale: uvExt.scale ? [...uvExt.scale] : [1, 1],
              rotation: uvExt.rotation ?? 0.0,
            }
          : { offset: [0, 0], scale: [1, 1], rotation: 0.0 },
      },
      textureIndices: {
        albedo: resolveImageIndex(pbr.baseColorTexture),
        normal: resolveImageIndex(matDef.normalTexture),
        mr: resolveImageIndex(pbr.metallicRoughnessTexture),
        occlusion: resolveImageIndex(matDef.occlusionTexture),
        emissive: resolveImageIndex(matDef.emissiveTexture),
      },
      samplerOptions,
    };
  });

  // 5. 网格与图元（支持静态与蒙皮）
  const meshes = [];
  for (let mIdx = 0; mIdx < (json.meshes || []).length; mIdx++) {
    const meshDef = json.meshes[mIdx];
    const skinIndex = meshToSkinMap.has(mIdx) ? meshToSkinMap.get(mIdx) : -1;
    const skin = skinIndex >= 0 ? skins[skinIndex] : null;
    const primitives = [];

    for (let pIdx = 0; pIdx < (meshDef.primitives || []).length; pIdx++) {
      const prim = meshDef.primitives[pIdx];
      if (prim.mode !== undefined && prim.mode !== 4) {
        continue; // 仅处理标准 TRIANGLES (4)
      }
      if (prim.attributes?.POSITION === undefined) {
        continue;
      }

      const positions = readAccessor(json, binBytes, prim.attributes.POSITION, 'float32');
      const vertexCount = positions.length / 3;

      let indices;
      if (prim.indices !== undefined) {
        const idxAcc = json.accessors[prim.indices];
        const useU32 = idxAcc.componentType === 5125 || vertexCount > 65535;
        indices = readAccessor(json, binBytes, prim.indices, useU32 ? 'uint32' : 'uint16');
      } else {
        indices = vertexCount > 65535 ? new Uint32Array(vertexCount) : new Uint16Array(vertexCount);
        for (let i = 0; i < vertexCount; i++) indices[i] = i;
      }

      const normals = prim.attributes.NORMAL !== undefined
        ? readAccessor(json, binBytes, prim.attributes.NORMAL, 'float32')
        : computeSmoothNormals(positions, indices);

      const uvs = prim.attributes.TEXCOORD_0 !== undefined
        ? readAccessor(json, binBytes, prim.attributes.TEXCOORD_0, 'float32')
        : new Float32Array(vertexCount * 2);

      const tangents = prim.attributes.TANGENT !== undefined
        ? readAccessor(json, binBytes, prim.attributes.TANGENT, 'float32')
        : null;

      const uv1 = prim.attributes.TEXCOORD_1 !== undefined
        ? readAccessor(json, binBytes, prim.attributes.TEXCOORD_1, 'float32')
        : null;

      const uvBake = prim.attributes.TEXCOORD_2 !== undefined
        ? readAccessor(json, binBytes, prim.attributes.TEXCOORD_2, 'float32')
        : null;

      const color0 = prim.attributes.COLOR_0 !== undefined
        ? readColorAccessor(json, binBytes, prim.attributes.COLOR_0)
        : null;

      const color1 = prim.attributes.COLOR_1 !== undefined
        ? readColorAccessor(json, binBytes, prim.attributes.COLOR_1)
        : null;

      let joints = null;
      let weights = null;
      if (prim.attributes.JOINTS_0 !== undefined && prim.attributes.WEIGHTS_0 !== undefined) {
        joints = readAccessor(json, binBytes, prim.attributes.JOINTS_0, 'uint16');
        weights = readAccessor(json, binBytes, prim.attributes.WEIGHTS_0, 'float32');
        // 若骨架经拓扑重排，同步重映射顶点的 JOINTS_0 下标
        if (skin) {
          for (let i = 0; i < joints.length; i++) {
            const oldJ = joints[i];
            if (oldJ < skin.oldToNew.length) {
              joints[i] = skin.oldToNew[oldJ];
            }
          }
        }
      }

      primitives.push({
        label: `${meshDef.name || `mesh_${mIdx}`}_prim${pIdx}`,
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
        isSkinned: Boolean(joints && weights),
        skinIndex,
        materialIndex: prim.material !== undefined ? prim.material : -1,
        bounds: computeBoundingSphere(positions),
      });
    }

    meshes.push({
      name: meshDef.name || `mesh_${mIdx}`,
      skinIndex,
      primitives,
    });
  }

  // 6. 节点与场景
  const nodes = rawNodes.map((n, idx) => ({
    index: idx,
    name: n.name || `node_${idx}`,
    parentIndex: nodeParentMap.has(idx) ? nodeParentMap.get(idx) : INVALID_ID,
    translation: n.translation ? [...n.translation] : [0, 0, 0],
    rotation: n.rotation ? [...n.rotation] : [0, 0, 0, 1],
    scale: n.scale ? [...n.scale] : [1, 1, 1],
    meshIndex: n.mesh !== undefined ? n.mesh : -1,
    skinIndex: n.skin !== undefined ? n.skin : -1,
    children: n.children ? [...n.children] : [],
  }));

  const scenes = (json.scenes || []).map((s, idx) => ({
    name: s.name || `scene_${idx}`,
    nodes: s.nodes ? [...s.nodes] : [],
  }));

  // 7. 动画轨道（支持按需延迟解码以应对千级动作资产）
  const rawAnimations = json.animations || [];
  const decodeAnimationAt = (aIdx) => {
    const anim = rawAnimations[aIdx];
    if (!anim) return null;
    let duration = 0;
    const channels = [];
    for (const ch of anim.channels || []) {
      const sampler = anim.samplers?.[ch.sampler];
      if (!sampler || ch.target?.node === undefined) continue;
      const times = readAccessor(json, binBytes, sampler.input, 'float32');
      const values = readAccessor(json, binBytes, sampler.output, 'float32');
      if (times.length > 0 && times[times.length - 1] > duration) {
        duration = times[times.length - 1];
      }
      channels.push({
        targetNode: ch.target.node,
        path: ch.target.path, // 'translation' | 'rotation' | 'scale' | 'weights'
        interpolation: sampler.interpolation || 'LINEAR',
        times,
        values,
      });
    }
    return {
      index: aIdx,
      name: anim.name || `anim_${aIdx}`,
      duration,
      channels,
      extras: anim.extras ?? null,
    };
  };

  const decodedAnimCache = new Map();
  const decodeAnimation = (aIdx) => {
    if (decodedAnimCache.has(aIdx)) return decodedAnimCache.get(aIdx);
    const decoded = decodeAnimationAt(aIdx);
    if (decoded) {
      decodedAnimCache.set(aIdx, decoded);
    }
    return decoded;
  };

  const animations = lazyAnimations
    ? rawAnimations.map((anim, aIdx) => ({
        index: aIdx,
        name: anim.name || `anim_${aIdx}`,
        channelCount: anim.channels ? anim.channels.length : 0,
        duration: 0,
        channels: null,
        extras: anim.extras ?? null,
        lazy: true,
        decode: () => decodeAnimation(aIdx),
      }))
    : rawAnimations.map((_, aIdx) => {
        const decoded = decodeAnimationAt(aIdx);
        decodedAnimCache.set(aIdx, decoded);
        return decoded;
      });

  return {
    asset: json.asset || { version: '2.0' },
    extras: json.extras ?? null,
    meshes,
    skins,
    materials,
    images,
    nodes,
    scenes,
    animations,
    decodeAnimation,
  };
}
