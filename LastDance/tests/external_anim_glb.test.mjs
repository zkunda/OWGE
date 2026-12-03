import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
globalThis.GPUBufferUsage ??= { VERTEX: 32, INDEX: 16, UNIFORM: 64, STORAGE: 128, COPY_DST: 8, COPY_SRC: 4 };
globalThis.GPUTextureUsage ??= { TEXTURE_BINDING: 4, COPY_DST: 2 };

import { ResourceManager } from '../src/resource/ResourceManager.js';
import { MemoryFileSystem } from '../src/resource/VirtualFileSystem.js';
import { LocalBonePoseSchema } from '../src/rhi/StructSchema.js';
import { encodeGLB } from '../Editor/Animation/glb-codec.js';

function createMockGPU() {
  const writes = [];
  const device = {
    features: new Set(['indirect-first-instance']),
    createBindGroupLayout: (desc) => ({ ...desc }),
    createPipelineLayout: (desc) => ({ ...desc }),
    createShaderModule: (desc) => ({ ...desc }),
    createComputePipeline: (desc) => ({ ...desc, getBindGroupLayout: () => ({}) }),
    createSampler: (desc) => ({ ...desc }),
    createTexture: (desc) => ({ ...desc, createView: () => ({}), destroy: () => {} }),
    createBuffer: (desc) => ({ ...desc, destroy: () => {} }),
    createBindGroup: (desc) => ({ ...desc }),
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
      supportsASTC: false,
      supportsIndirectFirstInstance: true,
      createShaderModule: async (label, code) => ({ label, code }),
      trackValidation: (_label, fn) => fn(),
    },
    writes,
  };
}

function buildMinimalMeshGLB(extras = null) {
  // 2 bones: Root (node 0), Arm (node 1), plus mesh node (node 2)
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const indices = new Uint16Array([0, 1, 2, 0]); // 4-byte aligned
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
  // Intentionally different node indices!
  const times = new Float32Array([0.0, 0.5]);
  const translations = new Float32Array([
    tx, 6, 7,
    tx, 6, 7,
  ]);
  const bin = Buffer.concat([Buffer.from(times.buffer), Buffer.from(translations.buffer)]);

  const gltf = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [
      { name: 'Dummy_ExtraNode', children: [1] },
      { name: 'Bone_Root', children: [2] },
      { name: 'Bone_Arm' }, // node index 2 != mesh GLB node index 1!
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

  // Dedupe check: loading again shouldn't duplicate 'ExtWave'
  const resDup = await rm.loadAnimationGLB('/char/Animations/wave.glb', meshAsset, { lazyAnimations: true });
  assert.equal(resDup.count, 0);
  assert.equal(meshAsset.animations.length, 1);

  // Bake by animation name!
  const clip = rm.ensureGLBAnimationClip(meshAsset, 'ExtWave', { sampleRate: 30, loop: true });
  assert.ok(clip);
  assert.equal(clip.label, 'ExtWave');

  // Verify the baked poseData wrote [5, 6, 7] onto boneIdx 1 ('Bone_Arm')
  const poseWrite = writes.filter((w) => w.label === 'SharedClipPosesArenaBuffer').pop();
  assert.ok(poseWrite);
  const f32 = poseWrite.data;
  const poseFloats = LocalBonePoseSchema.f32Length; // 12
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

  // Intercept readAll to count calls & delay slow.glb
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

  // Concurrent dedupe: 3 parallel requests for SlowDance should trigger only 1 readAll
  const p1 = rm.ensureGLBAnimationClipAsync(asset, 'SlowDance');
  const p2 = rm.ensureGLBAnimationClipAsync(asset, 'SlowDance');
  const p3 = rm.ensureGLBAnimationClipAsync(asset, 'SlowDance');
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(slowReadCount, 1);
  releaseSlow();
  const [c1, c2, c3] = await Promise.all([p1, p2, p3]);
  assert.equal(c1.clipId, c2.clipId);
  assert.equal(c2.clipId, c3.clipId);

  // Verify setClipAsync race protection on GPUAnimInstance
  const { GPUAnimInstance } = await import('../src/scene/GPUAnimationSystem.js');
  const fakeSystem = { scene: { resources: rm }, removeInstance() {} };
  const inst = new GPUAnimInstance(fakeSystem, {
    skeleton: asset.skeletons[0],
    nodeId: 0,
    skinOffset: 0,
    alignedBoneCount: 16,
    glbAsset: asset,
  });

  // Reset loaded set to force slow.glb async delay again
  asset._loadedAnimGlbPaths.delete('/hero/Animations/slow.glb');
  asset.animationNameMap.delete('SlowDance');

  const slowPromise = inst.setClipAsync('SlowDance');
  await new Promise((r) => setTimeout(r, 5));
  const fastResult = await inst.setClipAsync('FastRun');
  assert.equal(fastResult.label, 'FastRun');
  assert.equal(inst.currentClip.label, 'FastRun');

  // Now finish slow.glb; stale token must NOT overwrite FastRun
  releaseSlow();
  const staleResult = await slowPromise;
  assert.equal(staleResult, null);
  assert.equal(inst.currentClip.label, 'FastRun');
});
