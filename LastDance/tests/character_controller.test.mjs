import test from 'node:test';
import assert from 'node:assert/strict';

import { PlayerInput } from '../src/input/PlayerInput.js';
import { FollowCameraController } from '../src/scene/FollowCameraController.js';
import { CharacterController } from '../src/scene/CharacterController.js';
import { PhysicsSync } from '../src/scene/PhysicsSync.js';
import { LevelPageAllocator, INVALID_ID } from '../src/scene/LevelPageAllocator.js';
import * as crashcat from '../../shared/thirdparty/crashcat.js';

crashcat.registerAll();

function createMockScene() {
  const allocator = new LevelPageAllocator(2);
  const maxNodes = 2 * 64;
  const localPos = new Float32Array(maxNodes * 3);
  const localRot = new Float32Array(maxNodes * 4);
  const localScale = new Float32Array(maxNodes * 3);
  return {
    allocator,
    localPos,
    localRot,
    localScale,
    createNode({ pos = [0, 0, 0], rot = [0, 0, 0, 1], scale = [1, 1, 1] } = {}) {
      const id = allocator.allocNode(INVALID_ID);
      localPos.set(pos, id * 3);
      localRot.set(rot, id * 4);
      localScale.set(scale, id * 3);
      return id;
    },
    setLocalTransform(nodeId, { pos, rot, scale }) {
      if (!allocator.active[nodeId]) return;
      if (pos) localPos.set(pos, nodeId * 3);
      if (rot) localRot.set(rot, nodeId * 4);
      if (scale) localScale.set(scale, nodeId * 3);
    },
  };
}

function createFlatPhysics(scene) {
  const settings = crashcat.createWorldSettings();
  const bpMoving = crashcat.addBroadphaseLayer(settings);
  const bpStatic = crashcat.addBroadphaseLayer(settings);
  const objMoving = crashcat.addObjectLayer(settings, bpMoving);
  const objStatic = crashcat.addObjectLayer(settings, bpStatic);
  crashcat.enableCollision(settings, objMoving, objStatic);
  settings.gravity = [0, -22, 0];
  const world = crashcat.createWorld(settings);
  crashcat.rigidBody.create(world, {
    shape: crashcat.box.create({ halfExtents: [50, 0.5, 50] }),
    objectLayer: objStatic,
    motionType: crashcat.MotionType.STATIC,
    position: [0, -0.5, 0],
  });
  const sync = new PhysicsSync(scene, world);
  return { crashcat, world, sync, objMoving, objStatic };
}

test('PlayerInput normalizes diagonal movement and consumes one-shot triggers', () => {
  const inp = new PlayerInput();
  inp._keys.add('KeyW');
  inp._keys.add('KeyD');
  inp._keys.add('ShiftLeft');
  inp._jumpQueued = true;
  inp._lookDeltaX = 0.25;

  const s1 = inp.sample();
  assert.ok(Math.abs(Math.hypot(s1.moveX, s1.moveY) - 1) < 1e-6);
  assert.equal(s1.stickLength, 1);
  assert.equal(s1.sprint, true);
  assert.equal(s1.jump, true);
  assert.equal(s1.lookDeltaX, 0.25);

  const s2 = inp.sample();
  assert.equal(s2.jump, false);
  assert.equal(s2.lookDeltaX, 0);
});

test('FollowCameraController projects input to world XZ and clamps pitch/distance', () => {
  const camCtrl = new FollowCameraController({ yaw: 0, pitch: 0.35, distance: 9 });
  const dir = camCtrl.inputToWorldDir(0, 1);
  assert.ok(Math.abs(dir[0]) < 1e-6);
  assert.ok(Math.abs(dir[1] - (-1)) < 1e-6);

  camCtrl.applyLook(0, 100, -100);
  assert.equal(camCtrl.pitch, camCtrl.maxPitch);
  assert.equal(camCtrl.distance, camCtrl.minDistance);
});

test('CharacterController keeps full speed during 90-deg ground turn without sideways drift', () => {
  const scene = createMockScene();
  const physics = createFlatPhysics(scene);
  const nodeId = scene.createNode({ pos: [0, 0.05, 0] });
  const cc = new CharacterController({
    scene,
    nodeId,
    physics,
    spawnPos: [0, 0.05, 0],
    config: { runSpeed: 5.4, groundAccel: 20, turnRate: 10 },
  });

  // 1. 先沿 +Z 加速到满速（同时稳定落地）
  for (let i = 0; i < 40; i++) {
    cc.step({ moveDir: [0, 1], stickLength: 1 }, 1 / 60);
  }
  assert.equal(cc.isOnGround(), true);
  const speedBeforeTurn = Math.hypot(cc.velX, cc.velZ);
  assert.ok(Math.abs(speedBeforeTurn - 5.4) < 0.05, `expected ~5.4, got ${speedBeforeTurn}`);

  // 2. 突然 90° 转向 +X：每帧速率保持 5.4 不掉速，且速度方向严格对齐 facingYaw
  for (let i = 0; i < 20; i++) {
    cc.step({ moveDir: [1, 0], stickLength: 1 }, 1 / 60);
    const spd = Math.hypot(cc.velX, cc.velZ);
    assert.ok(Math.abs(spd - 5.4) < 0.05, `frame ${i}: speed dropped to ${spd}`);
    const dot = (cc.velX / spd) * Math.sin(cc.facingYaw) + (cc.velZ / spd) * Math.cos(cc.facingYaw);
    assert.ok(dot > 0.999, `frame ${i}: velocity drifted from facingYaw (dot=${dot})`);
  }

  // 3. teleport 复位位置并清零速度
  cc.teleport([0, 0.05, 6]);
  assert.equal(cc.velX, 0);
  assert.equal(cc.velZ, 0);
  assert.ok(Math.abs(cc.getPosition()[2] - 6) < 1e-4);
  cc.dispose();
});
