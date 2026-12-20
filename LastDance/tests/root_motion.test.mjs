import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
globalThis.GPUBufferUsage ??= { VERTEX: 32, INDEX: 16, UNIFORM: 64, STORAGE: 128, COPY_DST: 8, COPY_SRC: 4 };
globalThis.GPUTextureUsage ??= { TEXTURE_BINDING: 4, COPY_DST: 2 };

import { parseGLB } from '../src/resource/GLBParser.js';
import { ResourceManager } from '../src/resource/ResourceManager.js';
import { GPUAnimationSystem, GPUAnimInstance } from '../src/scene/GPUAnimationSystem.js';
import { PhysicsSync } from '../src/scene/PhysicsSync.js';
import { LevelPageAllocator, INVALID_ID } from '../src/scene/LevelPageAllocator.js';
import { LocalBonePoseSchema } from '../src/rhi/StructSchema.js';
import { Quat } from '../src/math/Math.js';
import * as crashcat from '../../shared/thirdparty/crashcat.js';

crashcat.registerAll();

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
    createCommandEncoder: () => ({
      copyBufferToBuffer: () => {},
      beginComputePass: () => ({
        setPipeline: () => {},
        setBindGroup: () => {},
        dispatchWorkgroups: () => {},
        end: () => {},
      }),
      finish: () => ({}),
    }),
    queue: {
      writeTexture: () => {},
      writeBuffer: (buffer, bufferOffset, data, dataOffset = 0, size = undefined) => {
        writes.push({ buffer, label: buffer.label, bufferOffset, data, dataOffset, size });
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

function packMinimalGLB(jsonObj, binBuf) {
  const jsonText = JSON.stringify(jsonObj);
  const jsonBytes = Buffer.from(jsonText, 'utf8');
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  const jsonChunk = Buffer.concat([jsonBytes, Buffer.alloc(jsonPad, 0x20)]);

  const binPad = (4 - (binBuf.length % 4)) % 4;
  const binChunk = Buffer.concat([binBuf, Buffer.alloc(binPad, 0)]);

  const totalLen = 12 + 8 + jsonChunk.length + 8 + binChunk.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // glTF
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLen, 8);

  const jsonHdr = Buffer.alloc(8);
  jsonHdr.writeUInt32LE(jsonChunk.length, 0);
  jsonHdr.writeUInt32LE(0x4e4f534a, 4); // JSON

  const binHdr = Buffer.alloc(8);
  binHdr.writeUInt32LE(binChunk.length, 0);
  binHdr.writeUInt32LE(0x004e4942, 4); // BIN

  return Buffer.concat([header, jsonHdr, jsonChunk, binHdr, binChunk]);
}

function createMockSkeleton() {
  const boneCount = 2;
  const parentIndices = new Uint32Array([INVALID_ID, 0]);
  const restPos = new Float32Array([0, 0, 0, 0, 0.85, 0]);
  const restRot = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1]);
  const restScale = new Float32Array([1, 1, 1, 1, 1, 1]);
  const inverseBindMatrices = new Float32Array(32);
  inverseBindMatrices[0] = inverseBindMatrices[5] = inverseBindMatrices[10] = inverseBindMatrices[15] = 1;
  inverseBindMatrices[16] = inverseBindMatrices[21] = inverseBindMatrices[26] = inverseBindMatrices[31] = 1;
  return {
    skeletonId: 0,
    skeletonOffset: 0,
    boneCount,
    alignedBoneCount: 16,
    maxDepth: 1,
    parentIndices,
    restPos,
    restRot,
    restScale,
    inverseBindMatrices,
    jointNames: ['Root', 'Hips'],
    jointNameMap: new Map([['Root', 0], ['Hips', 1]]),
    nodeToJoint: new Map([[0, 0], [1, 1]]),
  };
}

function createMockScene(resources, maxPages = 2) {
  const allocator = new LevelPageAllocator(maxPages);
  const maxNodes = maxPages * 64;
  const localPos = new Float32Array(maxNodes * 3);
  const localRot = new Float32Array(maxNodes * 4);
  const localScale = new Float32Array(maxNodes * 3);
  return {
    name: 'TestScene',
    resources,
    allocator,
    localPos,
    localRot,
    localScale,
    _boneMatricesCapacity: 256,
    boneMatricesBuffer: { label: 'BoneMatrices' },
    nodesBuffer: { label: 'Nodes' },
    createNode(parentId = INVALID_ID, { pos = [0, 0, 0], rot = [0, 0, 0, 1], scale = [1, 1, 1] } = {}) {
      const id = allocator.allocNode(parentId);
      localPos.set(pos, id * 3);
      localRot.set(rot, id * 4);
      localScale.set(scale, id * 3);
      return id;
    },
    setLocalTransform(nodeId, { pos, rot, scale }) {
      if (!allocator.active[nodeId]) return;
      if (pos) localPos.set(pos, nodeId * 3);
      if (rot) localRot.set(rot, nodeId * 4);
      if (scale) localScale.set(scale, nodeId * 3);
    },
  };
}

test('GLBParser preserves animation.extras in both lazy and eager modes', () => {
  const times = new Float32Array([0, 1]);
  const pos = new Float32Array([0, 0, 0, 0, 0, 2]);
  const bin = Buffer.concat([Buffer.from(times.buffer), Buffer.from(pos.buffer)]);
  const glb = packMinimalGLB({
    asset: { version: '2.0' },
    nodes: [{ name: 'Root' }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: times.byteLength },
      { buffer: 0, byteOffset: times.byteLength, byteLength: pos.byteLength },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 2, type: 'SCALAR' },
      { bufferView: 1, componentType: 5126, count: 2, type: 'VEC3' },
    ],
    animations: [
      {
        name: 'Dash',
        extras: { rootMotion: { enabled: true, mode: 'FULL_3D', rootBone: 'Root', useGravity: false } },
        samplers: [{ input: 0, output: 1, interpolation: 'LINEAR' }],
        channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }],
      },
    ],
  }, bin);

  const lazyParsed = parseGLB(glb, { lazyAnimations: true });
  assert.deepEqual(lazyParsed.animations[0].extras, {
    rootMotion: { enabled: true, mode: 'FULL_3D', rootBone: 'Root', useGravity: false },
  });
  const decoded = lazyParsed.animations[0].decode();
  assert.deepEqual(decoded.extras, {
    rootMotion: { enabled: true, mode: 'FULL_3D', rootBone: 'Root', useGravity: false },
  });

  const eagerParsed = parseGLB(glb, { lazyAnimations: false });
  assert.deepEqual(eagerParsed.animations[0].extras, {
    rootMotion: { enabled: true, mode: 'FULL_3D', rootBone: 'Root', useGravity: false },
  });
});

test('ResourceManager extracts FULL_3D root motion relative to frame0 and locks GPU pose to frame0', () => {
  const { gpu, writes } = createMockGPU();
  const res = new ResourceManager(gpu);
  res.init();
  const skel = createMockSkeleton();

  const q0 = Quat.fromAxisAngle(new Float32Array(4), [0, 1, 0], Math.PI / 6);   // 30 deg at frame 0
  const q1 = Quat.fromAxisAngle(new Float32Array(4), [0, 1, 0], Math.PI / 2);   // 90 deg at t=1 (+60 deg delta)

  const glbAnim = {
    name: 'ClimbVault',
    duration: 1.0,
    extras: {
      rootMotion: { enabled: true, mode: 'FULL_3D', rootBone: 'Hips', useGravity: false },
    },
    channels: [
      {
        targetNode: 1, // Hips (boneIndex = 1)
        path: 'translation',
        interpolation: 'LINEAR',
        times: new Float32Array([0, 1]),
        values: new Float32Array([0.1, 0.85, 0.2, 0.1, 1.85, 2.2]), // delta = (0, +1.0, +2.0) relative to frame0
      },
      {
        targetNode: 1,
        path: 'rotation',
        interpolation: 'LINEAR',
        times: new Float32Array([0, 1]),
        values: new Float32Array([...q0, ...q1]),
      },
    ],
  };

  writes.length = 0;
  const clip = res.registerAnimationClip({
    label: 'ClimbVault',
    skeleton: skel,
    glbAnim,
    sampleRate: 10,
    loop: false,
  });

  const track = clip.rootMotionTrack;
  assert.ok(track);
  assert.equal(track.mode, 'FULL_3D');
  assert.equal(track.rootBoneIndex, 1);
  assert.equal(track.useGravity, false);

  // frame 0 relative delta is strictly (0,0,0) and identity quaternion
  assert.ok(Math.abs(track.pos[0]) < 1e-6);
  assert.ok(Math.abs(track.pos[1]) < 1e-6);
  assert.ok(Math.abs(track.pos[2]) < 1e-6);
  assert.ok(Math.abs(track.rot[0]) < 1e-6);
  assert.ok(Math.abs(track.rot[1]) < 1e-6);
  assert.ok(Math.abs(track.rot[2]) < 1e-6);
  assert.ok(Math.abs(track.rot[3] - 1) < 1e-6);

  // last frame relative delta is (0, +1.0, +2.0) and +60 deg yaw
  const last = track.frameCount - 1;
  assert.ok(Math.abs(track.pos[last * 3 + 0] - 0.0) < 1e-5);
  assert.ok(Math.abs(track.pos[last * 3 + 1] - 1.0) < 1e-5);
  assert.ok(Math.abs(track.pos[last * 3 + 2] - 2.0) < 1e-5);
  const expectedRelRot = Quat.fromAxisAngle(new Float32Array(4), [0, 1, 0], Math.PI / 3);
  assert.ok(Math.abs(Math.abs(
    track.rot[last * 4 + 0] * expectedRelRot[0] +
    track.rot[last * 4 + 1] * expectedRelRot[1] +
    track.rot[last * 4 + 2] * expectedRelRot[2] +
    track.rot[last * 4 + 3] * expectedRelRot[3]
  ) - 1.0) < 1e-4);

  // GPU poseData for Hips (bone 1): stripped XZ is anchored to restPos.xz (0, 0) to prevent crossfade drift,
  // while Y and rotation lock to frame0 (0.85, q0) across all frames
  const poseWrite = writes.find((w) => w.buffer === res.sharedClipPosesBuffer);
  assert.ok(poseWrite);
  const poseF32 = poseWrite.data;
  const poseFloats = LocalBonePoseSchema.f32Length;
  const lastHipsOff = (last * clip.alignedBoneCount + 1) * poseFloats;
  assert.ok(Math.abs(poseF32[lastHipsOff + 0] - 0.0) < 1e-5);
  assert.ok(Math.abs(poseF32[lastHipsOff + 1] - 0.85) < 1e-5);
  assert.ok(Math.abs(poseF32[lastHipsOff + 2] - 0.0) < 1e-5);
  assert.ok(Math.abs(poseF32[lastHipsOff + 5] - q0[1]) < 1e-5);
  assert.ok(Math.abs(poseF32[lastHipsOff + 7] - q0[3]) < 1e-5);
});

test('GPUAnimInstance.advance handles loop wrap-around, scale/rot velocity conversion, and avoids double-advance', async () => {
  const { gpu } = createMockGPU();
  const res = new ResourceManager(gpu);
  res.init();
  const skel = createMockSkeleton();
  const scene = createMockScene(res);
  const animSystem = new GPUAnimationSystem(gpu, scene);
  await animSystem.init();

  // Character rotated +90 deg around Y (local +Z -> world +X), scaled by 1.5
  const rotY90 = Quat.fromAxisAngle(new Float32Array(4), [0, 1, 0], Math.PI / 2);
  const nodeId = scene.createNode(INVALID_ID, {
    pos: [0, 0, 0],
    rot: rotY90,
    scale: [1.5, 1.5, 1.5],
  });

  // 1-second loop moving +2m along local +Z (velocity = 2 m/s local -> 3 m/s scaled -> +3 m/s world +X)
  const clip = res.registerAnimationClip({
    label: 'RunLoop',
    skeleton: skel,
    glbAnim: {
      name: 'RunLoop',
      duration: 1.0,
      extras: { rootMotion: { enabled: true, mode: 'FULL_3D', rootBone: 'Root', useGravity: true } },
      channels: [{
        targetNode: 0,
        path: 'translation',
        interpolation: 'LINEAR',
        times: new Float32Array([0, 1]),
        values: new Float32Array([0, 0, 0, 0, 0, 2]),
      }],
    },
    sampleRate: 20,
    loop: true,
  });

  const inst = new GPUAnimInstance(animSystem, {
    skeleton: skel,
    nodeId,
    skinOffset: 0,
    alignedBoneCount: 16,
    clip,
    time: 0.9,
    loop: true,
  });
  animSystem.instances.push(inst);

  // Step across loop boundary: 0.9s -> 1.1s (dt = 0.2s)
  inst.advance(0.2);
  const rm = inst.getRootMotionDelta();
  assert.equal(rm.active, true);
  assert.ok(Math.abs(rm.pos[2] - 0.4) < 1e-4, `expected wrap-around deltaZ=0.4, got ${rm.pos[2]}`);

  const vel = new Float32Array(3);
  const ok = inst.computeRootMotionVelocity(vel);
  assert.equal(ok, true);
  // local +Z (0.4 * 1.5 / 0.2 = 3.0) rotated +90 deg around Y -> world +X (+3.0, 0, 0)
  assert.ok(Math.abs(vel[0] - 3.0) < 1e-3, `expected vx=3.0, got ${vel[0]}`);
  assert.ok(Math.abs(vel[1] - 0.0) < 1e-4);
  assert.ok(Math.abs(vel[2] - 0.0) < 1e-3);

  // encodeCompute on the same frame must NOT double-advance clipATime
  const timeBeforeEncode = inst.clipATime;
  const encoder = gpu.device.createCommandEncoder();
  animSystem.encodeCompute(encoder, 0.2);
  assert.equal(inst.clipATime, timeBeforeEncode);

  // Next frame without manual advance SHOULD auto-advance inside encodeCompute
  animSystem.encodeCompute(encoder, 0.1);
  assert.ok(Math.abs(inst.clipATime - (timeBeforeEncode + 0.1)) < 1e-6);
});

test('Root Motion velocity drives Crashcat KCC and syncs accurately to SceneNode', async () => {
  const { gpu } = createMockGPU();
  const res = new ResourceManager(gpu);
  res.init();
  const skel = createMockSkeleton();
  const scene = createMockScene(res);
  const animSystem = new GPUAnimationSystem(gpu, scene);
  await animSystem.init();

  // Crashcat world with static floor at y = 0
  const settings = crashcat.createWorldSettings();
  const bpMoving = crashcat.addBroadphaseLayer(settings);
  const bpStatic = crashcat.addBroadphaseLayer(settings);
  const objMoving = crashcat.addObjectLayer(settings, bpMoving);
  const objStatic = crashcat.addObjectLayer(settings, bpStatic);
  crashcat.enableCollision(settings, objMoving, objStatic);
  settings.gravity = [0, -9.81, 0];

  const world = crashcat.createWorld(settings);
  const sync = new PhysicsSync(scene, world);

  crashcat.rigidBody.create(world, {
    motionType: crashcat.MotionType.STATIC,
    shape: crashcat.box.create({ halfExtents: [20, 0.5, 20] }),
    objectLayer: objStatic,
    position: [0, -0.5, 0],
  });

  const playerNodeId = scene.createNode(INVALID_ID, {
    pos: [0, 0, 0],
    rot: [0, 0, 0, 1],
    scale: [1, 1, 1],
  });

  const kccShape = crashcat.capsule.create({ halfHeightOfCylinder: 0.45, radius: 0.35 });
  const character = crashcat.kcc.create(
    { shape: kccShape, shapeOffset: [0, 0.8, 0], maxSlopeAngle: Math.PI / 4 },
    [0, 0.0, 0],
    [0, 0, 0, 1]
  );
  crashcat.kcc.add(world, character);
  sync.bindKCC(playerNodeId, character, { syncRotation: false });

  const kccSettings = crashcat.kcc.createDefaultUpdateSettings();
  const kccFilter = crashcat.filter.create(world.settings.layers);

  // 1-second clip moving +4m along +Z
  const clip = res.registerAnimationClip({
    label: 'ForwardStride',
    skeleton: skel,
    glbAnim: {
      name: 'ForwardStride',
      duration: 1.0,
      extras: { rootMotion: { enabled: true, mode: 'FULL_3D', rootBone: 'Root', useGravity: true } },
      channels: [{
        targetNode: 0,
        path: 'translation',
        interpolation: 'LINEAR',
        times: new Float32Array([0, 1]),
        values: new Float32Array([0, 0, 0, 0, 0, 4]),
      }],
    },
    sampleRate: 30,
    loop: true,
  });

  const inst = new GPUAnimInstance(animSystem, {
    skeleton: skel,
    nodeId: playerNodeId,
    skinOffset: 0,
    alignedBoneCount: 16,
    clip,
    loop: true,
  });

  const vel = new Float32Array(3);
  const dt = 1 / 30;
  for (let step = 0; step < 30; step++) {
    inst.advance(dt);
    assert.equal(inst.computeRootMotionVelocity(vel), true);
    character.linearVelocity = [vel[0], 0, vel[2]];
    crashcat.kcc.update(world, character, dt, [0, -9.81, 0], kccSettings, undefined, kccFilter);
    sync.syncToScene();
  }

  // After 1.0s (30 steps), KCC & SceneNode should have moved ~4.0m along +Z with zero foot sliding
  assert.ok(Math.abs(character.position[2] - 4.0) < 0.05, `expected KCC z~4.0, got ${character.position[2]}`);
  assert.ok(Math.abs(scene.localPos[playerNodeId * 3 + 2] - character.position[2]) < 1e-5);
});

test('*.anim.json sidecar overrides embedded GLB extras cleanly', async () => {
  const { getAnimSidecarPath, applyAnimSidecarExtras } = await import('../src/resource/AnimationResourceStore.js');
  const { VirtualFileSystem, MemoryFileSystem } = await import('../src/resource/VirtualFileSystem.js');

  assert.equal(getAnimSidecarPath('/Player_Child/Animations/Move.glb'), '/Player_Child/Animations/Move.anim.json');

  const vfs = new VirtualFileSystem();
  const mem = new MemoryFileSystem('test');
  mem.setFile('/Player_Child/Animations/Move.anim.json', JSON.stringify({
    version: 1,
    type: 'anim',
    clips: {
      Move_Run: {
        rootMotion: { usage: 'DRIVE_VELOCITY', mode: 'XZ_ONLY', rootBone: 'Root', useGravity: true },
      },
    },
  }));
  vfs.mount('/', mem);

  const anims = [
    { name: 'Move_Run', extras: { rootMotion: { usage: 'MATCH_SPEED', mode: 'FULL_3D' } } },
    { name: 'Move_Idle', extras: null },
  ];

  const applied = await applyAnimSidecarExtras(vfs, '/Player_Child/Animations/Move.glb', anims);
  assert.equal(applied, 1);
  assert.equal(anims[0].extras.rootMotion.usage, 'DRIVE_VELOCITY');
  assert.equal(anims[0].extras.rootMotion.mode, 'XZ_ONLY');
  assert.equal(anims[1].extras, null);
});

test('bakeRootRotToChildren folds Root 180-deg flip into child bone and eliminates half-frame chord shrinkage', () => {
  const { gpu, writes } = createMockGPU();
  const res = new ResourceManager(gpu);
  res.init();
  const skel = createMockSkeleton();

  const q0 = Quat.fromAxisAngle(new Float32Array(4), [0, 1, 0], 0);
  const q90 = Quat.fromAxisAngle(new Float32Array(4), [0, 1, 0], Math.PI / 2);
  const q180 = Quat.fromAxisAngle(new Float32Array(4), [0, 1, 0], Math.PI);
  const qNeg90 = Quat.fromAxisAngle(new Float32Array(4), [0, 1, 0], -Math.PI / 2);

  // 2 frames @ 10fps (duration 0.2s):
  // Frame 0 (t=0.0): Root yaw=0,   Hips local pos=(0, 0.85, +0.25), rot=0   -> world pos=(0, 0.85, +0.25), yaw=0
  // Frame 1 (t=0.1): Root yaw=90,  Hips local pos=(-0.25, 0.85, 0), rot=-90 -> world pos=(0, 0.85, +0.25), yaw=0
  // Frame 2 (t=0.2): Root yaw=180, Hips local pos=(0, 0.85, -0.25), rot=0   -> world pos=(0, 0.85, +0.25), yaw=180
  // Root also translates along -Z by -0.2m at frame 2.
  const glbAnim = {
    name: 'Brake180',
    duration: 0.2,
    extras: {
      rootMotion: {
        enabled: true,
        mode: 'XZ_ONLY',
        rootBone: 'Root',
        useGravity: true,
        bakeRootRotToChildren: true,
      },
    },
    channels: [
      {
        targetNode: 0,
        path: 'translation',
        interpolation: 'LINEAR',
        times: new Float32Array([0, 0.1, 0.2]),
        values: new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, -0.2]),
      },
      {
        targetNode: 0,
        path: 'rotation',
        interpolation: 'LINEAR',
        times: new Float32Array([0, 0.1, 0.2]),
        values: new Float32Array([...q0, ...q90, ...q180]),
      },
      {
        targetNode: 1,
        path: 'translation',
        interpolation: 'LINEAR',
        times: new Float32Array([0, 0.1, 0.2]),
        values: new Float32Array([0, 0.85, 0.25, -0.25, 0.85, 0, 0, 0.85, -0.25]),
      },
      {
        targetNode: 1,
        path: 'rotation',
        interpolation: 'LINEAR',
        times: new Float32Array([0, 0.1, 0.2]),
        values: new Float32Array([...q0, ...qNeg90, ...q0]),
      },
    ],
  };

  writes.length = 0;
  const clip = res.registerAnimationClip({
    label: 'Brake180',
    skeleton: skel,
    glbAnim,
    sampleRate: 10,
    loop: false,
  });

  // Root motion XZ translation track is preserved
  const track = clip.rootMotionTrack;
  assert.ok(track);
  assert.equal(track.mode, 'XZ_ONLY');
  assert.ok(Math.abs(track.pos[2 * 3 + 2] - (-0.2)) < 1e-5);

  const poseWrite = writes.find((w) => w.buffer === res.sharedClipPosesBuffer);
  assert.ok(poseWrite);
  const poseF32 = poseWrite.data;
  const poseFloats = LocalBonePoseSchema.f32Length;

  // Root baked rotation stays identity (frame0 baseRot) on all frames 0..2
  for (let f = 0; f < 3; f++) {
    const rOff = (f * clip.alignedBoneCount + 0) * poseFloats;
    assert.ok(Math.abs(poseF32[rOff + 4]) < 1e-5, `f=${f} root qx`);
    assert.ok(Math.abs(poseF32[rOff + 5]) < 1e-5, `f=${f} root qy`);
    assert.ok(Math.abs(poseF32[rOff + 6]) < 1e-5, `f=${f} root qz`);
    assert.ok(Math.abs(poseF32[rOff + 7] - 1) < 1e-5, `f=${f} root qw`);

    // Hips baked position is consistently (0, 0.85, +0.25) across all 3 frames -> zero half-frame chord shrinkage!
    const hOff = (f * clip.alignedBoneCount + 1) * poseFloats;
    assert.ok(Math.abs(poseF32[hOff + 0] - 0) < 1e-4, `f=${f} hips x=${poseF32[hOff + 0]}`);
    assert.ok(Math.abs(poseF32[hOff + 1] - 0.85) < 1e-4, `f=${f} hips y=${poseF32[hOff + 1]}`);
    assert.ok(Math.abs(poseF32[hOff + 2] - 0.25) < 1e-4, `f=${f} hips z=${poseF32[hOff + 2]}`);
  }

  // At frame 2, Hips absorbed Root's 180-deg rotation -> |dot(hipsRot, q180)| === 1
  const h2Off = (2 * clip.alignedBoneCount + 1) * poseFloats;
  const dot180 = Math.abs(
    poseF32[h2Off + 4] * q180[0] +
    poseF32[h2Off + 5] * q180[1] +
    poseF32[h2Off + 6] * q180[2] +
    poseF32[h2Off + 7] * q180[3]
  );
  assert.ok(Math.abs(dot180 - 1) < 1e-4, `expected Hips frame2 rot ~ 180deg, dot=${dot180}`);
});

test('Stripped Root XZ locks to restPos.xz (0,0) when frame0 has non-zero offset (stop-to-wait drift fix)', () => {
  const { gpu, writes } = createMockGPU();
  const res = new ResourceManager(gpu);
  res.init();
  const skel = createMockSkeleton();

  // Simulates Move_Run_Ed_FootL: Root starts at z=-0.100 and ends at z=0.000
  const glbAnim = {
    name: 'Move_Run_Ed_FootL',
    duration: 0.4,
    extras: {
      rootMotion: { enabled: true, mode: 'FULL_3D', rootBone: 'Root', useGravity: true },
    },
    channels: [
      {
        targetNode: 0,
        path: 'translation',
        interpolation: 'LINEAR',
        times: new Float32Array([0, 0.1, 0.4]),
        values: new Float32Array([0, 0, -0.1, 0, 0, 0, 0, 0, 0]),
      },
    ],
  };

  writes.length = 0;
  const clip = res.registerAnimationClip({
    label: 'Move_Run_Ed_FootL',
    skeleton: skel,
    glbAnim,
    sampleRate: 10,
    loop: false,
  });

  // CPU rootMotionTrack still records relative delta (+0.1m) from frame0
  const track = clip.rootMotionTrack;
  assert.ok(track);
  assert.ok(Math.abs(track.pos[0 * 3 + 2] - 0.0) < 1e-5);
  assert.ok(Math.abs(track.pos[(track.frameCount - 1) * 3 + 2] - 0.1) < 1e-5);

  // GPU poseData locks Root.xz to restPos (0, 0) on every frame so blending to Wait (0, 0) never drifts
  const poseWrite = writes.find((w) => w.buffer === res.sharedClipPosesBuffer);
  assert.ok(poseWrite);
  const poseF32 = poseWrite.data;
  const poseFloats = LocalBonePoseSchema.f32Length;
  for (let f = 0; f < clip.frameCount; f++) {
    const rOff = (f * clip.alignedBoneCount + 0) * poseFloats;
    assert.ok(Math.abs(poseF32[rOff + 0]) < 1e-6, `f=${f} root x should be 0`);
    assert.ok(Math.abs(poseF32[rOff + 2]) < 1e-6, `f=${f} root z should be 0`);
  }
});

test('XZ_YAW 180-deg turn-start converts frame0 root delta into t0 local space (no backward walking)', async () => {
  const { gpu } = createMockGPU();
  const res = new ResourceManager(gpu);
  await res.init();
  const skel = createMockSkeleton();
  const scene = createMockScene(res);
  const animSys = new GPUAnimationSystem(gpu, scene);
  await animSys.init();

  // 模拟 Move_Walk_St_L180：0~0.5s 左转 180°，0.5~1.0s 沿原局部 -Z（即新前方）迈出 0.1m
  const glbAnim = {
    name: 'Move_Walk_St_L180_Mock',
    duration: 1.0,
    extras: {
      rootMotion: { enabled: true, mode: 'XZ_YAW', rootBone: 'Root', useGravity: true },
    },
    channels: [
      {
        targetNode: 0,
        path: 'translation',
        interpolation: 'LINEAR',
        times: new Float32Array([0, 0.5, 1.0]),
        values: new Float32Array([0, 0, 0, 0, 0, -0.02, 0, 0, -0.1]),
      },
      {
        targetNode: 0,
        path: 'rotation',
        interpolation: 'LINEAR',
        times: new Float32Array([0, 0.25, 0.5, 1.0]),
        values: new Float32Array([
          0, 0, 0, 1,
          0, Math.SQRT1_2, 0, Math.SQRT1_2,
          0, 1, 0, 0,
          0, 1, 0, 0,
        ]),
      },
    ],
  };

  const clip = res.registerAnimationClip({
    label: 'Move_Walk_St_L180_Mock',
    skeleton: skel,
    glbAnim,
    sampleRate: 20,
    loop: false,
  });

  const nodeId = scene.createNode(INVALID_ID, { pos: [0, 0, 0], rot: [0, 0, 0, 1], scale: [1, 1, 1] });
  const inst = new GPUAnimInstance(animSys, {
    skeleton: skel,
    nodeId,
    skinOffset: 0,
    alignedBoneCount: 16,
    clip,
    loop: false,
  });

  let facingYaw = 0;
  let worldX = 0;
  let worldZ = 0;
  const vel = new Float32Array(3);
  const qTmp = new Float32Array(4);
  const dt = 0.05;

  for (let i = 0; i < 20; i++) {
    const rm = inst.advance(dt);
    if (rm.active && inst.computeRootMotionVelocity(vel, { dt })) {
      worldX += vel[0] * dt;
      worldZ += vel[2] * dt;
    }
    if (Math.abs(rm.yaw) > 1e-6) {
      facingYaw += rm.yaw;
      scene.setLocalTransform(nodeId, { rot: Quat.fromEulerXYZ(qTmp, 0, facingYaw, 0) });
    }
  }

  // 最终朝向应完整转过 +180°（PI），且世界位移应沿原空间 -Z 前进 -0.1m（而非被双重旋转成 +Z 倒退）
  assert.ok(Math.abs(facingYaw - Math.PI) < 1e-2, `expected facingYaw ~PI, got ${facingYaw}`);
  assert.ok(Math.abs(worldX) < 1e-2, `expected worldX ~0, got ${worldX}`);
  assert.ok(Math.abs(worldZ - (-0.1)) < 1e-2, `expected worldZ ~-0.1 (forward after turn), got ${worldZ}`);
});
