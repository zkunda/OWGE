/**
 * HttpFileSystem：基于浏览器 fetch + HTTP Range（206 Partial Content）的 VFS Provider。
 *
 * 特点：
 * - 通过显式清单索引（`setIndex` / `loadIndex`）维持同步 O(1) `has()` / `stat()`，避免逐层试探触发 404 风暴
 * - `readRange()` 优先发送 `Range: bytes=start-end`，若服务端忽略 Range 返回 200 则自动安全切片兜底
 */

import { normalizeLogicalPath } from './VirtualFileSystem.js';

export class HttpFileSystem {
  /**
   * @param {{ baseUrl?: string, fetchImpl?: typeof fetch, label?: string, cache?: RequestCache }} [options]
   */
  constructor({
    baseUrl = './assets',
    fetchImpl = globalThis.fetch?.bind(globalThis) ?? null,
    label = 'HttpFileSystem',
    cache = 'default',
  } = {}) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.fetchImpl = fetchImpl;
    this.label = label;
    this.cache = cache;
    /** @type {Map<string, { size: number, url?: string }>} */
    this._index = new Map();
  }

  get fileCount() {
    return this._index.size;
  }

  /**
   * 写入内存文件索引，使 has()/stat() 保持同步 O(1)
   * @param {Array<{ path: string, size?: number, url?: string }>} entries
   */
  setIndex(entries) {
    this._index.clear();
    if (!Array.isArray(entries)) return 0;
    for (const entry of entries) {
      const normPath = normalizeLogicalPath(entry.path);
      this._index.set(normPath, {
        size: entry.size ?? 0,
        url: entry.url,
      });
    }
    return this._index.size;
  }

  /**
   * 从远程 JSON 清单加载索引（格式：`[{ path, size }]` 或 `{ files: [...] }`）
   * @param {string} indexUrl
   */
  async loadIndex(indexUrl) {
    if (!this.fetchImpl) {
      throw new Error('[HttpFileSystem] fetch is not available');
    }
    const res = await this.fetchImpl(indexUrl, { cache: 'no-cache' });
    if (!res.ok) {
      throw new Error(`[HttpFileSystem] Failed to load index ${indexUrl}: HTTP ${res.status}`);
    }
    const data = await res.json();
    const list = Array.isArray(data) ? data : (Array.isArray(data?.files) ? data.files : []);
    return this.setIndex(list);
  }

  _resolveUrl(normPath) {
    const meta = this._index.get(normPath);
    if (meta?.url) return meta.url;
    return `${this.baseUrl}${normPath}`;
  }

  has(logicalPath) {
    return this._index.has(normalizeLogicalPath(logicalPath));
  }

  stat(logicalPath) {
    const meta = this._index.get(normalizeLogicalPath(logicalPath));
    return meta ? { size: meta.size } : null;
  }

  async readAll(logicalPath) {
    if (!this.fetchImpl) {
      throw new Error('[HttpFileSystem] fetch is not available');
    }
    const path = normalizeLogicalPath(logicalPath);
    if (!this._index.has(path)) {
      throw new Error(`[HttpFileSystem] File not found in index: ${path}`);
    }
    const url = this._resolveUrl(path);
    const res = await this.fetchImpl(url, { cache: this.cache });
    if (!res.ok) {
      throw new Error(`[HttpFileSystem] Failed to read ${path} (${url}): HTTP ${res.status}`);
    }
    return res.arrayBuffer();
  }

  async readRange(logicalPath, offset, length) {
    if (!this.fetchImpl) {
      throw new Error('[HttpFileSystem] fetch is not available');
    }
    const path = normalizeLogicalPath(logicalPath);
    if (!this._index.has(path)) {
      throw new Error(`[HttpFileSystem] File not found in index: ${path}`);
    }
    const safeOffset = Math.max(0, Math.floor(Number(offset) || 0));
    const safeLength = Math.max(0, Math.floor(Number(length) || 0));
    if (safeLength === 0) {
      return new ArrayBuffer(0);
    }

    const url = this._resolveUrl(path);
    const endInclusive = safeOffset + safeLength - 1;
    const res = await this.fetchImpl(url, {
      cache: this.cache,
      headers: { Range: `bytes=${safeOffset}-${endInclusive}` },
    });

    if (res.status === 206) {
      return res.arrayBuffer();
    }
    if (res.ok) {
      const full = await res.arrayBuffer();
      return full.slice(safeOffset, Math.min(full.byteLength, safeOffset + safeLength));
    }
    throw new Error(`[HttpFileSystem] Range request failed for ${path} (${url}): HTTP ${res.status}`);
  }
}
