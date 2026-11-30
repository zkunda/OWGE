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
import { ElectronLocalFileSystem } from '../src/resource/ElectronLocalFileSystem.js';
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
