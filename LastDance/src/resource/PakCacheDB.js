/**
 * PakCacheDB：基于 IndexedDB 的小包（`.pak` / 子清单）持久化缓存层。
 *
 * 设计要点：
 * - DB_NAME = 'LastDance_PakCache', DB_VERSION = 1, ObjectStore = 'paks' (keyPath: 'name')
 * - 记录结构：{ name, version, hash, size, updatedAt, blob }
 * - 事务外下载、事务内原地 put 覆盖；对无痕模式 / QuotaExceededError / 非浏览器环境静默降级不阻断启动
 */

const DB_NAME = 'LastDance_PakCache';
const DB_VERSION = 1;
const STORE_NAME = 'paks';

export class PakCacheDB {
  /**
   * @param {{ dbName?: string, indexedDBImpl?: IDBFactory | null }} [options]
   */
  constructor({ dbName = DB_NAME, indexedDBImpl = globalThis.indexedDB ?? null } = {}) {
    this.dbName = dbName;
    this._idb = indexedDBImpl;
    /** @type {Promise<IDBDatabase | null> | null} */
    this._dbPromise = null;
    this.disabled = !this._idb;
  }

  async _open() {
    if (this.disabled || !this._idb) return null;
    if (this._dbPromise) return this._dbPromise;

    this._dbPromise = new Promise((resolve) => {
      try {
        const req = this._idb.open(this.dbName, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'name' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => {
          this.disabled = true;
          resolve(null);
        };
      } catch {
        this.disabled = true;
        resolve(null);
      }
    });
    return this._dbPromise;
  }

  /**
   * @param {string} name
   * @returns {Promise<{ name: string, version: string|number, hash?: string, size: number, updatedAt: number, blob: Blob } | null>}
   */
  async get(name) {
    const db = await this._open();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(name);
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  /**
   * 原地覆盖写入记录（无痕模式或空间不足时静默返回 false，不阻断运行）
   */
  async put(record) {
    const db = await this._open();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put({
          ...record,
          updatedAt: Date.now(),
        });
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }

  async delete(name) {
    const db = await this._open();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(name);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }

  async listNames() {
    const db = await this._open();
    if (!db) return [];
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAllKeys();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result.map(String) : []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
  }

  /**
   * 清理 IndexedDB 中已下线的废弃包
   * @param {Set<string>} validNames
   * @returns {Promise<string[]>}
   */
  async pruneOrphans(validNames) {
    const existing = await this.listNames();
    const removed = [];
    for (const name of existing) {
      if (!validNames.has(name)) {
        const ok = await this.delete(name);
        if (ok) removed.push(name);
      }
    }
    return removed;
  }
}
