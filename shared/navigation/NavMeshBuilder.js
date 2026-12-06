/**
 * 前后端共享 NavMesh 烘焙、序列化（JSON 过渡版）与调试线框提取模块。
 * - 纯 JS 原生 ESM，无 DOM / WebGPU / Node 专属依赖；
 * - 直接调用 shared/thirdparty/navcat.js 原生 API，零二次封装。
 */

import * as navcat from '../thirdparty/navcat.js';

/** 面向 30m × 20m 第三人称 MOBA 角色的默认 Recast 烘焙参数 */
export const DEFAULT_NAVMESH_CONFIG = Object.freeze({
  cellSize: 0.25,
  cellHeight: 0.1,
  walkableSlopeAngleDegrees: 45,
  walkableClimbVoxels: 4,   // 0.4m 可跨台阶高度（0.5m 低矮高台需跳跃，0.3m 台阶可直接走上）
  walkableHeightVoxels: 18, // 1.8m 角色净空高度
  walkableRadiusVoxels: 2,  // 0.5m 角色水平半径
  minRegionArea: 4,
  mergeRegionArea: 20,
  maxSimplificationError: 1.3,
  maxEdgeLength: 12,
  maxVerticesPerPoly: 6,
  detailSampleDistance: 6,
  detailSampleMaxError: 1,
  borderSize: 0,
});

// 单位立方体（中心在原点，边长 1，CCW 外法线）
const UNIT_BOX_VERTS = [
  -0.5, -0.5, -0.5, // 0
   0.5, -0.5, -0.5, // 1
   0.5,  0.5, -0.5, // 2
  -0.5,  0.5, -0.5, // 3
  -0.5, -0.5,  0.5, // 4
   0.5, -0.5,  0.5, // 5
   0.5,  0.5,  0.5, // 6
  -0.5,  0.5,  0.5, // 7
];

// 12 个三角形（从外部看逆时针 CCW，保证顶面法线朝 +Y）
const UNIT_BOX_INDICES = [
  // +Y (top)
  3, 7, 6, 3, 6, 2,
  // -Y (bottom)
  0, 1, 5, 0, 5, 4,
  // +Z (front)
  4, 5, 6, 4, 6, 7,
  // -Z (back)
  1, 0, 3, 1, 3, 2,
  // +X (right)
  5, 1, 2, 5, 2, 6,
  // -X (left)
  0, 4, 7, 0, 7, 3,
];

/**
 * 使用四元数旋转点并叠加缩放与平移。
 * @param {number} vx
 * @param {number} vy
 * @param {number} vz
 * @param {number[]} pos
 * @param {number[]} rot
 * @param {number[]} scale
 * @param {Float32Array} out
 * @param {number} outOffset
 */
function transformBoxVertex(vx, vy, vz, pos, rot, scale, out, outOffset) {
  const sx = vx * scale[0];
  const sy = vy * scale[1];
  const sz = vz * scale[2];

  const qx = rot[0];
  const qy = rot[1];
  const qz = rot[2];
  const qw = rot[3];

  // v' = v + 2 * cross(q.xyz, cross(q.xyz, v) + qw * v)
  const tx = 2 * (qy * sz - qz * sy);
  const ty = 2 * (qz * sx - qx * sz);
  const tz = 2 * (qx * sy - qy * sx);

  out[outOffset] = pos[0] + sx + qw * tx + (qy * tz - qz * ty);
  out[outOffset + 1] = pos[1] + sy + qw * ty + (qz * tx - qx * tz);
  out[outOffset + 2] = pos[2] + sz + qw * tz + (qx * ty - qy * tx);
}

/**
 * 将一组 Box 静态图元转换为世界空间三角形数组（供 navcat.generateSoloNavMesh 使用）。
 * @param {Array<{ pos: number[], rot?: number[], scale: number[] }>} boxes
 * @returns {{ positions: Float32Array, indices: Uint32Array }}
 */
export function buildTrianglesFromBoxes(boxes) {
  const positions = new Float32Array(boxes.length * 8 * 3);
  const indices = new Uint32Array(boxes.length * 36);

  for (let b = 0; b < boxes.length; b++) {
    const box = boxes[b];
    const pos = box.pos || [0, 0, 0];
    const rot = box.rot || [0, 0, 0, 1];
    const scale = box.scale || [1, 1, 1];
    const baseVert = b * 8;
    const baseIdx = b * 36;

    for (let v = 0; v < 8; v++) {
      transformBoxVertex(
        UNIT_BOX_VERTS[v * 3],
        UNIT_BOX_VERTS[v * 3 + 1],
        UNIT_BOX_VERTS[v * 3 + 2],
        pos,
        rot,
        scale,
        positions,
        (baseVert + v) * 3
      );
    }

    for (let i = 0; i < 36; i++) {
      indices[baseIdx + i] = baseVert + UNIT_BOX_INDICES[i];
    }
  }

  return { positions, indices };
}

/**
 * 从 .scene.json 中提取地面与所有静态 Box（并生成预留静态 colliders 元数据）。
 * @param {any} sceneDoc
 * @param {{ includeDefaultFloor?: boolean, floorPos?: number[], floorScale?: number[] }} [options]
 */
export function extractSceneBoxesAndColliders(sceneDoc, options = {}) {
  const includeDefaultFloor = options.includeDefaultFloor ?? true;
  const floorPos = options.floorPos ?? [0, -0.25, 0];
  const floorScale = options.floorScale ?? [40, 0.5, 40];

  const boxes = [];
  const colliders = [];

  if (includeDefaultFloor) {
    boxes.push({ pos: floorPos, rot: [0, 0, 0, 1], scale: floorScale });
    colliders.push({
      id: '__floor__',
      shape: 'box',
      pos: [...floorPos],
      rot: [0, 0, 0, 1],
      halfExtents: [floorScale[0] * 0.5, floorScale[1] * 0.5, floorScale[2] * 0.5],
      layer: 'STATIC_GROUND',
      blocksLoS: false,
      blocksProjectile: true,
    });
  }

  for (const raw of sceneDoc?.nodes || []) {
    if (raw?.components?.mesh?.primitive !== 'box') continue;
    const pos = raw.pos || [0, 0, 0];
    const rot = raw.rot || [0, 0, 0, 1];
    const scale = typeof raw.scale === 'number' ? [raw.scale, raw.scale, raw.scale] : (raw.scale || [1, 1, 1]);
    boxes.push({ pos, rot, scale });
    colliders.push({
      id: raw.id || raw.name || `box_${colliders.length}`,
      shape: 'box',
      pos: [...pos],
      rot: [...rot],
      halfExtents: [scale[0] * 0.5, scale[1] * 0.5, scale[2] * 0.5],
      layer: 'STATIC_OBSTACLE',
      blocksLoS: scale[1] >= 1.2,
      blocksProjectile: true,
    });
  }

  return { boxes, colliders };
}

/**
 * 从 .scene.json 直接烘焙 NavMesh，返回原生 navcat NavMesh、预留 colliders 与统计信息。
 * @param {any} sceneDoc
 * @param {{ config?: Partial<typeof DEFAULT_NAVMESH_CONFIG>, includeDefaultFloor?: boolean, floorPos?: number[], floorScale?: number[] }} [options]
 */
export function buildNavMeshFromSceneDoc(sceneDoc, options = {}) {
  const t0 = performance.now();
  const config = { ...DEFAULT_NAVMESH_CONFIG, ...(options.config || {}) };
  const { boxes, colliders } = extractSceneBoxesAndColliders(sceneDoc, options);
  const { positions, indices } = buildTrianglesFromBoxes(boxes);

  const result = navcat.generateSoloNavMesh({ positions, indices }, config);
  const navMesh = result.navMesh;

  let polyCount = 0;
  let vertexCount = 0;
  for (const tile of Object.values(navMesh.tiles || {})) {
    polyCount += tile.polys?.length || 0;
    vertexCount += (tile.vertices?.length || 0) / 3;
  }

  return {
    navMesh,
    config,
    colliders,
    stats: {
      boxCount: boxes.length,
      polyCount,
      vertexCount,
      buildMs: Number((performance.now() - t0).toFixed(2)),
    },
  };
}

/**
 * 将烘焙结果封装为 .navmesh.json 文档（JSON 过渡格式，与 navcat 原生结构直接兼容）。
 * @param {{ sceneName?: string, navMesh: any, config: any, colliders?: any[] }} payload
 */
export function serializeNavMeshDoc({ sceneName = 'scene', navMesh, config, colliders = [] }) {
  return {
    version: 1,
    format: 'navcat-json',
    sceneName,
    builtAt: new Date().toISOString(),
    config,
    colliders,
    navMesh,
  };
}

/**
 * 从 .navmesh.json 对象还原原生 navcat NavMesh 与预留静态 colliders。
 * @param {any} doc
 */
export function deserializeNavMeshDoc(doc) {
  if (!doc || doc.format !== 'navcat-json' || !doc.navMesh) {
    throw new Error('[NavMeshBuilder] Invalid navcat-json navmesh document');
  }
  return {
    navMesh: doc.navMesh,
    config: doc.config || DEFAULT_NAVMESH_CONFIG,
    colliders: Array.isArray(doc.colliders) ? doc.colliders : [],
    sceneName: doc.sceneName || 'scene',
  };
}

/**
 * 提取 NavMesh 多边形边线框，输出格式与 LastDance Lines3D.setLines() 1:1 对齐。
 * @param {any} navMesh
 * @param {{ yOffset?: number, innerColor?: number[], borderColor?: number[] }} [options]
 * @returns {{ vertices: Float32Array, colors: Float32Array, numLines: number }}
 */
export function extractNavMeshWireframe(navMesh, options = {}) {
  const yOffset = options.yOffset ?? 0.04;
  const innerColor = options.innerColor ?? [0.10, 0.12, 0.15];
  const borderColor = options.borderColor ?? [0.05, 0.05, 0.08];

  const verts = [];
  const cols = [];

  for (const tile of Object.values(navMesh?.tiles || {})) {
    const tv = tile.vertices;
    const polys = tile.polys;
    if (!tv || !polys) continue;

    for (let p = 0; p < polys.length; p++) {
      const poly = polys[p];
      const pv = poly.vertices;
      const neis = poly.neis || [];
      const nv = pv.length;
      for (let i = 0; i < nv; i++) {
        const a = pv[i];
        const b = pv[(i + 1) % nv];
        const isBorder = !neis[i] || neis[i] === 0;
        const c = isBorder ? borderColor : innerColor;

        verts.push(
          tv[a * 3], tv[a * 3 + 1] + yOffset, tv[a * 3 + 2],
          tv[b * 3], tv[b * 3 + 1] + yOffset, tv[b * 3 + 2]
        );
        cols.push(c[0], c[1], c[2], c[0], c[1], c[2]);
      }
    }
  }

  return {
    vertices: new Float32Array(verts),
    colors: new Float32Array(cols),
    numLines: verts.length / 6,
  };
}

/**
 * 提取 NavMesh 多边形填充三角面片，输出格式与 LastDance Primitives3D.setTriangles() 1:1 对齐。
 * @param {any} navMesh
 * @param {{ yOffset?: number, fillColor?: [number, number, number, number] }} [options]
 * @returns {{ positions: Float32Array, colors: Float32Array, numTriangles: number }}
 */
export function extractNavMeshTriangles(navMesh, options = {}) {
  const yOffset = options.yOffset ?? 0.02;
  const fillColor = options.fillColor ?? [0.15, 0.55, 1.0, 0.35];
  const [r, g, b, a] = fillColor;

  const pos = [];
  const col = [];

  for (const tile of Object.values(navMesh?.tiles || {})) {
    const tv = tile.vertices;
    const polys = tile.polys;
    if (!tv || !polys) continue;

    for (let p = 0; p < polys.length; p++) {
      const pv = polys[p].vertices;
      const nv = pv.length;
      if (nv < 3) continue;
      const i0 = pv[0] * 3;
      const x0 = tv[i0], y0 = tv[i0 + 1] + yOffset, z0 = tv[i0 + 2];

      for (let i = 1; i < nv - 1; i++) {
        const ia = pv[i] * 3;
        const ib = pv[i + 1] * 3;
        pos.push(
          x0, y0, z0,
          tv[ia], tv[ia + 1] + yOffset, tv[ia + 2],
          tv[ib], tv[ib + 1] + yOffset, tv[ib + 2]
        );
        col.push(r, g, b, a, r, g, b, a, r, g, b, a);
      }
    }
  }

  return {
    positions: new Float32Array(pos),
    colors: new Float32Array(col),
    numTriangles: pos.length / 9,
  };
}
