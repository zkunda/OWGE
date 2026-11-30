import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
globalThis.GPUBufferUsage ??= { VERTEX: 32, INDEX: 16, UNIFORM: 64, COPY_DST: 8, STORAGE: 128 };
globalThis.GPUTextureUsage ??= { TEXTURE_BINDING: 4, COPY_DST: 2, RENDER_ATTACHMENT: 16 };

import { MaterialDataSchema } from '../src/rhi/StructSchema.js';
import { ShaderAssembler } from '../src/render/ShaderAssembler.js';
import { MemoryFileSystem } from '../src/resource/VirtualFileSystem.js';
import { KTX2_MAGIC, KTX2_HEADER_BYTE_SIZE, KTX2_LEVEL_INDEX_ENTRY_SIZE } from '../src/resource/KTX2Parser.js';
import { ResourceManager, DEFAULT_PBR_SHADER_PATH } from '../src/resource/ResourceManager.js';

function buildTinyKTX2(vkFormat = 43) {
  const payload = new Uint8Array(16).fill(0x7f); // 2x2 RGBA8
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

function createMockGPU() {
  const uniformWrites = [];
  let texId = 0;
  let bgId = 0;

  const device = {
    features: new Set(['indirect-first-instance', 'texture-compression-astc']),
    createBindGroupLayout: (desc) => ({ ...desc }),
    createSampler: (desc) => ({ ...desc }),
    createBuffer: (desc) => ({ ...desc, destroy: () => {} }),
    createTexture: (desc) => {
      const id = ++texId;
      return {
        id,
        ...desc,
        createView: () => ({ textureId: id, format: desc.format }),
        destroy: () => {},
      };
    },
    createBindGroup: (desc) => ({ id: ++bgId, ...desc }),
    queue: {
      writeTexture: () => {},
      writeBuffer: (buf, offset, data) => {
        const bytes = data instanceof ArrayBuffer
          ? new Uint8Array(data.slice(0))
          : new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
        uniformWrites.push({ label: buf.label, offset, bytes });
      },
      onSubmittedWorkDone: () => Promise.resolve(),
    },
  };

  return {
    gpu: { device, supportsASTC: true, supportsIndirectFirstInstance: true },
    uniformWrites,
  };
}

test('MaterialDataSchema is 112 bytes, 16-byte aligned, with uvOffsetScale/uvRotation/normalScale', () => {
  assert.equal(MaterialDataSchema.byteSize, 112);
  assert.equal(MaterialDataSchema.byteSize % 16, 0);
  assert.equal(MaterialDataSchema.offsets.uvOffsetScale, 48);
  assert.equal(MaterialDataSchema.offsets.uvRotation, 64);
  assert.equal(MaterialDataSchema.offsets.normalScale, 68);
  assert.equal(MaterialDataSchema.offsets.custom0, 80);
  assert.equal(MaterialDataSchema.offsets.custom1, 96);
});

test('ShaderAssembler supports single-file .wgsl hooks, ignores commented hooks, and honors alphaMode=mask', () => {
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

  const gbuf = ShaderAssembler.buildSurfaceShader(fragOnlyEffect, 'gbuffer', true);
  assert.match(gbuf.code, /fn engine_transformUV/);
  assert.match(gbuf.code, /fn engine_applyNormalMapScaled/);
  assert.match(gbuf.code, /fn user_vertex[\s\S]*return default_vertex\(in\)/);
  assert.match(gbuf.code, /surf\.emissive \+= mat\.custom0\.rgb/);
  assert.match(gbuf.code, /if \(surf\.alpha < uMaterial\.alphaCutoff\) \{ discard; \}/);

  const shadow = ShaderAssembler.buildSurfaceShader(fragOnlyEffect, 'shadow', true);
  assert.match(shadow.code, /fn fs_shadow\(in : VertexOut\)/);
  assert.match(shadow.code, /discard;/);

  assert.throws(
    () => ShaderAssembler.buildSurfaceShader({ id: '/bad.wgsl', code: '@group(0) @binding(9) var<uniform> x : f32;' }, 'gbuffer', true),
    /must not declare @group/
  );
});

test('ResourceManager loads built-in /engine/shaders/pbr.wgsl, *.material.json, packs UBO, and hot-swaps textures', async () => {
  const { gpu, uniformWrites } = createMockGPU();
  const rm = new ResourceManager(gpu);
  rm.init();

  // Built-in /engine/shaders/pbr.wgsl works without any external mount
  const builtinShader = await rm.loadShader(DEFAULT_PBR_SHADER_PATH);
  assert.equal(builtinShader.id, '/engine/shaders/pbr.wgsl');
  assert.match(builtinShader.code, /fn user_fragment/);

  // Mount project assets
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
    renderState: {
      alphaMode: 'mask',
      doubleSided: true,
      castShadow: false,
    },
    params: {
      baseColor: [0.9, 0.8, 0.7, 1.0],
      metallic: 0.75,
      roughness: 0.25,
      normalScale: 1.5,
      alphaCutoff: 0.4,
      uvTransform: {
        offset: [0.25, 0.5],
        scale: [2.0, 3.0],
        rotation: 0.5,
      },
      custom0: [1.0, 0.2, 0.1, 1.0],
    },
    textures: {
      albedo: '/textures/armor_albedo.ktx2',
    },
    sampler: {
      addressModeU: 'clamp-to-edge',
      maxAnisotropy: 4,
    },
  }));
  rm.vfs.mount('/', projectFS);

  // Load with awaitTextures: false to verify placeholder -> hot-swap dirty propagation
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

  // Verify UBO packing of uvOffsetScale, uvRotation, normalScale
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
