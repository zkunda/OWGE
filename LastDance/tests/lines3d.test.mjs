import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
globalThis.GPUBufferUsage ??= { VERTEX: 32, INDEX: 16, UNIFORM: 64, STORAGE: 128, COPY_DST: 8, COPY_SRC: 4 };
globalThis.GPUTextureUsage ??= { TEXTURE_BINDING: 4, COPY_DST: 2 };

import { Lines3D, Lines3DUniformSchema } from '../src/scene/Lines3D.js';
import { Scene } from '../src/scene/Scene.js';
import { INVALID_ID } from '../src/scene/LevelPageAllocator.js';
import * as crashcat from '../../shared/thirdparty/crashcat.js';

crashcat.registerAll();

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

test('Lines3DUniformSchema is 32 bytes with zero padding', () => {
  assert.equal(Lines3DUniformSchema.byteSize, 32);
  assert.equal(Lines3DUniformSchema.paddingBytes, 0);
});

test('Lines3D builder API, auto-upload, depth/xray pipelines, nodeId and visibility', async () => {
  const { gpu, writes } = createMockGPU();
  const lines = new Lines3D(gpu, { label: 'Gizmo', initialLineCapacity: 16 });
  await lines.init();

  lines.addAxes([0, 0, 0], 2);       // 3 lines
  lines.addWireBox([0, 1, 0], [1, 1, 1], [0, 1, 0]); // 12 lines
  lines.addGrid(4, 2);               // (2+1)*2 = 6 lines
  // total = 21 lines (> initialLineCapacity 16 -> triggers 2x buffer growth to 32)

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

  // Switch to X-Ray mode + attach to nodeId
  lines.depthTest = false;
  lines.nodeId = 7;
  const pass2 = createMockPass();
  lines.encodeRender(pass2, ctx);
  assert.deepEqual(pass2.calls[0], ['setPipeline', 'Lines3D_XRayPipeline']);
  const lastUniformWrite = writes.filter((w) => w.label === 'Gizmo_Uniforms').pop();
  const u32 = new Uint32Array(lastUniformWrite.data);
  assert.equal(u32[Lines3DUniformSchema.u32Offsets.nodeId], 7);
  assert.equal(u32[Lines3DUniformSchema.u32Offsets.useNodeTransform], 1);

  // Invisible skips draw completely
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

  // Generate real Crashcat debug lines for a box shape
  const boxShape = crashcat.box.create({ halfExtents: [1, 2, 3] });
  const dbg = crashcat.debug.shape(boxShape, [0, 0, 0], [0, 0, 0, 1], { color: [0, 1, 0] });
  assert.ok(dbg.numLines > 0);

  lines.setLines(dbg.vertices, dbg.colors, dbg.numLines);
  assert.equal(lines.numLines, dbg.numLines);

  const pass = createMockPass();
  lines.encodeRender(pass, {
    engineGroup0: {},
    forwardViewGroup1: {},
    viewDynOffset: 0,
  });
  assert.deepEqual(pass.calls[pass.calls.length - 1], ['draw', dbg.numLines * 2, 1]);

  scene.removeForwardRenderable(lines);
  assert.equal(scene.forwardRenderables.length, 0);
  lines.dispose();
  assert.equal(lines.nodeId, INVALID_ID);
});
