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

export function missingFile(path) {
  return Object.assign(new Error('[VFS] File not found: ' + path), {code: 'ENOENT',path});
}

// Snapshot the route at resolution, pin the winner on the first successful read.
export class FileHandle {
  constructor(logicalPath, provider, candidates = [provider], ioStats = null) {
    this.logicalPath = logicalPath;
    this.provider = provider;
    this.candidates = candidates;
    this.ioStats = ioStats;
    this.locked = false;
    this.selecting = null;
  }

  stat() {
    return this.provider.stat?.(this.logicalPath) ?? null;
  }

  async _read(method, args) {
    const stats = this.ioStats;
    const read = async (provider) => {
      if (stats) stats.inFlight++;
      try {
        const data = await provider[method](this.logicalPath, ...args);
        if (stats) {
          stats.readRequests++;
          stats.readBytes += data?.byteLength ?? 0;
        }
        return data;
      } finally {
        if (stats) stats.inFlight = Math.max(0, stats.inFlight - 1);
      }
    };
    if (this.locked) return read(this.provider);
    if (this.selecting) {
      await this.selecting;
      return read(this.provider);
    }
    this.selecting = (async () => {
      for (const provider of this.candidates) {
        if (provider !== this.provider && provider.has(this.logicalPath) === false) continue;
        try {
          const data = await read(provider);
          this.provider = provider;
          this.locked = true;
          return data;
        } catch (err) {
          if (err?.code !== 'ENOENT') throw err;
        }
      }
      throw missingFile(this.logicalPath);
    })();
    try { return await this.selecting; }
    finally { this.selecting = null; }
  }

  readAll(options = {}) {
    return this._read('readAll', [options]);
  }

  readRange(offset, length) {
    return this._read('readRange', [offset, length]);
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
      throw missingFile(path);
    }
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  }

  async readRange(logicalPath, offset, length) {
    const path = normalizeLogicalPath(logicalPath);
    const bytes = this._files.get(path);
    if (!bytes) {
      throw missingFile(path);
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
    this.ioStats = {
      readRequests: 0,
      readBytes: 0,
      inFlight: 0,
    };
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

  // Overlay priority precedes prefix specificity. Never let an unknown HTTP
  // candidate displace a higher-priority hit or hide the lower fallback.
  *providers(path) {
    const seen = new Set();
    const unique = function* (list) {
      for (const {provider} of list ?? []) {
        if (seen.has(provider)) continue;
        seen.add(provider);
        yield provider;
      }
    };
    yield* unique(this._overlays);
    for (let idx = path.lastIndexOf('/'); idx >= 0; idx = path.lastIndexOf('/',idx-1)) {
      yield* unique(this._mounts.get(path.slice(0,idx+1)));
      if (!idx) break;
    }
  }

  resolveHandle(logicalPath) {
    const path = normalizeLogicalPath(logicalPath);
    const route = this.providers(path);
    for (const provider of route) {
      if (provider.has(path) === false) continue;
      // Snapshot ordering only. Probe lower layers lazily after a miss.
      return new FileHandle(path,provider,[provider,...route],this.ioStats);
    }
    return null;
  }

  exists(logicalPath) {
    const path = normalizeLogicalPath(logicalPath);
    for (const provider of this.providers(path)) if (provider.has(path) === true) return true;
    return false;
  }

  async existsAsync(logicalPath) {
    const path = normalizeLogicalPath(logicalPath);
    for (const provider of this.providers(path)) {
      const known = provider.has(path);
      if (known === false) continue;
      if (known === true) return true;
      if (provider.probe) {
        if (await provider.probe(path)) return true;
      } else {
        try { await provider.readAll(path); return true; }
        catch (err) { if (err?.code !== 'ENOENT') throw err; }
      }
    }
    return false;
  }

  stat(logicalPath) {
    return this.resolveHandle(logicalPath)?.stat() ?? null;
  }

  async readAll(logicalPath, options = {}) {
    const handle = this.resolveHandle(logicalPath);
    if (!handle) throw missingFile(logicalPath);
    return handle.readAll(options);
  }

  async readRange(logicalPath, offset, length) {
    const handle = this.resolveHandle(logicalPath);
    if (!handle) throw missingFile(logicalPath);
    return handle.readRange(offset, length);
  }

  async readText(logicalPath) {
    return textDecoder.decode(await this.readAll(logicalPath));
  }

  async readJSON(logicalPath) {
    return JSON.parse(await this.readText(logicalPath));
  }
}
