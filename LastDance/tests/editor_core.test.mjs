import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  encodeGLB,
  parseGLBBuffer,
  patchAnimationExtrasGLB,
  extractAnimationsGLB,
} from '../Editor/Animation/glb-codec.js';
import { ResourceEditor } from '../Editor/Core/ResourceEditor.js';
import { OrbitCameraController } from '../Editor/Core/OrbitCameraController.js';
import { VirtualList } from '../Editor/Core/UIKit.js';
import { EditorLogFile } from '../Editor/Core/EditorLogFile.js';
import { EditorApp } from '../Editor/Core/EditorApp.js';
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

function createMockEventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, event = {}) {
      for (const fn of listeners.get(type) || []) {
        fn({ preventDefault() {}, ...event });
      }
    },
    listenerCount(type) {
      return listeners.get(type)?.size || 0;
    },
  };
}

test('OrbitCameraController supports free-fly look by default and Alt/Option orbit around selection', () => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const mockWindow = createMockEventTarget();
  const mockCanvas = createMockEventTarget();
  globalThis.window = mockWindow;
  globalThis.document = { activeElement: null };

  try {
    let selectedTarget = [2, 1, -3];
    const ctrl = new OrbitCameraController(mockCanvas, {
      yaw: 0,
      pitch: 0,
      distance: 5,
      target: [0, 1, 0],
      getOrbitTarget: () => selectedTarget,
    });

    // 1. 默认右键拖拽：漫游原地旋转（position 不变，yaw/pitch 变化）
    const initPos = Array.from(ctrl.position);
    mockCanvas.dispatch('pointerdown', { button: 2, altKey: false, clientX: 100, clientY: 100 });
    mockWindow.dispatch('pointermove', { clientX: 140, clientY: 120 });
    mockWindow.dispatch('pointerup', {});
    assert.deepEqual(Array.from(ctrl.position), initPos);
    assert.ok(Math.abs(ctrl.yaw - (-0.2)) < 1e-6);
    assert.ok(Math.abs(ctrl.pitch - (-0.1)) < 1e-6);

    // 2. 尚未按 F 聚焦时直接 Alt/Option + 右键拖拽：围绕选中对象公转且保持到目标的距离不变（无跳变）
    const distBeforeUnfocusedOrbit = Math.hypot(
      ctrl.position[0] - selectedTarget[0],
      ctrl.position[1] - selectedTarget[1],
      ctrl.position[2] - selectedTarget[2]
    );
    mockCanvas.dispatch('pointerdown', { button: 2, altKey: true, clientX: 200, clientY: 200 });
    mockWindow.dispatch('pointermove', { clientX: 260, clientY: 180 });
    mockWindow.dispatch('pointerup', {});
    const distAfterUnfocusedOrbit = Math.hypot(
      ctrl.position[0] - selectedTarget[0],
      ctrl.position[1] - selectedTarget[1],
      ctrl.position[2] - selectedTarget[2]
    );
    assert.ok(Math.abs(distAfterUnfocusedOrbit - distBeforeUnfocusedOrbit) < 1e-4);

    // 3. 按 F 聚焦（focusOn）后再 Alt/Option + 右键拖拽：保持精确距离并始终对准目标点
    ctrl.focusOn(selectedTarget, 6.0);
    mockCanvas.dispatch('pointerdown', { button: 2, altKey: true, clientX: 100, clientY: 100 });
    mockWindow.dispatch('pointermove', { clientX: 200, clientY: 150 });
    mockWindow.dispatch('pointerup', {});
    const [fx, fy, fz] = ctrl._getForward();
    const expectedPos = [
      selectedTarget[0] - fx * 6.0,
      selectedTarget[1] - fy * 6.0,
      selectedTarget[2] - fz * 6.0,
    ];
    assert.ok(Math.abs(ctrl.position[0] - expectedPos[0]) < 1e-4);
    assert.ok(Math.abs(ctrl.position[1] - expectedPos[1]) < 1e-4);
    assert.ok(Math.abs(ctrl.position[2] - expectedPos[2]) < 1e-4);

    // 4. Alt/Option + 左键拖拽不再接管相机（左键保留给视口点选/交互）
    const posBeforeLeftDrag = Array.from(ctrl.position);
    const yawBeforeLeftDrag = ctrl.yaw;
    mockCanvas.dispatch('pointerdown', { button: 0, altKey: true, clientX: 100, clientY: 100 });
    mockWindow.dispatch('pointermove', { clientX: 180, clientY: 120 });
    mockWindow.dispatch('pointerup', {});
    assert.deepEqual(Array.from(ctrl.position), posBeforeLeftDrag);
    assert.equal(ctrl.yaw, yawBeforeLeftDrag);

    // 5. 模拟 macOS 偶发漏发 pointerdown：直接收到带 buttons=2 的 pointermove 也能自动恢复响应
    const yawBeforeRecover = ctrl.yaw;
    const posBeforeRecover = Array.from(ctrl.position);
    mockWindow.dispatch('pointermove', { target: mockCanvas, buttons: 2, altKey: false, clientX: 100, clientY: 100 });
    mockWindow.dispatch('pointermove', { target: mockCanvas, buttons: 2, altKey: false, clientX: 140, clientY: 100 });
    mockWindow.dispatch('pointermove', { target: mockCanvas, buttons: 0, altKey: false, clientX: 140, clientY: 100 });
    assert.ok(Math.abs(ctrl.yaw - (yawBeforeRecover - 0.2)) < 1e-6);
    assert.deepEqual(Array.from(ctrl.position), posBeforeRecover);

    // 6. dispose 彻底清理事件监听
    ctrl.dispose();
    assert.equal(mockCanvas.listenerCount('pointerdown'), 0);
    assert.equal(mockWindow.listenerCount('contextmenu'), 0);
    assert.equal(mockWindow.listenerCount('pointermove'), 0);
    assert.equal(mockWindow.listenerCount('pointercancel'), 0);
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
  }
});

function createMockElement(tagName) {
  const classes = new Set();
  const listeners = new Map();
  const el = {
    tagName: tagName.toUpperCase(),
    style: {},
    dataset: {},
    attrs: {},
    children: [],
    parentElement: null,
    textContent: '',
    clientHeight: 260,
    scrollTop: 0,
    get innerHTML() {
      return '';
    },
    set innerHTML(_val) {
      for (const c of this.children) c.parentElement = null;
      this.children.length = 0;
    },
    setAttribute(k, v) {
      this.attrs[k] = String(v);
      this[k] = v;
    },
    getAttribute(k) {
      return this.attrs[k] ?? null;
    },
    contains(node) {
      let cur = node;
      while (cur) {
        if (cur === el) return true;
        cur = cur.parentElement;
      }
      return false;
    },
    get firstChild() {
      return this.children[0] || null;
    },
    get className() {
      return Array.from(classes).join(' ');
    },
    set className(val) {
      classes.clear();
      for (const c of String(val || '').split(/\s+/)) {
        if (c) classes.add(c);
      }
    },
    classList: {
      add(c) { classes.add(c); },
      remove(c) { classes.delete(c); },
      contains(c) { return classes.has(c); },
      toggle(c, force) {
        if (force === undefined) {
          if (classes.has(c)) classes.delete(c);
          else classes.add(c);
        } else if (force) {
          classes.add(c);
        } else {
          classes.delete(c);
        }
      },
    },
    appendChild(child) {
      child.parentElement = el;
      this.children.push(child);
      return child;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, event = {}) {
      for (const fn of listeners.get(type) || []) {
        fn({ target: el, ...event });
      }
    },
  };
  return el;
}

test('VirtualList handles 20,000 items with constant pooled DOM nodes and delegated selection', () => {
  const prevDocument = globalThis.document;
  const prevRAF = globalThis.requestAnimationFrame;
  globalThis.document = {
    createElement: (tag) => createMockElement(tag),
  };
  globalThis.requestAnimationFrame = undefined;

  try {
    const items = Array.from({ length: 20000 }, (_, i) => ({ id: `obj_${i}`, name: `Object_${i}` }));
    let selected = null;
    let activated = null;

    const vlist = new VirtualList({
      rowHeight: 26,
      overscan: 4,
      getKey: (o) => o.id,
      renderRow: (rowEl, o) => {
        rowEl.firstChild.textContent = o.name;
      },
      onSelect: (o) => { selected = o.id; },
      onActivate: (o) => { activated = o.id; },
    });

    vlist.setItems(items);
    assert.equal(vlist._spacer.style.height, `${20000 * 26}px`);
    // clientHeight=260 => 10 可见行 + 上下 overscan，DOM 节点池恒定极小
    assert.ok(vlist._pool.length <= 20, `expected small pool, got ${vlist._pool.length}`);
    assert.equal(vlist._pool[0].firstChild.textContent, 'Object_0');

    // 滚动到第 10,000 项，复用已有节点池而不暴增 DOM
    vlist.el.scrollTop = 10000 * 26;
    vlist.el.dispatch('scroll');
    const poolSizeAtMid = vlist._pool.length;
    assert.ok(poolSizeAtMid <= 24);
    assert.equal(vlist._pool[0].dataset.vlistIndex, '9996');
    assert.equal(vlist._pool[4].firstChild.textContent, 'Object_10000');
    assert.equal(vlist._pool[4].style.transform, `translateY(${10000 * 26}px)`);

    // 增量更新选中态 + 事件委托点击/双击
    vlist.setSelectedKey('obj_10000');
    assert.equal(vlist._pool[4].classList.contains('selected'), true);
    assert.equal(vlist._pool[3].classList.contains('selected'), false);

    vlist.el.dispatch('click', { target: vlist._pool[4].firstChild });
    vlist.el.dispatch('dblclick', { target: vlist._pool[4].firstChild });
    assert.equal(selected, 'obj_10000');
    assert.equal(activated, 'obj_10000');

    // scrollToKey 自动滚到目标项
    vlist.scrollToKey('obj_50');
    assert.equal(vlist.el.scrollTop, 50 * 26);

    vlist.dispose();
  } finally {
    globalThis.document = prevDocument;
    globalThis.requestAnimationFrame = prevRAF;
  }
});

test('PrefabResourceEditor edits in-place, forces new nodes under prefab root, and restores scene on exit', async () => {
  const { PrefabResourceEditor } = await import('../Editor/Prefab/PrefabResourceEditor.js');

  const visibilityLog = [];
  const createdNodes = [];
  const destroyedNodes = [];
  let nextNodeId = 100;

  const mockScene = {
    localPos: new Float32Array(256 * 3),
    localRot: new Float32Array(256 * 4),
    localScale: new Float32Array(256 * 3).fill(1),
    allocator: {
      active: new Uint8Array(256).fill(1),
      parentOf: new Uint32Array(256).fill(0xFFFFFFFF),
    },
    setNodeVisible(nodeId, visible, recursive) {
      visibilityLog.push({ nodeId, visible, recursive });
    },
    createNode(opts = {}) {
      const id = nextNodeId++;
      createdNodes.push({ id, ...opts });
      return id;
    },
    createMeshNode(opts = {}) {
      const id = nextNodeId++;
      createdNodes.push({ id, isMesh: true, ...opts });
      return id;
    },
    setLocalTransform() {},
    destroyNode(id) {
      destroyedNodes.push(id);
    },
  };
  mockScene.localPos[5 * 3 + 0] = 4;
  mockScene.localPos[5 * 3 + 1] = 1;
  mockScene.localPos[5 * 3 + 2] = -3;
  mockScene.localRot[5 * 4 + 3] = 1;

  const mockApp = {
    dom: {},
    sceneWorkspace: { scene: mockScene, boxMesh: { meshId: 1 }, defaultMat: { materialId: 1 } },
    setStatus() {},
  };

  const editor = new PrefabResourceEditor(mockApp);
  await editor.enter({
    scene: mockScene,
    targetNodeId: 5,
    prefabPath: '/prefabs/turret.prefab.json',
    prefabDoc: {
      version: 1,
      type: 'prefab',
      name: 'Turret',
      rootId: 'root',
      nodes: [{ id: 'root', name: 'TurretRoot', components: { mesh: { primitive: 'box' } } }],
    },
  });

  // 1. 原场景节点已隐藏，且在相同世界坐标处创建了隔离的 previewRootNodeId
  assert.deepEqual(visibilityLog[0], { nodeId: 5, visible: false, recursive: true });
  assert.ok(editor.previewRootNodeId >= 100);
  const previewRoot = createdNodes.find((n) => n.id === editor.previewRootNodeId);
  assert.deepEqual(previewRoot.pos, [4, 1, -3]);

  // 2. 新增对象即使传入非法外部父 ID，也强制挂在 prefabRoot 下，绝不污染外部场景
  const added = await editor.addChildNode('box', { name: 'Barrel', parentLocalId: 'external_scene_node' });
  assert.equal(added.parent, 'root');
  const addedPreviewNode = createdNodes.find((n) => n.id === editor.localIdToNodeId.get(added.id));
  assert.equal(addedPreviewNode.parentId, editor.previewRootNodeId);

  // 3. 导出的 Prefab 文档采用方案 A 稀疏格式（无多余默认值）
  const exported = editor.exportPrefabDoc();
  assert.equal(exported.version, 1);
  assert.equal(exported.type, 'prefab');
  assert.equal(exported.nodes.length, 2);
  assert.equal(exported.nodes[1].parent, 'root');
  assert.equal(exported.nodes[1].rot, undefined);

  // 4. 退出原地编辑：销毁临时预览子树，并恢复原场景节点可见性
  const previewRootIdBeforeExit = editor.previewRootNodeId;
  await editor.exit();
  assert.ok(destroyedNodes.includes(previewRootIdBeforeExit));
  assert.deepEqual(visibilityLog[visibilityLog.length - 1], { nodeId: 5, visible: true, recursive: true });
});

test('KeybindingManager detects duplicate key conflicts, supports clear/swap resolution, and persists overrides', async () => {
  const { KeybindingManager, formatChordFromEvent, formatChordDisplay } = await import('../Editor/Core/Keybindings.js');

  const store = new Map();
  const mockStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  };

  const kb = new KeybindingManager({ storage: mockStorage });
  assert.equal(kb.getChord('viewport.focus'), 'KeyF');
  assert.equal(formatChordDisplay('CmdOrCtrl+Shift+KeyS', true), 'Cmd+Shift+S');
  assert.equal(formatChordFromEvent({ code: 'KeyS', metaKey: true, ctrlKey: false, altKey: false, shiftKey: true }), 'CmdOrCtrl+Shift+KeyS');
  assert.equal(formatChordFromEvent({ code: 'ShiftLeft', shiftKey: true }), null);

  // 1. 重复键检测：将 viewport.focus 设为已被 camera.moveForward 占用的 KeyW -> 应拒绝并报冲突
  const rejectRes = kb.setBinding('viewport.focus', 'KeyW');
  assert.equal(rejectRes.ok, false);
  assert.equal(rejectRes.conflicts.length, 1);
  assert.equal(rejectRes.conflicts[0].id, 'camera.moveForward');
  assert.equal(kb.getChord('viewport.focus'), 'KeyF');

  // 2. 相机移动仅支持单键（禁止带修饰键）
  const modRes = kb.setBinding('camera.moveForward', 'CmdOrCtrl+KeyW');
  assert.equal(modRes.ok, false);
  assert.ok(modRes.error);

  // 3. Swap 互换冲突键
  const swapRes = kb.setBinding('viewport.focus', 'KeyW', { resolveConflict: 'swap' });
  assert.equal(swapRes.ok, true);
  assert.equal(kb.getChord('viewport.focus'), 'KeyW');
  assert.equal(kb.getChord('camera.moveForward'), 'KeyF');

  // 4. 持久化校验（重新加载后保持自定义）
  const kb2 = new KeybindingManager({ storage: mockStorage });
  assert.equal(kb2.getChord('viewport.focus'), 'KeyW');
  assert.equal(kb2.getChord('camera.moveForward'), 'KeyF');

  // 5. Clear 解决冲突 + ResetAll 恢复默认
  const clearRes = kb2.setBinding('editor.saveScene', 'KeyW', { resolveConflict: 'clear' });
  assert.equal(clearRes.ok, true);
  assert.equal(kb2.getChord('viewport.focus'), '');

  kb2.resetAll();
  assert.equal(kb2.getChord('viewport.focus'), 'KeyF');
  assert.equal(kb2.getChord('camera.moveForward'), 'KeyW');
});

test('ResourceEditor pauses target object animations on enter', async () => {
  const allocator = new LevelPageAllocator(1);
  const nodeId = allocator.allocNode(INVALID_ID);
  const localPos = new Float32Array(64 * 3);
  const localRot = new Float32Array(64 * 4);
  const localScale = new Float32Array(64 * 3);
  localRot[nodeId * 4 + 3] = 1;
  localScale.fill(1);
  const mockScene = {
    allocator,
    localPos,
    localRot,
    localScale,
    setNodeVisible() {},
  };

  const inst = { playing: true };
  const childAnim = { playing: true };
  class DummyEd extends ResourceEditor {}
  const ed = new DummyEd({}, { id: 'dummy', title: 'Dummy' });
  await ed.enter({
    scene: mockScene,
    targetNodeId: nodeId,
    targetObject: { animInst: inst, prefabChildAnims: [childAnim] },
  });
  assert.equal(inst.playing, false);
  assert.equal(childAnim.playing, false);
});

test('flattenSkeletonTree flattens hierarchy in DFS order, respects collapse, and auto-expands ancestors on search', async () => {
  const { flattenSkeletonTree } = await import('../Editor/Animation/AnimationPanels.js');
  const INVALID = 0xFFFFFFFF;
  const skeleton = {
    boneCount: 5,
    parentIndices: new Uint32Array([INVALID, 0, 1, 0, 3]),
    jointNames: ['Root', 'Spine', 'Head', 'Tail_0', 'Tail_1'],
  };

  // Full expanded DFS order
  const full = flattenSkeletonTree(skeleton);
  assert.deepEqual(full.map((n) => [n.index, n.name, n.depth, n.hasChildren]), [
    [0, 'Root', 0, true],
    [1, 'Spine', 1, true],
    [2, 'Head', 2, false],
    [3, 'Tail_0', 1, true],
    [4, 'Tail_1', 2, false],
  ]);

  // Collapse Spine (hides Head only)
  const collapsed = flattenSkeletonTree(skeleton, { collapsed: new Set([1]) });
  assert.deepEqual(collapsed.map((n) => n.name), ['Root', 'Spine', 'Tail_0', 'Tail_1']);
  assert.equal(collapsed[1].isCollapsed, true);

  // Search auto-expands ancestors and flags matches vs ancestors
  const searched = flattenSkeletonTree(skeleton, { collapsed: new Set([0, 1]), query: 'tail_1' });
  assert.deepEqual(searched.map((n) => [n.name, n.depth, n.isMatch]), [
    ['Root', 0, false],
    ['Tail_0', 1, false],
    ['Tail_1', 2, true],
  ]);

  // Empty / missing skeleton
  assert.deepEqual(flattenSkeletonTree(null), []);
  assert.deepEqual(flattenSkeletonTree({ boneCount: 0 }), []);
});

test('expandAncestorsOfBone reveals collapsed selection and VirtualList.scrollToKey supports center alignment', async () => {
  const { expandAncestorsOfBone, flattenSkeletonTree } = await import('../Editor/Animation/AnimationPanels.js');
  const INVALID = 0xFFFFFFFF;
  const skeleton = {
    boneCount: 5,
    parentIndices: new Uint32Array([INVALID, 0, 1, 0, 3]),
    jointNames: ['Root', 'Spine', 'Head', 'Tail_0', 'Tail_1'],
  };
  const collapsed = new Set([0, 1, 3]);
  expandAncestorsOfBone(skeleton, 4, collapsed);
  assert.equal(collapsed.has(0), false);
  assert.equal(collapsed.has(3), false);
  assert.equal(collapsed.has(1), true); // unrelated sibling stays collapsed

  const rows = flattenSkeletonTree(skeleton, { collapsed });
  assert.ok(rows.some((r) => r.index === 4));

  // Center alignment math on VirtualList.scrollToKey
  let rendered = 0;
  const fakeList = {
    items: Array.from({ length: 100 }, (_, i) => ({ id: i })),
    rowHeight: 24,
    fallbackHeight: 240,
    getKey: (item) => item.id,
    el: { clientHeight: 240, scrollTop: 0 },
    render() { rendered++; },
  };
  const found = VirtualList.prototype.scrollToKey.call(fakeList, 50, { align: 'center' });
  assert.equal(found, true);
  assert.equal(rendered, 1);
  // rowTop = 1200, viewH = 240, rowH = 24 => 1200 - (240 - 24)/2 = 1092
  assert.equal(fakeList.el.scrollTop, 1092);

  // Clamps to top when selecting index 0
  VirtualList.prototype.scrollToKey.call(fakeList, 0, { align: 'center' });
  assert.equal(fakeList.el.scrollTop, 0);

  // Clamps to bottom when selecting last item (maxScroll = 2400 - 240 = 2160)
  VirtualList.prototype.scrollToKey.call(fakeList, 99, { align: 'center' });
  assert.equal(fakeList.el.scrollTop, 2160);
});

test('buildBonePathList returns full parent-child paths with cycle safety', async () => {
  const { buildBonePathList } = await import('../Editor/Animation/AnimationPanels.js');
  const INVALID = 0xFFFFFFFF;
  const skeleton = {
    boneCount: 5,
    parentIndices: new Uint32Array([INVALID, 0, 1, 0, 3]),
    jointNames: ['Root', 'Spine', 'Head', 'Tail_0', 'Tail_1'],
  };
  assert.deepEqual(buildBonePathList(skeleton), [
    'Root',
    'Root/Spine',
    'Root/Spine/Head',
    'Root/Tail_0',
    'Root/Tail_0/Tail_1',
  ]);
  assert.deepEqual(buildBonePathList(null), []);
});

test('collectModelSubMeshes expands merged primitives and deduplicates materials', async () => {
  const { collectModelSubMeshes } = await import('../Editor/Animation/AnimationPanels.js');
  const matA = { key: 'mA', label: 'Mt_Cloth', materialId: 1 };
  const matB = { key: 'mB', label: 'Mt_Skin', materialId: 2 };
  const gpuMesh = { vertexCount: 120, isSkinned: true };
  const glbAsset = {
    materials: [matA, matB],
    meshes: [{
      name: 'Body_Merged',
      mesh: gpuMesh,
      materials: [matA, matB, matA],
      primitives: [
        { mesh: gpuMesh, subMeshIndex: 0, subMesh: { name: 'Body_Cloth', indexCount: 60 }, materialIndex: 0, material: matA },
        { mesh: gpuMesh, subMeshIndex: 1, subMesh: { name: 'Body_Skin', indexCount: 90 }, materialIndex: 1, material: matB },
        { mesh: gpuMesh, subMeshIndex: 2, subMesh: { name: 'Body_Trim', indexCount: 30 }, materialIndex: 0, material: matA },
      ],
    }],
  };

  const info = collectModelSubMeshes(glbAsset);
  assert.equal(info.subMeshCount, 3);
  assert.equal(info.materialCount, 2);
  assert.equal(info.totalVertices, 120);
  assert.equal(info.totalTriangles, 60);
  assert.deepEqual(info.subMeshes.map((s) => [s.name, s.materialName, s.triangleCount]), [
    ['Body_Cloth', 'Mt_Cloth', 20],
    ['Body_Skin', 'Mt_Skin', 30],
    ['Body_Trim', 'Mt_Cloth', 10],
  ]);

  const empty = collectModelSubMeshes(null);
  assert.equal(empty.subMeshCount, 0);
  assert.equal(empty.materialCount, 0);
});

test('normalizeSpringBoneConfig clamps values and getModelSidecarPath maps glb paths', async () => {
  const { normalizeSpringBoneConfig, getModelSidecarPath } = await import('../Editor/Animation/AnimationResourceEditor.js');
  const cfg = normalizeSpringBoneConfig({ stiffness: 2.5, drag: -1, maxAngleDeg: 220, weight: 0.7 });
  assert.equal(cfg.enabled, true);
  assert.equal(cfg.weight, 0.7);
  assert.equal(cfg.stiffness, 1);
  assert.equal(cfg.drag, 0);
  assert.equal(cfg.maxAngleDeg, 180);
  assert.equal(getModelSidecarPath('/Player_Adult/Player_Adult.glb'), '/Player_Adult/Player_Adult.model.json');
});

test('AnimationResourceEditor.getPendingSaveFiles lists modified sidecars and EditorApp.log keeps last 8 entries', async () => {
  const { AnimationResourceEditor } = await import('../Editor/Animation/AnimationResourceEditor.js');
  const { EditorApp } = await import('../Editor/Core/EditorApp.js');

  const ed = new AnimationResourceEditor({});
  ed.targetObject = { name: 'Hero', vfsPath: '/Hero/Hero.glb' };
  ed.glbAsset = { path: '/Hero/Hero.glb' };
  ed.modifiedBySource.set('/Hero/Animations/Move.glb', new Map([['Move_Run', {}]]));
  ed.modifiedBySource.set('/Hero/Animations/Wait.glb', new Map([['Wait_Idle', {}]]));
  ed._springDirty = true;

  assert.deepEqual(ed.getPendingSaveFiles(), [
    '/Hero/Animations/Move.anim.json',
    '/Hero/Animations/Wait.anim.json',
    '/Hero/Hero.model.json',
  ]);

  const app = new EditorApp({});
  for (let i = 1; i <= 12; i++) {
    app.log(`Log ${i}`);
  }
  assert.equal(app.logs.length, 8);
  assert.deepEqual(app.logs.map((l) => l.message), [
    'Log 5', 'Log 6', 'Log 7', 'Log 8', 'Log 9', 'Log 10', 'Log 11', 'Log 12',
  ]);
});

async function logFixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'owge-logs-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return new EditorLogFile(path.join(root, 'Saved', 'Logs'));
}

test('EditorLogFile keeps eight panel entries while persisting every event in order', async (t) => {
  const log = await logFixture(t);
  const original = globalThis.electronAPI;
  t.after(() => {
    if (original === undefined) delete globalThis.electronAPI;
    else globalThis.electronAPI = original;
  });
  globalThis.electronAPI = {
    appendEditorLog(time, level, message) { log.append([{ time, level, message }]); },
  };
  const editor = new EditorApp({});
  for (let i = 0; i < 20; i++) editor.log('贴图 ' + i);
  editor._logTextureEvent({
    type: 'UPGRADE', path: '/Body.ktx2', width: 256, height: 256,
    previous: { width: 64, height: 64 }, bytes: 87392,
  });
  editor._logTextureEvent({ type: 'WARN', path: '/Body.ktx2', error: Error('content mismatch') });
  await log.flush();
  assert.equal(editor.logs.length, 8);
  assert.equal(editor.logViewVisible, false);
  assert.equal(editor.textureDebugLogs, false);
  assert.ok(!editor.logs.some((e) => e.message.includes('UPGRADE')));
  assert.match(editor.logs.at(-1).message, /WARN .*content mismatch/);
  const lines = (await fs.readFile(log.file, 'utf8')).trimEnd().split('\n');
  assert.equal(lines.length, 22);
  for (let i = 0; i < 20; i++) assert.ok(lines[i].endsWith('[INFO] 贴图 ' + i));
  assert.match(lines[20], /\d\d:\d\d:\d\d\.\d{3}\] \[INFO\] \[Texture\] UPGRADE 64×64 → 256×256/);
  assert.match(lines[21], /\[WARN\] \[Texture\] WARN .*content mismatch/);
});

test('EditorLogFile appends on same date, rotates archives, and recovers after failed batch', async (t) => {
  const log = await logFixture(t);
  const day1 = new Date(2026, 11, 24, 23, 59);
  const day2 = new Date(2026, 11, 25, 0, 1);
  const day3 = new Date(2026, 11, 26, 0, 1);
  const records = (message) => [{ time: '12:00:00.000', level: 'info', message }];
  await log.append(records('first'), day1);
  await fs.utimes(log.file, day1, day1);
  const restart = new EditorLogFile(log.directory);
  await restart.append(records('second'), day1);
  const archive = path.join(log.directory, 'Editor-2026-12-24.log');
  await fs.writeFile(archive, 'older archive');
  await restart.append(records('third'), day2);
  assert.equal(await fs.readFile(archive, 'utf8'), 'older archive');
  assert.match(await fs.readFile(archive.replace('.log', '-1.log'), 'utf8'), /first\n.*second/);
  await fs.utimes(log.file, day2, day2);
  const next = new EditorLogFile(log.directory);
  await next.append(records('fourth'), day3);
  assert.match(await fs.readFile(path.join(log.directory, 'Editor-2026-12-25.log'), 'utf8'), /third/);
  assert.match(await fs.readFile(next.file, 'utf8'), /^\[2026-12-26 .*fourth\n$/);

  const log2 = await logFixture(t);
  await fs.mkdir(path.dirname(log2.directory));
  await fs.writeFile(log2.directory, 'blocked');
  await assert.rejects(log2.append([{ message: 'failed' }]));
  await fs.unlink(log2.directory);
  await log2.append([{ message: 'recovered' }]);
  assert.match(await fs.readFile(log2.file, 'utf8'), /recovered/);
});

test('VirtualList.setItems preserveAnchor keeps viewport pixel-locked on upstream insert/delete', () => {
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement: (tag) => createMockElement(tag),
    createTextNode: (text) => ({ nodeType: 3, textContent: text }),
  };

  try {
    const vlist = new VirtualList({
      rowHeight: 20,
      overscan: 2,
      getKey: (item) => item.id,
      renderRow: (rowEl, item) => { rowEl.textContent = item.name; },
    });
    vlist.el.clientHeight = 100;

    const makeItems = (start, end) =>
      Array.from({ length: end - start }, (_, i) => ({ id: `id_${start + i}`, name: `Obj ${start + i}` }));

    // 0..99, scroll to item 30 + 7px sub-offset (scrollTop = 607)
    vlist.setItems(makeItems(0, 100));
    vlist.el.scrollTop = 30 * 20 + 7;
    vlist.render();

    // Insert 4 items before item 30 -> scrollTop shifts down by +80px so id_30 stays at exact same pixel
    const withInserted = [
      { id: 'new_0', name: 'New 0' },
      { id: 'new_1', name: 'New 1' },
      { id: 'new_2', name: 'New 2' },
      { id: 'new_3', name: 'New 3' },
      ...makeItems(0, 100),
    ];
    vlist.setItems(withInserted, { preserveAnchor: true });
    assert.equal(vlist.el.scrollTop, 34 * 20 + 7);

    // Delete 5 items above id_30 -> scrollTop shifts up by -100px
    const withDeleted = withInserted.slice(5);
    vlist.setItems(withDeleted, { preserveAnchor: true });
    assert.equal(vlist.el.scrollTop, 29 * 20 + 7);

    // Delete the exact top visible row (id_30) -> anchors to surviving neighbor id_31 without jump
    const withoutTopRow = withDeleted.filter((it) => it.id !== 'id_30');
    vlist.setItems(withoutTopRow, { preserveAnchor: true });
    assert.equal(vlist.el.scrollTop, 28 * 20 + 7);

    vlist.dispose();
  } finally {
    globalThis.document = prevDoc;
  }
});

test('SceneWorkspace time-slices dynamic updates at 50/frame, freezes during edit, and protects Inspector & ResourceEditor', async () => {
  const { SceneWorkspace } = await import('../Editor/Scene/SceneWorkspace.js');

  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const mockWin = createMockEventTarget();
  globalThis.window = mockWin;
  globalThis.document = {
    createElement: (tag) => createMockElement(tag),
    createTextNode: (text) => ({ nodeType: 3, textContent: text }),
  };

  try {
    const destroyedNodes = [];
    const visibilityCalls = [];
    const allocator = new LevelPageAllocator(8);
    const localPos = new Float32Array(512 * 3);
    const localScale = new Float32Array(512 * 3).fill(1);
    const fakeScene = {
      allocator,
      localPos,
      localScale,
      destroyNode(id) {
        destroyedNodes.push(id);
        if (allocator.active[id]) allocator.freeSubtree(id);
      },
      setNodeVisible(id, visible) {
        visibilityCalls.push({ id, visible });
      },
      dispose() {},
    };

    const leftPanelEl = createMockElement('div');
    const rightPanelEl = createMockElement('div');
    const statusLog = [];
    const fakeApp = {
      dom: { leftPanelEl, rightPanelEl },
      activeResourceEditor: null,
      setStatus: (msg) => statusLog.push(msg),
    };

    const ws = new SceneWorkspace(fakeApp);
    ws.scene = fakeScene;
    assert.equal(ws.hierarchyBatchSize, 50);

    // 初始注册 3 个对象并选中 obj_2
    const initEntries = [1, 2, 3].map((n) => ({
      id: `obj_${n}`,
      name: `Init_${n}`,
      type: 'box',
      nodeId: allocator.allocNode(INVALID_ID),
      eulerDeg: [0, 0, 0],
    }));
    ws.registerObjects(initEntries, { selectLast: false, immediate: true });
    ws.selectObject('obj_2');

    let inspectorRenders = 0;
    const origRenderInspector = ws._renderInspectorNow.bind(ws);
    ws._renderInspectorNow = () => {
      inspectorRenders++;
      origRenderInspector();
    };

    // 1. 强编辑锁（方案 B）：冻结期间突发新增 120 个对象，其中 10 个还没上屏就被删除（O(1) 抵消），再删 1 个已上屏的非选中对象 obj_1
    ws.beginHierarchyFreeze('inspector-edit');
    for (let i = 0; i < 120; i++) {
      ws.registerObject({
        id: `dyn_${i}`,
        name: `ChunkObj_${i}`,
        type: 'box',
        nodeId: allocator.allocNode(INVALID_ID),
        eulerDeg: [0, 0, 0],
      }, { select: false, immediate: false });
    }
    const cancelledIds = Array.from({ length: 10 }, (_, i) => `dyn_${i}`);
    ws.deleteObjects([...cancelledIds, 'obj_1'], { dynamic: true });

    // 冻结期间：update() 不会消费队列，Hierarchy 快照保持 3 条，Inspector 0 次重绘，角标显示 +110 / -1
    ws.update(1 / 60);
    assert.equal(ws.objects.length, 112);
    assert.equal(ws.selectedId, 'obj_2');
    assert.equal(inspectorRenders, 0);
    assert.equal(ws._hierarchyView.vlist.items.length, 3);
    assert.deepEqual(ws.getPendingHierarchyDelta(), { added: 110, removed: 1, total: 111 });
    assert.equal(ws._hierarchyView.pendingBanner.classList.contains('ed-hidden'), false);

    // 2. 释放编辑锁：先推进 1 帧步长（固定 50 条预算：扫描删除 obj_1 + 消费剩余新增预算），不卡顿、不重建 Inspector
    ws.endHierarchyFreeze('inspector-edit');
    assert.equal(inspectorRenders, 0);
    assert.ok(ws._hierarchyView.vlist.items.length > 3 && ws._hierarchyView.vlist.items.length <= 53);
    assert.ok(ws._hierarchyView.hasPendingWork());

    // 3. 分帧追平期间：用户主动新增 1 个对象（immediate: true）直接插队立即可见
    ws.registerObject({
      id: 'user_box',
      name: 'UserBox',
      type: 'box',
      nodeId: allocator.allocNode(INVALID_ID),
      eulerDeg: [0, 0, 0],
    }, { select: false, immediate: true });
    assert.ok(ws._hierarchyView.vlist.items.some((it) => it.id === 'user_box'));

    // 4. 逐帧调用 update()，每帧最多推进 50 条直到全部追平，被抵消的 dyn_0..9 绝不出现
    let frames = 0;
    while (ws._hierarchyView.hasPendingWork() && frames < 10) {
      const beforeLen = ws._hierarchyView.vlist.items.length;
      ws.update(1 / 60);
      const delta = ws._hierarchyView.vlist.items.length - beforeLen;
      assert.ok(delta <= 50, `expected <= 50 items per frame, got ${delta}`);
      frames++;
    }
    assert.equal(ws._hierarchyView.hasPendingWork(), false);
    assert.equal(ws._hierarchyView.vlist.items.length, 113);
    assert.equal(ws._hierarchyView.pendingBanner.classList.contains('ed-hidden'), true);
    assert.equal(ws._hierarchyView.vlist.items.some((it) => it.id === 'dyn_0'), false);
    assert.equal(ws._hierarchyView.vlist.items.some((it) => it.id === 'obj_1'), false);
    assert.equal(inspectorRenders, 0);
    assert.equal(ws.selectedId, 'obj_2');

    // 5. 冻结期间动态删除当前选中对象 obj_2 -> 清空选区并立即刷新 Inspector（防止编辑已销毁节点）
    ws.beginHierarchyFreeze('hierarchy-hover');
    ws.deleteObjects(['obj_2'], { dynamic: true });
    assert.equal(ws.selectedId, null);
    assert.equal(inspectorRenders, 1);
    ws.flushPendingPanelRefresh({ force: true, ignoreFreeze: true });
    assert.equal(ws._hierarchyView.vlist.items.some((it) => it.id === 'obj_2'), false);
    ws.endHierarchyFreeze('hierarchy-hover');

    // 6. ResourceEditor 原地编辑目标对象被动态删除 -> 解绑 targetNodeId，允许继续保存，exit 不误操作旧节点
    const targetObj = ws.objectMap.get('obj_3');
    const targetNodeId = targetObj.nodeId;
    const resEd = new ResourceEditor(fakeApp, { id: 'test', title: 'Test' });
    await resEd.enter({ scene: fakeScene, targetObject: targetObj, anchorTransform: { pos: [0, 0, 0], rot: [0, 0, 0, 1], scale: [1, 1, 1] } });
    fakeApp.activeResourceEditor = resEd;
    visibilityCalls.length = 0;

    ws.deleteObjects(['obj_3'], { dynamic: true });
    assert.equal(resEd.targetNodeId, INVALID_ID);
    assert.equal(resEd.targetObject, null);
    assert.ok(destroyedNodes.includes(targetNodeId));
    assert.ok(statusLog.some((m) => m.includes('in-place edits can still be saved')));

    await resEd.exit();
    assert.equal(visibilityCalls.length, 0, 'ResourceEditor.exit must not touch destroyed targetNodeId');

    ws.dispose();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

test('EditorApp status bar displays VRAM and VFS IO traffic telemetry with warning tones', async () => {
  const { VirtualFileSystem, MemoryFileSystem } = await import('../src/resource/VirtualFileSystem.js');
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement: (tag) => {
      const node = createMockElement(tag);
      node.append = (...items) => { for (const it of items) node.appendChild(it); };
      return node;
    },
    createTextNode: (text) => ({ nodeType: 3, textContent: text }),
  };

  try {
    const vfs = new VirtualFileSystem();
    const mem = new MemoryFileSystem('io-test');
    mem.setFile('/a.bin', new Uint8Array(1024 * 1024));
    vfs.mount('/', mem);

    const statusEl = createMockElement('div');
    statusEl.append = (...items) => { for (const it of items) statusEl.appendChild(it); };
    const app = new EditorApp({ statusEl });
    app.currentFps = 60;
    app.resources = {
      gpuTextureBytes: 100 * 1024 * 1024,
      streaming: { maxResidentBytes: 256 * 1024 * 1024 },
      meshes: [{ vertexBuffer: { size: 4 * 1024 * 1024 }, indexBuffer: { size: 2 * 1024 * 1024 } }],
      vfs,
    };
    app.sceneWorkspace = {
      scene: { terrain: { getGpuMemoryBytes: () => 50 * 1024 * 1024 } },
    };

    // Baseline sample (0 IO delta)
    const t0 = app._collectResourceTelemetry(0.5);
    assert.equal(t0.vramBytes, 156 * 1024 * 1024);
    assert.equal(t0.ioBytesPerSec, 0);

    // Trigger 30 MB of reads over a 0.5s window -> 60 MB/s (hot tone)
    for (let i = 0; i < 30; i++) {
      await vfs.readAll('/a.bin');
    }
    assert.equal(vfs.ioStats.readRequests, 30);
    assert.equal(vfs.ioStats.readBytes, 30 * 1024 * 1024);
    assert.equal(vfs.ioStats.inFlight, 0);

    const t1 = app._collectResourceTelemetry(0.5);
    app._perfSummary = {
      cpuTotal: 3.5,
      cpuUpdate: 1.5,
      cpuRender: 2.0,
      gpuSupported: false,
      gpuSpan: null,
      gpuModules: [],
      ...t1,
    };
    app._renderStatus();

    assert.equal(app._statusNodes.vramEl.textContent, 'VRAM 156.0 MB');
    assert.match(app._statusNodes.vramEl.title, /Textures: 100\.0 MB \| Terrain: 50\.0 MB \| Meshes: 6\.0 MB/);
    assert.equal(app._statusNodes.ioEl.textContent, 'IO 60.0 MB/s (60/s)');
    assert.equal(app._statusNodes.ioEl.classList.contains('ed-perf-hot'), true);
  } finally {
    globalThis.document = prevDoc;
  }
});
