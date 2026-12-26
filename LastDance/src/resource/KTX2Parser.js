/**
 * KTX2Parser：零依赖纯 JS 的 Khronos KTX 2.0 贴图容器解析器。
 *
 * 设计要点：
 * - 固定 80 B Header + `levelCount * 24 B` Level Index
 * - 支持直接基于 VFS `FileHandle.readRange()` 仅读取头与索引表，再按 Mip 级别按需流式读取像素块
 * - 支持原生 ASTC（4x4/6x6/8x8/10x10，UNORM/SRGB）与未压缩 RGBA8/RGBA16F
 */

export const KTX2_HEADER_BYTE_SIZE = 80;
export const KTX2_LEVEL_INDEX_ENTRY_SIZE = 24;

export const KTX2_MAGIC = new Uint8Array([
  0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a,
]);

export const KTX2_SUPERCOMPRESSION = {
  NONE: 0,
  BASIS_LZ: 1,
  ZSTANDARD: 2,
  ZLIB: 3,
};

/**
 * VkFormat -> WebGPU GPUTextureFormat 与块参数映射表
 */
export const VK_FORMAT_TABLE = Object.freeze({
  // Uncompressed formats
  9:   { vkFormat: 9,   gpuFormat: 'r8unorm',             blockWidth: 1,  blockHeight: 1,  bytesPerBlock: 1,  isSRGB: false, isASTC: false, isBC: false },
  37:  { vkFormat: 37,  gpuFormat: 'rgba8unorm',          blockWidth: 1,  blockHeight: 1,  bytesPerBlock: 4,  isSRGB: false, isASTC: false, isBC: false },
  41:  { vkFormat: 41,  gpuFormat: 'rgba8uint',           blockWidth: 1,  blockHeight: 1,  bytesPerBlock: 4,  isSRGB: false, isASTC: false, isBC: false },
  43:  { vkFormat: 43,  gpuFormat: 'rgba8unorm-srgb',     blockWidth: 1,  blockHeight: 1,  bytesPerBlock: 4,  isSRGB: true,  isASTC: false, isBC: false },
  70:  { vkFormat: 70,  gpuFormat: 'r16unorm',            blockWidth: 1,  blockHeight: 1,  bytesPerBlock: 2,  isSRGB: false, isASTC: false, isBC: false },
  74:  { vkFormat: 74,  gpuFormat: 'r16uint',             blockWidth: 1,  blockHeight: 1,  bytesPerBlock: 2,  isSRGB: false, isASTC: false, isBC: false },
  76:  { vkFormat: 76,  gpuFormat: 'r16float',            blockWidth: 1,  blockHeight: 1,  bytesPerBlock: 2,  isSRGB: false, isASTC: false, isBC: false },
  97:  { vkFormat: 97,  gpuFormat: 'rgba16float',         blockWidth: 1,  blockHeight: 1,  bytesPerBlock: 8,  isSRGB: false, isASTC: false, isBC: false },
  // BCn compressed formats (texture-compression-bc)
  131: { vkFormat: 131, gpuFormat: 'bc1-rgba-unorm',      blockWidth: 4,  blockHeight: 4,  bytesPerBlock: 8,  isSRGB: false, isASTC: false, isBC: true },
  132: { vkFormat: 132, gpuFormat: 'bc1-rgba-unorm-srgb', blockWidth: 4,  blockHeight: 4,  bytesPerBlock: 8,  isSRGB: true,  isASTC: false, isBC: true },
  133: { vkFormat: 133, gpuFormat: 'bc1-rgba-unorm',      blockWidth: 4,  blockHeight: 4,  bytesPerBlock: 8,  isSRGB: false, isASTC: false, isBC: true },
  134: { vkFormat: 134, gpuFormat: 'bc1-rgba-unorm-srgb', blockWidth: 4,  blockHeight: 4,  bytesPerBlock: 8,  isSRGB: true,  isASTC: false, isBC: true },
  135: { vkFormat: 135, gpuFormat: 'bc2-rgba-unorm',      blockWidth: 4,  blockHeight: 4,  bytesPerBlock: 16, isSRGB: false, isASTC: false, isBC: true },
  136: { vkFormat: 136, gpuFormat: 'bc2-rgba-unorm-srgb', blockWidth: 4,  blockHeight: 4,  bytesPerBlock: 16, isSRGB: true,  isASTC: false, isBC: true },
  137: { vkFormat: 137, gpuFormat: 'bc3-rgba-unorm',      blockWidth: 4,  blockHeight: 4,  bytesPerBlock: 16, isSRGB: false, isASTC: false, isBC: true },
  138: { vkFormat: 138, gpuFormat: 'bc3-rgba-unorm-srgb', blockWidth: 4,  blockHeight: 4,  bytesPerBlock: 16, isSRGB: true,  isASTC: false, isBC: true },
  139: { vkFormat: 139, gpuFormat: 'bc4-r-unorm',         blockWidth: 4,  blockHeight: 4,  bytesPerBlock: 8,  isSRGB: false, isASTC: false, isBC: true },
  140: { vkFormat: 140, gpuFormat: 'bc4-r-snorm',         blockWidth: 4,  blockHeight: 4,  bytesPerBlock: 8,  isSRGB: false, isASTC: false, isBC: true },
  141: { vkFormat: 141, gpuFormat: 'bc5-rg-unorm',        blockWidth: 4,  blockHeight: 4,  bytesPerBlock: 16, isSRGB: false, isASTC: false, isBC: true },
  142: { vkFormat: 142, gpuFormat: 'bc5-rg-snorm',        blockWidth: 4,  blockHeight: 4,  bytesPerBlock: 16, isSRGB: false, isASTC: false, isBC: true },
  143: { vkFormat: 143, gpuFormat: 'bc6h-rgb-ufloat',     blockWidth: 4,  blockHeight: 4,  bytesPerBlock: 16, isSRGB: false, isASTC: false, isBC: true },
  144: { vkFormat: 144, gpuFormat: 'bc6h-rgb-float',      blockWidth: 4,  blockHeight: 4,  bytesPerBlock: 16, isSRGB: false, isASTC: false, isBC: true },
  145: { vkFormat: 145, gpuFormat: 'bc7-rgba-unorm',      blockWidth: 4,  blockHeight: 4,  bytesPerBlock: 16, isSRGB: false, isASTC: false, isBC: true },
  146: { vkFormat: 146, gpuFormat: 'bc7-rgba-unorm-srgb', blockWidth: 4,  blockHeight: 4,  bytesPerBlock: 16, isSRGB: true,  isASTC: false, isBC: true },
  // ASTC compressed formats (texture-compression-astc)
  157: { vkFormat: 157, gpuFormat: 'astc-4x4-unorm',      blockWidth: 4,  blockHeight: 4,  bytesPerBlock: 16, isSRGB: false, isASTC: true,  isBC: false },
  158: { vkFormat: 158, gpuFormat: 'astc-4x4-unorm-srgb', blockWidth: 4,  blockHeight: 4,  bytesPerBlock: 16, isSRGB: true,  isASTC: true,  isBC: false },
  159: { vkFormat: 159, gpuFormat: 'astc-5x4-unorm',      blockWidth: 5,  blockHeight: 4,  bytesPerBlock: 16, isSRGB: false, isASTC: true,  isBC: false },
  160: { vkFormat: 160, gpuFormat: 'astc-5x4-unorm-srgb', blockWidth: 5,  blockHeight: 4,  bytesPerBlock: 16, isSRGB: true,  isASTC: true,  isBC: false },
  161: { vkFormat: 161, gpuFormat: 'astc-5x5-unorm',      blockWidth: 5,  blockHeight: 5,  bytesPerBlock: 16, isSRGB: false, isASTC: true,  isBC: false },
  162: { vkFormat: 162, gpuFormat: 'astc-5x5-unorm-srgb', blockWidth: 5,  blockHeight: 5,  bytesPerBlock: 16, isSRGB: true,  isASTC: true,  isBC: false },
  163: { vkFormat: 163, gpuFormat: 'astc-6x5-unorm',      blockWidth: 6,  blockHeight: 5,  bytesPerBlock: 16, isSRGB: false, isASTC: true,  isBC: false },
  164: { vkFormat: 164, gpuFormat: 'astc-6x5-unorm-srgb', blockWidth: 6,  blockHeight: 5,  bytesPerBlock: 16, isSRGB: true,  isASTC: true,  isBC: false },
  165: { vkFormat: 165, gpuFormat: 'astc-6x6-unorm',      blockWidth: 6,  blockHeight: 6,  bytesPerBlock: 16, isSRGB: false, isASTC: true,  isBC: false },
  166: { vkFormat: 166, gpuFormat: 'astc-6x6-unorm-srgb', blockWidth: 6,  blockHeight: 6,  bytesPerBlock: 16, isSRGB: true,  isASTC: true,  isBC: false },
  167: { vkFormat: 167, gpuFormat: 'astc-8x5-unorm',      blockWidth: 8,  blockHeight: 5,  bytesPerBlock: 16, isSRGB: false, isASTC: true,  isBC: false },
  168: { vkFormat: 168, gpuFormat: 'astc-8x5-unorm-srgb', blockWidth: 8,  blockHeight: 5,  bytesPerBlock: 16, isSRGB: true,  isASTC: true,  isBC: false },
  169: { vkFormat: 169, gpuFormat: 'astc-8x6-unorm',      blockWidth: 8,  blockHeight: 6,  bytesPerBlock: 16, isSRGB: false, isASTC: true,  isBC: false },
  170: { vkFormat: 170, gpuFormat: 'astc-8x6-unorm-srgb', blockWidth: 8,  blockHeight: 6,  bytesPerBlock: 16, isSRGB: true,  isASTC: true,  isBC: false },
  171: { vkFormat: 171, gpuFormat: 'astc-8x8-unorm',      blockWidth: 8,  blockHeight: 8,  bytesPerBlock: 16, isSRGB: false, isASTC: true,  isBC: false },
  172: { vkFormat: 172, gpuFormat: 'astc-8x8-unorm-srgb', blockWidth: 8,  blockHeight: 8,  bytesPerBlock: 16, isSRGB: true,  isASTC: true,  isBC: false },
  173: { vkFormat: 173, gpuFormat: 'astc-10x5-unorm',     blockWidth: 10, blockHeight: 5,  bytesPerBlock: 16, isSRGB: false, isASTC: true,  isBC: false },
  174: { vkFormat: 174, gpuFormat: 'astc-10x5-unorm-srgb',blockWidth: 10, blockHeight: 5,  bytesPerBlock: 16, isSRGB: true,  isASTC: true,  isBC: false },
  175: { vkFormat: 175, gpuFormat: 'astc-10x6-unorm',     blockWidth: 10, blockHeight: 6,  bytesPerBlock: 16, isSRGB: false, isASTC: true,  isBC: false },
  176: { vkFormat: 176, gpuFormat: 'astc-10x6-unorm-srgb',blockWidth: 10, blockHeight: 6,  bytesPerBlock: 16, isSRGB: true,  isASTC: true,  isBC: false },
  177: { vkFormat: 177, gpuFormat: 'astc-10x8-unorm',     blockWidth: 10, blockHeight: 8,  bytesPerBlock: 16, isSRGB: false, isASTC: true,  isBC: false },
  178: { vkFormat: 178, gpuFormat: 'astc-10x8-unorm-srgb',blockWidth: 10, blockHeight: 8,  bytesPerBlock: 16, isSRGB: true,  isASTC: true,  isBC: false },
  179: { vkFormat: 179, gpuFormat: 'astc-10x10-unorm',    blockWidth: 10, blockHeight: 10, bytesPerBlock: 16, isSRGB: false, isASTC: true,  isBC: false },
  180: { vkFormat: 180, gpuFormat: 'astc-10x10-unorm-srgb',blockWidth: 10,blockHeight: 10, bytesPerBlock: 16, isSRGB: true,  isASTC: true,  isBC: false },
  181: { vkFormat: 181, gpuFormat: 'astc-12x10-unorm',    blockWidth: 12, blockHeight: 10, bytesPerBlock: 16, isSRGB: false, isASTC: true,  isBC: false },
  182: { vkFormat: 182, gpuFormat: 'astc-12x10-unorm-srgb',blockWidth: 12,blockHeight: 10, bytesPerBlock: 16, isSRGB: true,  isASTC: true,  isBC: false },
  183: { vkFormat: 183, gpuFormat: 'astc-12x12-unorm',    blockWidth: 12, blockHeight: 12, bytesPerBlock: 16, isSRGB: false, isASTC: true,  isBC: false },
  184: { vkFormat: 184, gpuFormat: 'astc-12x12-unorm-srgb',blockWidth: 12,blockHeight: 12, bytesPerBlock: 16, isSRGB: true,  isASTC: true,  isBC: false },
});

function readUint64LE(view, byteOffset) {
  const lo = view.getUint32(byteOffset, true);
  const hi = view.getUint32(byteOffset + 4, true);
  return hi * 4294967296 + lo;
}

/**
 * 校验并解析 80 字节 KTX2 固定文件头
 * @param {ArrayBuffer | ArrayBufferView} headerData
 */
export function parseKTX2FixedHeader(headerData) {
  const bytes = headerData instanceof ArrayBuffer
    ? new Uint8Array(headerData)
    : new Uint8Array(headerData.buffer, headerData.byteOffset, headerData.byteLength);

  if (bytes.byteLength < KTX2_HEADER_BYTE_SIZE) {
    throw new Error(`[KTX2Parser] Header truncated: expected >= ${KTX2_HEADER_BYTE_SIZE} B, got ${bytes.byteLength} B`);
  }

  for (let i = 0; i < KTX2_MAGIC.length; i++) {
    if (bytes[i] !== KTX2_MAGIC[i]) {
      throw new Error('[KTX2Parser] Invalid KTX2 magic identifier');
    }
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const vkFormat = view.getUint32(12, true);
  const typeSize = view.getUint32(16, true);
  const pixelWidth = view.getUint32(20, true);
  const pixelHeight = Math.max(1, view.getUint32(24, true));
  const pixelDepth = view.getUint32(28, true);
  const layerCount = view.getUint32(32, true);
  const faceCount = Math.max(1, view.getUint32(36, true));
  const rawLevelCount = view.getUint32(40, true);
  const levelCount = Math.max(1, rawLevelCount);
  const supercompressionScheme = view.getUint32(44, true);

  const dfdByteOffset = view.getUint32(48, true);
  const dfdByteLength = view.getUint32(52, true);
  const kvdByteOffset = view.getUint32(56, true);
  const kvdByteLength = view.getUint32(60, true);
  const sgdByteOffset = readUint64LE(view, 64);
  const sgdByteLength = readUint64LE(view, 72);

  const formatInfo = VK_FORMAT_TABLE[vkFormat] || null;
  if (!formatInfo) {
    throw new Error(`[KTX2Parser] Unsupported vkFormat: ${vkFormat}`);
  }
  if (supercompressionScheme !== KTX2_SUPERCOMPRESSION.NONE) {
    throw new Error(`[KTX2Parser] Unsupported supercompressionScheme: ${supercompressionScheme} (only NONE=0 is supported)`);
  }
  if (pixelWidth === 0) {
    throw new Error('[KTX2Parser] Invalid pixelWidth: 0');
  }

  return {
    vkFormat,
    formatInfo,
    typeSize,
    width: pixelWidth,
    height: pixelHeight,
    depth: pixelDepth,
    layerCount,
    faceCount,
    levelCount,
    rawLevelCount,
    supercompressionScheme,
    dfdByteOffset,
    dfdByteLength,
    kvdByteOffset,
    kvdByteLength,
    sgdByteOffset,
    sgdByteLength,
    levels: [],
  };
}

/**
 * 解析紧跟在 80 B Header 之后的 Level Index 表
 * @param {ReturnType<typeof parseKTX2FixedHeader>} header
 * @param {ArrayBuffer | ArrayBufferView} indexData
 */
export function parseKTX2LevelIndex(header, indexData) {
  const bytes = indexData instanceof ArrayBuffer
    ? new Uint8Array(indexData)
    : new Uint8Array(indexData.buffer, indexData.byteOffset, indexData.byteLength);
  const expectedBytes = header.levelCount * KTX2_LEVEL_INDEX_ENTRY_SIZE;
  if (bytes.byteLength < expectedBytes) {
    throw new Error(`[KTX2Parser] Level index truncated: expected ${expectedBytes} B, got ${bytes.byteLength} B`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const { blockWidth, blockHeight, bytesPerBlock } = header.formatInfo;
  const levels = new Array(header.levelCount);

  for (let i = 0; i < header.levelCount; i++) {
    const base = i * KTX2_LEVEL_INDEX_ENTRY_SIZE;
    const byteOffset = readUint64LE(view, base);
    const byteLength = readUint64LE(view, base + 8);
    const uncompressedByteLength = readUint64LE(view, base + 16);

    const width = Math.max(1, header.width >> i);
    const height = Math.max(1, header.height >> i);
    const blocksX = Math.ceil(width / blockWidth);
    const blocksY = Math.ceil(height / blockHeight);

    levels[i] = {
      level: i,
      width,
      height,
      copyWidth: blocksX * blockWidth,
      copyHeight: blocksY * blockHeight,
      bytesPerRow: blocksX * bytesPerBlock,
      rowsPerImage: blocksY,
      byteOffset,
      byteLength,
      uncompressedByteLength,
    };
  }

  header.levels = levels;
  return header;
}

/**
 * 从完整内存 ArrayBuffer 解析 KTX2 Header 与 Level Index
 * @param {ArrayBuffer | ArrayBufferView} buffer
 */
export function parseKTX2Header(buffer) {
  const bytes = buffer instanceof ArrayBuffer
    ? new Uint8Array(buffer)
    : new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const header = parseKTX2FixedHeader(bytes);
  const indexSlice = bytes.subarray(
    KTX2_HEADER_BYTE_SIZE,
    KTX2_HEADER_BYTE_SIZE + header.levelCount * KTX2_LEVEL_INDEX_ENTRY_SIZE
  );
  return parseKTX2LevelIndex(header, indexSlice);
}

/**
 * 通过 VFS FileHandle.readRange 仅读取 Header + Level Index（不拉取像素负载）
 * @param {import('./VirtualFileSystem.js').FileHandle} fileHandle
 */
export async function readKTX2HeaderFromHandle(fileHandle) {
  const headerBuf = await fileHandle.readRange(0, KTX2_HEADER_BYTE_SIZE);
  const header = parseKTX2FixedHeader(headerBuf);
  const indexBytes = header.levelCount * KTX2_LEVEL_INDEX_ENTRY_SIZE;
  const indexBuf = await fileHandle.readRange(KTX2_HEADER_BYTE_SIZE, indexBytes);
  return parseKTX2LevelIndex(header, indexBuf);
}

/**
 * 通过 VFS FileHandle.readRange 按需读取指定 Mip 级别的像素数据
 * @param {import('./VirtualFileSystem.js').FileHandle} fileHandle
 * @param {ReturnType<typeof parseKTX2Header>} header
 * @param {number} levelIndex
 */
export async function readKTX2LevelData(fileHandle, header, levelIndex) {
  const level = header.levels[levelIndex];
  if (!level) {
    throw new Error(`[KTX2Parser] Invalid mip level ${levelIndex} (levelCount=${header.levelCount})`);
  }
  return fileHandle.readRange(level.byteOffset, level.byteLength);
}

// Values may be binary. Decode only keys and the engine's own JSON value.
export const STREAMING_KEY = 'OWGE.streaming';

export function readKTX2Metadata(input, header = parseKTX2Header(input)) {
  const bytes = input instanceof ArrayBuffer ? new Uint8Array(input)
    : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  const result = new Map();
  if (!header.kvdByteLength) return result;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const decoder = new TextDecoder('utf-8', {fatal:true});
  let p = header.kvdByteOffset;
  const end = p + header.kvdByteLength;
  if (p % 4 || p < Math.max(80 + 24*header.levelCount, header.dfdByteOffset+header.dfdByteLength)
      || end > bytes.length || header.levels.some(l => l.byteOffset < end)) {
    throw Error('Invalid KTX2 KVD bounds');
  }
  while (p < end) {
    if (end-p < 4) throw Error('Truncated KTX2 KVD length');
    const length = view.getUint32(p,true);
    p += 4;
    const next = p + Math.ceil(length/4)*4;
    if (!length || next > end) throw Error('Truncated KTX2 KVD record');
    const record = bytes.subarray(p,p+length);
    const split = record.indexOf(0);
    if (split < 1) throw Error('Invalid KTX2 KVD key');
    const key = decoder.decode(record.subarray(0,split));
    if (result.has(key)) throw Error('Duplicate KTX2 KVD key: '+key);
    result.set(key,record.subarray(split+1));
    p = next;
  }
  return result;
}

// Expand the authoritative KVD into a runtime chain, including the implicit base.
export function readTextureGroups(input, path, header = parseKTX2Header(input)) {
  const raw = readKTX2Metadata(input,header).get(STREAMING_KEY);
  if (!raw) return null;
  const doc = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));
  const {version,width,height,baseMip,groups} = doc;
  const valid = n => Number.isInteger(n) && n > 0 && n <= 32768;
  if (version !== 1 || !valid(width) || !valid(height) || !valid(baseMip) ||
      baseMip + header.levelCount !== Math.floor(Math.log2(Math.max(width,height)))+1 ||
      Math.max(1,width >> baseMip) !== header.width || Math.max(1,height >> baseMip) !== header.height ||
      !Array.isArray(groups) || !groups.length || groups.length > baseMip) {
    throw Error('Invalid OWGE.streaming header: '+path);
  }
  const dir = path.slice(0,path.lastIndexOf('/')+1);
  const seen = new Set([path]);
  const chain = [{path,firstMip:baseMip,mipCount:header.levelCount,size:input.byteLength}];
  let end = baseMip;
  for (const {file,firstMip,mipCount,size,hash} of groups) {
    if (typeof file !== 'string' || !/^[^/\\\x00-\x1f?#:]+\.ktx2$/i.test(file) ||
        seen.has(dir+file) || !Number.isInteger(firstMip) || firstMip < 0 ||
        firstMip >= end || mipCount !== end-firstMip || !Number.isSafeInteger(size) || size <= 0 ||
        typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) {
      throw Error('Invalid OWGE.streaming group: '+path);
    }
    end = firstMip;
    seen.add(dir+file);
    chain.push({path:dir+file,firstMip,mipCount,size,hash});
  }
  if (end) throw Error('Incomplete OWGE.streaming chain: '+path);
  return {width,height,groups:chain};
}
