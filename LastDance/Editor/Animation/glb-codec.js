/**
 * GLB Codec（Browser + Electron + Node.js 跨端零依赖纯 Uint8Array）：
 * - 严格遵守 glTF 2.0 二进制规范（JSON 块 0x20 4 字节对齐，BIN 块 0x00 4 字节对齐）
 * - 支持解析/编码 GLB、无损提取 Mesh / 纯动画 `.glb`
 * - 支持无损修补 `animations[i].extras`（`patchAnimationExtrasGLB`，BIN 块零重排透传）
 */

const GLB_MAGIC = 0x46546c67; // 'glTF'
const CHUNK_JSON = 0x4e4f534a; // 'JSON'
const CHUNK_BIN = 0x004e4942;  // 'BIN\0'

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8');

function align4(n) {
  return (n + 3) & ~3;
}

function toUint8Array(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  throw new Error('Expected Uint8Array, ArrayBuffer, or TypedArray');
}

function concatUint8Arrays(chunks, totalLength) {
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    out.set(chunks[i], offset);
    offset += chunks[i].byteLength;
  }
  return out;
}

/**
 * 从 Uint8Array / ArrayBuffer / Buffer 解析 GLB
 * @param {Uint8Array | ArrayBuffer} input
 */
export function parseGLBBuffer(input) {
  const buf = toUint8Array(input);
  if (buf.byteLength < 20) {
    throw new Error('GLB buffer too small');
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (view.getUint32(0, true) !== GLB_MAGIC) {
    throw new Error('Invalid GLB magic');
  }
  const version = view.getUint32(4, true);
  if (version !== 2) {
    throw new Error(`Unsupported glTF version: ${version}`);
  }
  const jsonLen = view.getUint32(12, true);
  const jsonType = view.getUint32(16, true);
  if (jsonType !== CHUNK_JSON) {
    throw new Error('First GLB chunk must be JSON');
  }
  const jsonStart = 20;
  const jsonEnd = jsonStart + jsonLen;
  const gltf = JSON.parse(textDecoder.decode(buf.subarray(jsonStart, jsonEnd)));

  let bin = new Uint8Array(0);
  let offset = jsonEnd;
  while (offset + 8 <= buf.byteLength) {
    const chunkLen = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    const dataStart = offset + 8;
    const dataEnd = Math.min(dataStart + chunkLen, buf.byteLength);
    if (chunkType === CHUNK_BIN) {
      bin = buf.subarray(dataStart, dataEnd);
      break;
    }
    offset = dataEnd;
  }

  return {
    gltf,
    bin,
    fileSize: buf.byteLength,
    jsonLen,
    binLen: bin.byteLength,
  };
}

/**
 * 将 `{ gltf, bin }` 编码为标准 glTF 2.0 `.glb` Uint8Array
 * @param {object} gltf
 * @param {Uint8Array | ArrayBuffer | null} binInput
 * @returns {Uint8Array}
 */
export function encodeGLB(gltf, binInput = null) {
  const jsonRaw = textEncoder.encode(JSON.stringify(gltf));
  const jsonPaddedLen = align4(jsonRaw.byteLength);
  const bin = binInput ? toUint8Array(binInput) : null;
  const hasBin = bin && bin.byteLength > 0;
  const binPaddedLen = hasBin ? align4(bin.byteLength) : 0;

  const totalLen = 12 + 8 + jsonPaddedLen + (hasBin ? 8 + binPaddedLen : 0);
  const out = new Uint8Array(totalLen);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);

  // Header
  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, totalLen, true);

  // JSON chunk (0x20 space padding)
  view.setUint32(12, jsonPaddedLen, true);
  view.setUint32(16, CHUNK_JSON, true);
  out.set(jsonRaw, 20);
  for (let i = jsonRaw.byteLength; i < jsonPaddedLen; i++) {
    out[20 + i] = 0x20;
  }

  // BIN chunk (0x00 zero padding)
  if (hasBin) {
    const binChunkOffset = 20 + jsonPaddedLen;
    view.setUint32(binChunkOffset, binPaddedLen, true);
    view.setUint32(binChunkOffset + 4, CHUNK_BIN, true);
    out.set(bin, binChunkOffset + 8);
  }

  return out;
}

/**
 * 无损更新 GLB 中指定动画的 `extras`（例如写入 `extras.rootMotion`），BIN 块原样透传不重排。
 *
 * @param {Uint8Array | ArrayBuffer} inputBytes 原始 `.glb` 字节
 * @param {Map<string | number, object> | Record<string, object>} patches 键为动画名或下标，值为要合入 `anim.extras` 的字段（如 `{ rootMotion: { enabled, mode, rootBone, useGravity } }`）
 * @returns {{ glb: Uint8Array, patchedCount: number }}
 */
export function patchAnimationExtrasGLB(inputBytes, patches) {
  const { gltf, bin } = parseGLBBuffer(inputBytes);
  const anims = gltf.animations || [];
  const entries = patches instanceof Map ? Array.from(patches.entries()) : Object.entries(patches || {});

  let patchedCount = 0;
  for (const [key, patchObj] of entries) {
    if (!patchObj || typeof patchObj !== 'object') continue;
    let target = null;
    if (typeof key === 'number') {
      target = anims[key] ?? null;
    } else {
      target = anims.find((a) => a?.name === key) ?? null;
      if (!target && /^\d+$/.test(String(key))) {
        target = anims[Number(key)] ?? null;
      }
    }
    if (!target) continue;
    const prevExtras = (target.extras && typeof target.extras === 'object') ? target.extras : {};
    target.extras = { ...prevExtras, ...patchObj };
    patchedCount++;
  }

  return {
    glb: encodeGLB(gltf, bin),
    patchedCount,
  };
}

/**
 * 内部辅助：按需复制 bufferViews 与 accessors 并重排为紧凑 4 字节对齐的 BIN 块
 */
class BinaryRepacker {
  constructor(srcGltf, srcBin) {
    this.srcGltf = srcGltf;
    this.srcBin = toUint8Array(srcBin || new Uint8Array(0));
    this.bufferViews = [];
    this.accessors = [];
    this._bvMap = new Map();
    this._accMap = new Map();
    this._chunks = [];
    this._byteLength = 0;
  }

  copyBufferView(oldIdx) {
    if (oldIdx === undefined || oldIdx === null) return undefined;
    const cached = this._bvMap.get(oldIdx);
    if (cached !== undefined) return cached;

    const srcBv = this.srcGltf.bufferViews?.[oldIdx];
    if (!srcBv) return undefined;

    const srcOffset = srcBv.byteOffset ?? 0;
    const srcLen = srcBv.byteLength ?? 0;
    const alignedOffset = align4(this._byteLength);
    if (alignedOffset > this._byteLength) {
      this._chunks.push(new Uint8Array(alignedOffset - this._byteLength));
      this._byteLength = alignedOffset;
    }

    const slice = this.srcBin.subarray(srcOffset, srcOffset + srcLen);
    this._chunks.push(slice);
    this._byteLength += slice.byteLength;

    const newBv = {
      buffer: 0,
      byteOffset: alignedOffset,
      byteLength: slice.byteLength,
    };
    if (srcBv.byteStride !== undefined) newBv.byteStride = srcBv.byteStride;
    if (srcBv.target !== undefined) newBv.target = srcBv.target;
    if (srcBv.name !== undefined) newBv.name = srcBv.name;

    const newIdx = this.bufferViews.length;
    this.bufferViews.push(newBv);
    this._bvMap.set(oldIdx, newIdx);
    return newIdx;
  }

  copyAccessor(oldIdx) {
    if (oldIdx === undefined || oldIdx === null) return undefined;
    const cached = this._accMap.get(oldIdx);
    if (cached !== undefined) return cached;

    const srcAcc = this.srcGltf.accessors?.[oldIdx];
    if (!srcAcc) return undefined;

    const newAcc = { ...srcAcc };
    if (srcAcc.bufferView !== undefined) {
      newAcc.bufferView = this.copyBufferView(srcAcc.bufferView);
    }
    if (srcAcc.sparse) {
      newAcc.sparse = {
        ...srcAcc.sparse,
        indices: {
          ...srcAcc.sparse.indices,
          bufferView: this.copyBufferView(srcAcc.sparse.indices.bufferView),
        },
        values: {
          ...srcAcc.sparse.values,
          bufferView: this.copyBufferView(srcAcc.sparse.values.bufferView),
        },
      };
    }

    const newIdx = this.accessors.length;
    this.accessors.push(newAcc);
    this._accMap.set(oldIdx, newIdx);
    return newIdx;
  }

  buildBin() {
    if (this._chunks.length === 0) return new Uint8Array(0);
    return concatUint8Arrays(this._chunks, this._byteLength);
  }
}

function buildParentMap(nodes) {
  const parentOf = new Int32Array(nodes.length).fill(-1);
  for (let i = 0; i < nodes.length; i++) {
    const ch = nodes[i]?.children;
    if (!ch) continue;
    for (let c = 0; c < ch.length; c++) {
      parentOf[ch[c]] = i;
    }
  }
  return parentOf;
}

/**
 * 计算单条动画时长（秒），无需解码全部轨道，仅读取 sampler input accessor.max[0]
 */
export function getAnimationDuration(gltf, anim) {
  let maxTime = 0;
  for (const s of anim.samplers || []) {
    const acc = gltf.accessors?.[s.input];
    if (acc?.max && typeof acc.max[0] === 'number' && acc.max[0] > maxTime) {
      maxTime = acc.max[0];
    }
  }
  return maxTime;
}

/**
 * 提取纯 Mesh + Skeleton + Material + Texture `.glb`（剔除所有动画）
 */
export function extractMeshGLB(srcGltf, srcBin, { meshIndices = null, extras = null } = {}) {
  const srcNodes = srcGltf.nodes || [];
  const srcMeshes = srcGltf.meshes || [];
  const srcSkins = srcGltf.skins || [];
  const parentOf = buildParentMap(srcNodes);

  const keepMeshSet = new Set();
  if (meshIndices && meshIndices.length > 0) {
    for (const idx of meshIndices) {
      if (idx >= 0 && idx < srcMeshes.length) keepMeshSet.add(idx);
    }
  } else {
    for (let i = 0; i < srcMeshes.length; i++) keepMeshSet.add(i);
  }

  const keepNodeSet = new Set();
  const keepSkinSet = new Set();
  const markAncestors = (nodeIdx) => {
    let cur = nodeIdx;
    while (cur >= 0 && !keepNodeSet.has(cur)) {
      keepNodeSet.add(cur);
      cur = parentOf[cur];
    }
  };

  if (!meshIndices) {
    for (let i = 0; i < srcNodes.length; i++) keepNodeSet.add(i);
    for (let i = 0; i < srcSkins.length; i++) keepSkinSet.add(i);
  } else {
    for (let i = 0; i < srcNodes.length; i++) {
      const n = srcNodes[i];
      if (n.mesh !== undefined && keepMeshSet.has(n.mesh)) {
        markAncestors(i);
        if (n.skin !== undefined) keepSkinSet.add(n.skin);
      }
    }
    for (const sIdx of keepSkinSet) {
      const skin = srcSkins[sIdx];
      if (!skin) continue;
      if (skin.skeleton !== undefined) markAncestors(skin.skeleton);
      for (const j of skin.joints || []) markAncestors(j);
    }
  }

  const keptNodesSorted = Array.from(keepNodeSet).sort((a, b) => a - b);
  const nodeMap = new Map();
  keptNodesSorted.forEach((oldIdx, newIdx) => nodeMap.set(oldIdx, newIdx));

  const keptMeshesSorted = Array.from(keepMeshSet).sort((a, b) => a - b);
  const meshMap = new Map();
  keptMeshesSorted.forEach((oldIdx, newIdx) => meshMap.set(oldIdx, newIdx));

  const keptSkinsSorted = Array.from(keepSkinSet).sort((a, b) => a - b);
  const skinMap = new Map();
  keptSkinsSorted.forEach((oldIdx, newIdx) => skinMap.set(oldIdx, newIdx));

  const repacker = new BinaryRepacker(srcGltf, srcBin);

  const matMap = new Map();
  const texMap = new Map();
  const imgMap = new Map();
  const smpMap = new Map();
  const outMaterials = [];
  const outTextures = [];
  const outImages = [];
  const outSamplers = [];

  const copySampler = (oldIdx) => {
    if (oldIdx === undefined || oldIdx === null) return undefined;
    if (smpMap.has(oldIdx)) return smpMap.get(oldIdx);
    const s = srcGltf.samplers?.[oldIdx];
    if (!s) return undefined;
    const newIdx = outSamplers.length;
    outSamplers.push({ ...s });
    smpMap.set(oldIdx, newIdx);
    return newIdx;
  };

  const copyImage = (oldIdx) => {
    if (oldIdx === undefined || oldIdx === null) return undefined;
    if (imgMap.has(oldIdx)) return imgMap.get(oldIdx);
    const img = srcGltf.images?.[oldIdx];
    if (!img) return undefined;
    const newImg = { ...img };
    if (img.bufferView !== undefined) {
      newImg.bufferView = repacker.copyBufferView(img.bufferView);
    }
    const newIdx = outImages.length;
    outImages.push(newImg);
    imgMap.set(oldIdx, newIdx);
    return newIdx;
  };

  const copyTexture = (oldIdx) => {
    if (oldIdx === undefined || oldIdx === null) return undefined;
    if (texMap.has(oldIdx)) return texMap.get(oldIdx);
    const tex = srcGltf.textures?.[oldIdx];
    if (!tex) return undefined;
    const newTex = { ...tex };
    if (tex.source !== undefined) newTex.source = copyImage(tex.source);
    if (tex.sampler !== undefined) newTex.sampler = copySampler(tex.sampler);
    const newIdx = outTextures.length;
    outTextures.push(newTex);
    texMap.set(oldIdx, newIdx);
    return newIdx;
  };

  const remapTexInfo = (info) => {
    if (!info || info.index === undefined) return info;
    return { ...info, index: copyTexture(info.index) };
  };

  const copyMaterial = (oldIdx) => {
    if (oldIdx === undefined || oldIdx === null) return undefined;
    if (matMap.has(oldIdx)) return matMap.get(oldIdx);
    const m = srcGltf.materials?.[oldIdx];
    if (!m) return undefined;
    const newMat = { ...m };
    if (m.pbrMetallicRoughness) {
      const pbr = { ...m.pbrMetallicRoughness };
      if (pbr.baseColorTexture) pbr.baseColorTexture = remapTexInfo(pbr.baseColorTexture);
      if (pbr.metallicRoughnessTexture) pbr.metallicRoughnessTexture = remapTexInfo(pbr.metallicRoughnessTexture);
      newMat.pbrMetallicRoughness = pbr;
    }
    if (m.normalTexture) newMat.normalTexture = remapTexInfo(m.normalTexture);
    if (m.occlusionTexture) newMat.occlusionTexture = remapTexInfo(m.occlusionTexture);
    if (m.emissiveTexture) newMat.emissiveTexture = remapTexInfo(m.emissiveTexture);
    const newIdx = outMaterials.length;
    outMaterials.push(newMat);
    matMap.set(oldIdx, newIdx);
    return newIdx;
  };

  const outMeshes = keptMeshesSorted.map((oldMeshIdx) => {
    const srcM = srcMeshes[oldMeshIdx];
    const newM = { ...srcM };
    newM.primitives = (srcM.primitives || []).map((prim) => {
      const newPrim = { ...prim };
      const newAttrs = {};
      for (const [k, accIdx] of Object.entries(prim.attributes || {})) {
        newAttrs[k] = repacker.copyAccessor(accIdx);
      }
      newPrim.attributes = newAttrs;
      if (prim.indices !== undefined) newPrim.indices = repacker.copyAccessor(prim.indices);
      if (prim.material !== undefined) newPrim.material = copyMaterial(prim.material);
      if (Array.isArray(prim.targets)) {
        newPrim.targets = prim.targets.map((tgt) => {
          const nt = {};
          for (const [k, accIdx] of Object.entries(tgt)) {
            nt[k] = repacker.copyAccessor(accIdx);
          }
          return nt;
        });
      }
      return newPrim;
    });
    return newM;
  });

  const outSkins = keptSkinsSorted.map((oldSkinIdx) => {
    const srcS = srcSkins[oldSkinIdx];
    const newS = { ...srcS };
    if (srcS.inverseBindMatrices !== undefined) {
      newS.inverseBindMatrices = repacker.copyAccessor(srcS.inverseBindMatrices);
    }
    if (srcS.skeleton !== undefined && nodeMap.has(srcS.skeleton)) {
      newS.skeleton = nodeMap.get(srcS.skeleton);
    } else {
      delete newS.skeleton;
    }
    newS.joints = (srcS.joints || []).map((j) => nodeMap.get(j)).filter((j) => j !== undefined);
    return newS;
  });

  const outNodes = keptNodesSorted.map((oldNodeIdx) => {
    const srcN = srcNodes[oldNodeIdx];
    const newN = { ...srcN };
    if (Array.isArray(srcN.children)) {
      const mapped = srcN.children.map((c) => nodeMap.get(c)).filter((c) => c !== undefined);
      if (mapped.length > 0) newN.children = mapped;
      else delete newN.children;
    }
    if (srcN.mesh !== undefined && meshMap.has(srcN.mesh)) {
      newN.mesh = meshMap.get(srcN.mesh);
    } else {
      delete newN.mesh;
    }
    if (srcN.skin !== undefined && skinMap.has(srcN.skin)) {
      newN.skin = skinMap.get(srcN.skin);
    } else {
      delete newN.skin;
    }
    return newN;
  });

  const rootNodes = [];
  for (const oldIdx of keptNodesSorted) {
    if (parentOf[oldIdx] < 0 || !keepNodeSet.has(parentOf[oldIdx])) {
      rootNodes.push(nodeMap.get(oldIdx));
    }
  }

  const bin = repacker.buildBin();
  const outGltf = {
    asset: {
      ...(srcGltf.asset || {}),
      version: '2.0',
      generator: 'LastDance AnimationEditor',
    },
    scene: 0,
    scenes: [{ name: srcGltf.scenes?.[srcGltf.scene ?? 0]?.name || 'Scene', nodes: rootNodes }],
    nodes: outNodes,
  };
  if (outMeshes.length > 0) outGltf.meshes = outMeshes;
  if (outSkins.length > 0) outGltf.skins = outSkins;
  if (outMaterials.length > 0) outGltf.materials = outMaterials;
  if (outTextures.length > 0) outGltf.textures = outTextures;
  if (outImages.length > 0) outGltf.images = outImages;
  if (outSamplers.length > 0) outGltf.samplers = outSamplers;
  if (repacker.accessors.length > 0) outGltf.accessors = repacker.accessors;
  if (repacker.bufferViews.length > 0) outGltf.bufferViews = repacker.bufferViews;
  if (bin.byteLength > 0) outGltf.buffers = [{ byteLength: bin.byteLength }];
  if (srcGltf.extensionsUsed) outGltf.extensionsUsed = srcGltf.extensionsUsed;
  if (srcGltf.extensionsRequired) outGltf.extensionsRequired = srcGltf.extensionsRequired;
  if (srcGltf.extras || extras) {
    outGltf.extras = {
      ...(srcGltf.extras && typeof srcGltf.extras === 'object' ? srcGltf.extras : {}),
      ...(extras && typeof extras === 'object' ? extras : {}),
    };
  }

  const glb = encodeGLB(outGltf, bin);
  return {
    glb,
    stats: {
      nodes: outNodes.length,
      meshes: outMeshes.length,
      skins: outSkins.length,
      materials: outMaterials.length,
      images: outImages.length,
      accessors: repacker.accessors.length,
      bufferViews: repacker.bufferViews.length,
      byteLength: glb.byteLength,
    },
  };
}

/**
 * 提取纯动画 `.glb`（不含 Mesh/材质/贴图，保留目标骨骼节点名、层级与 `animation.extras`）
 */
export function extractAnimationsGLB(srcGltf, srcBin, animIndices) {
  const srcNodes = srcGltf.nodes || [];
  const srcAnims = srcGltf.animations || [];
  const parentOf = buildParentMap(srcNodes);

  const validIndices = animIndices.filter((idx) => idx >= 0 && idx < srcAnims.length);
  const keepNodeSet = new Set();

  const markAncestors = (nodeIdx) => {
    let cur = nodeIdx;
    while (cur >= 0 && !keepNodeSet.has(cur)) {
      keepNodeSet.add(cur);
      cur = parentOf[cur];
    }
  };

  for (const aIdx of validIndices) {
    const anim = srcAnims[aIdx];
    for (const ch of anim.channels || []) {
      if (ch.target?.node !== undefined) {
        markAncestors(ch.target.node);
      }
    }
  }

  const keptNodesSorted = Array.from(keepNodeSet).sort((a, b) => a - b);
  const nodeMap = new Map();
  keptNodesSorted.forEach((oldIdx, newIdx) => nodeMap.set(oldIdx, newIdx));

  const repacker = new BinaryRepacker(srcGltf, srcBin);

  const outNodes = keptNodesSorted.map((oldNodeIdx) => {
    const srcN = srcNodes[oldNodeIdx];
    const newN = {};
    if (srcN.name !== undefined) newN.name = srcN.name;
    if (srcN.translation !== undefined) newN.translation = srcN.translation;
    if (srcN.rotation !== undefined) newN.rotation = srcN.rotation;
    if (srcN.scale !== undefined) newN.scale = srcN.scale;
    if (srcN.matrix !== undefined) newN.matrix = srcN.matrix;
    if (Array.isArray(srcN.children)) {
      const mapped = srcN.children.map((c) => nodeMap.get(c)).filter((c) => c !== undefined);
      if (mapped.length > 0) newN.children = mapped;
    }
    return newN;
  });

  const clips = [];
  const outAnimations = validIndices.map((aIdx, outIdx) => {
    const srcA = srcAnims[aIdx];
    const newSamplers = (srcA.samplers || []).map((s) => ({
      input: repacker.copyAccessor(s.input),
      interpolation: s.interpolation || 'LINEAR',
      output: repacker.copyAccessor(s.output),
    }));
    const newChannels = [];
    for (const ch of srcA.channels || []) {
      if (ch.target?.node === undefined || !nodeMap.has(ch.target.node)) continue;
      newChannels.push({
        sampler: ch.sampler,
        target: {
          node: nodeMap.get(ch.target.node),
          path: ch.target.path,
        },
      });
    }
    const name = srcA.name || `anim_${aIdx}`;
    clips.push({
      name,
      index: outIdx,
      sourceIndex: aIdx,
      duration: Number(getAnimationDuration(srcGltf, srcA).toFixed(4)),
      channels: newChannels.length,
    });
    const outAnim = {
      name,
      samplers: newSamplers,
      channels: newChannels,
    };
    if (srcA.extras !== undefined) {
      outAnim.extras = JSON.parse(JSON.stringify(srcA.extras));
    }
    return outAnim;
  });

  const rootNodes = [];
  for (const oldIdx of keptNodesSorted) {
    if (parentOf[oldIdx] < 0 || !keepNodeSet.has(parentOf[oldIdx])) {
      rootNodes.push(nodeMap.get(oldIdx));
    }
  }

  const bin = repacker.buildBin();
  const outGltf = {
    asset: {
      version: '2.0',
      generator: 'LastDance AnimationEditor',
    },
    scene: 0,
    scenes: [{ name: 'Animations', nodes: rootNodes }],
    nodes: outNodes,
    animations: outAnimations,
  };
  if (repacker.accessors.length > 0) outGltf.accessors = repacker.accessors;
  if (repacker.bufferViews.length > 0) outGltf.bufferViews = repacker.bufferViews;
  if (bin.byteLength > 0) outGltf.buffers = [{ byteLength: bin.byteLength }];

  const glb = encodeGLB(outGltf, bin);
  return {
    glb,
    clips,
    stats: {
      animations: outAnimations.length,
      nodes: outNodes.length,
      accessors: repacker.accessors.length,
      bufferViews: repacker.bufferViews.length,
      byteLength: glb.byteLength,
    },
  };
}

export function compilePattern(pattern) {
  if (pattern.startsWith('/') && pattern.lastIndexOf('/') > 0) {
    const last = pattern.lastIndexOf('/');
    const rx = new RegExp(pattern.slice(1, last), pattern.slice(last + 1));
    return (text) => rx.test(text);
  }
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  const rx = new RegExp(`^${escaped}$`, 'i');
  return (text) => rx.test(text);
}

export function parseIndexList(expr, maxLen) {
  const result = [];
  const seen = new Set();
  for (const part of expr.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (trimmed.includes('-')) {
      const [aStr, bStr] = trimmed.split('-');
      const a = Math.max(0, Number.parseInt(aStr, 10));
      const b = Math.min(maxLen - 1, Number.parseInt(bStr, 10));
      if (Number.isFinite(a) && Number.isFinite(b)) {
        for (let i = a; i <= b; i++) {
          if (!seen.has(i)) { seen.add(i); result.push(i); }
        }
      }
    } else {
      const idx = Number.parseInt(trimmed, 10);
      if (Number.isFinite(idx) && idx >= 0 && idx < maxLen && !seen.has(idx)) {
        seen.add(idx);
        result.push(idx);
      }
    }
  }
  return result;
}

export function sanitizeFileName(name) {
  return String(name || 'unnamed')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'unnamed';
}

export function getAnimPrefix(animName) {
  const clean = String(animName || '').trim();
  const idx = clean.indexOf('_');
  return idx > 0 ? clean.slice(0, idx) : clean || 'misc';
}
