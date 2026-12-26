// Independent, versioned entries for POST responses. Cache failures never block rendering.
export class AssetCacheDB {
  constructor(limit = 64*1024*1024) {
    this.limit = limit;
  }

  open() {
    if (!this.db) this.db = new Promise((resolve,reject)=>{
      const req = indexedDB.open('OWGE-AssetFiles',1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('files');
        req.result.createObjectStore('usage').createIndex('age','time');
        req.result.createObjectStore('stats');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(Error('Blocked asset cache'));
    });
    return this.db;
  }

  async get(key) {
    const db = await this.open();
    return new Promise((resolve,reject)=>{
      const tx = db.transaction(['files','usage'],'readwrite');
      const read = tx.objectStore('files').get(key);
      read.onsuccess = () => {
        if (read.result) tx.objectStore('usage').put({time:Date.now(),size:read.result.byteLength},key);
      };
      tx.oncomplete = () => resolve(read.result);
      tx.onabort = () => reject(tx.error);
    });
  }

  async put(key,data) {
    if (data.byteLength > this.limit) return;
    const db = await this.open();
    return new Promise((resolve,reject)=>{
      const tx = db.transaction(['files','usage','stats'],'readwrite');
      const files = tx.objectStore('files'), usage = tx.objectStore('usage'), stats = tx.objectStore('stats');
      const old = usage.get(key);
      const total = stats.get('bytes');
      total.onsuccess = () => {
        let size = (total.result ?? 0) - (old.result?.size ?? 0) + data.byteLength;
        files.put(data,key);
        usage.put({time:Date.now(),size:data.byteLength},key);
        if (size <= this.limit) return stats.put(size,'bytes');
        const cursor = usage.index('age').openCursor();
        cursor.onsuccess = () => {
          const c = cursor.result;
          if (!c || size <= this.limit) return stats.put(size,'bytes');
          size -= c.value.size;
          files.delete(c.primaryKey);
          c.delete();
          c.continue();
        };
      };
      tx.oncomplete = () => resolve(undefined);
      tx.onabort = () => reject(tx.error);
    });
  }
}

export class AssetBatch {
  constructor(fs, options) {
    this.fs = fs;
    this.revision = options.revision;
    this.url = options.url ?? '/api/assets/batch';
    this.cache = options.cacheDB ?? new AssetCacheDB(options.cacheBytes);
    this.delay = options.delayMs ?? 2;
    this.maxFiles = Math.max(1,Math.min(64,options.maxFiles ?? 64));
    this.maxBytes = Math.max(1,Math.min(524288,options.maxBytes ?? 524288));
    this.threshold = Math.min(this.maxBytes,65536,options.threshold ?? 65536);
    this.parallel = Math.max(1,options.parallel ?? 3);
    this.queue = [];
    this.active = 0;
    this.size = 0;
    this.disabledUntil = 0;
    this.stats = { hits:0, requests:0, fallbacks:0 };
  }

  async read(meta,signal,fallback) {
    const key = JSON.stringify([this.fs.baseUrl,meta.path,meta.hash ?? meta.revision]);
    let hit;
    try { hit = await this.cache.get(key); } catch { /* private browsing or quota */ }
    signal.throwIfAborted();
    if (hit && (meta.hash ? hit.byteLength === meta.size : hit.byteLength <= this.threshold)) {
      this.stats.hits++;
      return hit;
    }
    if (Date.now() < this.disabledUntil || !globalThis.crypto?.subtle) return fallback();
    return new Promise((resolve,reject)=>{
      this.queue.push({meta,key,resolve,reject,signal,fallback});
      this.size += meta.size;
      if (this.size >= this.maxBytes || this.queue.length >= this.maxFiles) this.flush();
      else this.timer ??= setTimeout(()=>this.flush(),this.delay);
    });
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    while (this.queue.length && this.active < this.parallel) {
      const batch = [];
      let bytes = 0;
      while (this.queue.length && batch.length < this.maxFiles &&
             bytes+this.queue[0].meta.size <= this.maxBytes) {
        const item = this.queue.shift();
        this.size -= item.meta.size;
        if (item.signal.aborted) item.reject(item.signal.reason);
        else { batch.push(item); bytes += item.meta.size; }
      }
      if (!batch.length) continue;
      this.active++;
      this.send(batch).finally(()=>{ this.active--; this.flush(); });
    }
  }

  async send(batch) {
    const controller = new AbortController();
    const cancel = () => {
      if (batch.every(x=>x.done || x.signal.aborted)) controller.abort();
    };
    for (const item of batch) item.signal.addEventListener('abort',cancel);
    const timer = setTimeout(()=>controller.abort(),10000);
    try {
      this.stats.requests++;
      const res = await this.fs.fetchImpl(this.url,{
        method:'POST', signal:controller.signal, headers:{'Content-Type':'application/json'},
        body:JSON.stringify({files:batch.map(({meta})=>({path:meta.path,hash:meta.hash,revision:meta.revision}))})
      });
      if (!res.ok) throw Error('Batch unavailable');
      // Little-endian frames: index, status, byte length, payload. Deliver complete frames immediately.
      let pending = new Uint8Array(0);
      for await (const chunk of res.body) {
        const buf = new Uint8Array(pending.length+chunk.length);
        buf.set(pending); buf.set(chunk,pending.length);
        let offset = 0;
        const view = new DataView(buf.buffer);
        while (offset+12 <= buf.length) {
          const item = batch[view.getUint32(offset,true)];
          const status = view.getUint32(offset+4,true), n = view.getUint32(offset+8,true);
          if (!item || item.seen || (status === 200 ? (item.meta.hash ? n !== item.meta.size : n > this.threshold) : n !== 0)) throw Error('Bad batch frame');
          if (offset+12+n > buf.length) break;
          item.seen = true;
          offset += 12;
          const data = buf.buffer.slice(offset,offset+n);
          offset += n;
          if (status !== 200 || item.signal.aborted) continue;
          // Revision-only frames are checked against the release by the server.
          if (item.meta.hash) {
            const digest = await crypto.subtle.digest('SHA-256',data);
            const hash = Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
            if (hash !== item.meta.hash || item.signal.aborted) continue;
          }
          item.done = true;
          item.resolve(data);
          this.cache.put(item.key,data).catch(()=>{});
        }
        pending = buf.subarray(offset);
      }
    } catch {
      if (!controller.signal.aborted) this.disabledUntil = Date.now()+30000;
    } finally {
      clearTimeout(timer);
      for (const item of batch) {
        item.signal.removeEventListener('abort',cancel);
        if (item.done) continue;
        if (item.signal.aborted) item.reject(item.signal.reason);
        else { this.stats.fallbacks++; item.fallback().then(item.resolve,item.reject); }
      }
    }
  }
}
