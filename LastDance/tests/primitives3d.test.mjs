import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
globalThis.GPUBufferUsage ??= { VERTEX: 32, INDEX: 16, UNIFORM: 64, STORAGE: 128, COPY_DST: 8, COPY_SRC: 4 };
globalThis.GPUTextureUsage ??= { TEXTURE_BINDING: 4, COPY_DST: 2 };

import { Primitives3D, Primitives3DUniformSchema } from '../src/scene/Primitives3D.js';
import { Scene } from '../src/scene/Scene.js';
import { deserializeNavMeshDoc, extractNavMeshTriangles } from '../../shared/navigation/NavMeshBuilder.js';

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
    setPipeline: (p) => calls.push(['setPipeline', p.label]),
    setBindGroup: (slot, _bg, dyn) => calls.push(['setBindGroup', slot, dyn ?? null]),
    setVertexBuffer: (slot, buf) => calls.push(['setVertexBuffer', slot, buf.label]),
    draw: (vertexCount, instanceCount) => calls.push(['draw', vertexCount, instanceCount]),
  };
}

test('Primitives3DUniformSchema is 32 bytes with zero padding', () => {
  assert.equal(Primitives3DUniformSchema.byteSize, 32);
  assert.equal(Primitives3DUniformSchema.paddingBytes, 0);
});

test('Primitives3D builder API, auto-upload, translucent/solid/xray pipelines, shading and nodeId', async () => {
  const { gpu, writes } = createMockGPU();
  const prim = new Primitives3D(gpu, { label: 'AoeDebug', initialTriangleCapacity: 16, shading: 0.5 });
  await prim.init();

  prim.addQuad([0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1], [0.2, 0.6, 1.0, 0.35]);
  prim.addBox([0, 1, 0], [0.5, 0.5, 0.5], [1, 0.5, 0.2, 0.8]);
  prim.addDisk([0, 0.02, 0], 2, [0.1, 0.9, 0.4, 0.3], 8);
  assert.equal(prim.numTriangles, 0); // lazy upload on encodeRender

  const ctx = { engineGroup0: {}, forwardViewGroup1: {}, viewDynOffset: 0 };

  // 1. Default translucent pipeline (depthTest=true, depthWrite=false)
  const pass1 = createMockPass();
  prim.encodeRender(pass1, ctx);
  assert.equal(prim.numTriangles, 2 + 12 + 8);
  assert.deepEqual(pass1.calls[0], ['setPipeline', 'Primitives3D_TranslucentPipeline']);
  assert.deepEqual(pass1.calls[pass1.calls.length - 1], ['draw', 22 * 3, 1]);

  // 2. Solid pipeline (depthTest=true, depthWrite=true)
  prim.depthWrite = true;
  const pass2 = createMockPass();
  prim.encodeRender(pass2, ctx);
  assert.deepEqual(pass2.calls[0], ['setPipeline', 'Primitives3D_SolidPipeline']);

  // 3. X-Ray pipeline (depthTest=false) + nodeId GPU binding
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

  // 4. Visibility toggle skips draw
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
