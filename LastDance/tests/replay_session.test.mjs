import test from 'node:test';
import assert from 'node:assert/strict';

import { AnimRecorder, ReplayController } from '../Editor/Core/ReplaySession.js';

function approx(actual, expected, eps = 1e-4, msg = '') {
  assert.ok(Math.abs(actual - expected) <= eps, `${msg} expected ${expected}, got ${actual}`);
}

function makeFakeScene() {
  const localPos = new Float32Array([0, 0, 0, 2, 0, 0]);
  const localRot = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1]);
  const localScale = new Float32Array([1, 1, 1, 1, 1, 1]);
  const applied = [];

  const makeInst = (rootNodeId, label) => ({
    rootNodeId,
    disposed: false,
    _baseClipCount: 1,
    _baseClips: [{ label, loop: true }],
    _baseClipTimes: new Float32Array([0, 0, 0, 0]),
    _baseClipWeights: new Float32Array([1, 0, 0, 0]),
    layerClip: null,
    layerTime: 0,
    layerWeight: 0,
    layerMaskOffset: 0xFFFFFFFF,
    getRootMotionDelta() {
      return { active: true, mode: 'XZ_ONLY', yaw: 0.1, pos: [0, 0, 0.05] };
    },
    applyBlendPlan(plan, deltaSec) {
      applied.push({ rootNodeId, deltaSec, time: plan.baseTimes[0], clip: plan.baseClips[0]?.label });
    },
  });

  const instA = makeInst(0, 'Move_Run');
  const instB = makeInst(1, 'Wait');

  return {
    localPos,
    localRot,
    localScale,
    applied,
    animations: { instances: [instA, instB] },
    setLocalTransform(nodeId, { pos, rot, scale }) {
      if (pos) localPos.set(pos, nodeId * 3);
      if (rot) localRot.set(rot, nodeId * 4);
      if (scale) localScale.set(scale, nodeId * 3);
    },
  };
}

test('AnimRecorder captures all animated objects and AnimSM snapshots without camera', () => {
  const scene = makeFakeScene();
  const fakeSM = {
    activeStateName: 'locomotion',
    _params: new Map([
      ['speed', { value: 4.5 }],
      ['steer', { value: -0.3 }],
    ]),
  };
  const smMap = new Map([[0, fakeSM]]);

  const rec = new AnimRecorder();
  rec.start(scene, smMap);

  // Frame 0
  scene.localPos[0] = 1.0;
  scene.animations.instances[0]._baseClipTimes[0] = 0.2;
  rec.captureFrame(0.05);

  // Frame 1
  scene.localPos[0] = 2.5;
  scene.animations.instances[0]._baseClipTimes[0] = 0.4;
  fakeSM.activeStateName = 'brake_run_l';
  fakeSM._params.get('speed').value = 2.0;
  rec.captureFrame(0.05);

  const data = rec.stop();
  assert.equal(data.frameCount, 2);
  approx(data.durationSec, 0.1, 1e-5);
  assert.equal(data.frames[0].objects.length, 2);
  assert.equal(data.frames[0].camera, undefined);
  assert.equal(data.frames[0].objects[0].animSM.activeState, 'locomotion');
  assert.equal(data.frames[1].objects[0].animSM.activeState, 'brake_run_l');
  approx(data.frames[1].objects[0].animSM.params.speed, 2.0, 1e-5);

  // Scrubbing restores transforms and calls applyBlendPlan with deltaSec = 0
  const ctrl = new ReplayController(data);
  scene.applied.length = 0;
  ctrl.seekFrame(0);
  approx(scene.localPos[0], 1.0, 1e-5, 'node 0 pos restored to frame 0');
  assert.equal(scene.applied.length, 2);
  assert.equal(scene.applied[0].deltaSec, 0);
  approx(scene.applied[0].time, 0.2, 1e-5, 'clip time restored to frame 0');

  ctrl.step(1);
  assert.equal(ctrl.frameIndex, 1);
  approx(scene.localPos[0], 2.5, 1e-5, 'node 0 pos restored to frame 1');

  // Playback advances with speed multiplier and stops at last frame
  ctrl.seekFrame(0);
  ctrl.setSpeed(0.5);
  ctrl.play();
  assert.equal(ctrl.playing, true);
  ctrl.update(0.12); // 0.05 + 0.06 = 0.11 >= 0.10
  assert.equal(ctrl.frameIndex, 1);
  assert.equal(ctrl.playing, false);
});

test('AnimRecorder retains recorded clips until ReplayController.dispose()', () => {
  const retained = [];
  const released = [];
  const scene = makeFakeScene();
  scene.resources = {
    retainAnimationClip: (c) => retained.push(c.label),
    releaseAnimationClip: (c) => released.push(c.label),
  };
  const rec = new AnimRecorder();
  rec.start(scene);
  rec.captureFrame(0.016);
  rec.captureFrame(0.016);
  const data = rec.stop();
  assert.deepEqual(retained, ['Move_Run', 'Wait']);
  assert.deepEqual(released, []);

  const ctrl = new ReplayController(data);
  ctrl.dispose();
  assert.deepEqual(released, ['Move_Run', 'Wait']);
});
