import test from 'node:test';
import assert from 'node:assert/strict';

import { defineStruct, CameraUniformSchema, SceneNodeSchema } from '../src/rhi/StructSchema.js';
import { Mat4, Vec3, Frustum } from '../src/math/Math.js';
import { LevelPageAllocator, INVALID_ID, PAGE_SIZE } from '../src/scene/LevelPageAllocator.js';
import { ShaderAssembler } from '../src/render/ShaderAssembler.js';

function approx(a, b, eps = 1e-5) {
  assert.ok(Math.abs(a - b) <= eps, `Expected ${a} ≈ ${b} (±${eps})`);
}

test('StructSchema enforces WGSL vec3f 16-byte alignment and 0-padding packing', () => {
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

  // SceneNodeSchema 应紧凑无 padding
  assert.equal(SceneNodeSchema.paddingBytes, 0);
  assert.equal(SceneNodeSchema.byteSize, 160);
  assert.equal(SceneNodeSchema.offsets.parentIndex, 76);
  assert.equal(SceneNodeSchema.offsets.bucketId, 136);
  assert.equal(SceneNodeSchema.offsets.skinOffset, 144);
  assert.ok(SceneNodeSchema.wgsl.includes('struct SceneNode {'));
  assert.ok(CameraUniformSchema.wgsl.includes('invViewProj : mat4x4f,'));
  assert.equal(CameraUniformSchema.byteSize % 16, 0);
});

test('Mat4.perspectiveReversedZ maps near -> 1.0 and far -> 0.0', () => {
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

  // invProj 逆变换还原检查
  const invProj = Mat4.invert(Mat4.create(), proj);
  assert.ok(invProj !== null);
  const clip = Mat4.transformVec4(new Float32Array(4), proj, [1.2, -0.8, -10.0, 1]);
  const ndc = [clip[0] / clip[3], clip[1] / clip[3], clip[2] / clip[3], 1];
  const recovered = Mat4.transformVec4(new Float32Array(4), invProj, ndc);
  approx(recovered[0] / recovered[3], 1.2, 1e-4);
  approx(recovered[1] / recovered[3], -0.8, 1e-4);
  approx(recovered[2] / recovered[3], -10.0, 1e-4);
});

test('Mat4.orthoReversedZ maps near -> 1.0 and far -> 0.0', () => {
  const near = 1.0;
  const far = 50.0;
  const ortho = Mat4.orthoReversedZ(Mat4.create(), -10, 10, -10, 10, near, far);

  const pNear = Mat4.transformVec4(new Float32Array(4), ortho, [0, 0, -near, 1]);
  const pFar = Mat4.transformVec4(new Float32Array(4), ortho, [0, 0, -far, 1]);

  approx(pNear[2] / pNear[3], 1.0);
  approx(pFar[2] / pFar[3], 0.0);
});

test('Frustum.extractPlanesFromViewProj works with WebGPU Reversed-Z [0, 1] matrix', () => {
  const view = Mat4.lookAt(
    Mat4.create(),
    Vec3.create(0, 0, 0),
    Vec3.create(0, 0, -1),
    Vec3.create(0, 1, 0)
  );
  const proj = Mat4.perspectiveReversedZ(Mat4.create(), Math.PI / 2, 1.0, 1.0, 20.0);
  const vp = Mat4.multiply(Mat4.create(), proj, view);
  const planes = Frustum.extractPlanesFromViewProj(new Float32Array(24), vp);

  assert.equal(Frustum.intersectsSphere(planes, 0, 0, -10, 0.5), true);
  assert.equal(Frustum.intersectsSphere(planes, 0, 0, -0.1, 0.2), false);  // near 外
  assert.equal(Frustum.intersectsSphere(planes, 0, 0, -25.0, 0.5), false); // far 外
  assert.equal(Frustum.intersectsSphere(planes, 15, 0, -5, 0.5), false);   // right 外
  assert.equal(Frustum.intersectsSphere(planes, -15, 0, -5, 0.5), false);  // left 外
});

test('LevelPageAllocator keeps nodeId stable across reparenting & enforces level invariants', () => {
  const alloc = new LevelPageAllocator(16);

  // 验证超过 1 个 Page (64 节点) 时自动开新页
  const roots = [];
  for (let i = 0; i < PAGE_SIZE + 5; i++) {
    roots.push(alloc.allocNode(INVALID_ID));
  }
  assert.equal(alloc.levelPages[0].length, 2);
  assert.equal(alloc.activeNodeCount, PAGE_SIZE + 5);

  // 构造子树：r(L0) -> a(L1) -> b(L2) -> c(L3)，以及新父节点 target(L1)
  const r = roots[0];
  const a = alloc.allocNode(r);
  const b = alloc.allocNode(a);
  const c = alloc.allocNode(b);
  const target = alloc.allocNode(r);
  const targetChild = alloc.allocNode(target); // L2

  assert.equal(alloc.levelOf[a], 1);
  assert.equal(alloc.levelOf[b], 2);
  assert.equal(alloc.levelOf[c], 3);

  // 将 a 改挂到 targetChild(L2) 下，a/b/c 的 nodeId 必须保持完全不变，深度分别变成 3/4/5
  alloc.reparent(a, targetChild);
  assert.equal(alloc.parentOf[a], targetChild);
  assert.equal(alloc.levelOf[a], 3);
  assert.equal(alloc.levelOf[b], 4);
  assert.equal(alloc.levelOf[c], 5);
  assert.equal(alloc.getActiveMaxDepth(), 5);

  // 校验所有活跃节点满足 levelOf[n] === levelOf[parentOf[n]] + 1
  for (let id = 0; id < alloc.maxNodes; id++) {
    if (!alloc.active[id]) continue;
    const p = alloc.parentOf[id];
    const expected = p === INVALID_ID ? 0 : alloc.levelOf[p] + 1;
    assert.equal(alloc.levelOf[id], expected);
  }

  // 环形挂接必须报错
  assert.throws(() => alloc.reparent(a, c), /Cycle detected/);

  // 释放整棵 a 子树，L3/L4/L5 空页应自动回收
  alloc.freeSubtree(a);
  assert.equal(alloc.active[a], 0);
  assert.equal(alloc.active[b], 0);
  assert.equal(alloc.active[c], 0);
  assert.equal(alloc.getActiveMaxDepth(), 2);

  const table = alloc.buildDispatchTable();
  assert.equal(table.maxDepth, 2);
  assert.equal(table.levelCounts[0], 2);
});

test('ShaderAssembler tracks section lines accurately and blocks forbidden declarations', () => {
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
});
