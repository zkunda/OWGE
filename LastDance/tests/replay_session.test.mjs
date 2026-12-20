import test from 'node:test';
import assert from 'node:assert/strict';

import { AnimRecorder, ReplayController } from '../Editor/Core/ReplaySession.js';
import { OrbitCameraController } from '../Editor/Core/OrbitCameraController.js';
import { StandaloneFramework } from '../src/framework/StandaloneFramework.js';
import { PhysicsDebugDraw } from '../src/scene/PhysicsDebugDraw.js';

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

function createMockEventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = listeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
  };
}

test('OrbitCameraController.setLookAt matches PIE camera eye and forward orientation', () => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  globalThis.window = createMockEventTarget();
  globalThis.document = { activeElement: null };

  try {
    const ctrl = new OrbitCameraController(createMockEventTarget(), {
      yaw: 0.65,
      pitch: -0.32,
      distance: 8.5,
      target: [0, 1.0, 0],
    });

    const cases = [
      { pos: [0, 0.05, 6], camYaw: 0, camPitch: 0.35, dist: 9 },
      { pos: [4.2, 1.0, -3.5], camYaw: 1.25, camPitch: 0.42, dist: 7.5 },
      { pos: [-8, 0.05, 12], camYaw: -2.1, camPitch: 0.15, dist: 11 },
    ];

    for (const c of cases) {
      const cosP = Math.cos(c.camPitch);
      const ty = c.pos[1] + 1.1;
      const eye = [
        c.pos[0] + c.dist * cosP * Math.sin(c.camYaw),
        ty + c.dist * Math.sin(c.camPitch),
        c.pos[2] + c.dist * cosP * Math.cos(c.camYaw),
      ];
      const target = [c.pos[0], ty, c.pos[2]];

      ctrl.setLookAt(eye, target);
      approx(ctrl.position[0], eye[0], 1e-4, 'eye x');
      approx(ctrl.position[1], eye[1], 1e-4, 'eye y');
      approx(ctrl.position[2], eye[2], 1e-4, 'eye z');

      const [fx, fy, fz] = ctrl._getForward();
      const expectedFx = (target[0] - eye[0]) / c.dist;
      const expectedFy = (target[1] - eye[1]) / c.dist;
      const expectedFz = (target[2] - eye[2]) / c.dist;
      approx(fx, expectedFx, 1e-4, 'forward x');
      approx(fy, expectedFy, 1e-4, 'forward y');
      approx(fz, expectedFz, 1e-4, 'forward z');

      ctrl.update(16 / 9, 0);
      approx(ctrl.camera.eyePos[0], eye[0], 1e-4, 'camera eye x');
      approx(ctrl.camera.eyePos[1], eye[1], 1e-4, 'camera eye y');
      approx(ctrl.camera.eyePos[2], eye[2], 1e-4, 'camera eye z');
    }

    ctrl.dispose();
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
  }
});

test('StandaloneFramework.syncKccDebugFromPose updates capsule and arrow without mutating KCC', () => {
  const fw = new StandaloneFramework();
  let lastShapeCall = null;
  let lastLines = null;

  const physDbg = new PhysicsDebugDraw(null, null);
  physDbg.showCapsule = true;
  physDbg.capsuleLines = {
    setLines(verts, cols, numLines) {
      lastLines = { verts, cols, numLines };
    },
  };

  fw.loaded = {
    scene: { physicsDebugDraw: physDbg },
    physics: {
      crashcat: {
        debug: {
          shape(_shape, comPos, comQuat, opts) {
            lastShapeCall = {
              comPos: [...comPos],
              comQuat: [...comQuat],
              color: [...opts.color],
            };
            return {
              vertices: new Float32Array([0, 0, 0, 0, 1, 0]),
              colors: new Float32Array([0, 1, 0, 0, 1, 0]),
              numLines: 1,
            };
          },
        },
      },
    },
  };
  fw.playerController = {
    facingYaw: 0,
    character: {
      shape: {},
      position: [0, 0.05, 6],
      quaternion: [0, 0, 0, 1],
      shapeOffset: [0, 0.8, 0],
    },
  };

  // Yaw = +90 deg => forward is (+1, 0, 0)
  const yaw = Math.PI * 0.5;
  const rot = [0, Math.sin(yaw * 0.5), 0, Math.cos(yaw * 0.5)];
  fw.syncKccDebugFromPose([3.0, 2.0, -4.0], rot, false);

  assert.deepEqual(fw.character.position, [0, 0.05, 6], 'KCC position must stay untouched');
  approx(lastShapeCall.comPos[0], 3.0, 1e-5, 'com x');
  approx(lastShapeCall.comPos[1], 2.8, 1e-5, 'com y includes shapeOffset');
  approx(lastShapeCall.comPos[2], -4.0, 1e-5, 'com z');
  assert.deepEqual(lastShapeCall.color, [1.0, 0.78, 0.2], 'airborne color');

  // Arrow segment is appended after the 1 shape line (offset 6)
  assert.equal(lastLines.numLines, 2);
  approx(lastLines.verts[6], 3.0, 1e-5, 'arrow start x');
  approx(lastLines.verts[7], 2.9, 1e-5, 'arrow start y');
  approx(lastLines.verts[8], -4.0, 1e-5, 'arrow start z');
  approx(lastLines.verts[9], 3.95, 1e-4, 'arrow end x');
  approx(lastLines.verts[10], 2.9, 1e-5, 'arrow end y');
  approx(lastLines.verts[11], -4.0, 1e-4, 'arrow end z');
});
