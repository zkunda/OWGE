/**
 * VirtualFileSystem（VFS）：LastDance 统一虚拟文件系统。
 *
 * 严格遵循 ResourceManager.md 第 2 节双区搜索顺序：
 * 1. 全局覆盖栈（Global Overlay Stack，按 priority 降序，用于本地开发目录 / 全局补丁包）
 * 2. 最长前缀挂载表（Longest Prefix Walk，O(D) 按目录深度回溯）
 * 3. FileHandle 句柄锁定（避免分次 readRange 期间热挂载导致数据撕裂）
 */

const textDecoder = new TextDecoder('utf-8');
const textEncoder = new TextEncoder();

/**
 * 规范化 VFS 逻辑路径：统一使用 '/'，强制前导 '/'，拒绝 '..' / '.' / '\0'
 * @param {string} logicalPath
 * @returns {string}
 */
export function normalizeLogicalPath(logicalPath) {
  if (typeof logicalPath !== 'string' || logicalPath.length === 0 || logicalPath.includes('\0')) {
    throw new Error(`[VFS] Invalid logical path: ${String(logicalPath)}`);
  }
  const replaced = logicalPath.replaceAll('\\', '/');
  const rawSegments = replaced.split('/');
  const segments = [];
  for (const seg of rawSegments) {
    if (!seg) continue;
    if (seg === '.' || seg === '..') {
      throw new Error(`[VFS] Path traversal is not allowed: ${logicalPath}`);
    }
    segments.push(seg);
  }
  return '/' + segments.join('/');
}

/**
 * 规范化挂载前缀：强制以 '/' 开头和结尾（根挂载为 '/'）
 * @param {string} prefix
 * @returns {string}
 */
export function normalizeMountPrefix(prefix) {
  if (prefix === '/' || prefix === '' || prefix === undefined || prefix === null) {
    return '/';
  }
  const normalized = normalizeLogicalPath(prefix);
  return normalized === '/' ? '/' : `${normalized}/`;
}

/**
 * 将 Uint8Array / TypedArray / ArrayBuffer 统一转换为紧凑的独立 ArrayBuffer
 * @param {ArrayBuffer | ArrayBufferView} data
 * @returns {ArrayBuffer}
 */
export function toArrayBuffer(data) {
  if (data instanceof ArrayBuffer) {
    return data;
  }
  if (ArrayBuffer.isView(data)) {
    if (data.byteOffset === 0 && data.byteLength === data.buffer.byteLength && data.buffer instanceof ArrayBuffer) {
      return data.buffer;
    }
    return /** @type {ArrayBuffer} */ (data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
  }
  throw new Error('[VFS] Expected ArrayBuffer or ArrayBufferView');
}

/**
 * 锁定到具体 Provider 实例的文件句柄
 */
export class FileHandle {
  /**
   * @param {string} logicalPath
   * @param {object} provider
   */
  constructor(logicalPath, provider) {
    this.logicalPath = logicalPath;
    this.provider = provider;
  }

  stat() {
    return this.provider.stat(this.logicalPath);
  }

  readAll() {
    return this.provider.readAll(this.logicalPath);
  }

  readRange(offset, length) {
    return this.provider.readRange(this.logicalPath, offset, length);
  }

  async readText() {
    const buf = await this.readAll();
    return textDecoder.decode(buf);
  }

  async readJSON() {
    return JSON.parse(await this.readText());
  }
}

/**
 * 内存虚拟文件系统（用于内置 /engine/* 资产与单元测试）
 */
export class MemoryFileSystem {
  constructor(label = 'MemoryFileSystem') {
    this.label = label;
    /** @type {Map<string, Uint8Array>} */
    this._files = new Map();
  }

  /**
   * @param {string} logicalPath
   * @param {string | ArrayBuffer | ArrayBufferView} data
   */
  setFile(logicalPath, data) {
    const path = normalizeLogicalPath(logicalPath);
    let bytes;
    if (typeof data === 'string') {
      bytes = textEncoder.encode(data);
    } else if (data instanceof ArrayBuffer) {
      bytes = new Uint8Array(data.slice(0));
    } else if (ArrayBuffer.isView(data)) {
      bytes = new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
    } else {
      throw new Error(`[MemoryFileSystem] Unsupported data type for ${path}`);
    }
    this._files.set(path, bytes);
  }

  deleteFile(logicalPath) {
    const path = normalizeLogicalPath(logicalPath);
    return this._files.delete(path);
  }

  has(logicalPath) {
    return this._files.has(normalizeLogicalPath(logicalPath));
  }

  stat(logicalPath) {
    const bytes = this._files.get(normalizeLogicalPath(logicalPath));
    return bytes ? { size: bytes.byteLength } : null;
  }

  async readAll(logicalPath) {
    const path = normalizeLogicalPath(logicalPath);
    const bytes = this._files.get(path);
    if (!bytes) {
      throw new Error(`[MemoryFileSystem] File not found: ${path}`);
    }
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  }

  async readRange(logicalPath, offset, length) {
    const path = normalizeLogicalPath(logicalPath);
    const bytes = this._files.get(path);
    if (!bytes) {
      throw new Error(`[MemoryFileSystem] File not found: ${path}`);
    }
    const start = Math.max(0, Math.min(bytes.byteLength, Math.floor(Number(offset) || 0)));
    const len = Math.max(0, Math.floor(Number(length) || 0));
    const end = Math.min(bytes.byteLength, start + len);
    return bytes.buffer.slice(bytes.byteOffset + start, bytes.byteOffset + end);
  }
}

/**
 * 统一虚拟文件系统
 */
export class VirtualFileSystem {
  constructor() {
    /** @type {Array<{ provider: object, priority: number }>} */
    this._overlays = [];
    /** @type {Map<string, Array<{ provider: object, priority: number }>>} */
    this._mounts = new Map();
  }

  /**
   * 挂载到全局覆盖栈（高优先级优先）
   */
  mountOverlay(provider, priority = 0) {
    this.unmountOverlay(provider);
    this._overlays.push({ provider, priority });
    this._overlays.sort((a, b) => b.priority - a.priority);
    return this;
  }

  unmountOverlay(provider) {
    const idx = this._overlays.findIndex((item) => item.provider === provider);
    if (idx !== -1) {
      this._overlays.splice(idx, 1);
      return true;
    }
    return false;
  }

  /**
   * 挂载到最长前缀路由表
   */
  mount(prefix, provider, priority = 0) {
    const normPrefix = normalizeMountPrefix(prefix);
    let list = this._mounts.get(normPrefix);
    if (!list) {
      list = [];
      this._mounts.set(normPrefix, list);
    }
    const existingIdx = list.findIndex((item) => item.provider === provider);
    if (existingIdx !== -1) {
      list.splice(existingIdx, 1);
    }
    list.push({ provider, priority });
    list.sort((a, b) => b.priority - a.priority);
    return this;
  }

  unmount(prefix, provider) {
    const normPrefix = normalizeMountPrefix(prefix);
    const list = this._mounts.get(normPrefix);
    if (!list) return false;
    const idx = list.findIndex((item) => item.provider === provider);
    if (idx === -1) return false;
    list.splice(idx, 1);
    if (list.length === 0) {
      this._mounts.delete(normPrefix);
    }
    return true;
  }

  /**
   * 解析并锁定到具体 Provider 的 FileHandle
   * @param {string} logicalPath
   * @returns {FileHandle | null}
   */
  resolveHandle(logicalPath) {
    const path = normalizeLogicalPath(logicalPath);

    // 1. 全局覆盖栈（高优先级优先）
    for (let i = 0; i < this._overlays.length; i++) {
      const { provider } = this._overlays[i];
      if (provider.has(path)) {
        return new FileHandle(path, provider);
      }
    }

    // 2. 最长前缀挂载表（从最深父目录逐级回溯至 '/'）
    let slashIdx = path.lastIndexOf('/');
    while (slashIdx >= 0) {
      const prefix = path.slice(0, slashIdx + 1);
      const list = this._mounts.get(prefix);
      if (list) {
        for (let i = 0; i < list.length; i++) {
          const { provider } = list[i];
          if (provider.has(path)) {
            return new FileHandle(path, provider);
          }
        }
      }
      if (slashIdx === 0) break;
      slashIdx = path.lastIndexOf('/', slashIdx - 1);
    }

    return null;
  }

  exists(logicalPath) {
    return this.resolveHandle(logicalPath) !== null;
  }

  stat(logicalPath) {
    const handle = this.resolveHandle(logicalPath);
    return handle ? handle.stat() : null;
  }

  async readAll(logicalPath) {
    const handle = this.resolveHandle(logicalPath);
    if (!handle) {
      throw new Error(`[VFS] File not found: ${normalizeLogicalPath(logicalPath)}`);
    }
    return handle.readAll();
  }

  async readRange(logicalPath, offset, length) {
    const handle = this.resolveHandle(logicalPath);
    if (!handle) {
      throw new Error(`[VFS] File not found: ${normalizeLogicalPath(logicalPath)}`);
    }
    return handle.readRange(offset, length);
  }

  async readText(logicalPath) {
    const handle = this.resolveHandle(logicalPath);
    if (!handle) {
      throw new Error(`[VFS] File not found: ${normalizeLogicalPath(logicalPath)}`);
    }
    return handle.readText();
  }

  async readJSON(logicalPath) {
    const handle = this.resolveHandle(logicalPath);
    if (!handle) {
      throw new Error(`[VFS] File not found: ${normalizeLogicalPath(logicalPath)}`);
    }
    return handle.readJSON();
  }
}
