import test from 'node:test';
import assert from 'node:assert/strict';

import {
  EngineUniformSchema,
  SceneUniformSchema,
  ViewUniformSchema,
  SceneNodeSchema,
  NodePatchSchema,
  MaterialDataSchema,
  FrustumSchema,
  PointLightSchema,
  DirectionalLightSchema,
} from '../src/rhi/StructSchema.js';
import { ShaderAssembler } from '../src/render/ShaderAssembler.js';
import { LevelPageAllocator, INVALID_ID } from '../src/scene/LevelPageAllocator.js';
import { Scene } from '../src/scene/Scene.js';
import { Camera } from '../src/scene/Camera.js';
import { Mat4, Quat } from '../src/math/Math.js';
import { buildCullingWGSL } from '../src/shaders/compute/scene_compute.wgsl.js';

test('All Phase 2 StructSchemas are 16-byte aligned with 0 wasted padding', () => {
  const schemas = [
    EngineUniformSchema,
    SceneUniformSchema,
    ViewUniformSchema,
    SceneNodeSchema,
    NodePatchSchema,
    MaterialDataSchema,
    FrustumSchema,
    PointLightSchema,
    DirectionalLightSchema,
  ];
  for (const s of schemas) {
    assert.equal(s.byteSize % 16, 0, `${s.name} byteSize must be multiple of 16`);
    assert.equal(s.paddingBytes, 0, `${s.name} should have 0 wasted padding`);
  }
  assert.equal(EngineUniformSchema.byteSize, 16);
  assert.equal(SceneUniformSchema.byteSize, 112);
});

test('ShaderAssembler produces valid GBuffer and Shadow shaders with custom Hook injection', () => {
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
  assert.ok(!gbuf.code.includes('@group(3)'));
  assert.ok(gbuf.code.includes('if (surf.alpha < uMaterial.alphaCutoff) { discard; }'));
  assert.ok(gbuf.code.includes('visibleInstanceIds[instanceIdx]'));

  const shadowAlpha = ShaderAssembler.buildSurfaceShader(customEffect, 'shadow', false);
  assert.ok(shadowAlpha.code.includes('fn fs_shadow('));
  assert.ok(shadowAlpha.code.includes('uDrawOffset.firstInstance + instanceIdx'));
  assert.ok(!shadowAlpha.code.includes('fn fs_main('));

  const opaqueEffect = { id: 'opaque_std', alphaMask: false };
  const shadowOpaque = ShaderAssembler.buildSurfaceShader(opaqueEffect, 'shadow', true);
  assert.ok(shadowOpaque.code.includes('fn fs_shadow()'));
  assert.ok(!shadowOpaque.code.includes('fn user_fragment('));
});

test('Multi-level Box reparenting preserves nodeId and keeps GPU transform propagation math consistent', () => {
  const alloc = new LevelPageAllocator(8);
  const armA = alloc.allocNode(INVALID_ID);      // L0
  const armB = alloc.allocNode(INVALID_ID);      // L0
  const armBSocket = alloc.allocNode(armB);      // L1

  const cargoRoot = alloc.allocNode(armA);       // L1
  const cargoMid = alloc.allocNode(cargoRoot);   // L2
  const cargoLeaf = alloc.allocNode(cargoMid);   // L3

  const idsBefore = [cargoRoot, cargoMid, cargoLeaf];

  // 迁移到 armBSocket (L1) 下 -> L2, L3, L4
  alloc.reparent(cargoRoot, armBSocket);
  assert.deepEqual([cargoRoot, cargoMid, cargoLeaf], idsBefore);
  assert.equal(alloc.levelOf[cargoRoot], 2);
  assert.equal(alloc.levelOf[cargoMid], 3);
  assert.equal(alloc.levelOf[cargoLeaf], 4);
  assert.equal(alloc.getActiveMaxDepth(), 4);

  const table = alloc.buildDispatchTable();
  assert.equal(table.maxDepth, 4);
  assert.equal(table.levelCounts[0], 1); // armA, armB 同在 L0 1页
  assert.equal(table.levelCounts[1], 1); // armBSocket
  assert.equal(table.levelCounts[2], 1); // cargoRoot
  assert.equal(table.levelCounts[3], 1); // cargoMid
  assert.equal(table.levelCounts[4], 1); // cargoLeaf

  // 校验按层矩阵连乘与树局部空间期望一致
  const mArmB = Mat4.fromRotationTranslationScale(
    Mat4.create(),
    Quat.fromAxisAngle(new Float32Array(4), [0, 1, 0], Math.PI / 2),
    [4, 0, 0],
    [1, 1, 1]
  );
  const mSocket = Mat4.fromRotationTranslationScale(
    Mat4.create(),
    Quat.identity(),
    [0, 2, 0],
    [1, 1, 1]
  );
  const mCargo = Mat4.fromRotationTranslationScale(
    Mat4.create(),
    Quat.identity(),
    [1, 0, 0],
    [1, 1, 1]
  );

  const wSocket = Mat4.multiply(Mat4.create(), mArmB, mSocket);
  const wCargo = Mat4.multiply(Mat4.create(), wSocket, mCargo);
  // armB 绕 Y 转 90 度后，局部 +X 变为世界 -Z；因此 [4,0,0] + [0,2,0] + [0,0,-1] = [4, 2, -1]
  assert.ok(Math.abs(wCargo[12] - 4.0) < 1e-5);
  assert.ok(Math.abs(wCargo[13] - 2.0) < 1e-5);
  assert.ok(Math.abs(wCargo[14] - (-1.0)) < 1e-5);
});

test('Multiple Scene instances isolate nodes, DrawBuckets, and lights independently', () => {
  const mockGpu = { width: 800, height: 600 };
  const s1 = new Scene(mockGpu, { name: 'SceneA', maxPages: 8 });
  const s2 = new Scene(mockGpu, { name: 'SceneB', maxPages: 8 });

  const meshA = { meshId: 0, bounds: [0, 0, 0, 1] };
  const mat1 = { materialId: 0 };
  const mat2 = { materialId: 1 };

  const n1 = s1.createMeshNode({ mesh: meshA, material: mat1 });
  const n2 = s1.createMeshNode({ mesh: meshA, material: mat1, parentId: n1 });
  const m1 = s2.createMeshNode({ mesh: meshA, material: mat2 });

  assert.equal(s1.allocator.activeNodeCount, 2);
  assert.equal(s2.allocator.activeNodeCount, 1);
  assert.equal(s1.buckets.length, 1);
  assert.equal(s1.buckets[0].refCount, 2);
  assert.equal(s2.buckets.length, 1);
  assert.equal(s2.buckets[0].refCount, 1);

  s1.addPointLight({ color: [1, 0, 0], nodeId: n2 });
  assert.equal(s1.pointLights.length, 1);
  assert.equal(s2.pointLights.length, 0);

  s1.destroyNode(n1);
  assert.equal(s1.allocator.activeNodeCount, 0);
  assert.equal(s1.buckets[0].refCount, 0);
  assert.equal(s2.allocator.activeNodeCount, 1);
});

test('Multi-Camera setup updates independent Reversed-Z matrices and shadowViewMask layout', () => {
  const camA = new Camera({ name: 'Main', eye: [0, 5, 10], target: [0, 0, 0], near: 0.1, far: 100 });
  const camB = new Camera({ name: 'Drone', eye: [0, 15, 0.1], target: [0, 0, 0], near: 0.5, far: 80 });
  camA.updateMatrices(16 / 9);
  camB.updateMatrices(420 / 260);

  assert.notEqual(camA.viewProjMat[0], camB.viewProjMat[0]);
  const cameras = [camA, camB];
  const shadowViewId = cameras.length;
  const viewCount = cameras.length + 1;
  const shadowViewMask = 1 << shadowViewId;

  assert.equal(viewCount, 3);
  assert.equal(shadowViewMask, 0b100);
  assert.equal((shadowViewMask & (1 << 0)) !== 0, false);
  assert.equal((shadowViewMask & (1 << 1)) !== 0, false);
  assert.equal((shadowViewMask & (1 << 2)) !== 0, true);
});

test('Culling shader skips both main and shadow views when NODE_FLAG_VISIBLE is unset', () => {
  const wgsl = buildCullingWGSL();
  const csCullBody = wgsl.slice(wgsl.indexOf('fn cs_cull'));
  const visibleCheckIdx = csCullBody.indexOf('(node.flags & NODE_FLAG_VISIBLE) == 0u');
  const shadowCheckIdx = csCullBody.indexOf('NODE_FLAG_CAST_SHADOW');
  assert.ok(visibleCheckIdx > 0, 'cs_cull should early-out when NODE_FLAG_VISIBLE is unset');
  assert.ok(shadowCheckIdx > visibleCheckIdx, 'invisible nodes must be culled before shadow view evaluation');
});
