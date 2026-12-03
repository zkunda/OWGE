import test from 'node:test';
import assert from 'node:assert/strict';

import {
  encodeGLB,
  parseGLBBuffer,
  patchAnimationExtrasGLB,
  extractAnimationsGLB,
} from '../Editor/Animation/glb-codec.js';
import { ResourceEditor } from '../Editor/Core/ResourceEditor.js';
import { parseGLB } from '../src/resource/GLBParser.js';
import { LevelPageAllocator, INVALID_ID } from '../src/scene/LevelPageAllocator.js';

function buildSampleAnimGLB() {
  const times = new Float32Array([0, 0.5, 1.0]);
  const pos = new Float32Array([0, 0, 0, 0, 0, 1.5, 0, 0, 3.0]);
  const bin = new Uint8Array(times.byteLength + pos.byteLength);
  bin.set(new Uint8Array(times.buffer), 0);
  bin.set(new Uint8Array(pos.buffer), times.byteLength);

  const gltf = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'Root' }],
    buffers: [{ byteLength: bin.byteLength }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: times.byteLength },
      { buffer: 0, byteOffset: times.byteLength, byteLength: pos.byteLength },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'SCALAR', min: [0], max: [1.0] },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC3' },
    ],
    animations: [
      {
        name: 'Move_Dash',
        samplers: [{ input: 0, output: 1, interpolation: 'LINEAR' }],
        channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }],
      },
    ],
  };
  return { glb: encodeGLB(gltf, bin), bin };
}

test('glb-codec patchAnimationExtrasGLB losslessly writes rootMotion extras while preserving BIN chunk', () => {
  const { glb, bin } = buildSampleAnimGLB();
  const rmCfg = { enabled: true, mode: 'FULL_3D', rootBone: 'Root', useGravity: false };

  const { glb: patched, patchedCount } = patchAnimationExtrasGLB(glb, {
    Move_Dash: { rootMotion: rmCfg },
  });
  assert.equal(patchedCount, 1);

  const reparsed = parseGLBBuffer(patched);
  assert.deepEqual(reparsed.gltf.animations[0].extras, { rootMotion: rmCfg });
  // BIN chunk bytes are 100% identical (zero repacking loss)
  assert.deepEqual(reparsed.bin.subarray(0, bin.byteLength), bin);

  // LastDance GLBParser reads the patched extras directly
  const engineParsed = parseGLB(patched, { lazyAnimations: true });
  assert.deepEqual(engineParsed.animations[0].extras, { rootMotion: rmCfg });

  // extractAnimationsGLB preserves animation.extras
  const extracted = extractAnimationsGLB(reparsed.gltf, reparsed.bin, [0]);
  const extractedParsed = parseGLBBuffer(extracted.glb);
  assert.deepEqual(extractedParsed.gltf.animations[0].extras, { rootMotion: rmCfg });
});

test('ResourceEditor hides target scene node on enter and restores visibility on exit without mutating node', async () => {
  const allocator = new LevelPageAllocator(1);
  const maxNodes = 64;
  const localPos = new Float32Array(maxNodes * 3);
  const localRot = new Float32Array(maxNodes * 4);
  const localScale = new Float32Array(maxNodes * 3);
  const visibleMap = new Map();

  const nodeId = allocator.allocNode(INVALID_ID);
  localPos.set([3, 1, -2], nodeId * 3);
  localRot.set([0, 0, 0, 1], nodeId * 4);
  localScale.set([1.35, 1.35, 1.35], nodeId * 3);
  visibleMap.set(nodeId, true);

  const mockScene = {
    allocator,
    localPos,
    localRot,
    localScale,
    setNodeVisible(id, vis) {
      visibleMap.set(id, vis);
    },
  };

  let enteredAnchor = null;
  let exited = false;
  class DummyResourceEditor extends ResourceEditor {
    async onEnter(_ctx, anchor) {
      enteredAnchor = anchor;
    }
    async onExit() {
      exited = true;
    }
  }

  const editor = new DummyResourceEditor({}, { id: 'dummy', title: 'Dummy' });
  await editor.enter({ scene: mockScene, targetNodeId: nodeId });

  assert.equal(editor.active, true);
  assert.equal(visibleMap.get(nodeId), false); // 原场景对象被隐藏
  assert.ok(Math.abs(enteredAnchor.pos[0] - 3) < 1e-6);
  assert.ok(Math.abs(enteredAnchor.scale[0] - 1.35) < 1e-6);

  await editor.exit();
  assert.equal(editor.active, false);
  assert.equal(exited, true);
  assert.equal(visibleMap.get(nodeId), true); // 退出后原场景对象自动恢复显示
  // 原节点位置未受污染
  assert.equal(localPos[nodeId * 3 + 0], 3);
  assert.equal(localPos[nodeId * 3 + 1], 1);
  assert.equal(localPos[nodeId * 3 + 2], -2);
});
