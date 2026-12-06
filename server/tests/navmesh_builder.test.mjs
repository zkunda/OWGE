import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as navcat from '../../shared/thirdparty/navcat.js';
import {
  buildNavMeshFromSceneDoc,
  deserializeNavMeshDoc,
  extractNavMeshWireframe,
  serializeNavMeshDoc,
} from '../../shared/navigation/NavMeshBuilder.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCENE_PATH = path.resolve(__dirname, '../../LastDance/assets/scenes/net_arena.scene.json');
const NAVMESH_PATH = path.resolve(__dirname, '../../LastDance/assets/scenes/net_arena.navmesh.json');

test('NavMeshBuilder bakes net_arena.scene.json, round-trips JSON, and extracts Lines3D wireframe', () => {
  const sceneDoc = JSON.parse(fs.readFileSync(SCENE_PATH, 'utf8'));
  const { navMesh, config, colliders, stats } = buildNavMeshFromSceneDoc(sceneDoc);

  assert.ok(stats.polyCount > 10, `expected > 10 polys, got ${stats.polyCount}`);
  assert.ok(stats.vertexCount > 10, `expected > 10 verts, got ${stats.vertexCount}`);
  assert.ok(colliders.length >= 9, `expected floor + 8 static boxes, got ${colliders.length}`);

  const serialized = serializeNavMeshDoc({
    sceneName: sceneDoc.name,
    navMesh,
    config,
    colliders,
  });
  const jsonText = JSON.stringify(serialized);
  const restored = deserializeNavMeshDoc(JSON.parse(jsonText));

  // 验证反序列化后的 navMesh 可直接执行 findNearestPoly / moveAlongSurface / findPath
  const start = navcat.findNearestPoly(
    navcat.createFindNearestPolyResult(),
    restored.navMesh,
    [-8, 0, 6],
    [2, 2, 2],
    navcat.DEFAULT_QUERY_FILTER
  );
  assert.equal(start.success, true);

  const moved = navcat.moveAlongSurface(
    restored.navMesh,
    start.nodeRef,
    [-8, 0, 6],
    [-7, 0, 5],
    navcat.DEFAULT_QUERY_FILTER
  );
  assert.equal(moved.success, true);

  const foundPath = navcat.findPath(
    restored.navMesh,
    [-8, 0, 6],
    [8, 0, -6],
    [2, 2, 2],
    navcat.DEFAULT_QUERY_FILTER
  );
  assert.equal(foundPath.success, true);
  assert.ok(foundPath.path.length >= 2);

  // 验证 Lines3D 线框提取
  const wire = extractNavMeshWireframe(restored.navMesh);
  assert.ok(wire.numLines > 0);
  assert.equal(wire.vertices.length, wire.numLines * 6);
  assert.equal(wire.colors.length, wire.numLines * 6);

  // 验证同目录产出的 net_arena.navmesh.json 存在且合法
  assert.ok(fs.existsSync(NAVMESH_PATH), 'net_arena.navmesh.json should exist beside net_arena.scene.json');
  const onDisk = deserializeNavMeshDoc(JSON.parse(fs.readFileSync(NAVMESH_PATH, 'utf8')));
  assert.equal(onDisk.sceneName, 'NetArena_30x20');
});
