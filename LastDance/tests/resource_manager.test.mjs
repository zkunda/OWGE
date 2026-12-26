import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
globalThis.GPUBufferUsage ??= { VERTEX: 32, INDEX: 16, UNIFORM: 64, COPY_DST: 8, COPY_SRC: 4, STORAGE: 128 };
globalThis.GPUTextureUsage ??= { TEXTURE_BINDING: 4, COPY_DST: 2, COPY_SRC: 1, RENDER_ATTACHMENT: 16 };

import { MemoryFileSystem } from '../src/resource/VirtualFileSystem.js';
import {
  KTX2_MAGIC,
  KTX2_HEADER_BYTE_SIZE,
  KTX2_LEVEL_INDEX_ENTRY_SIZE,
  VK_FORMAT_TABLE,
  parseKTX2Header,
  readKTX2HeaderFromHandle,
  readKTX2LevelData,
} from '../src/resource/KTX2Parser.js';
import { ResourceManager, DefaultPBRShader } from '../src/resource/ResourceManager.js';
import { Scene } from '../src/scene/Scene.js';

function createMockGPU({ supportsASTC = true, supportsBC = true } = {}) {
  const destroyed = [];
  const writes = [];
  const createdTextures = [];
  let samplerCount = 0;
  let textureCount = 0;
  let bindGroupCount = 0;

  const device = {
    features: new Set([
      'indirect-first-instance',
      ...(supportsASTC ? ['texture-compression-astc'] : []),
      ...(supportsBC ? ['texture-compression-bc'] : []),
    ]),
    limits: { maxTextureDimension2D: 8192, maxTextureArrayLayers: 256 },
    createBindGroupLayout: (desc) => ({ ...desc }),
    createSampler: (desc) => ({ id: ++samplerCount, ...desc }),
    createTexture: (desc) => {
      const id = ++textureCount;
      const t = {
        id,
        ...desc,
        createView: (viewDesc = {}) => ({ textureId: id, format: desc.format, ...viewDesc }),
        destroy: () => destroyed.push(`tex:${desc.label || id}`),
      };
      createdTextures.push(t);
      return t;
    },
    createBuffer: (desc) => ({
      ...desc,
      destroy: () => destroyed.push(`buf:${desc.label}`),
    }),
    createBindGroup: (desc) => ({ id: ++bindGroupCount, ...desc }),
    createCommandEncoder: () => ({
      copyTextureToTexture: () => {},
      copyBufferToBuffer: () => {},
      finish: () => ({}),
    }),
    queue: {
      writeTexture: (dst, data, layout, size) => {
        writes.push({
          label: dst.texture.label,
          mipLevel: dst.mipLevel ?? 0,
          byteLength: data.byteLength,
          firstByte: data[0],
          bytesPerRow: layout.bytesPerRow,
          rowsPerImage: layout.rowsPerImage,
          size,
        });
      },
      writeBuffer: () => {},
      submit: () => {},
      onSubmittedWorkDone: () => Promise.resolve(),
    },
  };

  return {
    gpu: { device, supportsASTC, supportsBC, supportsIndirectFirstInstance: true },
    destroyed,
    writes,
    createdTextures,
  };
}

function buildTestKTX2({ vkFormat, width, height, layerCount = 0, mipPayloads }) {
  const levelCount = mipPayloads.length;
  const headerAndIndexSize = KTX2_HEADER_BYTE_SIZE + levelCount * KTX2_LEVEL_INDEX_ENTRY_SIZE;
  const offsets = new Array(levelCount);
  let cursor = headerAndIndexSize;
  for (let level = levelCount - 1; level >= 0; level--) {
    offsets[level] = cursor;
    cursor += mipPayloads[level].byteLength;
  }

  const out = new Uint8Array(cursor);
  out.set(KTX2_MAGIC, 0);
  const view = new DataView(out.buffer);
  view.setUint32(12, vkFormat, true);
  view.setUint32(16, 1, true);
  view.setUint32(20, width, true);
  view.setUint32(24, height, true);
  view.setUint32(28, 0, true);
  view.setUint32(32, layerCount, true);
  view.setUint32(36, 1, true);
  view.setUint32(40, levelCount, true);
  view.setUint32(44, 0, true);

  for (let level = 0; level < levelCount; level++) {
    const base = KTX2_HEADER_BYTE_SIZE + level * KTX2_LEVEL_INDEX_ENTRY_SIZE;
    const len = mipPayloads[level].byteLength;
    view.setUint32(base + 0, offsets[level] >>> 0, true);
    view.setUint32(base + 4, Math.floor(offsets[level] / 4294967296), true);
    view.setUint32(base + 8, len >>> 0, true);
    view.setUint32(base + 12, 0, true);
    view.setUint32(base + 16, len >>> 0, true);
    view.setUint32(base + 20, 0, true);
    out.set(mipPayloads[level], offsets[level]);
  }
  return out;
}

test('ResourceManager caches samplers, provides linearWhite, and recycles slots via free-list', async () => {
  const { gpu, destroyed } = createMockGPU();
  const rm = new ResourceManager(gpu);
  rm.init();

  assert.equal(rm.defaultTextures.white.view.format, 'rgba8unorm-srgb');
  assert.equal(rm.defaultTextures.linearWhite.view.format, 'rgba8unorm');

  const s1 = rm.getSampler({ addressModeU: 'clamp-to-edge' });
  const s2 = rm.getSampler({ addressModeU: 'clamp-to-edge' });
  const s3 = rm.getSampler({ addressModeU: 'repeat', maxAnisotropy: 4 });
  assert.equal(s1, s2);
  assert.notEqual(s1, s3);

  const m0 = rm.registerMesh({
    label: 'Mesh0',
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    indices: new Uint16Array([0, 1, 2]),
  });
  rm.retainMesh(m0);
  assert.equal(m0.meshId, 0);
  rm.releaseMesh(m0);
  assert.equal(rm.meshes[0], null);

  const m1 = rm.registerMesh({
    label: 'Mesh1',
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    indices: new Uint16Array([0, 1, 2]),
  });
  assert.equal(m1.meshId, 0);
  assert.equal(destroyed.includes('buf:Mesh0_VB'), false);
  rm.flushPendingDestroys();
  await Promise.resolve();
  assert.ok(destroyed.includes('buf:Mesh0_VB'));
});

test('ResourceManager propagates material dirty version on texture swap and defers old texture destroy', async () => {
  const { gpu, destroyed } = createMockGPU();
  const rm = new ResourceManager(gpu);
  rm.init();

  const texA = rm.registerTexture({
    label: 'AlbedoA',
    texture: gpu.device.createTexture({ label: 'AlbedoA', format: 'rgba8unorm-srgb' }),
    width: 64,
    height: 64,
    format: 'rgba8unorm-srgb',
    byteSize: 4096,
  });
  const texB = rm.registerTexture({
    label: 'AlbedoB',
    texture: gpu.device.createTexture({ label: 'AlbedoB', format: 'rgba8unorm-srgb' }),
    width: 256,
    height: 256,
    format: 'rgba8unorm-srgb',
    byteSize: 65536,
  });

  const mat = rm.createMaterial({
    label: 'HeroMat',
    effect: DefaultPBRShader,
    textures: { albedo: texA },
  });
  rm.retainMaterial(mat);
  assert.equal(texA.refCount, 1);
  assert.equal(rm.gpuTextureBytes, 4096 + 65536);
  assert.equal(mat.dirtyVersion, 0);
  assert.equal(rm.materialDirtyVersion, 0);

  const initialBg = mat.bindGroup;
  rm.setMaterialTextures(mat.materialId, { albedo: texB });

  assert.notEqual(mat.bindGroup, initialBg);
  assert.equal(mat.dirty, true);
  assert.equal(mat.dirtyVersion, 1);
  assert.equal(rm.materialDirtyVersion, 1);
  assert.equal(texA.disposed, true);
  assert.equal(texB.refCount, 1);
  assert.equal(rm.gpuTextureBytes, 65536);
  assert.equal(destroyed.includes('tex:AlbedoA'), false);

  rm.flushPendingDestroys();
  await Promise.resolve();
  assert.equal(destroyed.includes('tex:AlbedoA'), true);

  const altEffect = { id: 'custom_fx' };
  rm.updateMaterial(mat.materialId, { effect: altEffect, roughness: 0.25 });
  assert.equal(mat.effect, altEffect);
  assert.equal(mat.dirtyVersion, 2);
  assert.equal(rm.materialDirtyVersion, 2);

  rm.releaseMaterial(mat);
  assert.equal(rm.materials[mat.materialId], null);
  assert.equal(texB.disposed, true);
  assert.equal(rm.gpuTextureBytes, 0);
});

test('ResourceManager shares textures/meshes across scenes & samplers and frees only when all scenes release', async () => {
  const { gpu, destroyed } = createMockGPU();
  const rm = new ResourceManager(gpu);
  rm.init();

  let texLoadCalls = 0;
  let meshLoadCalls = 0;

  const loadTex = (opts) =>
    rm.loadSharedTexture('/common/metal.ldtex', opts, async (uri) => {
      texLoadCalls++;
      return {
        label: uri,
        texture: gpu.device.createTexture({ label: 'SharedMetal', format: opts.colorSpace === 'srgb' ? 'rgba8unorm-srgb' : 'rgba8unorm' }),
        width: 128,
        height: 128,
        format: opts.colorSpace === 'srgb' ? 'rgba8unorm-srgb' : 'rgba8unorm',
        byteSize: 16384,
      };
    });

  // 并发加载同键纹理应合并为一次，且 srgb 与 linear 分开键
  const [t1, t2, tLin] = await Promise.all([
    loadTex({ colorSpace: 'srgb' }),
    loadTex({ colorSpace: 'srgb' }),
    loadTex({ colorSpace: 'linear' }),
  ]);
  assert.equal(texLoadCalls, 2);
  assert.equal(t1, t2);
  assert.notEqual(t1, tLin);

  // 两个材质不同 Sampler 共享同一张 GPUTexture
  const matRepeat = rm.createMaterial({
    label: 'MatRepeat',
    textures: { albedo: t1 },
    samplerOptions: { addressModeU: 'repeat' },
  });
  const matClamp = rm.createMaterial({
    label: 'MatClamp',
    textures: { albedo: t2 },
    samplerOptions: { addressModeU: 'clamp-to-edge' },
  });
  assert.equal(t1.refCount, 2);
  assert.notEqual(matRepeat.sampler, matClamp.sampler);

  const loadMesh = () =>
    rm.loadSharedMesh('/common/barrel.mesh', async () => {
      meshLoadCalls++;
      return {
        label: 'SharedBarrel',
        positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
        normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
        indices: new Uint16Array([0, 1, 2]),
      };
    });

  const [mesh1, mesh2] = await Promise.all([loadMesh(), loadMesh()]);
  assert.equal(meshLoadCalls, 1);
  assert.equal(mesh1, mesh2);

  // 两个 Scene 共享同一个 Mesh 与 Material
  const s1 = new Scene(gpu, { name: 'S1', maxPages: 4, resources: rm });
  const s2 = new Scene(gpu, { name: 'S2', maxPages: 4, resources: rm });
  const n1 = s1.createMeshNode({ mesh: mesh1, material: matRepeat });
  s1.createMeshNode({ mesh: mesh2, material: matRepeat }); // 同桶第 2 个实例，不重复 retain
  s2.createMeshNode({ mesh: mesh2, material: matRepeat });
  assert.equal(mesh1.refCount, 2);
  assert.equal(matRepeat.refCount, 2);

  // 销毁 s1 的节点 -> s2 仍在引用，资源不销毁
  s1.destroyNode(n1);
  s1.dispose();
  assert.equal(mesh1.refCount, 1);
  assert.equal(mesh1.disposed, false);
  assert.equal(matRepeat.refCount, 1);
  assert.equal(t1.refCount, 2); // matRepeat + matClamp

  // 销毁 s2 且释放 matClamp -> 全部归零，缓存清除并销毁底层 GPU 资源
  s2.dispose();
  assert.equal(mesh1.disposed, true);
  assert.equal(rm.getSharedMesh('/common/barrel.mesh'), null);
  assert.equal(matRepeat.disposed, true);
  assert.equal(t1.refCount, 1); // 只剩 matClamp

  rm.releaseMaterial(matClamp, true);
  assert.equal(t1.disposed, true);
  assert.equal(rm.getSharedTexture('/common/metal.ldtex', { colorSpace: 'srgb' }), null);

  rm.flushPendingDestroys();
  await Promise.resolve();
  assert.ok(destroyed.includes('tex:SharedMetal'));
  assert.ok(destroyed.includes('buf:SharedBarrel_VB'));
});

test('KTX2Parser parses header & level index via FileHandle.readRange without calling readAll', async () => {
  const mip0 = new Uint8Array(64).fill(0xAA);
  const mip1 = new Uint8Array(16).fill(0xBB);
  const mip2 = new Uint8Array(4).fill(0xCC);
  const ktx2Bytes = buildTestKTX2({ vkFormat: 43, width: 4, height: 4, mipPayloads: [mip0, mip1, mip2] });

  const headerSync = parseKTX2Header(ktx2Bytes);
  assert.equal(headerSync.formatInfo.gpuFormat, 'rgba8unorm-srgb');
  assert.equal(headerSync.levelCount, 3);
  assert.equal(headerSync.levels[0].bytesPerRow, 16);
  assert.equal(headerSync.levels[2].width, 1);

  const memFS = new MemoryFileSystem('ktx2-test');
  memFS.setFile('/textures/albedo.ktx2', ktx2Bytes);

  let readAllCalled = 0;
  let readRangeCalls = 0;
  const spyProvider = {
    has: (p) => memFS.has(p),
    stat: (p) => memFS.stat(p),
    readAll: async (p) => {
      readAllCalled++;
      return memFS.readAll(p);
    },
    readRange: async (p, off, len) => {
      readRangeCalls++;
      return memFS.readRange(p, off, len);
    },
  };

  const rm = new ResourceManager(createMockGPU().gpu);
  rm.vfs.mount('/', spyProvider);

  const handle = rm.vfs.resolveHandle('/textures/albedo.ktx2');
  const header = await readKTX2HeaderFromHandle(handle);
  assert.equal(readAllCalled, 0);
  assert.equal(readRangeCalls, 2);
  assert.equal(header.levels[1].width, 2);

  const level1Data = new Uint8Array(await readKTX2LevelData(handle, header, 1));
  assert.equal(level1Data.byteLength, 16);
  assert.equal(level1Data[0], 0xBB);
});

test('ResourceManager.loadTexture streams KTX2 mips, deduplicates concurrent loads, and checks ASTC support', async () => {
  const astcBytes = buildTestKTX2({
    vkFormat: 158,
    width: 8,
    height: 8,
    mipPayloads: [
      new Uint8Array(64).fill(0x11),
      new Uint8Array(16).fill(0x22),
      new Uint8Array(16).fill(0x33),
    ],
  });

  const memFS = new MemoryFileSystem('astc-test');
  memFS.setFile('/textures/brick_astc.ktx2', astcBytes);

  const { gpu, writes } = createMockGPU({ supportsASTC: true });
  const rm = new ResourceManager(gpu);
  rm.init();
  rm.vfs.mount('/', memFS);

  const [t1, t2] = await Promise.all([
    rm.loadTexture('/textures/brick_astc.ktx2'),
    rm.loadTexture('/textures/brick_astc.ktx2'),
  ]);
  assert.equal(t1, t2);
  assert.equal(t1.format, 'astc-4x4-unorm-srgb');
  assert.equal(t1.width, 8);
  assert.equal(t1.height, 8);
  assert.equal(t1.byteSize, 96);

  const brickWrites = writes.filter((w) => w.label === '/textures/brick_astc.ktx2');
  assert.equal(brickWrites.length, 3);
  assert.deepEqual(brickWrites.map((w) => w.mipLevel), [2, 1, 0]);
  assert.deepEqual(brickWrites[0].size, [4, 4, 1]);
  assert.equal(brickWrites[0].firstByte, 0x33);
  assert.deepEqual(brickWrites[2].size, [8, 8, 1]);
  assert.equal(brickWrites[2].bytesPerRow, 32);
  assert.equal(brickWrites[2].firstByte, 0x11);

  const noAstc = createMockGPU({ supportsASTC: false });
  const rmNoAstc = new ResourceManager(noAstc.gpu);
  rmNoAstc.init();
  rmNoAstc.vfs.mount('/', memFS);
  await assert.rejects(
    () => rmNoAstc.loadTexture('/textures/brick_astc.ktx2'),
    /does not support ASTC/
  );
});

test('KTX2Parser BCn/ASTC formats and 2d-array TextureStreaming with generic user observer', async () => {
  assert.equal(VK_FORMAT_TABLE[139].gpuFormat, 'bc4-r-unorm');
  assert.equal(VK_FORMAT_TABLE[141].gpuFormat, 'bc5-rg-unorm');
  assert.equal(VK_FORMAT_TABLE[143].gpuFormat, 'bc6h-rgb-ufloat');
  assert.equal(VK_FORMAT_TABLE[145].gpuFormat, 'bc7-rgba-unorm');
  assert.equal(VK_FORMAT_TABLE[161].gpuFormat, 'astc-5x5-unorm');
  assert.equal(VK_FORMAT_TABLE[177].gpuFormat, 'astc-10x8-unorm');
  assert.equal(VK_FORMAT_TABLE[179].gpuFormat, 'astc-10x10-unorm');
  assert.equal(VK_FORMAT_TABLE[183].gpuFormat, 'astc-12x12-unorm');

  const payload = new Uint8Array(48).fill(0x55);
  const ktx2 = buildTestKTX2({ vkFormat: 145, width: 4, height: 4, layerCount: 3, mipPayloads: [payload] });
  const header = parseKTX2Header(ktx2);
  assert.equal(header.layerCount, 3);
  assert.equal(header.formatInfo.isBC, true);

  const { gpu, createdTextures } = createMockGPU({ supportsASTC: true, supportsBC: true });
  const rm = new ResourceManager(gpu);
  rm.init();
  rm.setTextureBudgetBytes(512 * 1024 * 1024);
  assert.equal(rm.streaming.maxResidentBytes, 512 * 1024 * 1024);

  const memFS = new MemoryFileSystem('ktx2-array-test');
  memFS.setFile('/bake/tile0_un3.ktx2', ktx2);
  rm.vfs.mount('/', memFS, 10);

  let notified = 0;
  const entry = rm._textureStore.streamingEntry('/bake/tile0_un3.ktx2', false);
  entry.stream.users.add({ onTextureUpdated: () => { notified++; }, getStreamingDistance: () => 0 });
  await rm.streaming.base(entry);

  assert.equal(entry.isArray, true);
  assert.equal(entry.layerCount, 3);
  assert.equal(entry.view.dimension, '2d-array');
  assert.equal(entry.view.arrayLayerCount, 3);
  assert.equal(notified, 1);
  const gpuTex = createdTextures.find((t) => t.label === '/bake/tile0_un3.ktx2');
  assert.deepEqual(gpuTex.size, [4, 4, 3]);
});
