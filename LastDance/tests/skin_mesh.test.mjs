import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
globalThis.GPUBufferUsage ??= { VERTEX: 32, INDEX: 16, UNIFORM: 64, STORAGE: 128, COPY_DST: 8, COPY_SRC: 4 };
globalThis.GPUTextureUsage ??= { TEXTURE_BINDING: 4, COPY_DST: 2 };

import { PagedSlabAllocator, BONE_PAGE_BONES } from '../src/rhi/PagedSlabAllocator.js';
import { getSharedLayouts } from '../src/rhi/SharedLayouts.js';
import {
  SceneNodeSchema,
  NodePatchSchema,
  SkeletonBoneMetaSchema,
  LocalBonePoseSchema,
} from '../src/rhi/StructSchema.js';
import { ShaderAssembler } from '../src/render/ShaderAssembler.js';
import { buildPatchNodesWGSL } from '../src/shaders/compute/scene_compute.wgsl.js';
import { ResourceManager, DefaultSkinnedPBRShader } from '../src/resource/ResourceManager.js';
import { Scene } from '../src/scene/Scene.js';
import { INVALID_ID } from '../src/scene/LevelPageAllocator.js';
import { Mat4 } from '../src/math/Math.js';

function createMockGPU() {
  const writes = [];
  const destroyed = [];
  let samplerId = 0;
  let texId = 0;
  let bgId = 0;

  const device = {
    features: new Set(['indirect-first-instance', 'texture-compression-astc']),
    createBindGroupLayout: (desc) => ({ ...desc }),
    createPipelineLayout: (desc) => ({ ...desc }),
    createShaderModule: (desc) => ({ ...desc }),
    createComputePipeline: (desc) => ({
      ...desc,
      getBindGroupLayout: () => ({}),
    }),
    createSampler: (desc) => ({ id: ++samplerId, ...desc }),
    createTexture: (desc) => {
      const id = ++texId;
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
    createBindGroup: (desc) => ({ id: ++bgId, ...desc }),
    createCommandEncoder: () => ({
      copyBufferToBuffer: () => {},
      finish: () => ({}),
    }),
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
    destroyed,
  };
}

test('PagedSlabAllocator aligns to 16 bones, isolates size classes, and reclaims whole pages', () => {
  const alloc = new PagedSlabAllocator(2); // 2 pages = 512 bones
  assert.equal(alloc.totalCapacityBones, 512);

  // 16 骨小模型进 class 0 (page 0)
  const a = alloc.alloc(10);
  const b = alloc.alloc(16);
  assert.equal(a.alignedCount, 16);
  assert.equal(b.alignedCount, 16);
  assert.equal(a.pageId, b.pageId);
  assert.equal(b.offset, a.offset + 16);

  // 100 骨大角色对齐到 112 骨，进 class 3（绝不混入 16 骨页面）
  const c = alloc.alloc(100);
  assert.equal(c.alignedCount, 112);
  assert.notEqual(c.pageId, a.pageId);
  assert.equal(alloc.activePageCount, 2);

  // 释放掉 a 和 b，class 0 页应整页退回 freePages，可立刻再给 256 骨 Boss 整页使用（无需扩容）
  alloc.free(a.offset, a.alignedCount);
  alloc.free(b.offset, b.alignedCount);
  assert.equal(alloc.activePageCount, 1);

  const boss = alloc.alloc(241);
  assert.equal(boss.alignedCount, 256);
  assert.equal(boss.expanded, false);
  assert.equal(alloc.activePageCount, 2);

  // 超出容量时自动倍增扩容
  const extra = alloc.alloc(64);
  assert.equal(extra.expanded, true);
  assert.equal(alloc.totalCapacityBones, 4 * BONE_PAGE_BONES);
});

test('Skeletal StructSchemas and PatchNodes WGSL preserve 16-byte alignment and skinOffset propagation', () => {
  const schemas = [
    [SceneNodeSchema, 160],
    [NodePatchSchema, 96],
    [SkeletonBoneMetaSchema, 112],
    [LocalBonePoseSchema, 48],
  ];
  for (const [s, expectedSize] of schemas) {
    assert.equal(s.byteSize, expectedSize, `${s.name} size`);
    assert.equal(s.byteSize % 16, 0, `${s.name} 16-byte aligned`);
    assert.equal(s.paddingBytes, 0, `${s.name} 0 padding`);
  }

  const patchWgsl = buildPatchNodesWGSL();
  assert.ok(patchWgsl.includes('nodes[id].skinOffset = p.skinOffset;'));

  // 确认 @group(1) @binding(2) boneMatrices 仅对 VERTEX 阶段可见，避免挤爆 Culling Compute 的 8 个 Storage Buffer 上限
  const { gpu } = createMockGPU();
  const layouts = getSharedLayouts(gpu);
  const boneBinding = layouts.sceneReadGroup1Layout.entries.find((e) => e.binding === 2);
  assert.ok(boneBinding);
  assert.equal(boneBinding.visibility, GPUShaderStage.VERTEX);
});

test('ShaderAssembler builds Skinned GBuffer & Shadow shaders with cofactor normal transform and Hook preservation', () => {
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

  // 构造 2 根骨骼：Bone 0 (root) -> Bone 1 (offset y=+1 in bind pose)
  const ibm0 = Mat4.create();
  const ibm1 = Mat4.create();
  ibm1[13] = -1.0; // bind pose at (0, 1, 0), so IBM translates by (0, -1, 0)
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

  // 构造带非均匀权重 (0.7 + 0.3) 的 Skinned Mesh，验证 Stream 1 unorm16x4 归一化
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

  // 初始 Rest Pose：globalPose * IBM 应为单位矩阵
  assert.ok(Math.abs(skinMesh.skinMatrices[16 + 13]) < 1e-6);

  // 对 Bone 1 施加果冻不等比缩放 [2.0, 0.5, 1.5]
  skinMesh.setBoneLocalScale(1, [2.0, 0.5, 1.5]);
  const updated = skinMesh.updateSkinMatrices();
  assert.equal(updated, true);
  // Bone 1 skinMatrix = T(0,1,0) * S(2,0.5,1.5) * T(0,-1,0) => diag(2, 0.5, 1.5, 1), ty = 1 - 0.5 = 0.5
  assert.equal(skinMesh.skinMatrices[16 + 0], 2.0);
  assert.equal(skinMesh.skinMatrices[16 + 5], 0.5);
  assert.equal(skinMesh.skinMatrices[16 + 10], 1.5);
  assert.ok(Math.abs(skinMesh.skinMatrices[16 + 13] - 0.5) < 1e-6);

  const boneWrite = writes.filter((w) => w.label === 'SkinScene_BoneMatrices').pop();
  assert.ok(boneWrite);
  assert.equal(boneWrite.bufferOffset, 0);
  assert.equal(boneWrite.size, 2 * 64);

  // Dispose 归还槽位、销毁节点、释放骨架引用计数
  skinMesh.dispose();
  assert.equal(scene.boneSlabAllocator.allocatedBones, 0);
  assert.equal(scene.boneSlabAllocator.activePageCount, 0);
  assert.equal(scene.skinOffsets[0], INVALID_ID);
  assert.equal(skeleton.refCount, 0);
  assert.equal(skeleton.disposed, true);
});
