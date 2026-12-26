/**
 * HttpFileSystem：基于浏览器 fetch + HTTP Range（206 Partial Content）的 VFS Provider。
 *
 * 特点：
 * - 默认直接读取，显式 setIndex / loadIndex 可限制可见路径
 * - `readRange()` 优先发送 `Range: bytes=start-end`，若服务端忽略 Range 返回 200 则自动安全切片兜底
 */

import { AssetBatch } from './AssetBatch.js';
import { missingFile, normalizeLogicalPath } from './VirtualFileSystem.js';

export class HttpFileSystem {
  /**
   * @param {{ baseUrl?: string, fetchImpl?: typeof fetch, label?: string, cache?: RequestCache, batch?: any, stripAssets?: boolean }} [options]
   */
  constructor({
    baseUrl = './assets',
    fetchImpl = globalThis.fetch?.bind(globalThis) ?? null,
    label = 'HttpFileSystem',
    cache = 'default', batch = null, stripAssets = false,
  } = {}) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.fetchImpl = fetchImpl;
    this.label = label;
    this.cache = cache;
    this.stripAssets = stripAssets;
    this.indexed = false;
    this.batch = batch?.enabled ? new AssetBatch(this,batch) : null;
    this.pending = new Map();
    /** @type {Map<string, { size: number, url?: string, path:string, hash?:string }>} */
    this._index = new Map();
  }

  get fileCount() {
    return this._index.size;
  }

  /**
   * 写入内存文件索引，使 has()/stat() 保持同步 O(1)
   * @param {Array<{ path: string, size?: number, hash?: string, url?: string }>} entries
   */
  setIndex(entries) {
    this.indexed = true;
    this._index.clear();
    if (!Array.isArray(entries)) return 0;
    for (const entry of entries) {
      const normPath = normalizeLogicalPath(entry.path);
      const meta = {path:normPath,size:entry.size ?? 0,hash:entry.hash,url:entry.url};
      this._index.set(normPath,meta);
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

  _meta(path) {
    return this._index.get(path) ?? (this.stripAssets ? this._index.get('/Assets'+path) : undefined);
  }

  canonicalPath(path) {
    return this.stripAssets ? path.replace(/^\/Assets\//,'/') : path;
  }

  _resolveUrl(normPath, meta = this._meta(normPath)) {
    if (meta?.url) return meta.url;
    const key = this.stripAssets ? (meta?.path ?? normPath).replace(/^\/Assets\//,'/') : normPath;
    return this.baseUrl + key.split('/').map(encodeURIComponent).join('/') + (meta?.hash ? '?v='+meta.hash : '');
  }

  has(logicalPath) {
    return this.indexed ? Boolean(this._meta(normalizeLogicalPath(logicalPath))) : null;
  }

  async probe(path) {
    const known = this.has(path);
    if (known !== null) return known;
    const url = this._resolveUrl(path);
    let res = await this.fetchImpl(url, {method:'HEAD', cache:this.cache});
    if (res.status === 405 || res.status === 501) {
      res = await this.fetchImpl(url, {cache:this.cache,headers:{Range:'bytes=0-0'}});
      await res.body?.cancel();
    }
    if (res.status === 404 || res.status === 410) return false;
    if (!res.ok) throw Error('Probe '+url+' failed: '+res.status);
    return true;
  }

  stat(logicalPath) {
    const meta = this._meta(normalizeLogicalPath(logicalPath));
    return meta ? { size: meta.size } : null;
  }

  async readAll(logicalPath, {signal = null, urgent = false, hash = undefined, size = undefined} = {}) {
    signal?.throwIfAborted();
    const path = normalizeLogicalPath(logicalPath);
    const indexed = this._meta(path);
    if (this.indexed && !indexed) throw missingFile(path);
    const meta = {path: this.stripAssets ? '/Assets'+this.canonicalPath(path) : path,
      ...indexed, hash:hash ?? indexed?.hash, size:size ?? indexed?.size};
    const url = this._resolveUrl(path,meta);
    let task = this.pending.get(url);
    if (!task || task.controller.signal.aborted) {
      const controller = new AbortController();
      const get = async () => {
        const res = await this.fetchImpl(url,{cache:this.cache,signal:controller.signal});
        if (res.status === 404 || res.status === 410) throw missingFile(path);
        if (!res.ok) throw Error('GET '+url+' failed: '+res.status);
        const data = await res.arrayBuffer();
        if (meta.hash && data.byteLength !== meta.size) throw Error('Size mismatch: '+path);
        return data;
      };
      const batch = urgent ? null : this.batch;
      const small = batch && meta.hash && meta.size > 0 && meta.size <= batch.threshold;
      const estimate = batch?.revision && !meta.hash && /\.(ktx2|material\.json)$/i.test(path)
        ? {...meta,revision:batch.revision,size:Math.min(8192,batch.threshold)} : null;
      const promise = small || estimate ? batch.read(estimate ?? meta,controller.signal,get) : get();
      task = {controller,promise,users:0};
      this.pending.set(url,task);
      const done = () => { if (this.pending.get(url) === task) this.pending.delete(url); };
      promise.then(done,done);
    }
    task.users++;
    return new Promise((resolve,reject)=>{
      const abort = () => {
        if (--task.users === 0) task.controller.abort();
        reject(signal.reason);
      };
      signal?.addEventListener('abort',abort,{once:true});
      task.promise.then(resolve,reject).finally(()=>signal?.removeEventListener('abort',abort));
    });
  }

  async readRange(logicalPath, offset, length) {
    if (!this.fetchImpl) {
      throw new Error('[HttpFileSystem] fetch is not available');
    }
    const path = normalizeLogicalPath(logicalPath);
    if (this.has(path) === false) throw missingFile(path);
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

    if (res.status === 404 || res.status === 410) throw missingFile(path);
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
