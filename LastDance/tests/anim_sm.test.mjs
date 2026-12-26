import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
globalThis.GPUBufferUsage ??= { VERTEX: 32, INDEX: 16, UNIFORM: 64, STORAGE: 128, COPY_DST: 8, COPY_SRC: 4 };
globalThis.GPUTextureUsage ??= { TEXTURE_BINDING: 4, COPY_DST: 2 };

import { VirtualFileSystem, MemoryFileSystem } from '../src/resource/VirtualFileSystem.js';
import { ResourceManager } from '../src/resource/ResourceManager.js';
import { Scene } from '../src/scene/Scene.js';
import { INVALID_ID } from '../src/scene/LevelPageAllocator.js';
import { AnimSM } from '../src/anim/AnimSM.js';
import { loadAnimSMFromVFS } from '../src/anim/AnimSMLoader.js';
import { validateAnimSM } from '../src/anim/AnimSMValidator.js';
import { exportClipCatalog } from '../src/anim/ClipCatalog.js';
import { normalizeHoldEvents, isHoldEventActive } from '../src/resource/AnimationResourceStore.js';
import { solveTwoBoneIK, computeWaistOffset, FootLockController } from '../src/anim/FootIK.js';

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

function makeTestClip(clipId, duration, { loop = true, rmSpeedZ = 0 } = {}) {
  const sampleRate = 30;
  const frameCount = Math.max(2, Math.round(duration * sampleRate) + 1);
  const pos = new Float32Array(frameCount * 3);
  const rot = new Float32Array(frameCount * 4);
  for (let f = 0; f < frameCount; f++) {
    pos[f * 3 + 2] = (f / (frameCount - 1)) * duration * rmSpeedZ;
    rot[f * 4 + 3] = 1;
  }
  return {
    clipId,
    duration,
    sampleRate,
    loop,
    rootMotionTrack: rmSpeedZ !== 0
      ? {
          mode: 'XZ_ONLY',
          useGravity: true,
          duration,
          sampleRate,
          frameCount,
          pos,
          rot,
        }
      : null,
  };
}

const SAMPLE_ANIM_SM_SOURCE = `
export default class PlayerChildAnimSM {
  static meta = {
    skeleton: '/Player_Child/Player_Child.glb',
    boneMasks: {
      upperBody: { rootBone: 'Spine', includeChildren: true },
    },
  };

  params = {
    speed:      { type: 'float', value: 0, min: 0, max: 8 },
    isGrounded: { type: 'bool', value: true },
    jump:       { type: 'trigger' },
    attack:     { type: 'trigger' },
    isDrinking: { type: 'bool', value: false },
  };

  entry = 'locomotion';

  states = {
    locomotion: {
      type: 'blend1d',
      param: 'speed',
      samples: [[0.0, 'Wait_Normal'], [2.0, 'Walk_Fwd'], [5.5, 'Run_Fwd']],
      speed: 'calcMoveSpeed',
      tags: ['ground'],
    },
    jump_start: { clip: 'Jump_Up', loop: false, tags: ['air'], onEnter: 'onJumpEnter' },
    fall:       { clip: 'Fall_Loop', loop: true, tags: ['air'] },
    attack_1:   { clip: 'Slash_01', loop: false, tags: ['combat', 'ground'] },
  };

  notifies = {
    Slash_01: [
      { at: 0.25, call: 'onHitboxOn' },
      { at: 0.5, call: 'onHitboxOff' },
    ],
  };

  constructor({ Cond, Blend, Sync, sm }) {
    this.sm = sm;
    this.transitions = [
      { fromTag: 'ground', to: 'jump_start', priority: 10, when: Cond.triggered('jump'), duration: 0.1, curve: Blend.easeOutCubic },
      { fromTag: 'ground', to: 'attack_1', priority: 5, when: Cond.triggered('attack'), duration: 0.1, curve: Blend.linear },
      { from: 'jump_start', to: 'fall', when: Cond.exitTime(0.8), duration: 0.15, curve: Blend.smoothstep },
      { fromTag: 'air', to: 'locomotion', when: Cond.isTrue('isGrounded'), duration: 0.12, sync: Sync.normalized },
      { from: 'attack_1', to: 'locomotion', when: 'canCancelAttack', duration: 0.15, curve: 'attackCancelCurve' },
    ];
    this.layers = [
      { name: 'upper_drink', mask: 'upperBody', clip: 'Drink_Potion', weight: Blend.dampBool('isDrinking', 0.1, 0.1) },
    ];
  }

  pullInputs(source, dt, sm) {
    if (!source) return;
    sm.set('speed', source.horizontalSpeed ?? 0);
    sm.set('isGrounded', !!source.isGrounded);
    if (source.jumpPressed) {
      source.jumpPressed = false;
      sm.trigger('jump');
    }
    if (source.attackPressed) {
      source.attackPressed = false;
      sm.trigger('attack');
    }
  }

  calcMoveSpeed() {
    const spd = this.sm.get('speed');
    return spd > 5.5 ? spd / 5.5 : 1.0;
  }

  canCancelAttack(ctx) {
    return ctx.normalizedTime >= 0.9 || (ctx.normalizedTime >= 0.5 && this.sm.get('speed') > 0.5);
  }

  attackCancelCurve(t) {
    return Math.pow(t, 0.5);
  }

  onJumpEnter() { this.sm.emit('vfx_jump_dust'); }
  onHitboxOn()  { this.sm.emit('hitbox_on'); }
  onHitboxOff() { this.sm.emit('hitbox_off'); }
}
`;

test('VFS zero-modification loading, Duck Typing, BlendStack, RootMotion & Callstack', async () => {
  const vfs = new VirtualFileSystem();
  const mem = new MemoryFileSystem('test');
  mem.setFile('/Player_Child/PlayerChild.animSM.js', SAMPLE_ANIM_SM_SOURCE);
  vfs.mount('/', mem);

  const BlueprintClass = await loadAnimSMFromVFS(vfs, '/Player_Child/PlayerChild.animSM.js');
  assert.equal(typeof BlueprintClass, 'function');

  const gpu = createMockGPU();
  const res = new ResourceManager(gpu, { vfs });
  res.init();
  const scene = new Scene(gpu, { resources: res });
  await scene.init();

  const skel = res.registerSkeleton({
    label: 'PlayerSkel',
    parentIndices: [INVALID_ID, 0, 1, 0],
    restPos: new Float32Array(12),
    restRot: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]),
    restScale: new Float32Array(12).fill(1),
    inverseBindMatrices: new Float32Array(64),
    jointNames: ['Root', 'Spine', 'Hand_R', 'Leg_L'],
  });
  skel.nodeToJoint = new Map([[0, 0], [1, 1], [2, 2], [3, 3]]);

  const clips = {
    Wait_Normal: makeTestClip(0, 1.0, { rmSpeedZ: 0 }),
    Walk_Fwd: makeTestClip(1, 1.0, { rmSpeedZ: 2.0 }),
    Run_Fwd: makeTestClip(2, 1.0, { rmSpeedZ: 5.5 }),
    Jump_Up: makeTestClip(3, 0.5, { loop: false, rmSpeedZ: 0 }),
    Fall_Loop: makeTestClip(4, 1.0, { loop: true, rmSpeedZ: 0 }),
    Slash_01: makeTestClip(5, 1.0, { loop: false, rmSpeedZ: 0 }),
    Drink_Potion: makeTestClip(6, 1.0, { loop: true, rmSpeedZ: 0 }),
  };

  const slot = scene.allocSkinSlot(skel.boneCount);
  const { GPUAnimInstance } = await import('../src/scene/GPUAnimationSystem.js');
  const gpuInst = new GPUAnimInstance(scene.animations, {
    skeleton: skel,
    nodeId: scene.createNode({}),
    skinOffset: slot.offset,
    alignedBoneCount: slot.alignedCount,
    ownsSkinSlot: false,
  });

  const events = [];
  const sm = new AnimSM(BlueprintClass, gpuInst, {
    debugEnabled: true,
    clipResolver: (name) => clips[name] || null,
    onEvent: (ev) => events.push(ev),
  });

  assert.equal(sm.activeStateName, 'locomotion');
  // 校验 boneMask 仅包含 Spine(1) 与 Hand_R(2)
  const maskOffset = sm._boneMasks.get('upperBody');
  assert.ok(maskOffset !== INVALID_ID);
  assert.deepEqual(Array.from(res._boneMaskCpuMirror.slice(maskOffset, maskOffset + 4)), [0, 1, 1, 0]);

  // 1. 1D BlendSpace 中间速度混合 + Root Motion 同步
  const source = { horizontalSpeed: 3.75, isGrounded: true, jumpPressed: false, attackPressed: false };
  sm.bindSource(source);
  const rm = sm.update(0.05);
  assert.ok(rm.active);
  // 3.75 在 [2.0, 5.5] 中点 -> Walk(0.5) + Run(0.5) -> avg speed = 3.75 m/s -> 0.05s = 0.1875m
  assert.ok(Math.abs(rm.pos[2] - 0.1875) < 1e-3, `Expected ~0.1875, got ${rm.pos[2]}`);
  assert.equal(gpuInst._baseClipCount, 2);

  // 2. 触发 Attack + Notify 跨帧触发 + 参数 Diff Callstack
  source.attackPressed = true;
  sm.update(0.05);
  assert.equal(sm.activeStateName, 'attack_1');
  assert.equal(sm.get('attack'), false); // trigger 自动消费

  // 中途未淡出完成就被 Jump 打断（测试 BlendStack 多路不跳变）
  source.jumpPressed = true;
  sm.update(0.03);
  assert.equal(sm.activeStateName, 'jump_start');
  assert.ok(events.includes('vfx_jump_dust'));
  assert.ok(sm._blendStack.length >= 2);
  assert.ok(gpuInst._baseClipCount <= 4);

  // 检查 Callstack 记录与 Diff
  const stack = sm.getCallstack();
  assert.ok(stack.length >= 2);
  assert.equal(stack[0].to, 'jump_start');
  assert.equal(stack[0].from, 'attack_1');
  assert.equal(stack[0].condition, "Cond.triggered('jump')");

  // 3. 测试 Notify 触发（强制切入 attack_1 推进跨过 0.25 与 0.5）
  sm.forceState('attack_1', 0);
  sm.update(0.3);
  sm.update(0.3);
  assert.ok(events.includes('hitbox_on'));
  assert.ok(events.includes('hitbox_off'));

  // 4. 测试 Layered Montage + FullBody Montage
  let montageEnded = false;
  sm.playMontage('Drink_Potion', { slot: 'upperBody', mask: 'upperBody', fadeIn: 0.05, fadeOut: 0.1 });
  sm.update(0.1);
  assert.ok(gpuInst.layerClip === clips.Drink_Potion);
  assert.ok(gpuInst.layerWeight > 0.9);
  assert.equal(gpuInst.layerMaskOffset, maskOffset);

  sm.playMontage('Jump_Up', {
    slot: 'fullBody',
    fadeIn: 0.05,
    fadeOut: 0.1,
    onEnd: (interrupted) => { montageEnded = !interrupted; },
  });
  for (let i = 0; i < 12; i++) sm.update(0.05);
  assert.equal(montageEnded, true);
  assert.equal(sm._fullBodyMontage, null);

  // 5. 测试断点自动暂停 & HotReload 参数保留
  let bpHit = null;
  sm.onBreakpointHit = (entry) => { bpHit = entry; };
  sm.setBreakpoint('fall', true);
  sm.forceState('fall', 0);
  assert.equal(sm.paused, true);
  assert.equal(bpHit?.to, 'fall');

  sm.set('speed', 6.2, true);
  sm.hotReload(BlueprintClass);
  assert.equal(sm.get('speed'), 6.2);
  assert.equal(sm.activeStateName, 'fall');
});

test('AnimSMValidator catches invalid references and unreachable states', () => {
  const badScript = {
    entry: 'missing_entry',
    states: {
      idle: { clip: 'UnknownClip', onEnter: 'missingMethod' },
      orphan: { clip: 'Wait_Normal' },
    },
    transitions: [
      { from: 'idle', to: 'nonexistent', when: 'missingCond' },
    ],
  };

  const res = validateAnimSM(badScript, {
    clipNames: ['Wait_Normal'],
  });
  assert.equal(res.valid, false);
  assert.ok(res.errors.some((e) => e.includes('missing_entry')));
  assert.ok(res.errors.some((e) => e.includes('UnknownClip')));
  assert.ok(res.errors.some((e) => e.includes('missingMethod')));
  assert.ok(res.errors.some((e) => e.includes('nonexistent')));
  assert.ok(res.errors.some((e) => e.includes('missingCond')));
});

test('ClipCatalog exports skeleton bones and clip metadata for AI context', () => {
  const catalog = exportClipCatalog({
    path: '/Player_Child/Player_Child.glb',
    skeletons: [{ boneCount: 2, jointNames: ['Root', 'Spine'] }],
    animations: [
      { name: 'Wait_Normal', duration: 1.5, extras: { rootMotion: { enabled: false } } },
      { name: 'Walk_Fwd', duration: 0.85, extras: { rootMotion: { enabled: true, mode: 'XZ_ONLY' } } },
    ],
    allAnimationNames: ['Wait_Normal', 'Walk_Fwd', 'Slash_01'],
  });

  assert.equal(catalog.skeletonPath, '/Player_Child/Player_Child.glb');
  assert.deepEqual(catalog.bones, ['Root', 'Spine']);
  assert.equal(catalog.clips.length, 3);
  assert.equal(catalog.clips[1].rootMotion, 'XZ_ONLY');
  assert.equal(catalog.clips[2].external, true);
});

test('AnimSM supports startOffset, Sync.marker, Speed Matching, and Start/Stop Distance Matching', () => {
  function makeCurveClip(clipId, duration, distFn, { loop = false } = {}) {
    const frameCount = 31;
    const pos = new Float32Array(frameCount * 3);
    const rot = new Float32Array(frameCount * 4);
    const cumDist = new Float32Array(frameCount);
    for (let f = 0; f < frameCount; f++) {
      const t = (f / (frameCount - 1)) * duration;
      const z = distFn(t);
      pos[f * 3 + 2] = z;
      rot[f * 4 + 3] = 1;
      cumDist[f] = f === 0 ? 0 : cumDist[f - 1] + Math.abs(z - pos[(f - 1) * 3 + 2]);
    }
    const totalDist = cumDist[frameCount - 1];
    return {
      clipId,
      duration,
      loop,
      rootMotionTrack: {
        usage: 'MATCH_SPEED',
        mode: 'XZ_ONLY',
        useGravity: true,
        sampleRate: 30,
        frameCount,
        duration,
        refSpeed: totalDist / duration,
        totalDist,
        cumDist,
        pos,
        rot,
      },
    };
  }

  // Run: 匀速 4.0 m/s (1.0s -> 4.0m)
  // Start: 加速曲线 2.0 * t^2 (1.0s -> 2.0m)
  // Stop: 减速曲线 2.0 * (1 - (1 - t)^2) (1.0s -> 2.0m)
  const clips = {
    Wait: { clipId: 0, duration: 1.0, loop: true, rootMotionTrack: null },
    Run: makeCurveClip(1, 1.0, (t) => 4.0 * t, { loop: true }),
    Start: makeCurveClip(2, 1.0, (t) => 2.0 * t * t, { loop: false }),
    StopL: makeCurveClip(3, 1.0, (t) => 2.0 * (1 - (1 - t) * (1 - t)), { loop: false }),
    StopR: makeCurveClip(4, 1.0, (t) => 2.0 * (1 - (1 - t) * (1 - t)), { loop: false }),
  };

  class LocoSM {
    static meta = {
      syncMarkers: ['foot_l', 'foot_r'],
    };
    params = {
      speed: { type: 'float', value: 0, min: 0, max: 10 },
      hasInput: { type: 'bool', value: false },
      groundDecel: { type: 'float', value: 10.0, min: 1, max: 100 },
    };
    entry = 'loco';
    states = {
      loco: {
        type: 'blend1d',
        param: 'speed',
        samples: [[0.0, 'Wait'], [4.0, 'Run']],
        speedMatch: { param: 'speed', minRate: 0.5, maxRate: 2.0, minSpeed: 0.05 },
      },
      start: {
        clip: 'Start',
        loop: false,
        distanceMatch: { mode: 'start', speedParam: 'speed', minRate: 0.5, maxRate: 2.0 },
      },
      stop_l: {
        clip: 'StopL',
        loop: false,
        distanceMatch: { mode: 'stop', speedParam: 'speed', decelParam: 'groundDecel', maxRate: 2.0, settleRate: 1.0 },
      },
      stop_r: {
        clip: 'StopR',
        loop: false,
        distanceMatch: { mode: 'stop', speedParam: 'speed', decelParam: 'groundDecel', maxRate: 2.0, settleRate: 1.0 },
      },
    };
    syncMarkers = {
      Run: [{ at: 0.0, name: 'foot_l' }, { at: 0.5, name: 'foot_r' }],
      Start: [{ at: 0.0, name: 'foot_l' }, { at: 0.6, name: 'foot_r' }],
    };
    constructor({ Cond, Sync }) {
      this.transitions = [
        { from: 'loco', to: 'start', when: Cond.and(Cond.isTrue('hasInput'), Cond.lt('speed', 0.3)), duration: 0 },
        { from: 'start', to: 'loco', when: Cond.gte('speed', 4.0), duration: 0, sync: Sync.marker },
        { from: 'loco', to: 'stop_l', when: Cond.and(Cond.isFalse('hasInput'), Cond.gt('speed', 1.0), Cond.marker(0)), duration: 0 },
        { from: 'loco', to: 'stop_r', when: Cond.and(Cond.isFalse('hasInput'), Cond.gt('speed', 1.0), Cond.marker(1)), duration: 0 },
      ];
    }
  }

  const sm = new AnimSM(LocoSM, null, {
    validate: true,
    clipResolver: (name) => clips[name] || null,
  });

  // 1. 起步 Start Distance Matching
  sm.set('hasInput', true);
  sm.set('speed', 0.2);
  sm.update(0.1);
  assert.equal(sm.activeStateName, 'start');
  const tAfterStart1 = sm._blendStack[0].time;
  assert.ok(tAfterStart1 >= 0.05 && tAfterStart1 <= 0.2, `Start DM time clamped properly: ${tAfterStart1}`);

  // 推进到 Start 的 foot_r 区间（t >= 0.6）再切回 loco，验证 Sync.marker 对齐到 Run 的 foot_r (>= 0.5)
  sm._blendStack[0].time = 0.7;
  sm.set('speed', 6.0);
  sm.update(0.1);
  assert.equal(sm.activeStateName, 'loco');
  // 2. Speed Matching: speed=6.0 / refSpeed=4.0 = 1.5x
  assert.ok(Math.abs(sm._blendStack[0].playRate - 1.5) < 1e-3, `Expected playRate 1.5, got ${sm._blendStack[0].playRate}`);
  assert.ok(sm._blendStack[0].time >= 0.5, `Expected Sync.marker to land in foot_r phase (>=0.5), got ${sm._blendStack[0].time}`);

  // 3. 此时在 foot_r 阶段松键停步 -> 选中 stop_r，且 Stop Distance Matching 按 v^2 / 2a 自动计算初始 startOffset
  // speed = 3.1623, decel = 10 -> remDist = 10 / 20 = 0.5m (totalDist=2.0m -> targetDist=1.5m -> t=0.5s)
  sm._blendStack[0].time = 0.6; // foot_r
  sm.set('speed', Math.sqrt(10.0));
  sm.set('hasInput', false);
  sm.update(0.05);
  assert.equal(sm.activeStateName, 'stop_r');
  assert.ok(sm._blendStack[0].time >= 0.45, `Expected Stop DM startOffset near 0.5s, got ${sm._blendStack[0].time}`);

  // 4. 速度归零后应走 settleRate (1.0x) 继续播完，不出现 0/0 定格
  const tBeforeSettle = sm._blendStack[0].time;
  sm.set('speed', 0);
  sm.update(0.1);
  assert.ok(sm._blendStack[0].time > tBeforeSettle + 0.05, 'Stop animation should settle at 1.0x when speed hits 0');
  assert.equal(sm._blendStack[0].playRate, 1.0);
});

test('AnimSM supports selector states (clip name or index) and dynamic transition.to', () => {
  const applied = [];
  const gpuMock = {
    applyBlendPlan(plan) {
      applied.push({
        count: plan.baseCount,
        clip0: plan.baseClips[0]?.label || null,
        weight0: plan.baseWeights[0],
      });
      return null;
    },
  };

  const clips = {
    Wait: { clipId: 0, label: 'Wait', duration: 1.0, loop: true },
    Walk: { clipId: 1, label: 'Walk', duration: 1.0, loop: true },
    Run: { clipId: 2, label: 'Run', duration: 0.8, loop: true },
    StopA: { clipId: 3, label: 'StopA', duration: 0.4, loop: false },
    StopB: { clipId: 4, label: 'StopB', duration: 0.5, loop: false },
    StopC: { clipId: 5, label: 'StopC', duration: 0.6, loop: false },
  };

  class SelectorAndDynamicToSM {
    params = {
      tier: { type: 'string', value: 'walk' },
      stopBucket: { type: 'int', value: 0 },
      moving: { type: 'bool', value: false },
      useNameSelect: { type: 'bool', value: false },
    };
    entry = 'idle';
    states = {
      idle: { clip: 'Wait', loop: true },
      move_walk: { clip: 'Walk', loop: true, tags: ['move'] },
      move_run: { clip: 'Run', loop: true, tags: ['move'] },
      stop: {
        type: 'selector',
        clips: ['StopA', 'StopB', 'StopC'],
        select: 'pickStopClip',
        loop: false,
      },
    };
    constructor({ Cond }) {
      this.transitions = [
        { from: 'idle', to: (ctx) => `move_${ctx.get('tier')}`, when: Cond.isTrue('moving'), duration: 0 },
        { fromTag: 'move', to: (ctx) => `move_${ctx.get('tier')}`, when: Cond.isTrue('moving'), duration: 0 },
        { fromTag: 'move', to: 'stop', when: Cond.isFalse('moving'), duration: 0 },
        { from: 'stop', to: 'idle', when: Cond.exitTime(0.95), duration: 0 },
      ];
    }
    pickStopClip(ctx) {
      if (ctx.get('useNameSelect')) return 'StopC';
      return ctx.get('stopBucket');
    }
  }

  const sm = new AnimSM(SelectorAndDynamicToSM, gpuMock, {
    validate: true,
    clipResolver: (name) => clips[name] || null,
  });

  // 1. Dynamic to: idle -> move_run
  sm.set('tier', 'run');
  sm.set('moving', true);
  sm.update(0.05);
  assert.equal(sm.activeStateName, 'move_run');
  assert.equal(applied[applied.length - 1].clip0, 'Run');

  // 2. Dynamic to same state does not self-transition when allowSelf is false
  const prevTime = sm._blendStack[0].time;
  sm.update(0.05);
  assert.equal(sm.activeStateName, 'move_run');
  assert.ok(sm._blendStack[0].time > prevTime);

  // 3. Dynamic to: move_run -> move_walk
  sm.set('tier', 'walk');
  sm.update(0.05);
  assert.equal(sm.activeStateName, 'move_walk');
  assert.equal(applied[applied.length - 1].clip0, 'Walk');

  // 4. Selector state picking by index (1 -> StopB, duration 0.5)
  sm.set('stopBucket', 1);
  sm.set('moving', false);
  sm.update(0.05);
  assert.equal(sm.activeStateName, 'stop');
  assert.equal(sm._blendStack[0].selectedClipName, 'StopB');
  assert.equal(sm._blendStack[0].duration, 0.5);
  assert.equal(applied[applied.length - 1].clip0, 'StopB');

  // 5. Return to idle, move, then selector picking by clip name ('StopC', duration 0.6)
  sm.update(0.5);
  sm.update(0.02);
  assert.equal(sm.activeStateName, 'idle');
  sm.set('moving', true);
  sm.update(0.05);
  sm.set('useNameSelect', true);
  sm.set('moving', false);
  sm.update(0.05);
  assert.equal(sm.activeStateName, 'stop');
  assert.equal(sm._blendStack[0].selectedClipName, 'StopC');
  assert.equal(sm._blendStack[0].duration, 0.6);
  assert.equal(applied[applied.length - 1].clip0, 'StopC');
});

test('AnimSM compiles per-blueprint meta.syncMarkers into O(1) integer IDs while keeping UI names', () => {
  const M_FOOT_L = 0;
  const M_FOOT_R = 1;

  const clips = {
    LandL: { clipId: 0, label: 'LandL', duration: 0.2, loop: false, syncMarkers: [{ at: 0.8, name: 'foot_l' }] },
    Run: { clipId: 1, label: 'Run', duration: 1.0, loop: true, syncMarkers: [{ at: 0.36, name: 'foot_l' }, { at: 0.87, name: 'foot_r' }] },
  };

  class IntMarkerSM {
    static meta = {
      syncMarkers: ['foot_l', 'foot_r'],
    };
    params = { go: { type: 'bool', value: false } };
    entry = 'land';
    states = {
      land: { clip: 'LandL', loop: false },
      run: { clip: 'Run', loop: true },
    };
    constructor({ Cond, Sync }) {
      this.transitions = [
        { from: 'land', to: 'run', when: Cond.and(Cond.isTrue('go'), Cond.marker(M_FOOT_L)), duration: 0, sync: Sync.marker },
      ];
    }
  }

  const sm = new AnimSM(IntMarkerSM, null, {
    validate: true,
    clipResolver: (name) => clips[name] || null,
  });

  // Compiled Int8Array indexById tables exist directly on states
  assert.equal(sm._states.get('run').markerTable.indexById[M_FOOT_L], 0);
  assert.equal(sm._states.get('run').markerTable.indexById[M_FOOT_R], 1);

  // Advance LandL past 0.8 -> activeMarkerId === 0, UI snapshot shows 'foot_l'
  sm.update(0.18);
  assert.equal(sm._ctx.activeMarkerId, M_FOOT_L);
  assert.equal(sm.getDebugSnapshot().stack[0].marker, 'foot_l');

  // Trigger transition via integer Cond.marker(0) + O(1) Sync.marker -> lands near Run's foot_l (0.36+)
  sm.set('go', true);
  sm.update(0.01);
  assert.equal(sm.activeStateName, 'run');
  assert.ok(sm._blendStack[0].time >= 0.36 && sm._blendStack[0].time <= 0.48, `got ${sm._blendStack[0].time}`);
});

test('AnimSM isolates top driveYaw/driveVelocity root motion from fading-out states (prevents 90-deg turn dilution)', () => {
  const clips = {
    RunStop: { label: 'RunStop', duration: 0.4, loop: false },
    Idle: { label: 'Idle', duration: 1.0, loop: true },
    TurnL90: { label: 'TurnL90', duration: 0.2, loop: false },
  };
  let lastPlan = null;
  const mockGpuAnim = {
    applyBlendPlan(plan) {
      lastPlan = {
        baseCount: plan.baseCount,
        labels: Array.from({ length: plan.baseCount }, (_, i) => plan.baseClips[i]?.label),
        baseWeights: Array.from(plan.baseWeights.slice(0, plan.baseCount)),
        baseRMWeights: Array.from(plan.baseRMWeights.slice(0, plan.baseCount)),
      };
      return { active: true, yaw: 0, mode: 'XZ_YAW', useGravity: true };
    },
  };

  class TurnIsolationSM {
    params = {
      goIdle: { type: 'bool', value: false },
      turnL: { type: 'bool', value: false },
    };
    entry = 'run_stop';
    states = {
      run_stop: { clip: 'RunStop', loop: false },
      idle: { clip: 'Idle', loop: true },
      start_turn: { clip: 'TurnL90', loop: false, driveYaw: true, driveVelocity: true },
    };
    constructor({ Cond }) {
      this.transitions = [
        { from: 'run_stop', to: 'idle', when: Cond.isTrue('goIdle'), duration: 0.26 },
        { from: 'idle', to: 'start_turn', when: Cond.isTrue('turnL'), duration: 0.08 },
      ];
    }
  }

  const sm = new AnimSM(TurnIsolationSM, mockGpuAnim, {
    validate: true,
    clipResolver: (name) => clips[name] || null,
  });

  // run_stop -> idle (0.26s 淡出进行中)
  sm.set('goIdle', true);
  sm.update(0.05);
  assert.equal(sm.activeStateName, 'idle');

  // 立刻按 90° 转向：idle -> start_turn (0.08s 淡入)，此时 run_stop 仍在 _blendStack 中淡出
  sm.set('turnL', true);
  sm.update(0.03);
  assert.equal(sm.activeStateName, 'start_turn');
  assert.ok(lastPlan);

  const stopIdx = lastPlan.labels.indexOf('RunStop');
  const turnIdx = lastPlan.labels.indexOf('TurnL90');
  assert.ok(stopIdx !== -1, 'RunStop should still be fading out for smooth pose blend');
  assert.ok(turnIdx !== -1, 'TurnL90 should be active in blend plan');
  assert.ok(lastPlan.baseWeights[stopIdx] > 0.05, 'RunStop keeps pose weight');
  assert.equal(lastPlan.baseRMWeights[stopIdx], 0, 'Fading-out RunStop must NOT dilute TurnL90 root motion');
  assert.ok(lastPlan.baseRMWeights[turnIdx] > 0, 'TurnL90 exclusively drives root motion');
});

function approx(actual, expected, eps = 1e-4, msg = '') {
  assert.ok(Math.abs(actual - expected) <= eps, `${msg} expected ${expected}, got ${actual}`);
}

test('normalizeHoldEvents and isHoldEventActive handle normal and wrap-around intervals', () => {
  const events = normalizeHoldEvents([
    { type: 'FloorContact', foot: 'l', start: 0.1, end: 0.5 },
    { type: 'FloorContact', foot: 'R', start: 0.85, end: 0.15 },
    { type: '  ', start: 0, end: 1 },
  ]);
  assert.equal(events.length, 2);
  assert.equal(events[0].foot, 'L');
  assert.equal(isHoldEventActive(events, 0.25, 'FloorContact', 'L'), true);
  assert.equal(isHoldEventActive(events, 0.6, 'FloorContact', 'L'), false);
  assert.equal(isHoldEventActive(events, 0.9, 'FloorContact', 'R'), true);
  assert.equal(isHoldEventActive(events, 0.05, 'FloorContact', 'R'), true);
  assert.equal(isHoldEventActive(events, 0.5, 'FloorContact', 'R'), false);
});

test('AnimSM decouples pose weights from baseRMWeights when ignoreRootMotion is set', () => {
  const clips = {
    Move_Run: {
      clipId: 1, label: 'Move_Run', duration: 1.0, loop: true, ignoreRootMotion: false,
      holdEvents: [{ type: 'FloorContact', foot: 'L', start: 0.1, end: 0.4 }],
      rootMotionTrack: { mode: 'XZ_ONLY', rootBoneIndex: 0, useGravity: true, frameCount: 2, duration: 1.0, refSpeed: 2.7, pos: new Float32Array([0, 0, 0, 0, 0, 2.7]), rot: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1]) },
    },
    Move_Run_Curve_L180: {
      clipId: 2, label: 'Move_Run_Curve_L180', duration: 1.0, loop: true, ignoreRootMotion: true,
      rootMotionTrack: null,
    },
  };

  let capturedPlan = null;
  const fakeGpuAnim = {
    rootMotionMode: 'XZ_ONLY',
    applyBlendPlan(plan) {
      capturedPlan = {
        baseCount: plan.baseCount,
        names: Array.from({ length: plan.baseCount }, (_, i) => plan.baseClips[i].label),
        poseW: Array.from(plan.baseWeights.slice(0, plan.baseCount)),
        rmW: Array.from(plan.baseRMWeights.slice(0, plan.baseCount)),
      };
      return { pos: [0, 0, 0], rot: [0, 0, 0, 1], yaw: 0, active: false };
    },
  };

  class CurveTestSM {
    params = { steer: { type: 'float', value: 0.5, min: 0, max: 1 } };
    entry = 'run';
    states = {
      run: {
        type: 'blend1d',
        param: 'steer',
        samples: [
          { value: 0.0, clip: 'Move_Run' },
          { value: 1.0, clip: 'Move_Run_Curve_L180', ignoreRootMotion: true },
        ],
        loop: true,
      },
    };
  }

  const sm = new AnimSM(CurveTestSM, fakeGpuAnim, {
    validate: false,
    clipResolver: (name) => clips[name] || null,
  });

  sm.update(0.2);
  assert.ok(capturedPlan);
  assert.equal(capturedPlan.baseCount, 2);
  approx(capturedPlan.poseW[0], 0.5, 1e-4, 'base pose weight');
  approx(capturedPlan.poseW[1], 0.5, 1e-4, 'curve pose weight');
  approx(capturedPlan.rmW[0], 0.5, 1e-4, 'base RM weight');
  approx(capturedPlan.rmW[1], 0.0, 1e-4, 'curve RM weight must be masked out');

  sm.set('steer', 0.0);
  assert.equal(sm.queryHoldEvent('FloorContact', 'L'), true);
  assert.equal(sm.queryHoldEvent('FloorContact', 'R'), false);
});

test('FootIK solves two-bone IK, lowers waist offset, and locks/releases feet', () => {
  const hip = [0, 1.0, 0];
  const knee = [0, 0.55, 0];
  const ankle = [0, 0.1, 0];
  const target = [0, 0.25, 0.15];
  const pole = [0, 0, 1];

  const { knee: outK, ankle: outA, upperLen, lowerLen } = solveTwoBoneIK(hip, knee, ankle, target, pole);
  const actualUpper = Math.hypot(outK[0] - hip[0], outK[1] - hip[1], outK[2] - hip[2]);
  const actualLower = Math.hypot(outA[0] - outK[0], outA[1] - outK[1], outA[2] - outK[2]);

  approx(actualUpper, upperLen, 1e-3, 'upper leg length');
  approx(actualLower, lowerLen, 1e-3, 'lower leg length');
  approx(outA[0], target[0], 1e-3, 'ankle X');
  approx(outA[1], target[1], 1e-3, 'ankle Y');
  approx(outA[2], target[2], 1e-3, 'ankle Z');
  assert.ok(outK[2] > target[2] * 0.5, 'knee should bend forward along poleVec');

  approx(computeWaistOffset(0.0, -0.25, 0.0), -0.25, 1e-4);
  approx(computeWaistOffset(0.0, -1.2, 0.0, 0.5), -0.5, 1e-4);

  const ctrl = new FootLockController({ limitRange: 0.2, transitionSec: 0.1, maxRotDiffDeg: 40 });
  const r1 = ctrl.updateFoot('L', true, [1, 0, 0], 0, 0.05);
  assert.equal(r1.locked, true);
  approx(r1.weight, 0.5, 1e-4);

  const r2 = ctrl.updateFoot('L', true, [1.05, 0, 0], 0.1, 0.05);
  assert.equal(r2.locked, true);
  approx(r2.weight, 1.0, 1e-4);
  approx(r2.outPos[0], 1.0, 1e-4, 'foot X stays locked at 1.0');

  const r3 = ctrl.updateFoot('L', true, [1.35, 0, 0], 0.1, 0.05);
  assert.equal(r3.locked, false);
  approx(r3.weight, 0.5, 1e-4);

  ctrl.updateFoot('R', true, [0, 0, 0], 0, 0.1);
  const r4 = ctrl.updateFoot('R', true, [0, 0, 0], (50 * Math.PI) / 180, 0.05);
  assert.equal(r4.locked, false);
});
