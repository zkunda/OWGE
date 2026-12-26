import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
globalThis.GPUBufferUsage ??= { VERTEX: 32, INDEX: 16, UNIFORM: 64, COPY_DST: 8, STORAGE: 128 };
globalThis.GPUTextureUsage ??= { TEXTURE_BINDING: 4, COPY_DST: 2, RENDER_ATTACHMENT: 16 };

import { GLB_MAGIC, GLB_VERSION, GLB_CHUNK_JSON, GLB_CHUNK_BIN, parseGLB } from '../src/resource/GLBParser.js';
import { MemoryFileSystem } from '../src/resource/VirtualFileSystem.js';
import { ResourceManager } from '../src/resource/ResourceManager.js';
import { LocalBonePoseSchema } from '../src/rhi/StructSchema.js';
import { encodeGLB } from '../Editor/Animation/glb-codec.js';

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
  const writes = [];
  let texId = 0;
  let bgId = 0;
  const device = {
    features: new Set(['indirect-first-instance', 'texture-compression-astc']),
    createBindGroupLayout: (desc) => ({ ...desc }),
    createPipelineLayout: (desc) => ({ ...desc }),
    createShaderModule: (desc) => ({ ...desc }),
    createComputePipeline: (desc) => ({ ...desc, getBindGroupLayout: () => ({}) }),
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
    createCommandEncoder: () => ({ copyBufferToBuffer: () => {}, finish: () => ({}) }),
    queue: {
      writeTexture: () => {},
      writeBuffer: (buffer, bufferOffset, data, dataOffset = 0, size = undefined) => {
        writes.push({ label: buffer.label, bufferOffset, data, dataOffset, size });
      },
      submit: () => {},
      onSubmittedWorkDone: () => Promise.resolve(),
    },
  };
  return {
    gpu: {
      device,
      supportsASTC: true,
      supportsIndirectFirstInstance: true,
      createShaderModule: async (label, code) => ({ label, code }),
      trackValidation: (_label, fn) => fn(),
    },
    writes,
  };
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
  const rm = new ResourceManager(createMockGPU().gpu);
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

function buildMinimalMeshGLB(extras = null) {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const indices = new Uint16Array([0, 1, 2, 0]);
  const joints = new Uint8Array([0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
  const weights = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
  const ibms = new Float32Array([
    1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
    1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
  ]);

  const bin = Buffer.concat([
    Buffer.from(positions.buffer),
    Buffer.from(indices.buffer),
    Buffer.from(joints.buffer),
    Buffer.from(weights.buffer),
    Buffer.from(ibms.buffer),
  ]);

  let off = 0;
  const bvPos = { buffer: 0, byteOffset: off, byteLength: positions.byteLength }; off += positions.byteLength;
  const bvIdx = { buffer: 0, byteOffset: off, byteLength: 6 }; off += indices.byteLength;
  const bvJnt = { buffer: 0, byteOffset: off, byteLength: joints.byteLength }; off += joints.byteLength;
  const bvWgt = { buffer: 0, byteOffset: off, byteLength: weights.byteLength }; off += weights.byteLength;
  const bvIbm = { buffer: 0, byteOffset: off, byteLength: ibms.byteLength };

  const gltf = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0, 2] }],
    nodes: [
      { name: 'Bone_Root', children: [1], translation: [0, 0, 0] },
      { name: 'Bone_Arm', translation: [0, 1, 0] },
      { name: 'SkinnedMesh', mesh: 0, skin: 0 },
    ],
    skins: [{ name: 'Rig', joints: [0, 1], inverseBindMatrices: 4 }],
    meshes: [{
      name: 'Tri',
      primitives: [{
        attributes: { POSITION: 0, JOINTS_0: 2, WEIGHTS_0: 3 },
        indices: 1,
      }],
    }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' },
      { bufferView: 2, componentType: 5121, count: 3, type: 'VEC4' },
      { bufferView: 3, componentType: 5126, count: 3, type: 'VEC4' },
      { bufferView: 4, componentType: 5126, count: 2, type: 'MAT4' },
    ],
    bufferViews: [bvPos, bvIdx, bvJnt, bvWgt, bvIbm],
    buffers: [{ byteLength: bin.byteLength }],
  };
  if (extras) gltf.extras = extras;

  return encodeGLB(gltf, bin);
}

function buildExternalAnimGLB(clipName = 'ExtWave', tx = 5) {
  const times = new Float32Array([0.0, 0.5]);
  const translations = new Float32Array([tx, 6, 7, tx, 6, 7]);
  const bin = Buffer.concat([Buffer.from(times.buffer), Buffer.from(translations.buffer)]);

  const gltf = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [
      { name: 'Dummy_ExtraNode', children: [1] },
      { name: 'Bone_Root', children: [2] },
      { name: 'Bone_Arm' },
    ],
    animations: [{
      name: clipName,
      samplers: [{ input: 0, interpolation: 'LINEAR', output: 1 }],
      channels: [{ sampler: 0, target: { node: 2, path: 'translation' } }],
    }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [0.5] },
      { bufferView: 1, componentType: 5126, count: 2, type: 'VEC3' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: times.byteLength },
      { buffer: 0, byteOffset: times.byteLength, byteLength: translations.byteLength },
    ],
    buffers: [{ byteLength: bin.byteLength }],
  };

  return encodeGLB(gltf, bin);
}

test('loadAnimationGLB binds external animation-only GLB by bone name even when node indices differ', async () => {
  const { gpu, writes } = createMockGPU();
  const rm = new ResourceManager(gpu);
  rm.init();

  const meshGlb = buildMinimalMeshGLB();
  const animGlb = buildExternalAnimGLB();
  const memFs = new MemoryFileSystem('ext-anim-test');
  memFs.setFile('/char/mesh.glb', meshGlb);
  memFs.setFile('/char/Animations/wave.glb', animGlb);
  rm.vfs.mount('/', memFs);

  const meshAsset = await rm.loadGLB('/char/mesh.glb', { lazyAnimations: true });
  assert.equal(meshAsset.animations.length, 0);
  assert.equal(meshAsset.skeletons.length, 1);

  const res = await rm.loadAnimationGLB('/char/Animations/wave.glb', meshAsset, { lazyAnimations: true });
  assert.equal(res.count, 1);
  assert.equal(meshAsset.animations.length, 1);
  assert.equal(meshAsset.animationNameMap.get('ExtWave'), 0);

  const resDup = await rm.loadAnimationGLB('/char/Animations/wave.glb', meshAsset, { lazyAnimations: true });
  assert.equal(resDup.count, 0);
  assert.equal(meshAsset.animations.length, 1);

  const clip = rm.ensureGLBAnimationClip(meshAsset, 'ExtWave', { sampleRate: 30, loop: true });
  assert.ok(clip);
  assert.equal(clip.label, 'ExtWave');

  const poseWrite = writes.filter((w) => w.label === 'SharedClipPosesArenaBuffer').pop();
  assert.ok(poseWrite);
  const f32 = poseWrite.data;
  const poseFloats = LocalBonePoseSchema.f32Length;
  const armBoneBase = 1 * poseFloats;
  assert.ok(Math.abs(f32[armBoneBase + 0] - 5) < 1e-5);
  assert.ok(Math.abs(f32[armBoneBase + 1] - 6) < 1e-5);
  assert.ok(Math.abs(f32[armBoneBase + 2] - 7) < 1e-5);
});

test('extras.externalAnimations enables auto-discovery, concurrent dedupe, and setClipAsync race protection', async () => {
  const { gpu } = createMockGPU();
  const rm = new ResourceManager(gpu);
  rm.init();

  const meshGlb = buildMinimalMeshGLB({
    externalAnimations: {
      files: ['Animations/slow.glb', 'Animations/fast.glb'],
      clips: {
        SlowDance: [0, 0, 0.5],
        FastRun: [1, 0, 0.5],
      },
    },
  });
  const slowGlb = buildExternalAnimGLB('SlowDance', 9);
  const fastGlb = buildExternalAnimGLB('FastRun', 3);

  const memFs = new MemoryFileSystem('extras-auto-test');
  memFs.setFile('/hero/hero.glb', meshGlb);
  memFs.setFile('/hero/Animations/slow.glb', slowGlb);
  memFs.setFile('/hero/Animations/fast.glb', fastGlb);
  rm.vfs.mount('/', memFs);

  let slowReadCount = 0;
  let releaseSlow;
  const origReadAll = rm.vfs.readAll.bind(rm.vfs);
  rm.vfs.readAll = async (p) => {
    if (p.endsWith('slow.glb')) {
      slowReadCount++;
      await new Promise((r) => { releaseSlow = r; });
    }
    return origReadAll(p);
  };

  const asset = await rm.loadGLB('/hero/hero.glb', { lazyAnimations: true });
  assert.equal(asset.hasAnimation('SlowDance'), true);
  assert.equal(asset.hasAnimation('FastRun'), true);
  assert.deepEqual(asset.allAnimationNames, ['SlowDance', 'FastRun']);

  const p1 = rm.ensureGLBAnimationClipAsync(asset, 'SlowDance');
  const p2 = rm.ensureGLBAnimationClipAsync(asset, 'SlowDance');
  const p3 = rm.ensureGLBAnimationClipAsync(asset, 'SlowDance');
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(slowReadCount, 1);
  releaseSlow();
  const [c1, c2, c3] = await Promise.all([p1, p2, p3]);
  assert.equal(c1.clipId, c2.clipId);
  assert.equal(c2.clipId, c3.clipId);

  const { GPUAnimInstance } = await import('../src/scene/GPUAnimationSystem.js');
  const fakeSystem = { scene: { resources: rm }, removeInstance() {} };
  const inst = new GPUAnimInstance(fakeSystem, {
    skeleton: asset.skeletons[0],
    nodeId: 0,
    skinOffset: 0,
    alignedBoneCount: 16,
    glbAsset: asset,
  });

  asset._loadedAnimGlbPaths.delete('/hero/Animations/slow.glb');
  asset.animationNameMap.delete('SlowDance');

  const slowPromise = inst.setClipAsync('SlowDance');
  await new Promise((r) => setTimeout(r, 5));
  const fastResult = await inst.setClipAsync('FastRun');
  assert.equal(fastResult.label, 'FastRun');
  assert.equal(inst.currentClip.label, 'FastRun');

  releaseSlow();
  const staleResult = await slowPromise;
  assert.equal(staleResult, null);
  assert.equal(inst.currentClip.label, 'FastRun');
});
