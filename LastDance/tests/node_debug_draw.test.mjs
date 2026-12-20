import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
globalThis.GPUBufferUsage ??= { VERTEX: 32, INDEX: 16, UNIFORM: 64, STORAGE: 128, COPY_DST: 8, COPY_SRC: 4 };
globalThis.GPUTextureUsage ??= { TEXTURE_BINDING: 4, COPY_DST: 2 };

import {
  NodeDebugDraw,
  normalizeNodeDebugDrawConfig,
  serializeNodeDebugDrawConfig,
  buildNodeDebugDrawGeometry,
} from '../src/scene/NodeDebugDraw.js';
import { Scene } from '../src/scene/Scene.js';
import {
  serializeSceneData,
  expandNodesWithPrefabs,
} from '../src/scene/SceneSerializer.js';

function createMockGPU() {
  const writes = [];
  const device = {
    features: new Set(['indirect-first-instance']),
    createBindGroupLayout: (desc) => ({ ...desc }),
    createPipelineLayout: (desc) => ({ ...desc }),
    createShaderModule: (desc) => ({ ...desc }),
    createComputePipeline: (desc) => ({ ...desc, getBindGroupLayout: () => ({}) }),
    createRenderPipeline: (desc) => ({ ...desc }),
    createSampler: (desc) => ({ ...desc }),
    createTexture: (desc) => ({ ...desc, createView: () => ({}), destroy: () => {} }),
    createBuffer: (desc) => ({ ...desc, destroyed: false, destroy() { this.destroyed = true; } }),
    createBindGroup: (desc) => ({ ...desc }),
    createCommandEncoder: () => ({ copyBufferToBuffer: () => {}, finish: () => ({}) }),
    queue: {
      writeTexture: () => {},
      writeBuffer: (buffer, bufferOffset, data) => {
        writes.push({ label: buffer.label, bufferOffset, data });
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

test('normalizeNodeDebugDrawConfig & sparse serializeNodeDebugDrawConfig', () => {
  const def = normalizeNodeDebugDrawConfig({});
  assert.equal(def.enabled, true);
  assert.equal(def.footGrid.size, 30);
  assert.equal(def.footGrid.cellSize, 1.0);
  assert.equal(def.footGrid.subDivisions, 1);
  assert.equal(def.footGrid.snapToGrid, true);
  assert.equal(def.footGrid.followY, false);
  assert.equal(def.footRing.enabled, true);

  // 全默认配置应稀疏序列化为空对象
  assert.deepEqual(serializeNodeDebugDrawConfig(def), {});

  // 修改部分参数后仅输出脏字段
  const custom = normalizeNodeDebugDrawConfig({
    depthTest: false,
    footGrid: { size: 12, followY: true },
    footRing: { radius: 0.6 },
    trail: { enabled: false },
  });
  const sparse = serializeNodeDebugDrawConfig(custom);
  assert.deepEqual(sparse, {
    depthTest: false,
    footGrid: { size: 12, followY: true },
    footRing: { radius: 0.6 },
    trail: { enabled: false },
  });
});

test('buildNodeDebugDrawGeometry snaps 10x10 footGrid to world cells on ground while footRing tracks exact foot pos', () => {
  const cfg = normalizeNodeDebugDrawConfig({
    footGrid: { enabled: true, size: 10, cellSize: 1.0, subDivisions: 1, snapToGrid: true, followY: false, yOffset: 0.005 },
    footRing: { enabled: true, radius: 0.4, yOffset: 0.008 },
    axes: { enabled: false },
    velocity: { enabled: false },
    trail: { enabled: false },
  });

  const rec = createLineRecorder();
  buildNodeDebugDrawGeometry(rec, cfg, { pos: [1.37, 2.5, -0.42] });

  // 10m / 1m = 10 格 => 11 条 X 线 + 11 条 Z 线 = 22 条线段
  assert.equal(rec.lines.length, 22);

  // snap中心应为 (1, 0)，范围 [-4, 6] x [-5, 5]，贴地高度 y = 0.005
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

  // 圆环紧跟角色精确脚底坐标 (1.37, 2.508, -0.42)
  assert.equal(rec.circles.length, 1);
  assert.ok(Math.abs(rec.circles[0].center[0] - 1.37) < 1e-5);
  assert.ok(Math.abs(rec.circles[0].center[1] - 2.508) < 1e-5);
  assert.ok(Math.abs(rec.circles[0].center[2] - (-0.42)) < 1e-5);
  assert.equal(rec.circles[0].radius, 0.4);
});

test('buildNodeDebugDrawGeometry emits axes, velocity arrow, and trail segments', () => {
  const cfg = normalizeNodeDebugDrawConfig({
    footGrid: { enabled: false },
    footRing: { enabled: false },
    axes: { enabled: true, length: 0.6 },
    velocity: { enabled: true, scale: 0.5, minSpeed: 0.1 },
    trail: { enabled: true },
  });

  const rec = createLineRecorder();
  buildNodeDebugDrawGeometry(rec, cfg, {
    pos: [0, 0, 0],
    rot: [0, 0, 0, 1],
    velocity: [2, 0, 0],
    trailPoints: [[0, 0, 0], [0.5, 0, 0], [1.0, 0, 0]],
  });

  // 3 axes + 3 velocity (shaft + 2 wings) + 2 trail segments = 8 lines
  assert.equal(rec.lines.length, 8);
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

  // 位姿未变时不应重复上传 GPU
  dd.updateFromScene(1 / 60, { recordTrail: false });
  assert.equal(writes.length, initialWrites);

  // 移动后触发重建与轨迹采样
  dd.updateFromPose([0.5, 0, 0.3], null, { dt: 0.1, recordTrail: true });
  dd.updateFromPose([0.8, 0, 0.3], null, { dt: 0.1, recordTrail: true });
  assert.equal(dd._trail.length, 2);
  assert.ok(writes.length > initialWrites);

  // 瞬移（>5m）自动重置轨迹
  dd.updateFromPose([10.0, 0, 0.3], null, { dt: 0.1, recordTrail: true });
  assert.equal(dd._trail.length, 1);

  // Replay 外部轨迹回填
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
