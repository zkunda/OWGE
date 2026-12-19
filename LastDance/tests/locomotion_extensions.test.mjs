import test from 'node:test';
import assert from 'node:assert/strict';

import { normalizeHoldEvents, isHoldEventActive } from '../src/resource/AnimationResourceStore.js';
import { solveTwoBoneIK, computeWaistOffset, FootLockController } from '../src/anim/FootIK.js';
import { AnimSM } from '../src/anim/AnimSM.js';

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
  // Wrap-around interval [0.85, 0.15]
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

  // Query HoldEvent at t=0.2 (inside [0.1, 0.4] for L)
  sm.set('steer', 0.0);
  assert.equal(sm.queryHoldEvent('FloorContact', 'L'), true);
  assert.equal(sm.queryHoldEvent('FloorContact', 'R'), false);
});

test('solveTwoBoneIK preserves bone lengths and reaches target within range', () => {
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
});

test('computeWaistOffset lowers pelvis to lowest foot ground contact', () => {
  approx(computeWaistOffset(0.0, -0.25, 0.0), -0.25, 1e-4);
  approx(computeWaistOffset(0.0, -1.2, 0.0, 0.5), -0.5, 1e-4);
});

test('FootLockController locks on contact and releases on limitRange or yaw exceeded', () => {
  const ctrl = new FootLockController({ limitRange: 0.2, transitionSec: 0.1, maxRotDiffDeg: 40 });
  const r1 = ctrl.updateFoot('L', true, [1, 0, 0], 0, 0.05);
  assert.equal(r1.locked, true);
  approx(r1.weight, 0.5, 1e-4);

  const r2 = ctrl.updateFoot('L', true, [1.05, 0, 0], 0.1, 0.05);
  assert.equal(r2.locked, true);
  approx(r2.weight, 1.0, 1e-4);
  approx(r2.outPos[0], 1.0, 1e-4, 'foot X stays locked at 1.0');

  // Exceed limitRange (0.35 > 0.2) -> unlock
  const r3 = ctrl.updateFoot('L', true, [1.35, 0, 0], 0.1, 0.05);
  assert.equal(r3.locked, false);
  approx(r3.weight, 0.5, 1e-4);

  // Re-lock and exceed maxRotDiffDeg (50° > 40°) -> unlock
  ctrl.updateFoot('R', true, [0, 0, 0], 0, 0.1);
  const r4 = ctrl.updateFoot('R', true, [0, 0, 0], (50 * Math.PI) / 180, 0.05);
  assert.equal(r4.locked, false);
});
