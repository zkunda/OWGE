import test from 'node:test';
import assert from 'node:assert/strict';

import * as crashcat from '../../shared/thirdparty/crashcat.js';
import {
  PhysicsSync,
  computeNodeWorldTransform,
  extractMeshTriangles,
} from '../src/scene/PhysicsSync.js';
import { LevelPageAllocator, INVALID_ID } from '../src/scene/LevelPageAllocator.js';
import { Quat } from '../src/math/Math.js';

crashcat.registerAll();

function createMockScene(maxPages = 2) {
  const allocator = new LevelPageAllocator(maxPages);
  const maxNodes = maxPages * 64;
  const localPos = new Float32Array(maxNodes * 3);
  const localRot = new Float32Array(maxNodes * 4);
  const localScale = new Float32Array(maxNodes * 3);
  const dirtyNodes = new Set();

  return {
    allocator,
    localPos,
    localRot,
    localScale,
    dirtyNodes,
    createNode(parentId = INVALID_ID, { pos = [0, 0, 0], rot = [0, 0, 0, 1], scale = [1, 1, 1] } = {}) {
      const id = allocator.allocNode(parentId);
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
      dirtyNodes.add(nodeId);
    },
  };
}

function createTestWorld() {
  const settings = crashcat.createWorldSettings();
  const bpMoving = crashcat.addBroadphaseLayer(settings);
  const bpStatic = crashcat.addBroadphaseLayer(settings);
  const objMoving = crashcat.addObjectLayer(settings, bpMoving);
  const objStatic = crashcat.addObjectLayer(settings, bpStatic);

  crashcat.enableCollision(settings, objMoving, objStatic);
  crashcat.enableCollision(settings, objMoving, objMoving);
  settings.gravity = [0, -9.81, 0];

  const world = crashcat.createWorld(settings);
  return { world, objMoving, objStatic };
}

test('computeNodeWorldTransform resolves root and nested parent-child TRS on CPU', () => {
  const scene = createMockScene();
  const rotY90 = Quat.fromAxisAngle(new Float32Array(4), [0, 1, 0], Math.PI / 2);

  const parentId = scene.createNode(INVALID_ID, {
    pos: [10, 0, 0],
    rot: rotY90,
    scale: [2, 2, 2],
  });
  // Local +X (1, 0, 0) scaled by 2 -> (2, 0, 0), rotated +90 deg around Y -> (0, 0, -2), + (10, 0, 0) = (10, 0, -2)
  const childId = scene.createNode(parentId, {
    pos: [1, 0, 0],
    rot: [0, 0, 0, 1],
    scale: [0.5, 0.5, 0.5],
  });

  const rootTf = computeNodeWorldTransform(scene, parentId);
  assert.ok(Math.abs(rootTf.pos[0] - 10) < 1e-5);
  assert.ok(Math.abs(rootTf.scale[0] - 2) < 1e-5);

  const childTf = computeNodeWorldTransform(scene, childId);
  assert.ok(Math.abs(childTf.pos[0] - 10) < 1e-5);
  assert.ok(Math.abs(childTf.pos[1] - 0) < 1e-5);
  assert.ok(Math.abs(childTf.pos[2] - -2) < 1e-5);
  assert.ok(Math.abs(childTf.scale[0] - 1) < 1e-5);
});

test('Crashcat triangleMesh + castRay + PhysicsSync nodeId lookup works natively', () => {
  const scene = createMockScene();
  const { world, objStatic } = createTestWorld();
  const sync = new PhysicsSync(scene, world);

  // Two-triangle horizontal quad at y = 0 (simulating a GLB primitive)
  const primA = {
    positions: new Float32Array([
      -2, 0, -2,
       2, 0, -2,
       2, 0,  2,
      -2, 0,  2,
    ]),
    indices: new Uint16Array([0, 2, 1, 0, 3, 2]),
  };
  const primB = {
    positions: new Float32Array([
      -1, 1, -1,
       1, 1, -1,
       0, 1,  1,
    ]),
    indices: new Uint16Array([0, 2, 1]),
  };

  const triData = extractMeshTriangles([primA, primB], { scale: [2, 1, 2] });
  assert.equal(triData.positions.length, (4 + 3) * 3);
  assert.equal(triData.indices.length, 6 + 3);
  assert.equal(triData.indices[6], 4); // vertex offset applied

  const rockNode = scene.createNode(INVALID_ID, { pos: [0, 0, 0] });
  const rockShape = crashcat.triangleMesh.create(triData);
  const rockBody = crashcat.rigidBody.create(world, {
    motionType: crashcat.MotionType.STATIC,
    shape: rockShape,
    objectLayer: objStatic,
  });
  sync.bindBody(rockNode, rockBody);

  // Raycast straight down from y = 5; should hit primB at y = 1 (distance = 4)
  const collector = crashcat.createClosestCastRayCollector();
  const raySettings = crashcat.createDefaultCastRaySettings();
  const queryFilter = crashcat.filter.create(world.settings.layers);
  crashcat.castRay(world, collector, raySettings, [0, 5, 0], [0, -1, 0], 20, queryFilter);

  assert.equal(collector.hit.status, crashcat.CastRayStatus.COLLIDING);
  const hitDist = collector.hit.fraction * 20;
  assert.ok(Math.abs(hitDist - 4) < 1e-3, `Expected hit distance ~4, got ${hitDist}`);
  assert.equal(sync.getNodeId(collector.hit.bodyIdB), rockNode);
  assert.equal(sync.getBody(rockNode), rockBody);
});

test('Crashcat KCC walks on floor, stops at wall, and syncs to Scene via PhysicsSync', () => {
  const scene = createMockScene();
  const { world, objStatic } = createTestWorld();
  const sync = new PhysicsSync(scene, world);

  // Static floor at y = -0.5 (top surface y = 0)
  crashcat.rigidBody.create(world, {
    motionType: crashcat.MotionType.STATIC,
    shape: crashcat.box.create({ halfExtents: [20, 0.5, 20] }),
    objectLayer: objStatic,
    position: [0, -0.5, 0],
  });

  // Static wall at x = 2 (left face x = 1.5)
  crashcat.rigidBody.create(world, {
    motionType: crashcat.MotionType.STATIC,
    shape: crashcat.box.create({ halfExtents: [0.5, 2, 5] }),
    objectLayer: objStatic,
    position: [2, 2, 0],
  });

  const playerNode = scene.createNode(INVALID_ID, { pos: [0, 1.0, 0] });
  const character = crashcat.kcc.create(
    { shape: crashcat.capsule.create({ halfHeightOfCylinder: 0.5, radius: 0.35 }) },
    [0, 1.0, 0],
    [0, 0, 0, 1]
  );
  sync.bindKCC(playerNode, character);

  const updateSettings = crashcat.kcc.createDefaultUpdateSettings();
  const queryFilter = crashcat.filter.create(world.settings.layers);

  // Walk right (+X) toward the wall for 1 second (60 steps)
  for (let i = 0; i < 60; i++) {
    character.linearVelocity = [5, -2, 0];
    crashcat.kcc.update(world, character, 1 / 60, [0, -9.81, 0], updateSettings, undefined, queryFilter);
  }
  sync.syncToScene();

  // Wall face is at x = 1.5, capsule radius = 0.35 -> character X must be stopped near <= 1.15
  assert.ok(character.position[0] > 0.5, 'Character should have moved toward wall');
  assert.ok(character.position[0] <= 1.2, `Character should be blocked by wall, got x=${character.position[0]}`);
  assert.equal(character.ground.state, crashcat.kcc.GroundState.ON_GROUND);

  // Scene localPos should match character position
  assert.ok(Math.abs(scene.localPos[playerNode * 3] - character.position[0]) < 1e-5);
  assert.ok(Math.abs(scene.localPos[playerNode * 3 + 1] - character.position[1]) < 1e-5);
  assert.ok(scene.dirtyNodes.has(playerNode));
});

test('PhysicsSync dynamic & kinematic sync and zero-dirty-churn when stationary', () => {
  const scene = createMockScene();
  const { world, objMoving, objStatic } = createTestWorld();
  const sync = new PhysicsSync(scene, world);

  crashcat.rigidBody.create(world, {
    motionType: crashcat.MotionType.STATIC,
    shape: crashcat.box.create({ halfExtents: [10, 0.5, 10] }),
    objectLayer: objStatic,
    position: [0, -0.5, 0],
  });

  const dynNode = scene.createNode(INVALID_ID, { pos: [0, 5, 0] });
  const dynBody = crashcat.rigidBody.create(world, {
    motionType: crashcat.MotionType.DYNAMIC,
    shape: crashcat.box.create({ halfExtents: [0.5, 0.5, 0.5] }),
    objectLayer: objMoving,
    position: [0, 5, 0],
  });
  sync.bindBody(dynNode, dynBody);

  const kinNode = scene.createNode(INVALID_ID, { pos: [3, 1, 0] });
  const kinBody = crashcat.rigidBody.create(world, {
    motionType: crashcat.MotionType.KINEMATIC,
    shape: crashcat.box.create({ halfExtents: [0.5, 0.5, 0.5] }),
    objectLayer: objMoving,
    position: [3, 1, 0],
  });
  sync.bindBody(kinNode, kinBody);

  // Move kinematic node in Scene and push to physics
  scene.setLocalTransform(kinNode, { pos: [4, 1, 0] });
  sync.syncToPhysics(1 / 60);
  crashcat.updateWorld(world, undefined, 1 / 60);
  sync.syncToScene();

  assert.ok(Math.abs(kinBody.position[0] - 4) < 1e-3, `Kinematic body should move to x=4, got ${kinBody.position[0]}`);
  assert.ok(scene.localPos[dynNode * 3 + 1] < 5, 'Dynamic body should fall under gravity');

  // Calling syncToScene again without stepping should NOT re-dirty the node
  scene.dirtyNodes.clear();
  sync.syncToScene();
  assert.equal(scene.dirtyNodes.size, 0);
});
