/**
 * PakFileSystem：LastDance 一级归档包（`.pak`）解析与按需 Blob.slice() 流式读取 Provider。
 *
 * 二进制布局（Little-Endian，Payload 16 字节对齐）：
 * - FileHeader (32 B):
 *   - 0..7   magic ('LDPAK\0\0\0')
 *   - 8..11  version (u32 = 1)
 *   - 12..15 entryCount (u32)
 *   - 16..19 tocOffset (u32 = 32)
 *   - 20..23 tocSize (u32 = entryCount * 32)
 *   - 24..27 stringPoolOffset (u32)
 *   - 28..31 stringPoolSize (u32)
 * - TOC Entry (32 B / entry):
 *   - 0..3   pathOffset (u32)
 *   - 4..7   pathLen (u32)
 *   - 8..15  dataOffset (u64 LE)
 *   - 16..19 rawSize (u32)
 *   - 20..23 storedSize (u32)
 *   - 24     codec (u8: 0 = RAW)
 *   - 25..31 reserved (7 B)
 * - String Pool (UTF-8 逻辑路径)
 * - Data Payload (各条目 16 字节对齐)
 */

import { normalizeLogicalPath } from './VirtualFileSystem.js';

export const PAK_MAGIC = new Uint8Array([0x4c, 0x44, 0x50, 0x41, 0x4b, 0x00, 0x00, 0x00]); // 'LDPAK\0\0\0'
export const PAK_VERSION = 1;
export const PAK_HEADER_SIZE = 32;
export const PAK_TOC_ENTRY_SIZE = 32;
export const PAK_CODEC_RAW = 0;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8');

function align16(n) {
  return (n + 15) & ~15;
}

function readUint64LE(view, offset) {
  const lo = view.getUint32(offset, true);
  const hi = view.getUint32(offset + 4, true);
  return hi * 4294967296 + lo;
}

function writeUint64LE(view, offset, value) {
  const lo = value >>> 0;
  const hi = Math.floor(value / 4294967296) >>> 0;
  view.setUint32(offset, lo, true);
  view.setUint32(offset + 4, hi, true);
}

/**
 * 将内存文件列表打包为标准 `.pak` 二进制（供 WebServer/pack.mjs 与单元测试共用）
 * @param {Array<{ path: string, data: Uint8Array | ArrayBuffer | string }>} files
 * @returns {Uint8Array}
 */
export function packFilesToPak(files) {
  const normalized = files.map((f) => {
    const normPath = normalizeLogicalPath(f.path);
    const pathBytes = textEncoder.encode(normPath);
    let payload;
    if (typeof f.data === 'string') {
      payload = textEncoder.encode(f.data);
    } else if (f.data instanceof Uint8Array) {
      payload = f.data;
    } else if (f.data instanceof ArrayBuffer) {
      payload = new Uint8Array(f.data);
    } else if (ArrayBuffer.isView(f.data)) {
      const view = /** @type {ArrayBufferView} */ (f.data);
      payload = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
    } else {
      throw new Error(`[Pak] Unsupported file payload for ${normPath}`);
    }
    return { path: normPath, pathBytes, payload };
  });

  const entryCount = normalized.length;
  const tocOffset = PAK_HEADER_SIZE;
  const tocSize = entryCount * PAK_TOC_ENTRY_SIZE;
  const stringPoolOffset = tocOffset + tocSize;

  let stringPoolSize = 0;
  const pathOffsets = new Array(entryCount);
  for (let i = 0; i < entryCount; i++) {
    pathOffsets[i] = stringPoolSize;
    stringPoolSize += normalized[i].pathBytes.byteLength;
  }

  let cursor = align16(stringPoolOffset + stringPoolSize);
  const dataOffsets = new Array(entryCount);
  for (let i = 0; i < entryCount; i++) {
    dataOffsets[i] = cursor;
    cursor = align16(cursor + normalized[i].payload.byteLength);
  }

  const out = new Uint8Array(cursor);
  const view = new DataView(out.buffer);

  // Header
  out.set(PAK_MAGIC, 0);
  view.setUint32(8, PAK_VERSION, true);
  view.setUint32(12, entryCount, true);
  view.setUint32(16, tocOffset, true);
  view.setUint32(20, tocSize, true);
  view.setUint32(24, stringPoolOffset, true);
  view.setUint32(28, stringPoolSize, true);

  // TOC + String Pool + Payload
  for (let i = 0; i < entryCount; i++) {
    const item = normalized[i];
    const tocBase = tocOffset + i * PAK_TOC_ENTRY_SIZE;
    view.setUint32(tocBase + 0, pathOffsets[i], true);
    view.setUint32(tocBase + 4, item.pathBytes.byteLength, true);
    writeUint64LE(view, tocBase + 8, dataOffsets[i]);
    view.setUint32(tocBase + 16, item.payload.byteLength, true);
    view.setUint32(tocBase + 20, item.payload.byteLength, true);
    view.setUint8(tocBase + 24, PAK_CODEC_RAW);

    out.set(item.pathBytes, stringPoolOffset + pathOffsets[i]);
    out.set(item.payload, dataOffsets[i]);
  }

  return out;
}

/**
 * 基于 Blob.slice() 局部按需读取的 `.pak` 文件系统（不将整包常驻 JS 堆内存）
 */
export class PakFileSystem {
  /**
   * @param {Blob} blob
   * @param {Map<string, { dataOffset: number, rawSize: number, storedSize: number, codec: number }>} toc
   * @param {string} label
   */
  constructor(blob, toc, label = 'PakFileSystem') {
    this._blob = blob;
    this._toc = toc;
    this.stripAssets = false;
    this.label = label;
    this.byteSize = blob.size;
  }

  get fileCount() {
    return this._toc.size;
  }

  /**
   * 仅通过 Blob.slice() 读取 Header + TOC + StringPool（通常仅数 KB）建立内存索引
   * @param {Blob | Uint8Array | ArrayBuffer} source
   * @param {string} [label]
   */
  static async fromBlob(source, label = 'PakFileSystem') {
    const blob = source instanceof Blob ? source : new Blob([/** @type {BlobPart} */ (source)]);
    if (blob.size < PAK_HEADER_SIZE) {
      throw new Error(`[PakFileSystem] Invalid pak "${label}": too small (${blob.size} B)`);
    }

    const headerBuf = await blob.slice(0, PAK_HEADER_SIZE).arrayBuffer();
    const headerBytes = new Uint8Array(headerBuf);
    for (let i = 0; i < PAK_MAGIC.length; i++) {
      if (headerBytes[i] !== PAK_MAGIC[i]) {
        throw new Error(`[PakFileSystem] Invalid magic in "${label}"`);
      }
    }

    const headerView = new DataView(headerBuf);
    const version = headerView.getUint32(8, true);
    if (version !== PAK_VERSION) {
      throw new Error(`[PakFileSystem] Unsupported pak version ${version} in "${label}"`);
    }

    const entryCount = headerView.getUint32(12, true);
    const tocOffset = headerView.getUint32(16, true);
    const tocSize = headerView.getUint32(20, true);
    const stringPoolOffset = headerView.getUint32(24, true);
    const stringPoolSize = headerView.getUint32(28, true);

    const metaEnd = stringPoolOffset + stringPoolSize;
    if (tocSize !== entryCount * PAK_TOC_ENTRY_SIZE || metaEnd > blob.size) {
      throw new Error(`[PakFileSystem] Corrupted TOC metadata in "${label}"`);
    }

    const metaBuf = await blob.slice(tocOffset, metaEnd).arrayBuffer();
    const metaView = new DataView(metaBuf);
    const metaBytes = new Uint8Array(metaBuf);
    const strBaseInMeta = stringPoolOffset - tocOffset;

    const toc = new Map();
    for (let i = 0; i < entryCount; i++) {
      const base = i * PAK_TOC_ENTRY_SIZE;
      const pathOffset = metaView.getUint32(base + 0, true);
      const pathLen = metaView.getUint32(base + 4, true);
      const dataOffset = readUint64LE(metaView, base + 8);
      const rawSize = metaView.getUint32(base + 16, true);
      const storedSize = metaView.getUint32(base + 20, true);
      const codec = metaView.getUint8(base + 24);

      if (codec !== PAK_CODEC_RAW) {
        throw new Error(`[PakFileSystem] Unsupported entry codec ${codec} in "${label}"`);
      }
      if (dataOffset + storedSize > blob.size) {
        throw new Error(`[PakFileSystem] Entry payload out of bounds in "${label}"`);
      }

      const pathStr = textDecoder.decode(
        metaBytes.subarray(strBaseInMeta + pathOffset, strBaseInMeta + pathOffset + pathLen)
      );
      toc.set(normalizeLogicalPath(pathStr), { dataOffset, rawSize, storedSize, codec });
    }

    return new PakFileSystem(blob, toc, label);
  }

  canonicalPath(logicalPath) {
    const path = normalizeLogicalPath(logicalPath);
    return this.stripAssets && !this._toc.has(path) ? path.replace(/^\/Assets\//,'/') : path;
  }

  has(logicalPath) {
    return this._toc.has(this.canonicalPath(logicalPath));
  }

  stat(logicalPath) {
    const entry = this._toc.get(this.canonicalPath(logicalPath));
    return entry ? { size: entry.rawSize } : null;
  }

  async readAll(logicalPath) {
    const path = this.canonicalPath(logicalPath);
    const entry = this._toc.get(path);
    if (!entry) {
      throw new Error(`[PakFileSystem] File not found in "${this.label}": ${path}`);
    }
    return this._blob.slice(entry.dataOffset, entry.dataOffset + entry.storedSize).arrayBuffer();
  }

  async readRange(logicalPath, offset, length) {
    const path = this.canonicalPath(logicalPath);
    const entry = this._toc.get(path);
    if (!entry) {
      throw new Error(`[PakFileSystem] File not found in "${this.label}": ${path}`);
    }
    const start = Math.max(0, Math.min(entry.rawSize, Math.floor(Number(offset) || 0)));
    const len = Math.max(0, Math.floor(Number(length) || 0));
    const end = Math.min(entry.rawSize, start + len);
    return this._blob.slice(entry.dataOffset + start, entry.dataOffset + end).arrayBuffer();
  }
}
