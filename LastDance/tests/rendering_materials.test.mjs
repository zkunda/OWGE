import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
globalThis.GPUBufferUsage ??= { VERTEX: 32, INDEX: 16, UNIFORM: 64, COPY_DST: 8, COPY_SRC: 4, STORAGE: 128, INDIRECT: 256 };
globalThis.GPUTextureUsage ??= { TEXTURE_BINDING: 4, COPY_DST: 2, COPY_SRC: 1, RENDER_ATTACHMENT: 16 };

import { MaterialDataSchema } from '../src/rhi/StructSchema.js';
import { getSharedLayouts } from '../src/rhi/SharedLayouts.js';
import { ShaderAssembler } from '../src/render/ShaderAssembler.js';
import { SurfacePipelineCache } from '../src/render/SurfacePipelineCache.js';
import { buildCullingWGSL } from '../src/shaders/compute/scene_compute.wgsl.js';
import { MemoryFileSystem } from '../src/resource/VirtualFileSystem.js';
import { KTX2_MAGIC, KTX2_HEADER_BYTE_SIZE, KTX2_LEVEL_INDEX_ENTRY_SIZE } from '../src/resource/KTX2Parser.js';
import { ResourceManager, DEFAULT_PBR_SHADER_PATH } from '../src/resource/ResourceManager.js';
import { Scene } from '../src/scene/Scene.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

function buildTinyKTX2(vkFormat = 43) {
  const payload = new Uint8Array(16).fill(0x7f);
  const offset = KTX2_HEADER_BYTE_SIZE + KTX2_LEVEL_INDEX_ENTRY_SIZE;
  const out = new Uint8Array(offset + payload.byteLength);
  out.set(KTX2_MAGIC, 0);
  const v = new DataView(out.buffer);
  v.setUint32(12, vkFormat, true);
  v.setUint32(16, 1, true);
  v.setUint32(20, 2, true);
  v.setUint32(24, 2, true);
  v.setUint32(36, 1, true);
  v.setUint32(40, 1, true);
  v.setUint32(KTX2_HEADER_BYTE_SIZE + 0, offset, true);
  v.setUint32(KTX2_HEADER_BYTE_SIZE + 8, payload.byteLength, true);
  v.setUint32(KTX2_HEADER_BYTE_SIZE + 16, payload.byteLength, true);
  out.set(payload, offset);
  return out;
}

function createMockGPU({ supportsASTC = true, supportsBC = true } = {}) {
  const uniformWrites = [];
  const createdBindGroups = [];
  let idCounter = 0;

  const device = {
    features: new Set([
      'indirect-first-instance',
      ...(supportsASTC ? ['texture-compression-astc'] : []),
      ...(supportsBC ? ['texture-compression-bc'] : []),
    ]),
    limits: { maxTextureDimension2D: 8192, maxTextureArrayLayers: 256 },
    createBindGroupLayout: (desc) => ({ id: ++idCounter, ...desc }),
    createSampler: (desc) => ({ id: ++idCounter, ...desc }),
    createBuffer: (desc) => ({ id: ++idCounter, ...desc, destroy: () => {} }),
    createTexture: (desc) => {
      const id = ++idCounter;
      return {
        id,
        ...desc,
        createView: (viewDesc = {}) => ({ textureId: id, format: desc.format, ...viewDesc }),
        destroy: () => {},
      };
    },
    createBindGroup: (desc) => {
      const bg = { id: ++idCounter, ...desc };
      createdBindGroups.push(bg);
      return bg;
    },
    createCommandEncoder: () => ({
      copyTextureToTexture: () => {},
      copyBufferToBuffer: () => {},
      finish: () => ({}),
    }),
    queue: {
      writeTexture: () => {},
      writeBuffer: (buf, offset, data) => {
        const bytes = data instanceof ArrayBuffer
          ? new Uint8Array(data.slice(0))
          : new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
        uniformWrites.push({ label: buf.label, offset, bytes });
      },
      submit: () => {},
      onSubmittedWorkDone: () => Promise.resolve(),
    },
  };

  return {
    gpu: { device, supportsASTC, supportsBC, supportsIndirectFirstInstance: true },
    uniformWrites,
    createdBindGroups,
  };
}

test('ShaderAssembler tracks section lines, blocks forbidden declarations, and builds Surface/Shadow/Particle shaders', () => {
  assert.throws(
    () => ShaderAssembler.validateHookCode('user_fragment', '@group(0) @binding(0) var x: f32;'),
    /must not declare @group/
  );
  assert.throws(
    () => ShaderAssembler.validateHookCode('user_vertex', '@vertex fn vs_main() {}'),
    /must not declare @vertex/
  );

  const res = ShaderAssembler.assembleSections([
    { name: 'structs', code: 'struct A {\n  x: f32,\n};' },
    { name: 'hook_vs', code: 'fn user_vertex() -> f32 {\n  return 1.0;\n}' },
  ]);
  assert.equal(res.sections[0].startLine, 1);
  assert.equal(res.sections[0].endLine, 3);
  assert.equal(res.sections[1].startLine, 5);
  assert.equal(res.sections[1].endLine, 7);

  // Split vertex/fragment hooks + alphaMask
  const customEffect = {
    id: 'test_dissolve',
    alphaMask: true,
    doubleSided: true,
    vertex: `
      fn user_vertex(in : VertexInput, node : SceneNode, instanceIdx : u32) -> VertexSurface {
          var surf = default_vertex(in);
          surf.worldOffset = vec3f(0.0, 0.1, 0.0);
          return surf;
      }
    `,
    fragment: `
      fn user_fragment(in : VertexOut, mat : MaterialData) -> SurfaceOutput {
          var surf = default_fragment(in, mat);
          surf.alpha = 0.4;
          return surf;
      }
    `,
  };

  const gbuf = ShaderAssembler.buildSurfaceShader(customEffect, 'gbuffer', true);
  assert.ok(gbuf.code.includes('fn vs_main('));
  assert.ok(gbuf.code.includes('fn fs_main('));
  assert.ok(gbuf.code.includes('@group(0) @binding(0) var<uniform> uEngine : EngineUniforms;'));
  assert.ok(gbuf.code.includes('@group(1) @binding(0) var<uniform> uScene : SceneUniforms;'));
  assert.ok(gbuf.code.includes('@group(1) @binding(3) var<uniform> uView : ViewUniforms;'));
  assert.ok(gbuf.code.includes('@group(2) @binding(0) var<uniform> uMaterial : MaterialData;'));
  assert.ok(gbuf.code.includes('@group(3) @binding(0) var<uniform> uBakeEnv : BakeEnvUniforms;'));
  assert.ok(gbuf.code.includes('if (surf.alpha < uMaterial.alphaCutoff) { discard; }'));
  assert.ok(gbuf.code.includes('visibleInstanceIds[instanceIdx]'));

  const shadowAlpha = ShaderAssembler.buildSurfaceShader(customEffect, 'shadow', false);
  assert.ok(shadowAlpha.code.includes('fn fs_shadow('));
  assert.ok(shadowAlpha.code.includes('uDrawOffset.firstInstance + instanceIdx'));
  assert.ok(!shadowAlpha.code.includes('fn fs_main('));

  const shadowOpaque = ShaderAssembler.buildSurfaceShader({ id: 'opaque_std', alphaMask: false }, 'shadow', true);
  assert.ok(shadowOpaque.code.includes('fn fs_shadow()'));
  assert.ok(!shadowOpaque.code.includes('fn user_fragment('));

  // Single-file .wgsl hooks (ignores commented hooks, honors alphaMode=mask)
  const fragOnlyEffect = {
    id: '/shaders/rim.wgsl',
    alphaMode: 'mask',
    code: /* wgsl */ `
      // fn user_vertex(in : VertexInput, node : SceneNode, instanceIdx : u32) -> VertexSurface {}
      fn user_fragment(in : VertexOut, mat : MaterialData) -> SurfaceOutput {
          var surf = default_fragment(in, mat);
          surf.emissive += mat.custom0.rgb;
          return surf;
      }
    `,
  };
  const gbufSingle = ShaderAssembler.buildSurfaceShader(fragOnlyEffect, 'gbuffer', true);
  assert.match(gbufSingle.code, /fn engine_transformUV/);
  assert.match(gbufSingle.code, /fn engine_applyNormalMapScaled/);
  assert.match(gbufSingle.code, /fn user_vertex[\s\S]*return default_vertex\(in\)/);
  assert.match(gbufSingle.code, /surf\.emissive \+= mat\.custom0\.rgb/);
  assert.match(gbufSingle.code, /if \(surf\.alpha < uMaterial\.alphaCutoff\) \{ discard; \}/);

  const shadowSingle = ShaderAssembler.buildSurfaceShader(fragOnlyEffect, 'shadow', true);
  assert.match(shadowSingle.code, /fn fs_shadow\(in : VertexOut\)/);
  assert.match(shadowSingle.code, /discard;/);

  assert.throws(
    () => ShaderAssembler.buildSurfaceShader({ id: '/bad.wgsl', code: '@group(0) @binding(9) var<uniform> x : f32;' }, 'gbuffer', true),
    /must not declare @group/
  );

  // Particle Prepare / Simulate / Render shaders
  const prep = ShaderAssembler.buildParticlePrepareShader();
  assert.ok(prep.code.includes('fn cs_prepare()'));
  assert.ok(!prep.code.includes('@group(1)'));

  const particleEffect = {
    id: 'bezier_chase_test',
    spawn: `
      fn user_particle_spawn(p : ptr<function, Particle>, emitter : EmitterData, rng : ptr<function, u32>) {
          default_particle_spawn(p, emitter, rng);
          (*p).custom = vec4f(1.0, 2.0, 3.0, 0.0);
      }
    `,
    update: `
      fn user_particle_update(p : ptr<function, Particle>, emitter : EmitterData, dt : f32, time : f32) {
          let dst = engine_getNodeWorldPoint(emitter.targetNodeId, emitter.targetOffset);
          (*p).position = mix((*p).originPos, dst, 0.5);
      }
    `,
    fragment: `
      fn user_particle_fragment(in : ParticleVSOut, emitter : EmitterData) -> vec4f {
          return default_particle_fragment(in, emitter);
      }
    `,
  };
  const sim = ShaderAssembler.buildParticleSimulateShader(particleEffect);
  assert.ok(sim.code.includes('fn cs_emit('));
  assert.ok(sim.code.includes('fn cs_simulate('));
  assert.ok(sim.code.includes('fn user_particle_spawn('));
  assert.ok(sim.code.includes('fn user_particle_update('));

  const ren = ShaderAssembler.buildParticleRenderShader(particleEffect);
  assert.ok(ren.code.includes('fn vs_particle('));
  assert.ok(ren.code.includes('fn fs_particle('));
  assert.ok(ren.code.includes('uCamera.invProj'));

  assert.throws(
    () => ShaderAssembler.buildParticleSimulateShader({
      id: 'bad_particle',
      update: '@compute @workgroup_size(64) fn hack() {}',
    }),
    /must not declare @compute/
  );
});

test('Culling shader skips both main and shadow views when NODE_FLAG_VISIBLE is unset', () => {
  const wgsl = buildCullingWGSL();
  const csCullBody = wgsl.slice(wgsl.indexOf('fn cs_cull'));
  const visibleCheckIdx = csCullBody.indexOf('(node.flags & NODE_FLAG_VISIBLE) == 0u');
  const shadowCheckIdx = csCullBody.indexOf('NODE_FLAG_CAST_SHADOW');
  assert.ok(visibleCheckIdx > 0, 'cs_cull should early-out when NODE_FLAG_VISIBLE is unset');
  assert.ok(shadowCheckIdx > visibleCheckIdx, 'invisible nodes must be culled before shadow view evaluation');
});

test('ResourceManager loads built-in /engine/shaders/pbr.wgsl, *.material.json, packs UBO, and hot-swaps textures', async () => {
  const { gpu, uniformWrites } = createMockGPU();
  const rm = new ResourceManager(gpu);
  rm.init();

  const builtinShader = await rm.loadShader(DEFAULT_PBR_SHADER_PATH);
  assert.equal(builtinShader.id, '/engine/shaders/pbr.wgsl');
  assert.match(builtinShader.code, /fn user_fragment/);

  const projectFS = new MemoryFileSystem('project');
  projectFS.setFile('/shaders/glow.wgsl', /* wgsl */ `
    fn user_fragment(in : VertexOut, mat : MaterialData) -> SurfaceOutput {
        var surf = default_fragment(in, mat);
        surf.emissive = mat.custom0.rgb * 2.0;
        return surf;
    }
  `);
  projectFS.setFile('/textures/armor_albedo.ktx2', buildTinyKTX2(43));
  projectFS.setFile('/materials/hero.material.json', JSON.stringify({
    version: 1,
    name: 'HeroArmor',
    shader: '/shaders/glow.wgsl',
    renderState: { alphaMode: 'mask', doubleSided: true, castShadow: false },
    params: {
      baseColor: [0.9, 0.8, 0.7, 1.0],
      metallic: 0.75,
      roughness: 0.25,
      normalScale: 1.5,
      alphaCutoff: 0.4,
      uvTransform: { offset: [0.25, 0.5], scale: [2.0, 3.0], rotation: 0.5 },
      custom0: [1.0, 0.2, 0.1, 1.0],
    },
    textures: { albedo: '/textures/armor_albedo.ktx2' },
    sampler: { addressModeU: 'clamp-to-edge', maxAnisotropy: 4 },
  }));
  rm.vfs.mount('/', projectFS);

  const [m1, m2] = await Promise.all([
    rm.loadMaterial('/materials/hero.material.json', { awaitTextures: false }),
    rm.loadMaterial('/materials/hero.material.json', { awaitTextures: false }),
  ]);
  assert.equal(m1, m2);
  assert.equal(m1.label, 'HeroArmor');
  assert.equal(m1.shaderPath, '/shaders/glow.wgsl');
  assert.equal(m1.renderState.alphaMode, 'mask');
  assert.equal(m1.renderState.doubleSided, true);
  assert.equal(m1.renderState.castShadow, false);
  assert.equal(m1.sampler.addressModeU, 'clamp-to-edge');
  assert.equal(m1.sampler.maxAnisotropy, 4);

  const dirtyBefore = rm.materialDirtyVersion;
  await m1.texturesReadyPromise;
  assert.equal(rm.materialDirtyVersion, dirtyBefore + 1);
  assert.ok(m1.textures.albedo);
  assert.equal(m1.textures.albedo.format, 'rgba8unorm-srgb');

  const heroWrite = uniformWrites.find((w) => w.label === 'HeroArmor_UBO');
  assert.ok(heroWrite);
  const f32 = new Float32Array(heroWrite.bytes.buffer);
  const fOff = MaterialDataSchema.f32Offsets;
  assert.ok(Math.abs(f32[fOff.uvOffsetScale + 0] - 0.25) < 1e-6);
  assert.ok(Math.abs(f32[fOff.uvOffsetScale + 1] - 0.5) < 1e-6);
  assert.ok(Math.abs(f32[fOff.uvOffsetScale + 2] - 2.0) < 1e-6);
  assert.ok(Math.abs(f32[fOff.uvOffsetScale + 3] - 3.0) < 1e-6);
  assert.ok(Math.abs(f32[fOff.uvRotation] - 0.5) < 1e-6);
  assert.ok(Math.abs(f32[fOff.normalScale] - 1.5) < 1e-6);
});

test('Dual vertex stream (extVertexBuffer + hasExtAttrs variant + ShaderAssembler)', () => {
  const { gpu } = createMockGPU();
  const rm = new ResourceManager(gpu);
  rm.init();

  const meshBase = rm.registerMesh({
    label: 'BaseOnly',
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uvs: new Float32Array([0, 0, 1, 0, 0, 1]),
    indices: new Uint16Array([0, 1, 2]),
  });
  assert.equal(meshBase.hasExtAttrs, false);
  assert.equal(meshBase.extVertexBuffer, null);

  const meshExt = rm.registerMesh({
    label: 'WithExtAttrs',
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uvs: new Float32Array([0, 0, 1, 0, 0, 1]),
    uv1: new Float32Array([0.1, 0.2, 0.3, 0.4, 0.5, 0.6]),
    uvBake: new Float32Array([0.25, 0.75, 0.5, 0.5, 0.75, 0.25]),
    color0: new Float32Array([1, 0.5, 0, 1, 0, 1, 0.5, 1, 0.5, 0, 1, 0.5]),
    indices: new Uint16Array([0, 1, 2]),
  });
  assert.equal(meshExt.hasExtAttrs, true);
  assert.equal(meshExt.extVertexBuffer.size, 3 * 24);

  const mat = rm.createMaterial({ label: 'TestMat' });
  const cache = new SurfacePipelineCache({ gpu, resources: rm });
  const vBase = cache.resolveSurfaceVariant(mat, meshBase);
  const vExt = cache.resolveSurfaceVariant(mat, meshExt);
  assert.equal(vBase.hasExtAttrs, false);
  assert.equal(vExt.hasExtAttrs, true);
  assert.notEqual(vBase.variantKey, vExt.variantKey);

  const gbufExt = ShaderAssembler.buildSurfaceShader(vExt, 'gbuffer');
  assert.match(gbufExt.code, /extIn : ExtVertexInput/);
  assert.match(gbufExt.code, /in\.uvBake = extIn\.uvBake;/);

  const shadowOpaqueExt = ShaderAssembler.buildSurfaceShader(vExt, 'shadow');
  assert.doesNotMatch(shadowOpaqueExt.code, /extIn : ExtVertexInput/);
});

test('BakeEnvUniforms, group(3) bake tiles, 8-slot materials, and OOT shader hooks', () => {
  const { gpu, createdBindGroups } = createMockGPU();
  const rm = new ResourceManager(gpu);
  rm.init();

  const layouts = getSharedLayouts(gpu);
  assert.equal(layouts.materialGroup2Layout.entries.length, 10);
  assert.equal(layouts.sceneBakeGroup3Layout.entries.length, 8);

  const mat = rm.createMaterial({
    label: 'Oot8SlotMat',
    textures: {
      custom2: rm.defaultTextures.white,
      custom3: rm.defaultTextures.flatNormal,
    },
  });
  assert.equal(mat.bindGroup.entries.length, 10);
  assert.equal(mat.bindGroup.entries[8].binding, 8);
  assert.equal(mat.bindGroup.entries[9].binding, 9);

  const scene = new Scene(gpu, { name: 'BakeTestScene', resources: rm });
  const b0 = scene.getOrCreateBucket(0, mat.materialId, 0, 0);
  const b1 = scene.getOrCreateBucket(0, mat.materialId, 0, 1);
  assert.notEqual(b0, b1);
  assert.equal(scene.buckets[b1].bakeTileId, 1);

  scene.setInstanceBakeSTTable(new Float32Array([1, 1, 0, 0, 0.25, 0.25, 0.5, 0.5]));
  scene.setBakeTile(1, {});
  const mockRenderer = {
    resources: rm,
    layouts,
    bakeSampler: rm.defaultSampler,
    defaultInstanceBakeSTBuffer: { label: 'DefaultST' },
    defaultBakeGroup3: { label: 'DefaultBakeGroup3' },
  };
  scene.syncBakeResources(mockRenderer);
  const g3 = scene.getBakeGroup3(1, mockRenderer);
  assert.equal(g3.label, 'BakeTestScene_BakeGroup3_Tile1');
  assert.equal(g3.entries.length, 8);
  assert.ok(createdBindGroups.includes(g3));

  const shaderDir = path.join(REPO_ROOT, 'projects/ZeldaAnimations/Assets/shaders');
  if (fs.existsSync(shaderDir)) {
    for (const fname of ['oot_pbr.wgsl', 'oot_dual_layer.wgsl', 'oot_terrain_array.wgsl']) {
      const code = fs.readFileSync(path.join(shaderDir, fname), 'utf8');
      const assembled = ShaderAssembler.buildSurfaceShader({ id: fname, code, hasExtAttrs: true }, 'gbuffer');
      assert.match(assembled.code, /evalBakeMonoSH/);
      assert.match(assembled.code, /\.brg \* 2\.0 - 1\.0/);
      assert.match(assembled.code, /@group\(2\) @binding\(8\) var customTex2/);
      assert.match(assembled.code, /@group\(3\) @binding\(3\) var bakeShUf3Tex/);
    }
  }
});

test('Scene.dispose releases bake tiles, terrain texture arrays, stream observers, and bake buffers', () => {
  const { gpu } = createMockGPU();
  const rm = new ResourceManager(gpu);
  rm.init();

  const makeTex = (label, byteSize) => rm.registerTexture({
    label,
    texture: gpu.device.createTexture({ label, format: 'rgba8unorm' }),
    width: 128,
    height: 128,
    format: 'rgba8unorm',
    byteSize,
    persistent: false,
  });

  const aoTex = makeTex('BakeAO', 4 * 1024 * 1024);
  const shTex = makeTex('BakeSH', 8 * 1024 * 1024);
  const albArr = makeTex('TerrainAlbArr', 16 * 1024 * 1024);
  aoTex.stream = { users: new Set() };
  shTex.stream = { users: new Set() };
  albArr.stream = { users: new Set() };

  assert.equal(rm.gpuTextureBytes, 28 * 1024 * 1024);

  const scene = new Scene(gpu, { name: 'DisposeBakeScene', resources: rm });
  scene.setBakeTile(0, { aoShadowTex: aoTex, shUf3Tex: shTex });
  scene.setTerrainTextureArrays({ alb: albArr });
  scene.setInstanceBakeSTTable(new Float32Array([1, 1, 0, 0]));

  assert.equal(aoTex.stream.users.size, 1);
  assert.equal(shTex.stream.users.size, 1);
  assert.equal(albArr.stream.users.size, 1);
  assert.ok(scene.instanceBakeSTBuffer);

  scene.dispose();

  assert.equal(aoTex.stream.users.size, 0);
  assert.equal(shTex.stream.users.size, 0);
  assert.equal(albArr.stream.users.size, 0);
  assert.equal(scene.bakeTiles.size, 0);
  assert.equal(scene.instanceBakeSTBuffer, null);
  assert.equal(scene.bakeEnvBuffer, null);
  assert.equal(rm.gpuTextureBytes, 0);
});
