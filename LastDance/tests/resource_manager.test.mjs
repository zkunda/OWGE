import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
globalThis.GPUBufferUsage ??= { VERTEX: 32, INDEX: 16, UNIFORM: 64, COPY_DST: 8 };
globalThis.GPUTextureUsage ??= { TEXTURE_BINDING: 4, COPY_DST: 2 };

import { ResourceManager, DefaultPBRShader } from '../src/resource/ResourceManager.js';
import { Scene } from '../src/scene/Scene.js';

function createMockGPU() {
  const destroyed = [];
  let samplerCount = 0;
  let textureCount = 0;
  let bindGroupCount = 0;

  const device = {
    features: new Set(['indirect-first-instance', 'texture-compression-astc']),
    createBindGroupLayout: (desc) => ({ ...desc }),
    createSampler: (desc) => ({ id: ++samplerCount, ...desc }),
    createTexture: (desc) => {
      const id = ++textureCount;
      return {
        id,
        ...desc,
        createView: () => ({ textureId: id, format: desc.format }),
        destroy: () => destroyed.push(`tex:${desc.label || id}`),
      };
    },
    createBuffer: (desc) => ({
      ...desc,
      destroy: () => destroyed.push(`buf:${desc.label}`),
    }),
    createBindGroup: (desc) => ({ id: ++bindGroupCount, ...desc }),
    queue: {
      writeTexture: () => {},
      writeBuffer: () => {},
      onSubmittedWorkDone: () => Promise.resolve(),
    },
  };

  return {
    gpu: { device, supportsASTC: true, supportsIndirectFirstInstance: true },
    destroyed,
  };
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
