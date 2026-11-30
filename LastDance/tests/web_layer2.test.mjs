import test from 'node:test';
import assert from 'node:assert/strict';

import { VirtualFileSystem } from '../src/resource/VirtualFileSystem.js';
import { HttpFileSystem } from '../src/resource/HttpFileSystem.js';
import { PakFileSystem, packFilesToPak } from '../src/resource/PakFileSystem.js';
import { ManifestManager } from '../src/resource/ManifestManager.js';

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

  // 1st boot: downloads boot.pak and prunes obsolete_old_pak
  const vfs1 = new VirtualFileSystem();
  const mm1 = new ManifestManager(vfs1, { cacheDB, fetchImpl: mockFetch });
  await mm1.loadRootManifest('./manifest.json');
  assert.equal(bootFetchCount, 1);
  assert.equal(cacheDB.store.has('obsolete_old_pak'), false);
  assert.equal((await vfs1.readJSON('/materials/boot.material.json')).v, 1);
  assert.equal(mm1.getSummary().cacheHits, 0);

  // 2nd boot with same version: hits cacheDB with 0 network downloads
  const vfs2 = new VirtualFileSystem();
  const mm2 = new ManifestManager(vfs2, { cacheDB, fetchImpl: mockFetch });
  await mm2.loadRootManifest('./manifest.json');
  assert.equal(bootFetchCount, 1);
  assert.equal(mm2.getSummary().cacheHits, 1);
  assert.equal((await vfs2.readJSON('/materials/boot.material.json')).v, 1);

  // Scope enter / leave
  await mm2.enterScope('forest');
  assert.equal((await vfs2.readJSON('/maps/forest/tree.material.json')).tree, true);
  mm2.leaveScope('forest');
  assert.equal(vfs2.exists('/maps/forest/tree.material.json'), false);

  // 3rd boot with bumped version: re-downloads and overwrites cache
  currentBootVersion = 'v2';
  const vfs3 = new VirtualFileSystem();
  const mm3 = new ManifestManager(vfs3, { cacheDB, fetchImpl: mockFetch });
  await mm3.loadRootManifest('./manifest.json');
  assert.equal(bootFetchCount, 2);
  assert.equal((await vfs3.readJSON('/materials/boot.material.json')).v, 2);
});
