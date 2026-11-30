import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
globalThis.GPUBufferUsage ??= { VERTEX: 32, INDEX: 16, UNIFORM: 64, COPY_DST: 8, STORAGE: 128 };
globalThis.GPUTextureUsage ??= { TEXTURE_BINDING: 4, COPY_DST: 2, RENDER_ATTACHMENT: 16 };

import { GLB_MAGIC, GLB_VERSION, GLB_CHUNK_JSON, GLB_CHUNK_BIN, parseGLB } from '../src/resource/GLBParser.js';
import { MemoryFileSystem } from '../src/resource/VirtualFileSystem.js';
import { ResourceManager } from '../src/resource/ResourceManager.js';

const textEncoder = new TextEncoder();

function buildTestGLB(jsonObj, binParts) {
  let binLen = 0;
  for (const p of binParts) binLen += p.byteLength;
  const paddedBinLen = (binLen + 3) & ~3;
  const binChunk = new Uint8Array(paddedBinLen);
  let off = 0;
  for (const p of binParts) {
    binChunk.set(new Uint8Array(p.buffer, p.byteOffset, p.byteLength), off);
    off += p.byteLength;
  }

  const rawJson = textEncoder.encode(JSON.stringify(jsonObj));
  const paddedJsonLen = (rawJson.byteLength + 3) & ~3;
  const jsonChunk = new Uint8Array(paddedJsonLen);
  jsonChunk.set(rawJson, 0);
  jsonChunk.fill(0x20, rawJson.byteLength); // space-pad per glTF 2.0 spec

  const totalLength = 12 + 8 + paddedJsonLen + 8 + paddedBinLen;
  const out = new Uint8Array(totalLength);
  const view = new DataView(out.buffer);
  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, GLB_VERSION, true);
  view.setUint32(8, totalLength, true);

  let cursor = 12;
  view.setUint32(cursor, paddedJsonLen, true);
  view.setUint32(cursor + 4, GLB_CHUNK_JSON, true);
  out.set(jsonChunk, cursor + 8);
  cursor += 8 + paddedJsonLen;

  view.setUint32(cursor, paddedBinLen, true);
  view.setUint32(cursor + 4, GLB_CHUNK_BIN, true);
  out.set(binChunk, cursor + 8);

  return out;
}

function createMockGPU() {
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
      writeBuffer: () => {},
      onSubmittedWorkDone: () => Promise.resolve(),
    },
  };
  return { device, supportsASTC: true, supportsIndirectFirstInstance: true };
}

test('GLBParser parses skinned mesh, topologically sorts reverse-ordered skeleton, maps PBR material, and loads via ResourceManager.loadGLB', async () => {
  // 3 vertices forming a triangle in XY plane
  const positions = new Float32Array([
    0, 0, 0,
    1, 0, 0,
    0, 1, 0,
  ]); // 36 B
  const uvs = new Float32Array([
    0, 0,
    1, 0,
    0, 1,
  ]); // 24 B
  // Intentionally use raw joint index 0 (which is child bone before topo sort!) and 1 (root bone)
  const joints = new Uint8Array([
    0, 1, 0, 0,
    0, 0, 0, 0,
    1, 0, 0, 0,
  ]); // 12 B
  const weights = new Float32Array([
    0.75, 0.25, 0, 0,
    1.0, 0.0, 0, 0,
    1.0, 0.0, 0, 0,
  ]); // 48 B
  const indices = new Uint16Array([0, 1, 2, 0]); // 8 B (4-byte aligned, count=3)
  const ibms = new Float32Array([
    // raw joint 0 (child) IBM
    1, 0, 0, 0,  0, 1, 0, 0,  0, 0, 1, 0,  0, -2, 0, 1,
    // raw joint 1 (root) IBM
    1, 0, 0, 0,  0, 1, 0, 0,  0, 0, 1, 0,  0, 0, 0, 1,
  ]); // 128 B
  const animTimes = new Float32Array([0.0, 1.0]); // 8 B
  const animRot = new Float32Array([0, 0, 0, 1, 0, 0.7071, 0, 0.7071]); // 32 B

  const parts = [positions, uvs, joints, weights, indices, ibms, animTimes, animRot];
  const offsets = [];
  let acc = 0;
  for (const p of parts) {
    offsets.push(acc);
    acc += p.byteLength;
  }

  const gltfJson = {
    asset: { version: '2.0' },
    scenes: [{ name: 'MainScene', nodes: [0, 2] }],
    nodes: [
      { name: 'MeshNode', mesh: 0, skin: 0 },
      { name: 'ChildBone', translation: [0, 2, 0] },
      { name: 'RootBone', translation: [0, 0, 0], children: [1] },
    ],
    skins: [
      {
        name: 'HeroRig',
        // Intentionally reverse-ordered: ChildBone (node 1) before RootBone (node 2)
        joints: [1, 2],
        inverseBindMatrices: 5,
      },
    ],
    samplers: [
      { wrapS: 33071, wrapT: 33071, magFilter: 9728, minFilter: 9987 },
    ],
    textures: [{ sampler: 0, source: 0 }],
    images: [{ name: 'dummy', mimeType: 'image/png', uri: 'dummy.png' }],
    materials: [
      {
        name: 'ArmorMat',
        alphaMode: 'MASK',
        alphaCutoff: 0.35,
        doubleSided: true,
        pbrMetallicRoughness: {
          baseColorFactor: [0.8, 0.6, 0.4, 1.0],
          metallicFactor: 0.9,
          roughnessFactor: 0.2,
          baseColorTexture: {
            index: 0,
            extensions: {
              KHR_texture_transform: { offset: [0.1, 0.2], scale: [2, 2], rotation: 0.25 },
            },
          },
        },
        normalTexture: { index: 0, scale: 1.4 },
        emissiveFactor: [0.5, 0.25, 0.0],
        extensions: {
          KHR_materials_emissive_strength: { emissiveStrength: 4.0 },
        },
      },
    ],
    meshes: [
      {
        name: 'HeroMesh',
        primitives: [
          {
            attributes: { POSITION: 0, TEXCOORD_0: 1, JOINTS_0: 2, WEIGHTS_0: 3 },
            indices: 4,
            material: 0,
          },
        ],
      },
    ],
    animations: [
      {
        name: 'Wave',
        samplers: [{ input: 6, output: 7, interpolation: 'LINEAR' }],
        channels: [{ sampler: 0, target: { node: 1, path: 'rotation' } }],
      },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: offsets[0], byteLength: positions.byteLength },
      { buffer: 0, byteOffset: offsets[1], byteLength: uvs.byteLength },
      { buffer: 0, byteOffset: offsets[2], byteLength: joints.byteLength },
      { buffer: 0, byteOffset: offsets[3], byteLength: weights.byteLength },
      { buffer: 0, byteOffset: offsets[4], byteLength: 6 },
      { buffer: 0, byteOffset: offsets[5], byteLength: ibms.byteLength },
      { buffer: 0, byteOffset: offsets[6], byteLength: animTimes.byteLength },
      { buffer: 0, byteOffset: offsets[7], byteLength: animRot.byteLength },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC2' },
      { bufferView: 2, componentType: 5121, count: 3, type: 'VEC4' },
      { bufferView: 3, componentType: 5126, count: 3, type: 'VEC4' },
      { bufferView: 4, componentType: 5123, count: 3, type: 'SCALAR' },
      { bufferView: 5, componentType: 5126, count: 2, type: 'MAT4' },
      { bufferView: 6, componentType: 5126, count: 2, type: 'SCALAR' },
      { bufferView: 7, componentType: 5126, count: 2, type: 'VEC4' },
    ],
  };

  const glbBytes = buildTestGLB(gltfJson, parts);
  const parsed = parseGLB(glbBytes);

  // Verify topological sort: RootBone must become index 0, ChildBone index 1
  assert.equal(parsed.skins.length, 1);
  assert.deepEqual(parsed.skins[0].jointNames, ['RootBone', 'ChildBone']);
  assert.equal(parsed.skins[0].parentIndices[0], 0xFFFFFFFF);
  assert.equal(parsed.skins[0].parentIndices[1], 0);
  // ChildBone IBM moved to index 1 (offset 16 + 13 = 29 should be -2)
  assert.equal(parsed.skins[0].inverseBindMatrices[16 + 13], -2);

  // Verify vertex JOINTS_0 remapped (old 0 -> new 1, old 1 -> new 0)
  const prim = parsed.meshes[0].primitives[0];
  assert.deepEqual(Array.from(prim.joints.subarray(0, 2)), [1, 0]);
  assert.equal(prim.joints[8], 0);
  // Auto-computed smooth normals for XY triangle should point along +Z
  assert.ok(Math.abs(prim.normals[2] - 1.0) < 1e-5);

  // Verify material mapping
  const mat = parsed.materials[0];
  assert.equal(mat.renderState.alphaMode, 'mask');
  assert.equal(mat.renderState.doubleSided, true);
  assert.deepEqual(mat.params.emissive, [2.0, 1.0, 0.0]);
  assert.equal(mat.params.normalScale, 1.4);
  assert.deepEqual(mat.params.uvTransform.scale, [2, 2]);
  assert.equal(mat.samplerOptions.addressModeU, 'clamp-to-edge');
  assert.equal(mat.samplerOptions.magFilter, 'nearest');

  // Verify animation extraction
  assert.equal(parsed.animations.length, 1);
  assert.equal(parsed.animations[0].name, 'Wave');
  assert.equal(parsed.animations[0].duration, 1.0);

  // End-to-end loadGLB through ResourceManager + VFS
  const rm = new ResourceManager(createMockGPU());
  rm.init();
  const fs = new MemoryFileSystem('glb-test');
  fs.setFile('/models/hero.glb', glbBytes);
  rm.vfs.mount('/', fs);

  const loaded = await rm.loadGLB('/models/hero.glb', { decodeTextures: false });
  assert.equal(loaded.skeletons.length, 1);
  assert.equal(loaded.skeletons[0].boneCount, 2);
  assert.equal(loaded.materials.length, 1);
  assert.equal(loaded.materials[0].renderState.doubleSided, true);
  assert.equal(loaded.meshes[0].primitives[0].mesh.isSkinned, true);
  assert.equal(loaded.meshes[0].primitives[0].mesh.skeletonId, loaded.skeletons[0].skeletonId);
});
