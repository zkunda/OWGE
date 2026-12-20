/**
 * NodeDebugDraw：挂接在场景节点上的标准调试线框组件（基于 Lines3D）。
 *
 * 特点：
 * - 支持多种可独立开关的调试图层：
 *   1. `footGrid`：以节点脚底为参照的 XZ 平面网格，支持 `snapToGrid`（世界坐标锚定 + 窗口滚动）与 `followY`；
 *   2. `footRing`：紧跟节点脚底精确位置的圆环（与 snapToGrid 网格形成直观位移参照）；
 *   3. `axes`：节点脚底局部 RGB 三轴坐标架（随节点旋转）；
 *   4. `velocity`：实时速度矢量箭头（支持外部传入速度或由位移自动差分估算）；
 *   5. `trail`：脚底移动轨迹折线（带旧→新颜色渐变，支持回放帧重建）。
 * - 零多余 GPU 上传：仅当节点位姿、速度、轨迹或配置发生变化时才重建线段并上传。
 * - 支持稀疏序列化（`serializeNodeDebugDrawConfig`），与 `SceneSerializer` 无缝集成。
 */

import { INVALID_ID } from './LevelPageAllocator.js';
import { Lines3D } from './Lines3D.js';
import { computeNodeWorldTransform } from './PhysicsSync.js';

const EPS = 1e-5;

export const DEFAULT_NODE_DEBUG_DRAW_CONFIG = Object.freeze({
  enabled: true,
  depthTest: true,
  footGrid: Object.freeze({
    enabled: true,
    size: 30,
    cellSize: 1.0,
    subDivisions: 1,
    snapToGrid: true,
    followY: false,
    yOffset: 0.005,
    majorColor: Object.freeze([0.0, 0.0, 0.0]),
    minorColor: Object.freeze([0.0, 0.0, 0.0]),
    accentColor: Object.freeze([0.0, 0.0, 0.0]),
  }),
  footRing: Object.freeze({
    enabled: true,
    radius: 0.4,
    segments: 32,
    yOffset: 0.008,
    color: Object.freeze([1.0, 0.85, 0.25]),
  }),
  axes: Object.freeze({
    enabled: true,
    length: 0.6,
    yOffset: 0.01,
  }),
  velocity: Object.freeze({
    enabled: true,
    scale: 0.25,
    minSpeed: 0.05,
    yOffset: 0.03,
    color: Object.freeze([0.25, 1.0, 0.55]),
  }),
  trail: Object.freeze({
    enabled: true,
    maxPoints: 200,
    minDist: 0.05,
    yOffset: 0.012,
    colorStart: Object.freeze([0.22, 0.48, 0.78]),
    colorEnd: Object.freeze([0.35, 1.0, 0.92]),
  }),
});

function numOr(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function colorOr(v, fallback) {
  if (Array.isArray(v) && v.length >= 3) {
    return [numOr(v[0], fallback[0]), numOr(v[1], fallback[1]), numOr(v[2], fallback[2])];
  }
  return [fallback[0], fallback[1], fallback[2]];
}

function vec3Eq(a, b, eps = 1e-4) {
  if (!a || !b) return false;
  return (
    Math.abs(a[0] - b[0]) <= eps &&
    Math.abs(a[1] - b[1]) <= eps &&
    Math.abs(a[2] - b[2]) <= eps
  );
}

function cleanFloat(v) {
  const n = Number(v) || 0;
  if (Math.abs(n) < 1e-6) return 0;
  return Math.round(n * 1e6) / 1e6;
}

/**
 * 规范化 `nodeDebugDraw` 组件配置，补全全部默认值并做安全范围约束。
 * @param {object | null | undefined} raw
 */
export function normalizeNodeDebugDrawConfig(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const def = DEFAULT_NODE_DEBUG_DRAW_CONFIG;
  const fg = src.footGrid && typeof src.footGrid === 'object' ? src.footGrid : {};
  const fr = src.footRing && typeof src.footRing === 'object' ? src.footRing : {};
  const ax = src.axes && typeof src.axes === 'object' ? src.axes : {};
  const vl = src.velocity && typeof src.velocity === 'object' ? src.velocity : {};
  const tr = src.trail && typeof src.trail === 'object' ? src.trail : {};

  return {
    enabled: src.enabled !== undefined ? Boolean(src.enabled) : def.enabled,
    depthTest: src.depthTest !== undefined ? Boolean(src.depthTest) : def.depthTest,
    footGrid: {
      enabled: fg.enabled !== undefined ? Boolean(fg.enabled) : def.footGrid.enabled,
      size: Math.max(0.5, numOr(fg.size, def.footGrid.size)),
      cellSize: Math.max(0.05, numOr(fg.cellSize, def.footGrid.cellSize)),
      subDivisions: Math.max(1, Math.min(10, Math.round(numOr(fg.subDivisions, def.footGrid.subDivisions)))),
      snapToGrid: fg.snapToGrid !== undefined ? Boolean(fg.snapToGrid) : def.footGrid.snapToGrid,
      followY: fg.followY !== undefined ? Boolean(fg.followY) : def.footGrid.followY,
      yOffset: numOr(fg.yOffset, def.footGrid.yOffset),
      majorColor: colorOr(fg.majorColor, def.footGrid.majorColor),
      minorColor: colorOr(fg.minorColor, def.footGrid.minorColor),
      accentColor: colorOr(fg.accentColor, def.footGrid.accentColor),
    },
    footRing: {
      enabled: fr.enabled !== undefined ? Boolean(fr.enabled) : def.footRing.enabled,
      radius: Math.max(0.02, numOr(fr.radius, def.footRing.radius)),
      segments: Math.max(8, Math.min(128, Math.round(numOr(fr.segments, def.footRing.segments)))),
      yOffset: numOr(fr.yOffset, def.footRing.yOffset),
      color: colorOr(fr.color, def.footRing.color),
    },
    axes: {
      enabled: ax.enabled !== undefined ? Boolean(ax.enabled) : def.axes.enabled,
      length: Math.max(0.05, numOr(ax.length, def.axes.length)),
      yOffset: numOr(ax.yOffset, def.axes.yOffset),
    },
    velocity: {
      enabled: vl.enabled !== undefined ? Boolean(vl.enabled) : def.velocity.enabled,
      scale: Math.max(0.01, numOr(vl.scale, def.velocity.scale)),
      minSpeed: Math.max(0, numOr(vl.minSpeed, def.velocity.minSpeed)),
      yOffset: numOr(vl.yOffset, def.velocity.yOffset),
      color: colorOr(vl.color, def.velocity.color),
    },
    trail: {
      enabled: tr.enabled !== undefined ? Boolean(tr.enabled) : def.trail.enabled,
      maxPoints: Math.max(2, Math.min(2000, Math.round(numOr(tr.maxPoints, def.trail.maxPoints)))),
      minDist: Math.max(0.005, numOr(tr.minDist, def.trail.minDist)),
      yOffset: numOr(tr.yOffset, def.trail.yOffset),
      colorStart: colorOr(tr.colorStart, def.trail.colorStart),
      colorEnd: colorOr(tr.colorEnd, def.trail.colorEnd),
    },
  };
}

/**
 * 将 `nodeDebugDraw` 配置稀疏序列化为紧凑 JSON（仅写出偏离默认值的字段）。
 * @param {object} config
 */
export function serializeNodeDebugDrawConfig(config) {
  const cfg = normalizeNodeDebugDrawConfig(config);
  const def = DEFAULT_NODE_DEBUG_DRAW_CONFIG;
  /** @type {Record<string, any>} */
  const out = {};

  if (cfg.enabled !== def.enabled) out.enabled = cfg.enabled;
  if (cfg.depthTest !== def.depthTest) out.depthTest = cfg.depthTest;

  const fg = {};
  if (cfg.footGrid.enabled !== def.footGrid.enabled) fg.enabled = cfg.footGrid.enabled;
  if (Math.abs(cfg.footGrid.size - def.footGrid.size) > EPS) fg.size = cleanFloat(cfg.footGrid.size);
  if (Math.abs(cfg.footGrid.cellSize - def.footGrid.cellSize) > EPS) fg.cellSize = cleanFloat(cfg.footGrid.cellSize);
  if (cfg.footGrid.subDivisions !== def.footGrid.subDivisions) fg.subDivisions = cfg.footGrid.subDivisions;
  if (cfg.footGrid.snapToGrid !== def.footGrid.snapToGrid) fg.snapToGrid = cfg.footGrid.snapToGrid;
  if (cfg.footGrid.followY !== def.footGrid.followY) fg.followY = cfg.footGrid.followY;
  if (Math.abs(cfg.footGrid.yOffset - def.footGrid.yOffset) > EPS) fg.yOffset = cleanFloat(cfg.footGrid.yOffset);
  if (!vec3Eq(cfg.footGrid.majorColor, def.footGrid.majorColor)) fg.majorColor = cfg.footGrid.majorColor.map(cleanFloat);
  if (!vec3Eq(cfg.footGrid.minorColor, def.footGrid.minorColor)) fg.minorColor = cfg.footGrid.minorColor.map(cleanFloat);
  if (!vec3Eq(cfg.footGrid.accentColor, def.footGrid.accentColor)) fg.accentColor = cfg.footGrid.accentColor.map(cleanFloat);
  if (Object.keys(fg).length > 0) out.footGrid = fg;

  const fr = {};
  if (cfg.footRing.enabled !== def.footRing.enabled) fr.enabled = cfg.footRing.enabled;
  if (Math.abs(cfg.footRing.radius - def.footRing.radius) > EPS) fr.radius = cleanFloat(cfg.footRing.radius);
  if (cfg.footRing.segments !== def.footRing.segments) fr.segments = cfg.footRing.segments;
  if (Math.abs(cfg.footRing.yOffset - def.footRing.yOffset) > EPS) fr.yOffset = cleanFloat(cfg.footRing.yOffset);
  if (!vec3Eq(cfg.footRing.color, def.footRing.color)) fr.color = cfg.footRing.color.map(cleanFloat);
  if (Object.keys(fr).length > 0) out.footRing = fr;

  const ax = {};
  if (cfg.axes.enabled !== def.axes.enabled) ax.enabled = cfg.axes.enabled;
  if (Math.abs(cfg.axes.length - def.axes.length) > EPS) ax.length = cleanFloat(cfg.axes.length);
  if (Math.abs(cfg.axes.yOffset - def.axes.yOffset) > EPS) ax.yOffset = cleanFloat(cfg.axes.yOffset);
  if (Object.keys(ax).length > 0) out.axes = ax;

  const vl = {};
  if (cfg.velocity.enabled !== def.velocity.enabled) vl.enabled = cfg.velocity.enabled;
  if (Math.abs(cfg.velocity.scale - def.velocity.scale) > EPS) vl.scale = cleanFloat(cfg.velocity.scale);
  if (Math.abs(cfg.velocity.minSpeed - def.velocity.minSpeed) > EPS) vl.minSpeed = cleanFloat(cfg.velocity.minSpeed);
  if (Math.abs(cfg.velocity.yOffset - def.velocity.yOffset) > EPS) vl.yOffset = cleanFloat(cfg.velocity.yOffset);
  if (!vec3Eq(cfg.velocity.color, def.velocity.color)) vl.color = cfg.velocity.color.map(cleanFloat);
  if (Object.keys(vl).length > 0) out.velocity = vl;

  const tr = {};
  if (cfg.trail.enabled !== def.trail.enabled) tr.enabled = cfg.trail.enabled;
  if (cfg.trail.maxPoints !== def.trail.maxPoints) tr.maxPoints = cfg.trail.maxPoints;
  if (Math.abs(cfg.trail.minDist - def.trail.minDist) > EPS) tr.minDist = cleanFloat(cfg.trail.minDist);
  if (Math.abs(cfg.trail.yOffset - def.trail.yOffset) > EPS) tr.yOffset = cleanFloat(cfg.trail.yOffset);
  if (!vec3Eq(cfg.trail.colorStart, def.trail.colorStart)) tr.colorStart = cfg.trail.colorStart.map(cleanFloat);
  if (!vec3Eq(cfg.trail.colorEnd, def.trail.colorEnd)) tr.colorEnd = cfg.trail.colorEnd.map(cleanFloat);
  if (Object.keys(tr).length > 0) out.trail = tr;

  return out;
}

/**
 * 纯几何构建：将 `NodeDebugDraw` 当前所有启用的调试图层写入目标构建器（`Lines3D` 或任意实现 `addLine`/`addCircle` 的对象）。
 * 独立导出以便无 GPU 单元测试直接校验。
 *
 * @param {{ addLine: Function, addCircle: Function }} builder
 * @param {ReturnType<typeof normalizeNodeDebugDrawConfig>} cfg
 * @param {{
 *   pos: ArrayLike<number>,
 *   rot?: ArrayLike<number> | null,
 *   velocity?: ArrayLike<number> | null,
 *   trailPoints?: ArrayLike<ArrayLike<number>>,
 * }} state
 */
export function buildNodeDebugDrawGeometry(builder, cfg, state) {
  if (!cfg.enabled) return;
  const px = Number(state.pos?.[0]) || 0;
  const py = Number(state.pos?.[1]) || 0;
  const pz = Number(state.pos?.[2]) || 0;

  // 1. 脚底 Snap-to-Grid 网格
  if (cfg.footGrid.enabled) {
    const fg = cfg.footGrid;
    const cell = fg.cellSize;
    const subDiv = fg.subDivisions;
    const subStep = cell / subDiv;
    const half = fg.size * 0.5;
    const cx = fg.snapToGrid ? Math.round(px / cell) * cell : px;
    const cz = fg.snapToGrid ? Math.round(pz / cell) * cell : pz;
    const y = (fg.followY ? py : 0) + fg.yOffset;

    const halfSteps = Math.max(1, Math.round(half / subStep));
    const minX = cx - halfSteps * subStep;
    const maxX = cx + halfSteps * subStep;
    const minZ = cz - halfSteps * subStep;
    const maxZ = cz + halfSteps * subStep;

    const pickLineColor = (worldVal) => {
      const majorIdx = Math.round(worldVal / cell);
      const isMajor = Math.abs(worldVal - majorIdx * cell) < subStep * 0.15;
      if (!isMajor) return fg.minorColor;
      if (majorIdx % 5 === 0) return fg.accentColor;
      return fg.majorColor;
    };

    for (let i = -halfSteps; i <= halfSteps; i++) {
      const offset = i * subStep;
      const wx = cx + offset;
      const wz = cz + offset;
      builder.addLine([wx, y, minZ], [wx, y, maxZ], pickLineColor(wx));
      builder.addLine([minX, y, wz], [maxX, y, wz], pickLineColor(wz));
    }
  }

  // 2. 脚底精确圆环（紧跟角色脚底，与世界网格形成参照）
  if (cfg.footRing.enabled) {
    const fr = cfg.footRing;
    builder.addCircle(
      [px, py + fr.yOffset, pz],
      [0, 1, 0],
      fr.radius,
      fr.color,
      fr.segments
    );
  }

  // 3. 脚底局部坐标三轴（支持四元数旋转）
  if (cfg.axes.enabled) {
    const len = cfg.axes.length;
    const oy = py + cfg.axes.yOffset;
    const rot = state.rot;
    let xx = 1, xy = 0, xz = 0;
    let yx = 0, yy = 1, yz = 0;
    let zx = 0, zy = 0, zz = 1;
    if (rot && rot.length >= 4) {
      const qx = rot[0], qy = rot[1], qz = rot[2], qw = rot[3];
      const qLen = Math.hypot(qx, qy, qz, qw);
      if (qLen > 1e-6) {
        const inv = 1 / qLen;
        const x = qx * inv, y = qy * inv, z = qz * inv, w = qw * inv;
        xx = 1 - 2 * (y * y + z * z);
        xy = 2 * (x * y + w * z);
        xz = 2 * (x * z - w * y);
        yx = 2 * (x * y - w * z);
        yy = 1 - 2 * (x * x + z * z);
        yz = 2 * (y * z + w * x);
        zx = 2 * (x * z + w * y);
        zy = 2 * (y * z - w * x);
        zz = 1 - 2 * (x * x + y * y);
      }
    }
    const origin = [px, oy, pz];
    builder.addLine(origin, [px + xx * len, oy + xy * len, pz + xz * len], [1.0, 0.25, 0.25]);
    builder.addLine(origin, [px + yx * len, oy + yy * len, pz + yz * len], [0.25, 0.95, 0.35]);
    builder.addLine(origin, [px + zx * len, oy + zy * len, pz + zz * len], [0.3, 0.6, 1.0]);
  }

  // 4. 速度矢量箭头
  if (cfg.velocity.enabled && state.velocity) {
    const vx = Number(state.velocity[0]) || 0;
    const vy = Number(state.velocity[1]) || 0;
    const vz = Number(state.velocity[2]) || 0;
    const speed = Math.hypot(vx, vy, vz);
    if (speed >= cfg.velocity.minSpeed) {
      const scale = cfg.velocity.scale;
      const oy = py + cfg.velocity.yOffset;
      const tipX = px + vx * scale;
      const tipY = oy + vy * scale;
      const tipZ = pz + vz * scale;
      const col = cfg.velocity.color;
      builder.addLine([px, oy, pz], [tipX, tipY, tipZ], col);

      // 水平面箭头两翼
      const hLen = Math.hypot(vx, vz);
      if (hLen > 1e-4) {
        const dx = vx / hLen;
        const dz = vz / hLen;
        const headLen = Math.min(0.22, speed * scale * 0.35);
        const wingW = headLen * 0.45;
        const bx = tipX - dx * headLen;
        const bz = tipZ - dz * headLen;
        const lx = -dz * wingW;
        const lz = dx * wingW;
        builder.addLine([tipX, tipY, tipZ], [bx + lx, tipY, bz + lz], col);
        builder.addLine([tipX, tipY, tipZ], [bx - lx, tipY, bz - lz], col);
      }
    }
  }

  // 5. 移动轨迹折线（旧→新线性渐变）
  const pts = state.trailPoints;
  if (cfg.trail.enabled && pts && pts.length >= 2) {
    const yOff = cfg.trail.yOffset;
    const c0 = cfg.trail.colorStart;
    const c1 = cfg.trail.colorEnd;
    const denom = Math.max(1, pts.length - 1);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const tA = i / denom;
      const tB = (i + 1) / denom;
      const colA = [
        c0[0] + (c1[0] - c0[0]) * tA,
        c0[1] + (c1[1] - c0[1]) * tA,
        c0[2] + (c1[2] - c0[2]) * tA,
      ];
      const colB = [
        c0[0] + (c1[0] - c0[0]) * tB,
        c0[1] + (c1[1] - c0[1]) * tB,
        c0[2] + (c1[2] - c0[2]) * tB,
      ];
      builder.addLine(
        [a[0], a[1] + yOff, a[2]],
        [b[0], b[1] + yOff, b[2]],
        colA,
        colB
      );
    }
  }
}

export class NodeDebugDraw {
  /**
   * @param {import('../rhi/GPUContext.js').GPUContext} gpu
   * @param {import('./Scene.js').Scene} scene
   * @param {{
   *   nodeId?: number,
   *   label?: string,
   *   config?: object,
   * }} [options]
   */
  constructor(gpu, scene, options = {}) {
    this.gpu = gpu;
    this.scene = scene;
    this.nodeId = options.nodeId ?? INVALID_ID;
    this.label = options.label ?? 'NodeDebugDraw';
    this.config = normalizeNodeDebugDrawConfig(options.config);

    /** @type {Lines3D | null} */
    this.lines = null;
    this._initialized = false;
    this._disposed = false;
    this._dirty = true;

    this._lastPos = new Float32Array(3);
    this._lastRot = new Float32Array([0, 0, 0, 1]);
    this._lastVel = new Float32Array(3);
    this._hasPose = false;

    /** @type {Array<[number, number, number]>} */
    this._trail = [];
    this._tmpWorldPos = new Float32Array(3);
    this._tmpWorldRot = new Float32Array([0, 0, 0, 1]);
    this._tmpWorldScale = new Float32Array(3);
    this._tmpVel = new Float32Array(3);
  }

  async init() {
    if (this._initialized || this._disposed) return this;
    this.lines = await new Lines3D(this.gpu, {
      label: this.label,
      visible: this.config.enabled,
      depthTest: this.config.depthTest,
      initialLineCapacity: 256,
    }).init();
    this.scene?.addForwardRenderable?.(this.lines);
    this._initialized = true;
    this._dirty = true;
    if (this.nodeId !== INVALID_ID && this.scene) {
      this.updateFromScene(0, { recordTrail: false });
    }
    return this;
  }

  /**
   * 更新配置（支持局部浅合并或完整配置对象），立即标记重建。
   * @param {object} nextConfig
   */
  setConfig(nextConfig) {
    this.config = normalizeNodeDebugDrawConfig(nextConfig);
    if (this.lines) {
      this.lines.visible = this.config.enabled;
      this.lines.depthTest = this.config.depthTest;
    }
    if (this._trail.length > this.config.trail.maxPoints) {
      this._trail.splice(0, this._trail.length - this.config.trail.maxPoints);
    }
    this._dirty = true;
    if (this._hasPose) {
      this._rebuildLines();
    }
  }

  setVisible(visible) {
    this.config.enabled = Boolean(visible);
    if (this.lines) {
      this.lines.visible = this.config.enabled;
    }
    if (this.config.enabled && this._hasPose) {
      this._dirty = true;
      this._rebuildLines();
    }
  }

  clearTrail() {
    if (this._trail.length === 0) return;
    this._trail.length = 0;
    this._dirty = true;
    if (this._hasPose) {
      this._rebuildLines();
    }
  }

  /**
   * 外部直接覆盖轨迹点（适用于 Replay 模式按当前帧重建历史轨迹）。
   * @param {Array<ArrayLike<number>>} points
   */
  setTrailPoints(points) {
    this._trail.length = 0;
    if (Array.isArray(points)) {
      const maxPts = this.config.trail.maxPoints;
      const start = Math.max(0, points.length - maxPts);
      for (let i = start; i < points.length; i++) {
        const p = points[i];
        if (!p || p.length < 3) continue;
        this._trail.push([Number(p[0]) || 0, Number(p[1]) || 0, Number(p[2]) || 0]);
      }
    }
    this._dirty = true;
  }

  /**
   * 根据显式世界位姿刷新调试线（适用于 PIE、Replay 及自定义驱动）。
   * @param {ArrayLike<number>} pos
   * @param {ArrayLike<number> | null} [rot]
   * @param {{
   *   dt?: number,
   *   velocity?: ArrayLike<number> | null,
   *   recordTrail?: boolean,
   *   forceRebuild?: boolean,
   * }} [opts]
   */
  updateFromPose(pos, rot = null, opts = {}) {
    if (this._disposed || !pos) return;
    const px = Number(pos[0]) || 0;
    const py = Number(pos[1]) || 0;
    const pz = Number(pos[2]) || 0;
    const rx = rot ? (Number(rot[0]) || 0) : 0;
    const ry = rot ? (Number(rot[1]) || 0) : 0;
    const rz = rot ? (Number(rot[2]) || 0) : 0;
    const rw = rot ? (Number(rot[3]) ?? 1) : 1;

    const dt = Number(opts.dt) || 0;
    let vx = 0, vy = 0, vz = 0;
    if (opts.velocity) {
      vx = Number(opts.velocity[0]) || 0;
      vy = Number(opts.velocity[1]) || 0;
      vz = Number(opts.velocity[2]) || 0;
    } else if (this._hasPose && dt > 1e-5) {
      vx = (px - this._lastPos[0]) / dt;
      vy = (py - this._lastPos[1]) / dt;
      vz = (pz - this._lastPos[2]) / dt;
    }

    const posChanged =
      !this._hasPose ||
      Math.abs(px - this._lastPos[0]) > 1e-4 ||
      Math.abs(py - this._lastPos[1]) > 1e-4 ||
      Math.abs(pz - this._lastPos[2]) > 1e-4;
    const rotChanged =
      !this._hasPose ||
      Math.abs(rx - this._lastRot[0]) > 1e-4 ||
      Math.abs(ry - this._lastRot[1]) > 1e-4 ||
      Math.abs(rz - this._lastRot[2]) > 1e-4 ||
      Math.abs(rw - this._lastRot[3]) > 1e-4;
    const velChanged =
      Math.abs(vx - this._lastVel[0]) > 1e-3 ||
      Math.abs(vy - this._lastVel[1]) > 1e-3 ||
      Math.abs(vz - this._lastVel[2]) > 1e-3;

    let trailChanged = false;
    const recordTrail = opts.recordTrail !== false;
    if (recordTrail && this.config.trail.enabled) {
      const n = this._trail.length;
      if (n === 0) {
        this._trail.push([px, py, pz]);
        trailChanged = true;
      } else {
        const prev = this._trail[n - 1];
        const dist = Math.hypot(px - prev[0], py - prev[1], pz - prev[2]);
        if (dist > 5.0) {
          // 瞬移时重置轨迹避免拉出长直线
          this._trail.length = 0;
          this._trail.push([px, py, pz]);
          trailChanged = true;
        } else if (dist >= this.config.trail.minDist) {
          this._trail.push([px, py, pz]);
          if (this._trail.length > this.config.trail.maxPoints) {
            this._trail.shift();
          }
          trailChanged = true;
        }
      }
    }

    this._lastPos[0] = px;
    this._lastPos[1] = py;
    this._lastPos[2] = pz;
    this._lastRot[0] = rx;
    this._lastRot[1] = ry;
    this._lastRot[2] = rz;
    this._lastRot[3] = rw;
    this._lastVel[0] = vx;
    this._lastVel[1] = vy;
    this._lastVel[2] = vz;
    this._hasPose = true;

    if (this._dirty || opts.forceRebuild || posChanged || rotChanged || velChanged || trailChanged) {
      this._rebuildLines();
    }
  }

  /**
   * 从绑定的 `scene` 与 `nodeId` 读取当前世界位姿并刷新调试线。
   * @param {number} [dt=0]
   * @param {{ velocity?: ArrayLike<number> | null, recordTrail?: boolean, forceRebuild?: boolean }} [opts]
   */
  updateFromScene(dt = 0, opts = {}) {
    if (this._disposed || !this.scene || this.nodeId === INVALID_ID) return;
    computeNodeWorldTransform(
      this.scene,
      this.nodeId,
      this._tmpWorldPos,
      this._tmpWorldRot,
      this._tmpWorldScale
    );
    this.updateFromPose(this._tmpWorldPos, this._tmpWorldRot, {
      dt,
      velocity: opts.velocity ?? null,
      recordTrail: opts.recordTrail,
      forceRebuild: opts.forceRebuild,
    });
  }

  _rebuildLines() {
    if (!this.lines || !this._initialized || this._disposed) return;
    this.lines.visible = this.config.enabled;
    this.lines.depthTest = this.config.depthTest;
    this.lines.clear();
    if (this.config.enabled) {
      buildNodeDebugDrawGeometry(this.lines, this.config, {
        pos: this._lastPos,
        rot: this._lastRot,
        velocity: this._lastVel,
        trailPoints: this._trail,
      });
    }
    this.lines.upload();
    this._dirty = false;
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this._trail.length = 0;
    if (this.lines) {
      this.scene?.removeForwardRenderable?.(this.lines);
      this.lines.dispose();
      this.lines = null;
    }
    this._initialized = false;
  }
}
