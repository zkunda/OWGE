import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
globalThis.GPUBufferUsage ??= { VERTEX: 32, INDEX: 16, UNIFORM: 64, STORAGE: 128, COPY_DST: 8, COPY_SRC: 4 };
globalThis.GPUTextureUsage ??= { TEXTURE_BINDING: 4, COPY_DST: 2 };

import { PagedSlabAllocator, BONE_PAGE_BONES } from '../src/rhi/PagedSlabAllocator.js';
import { getSharedLayouts } from '../src/rhi/SharedLayouts.js';
import { ShaderAssembler } from '../src/render/ShaderAssembler.js';
import { ResourceManager, DefaultSkinnedPBRShader } from '../src/resource/ResourceManager.js';
import { Scene } from '../src/scene/Scene.js';
import { AnimationPlayer } from '../src/scene/AnimationPlayer.js';
import { INVALID_ID } from '../src/scene/LevelPageAllocator.js';
import { Mat4 } from '../src/math/Math.js';
import { buildCullingWGSL, buildPatchNodesWGSL } from '../src/shaders/compute/scene_compute.wgsl.js';
import { buildAnimSampleWGSL, buildAnimHierarchyWGSL } from '../src/shaders/compute/anim_compute.wgsl.js';
import { AnimInstanceSchema, ClipMetaSchema, BoneSocketSchema } from '../src/rhi/StructSchema.js';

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

test('PagedSlabAllocator supports >256 bone multi-page contiguous spans and frees them cleanly', () => {
  const alloc = new PagedSlabAllocator(2); // 512 bones
  const small = alloc.alloc(16);
  assert.equal(small.pageId, 0);

  // Page 0 is partially used, so a 309-bone (2-page) request must grow and pick contiguous pages [1, 2]
  const large = alloc.alloc(309);
  assert.equal(large.alignedCount, BONE_PAGE_BONES * 2);
  assert.equal(large.pageSpan, 2);
  assert.equal(large.pageId, 1);
  assert.equal(large.offset, 1 * BONE_PAGE_BONES);
  assert.equal(large.expanded, true);

  alloc.free(large.offset, large.alignedCount);
  assert.equal(alloc.allocatedBones, 16);

  // Re-allocating 309 bones should reuse the freed contiguous pages without growing further
  const capBefore = alloc.totalCapacityBones;
  const large2 = alloc.alloc(309);
  assert.equal(alloc.totalCapacityBones, capBefore);
  assert.equal(large2.pageId, 1);
});

test('AnimationPlayer samples LINEAR/STEP tracks, computes hierarchical FK + IBM, and cleans up slots', async () => {
  const { gpu } = createMockGPU();
  const res = new ResourceManager(gpu);
  res.init();

  const skel = res.registerSkeleton({
    label: 'TwoBone',
    parentIndices: [INVALID_ID, 0],
    restPos: new Float32Array([0, 0, 0, 0, 1, 0]),
    restRot: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1]),
    restScale: new Float32Array([1, 1, 1, 1, 1, 1]),
    inverseBindMatrices: new Float32Array([
      1, 0, 0, 0,  0, 1, 0, 0,  0, 0, 1, 0,  0, 0, 0, 1,
      1, 0, 0, 0,  0, 1, 0, 0,  0, 0, 1, 0,  0, -1, 0, 1,
    ]),
    jointNames: ['root', 'child'],
  });
  skel.nodeToJoint = new Map([[10, 0], [11, 1]]);

  const mesh = res.registerMesh({
    label: 'SkinnedBox',
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uvs: new Float32Array([0, 0, 1, 0, 0, 1]),
    indices: new Uint16Array([0, 1, 2]),
    joints: new Uint16Array([0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]),
    weights: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]),
    skeleton: skel,
  });
  const mat = res.createMaterial({ label: 'SkinMat', effect: DefaultSkinnedPBRShader });

  const scene = new Scene(gpu, { name: 'AnimScene', maxPages: 8, resources: res });
  await scene.init();

  let lazyDecoded = false;
  const fakeGLB = {
    path: '/test.glb',
    skeletons: [skel],
    meshes: [{ name: 'm', skinIndex: 0, primitives: [{ mesh, material: mat, skeleton: skel }] }],
    animations: [
      {
        index: 0,
        name: 'MoveUp',
        lazy: true,
        decode: () => {
          lazyDecoded = true;
          return {
            index: 0,
            name: 'MoveUp',
            duration: 1.0,
            channels: [
              {
                targetNode: 10,
                path: 'translation',
                interpolation: 'LINEAR',
                times: new Float32Array([0, 1]),
                values: new Float32Array([0, 0, 0, 2, 0, 0]),
              },
              {
                targetNode: 11,
                path: 'translation',
                interpolation: 'STEP',
                times: new Float32Array([0, 0.5]),
                values: new Float32Array([0, 1, 0, 0, 3, 0]),
              },
            ],
          };
        },
      },
    ],
  };

  const player = AnimationPlayer.instantiateGLB(scene, fakeGLB, {
    pos: [0, 0, 0],
    animIndex: 0,
    time: 0.5,
  });

  assert.equal(lazyDecoded, true);
  // At t=0.5: root translated to x=1.0, child STEP jumped to local y=3.0 (IBM has y=-1 -> skin ty=2.0)
  assert.ok(Math.abs(player.skinMatrices[12] - 1.0) < 1e-5);
  assert.ok(Math.abs(player.skinMatrices[16 + 12] - 1.0) < 1e-5);
  assert.ok(Math.abs(player.skinMatrices[16 + 13] - 2.0) < 1e-5);

  const allocBeforeDispose = scene.boneSlabAllocator.allocatedBones;
  assert.equal(allocBeforeDispose, 16);
  player.dispose();
  assert.equal(scene.boneSlabAllocator.allocatedBones, 0);
});

test('Native SubMesh merges primitives into one VB/IB, uses one SceneNode with contiguous buckets, and emits multi-bucket culling WGSL', async () => {
  const { gpu } = createMockGPU();
  const res = new ResourceManager(gpu);
  res.init();

  const mergedMesh = res.registerMesh({
    label: 'TwoPartProp',
    primitives: [
      {
        name: 'PartA',
        positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
        normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
        uvs: new Float32Array([0, 0, 1, 0, 0, 1]),
        indices: new Uint16Array([0, 1, 2]),
        materialIndex: 0,
      },
      {
        name: 'PartB',
        positions: new Float32Array([2, 0, 0, 3, 0, 0, 2, 1, 0, 3, 1, 0]),
        normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
        uvs: new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]),
        indices: new Uint16Array([0, 1, 2, 1, 3, 2]),
        materialIndex: 1,
      },
    ],
  });

  assert.equal(mergedMesh.subMeshes.length, 2);
  assert.equal(mergedMesh.vertexCount, 7);
  assert.equal(mergedMesh.indexCount, 9);
  assert.equal(mergedMesh.indexFormat, 'uint16');
  assert.deepEqual(
    mergedMesh.subMeshes.map((s) => [s.firstIndex, s.indexCount, s.baseVertex]),
    [[0, 3, 0], [3, 6, 3]]
  );

  const matA = res.createMaterial({ label: 'MatA' });
  const matB = res.createMaterial({ label: 'MatB' });
  const scene = new Scene(gpu, { name: 'SubMeshScene', maxPages: 8, resources: res });
  await scene.init();

  // Two instances share the same 2 contiguous buckets, each taking only 1 SceneNode
  const n0 = scene.createMeshNode({ mesh: mergedMesh, materials: [matA, matB], pos: [0, 0, 0] });
  const n1 = scene.createMeshNode({ mesh: mergedMesh, materials: [matA, matB], pos: [5, 0, 0] });

  assert.equal(scene.buckets.length, 2);
  assert.equal(scene.bucketIds[n0], 0);
  assert.equal(scene.bucketIds[n1], 0);
  assert.equal(scene.bucketCounts[n0], 2);
  assert.equal((scene.flags[n0] >>> 16), 2);
  assert.equal(scene.buckets[0].subMeshIndex, 0);
  assert.equal(scene.buckets[1].subMeshIndex, 1);
  assert.equal(scene.buckets[0].refCount, 2);
  assert.equal(scene.buckets[1].refCount, 2);

  scene.destroyNode(n0);
  assert.equal(scene.buckets[0].refCount, 1);
  assert.equal(scene.buckets[1].refCount, 1);

  scene.destroyNode(n1);
  assert.equal(scene.buckets[0].refCount, 0);
  assert.equal(scene.buckets[1].refCount, 0);

  const cullWgsl = buildCullingWGSL();
  assert.ok(cullWgsl.includes('node.flags >> 16u'));
  assert.ok(cullWgsl.includes('let bId = node.bucketId + s;'));
});

test('GPUAnimationSystem structs, WGSL shaders, ClipPosePool coalescing, and encodeCompute pipeline', async () => {
  assert.equal(AnimInstanceSchema.byteSize, 96);
  assert.equal(ClipMetaSchema.byteSize, 32);
  assert.equal(BoneSocketSchema.byteSize, 48);

  const sampleWgsl = buildAnimSampleWGSL();
  const hierWgsl = buildAnimHierarchyWGSL();
  assert.ok(sampleWgsl.includes('fn cs_anim_sample'));
  assert.ok(sampleWgsl.includes('engine_sampleClipPose'));
  assert.ok(sampleWgsl.includes('boneMasks'));
  assert.ok(sampleWgsl.includes('baseClipCount'));
  assert.ok(hierWgsl.includes('fn cs_anim_hierarchy'));
  assert.ok(hierWgsl.includes('storageBarrier()'));
  assert.ok(hierWgsl.includes('boneSockets'));

  const { gpu } = createMockGPU();
  const res = new ResourceManager(gpu);
  res.init();

  const skel = res.registerSkeleton({
    label: 'GpuSkel',
    parentIndices: [INVALID_ID, 0],
    restPos: new Float32Array([0, 0, 0, 0, 1, 0]),
    restRot: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1]),
    restScale: new Float32Array([1, 1, 1, 1, 1, 1]),
    inverseBindMatrices: new Float32Array([
      1, 0, 0, 0,  0, 1, 0, 0,  0, 0, 1, 0,  0, 0, 0, 1,
      1, 0, 0, 0,  0, 1, 0, 0,  0, 0, 1, 0,  0, -1, 0, 1,
    ]),
    jointNames: ['Root', 'Hand'],
  });
  skel.nodeToJoint = new Map([[0, 0], [1, 1]]);

  const clipA = res.registerAnimationClip({
    key: 'clipA',
    skeleton: skel,
    sampleRate: 30,
    rootMotionMode: 'XZ_ONLY',
    glbAnim: {
      name: 'Walk',
      duration: 0.5,
      channels: [
        { targetNode: 0, path: 'translation', interpolation: 'LINEAR', times: new Float32Array([0, 0.5]), values: new Float32Array([0, 0, 0, 2, 0, 0]) },
      ],
    },
  });
  const clipB = res.registerAnimationClip({
    key: 'clipB',
    skeleton: skel,
    sampleRate: 30,
    glbAnim: { name: 'Idle', duration: 0.5, channels: [] },
  });

  assert.ok(clipA.rootMotionTrack);
  assert.equal(clipA.poseOffset, 0);
  assert.equal(clipB.poseOffset, 256);

  // Free clipA and verify ClipPosePool coalescing / reuse
  res.releaseAnimationClip(clipA, true);
  assert.equal(res.clipPosePool.allocatedPoses, 256);

  const mesh = res.registerMesh({
    label: 'GpuMesh',
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uvs: new Float32Array([0, 0, 1, 0, 0, 1]),
    indices: new Uint16Array([0, 1, 2]),
    joints: new Uint16Array([0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]),
    weights: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]),
    skeleton: skel,
  });
  const mat = res.createMaterial({ label: 'GpuMat', effect: DefaultSkinnedPBRShader });
  const scene = new Scene(gpu, { name: 'GpuAnimScene', maxPages: 8, resources: res });
  await scene.init();

  const fakeGLB = {
    path: '/gpu_test.glb',
    skeletons: [skel],
    meshes: [{ name: 'm', skinIndex: 0, mesh, materials: [mat], primitives: [{ mesh, material: mat, skeleton: skel }] }],
    animations: [{ name: 'Idle', duration: 0.5, channels: [] }],
  };

  const inst = scene.animations.instantiateGLB(fakeGLB, { animIndex: 0, time: 0.1 });
  const weaponNode = scene.createNode({ parentId: inst.nodeId });
  inst.attachSocket('Hand', weaponNode, { localPos: [0, 0.2, 0] });

  const dispatchedPasses = [];
  const mockEncoder = {
    beginComputePass: (desc) => {
      dispatchedPasses.push(desc.label);
      return { setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, end() {} };
    },
  };
  scene.animations.encodeCompute(mockEncoder, 1 / 60);
  assert.deepEqual(dispatchedPasses, ['GpuAnimScene_AnimSampleCS', 'GpuAnimScene_AnimHierarchyCS']);

  inst.dispose();
  assert.equal(scene.animations.instances.length, 0);
  assert.equal(scene.animations.sockets.length, 0);
  assert.equal(scene.boneSlabAllocator.allocatedBones, 0);
});

test('AnimationResourceStore LRU keeps idle clips under budget and evicts least-recently-used first', () => {
  const { gpu } = createMockGPU();
  const res = new ResourceManager(gpu);
  res.init();
  res.clipCacheBudgetPoses = 512; // 最多保留 2 个 256-pose clip

  const mkClip = (name) => {
    const alloc = res.clipPosePool.alloc(256);
    const clipId = res.animationClips.length;
    const clip = {
      clipId,
      key: `lru:${name}`,
      label: name,
      poseOffset: alloc.offset,
      alignedPoses: alloc.alignedPoses,
      persistent: false,
      refCount: 0,
      disposed: false,
    };
    res.animationClips[clipId] = clip;
    res._clipCache.set(clip.key, clip);
    return clip;
  };

  const a = mkClip('A');
  const b = mkClip('B');
  res.releaseAnimationClip(a); // idle: [A]
  res.releaseAnimationClip(b); // idle: [A, B], total = 512 (under budget)
  assert.equal(a.disposed, false);
  assert.equal(b.disposed, false);

  // Touch A so B becomes least-recently-used
  res.retainAnimationClip(a);
  res.releaseAnimationClip(a); // idle: [B, A]

  const c = mkClip('C');
  res.releaseAnimationClip(c); // total = 768 > 512 -> evicts B, keeps A & C
  assert.equal(b.disposed, true);
  assert.equal(a.disposed, false);
  assert.equal(c.disposed, false);
  assert.equal(res.clipPosePool.allocatedPoses, 512);
});

test('GPU SpringBone schemas, WGSL shaders, and compileSpringChainsForSkeleton handle Ph_Cap chain cleanly', async () => {
  const { SpringChainMetaSchema, SpringBoneMetaSchema, SpringBoneStateSchema } = await import('../src/rhi/StructSchema.js');
  const { buildAnimSpringWGSL, buildAnimFinalizeWGSL, buildAnimHierarchyWGSL } = await import('../src/shaders/compute/anim_compute.wgsl.js');
  const { compileSpringChainsForSkeleton } = await import('../src/scene/GPUAnimationSystem.js');

  assert.equal(SpringChainMetaSchema.byteSize, 32);
  assert.equal(SpringBoneMetaSchema.byteSize, 32);
  assert.equal(SpringBoneStateSchema.byteSize, 32);

  const springWGSL = buildAnimSpringWGSL();
  const finWGSL = buildAnimFinalizeWGSL();
  const hierWGSL = buildAnimHierarchyWGSL();
  assert.ok(springWGSL.includes('fn cs_anim_spring'));
  assert.ok(finWGSL.includes('fn cs_anim_finalize'));
  assert.ok(hierWGSL.includes('ANIM_FLAG_HAS_SPRING'));
  // Ensure cs_anim_spring stays within WebGPU default 8 storage buffers per stage
  const storageMatches = springWGSL.match(/var<storage,/g) || [];
  assert.ok(storageMatches.length <= 8, `Expected <= 8 storage buffers, got ${storageMatches.length}`);

  const INVALID = 0xFFFFFFFF;
  const parents = new Uint32Array([INVALID, 0, 1, 2, 3, 4, 5, 6]);
  const restPos = new Float32Array([
    0, 0, 0,
    0.2, -0.1, 0,
    0.1, 0, 0,
    0.09, 0, 0,
    0.08, 0, 0,
    0.08, 0, 0,
    0.08, 0, 0,
    0.08, 0, 0,
  ]);
  const names = ['Head', 'Ph_Cap_1', 'Ph_Cap_2', 'Ph_Cap_3', 'Ph_Cap_4', 'Ph_Cap_5', 'Ph_Cap_6', 'Ph_Cap_7'];
  const jointNameMap = new Map(names.map((n, i) => [n, i]));
  const skeleton = {
    boneCount: names.length,
    parentIndices: parents,
    depths: new Uint16Array([0, 1, 2, 3, 4, 5, 6, 7]),
    restPos,
    jointNames: names,
    jointNameMap,
  };

  // Nested overlapping root Ph_Cap_4 should be skipped automatically
  const c1 = compileSpringChainsForSkeleton(skeleton, [
    { boneName: 'Ph_Cap_4', boneIndex: 4, stiffness: 0.2, tailEndOffset: 0.15 },
    { boneName: 'Ph_Cap_1', boneIndex: 1, stiffness: 0.35, drag: 0.25, tailEndOffset: 0.15 },
  ]);
  assert.equal(c1.chains.length, 1);
  assert.equal(c1.totalBones, 7);
  assert.deepEqual(c1.chains[0].bones.map((b) => b.boneIndex), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(c1.chains[0].bones[0].childBoneIndex, 2);
  assert.equal(c1.chains[0].bones[6].childBoneIndex, INVALID);
  assert.ok(Math.abs(c1.chains[0].bones[6].tailOffset[0] - 0.15) < 1e-6);
  assert.ok(Math.abs(c1.chains[0].bones[6].tailOffset[1]) < 1e-6);

  // Changing scalar params keeps topologyKey identical (preserves GPU momentum)
  const c2 = compileSpringChainsForSkeleton(skeleton, [
    { boneName: 'Ph_Cap_1', boneIndex: 1, stiffness: 0.8, drag: 0.1, weight: 0.6 },
  ]);
  assert.equal(c2.topologyKey, c1.topologyKey);
});

test('PagedSlabAllocator aligns to 16 bones, isolates size classes, and reclaims whole pages', () => {
  const alloc = new PagedSlabAllocator(2);
  assert.equal(alloc.totalCapacityBones, 512);

  const a = alloc.alloc(10);
  const b = alloc.alloc(16);
  assert.equal(a.alignedCount, 16);
  assert.equal(b.alignedCount, 16);
  assert.equal(a.pageId, b.pageId);
  assert.equal(b.offset, a.offset + 16);

  const c = alloc.alloc(100);
  assert.equal(c.alignedCount, 112);
  assert.notEqual(c.pageId, a.pageId);
  assert.equal(alloc.activePageCount, 2);

  alloc.free(a.offset, a.alignedCount);
  alloc.free(b.offset, b.alignedCount);
  assert.equal(alloc.activePageCount, 1);

  const boss = alloc.alloc(241);
  assert.equal(boss.alignedCount, 256);
  assert.equal(boss.expanded, false);
  assert.equal(alloc.activePageCount, 2);

  const extra = alloc.alloc(64);
  assert.equal(extra.expanded, true);
  assert.equal(alloc.totalCapacityBones, 4 * BONE_PAGE_BONES);
});

test('Skinned shaders, PatchNodes WGSL, and boneMatrices binding visibility', () => {
  const patchWgsl = buildPatchNodesWGSL();
  assert.ok(patchWgsl.includes('nodes[id].skinOffset = p.skinOffset;'));

  const { gpu } = createMockGPU();
  const layouts = getSharedLayouts(gpu);
  const boneBinding = layouts.sceneReadGroup1Layout.entries.find((e) => e.binding === 2);
  assert.ok(boneBinding);
  assert.equal(boneBinding.visibility, GPUShaderStage.VERTEX);

  const customSkinned = {
    id: 'jelly_character',
    skinned: true,
    alphaMask: false,
    vertex: `
      fn user_vertex(in : VertexInput, node : SceneNode, instanceIdx : u32) -> VertexSurface {
          var surf = default_vertex(in);
          surf.worldOffset = vec3f(0.0, 0.05, 0.0);
          return surf;
      }
    `,
  };
  const gbuf = ShaderAssembler.buildSurfaceShader(customSkinned, 'gbuffer', true);
  assert.ok(gbuf.code.includes('@group(1) @binding(2) var<storage, read> boneMatrices : array<mat4x4f>;'));
  assert.ok(gbuf.code.includes('struct SkinnedVertexInput'));
  assert.ok(gbuf.code.includes('fn engine_skinVertex('));
  assert.ok(gbuf.code.includes('cross(sc1, sc2)'));
  assert.ok(gbuf.code.includes('let in = engine_skinVertex(rawIn, node);'));
  assert.ok(gbuf.code.includes('let surf = user_vertex(in, node, instanceIdx);'));

  const shadow = ShaderAssembler.buildSurfaceShader(DefaultSkinnedPBRShader, 'shadow', true);
  assert.ok(shadow.code.includes('fn engine_skinVertex('));
  assert.ok(shadow.code.includes('fn fs_shadow()'));
});

test('ResourceManager + Scene + SkinMesh end-to-end: Stream 1 packing, non-uniform FK, and dispose reclamation', async () => {
  const { gpu, writes } = createMockGPU();
  const rm = new ResourceManager(gpu);
  rm.init();

  const ibm0 = Mat4.create();
  const ibm1 = Mat4.create();
  ibm1[13] = -1.0;
  const ibm = new Float32Array(32);
  ibm.set(ibm0, 0);
  ibm.set(ibm1, 16);

  const skeleton = rm.registerSkeleton({
    key: 'test_skel',
    label: 'TwoBoneSkel',
    parentIndices: [INVALID_ID, 0],
    restPos: new Float32Array([0, 0, 0, 0, 1, 0]),
    restRot: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1]),
    restScale: new Float32Array([1, 1, 1, 1, 1, 1]),
    inverseBindMatrices: ibm,
    jointNames: ['root', 'head'],
  });
  assert.equal(skeleton.boneCount, 2);
  assert.equal(skeleton.alignedBoneCount, 16);
  assert.equal(skeleton.depths[0], 0);
  assert.equal(skeleton.depths[1], 1);

  const mesh = rm.registerMesh({
    key: 'test_skin_mesh',
    label: 'JellyCube',
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    indices: new Uint16Array([0, 1, 2]),
    joints: new Uint16Array([0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0]),
    weights: new Float32Array([0.7, 0.3, 0, 0, 0.5, 0.5, 0, 0, 1.0, 0, 0, 0]),
    skeleton,
  });
  assert.equal(mesh.isSkinned, true);
  assert.ok(mesh.skinVertexBuffer);
  const skinWrite = writes.find((w) => w.label === 'JellyCube_SkinVB');
  assert.ok(skinWrite);
  assert.equal(skinWrite.data[4] + skinWrite.data[5] + skinWrite.data[6] + skinWrite.data[7], 65535);

  const mat = rm.createMaterial({
    label: 'SkinnedMat',
    effect: DefaultSkinnedPBRShader,
  });

  const scene = new Scene(gpu, { name: 'SkinScene', maxPages: 4, resources: rm });
  await scene.init();

  const skinMesh = scene.createSkinMesh({
    mesh,
    material: mat,
    pos: [2, 0, 0],
  });

  assert.equal(skinMesh.skinOffset, 0);
  assert.equal(skinMesh.alignedBoneCount, 16);
  assert.equal(scene.skinOffsets[skinMesh.nodeId], 0);
  assert.equal(skeleton.refCount, 1);
  assert.equal(skinMesh.getBoneIndex('head'), 1);

  assert.ok(Math.abs(skinMesh.skinMatrices[16 + 13]) < 1e-6);

  skinMesh.setBoneLocalScale(1, [2.0, 0.5, 1.5]);
  const updated = skinMesh.updateSkinMatrices();
  assert.equal(updated, true);
  assert.equal(skinMesh.skinMatrices[16 + 0], 2.0);
  assert.equal(skinMesh.skinMatrices[16 + 5], 0.5);
  assert.equal(skinMesh.skinMatrices[16 + 10], 1.5);
  assert.ok(Math.abs(skinMesh.skinMatrices[16 + 13] - 0.5) < 1e-6);

  const boneWrite = writes.filter((w) => w.label === 'SkinScene_BoneMatrices').pop();
  assert.ok(boneWrite);
  assert.equal(boneWrite.bufferOffset, 0);
  assert.equal(boneWrite.size, 2 * 64);

  skinMesh.dispose();
  assert.equal(scene.boneSlabAllocator.allocatedBones, 0);
  assert.equal(scene.boneSlabAllocator.activePageCount, 0);
  assert.equal(scene.skinOffsets[0], INVALID_ID);
  assert.equal(skeleton.refCount, 0);
  assert.equal(skeleton.disposed, true);
});
