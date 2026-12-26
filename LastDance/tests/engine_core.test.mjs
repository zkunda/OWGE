import test from 'node:test';
import assert from 'node:assert/strict';

import {
  defineStruct,
  CameraUniformSchema,
  EngineUniformSchema,
  SceneUniformSchema,
  ViewUniformSchema,
  SceneNodeSchema,
  NodePatchSchema,
  MaterialDataSchema,
  FrustumSchema,
  PointLightSchema,
  DirectionalLightSchema,
  ParticleSchema,
  EmitterUniformSchema,
  SkeletonBoneMetaSchema,
  LocalBonePoseSchema,
  BakeEnvUniformSchema,
} from '../src/rhi/StructSchema.js';
import { Mat4, Vec3, Frustum } from '../src/math/Math.js';
import { LevelPageAllocator, INVALID_ID, PAGE_SIZE } from '../src/scene/LevelPageAllocator.js';
import { Scene } from '../src/scene/Scene.js';

function approx(a, b, eps = 1e-5) {
  assert.ok(Math.abs(a - b) <= eps, `Expected ${a} ≈ ${b} (±${eps})`);
}

test('StructSchema enforces WGSL 16-byte alignment and 0-padding across core engine schemas', () => {
  const s = defineStruct('PaddingTest', [
    ['a', 'f32'],
    ['b', 'vec3f'],
    ['c', 'f32'],
  ]);
  assert.equal(s.offsets.a, 0);
  assert.equal(s.offsets.b, 16);
  assert.equal(s.offsets.c, 28);
  assert.equal(s.byteSize, 32);
  assert.equal(s.paddingBytes, 12);

  const zeroPaddingSchemas = [
    [EngineUniformSchema, 16],
    [SceneUniformSchema, 112],
    [ViewUniformSchema, null],
    [SceneNodeSchema, 160],
    [NodePatchSchema, 96],
    [MaterialDataSchema, 112],
    [FrustumSchema, null],
    [PointLightSchema, null],
    [DirectionalLightSchema, null],
    [ParticleSchema, 96],
    [EmitterUniformSchema, 144],
    [SkeletonBoneMetaSchema, 112],
    [LocalBonePoseSchema, 48],
  ];
  for (const [schema, expectedSize] of zeroPaddingSchemas) {
    assert.equal(schema.byteSize % 16, 0, `${schema.name} byteSize must be 16-byte aligned`);
    assert.equal(schema.paddingBytes, 0, `${schema.name} should have 0 wasted padding`);
    if (expectedSize !== null) {
      assert.equal(schema.byteSize, expectedSize, `${schema.name} byteSize`);
    }
  }

  assert.equal(CameraUniformSchema.byteSize % 16, 0);
  assert.ok(CameraUniformSchema.wgsl.includes('invViewProj : mat4x4f,'));
  assert.equal(BakeEnvUniformSchema.byteSize, 96);
  assert.equal(BakeEnvUniformSchema.byteSize % 16, 0);

  assert.equal(SceneNodeSchema.offsets.parentIndex, 76);
  assert.equal(SceneNodeSchema.offsets.bucketId, 136);
  assert.equal(SceneNodeSchema.offsets.skinOffset, 144);
  assert.ok(SceneNodeSchema.wgsl.includes('struct SceneNode {'));

  assert.equal(MaterialDataSchema.offsets.uvOffsetScale, 48);
  assert.equal(MaterialDataSchema.offsets.uvRotation, 64);
  assert.equal(MaterialDataSchema.offsets.normalScale, 68);
  assert.equal(MaterialDataSchema.offsets.custom0, 80);
  assert.equal(MaterialDataSchema.offsets.custom1, 96);
});

test('Mat4 Reversed-Z projections and Frustum plane extraction map near -> 1.0 and far -> 0.0', () => {
  const near = 0.5;
  const far = 100.0;
  const proj = Mat4.perspectiveReversedZ(Mat4.create(), Math.PI / 2, 1.0, near, far);

  const pNear = Mat4.transformVec4(new Float32Array(4), proj, [0, 0, -near, 1]);
  const pFar = Mat4.transformVec4(new Float32Array(4), proj, [0, 0, -far, 1]);
  const pMid = Mat4.transformVec4(new Float32Array(4), proj, [0, 0, -10.0, 1]);

  approx(pNear[2] / pNear[3], 1.0);
  approx(pFar[2] / pFar[3], 0.0);
  const midNdc = pMid[2] / pMid[3];
  assert.ok(midNdc > 0.0 && midNdc < 1.0);

  const invProj = Mat4.invert(Mat4.create(), proj);
  assert.ok(invProj !== null);
  const clip = Mat4.transformVec4(new Float32Array(4), proj, [1.2, -0.8, -10.0, 1]);
  const ndc = [clip[0] / clip[3], clip[1] / clip[3], clip[2] / clip[3], 1];
  const recovered = Mat4.transformVec4(new Float32Array(4), invProj, ndc);
  approx(recovered[0] / recovered[3], 1.2, 1e-4);
  approx(recovered[1] / recovered[3], -0.8, 1e-4);
  approx(recovered[2] / recovered[3], -10.0, 1e-4);

  const ortho = Mat4.orthoReversedZ(Mat4.create(), -10, 10, -10, 10, 1.0, 50.0);
  const oNear = Mat4.transformVec4(new Float32Array(4), ortho, [0, 0, -1.0, 1]);
  const oFar = Mat4.transformVec4(new Float32Array(4), ortho, [0, 0, -50.0, 1]);
  approx(oNear[2] / oNear[3], 1.0);
  approx(oFar[2] / oFar[3], 0.0);

  const view = Mat4.lookAt(
    Mat4.create(),
    Vec3.create(0, 0, 0),
    Vec3.create(0, 0, -1),
    Vec3.create(0, 1, 0)
  );
  const fProj = Mat4.perspectiveReversedZ(Mat4.create(), Math.PI / 2, 1.0, 1.0, 20.0);
  const vp = Mat4.multiply(Mat4.create(), fProj, view);
  const planes = Frustum.extractPlanesFromViewProj(new Float32Array(24), vp);

  assert.equal(Frustum.intersectsSphere(planes, 0, 0, -10, 0.5), true);
  assert.equal(Frustum.intersectsSphere(planes, 0, 0, -0.1, 0.2), false);
  assert.equal(Frustum.intersectsSphere(planes, 0, 0, -25.0, 0.5), false);
  assert.equal(Frustum.intersectsSphere(planes, 15, 0, -5, 0.5), false);
  assert.equal(Frustum.intersectsSphere(planes, -15, 0, -5, 0.5), false);
});

test('LevelPageAllocator keeps nodeId stable across reparenting & enforces level invariants', () => {
  const alloc = new LevelPageAllocator(16);

  const roots = [];
  for (let i = 0; i < PAGE_SIZE + 5; i++) {
    roots.push(alloc.allocNode(INVALID_ID));
  }
  assert.equal(alloc.levelPages[0].length, 2);
  assert.equal(alloc.activeNodeCount, PAGE_SIZE + 5);

  const r = roots[0];
  const a = alloc.allocNode(r);
  const b = alloc.allocNode(a);
  const c = alloc.allocNode(b);
  const target = alloc.allocNode(r);
  const targetChild = alloc.allocNode(target);

  assert.equal(alloc.levelOf[a], 1);
  assert.equal(alloc.levelOf[b], 2);
  assert.equal(alloc.levelOf[c], 3);

  alloc.reparent(a, targetChild);
  assert.equal(alloc.parentOf[a], targetChild);
  assert.equal(alloc.levelOf[a], 3);
  assert.equal(alloc.levelOf[b], 4);
  assert.equal(alloc.levelOf[c], 5);
  assert.equal(alloc.getActiveMaxDepth(), 5);

  for (let id = 0; id < alloc.maxNodes; id++) {
    if (!alloc.active[id]) continue;
    const p = alloc.parentOf[id];
    const expected = p === INVALID_ID ? 0 : alloc.levelOf[p] + 1;
    assert.equal(alloc.levelOf[id], expected);
  }

  assert.throws(() => alloc.reparent(a, c), /Cycle detected/);

  alloc.freeSubtree(a);
  assert.equal(alloc.active[a], 0);
  assert.equal(alloc.active[b], 0);
  assert.equal(alloc.active[c], 0);
  assert.equal(alloc.getActiveMaxDepth(), 2);

  const table = alloc.buildDispatchTable();
  assert.equal(table.maxDepth, 2);
  assert.equal(table.levelCounts[0], 2);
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
  s2.createMeshNode({ mesh: meshA, material: mat2 });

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
