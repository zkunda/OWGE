/**
 * ManifestManager：分级嵌套清单（Root Manifest + Sub-Manifest）与小包版本/缓存调度器。
 *
 * 严格遵循 ResourceManager.md 第 3 节：
 * - 根 manifest.json 使用 `cache: 'no-cache'` 每次启动轻量校验
 * - 并发去重（同包共享 Promise）
 * - `version` 主判 + `hash` 与 `size` 兜底校验命中 IndexedDB 缓存
 * - 支持 `enterScope(scopeName)` / `leaveScope(scopeName)` 按地图/模块按需展开与卸载挂载，并做前缀越权与循环检测
 */

import { normalizeMountPrefix } from './VirtualFileSystem.js';
import { PakFileSystem } from './PakFileSystem.js';
import { PakCacheDB } from './PakCacheDB.js';

export class ManifestManager {
  /**
   * @param {import('./VirtualFileSystem.js').VirtualFileSystem} vfs
   * @param {{ cacheDB?: PakCacheDB, fetchImpl?: typeof fetch, baseUrl?: string }} [options]
   */
  constructor(vfs, {
    cacheDB = new PakCacheDB(),
    fetchImpl = globalThis.fetch?.bind(globalThis) ?? null,
    baseUrl = '',
  } = {}) {
    this.vfs = vfs;
    this.cacheDB = cacheDB;
    this.fetchImpl = fetchImpl;
    this.baseUrl = baseUrl;

    this.rootManifest = null;
    /** @type {Map<string, { entry: object, provider: PakFileSystem, mount: string, overlay: boolean, fromCache: boolean }>} */
    this.mountedPaks = new Map();
    /** @type {Map<string, Promise<PakFileSystem>>} */
    this._loadingPaks = new Map();
    /** @type {Map<string, { manifest: object, pakNames: string[], mountPrefix: string }>} */
    this._activeScopes = new Map();
    /** @type {Map<string, object>} */
    this._submanifestNodes = new Map();
  }

  _resolveUrl(url) {
    if (!url) return url;
    if (/^https?:\/\//i.test(url) || url.startsWith('/')) {
      return url;
    }
    if (!this.baseUrl) return url;
    const base = this.baseUrl.endsWith('/') ? this.baseUrl : `${this.baseUrl}/`;
    return `${base}${url.replace(/^\.\//, '')}`;
  }

  /**
   * 加载根 manifest.json（no-cache）并自动挂载其中的首屏 paks
   * @param {string} [manifestUrl]
   * @param {{ autoMountBoot?: boolean, pruneOrphans?: boolean }} [options]
   */
  async loadRootManifest(manifestUrl = './manifest.json', { autoMountBoot = true, pruneOrphans = true } = {}) {
    if (!this.fetchImpl) {
      throw new Error('[ManifestManager] fetch is not available');
    }
    const url = this._resolveUrl(manifestUrl);
    const res = await this.fetchImpl(url, { cache: 'no-cache' });
    if (!res.ok) {
      throw new Error(`[ManifestManager] Failed to fetch root manifest ${url}: HTTP ${res.status}`);
    }
    const manifest = await res.json();
    this.rootManifest = manifest;

    this._submanifestNodes.clear();
    if (Array.isArray(manifest.submanifests)) {
      for (const sub of manifest.submanifests) {
        if (sub && sub.name) {
          this._submanifestNodes.set(sub.name, sub);
        }
      }
    }

    const bootEntries = Array.isArray(manifest.paks) ? manifest.paks : [];
    if (autoMountBoot) {
      for (const entry of bootEntries) {
        await this.openPak(entry);
      }
    }

    if (pruneOrphans) {
      const validNames = new Set();
      for (const p of bootEntries) {
        if (p?.name) validNames.add(p.name);
      }
      for (const sub of this._submanifestNodes.values()) {
        if (sub?.name) validNames.add(`submanifest:${sub.name}`);
      }
      // 仅在无活跃未知包时清理离线孤儿
      if (validNames.size > 0) {
        await this.cacheDB.pruneOrphans(validNames);
      }
    }

    return manifest;
  }

  /**
   * 打开并挂载单个 `.pak`（优先命中 IndexedDB，未命中则下载校验后原子覆盖写入）
   * @param {{ name: string, url: string, version: string|number, hash?: string, size?: number, mount?: string, overlay?: boolean, priority?: number }} entry
   * @returns {Promise<PakFileSystem>}
   */
  async openPak(entry) {
    const existing = this.mountedPaks.get(entry.name);
    if (existing) {
      return existing.provider;
    }
    const pending = this._loadingPaks.get(entry.name);
    if (pending) {
      return pending;
    }

    const promise = (async () => {
      let blob = null;
      let fromCache = false;

      // 1. 查 IndexedDB（version 主判 + hash 与 size 兜底）
      const cached = await this.cacheDB.get(entry.name);
      if (
        cached &&
        cached.blob &&
        cached.version === entry.version &&
        (!entry.hash || cached.hash === entry.hash) &&
        (!entry.size || cached.blob.size === entry.size)
      ) {
        blob = cached.blob;
        fromCache = true;
      }

      // 2. 未命中则下载并校验
      if (!blob) {
        if (!this.fetchImpl) {
          throw new Error(`[ManifestManager] fetch is not available to download pak "${entry.name}"`);
        }
        const rawUrl = this._resolveUrl(entry.url);
        const sep = rawUrl.includes('?') ? '&' : '?';
        const query = `v=${encodeURIComponent(entry.version ?? '')}${entry.hash ? `&h=${encodeURIComponent(entry.hash)}` : ''}`;
        const res = await this.fetchImpl(`${rawUrl}${sep}${query}`);
        if (!res.ok) {
          throw new Error(`[ManifestManager] Failed to download pak "${entry.name}": HTTP ${res.status}`);
        }
        const buf = await res.arrayBuffer();
        if (entry.size && buf.byteLength !== entry.size) {
          throw new Error(
            `[ManifestManager] Size mismatch for pak "${entry.name}": expected ${entry.size} B, got ${buf.byteLength} B`
          );
        }
        blob = new Blob([buf], { type: 'application/octet-stream' });

        // 事务外下载完成，事务内原子覆盖写入 IndexedDB
        await this.cacheDB.put({
          name: entry.name,
          version: entry.version,
          hash: entry.hash ?? '',
          size: blob.size,
          blob,
        });
      }

      // 3. 仅切片读 Header/TOC 建立 PakFileSystem 并挂载到 VFS
      const pakFS = await PakFileSystem.fromBlob(blob, entry.name);
      const mount = normalizeMountPrefix(entry.mount || '/');
      const overlay = Boolean(entry.overlay);
      const priority = entry.priority ?? 0;

      if (overlay) {
        this.vfs.mountOverlay(pakFS, priority);
      } else {
        this.vfs.mount(mount, pakFS, priority);
      }

      this.mountedPaks.set(entry.name, { entry, provider: pakFS, mount, overlay, fromCache });
      return pakFS;
    })();

    this._loadingPaks.set(entry.name, promise);
    try {
      return await promise;
    } finally {
      this._loadingPaks.delete(entry.name);
    }
  }

  /**
   * 展开指定子清单作用域（校验子清单 mount 前缀不可越权，并检测循环引用）
   * @param {string} scopeName
   * @param {Set<string>} [visiting]
   */
  async enterScope(scopeName, visiting = new Set()) {
    if (this._activeScopes.has(scopeName)) {
      return this._activeScopes.get(scopeName);
    }
    if (visiting.has(scopeName)) {
      throw new Error(`[ManifestManager] Circular submanifest reference detected: ${scopeName}`);
    }
    const subNode = this._submanifestNodes.get(scopeName);
    if (!subNode) {
      throw new Error(`[ManifestManager] Unknown scope "${scopeName}"`);
    }

    visiting.add(scopeName);
    try {
      const parentMount = normalizeMountPrefix(subNode.mount || '/');
      const cacheKey = `submanifest:${scopeName}`;
      let subManifest = null;

      const cached = await this.cacheDB.get(cacheKey);
      if (
        cached &&
        cached.blob &&
        cached.version === subNode.version &&
        (!subNode.hash || cached.hash === subNode.hash)
      ) {
        subManifest = JSON.parse(await cached.blob.text());
      } else {
        const url = this._resolveUrl(subNode.url);
        const res = await this.fetchImpl(url, { cache: 'no-cache' });
        if (!res.ok) {
          throw new Error(`[ManifestManager] Failed to load submanifest "${scopeName}": HTTP ${res.status}`);
        }
        const text = await res.text();
        subManifest = JSON.parse(text);
        await this.cacheDB.put({
          name: cacheKey,
          version: subNode.version,
          hash: subNode.hash ?? '',
          size: text.length,
          blob: new Blob([text], { type: 'application/json' }),
        });
      }

      const pakNames = [];
      for (const entry of subManifest.paks || []) {
        const entryMount = normalizeMountPrefix(entry.mount || parentMount);
        if (!entryMount.startsWith(parentMount)) {
          throw new Error(
            `[ManifestManager] Submanifest "${scopeName}" pak "${entry.name}" mount "${entryMount}" escapes parent mount "${parentMount}"`
          );
        }
        await this.openPak({ ...entry, mount: entryMount, overlay: false });
        pakNames.push(entry.name);
      }

      const scopeInfo = { manifest: subManifest, pakNames, mountPrefix: parentMount };
      this._activeScopes.set(scopeName, scopeInfo);
      return scopeInfo;
    } finally {
      visiting.delete(scopeName);
    }
  }

  /**
   * 卸载指定作用域挂载的 PakFileSystem（IndexedDB 持久化缓存保留，再进图秒级恢复）
   * @param {string} scopeName
   */
  leaveScope(scopeName) {
    const scopeInfo = this._activeScopes.get(scopeName);
    if (!scopeInfo) return false;

    for (const pakName of scopeInfo.pakNames) {
      const mounted = this.mountedPaks.get(pakName);
      if (!mounted) continue;
      if (mounted.overlay) {
        this.vfs.unmountOverlay(mounted.provider);
      } else {
        this.vfs.unmount(mounted.mount, mounted.provider);
      }
      this.mountedPaks.delete(pakName);
    }
    this._activeScopes.delete(scopeName);
    return true;
  }

  getSummary() {
    let totalFiles = 0;
    let cacheHits = 0;
    for (const item of this.mountedPaks.values()) {
      totalFiles += item.provider.fileCount;
      if (item.fromCache) cacheHits++;
    }
    return {
      pakCount: this.mountedPaks.size,
      totalFiles,
      cacheHits,
    };
  }
}
