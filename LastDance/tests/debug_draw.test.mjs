import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
globalThis.GPUBufferUsage ??= { VERTEX: 32, INDEX: 16, UNIFORM: 64, STORAGE: 128, COPY_DST: 8, COPY_SRC: 4 };
globalThis.GPUTextureUsage ??= { TEXTURE_BINDING: 4, COPY_DST: 2 };

import { Lines3D, Lines3DUniformSchema } from '../src/scene/Lines3D.js';
import { Primitives3D, Primitives3DUniformSchema } from '../src/scene/Primitives3D.js';
import {
  NodeDebugDraw,
  normalizeNodeDebugDrawConfig,
  serializeNodeDebugDrawConfig,
  buildNodeDebugDrawGeometry,
} from '../src/scene/NodeDebugDraw.js';
import { Scene } from '../src/scene/Scene.js';
import { INVALID_ID } from '../src/scene/LevelPageAllocator.js';
import { serializeSceneData, expandNodesWithPrefabs } from '../src/scene/SceneSerializer.js';
import { deserializeNavMeshDoc, extractNavMeshTriangles } from '../../shared/navigation/NavMeshBuilder.js';
import * as crashcat from '../../shared/thirdparty/crashcat.js';

crashcat.registerAll();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const NAVMESH_PATH = path.resolve(__dirname, '../assets/scenes/net_arena.navmesh.json');

function createMockGPU() {
  const writes = [];
  const pipelines = [];
  const buffers = [];
  const device = {
    features: new Set(['indirect-first-instance']),
    createBindGroupLayout: (desc) => ({ ...desc }),
    createPipelineLayout: (desc) => ({ ...desc }),
    createShaderModule: (desc) => ({ ...desc }),
    createComputePipeline: (desc) => ({ ...desc, getBindGroupLayout: () => ({}) }),
    createRenderPipeline: (desc) => {
      const p = { ...desc };
      pipelines.push(p);
      return p;
    },
    createSampler: (desc) => ({ ...desc }),
    createTexture: (desc) => ({ ...desc, createView: () => ({}), destroy: () => {} }),
    createBuffer: (desc) => {
      const b = { ...desc, destroyed: false, destroy() { this.destroyed = true; } };
      buffers.push(b);
      return b;
    },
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
    pipelines,
    buffers,
  };
}

function createMockPass() {
  const calls = [];
  return {
    calls,
    setPipeline(p) { calls.push(['setPipeline', p.label]); },
    setBindGroup(idx, _bg, dyn) { calls.push(['setBindGroup', idx, dyn]); },
    setVertexBuffer(slot, buf) { calls.push(['setVertexBuffer', slot, buf.label]); },
    draw(vCount, instCount) { calls.push(['draw', vCount, instCount]); },
  };
}

function createLineRecorder() {
  const lines = [];
  const circles = [];
  return {
    lines,
    circles,
    addLine(a, b, color, colorB = color) {
      lines.push({ a: [...a], b: [...b], color: [...color], colorB: [...colorB] });
    },
    addCircle(center, normal, radius, color, segments) {
      circles.push({ center: [...center], normal: [...normal], radius, color: [...color], segments });
    },
  };
}

test('Lines3D and Primitives3D uniform schemas are 32 bytes with zero padding', () => {
  assert.equal(Lines3DUniformSchema.byteSize, 32);
  assert.equal(Lines3DUniformSchema.paddingBytes, 0);
  assert.equal(Primitives3DUniformSchema.byteSize, 32);
  assert.equal(Primitives3DUniformSchema.paddingBytes, 0);
});

test('Lines3D builder API, auto-upload, depth/xray pipelines, nodeId and visibility', async () => {
  const { gpu, writes } = createMockGPU();
  const lines = new Lines3D(gpu, { label: 'Gizmo', initialLineCapacity: 16 });
  await lines.init();

  lines.addAxes([0, 0, 0], 2);
  lines.addWireBox([0, 1, 0], [1, 1, 1], [0, 1, 0]);
  lines.addGrid(4, 2);

  const ctx = {
    engineGroup0: { id: 'g0' },
    forwardViewGroup1: { id: 'g1' },
    viewDynOffset: 256,
  };

  const pass1 = createMockPass();
  lines.encodeRender(pass1, ctx);
  assert.equal(lines.numLines, 21);
  assert.equal(lines._capacityLines, 32);
  assert.deepEqual(pass1.calls[0], ['setPipeline', 'Lines3D_DepthPipeline']);
  assert.deepEqual(pass1.calls[1], ['setBindGroup', 0, undefined]);
  assert.deepEqual(pass1.calls[2], ['setBindGroup', 1, [256]]);
  assert.deepEqual(pass1.calls[3], ['setBindGroup', 2, undefined]);
  assert.deepEqual(pass1.calls[pass1.calls.length - 1], ['draw', 42, 1]);

  lines.depthTest = false;
  lines.nodeId = 7;
  const pass2 = createMockPass();
  lines.encodeRender(pass2, ctx);
  assert.deepEqual(pass2.calls[0], ['setPipeline', 'Lines3D_XRayPipeline']);
  const lastUniformWrite = writes.filter((w) => w.label === 'Gizmo_Uniforms').pop();
  const u32 = new Uint32Array(lastUniformWrite.data);
  assert.equal(u32[Lines3DUniformSchema.u32Offsets.nodeId], 7);
  assert.equal(u32[Lines3DUniformSchema.u32Offsets.useNodeTransform], 1);

  lines.visible = false;
  const pass3 = createMockPass();
  lines.encodeRender(pass3, ctx);
  assert.equal(pass3.calls.length, 0);

  lines.dispose();
  assert.equal(lines.numLines, 0);
});

test('Lines3D.setLines directly consumes crashcat.debug output and registers on Scene', async () => {
  const { gpu } = createMockGPU();
  const scene = new Scene(gpu, { name: 'DebugScene', maxPages: 2 });
  const lines = new Lines3D(gpu, { label: 'PhysicsDebug' });
  await lines.init();

  scene.addForwardRenderable(lines);
  assert.equal(scene.forwardRenderables.length, 1);
  assert.equal(scene.forwardRenderables[0], lines);

  const boxShape = crashcat.box.create({ halfExtents: [1, 2, 3] });
  const dbg = crashcat.debug.shape(boxShape, [0, 0, 0], [0, 0, 0, 1], { color: [0, 1, 0] });
  assert.ok(dbg.numLines > 0);

  lines.setLines(dbg.vertices, dbg.colors, dbg.numLines);
  assert.equal(lines.numLines, dbg.numLines);

  const pass = createMockPass();
  lines.encodeRender(pass, { engineGroup0: {}, forwardViewGroup1: {}, viewDynOffset: 0 });
  assert.deepEqual(pass.calls[pass.calls.length - 1], ['draw', dbg.numLines * 2, 1]);

  scene.removeForwardRenderable(lines);
  assert.equal(scene.forwardRenderables.length, 0);
  lines.dispose();
  assert.equal(lines.nodeId, INVALID_ID);
});

test('Primitives3D builder API, auto-upload, translucent/solid/xray pipelines, shading and nodeId', async () => {
  const { gpu, writes } = createMockGPU();
  const prim = new Primitives3D(gpu, { label: 'AoeDebug', initialTriangleCapacity: 16, shading: 0.5 });
  await prim.init();

  prim.addQuad([0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1], [0.2, 0.6, 1.0, 0.35]);
  prim.addBox([0, 1, 0], [0.5, 0.5, 0.5], [1, 0.5, 0.2, 0.8]);
  prim.addDisk([0, 0.02, 0], 2, [0.1, 0.9, 0.4, 0.3], 8);
  assert.equal(prim.numTriangles, 0);

  const ctx = { engineGroup0: {}, forwardViewGroup1: {}, viewDynOffset: 0 };

  const pass1 = createMockPass();
  prim.encodeRender(pass1, ctx);
  assert.equal(prim.numTriangles, 2 + 12 + 8);
  assert.deepEqual(pass1.calls[0], ['setPipeline', 'Primitives3D_TranslucentPipeline']);
  assert.deepEqual(pass1.calls[pass1.calls.length - 1], ['draw', 22 * 3, 1]);

  prim.depthWrite = true;
  const pass2 = createMockPass();
  prim.encodeRender(pass2, ctx);
  assert.deepEqual(pass2.calls[0], ['setPipeline', 'Primitives3D_SolidPipeline']);

  prim.depthTest = false;
  prim.nodeId = 11;
  prim.shading = 0.25;
  const pass3 = createMockPass();
  prim.encodeRender(pass3, ctx);
  assert.deepEqual(pass3.calls[0], ['setPipeline', 'Primitives3D_XRayPipeline']);

  const lastUniformWrite = writes.filter((w) => w.label === 'AoeDebug_UniformBuffer').pop();
  const u32 = new Uint32Array(lastUniformWrite.data);
  const f32 = new Float32Array(lastUniformWrite.data);
  assert.equal(u32[Primitives3DUniformSchema.u32Offsets.nodeId], 11);
  assert.equal(u32[Primitives3DUniformSchema.u32Offsets.useNodeTransform], 1);
  assert.ok(Math.abs(f32[Primitives3DUniformSchema.f32Offsets.shading] - 0.25) < 1e-6);

  prim.visible = false;
  const pass4 = createMockPass();
  prim.encodeRender(pass4, ctx);
  assert.equal(pass4.calls.length, 0);

  prim.dispose();
});

test('Primitives3D.setTriangles directly consumes extractNavMeshTriangles and registers on Scene', async () => {
  const { gpu } = createMockGPU();
  const scene = new Scene(gpu, { name: 'NavPreviewScene', maxPages: 2 });
  const fill = new Primitives3D(gpu, { label: 'NavMeshFill', depthTest: true, depthWrite: false });
  await fill.init();

  scene.addForwardRenderable(fill);
  assert.equal(scene.forwardRenderables.length, 1);

  const navDoc = deserializeNavMeshDoc(JSON.parse(fs.readFileSync(NAVMESH_PATH, 'utf8')));
  const tris = extractNavMeshTriangles(navDoc.navMesh);
  assert.ok(tris.numTriangles > 100);
  assert.equal(tris.positions.length, tris.numTriangles * 9);
  assert.equal(tris.colors.length, tris.numTriangles * 12);

  fill.setTriangles(tris.positions, tris.colors, tris.numTriangles);
  assert.equal(fill.numTriangles, tris.numTriangles);

  const pass = createMockPass();
  fill.encodeRender(pass, { engineGroup0: {}, forwardViewGroup1: {}, viewDynOffset: 0 });
  assert.deepEqual(pass.calls[0], ['setPipeline', 'Primitives3D_TranslucentPipeline']);
  assert.deepEqual(pass.calls[pass.calls.length - 1], ['draw', tris.numTriangles * 3, 1]);

  fill.dispose();
});

test('normalizeNodeDebugDrawConfig & sparse serializeNodeDebugDrawConfig', () => {
  const def = normalizeNodeDebugDrawConfig({});
  assert.equal(def.enabled, true);
  assert.equal(def.footGrid.size, 30);
  assert.equal(def.footGrid.cellSize, 1.0);
  assert.equal(def.footGrid.subDivisions, 1);
  assert.equal(def.footGrid.snapToGrid, true);
  assert.equal(def.footGrid.followY, false);
  assert.equal(def.footRing.enabled, true);

  assert.deepEqual(serializeNodeDebugDrawConfig(def), {});

  const custom = normalizeNodeDebugDrawConfig({
    depthTest: false,
    footGrid: { size: 12, followY: true },
    footRing: { radius: 0.6 },
    trail: { enabled: false },
  });
  assert.deepEqual(serializeNodeDebugDrawConfig(custom), {
    depthTest: false,
    footGrid: { size: 12, followY: true },
    footRing: { radius: 0.6 },
    trail: { enabled: false },
  });
});

test('buildNodeDebugDrawGeometry snaps footGrid to ground, tracks footRing, and emits axes/velocity/trail', () => {
  const cfg = normalizeNodeDebugDrawConfig({
    footGrid: { enabled: true, size: 10, cellSize: 1.0, subDivisions: 1, snapToGrid: true, followY: false, yOffset: 0.005 },
    footRing: { enabled: true, radius: 0.4, yOffset: 0.008 },
    axes: { enabled: false },
    velocity: { enabled: false },
    trail: { enabled: false },
  });

  const rec = createLineRecorder();
  buildNodeDebugDrawGeometry(rec, cfg, { pos: [1.37, 2.5, -0.42] });

  assert.equal(rec.lines.length, 22);
  const xs = rec.lines.flatMap((l) => [l.a[0], l.b[0]]);
  const zs = rec.lines.flatMap((l) => [l.a[2], l.b[2]]);
  const ys = rec.lines.flatMap((l) => [l.a[1], l.b[1]]);
  assert.ok(Math.abs(Math.min(...xs) - (-4)) < 1e-5);
  assert.ok(Math.abs(Math.max(...xs) - 6) < 1e-5);
  assert.ok(Math.abs(Math.min(...zs) - (-5)) < 1e-5);
  assert.ok(Math.abs(Math.max(...zs) - 5) < 1e-5);
  for (const y of ys) {
    assert.ok(Math.abs(y - 0.005) < 1e-5);
  }

  assert.equal(rec.circles.length, 1);
  assert.ok(Math.abs(rec.circles[0].center[0] - 1.37) < 1e-5);
  assert.ok(Math.abs(rec.circles[0].center[1] - 2.508) < 1e-5);
  assert.ok(Math.abs(rec.circles[0].center[2] - (-0.42)) < 1e-5);
  assert.equal(rec.circles[0].radius, 0.4);

  const cfg2 = normalizeNodeDebugDrawConfig({
    footGrid: { enabled: false },
    footRing: { enabled: false },
    axes: { enabled: true, length: 0.6 },
    velocity: { enabled: true, scale: 0.5, minSpeed: 0.1 },
    trail: { enabled: true },
  });
  const rec2 = createLineRecorder();
  buildNodeDebugDrawGeometry(rec2, cfg2, {
    pos: [0, 0, 0],
    rot: [0, 0, 0, 1],
    velocity: [2, 0, 0],
    trailPoints: [[0, 0, 0], [0.5, 0, 0], [1.0, 0, 0]],
  });
  assert.equal(rec2.lines.length, 8);
});

test('NodeDebugDraw runtime integrates with Scene, skips redundant uploads, and records/resets trail', async () => {
  const { gpu, writes } = createMockGPU();
  const scene = new Scene(gpu, { name: 'DebugDrawTestScene', maxPages: 4 });
  await scene.init();
  const nodeId = scene.createNode({ pos: [0.2, 0, 0.3] });

  const dd = new NodeDebugDraw(gpu, scene, { nodeId, label: 'Test_NDD' });
  await dd.init();
  assert.ok(dd.lines);
  assert.ok(dd.lines.numLines > 0);
  const initialWrites = writes.length;

  dd.updateFromScene(1 / 60, { recordTrail: false });
  assert.equal(writes.length, initialWrites);

  dd.updateFromPose([0.5, 0, 0.3], null, { dt: 0.1, recordTrail: true });
  dd.updateFromPose([0.8, 0, 0.3], null, { dt: 0.1, recordTrail: true });
  assert.equal(dd._trail.length, 2);
  assert.ok(writes.length > initialWrites);

  dd.updateFromPose([10.0, 0, 0.3], null, { dt: 0.1, recordTrail: true });
  assert.equal(dd._trail.length, 1);

  dd.setTrailPoints([[0, 0, 0], [1, 0, 0], [2, 0, 0]]);
  assert.equal(dd._trail.length, 3);

  dd.dispose();
  assert.equal(dd.lines, null);
  scene.dispose();
});

test('SceneSerializer preserves nodeDebugDraw alongside prefab during expansion and serialization', async () => {
  const sceneDoc = {
    version: 1,
    type: 'scene',
    name: 'TestDebugScene',
    assets: { prefabs: ['/Player.prefab.json'] },
    nodes: [
      {
        id: 'player',
        components: {
          prefab: { ref: 0 },
          nodeDebugDraw: {
            footGrid: { size: 30, cellSize: 1.0, subDivisions: 1 },
            footRing: { radius: 0.5 },
          },
        },
      },
    ],
  };

  const serialized = serializeSceneData(sceneDoc);
  assert.deepEqual(serialized.nodes[0].components.nodeDebugDraw, {
    footRing: { radius: 0.5 },
  });

  const expanded = await expandNodesWithPrefabs(sceneDoc.nodes, sceneDoc.assets, {
    readPrefab: async () => ({
      version: 1,
      type: 'prefab',
      rootId: 'root',
      nodes: [{ id: 'root', components: { kcc: { radius: 0.35 } } }],
    }),
  });
  assert.equal(expanded.length, 1);
  assert.ok(expanded[0].components.kcc);
  assert.ok(expanded[0].components.nodeDebugDraw);
  assert.equal(expanded[0].components.nodeDebugDraw.footRing.radius, 0.5);
});
