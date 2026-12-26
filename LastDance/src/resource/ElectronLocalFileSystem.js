/**
 * ElectronLocalFileSystem：基于 Electron preload 暴露的白名单本地资产目录 IPC 桥接实现的 VFS Provider。
 *
 * 特点：
 * - 初始化时拉取一次文件清单建立内存索引，保证 `has()` 与 `stat()` 为同步 O(1) 查询
 * - `readAll()` / `readRange()` 通过 `window.lastdanceFS` 委托主进程 Node `fs` 读取，不走 HTTP
 * - 支持 `refreshIndex()` 手动刷新本地开发期新增/修改的文件清单
 */

import { missingFile, normalizeLogicalPath, toArrayBuffer } from './VirtualFileSystem.js';

export class ElectronLocalFileSystem {
  /**
   * @param {{ bridge?: object, label?: string }} [options]
   */
  constructor({ bridge = globalThis.lastdanceFS ?? null, label = 'ElectronLocalDevFS', fetchImpl = null } = {}) {
    this.bridge = bridge;
    this.label = label;
    this.root = null;
    this.rootExists = false;
    this.protocolBase = null;
    this.fetchImpl = fetchImpl ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
    this.onRefresh = null;
    this._initialized = false;
    /** @type {Map<string, { size: number, mtimeMs?: number }>} */
    this._index = new Map();
  }

  static isAvailable(bridge = globalThis.lastdanceFS) {
    return Boolean(
      bridge &&
      typeof bridge.listIndex === 'function' &&
      typeof bridge.readAll === 'function' &&
      typeof bridge.readRange === 'function'
    );
  }

  get fileCount() {
    return this._index.size;
  }

  async init() {
    return this.refreshIndex();
  }

  async refreshIndex() {
    if (!ElectronLocalFileSystem.isAvailable(this.bridge)) {
      throw new Error('[ElectronLocalFileSystem] window.lastdanceFS bridge is not available');
    }
    if (typeof this.bridge.getRoot === 'function') {
      const info = await this.bridge.getRoot();
      if (info) {
        this.root = info.root ?? null;
        this.rootExists = Boolean(info.exists);
        this.protocolBase = typeof info.protocolBase === 'string' && info.protocolBase
          ? info.protocolBase.replace(/\/+$/, '')
          : null;
      }
    }

    const entries = await this.bridge.listIndex();
    const refreshed = new Map();
    if (Array.isArray(entries)) {
      for (const entry of entries) {
        const normPath = normalizeLogicalPath(entry.path);
        refreshed.set(normPath, {
          size: entry.size ?? 0,
          mtimeMs: entry.mtimeMs ?? 0,
        });
      }
    }
    this._index = refreshed;
    this._initialized = true;
    this.onRefresh?.();
    return this._index.size;
  }

  canonicalPath(path) {
    const key = normalizeLogicalPath(path);
    return this._index.has(key) ? key : key.replace(/^\/Assets\//,'/');
  }

  has(logicalPath) {
    return this._index.has(this.canonicalPath(logicalPath));
  }

  stat(logicalPath) {
    const meta = this._index.get(this.canonicalPath(logicalPath));
    return meta ? {...meta} : null;
  }

  _buildProtocolUrl(path) {
    return `${this.protocolBase}${path.split('/').map(encodeURIComponent).join('/')}`;
  }

  async readAll(logicalPath) {
    const path = this.canonicalPath(logicalPath);
    if (!this._index.has(path)) {
      throw missingFile(path);
    }
    if (this.protocolBase && this.fetchImpl) {
      const res = await this.fetchImpl(this._buildProtocolUrl(path), { cache: 'no-store' });
      if (res.status === 404) throw missingFile(path);
      if (!res.ok) throw new Error(`[ElectronLocalFileSystem] HTTP ${res.status} reading ${path}`);
      return await res.arrayBuffer();
    }
    const raw = await this.bridge.readAll(path);
    return toArrayBuffer(raw);
  }

  async readRange(logicalPath, offset, length) {
    const path = this.canonicalPath(logicalPath);
    if (!this._index.has(path)) {
      throw missingFile(path);
    }
    const safeOffset = Math.max(0, Math.floor(Number(offset) || 0));
    const safeLength = Math.max(0, Math.floor(Number(length) || 0));
    if (safeLength === 0) {
      return new ArrayBuffer(0);
    }
    if (this.protocolBase && this.fetchImpl) {
      const end = safeOffset + safeLength - 1;
      const res = await this.fetchImpl(this._buildProtocolUrl(path), {
        cache: 'no-store',
        headers: { Range: `bytes=${safeOffset}-${end}` },
      });
      if (res.status === 404) throw missingFile(path);
      if (res.status === 416) return new ArrayBuffer(0);
      if (!res.ok) throw new Error(`[ElectronLocalFileSystem] HTTP ${res.status} reading range ${path}`);
      const buf = await res.arrayBuffer();
      if (res.status === 206) return buf;
      return buf.slice(safeOffset, safeOffset + safeLength);
    }
    const raw = await this.bridge.readRange(path, safeOffset, safeLength);
    return toArrayBuffer(raw);
  }
}
