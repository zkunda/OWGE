import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
globalThis.GPUBufferUsage ??= { VERTEX: 32, INDEX: 16, UNIFORM: 64, COPY_DST: 8, STORAGE: 128 };
globalThis.GPUTextureUsage ??= { TEXTURE_BINDING: 4, COPY_DST: 2 };

import {
  VirtualFileSystem,
  MemoryFileSystem,
  normalizeLogicalPath,
} from '../src/resource/VirtualFileSystem.js';
import { HttpFileSystem } from '../src/resource/HttpFileSystem.js';
import { ElectronLocalFileSystem } from '../src/resource/ElectronLocalFileSystem.js';
import { PakFileSystem, packFilesToPak } from '../src/resource/PakFileSystem.js';
import { ManifestManager } from '../src/resource/ManifestManager.js';
import { ResourceManager } from '../src/resource/ResourceManager.js';

function createNodeBridgeForDir(rootDir) {
  const absRoot = path.resolve(rootDir);

  function resolveSafe(logicalPath) {
    const norm = normalizeLogicalPath(logicalPath).slice(1);
    const full = path.resolve(absRoot, norm);
    const prefix = absRoot.endsWith(path.sep) ? absRoot : absRoot + path.sep;
    if (full !== absRoot && !full.startsWith(prefix)) {
      throw new Error(`Escape root: ${logicalPath}`);
    }
    return full;
  }

  async function scan(dir, relPrefix = '', out = []) {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true });
    for (const e of entries) {
      const full = path.join(dir, e.name);
      const logical = `${relPrefix}/${e.name}`;
      if (e.isDirectory()) {
        await scan(full, logical, out);
      } else if (e.isFile()) {
        const st = await fs.promises.stat(full);
        out.push({ path: logical, size: st.size, mtimeMs: st.mtimeMs });
      }
    }
    return out;
  }

  return {
    async getRoot() {
      return { root: absRoot.replaceAll('\\', '/'), exists: fs.existsSync(absRoot) };
    },
    async listIndex() {
      return scan(absRoot);
    },
    async stat(logicalPath) {
      const full = resolveSafe(logicalPath);
      try {
        const st = await fs.promises.stat(full);
        return st.isFile() ? { size: st.size, mtimeMs: st.mtimeMs } : null;
      } catch (err) {
        if (err && err.code === 'ENOENT') return null;
        throw err;
      }
    },
    async readAll(logicalPath) {
      const buf = await fs.promises.readFile(resolveSafe(logicalPath));
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    },
    async readRange(logicalPath, offset, length) {
      const fh = await fs.promises.open(resolveSafe(logicalPath), 'r');
      try {
        const buf = Buffer.allocUnsafe(length);
        const { bytesRead } = await fh.read(buf, 0, length, offset);
        return new Uint8Array(buf.buffer, buf.byteOffset, bytesRead);
      } finally {
        await fh.close();
      }
    },
  };
}

test('VirtualFileSystem resolves Overlay > Longest Prefix > fallback and locks FileHandle', async () => {
  const vfs = new VirtualFileSystem();

  const rootFS = new MemoryFileSystem('root');
  rootFS.setFile('/characters/hero/armor.material.json', '{"source":"root"}');
  rootFS.setFile('/common/readme.txt', 'from-root');

  const heroFS = new MemoryFileSystem('hero');
  heroFS.setFile('/characters/hero/armor.material.json', '{"source":"hero"}');

  const patchFS = new MemoryFileSystem('patch');
  patchFS.setFile('/characters/hero/armor.material.json', '{"source":"patch"}');

  vfs.mount('/', rootFS);
  vfs.mount('/characters/hero/', heroFS);

  // Longest prefix beats root
  const handleBeforePatch = vfs.resolveHandle('/characters/hero/armor.material.json');
  assert.ok(handleBeforePatch);
  assert.equal((await handleBeforePatch.readJSON()).source, 'hero');
  assert.equal(await vfs.readText('/common/readme.txt'), 'from-root');

  // Overlay beats longest prefix
  vfs.mountOverlay(patchFS, 999);
  assert.equal((await vfs.readJSON('/characters/hero/armor.material.json')).source, 'patch');

  // Previously resolved FileHandle stays locked to heroFS
  assert.equal((await handleBeforePatch.readJSON()).source, 'hero');

  // Path traversal rejected
  assert.throws(() => normalizeLogicalPath('/characters/../secret.txt'), /Path traversal/);
});

test('ElectronLocalFileSystem indexes local directory, supports readAll/readRange, and mounts via ResourceManager', async () => {
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'lastdance-vfs-'));
  try {
    const matDir = path.join(tmpDir, 'materials');
    await fs.promises.mkdir(matDir, { recursive: true });
    const matFile = path.join(matDir, 'hero.material.json');
    const matContent = JSON.stringify({
      version: 1,
      name: 'HeroArmor',
      shader: '/engine/shaders/pbr.wgsl',
      params: { metallic: 0.9, roughness: 0.25 },
    });
    await fs.promises.writeFile(matFile, matContent, 'utf8');

    const binFile = path.join(tmpDir, 'sample.bin');
    const rawBytes = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    await fs.promises.writeFile(binFile, rawBytes);

    const bridge = createNodeBridgeForDir(tmpDir);
    const localFS = new ElectronLocalFileSystem({ bridge });
    const count = await localFS.init();

    assert.equal(count, 2);
    assert.equal(localFS.rootExists, true);
    assert.equal(localFS.has('/materials/hero.material.json'), true);
    assert.equal(localFS.has('/materials/missing.material.json'), false);
    assert.equal(localFS.stat('/sample.bin').size, 12);

    // readRange reads exact middle slice [4, 10)
    const sliceBuf = await localFS.readRange('/sample.bin', 4, 6);
    assert.deepEqual(Array.from(new Uint8Array(sliceBuf)), [4, 5, 6, 7, 8, 9]);

    // Mount via ResourceManager and verify overlay priority over a lower-priority MemoryFileSystem
    const rm = new ResourceManager({ device: {} });
    const fallbackFS = new MemoryFileSystem('fallback');
    fallbackFS.setFile('/materials/hero.material.json', '{"name":"Fallback"}');
    rm.vfs.mount('/', fallbackFS);

    const mounted = await rm.mountElectronLocalFS({ bridge, priority: 1000 });
    assert.ok(mounted);
    const parsed = await rm.vfs.readJSON('/materials/hero.material.json');
    assert.equal(parsed.name, 'HeroArmor');
    assert.equal(parsed.shader, '/engine/shaders/pbr.wgsl');

    // Add a new file on disk and refreshIndex
    await fs.promises.writeFile(path.join(tmpDir, 'hot.txt'), 'hot-reload', 'utf8');
    assert.equal(rm.vfs.exists('/hot.txt'), false);
    await mounted.refreshIndex();
    assert.equal(rm.vfs.exists('/hot.txt'), true);
    assert.equal(await rm.vfs.readText('/hot.txt'), 'hot-reload');
  } finally {
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
  }
});


test('Unindexed VFS walks overlays and prefixes once, then pins concurrent range reads',async()=>{
  const calls = [];
  const http = status=>new HttpFileSystem({fetchImpl:async(url,opts)=>{
    calls.push([status,opts.headers?.Range]);
    return new Response('x',{status});
  }});
  const top = http(410), nested = http(404), winner = http(206);
  const root = new MemoryFileSystem();
  root.setFile('/a/b','old');
  const vfs = new VirtualFileSystem();
  vfs.mountOverlay(top,1).mount('/a/',winner,2).mount('/a/',nested,3).mount('/a/',top,4).mount('/',root,999);
  const handle = vfs.resolveHandle('/a/b');
  assert.deepEqual(calls,[]);
  await Promise.all([handle.readRange(0,1),handle.readRange(1,1)]);
  assert.deepEqual(calls,[[410,'bytes=0-0'],[404,'bytes=0-0'],[206,'bytes=0-0'],[206,'bytes=1-1']]);
  assert.equal(handle.provider,winner);
  winner.fetchImpl = async()=>new Response(null,{status:404});
  await assert.rejects(handle.readAll(),{code:'ENOENT'});
  assert.equal(await vfs.readText('/a/b'),'old');
});

test('HTTP unknown paths can be probed, only absence permits fallback',async()=>{
  const vfs = new VirtualFileSystem();
  const layer = new HttpFileSystem({fetchImpl:async(_,opts)=>new Response(null,{status:opts.method==='HEAD'?405:206})});
  vfs.mount('/',layer);
  assert.equal(vfs.exists('/a'),false);
  assert.equal(await vfs.existsAsync('/a'),true);
  const root = new MemoryFileSystem();
  root.setFile('/a','{"old":true}');
  vfs.mount('/',root,-10);
  for (const code of [403,500]) {
    layer.fetchImpl = async()=>new Response(null,{status:code});
    await assert.rejects(vfs.readJSON('/a'),new RegExp(String(code)));
    await assert.rejects(vfs.existsAsync('/a'),new RegExp(String(code)));
  }
  layer.fetchImpl = async()=>{throw Error('offline');};
  await assert.rejects(vfs.readAll('/a'),/offline/);
  await assert.rejects(vfs.readAll('/a',{signal:AbortSignal.abort()}),{name:'AbortError'});
  layer.fetchImpl = async()=>new Response(null,{status:404});
  assert.deepEqual(await vfs.readJSON('/a'),{old:true});
  assert.equal(await vfs.existsAsync('/missing'),false);
});

function createMemoryCacheDB() {
  const store = new Map();
  return {
    store,
    async get(name) {
      return store.get(name) ?? null;
    },
    async put(rec) {
      store.set(rec.name, { ...rec, updatedAt: Date.now() });
      return true;
    },
    async delete(name) {
      return store.delete(name);
    },
    async listNames() {
      return Array.from(store.keys());
    },
    async pruneOrphans(validNames) {
      const removed = [];
      for (const name of Array.from(store.keys())) {
        if (!validNames.has(name)) {
          store.delete(name);
          removed.push(name);
        }
      }
      return removed;
    },
  };
}

test('PakFileSystem packs and streams files via Blob.slice() with readAll and readRange', async () => {
  const bin = new Uint8Array([10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
  const pakBytes = packFilesToPak([
    { path: '/materials/cargo.material.json', data: '{"name":"Cargo"}' },
    { path: '/data/sample.bin', data: bin },
  ]);

  const pakFS = await PakFileSystem.fromBlob(new Blob([pakBytes]), 'boot');
  assert.equal(pakFS.fileCount, 2);
  assert.equal(pakFS.has('/materials/cargo.material.json'), true);
  assert.equal(pakFS.stat('/data/sample.bin').size, 10);

  const vfs = new VirtualFileSystem();
  vfs.mount('/', pakFS);
  assert.equal((await vfs.readJSON('/materials/cargo.material.json')).name, 'Cargo');

  const slice = new Uint8Array(await vfs.readRange('/data/sample.bin', 3, 4));
  assert.deepEqual(Array.from(slice), [40, 50, 60, 70]);
});

test('HttpFileSystem handles 206 Partial Content and 200 OK fallback for readRange', async () => {
  const payload = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  let supportRange = true;

  const mockFetch = async (url, init = {}) => {
    const range = init.headers?.Range;
    if (range && supportRange) {
      const m = /^bytes=(\d+)-(\d+)$/.exec(range);
      const s = Number(m[1]);
      const e = Number(m[2]);
      return {
        ok: true,
        status: 206,
        arrayBuffer: async () => payload.slice(s, e + 1).buffer,
      };
    }
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => payload.slice(0).buffer,
    };
  };

  const httpFS = new HttpFileSystem({ baseUrl: 'https://cdn.example/assets', fetchImpl: mockFetch });
  httpFS.setIndex([{ path: '/textures/test.ktx2', size: payload.byteLength }]);

  const r206 = new Uint8Array(await httpFS.readRange('/textures/test.ktx2', 2, 4));
  assert.deepEqual(Array.from(r206), [2, 3, 4, 5]);

  supportRange = false;
  const r200 = new Uint8Array(await httpFS.readRange('/textures/test.ktx2', 5, 3));
  assert.deepEqual(Array.from(r200), [5, 6, 7]);
});

test('ManifestManager caches paks in PakCacheDB, supports submanifest scopes, and prunes orphans', async () => {
  const bootPakV1 = packFilesToPak([{ path: '/materials/boot.material.json', data: '{"v":1}' }]);
  const bootPakV2 = packFilesToPak([{ path: '/materials/boot.material.json', data: '{"v":2}' }]);
  const forestPak = packFilesToPak([{ path: '/maps/forest/tree.material.json', data: '{"tree":true}' }]);

  const cacheDB = createMemoryCacheDB();
  await cacheDB.put({ name: 'obsolete_old_pak', version: '0', hash: '0', size: 4, blob: new Blob([new Uint8Array(4)]) });

  let currentBootVersion = 'v1';
  let bootFetchCount = 0;

  const mockFetch = async (url) => {
    if (url.startsWith('./manifest.json')) {
      const pakBytes = currentBootVersion === 'v1' ? bootPakV1 : bootPakV2;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          version: 1,
          paks: [{
            name: 'boot',
            url: './paks/boot.pak',
            version: currentBootVersion,
            hash: currentBootVersion,
            size: pakBytes.byteLength,
            mount: '/',
          }],
          submanifests: [{
            name: 'forest',
            url: './manifests/forest.json',
            version: 'f1',
            hash: 'f1',
            mount: '/maps/forest/',
          }],
        }),
      };
    }
    if (url.startsWith('./paks/boot.pak')) {
      bootFetchCount++;
      const bytes = currentBootVersion === 'v1' ? bootPakV1 : bootPakV2;
      return { ok: true, status: 200, arrayBuffer: async () => bytes.slice(0).buffer };
    }
    if (url.startsWith('./manifests/forest.json')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          paks: [{
            name: 'forest_trees',
            url: './paks/forest_trees.pak',
            version: 't1',
            hash: 't1',
            size: forestPak.byteLength,
            mount: '/maps/forest/',
          }],
        }),
      };
    }
    if (url.startsWith('./paks/forest_trees.pak')) {
      return { ok: true, status: 200, arrayBuffer: async () => forestPak.slice(0).buffer };
    }
    return { ok: false, status: 404 };
  };

  const vfs1 = new VirtualFileSystem();
  const mm1 = new ManifestManager(vfs1, { cacheDB, fetchImpl: mockFetch });
  await mm1.loadRootManifest('./manifest.json');
  assert.equal(bootFetchCount, 1);
  assert.equal(cacheDB.store.has('obsolete_old_pak'), false);
  assert.equal((await vfs1.readJSON('/materials/boot.material.json')).v, 1);
  assert.equal(mm1.getSummary().cacheHits, 0);

  const vfs2 = new VirtualFileSystem();
  const mm2 = new ManifestManager(vfs2, { cacheDB, fetchImpl: mockFetch });
  await mm2.loadRootManifest('./manifest.json');
  assert.equal(bootFetchCount, 1);
  assert.equal(mm2.getSummary().cacheHits, 1);
  assert.equal((await vfs2.readJSON('/materials/boot.material.json')).v, 1);

  await mm2.enterScope('forest');
  assert.equal((await vfs2.readJSON('/maps/forest/tree.material.json')).tree, true);
  mm2.leaveScope('forest');
  assert.equal(vfs2.exists('/maps/forest/tree.material.json'), false);

  currentBootVersion = 'v2';
  const vfs3 = new VirtualFileSystem();
  const mm3 = new ManifestManager(vfs3, { cacheDB, fetchImpl: mockFetch });
  await mm3.loadRootManifest('./manifest.json');
  assert.equal(bootFetchCount, 2);
  assert.equal((await vfs3.readJSON('/materials/boot.material.json')).v, 2);
});

test('ElectronLocalFileSystem prefers owge-vfs protocol fetch over IPC when protocolBase is provided', async () => {
  const payload = new Uint8Array([10, 11, 12, 13, 14, 15, 16, 17]);
  let ipcReadCalls = 0;
  const requested = [];

  const bridge = {
    async getRoot() {
      return { root: '/mock/assets', exists: true, protocolBase: 'owge-vfs://local' };
    },
    async listIndex() {
      return [{ path: '/terrain/tile 01.ktx2', size: payload.byteLength, mtimeMs: 1 }];
    },
    async readAll() {
      ipcReadCalls++;
      throw new Error('IPC readAll should not be called when protocolBase is active');
    },
    async readRange() {
      ipcReadCalls++;
      throw new Error('IPC readRange should not be called when protocolBase is active');
    },
  };

  const fetchImpl = async (url, init = {}) => {
    requested.push({ url, range: init.headers?.Range || null });
    const range = init.headers?.Range;
    if (range) {
      const m = /^bytes=(\d+)-(\d+)$/.exec(range);
      const s = Number(m[1]);
      const e = Number(m[2]);
      return { ok: true, status: 206, arrayBuffer: async () => payload.slice(s, e + 1).buffer };
    }
    return { ok: true, status: 200, arrayBuffer: async () => payload.slice(0).buffer };
  };

  const localFS = new ElectronLocalFileSystem({ bridge, fetchImpl });
  await localFS.init();
  assert.equal(localFS.protocolBase, 'owge-vfs://local');

  const all = new Uint8Array(await localFS.readAll('/terrain/tile 01.ktx2'));
  assert.deepEqual(Array.from(all), Array.from(payload));

  const slice = new Uint8Array(await localFS.readRange('/terrain/tile 01.ktx2', 2, 4));
  assert.deepEqual(Array.from(slice), [12, 13, 14, 15]);

  assert.equal(ipcReadCalls, 0);
  assert.deepEqual(requested, [
    { url: 'owge-vfs://local/terrain/tile%2001.ktx2', range: null },
    { url: 'owge-vfs://local/terrain/tile%2001.ktx2', range: 'bytes=2-5' },
  ]);
});
