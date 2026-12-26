import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
globalThis.GPUBufferUsage ??= { MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16, VERTEX: 32, UNIFORM: 64, STORAGE: 128, INDIRECT: 256 };
globalThis.GPUTextureUsage ??= { COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16 };

import {
  AssetTableBuilder,
  resolveAssetRef,
  serializeSceneData,
  serializePrefabData,
  expandNodesWithPrefabs,
  topoSortNodes,
  loadSceneFromFile,
} from '../src/scene/SceneSerializer.js';
import { createBlackboard, pack4x8unorm, unpack4x8unorm } from '../src/scene/EntityBlackboard.js';
import { RenderSyncSystem } from '../src/scene/RenderSyncSystem.js';
import { Scene } from '../src/scene/Scene.js';
import { ResourceManager } from '../src/resource/ResourceManager.js';
import { VirtualFileSystem, MemoryFileSystem } from '../src/resource/VirtualFileSystem.js';
import { AnimSM } from '../src/anim/AnimSM.js';
import { loadAnimSMFromVFS } from '../src/anim/AnimSMLoader.js';

function createMockGPU() {
  let nextId = 1;
  const makeBuf = (desc = {}) => ({
    id: nextId++,
    label: desc.label || 'buf',
    size: desc.size || 256,
    destroy() { this.destroyed = true; },
  });
  const makeTex = (desc = {}) => ({
    id: nextId++,
    label: desc.label || 'tex',
    createView() { return { id: nextId++ }; },
    destroy() { this.destroyed = true; },
  });
  const device = {
    features: new Set(['indirect-first-instance']),
    queue: {
      writeBuffer() {},
      writeTexture() {},
      submit() {},
      onSubmittedWorkDone() { return Promise.resolve(); },
    },
    createBuffer: makeBuf,
    createTexture: makeTex,
    createSampler() { return { id: nextId++ }; },
    createBindGroupLayout(desc) { return { id: nextId++, ...desc }; },
    createPipelineLayout(desc) { return { id: nextId++, ...desc }; },
    createBindGroup(desc) { return { id: nextId++, ...desc }; },
    createShaderModule() { return { getCompilationInfo: async () => ({ messages: [] }) }; },
    createComputePipeline(desc) { return { id: nextId++, label: desc.label, getBindGroupLayout: () => ({ id: nextId++ }) }; },
    createCommandEncoder() {
      return {
        copyBufferToBuffer() {},
        beginComputePass() { return { setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, end() {} }; },
        finish() { return {}; },
      };
    },
    pushErrorScope() {},
    popErrorScope: async () => null,
    addEventListener() {},
  };
  return {
    device,
    width: 1280,
    height: 720,
    presentationFormat: 'bgra8unorm',
    supportsIndirectFirstInstance: true,
    supportsASTC: false,
    async createShaderModule() { return { getCompilationInfo: async () => ({ messages: [] }) }; },
    trackValidation(_label, fn) { return fn(); },
  };
}

test('Plan A AssetTableBuilder & sparse serializeSceneData omit defaults and deduplicate paths', () => {
  const raw = {
    name: 'TestArena',
    assets: {
      materials: ['/materials/floor.material.json', '/materials/box.material.json'],
    },
    nodes: [
      {
        id: 'floor',
        name: 'floor', // same as id -> omitted
        pos: [0, 0, 0], // default -> omitted
        rot: [0, 0, 0, -1], // -identity quat -> omitted
        scale: [1, 1, 1], // default -> omitted
        visible: true, // default -> omitted
        components: {
          mesh: { primitive: 'box', material: 0, castShadow: true },
          rigidBody: { motionType: 'static', shape: { type: 'box', autoScale: true } },
        },
      },
      {
        id: 'crate_a',
        pos: [2, 1.00000001, -0],
        scale: [2.5, 2.5, 2.5], // uniform -> scalar 2.5
        components: {
          mesh: { primitive: 'box', material: '/materials/floor.material.json' }, // direct path -> deduped to index 0
        },
      },
      {
        id: 'crate_b',
        parent: 'crate_a',
        components: {
          mesh: { primitive: 'box', material: 1, castShadow: false },
        },
      },
    ],
  };

  const out = serializeSceneData(raw);
  assert.deepEqual(out.assets, {
    materials: ['/materials/floor.material.json', '/materials/box.material.json'],
  });

  const n0 = out.nodes[0];
  assert.equal(n0.name, undefined);
  assert.equal(n0.pos, undefined);
  assert.equal(n0.rot, undefined);
  assert.equal(n0.scale, undefined);
  assert.equal(n0.visible, undefined);
  assert.deepEqual(n0.components.mesh, { primitive: 'box', material: 0 });
  assert.deepEqual(n0.components.rigidBody, { shape: { type: 'box', autoScale: true } });

  const n1 = out.nodes[1];
  assert.deepEqual(n1.pos, [2, 1, 0]);
  assert.equal(n1.scale, 2.5);
  assert.equal(n1.components.mesh.material, 0);

  const n2 = out.nodes[2];
  assert.equal(n2.parent, 'crate_a');
  assert.equal(n2.components.mesh.material, 1);
  assert.equal(n2.components.mesh.castShadow, false);
});

test('expandNodesWithPrefabs namespaces children, remaps sockets, applies shallow overrides, and detects cycles', async () => {
  const prefabDoc = serializePrefabData({
    name: 'Hero',
    rootId: 'root',
    nodes: [
      {
        id: 'root',
        scale: 1.35,
        components: {
          mesh: { model: '/models/hero.glb' },
          animation: {
            clip: 'Idle',
            loop: true,
            sockets: [{ bone: 'Hand_R', targetNode: 'hand_slot' }],
          },
        },
      },
      {
        id: 'hand_slot',
        parent: 'root',
        components: {
          pointLight: { color: [0.2, 0.8, 1], intensity: 5, radius: 4 },
        },
      },
    ],
  });

  const sceneDoc = {
    assets: { prefabs: ['/prefabs/hero.prefab.json'] },
    nodes: [
      {
        id: 'player',
        pos: [3, 0, 4],
        components: {
          prefab: {
            ref: 0,
            overrides: {
              root: { components: { animation: { clip: 'Run' } } },
              hand_slot: { visible: false, components: { pointLight: null } },
            },
          },
        },
      },
    ],
  };

  const expanded = await expandNodesWithPrefabs(sceneDoc.nodes, sceneDoc.assets, {
    readPrefab: async (p) => {
      assert.equal(p, '/prefabs/hero.prefab.json');
      return prefabDoc;
    },
  });

  assert.equal(expanded.length, 2);
  const root = expanded[0];
  const child = expanded[1];
  assert.equal(root.id, 'player');
  assert.deepEqual(root.pos, [3, 0, 4]);
  assert.deepEqual(root.scale, [1.35, 1.35, 1.35]);
  assert.equal(root.components.mesh.src, '/models/hero.glb');
  assert.equal(root.components.animation.clip, 'Run');
  assert.equal(root.components.animation.sockets[0].targetNode, 'player/hand_slot');

  assert.equal(child.id, 'player/hand_slot');
  assert.equal(child.parent, 'player');
  assert.equal(child.visible, false);
  assert.equal(child.components.pointLight, undefined);

  // Cycle detection
  await assert.rejects(
    () => expandNodesWithPrefabs(
      [{ id: 'a', components: { prefab: { src: '/prefabs/loop.prefab.json' } } }],
      undefined,
      {
        readPrefab: async () => ({
          version: 1,
          nodes: [{ id: 'r', components: { prefab: { src: '/prefabs/loop.prefab.json' } } }],
        }),
      }
    ),
    /Circular prefab reference/
  );
});

test('topoSortNodes orders parents before children and rejects cycles', () => {
  const sorted = topoSortNodes([
    { id: 'leaf', parent: 'mid' },
    { id: 'mid', parent: 'root' },
    { id: 'root', parent: null },
  ]);
  assert.deepEqual(sorted.map((n) => n.id), ['root', 'mid', 'leaf']);

  assert.throws(
    () => topoSortNodes([
      { id: 'a', parent: 'b' },
      { id: 'b', parent: 'a' },
    ]),
    /Cycle detected/
  );
});

test('loadSceneFromFile loads scene + prefab + materials + physics end-to-end', async () => {
  const gpu = createMockGPU();
  const vfs = new VirtualFileSystem();
  const mem = new MemoryFileSystem('TestProject');

  mem.setFile('/materials/floor.material.json', JSON.stringify({
    version: 1,
    name: 'Floor',
    params: { baseColor: [0.3, 0.3, 0.35, 1], roughness: 0.9 },
  }));

  mem.setFile('/prefabs/lamp.prefab.json', JSON.stringify(serializePrefabData({
    name: 'LampPost',
    rootId: 'base',
    assets: { materials: ['/materials/floor.material.json'] },
    nodes: [
      {
        id: 'base',
        scale: [0.5, 2.0, 0.5],
        components: {
          mesh: { primitive: 'box', material: 0 },
        },
      },
      {
        id: 'bulb',
        parent: 'base',
        pos: [0, 1.2, 0],
        components: {
          pointLight: { color: [1, 0.8, 0.4], intensity: 12, radius: 10 },
        },
      },
    ],
  })));

  mem.setFile('/scenes/level1.scene.json', JSON.stringify(serializeSceneData({
    name: 'Level1',
    physics: { enabled: true, gravity: [0, -9.81, 0] },
    assets: {
      materials: ['/materials/floor.material.json'],
      prefabs: ['/prefabs/lamp.prefab.json'],
    },
    nodes: [
      {
        id: 'ground',
        pos: [0, -0.25, 0],
        scale: [20, 0.5, 20],
        components: {
          mesh: { primitive: 'box', material: 0, castShadow: false },
          rigidBody: { motionType: 'static', shape: { type: 'box', autoScale: true } },
        },
      },
      {
        id: 'lamp_1',
        pos: [4, 1, -2],
        components: {
          prefab: { ref: 0 },
        },
      },
      {
        id: 'main_cam',
        pos: [0, 3, 8],
        components: {
          camera: { isMain: true, fovYDeg: 60 },
        },
      },
    ],
  })));

  vfs.mount('/project/', mem, 100);
  // Also mount at root for logical paths
  vfs.mount('/', mem, 50);

  const resources = new ResourceManager(gpu, { vfs });
  resources.init();

  const handle = await loadSceneFromFile(gpu, resources, '/scenes/level1.scene.json');
  assert.equal(handle.scene.name, 'Level1');
  assert.ok(handle.getNodeId('ground') !== undefined);
  assert.ok(handle.getNodeId('lamp_1') !== undefined);
  assert.ok(handle.getNodeId('lamp_1/bulb') !== undefined);

  // Verify hierarchy level invariant: lamp_1/bulb is child of lamp_1 (level 1 > level 0)
  const lampRootId = handle.getNodeId('lamp_1');
  const lampBulbId = handle.getNodeId('lamp_1/bulb');
  assert.equal(handle.scene.allocator.levelOf[lampRootId], 0);
  assert.equal(handle.scene.allocator.levelOf[lampBulbId], 1);

  assert.equal(handle.scene.pointLights.length, 1);
  assert.equal(handle.scene.pointLights[0].nodeId, lampBulbId);
  assert.equal(handle.cameras.length, 1);
  assert.equal(handle.cameras[0].isMain, true);
  assert.ok(handle.physics);
  assert.ok(handle.physics.bodies.has('ground'));

  handle.dispose();
  resources.dispose();
});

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
  assert.equal(sm.activeStateName, 'walk');
  assert.equal(sm.get('speed'), 2.0);
  assert.ok(sm.script.states.walk_start, 'walk_start placeholder state should remain defined');

  sm.update(0.5);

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
