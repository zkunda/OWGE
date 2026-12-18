import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
globalThis.GPUBufferUsage ??= { VERTEX: 32, INDEX: 16, UNIFORM: 64, STORAGE: 128, COPY_DST: 8, COPY_SRC: 4 };
globalThis.GPUTextureUsage ??= { TEXTURE_BINDING: 4, COPY_DST: 2 };

import { createBlackboard, pack4x8unorm, unpack4x8unorm } from '../src/scene/EntityBlackboard.js';
import { RenderSyncSystem } from '../src/scene/RenderSyncSystem.js';
import { Scene } from '../src/scene/Scene.js';
import { ResourceManager } from '../src/resource/ResourceManager.js';
import { VirtualFileSystem, MemoryFileSystem } from '../src/resource/VirtualFileSystem.js';
import { AnimSM } from '../src/anim/AnimSM.js';
import { loadAnimSMFromVFS } from '../src/anim/AnimSMLoader.js';

function createMockGPU() {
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
      writeBuffer: () => {},
      submit: () => {},
      onSubmittedWorkDone: () => Promise.resolve(),
    },
  };
  return {
    device,
    supportsASTC: false,
    supportsIndirectFirstInstance: true,
    createShaderModule: async (label, code) => ({ label, code }),
    trackValidation: (_label, fn) => fn(),
  };
}

test('EntityBlackboard slices, EventBus, pack4x8unorm, and RenderSyncSystem dirty sync', async () => {
  const packed = pack4x8unorm(1.0, 0.5, 0.25, 0.0);
  const unpacked = unpack4x8unorm(packed);
  assert.ok(Math.abs(unpacked[0] - 1.0) < 0.01);
  assert.ok(Math.abs(unpacked[1] - 0.5) < 0.01);
  assert.ok(Math.abs(unpacked[2] - 0.25) < 0.01);
  assert.equal(unpacked[3], 0);

  const bb = createBlackboard({ entityId: 'hero' });
  bb.mountSlice('stamina', { current: 80, max: 100 });
  assert.equal(bb.stamina.current, 80);

  const received = [];
  const unsub = bb.events.on('damaged', (p) => received.push(p));
  bb.events.once('died', () => received.push('died'));
  bb.events.emit('damaged', 25);
  bb.events.emit('died');
  bb.events.emit('died');
  unsub();
  bb.events.emit('damaged', 99);
  assert.deepEqual(received, [25, 'died']);

  const gpu = createMockGPU();
  const res = new ResourceManager(gpu);
  res.init();
  const scene = new Scene(gpu, { resources: res });
  await scene.init();
  const nodeId = scene.createNode({});

  const renderSync = new RenderSyncSystem(scene);
  renderSync.bind(nodeId, bb);
  assert.equal(renderSync.update(), 1);
  // 未修改时二次 update 不做任何写入
  assert.equal(renderSync.update(), 0);

  bb.setVisual({ hitFlash: 1.0, dissolve: 0.5, tint: [0.2, 1.0, 0.2, 1.0] });
  bb.setOverlay('shield', '/materials/shield.material.json');
  assert.equal(bb.visual.overlays.shield, '/materials/shield.material.json');
  assert.equal(renderSync.update(), 1);
  assert.equal(scene.nodeCustom0[nodeId], bb.packVisualCustom0());
  assert.equal(scene.nodeCustom1[nodeId], bb.packVisualCustom1());
});

test('PlayerChild.prefab.json explicitly declares .glb + AnimSM and runs via EntityBlackboard', async () => {
  const prefabDoc = JSON.parse(
    fs.readFileSync('LastDance/assets/Player_Child/PlayerChild.prefab.json', 'utf8')
  );
  assert.equal(prefabDoc.type, 'prefab');
  assert.deepEqual(prefabDoc.assets.models, ['/Player_Child/Player_Child.glb']);
  assert.deepEqual(prefabDoc.assets.animSMs, ['/Player_Child/PlayerChild.animSM.js']);
  assert.equal(prefabDoc.nodes[0].components.animation.animSM, 0);

  const smSource = fs.readFileSync('LastDance/assets/Player_Child/PlayerChild.animSM.js', 'utf8');
  const vfs = new VirtualFileSystem();
  const mem = new MemoryFileSystem('test');
  mem.setFile('/Player_Child/PlayerChild.animSM.js', smSource);
  vfs.mount('/', mem);

  const SMClass = await loadAnimSMFromVFS(vfs, '/Player_Child/PlayerChild.animSM.js');
  const bb = createBlackboard({ entityId: 'player_child' });
  const events = [];
  bb.events.on('vfx_jump_dust', () => events.push('vfx_jump_dust'));
  bb.events.on('hitbox_on', () => events.push('hitbox_on'));

  const mockClips = {
    Wait: { clipId: 0, duration: 1.0, loop: true },
    Move_Walk_St_FL020: { clipId: 1, duration: 0.4, loop: false, syncMarkers: [{ at: 0, name: 'foot_l' }, { at: 0.6, name: 'foot_r' }] },
    Move_Walk: { clipId: 2, duration: 1.4, loop: true, syncMarkers: [{ at: 0.4286, name: 'foot_l' }, { at: 0.9167, name: 'foot_r' }] },
    Move_Walk_Ed_FootL: { clipId: 3, duration: 0.83, loop: false },
    Move_Walk_Ed_FootR: { clipId: 4, duration: 0.83, loop: false },
    Jump: { clipId: 5, duration: 0.5, loop: false },
    Fall_FootL: { clipId: 6, duration: 1.0, loop: true },
    Sword_Attack_Horizontal1_From_L: { clipId: 7, duration: 1.0, loop: false },
  };

  const sm = new AnimSM(SMClass, null, {
    validate: true,
    clipResolver: (name) => mockClips[name] || null,
    onEvent: (ev, payload) => bb.events.emit(ev, payload),
  });
  sm.bindSource(bb);

  assert.equal(sm.activeStateName, 'idle');

  bb.locomotion.hasInput = true;
  bb.locomotion.speed = 2.0;
  bb.locomotion.isGrounded = true;
  sm.update(0.05);
  assert.equal(sm.activeStateName, 'walk_start');
  assert.equal(sm.get('speed'), 2.0);

  // walk_start 播完后自动切入 walk loop
  sm.update(0.35);
  sm.update(0.05);
  assert.equal(sm.activeStateName, 'walk');

  // 松键停步进入 walk_stop_l 或 walk_stop_r
  bb.locomotion.hasInput = false;
  sm.update(0.05);
  assert.ok(sm.activeStateName === 'walk_stop_l' || sm.activeStateName === 'walk_stop_r');

  bb.locomotion.attackRequested = true;
  sm.update(0.05);
  assert.equal(sm.activeStateName, 'attack_1');
  sm.update(0.3);
  assert.ok(events.includes('hitbox_on'));

  bb.locomotion.jumpRequested = true;
  sm.update(0.05);
  assert.equal(sm.activeStateName, 'jump_start');
  assert.ok(events.includes('vfx_jump_dust'));
});
