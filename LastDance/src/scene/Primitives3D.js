/**
 * Primitives3D：通用、可插拔的 3D 实心/半透明图元渲染对象（与 Lines3D 成对独立封装）。
 *
 * 特点：
 * - 通过 `scene.addForwardRenderable(prim)` 注册到任意 Scene，在 ForwardTransparentPass 自动渲染（支持多相机与 Reversed-Z）。
 * - 双流顶点布局（Stream 0: position vec3f, Stream 1: color vec4f RGBA），支持逐顶点独立透明度。
 * - 支持零法线缓冲的可选立体明暗（`shading: 0..1`，片元着色器使用 dpdx/dpdy 实时算面法线）。
 * - 3 套共享管线变体：半透明叠加（默认，适合 NavMesh 面片/技能预警）、实体体块（depthWrite + back-cull）、X-Ray 透视叠加。
 * - 同时支持 `setTriangles(positions, colors, numTriangles)` 批量直传与 `addTriangle / addQuad / addPolygon / addDisk / addRing / addSector / addBox / addCylinder / addCone / addSphere` 便捷构建器。
 * - 支持可选 `nodeId` GPU 矩阵挂接，节点移动时零 CPU 顶点重建。
 */

import { INVALID_ID } from './LevelPageAllocator.js';
import {
  defineStruct,
  EngineUniformSchema,
  SceneUniformSchema,
  SceneNodeSchema,
  ViewUniformSchema,
} from '../rhi/StructSchema.js';
import { getSharedLayouts } from '../rhi/SharedLayouts.js';

export const Primitives3DUniformSchema = defineStruct('Primitives3DUniforms', [
  ['tint', 'vec4f'],
  ['nodeId', 'u32'],
  ['useNodeTransform', 'u32'],
  ['shading', 'f32'],
  ['pad0', 'u32'],
]);

function buildPrimitives3DWGSL() {
  return /* wgsl */ `
${EngineUniformSchema.wgsl}
${SceneUniformSchema.wgsl}
${SceneNodeSchema.wgsl}
${ViewUniformSchema.wgsl}
${Primitives3DUniformSchema.wgsl}

@group(0) @binding(0) var<uniform> uEngine : EngineUniforms;
@group(1) @binding(0) var<uniform> uScene : SceneUniforms;
@group(1) @binding(1) var<storage, read> nodes : array<SceneNode>;
@group(1) @binding(2) var<uniform> uView : ViewUniforms;
@group(2) @binding(0) var<uniform> uPrim : Primitives3DUniforms;

struct VSIn {
  @location(0) position : vec3f,
  @location(1) color : vec4f,
};

struct VSOut {
  @builtin(position) clipPos : vec4f,
  @location(0) color : vec4f,
  @location(1) worldPos : vec3f,
};

@vertex
fn vs_main(in : VSIn) -> VSOut {
  var worldPos = vec4f(in.position, 1.0);
  if (uPrim.useNodeTransform != 0u) {
    worldPos = nodes[uPrim.nodeId].worldMatrix * worldPos;
  }
  var out : VSOut;
  out.clipPos = uView.viewProj * worldPos;
  out.color = in.color * uPrim.tint;
  out.worldPos = worldPos.xyz;
  return out;
}

@fragment
fn fs_main(in : VSOut) -> @location(0) vec4f {
  var rgb = in.color.rgb;
  if (uPrim.shading > 0.001) {
    let dx = dpdx(in.worldPos);
    let dy = dpdy(in.worldPos);
    let n = normalize(cross(dx, dy));
    let lightDir = normalize(vec3f(0.45, 0.82, 0.35));
    let ndl = abs(dot(n, lightDir));
    let shade = mix(1.0, 0.45 + 0.55 * ndl, clamp(uPrim.shading, 0.0, 1.0));
    rgb = rgb * shade;
  }
  return vec4f(rgb, in.color.a);
}
`;
}

/** @type {WeakMap<import('../rhi/GPUContext.js').GPUContext, Promise<object>>} */
const sharedPrimitivesPipelineCache = new WeakMap();

async function getSharedPrimitivesPipelines(gpu) {
  let promise = sharedPrimitivesPipelineCache.get(gpu);
  if (promise) return promise;

  promise = (async () => {
    const { device } = gpu;
    const layouts = getSharedLayouts(gpu);

    const primGroup2Layout = device.createBindGroupLayout({
      label: 'Primitives3D_Group2Layout',
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: 'uniform', minBindingSize: Primitives3DUniformSchema.byteSize },
        },
      ],
    });

    const pipelineLayout = device.createPipelineLayout({
      label: 'Primitives3D_PipelineLayout',
      bindGroupLayouts: [
        layouts.engineGroupLayout,
        layouts.forwardViewGroup1Layout,
        primGroup2Layout,
      ],
    });

    const shaderModule = await gpu.createShaderModule('Primitives3DShader', buildPrimitives3DWGSL());

    const vertexBuffers = [
      {
        arrayStride: 12,
        stepMode: 'vertex',
        attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }],
      },
      {
        arrayStride: 16,
        stepMode: 'vertex',
        attributes: [{ shaderLocation: 1, offset: 0, format: 'float32x4' }],
      },
    ];

    const blend = {
      color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
      alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    };

    const makePipeline = (label, { depthCompare, depthWriteEnabled, cullMode }) =>
      gpu.trackValidation(`Create_${label}`, () =>
        device.createRenderPipeline({
          label,
          layout: pipelineLayout,
          vertex: {
            module: shaderModule,
            entryPoint: 'vs_main',
            buffers: vertexBuffers,
          },
          fragment: {
            module: shaderModule,
            entryPoint: 'fs_main',
            targets: [{ format: 'rgba16float', blend }],
          },
          primitive: {
            topology: 'triangle-list',
            cullMode,
          },
          depthStencil: {
            format: 'depth32float',
            depthWriteEnabled,
            depthCompare,
          },
        })
      );

    // Reversed-Z：近 1.0 远 0.0
    const translucentPipeline = makePipeline('Primitives3D_TranslucentPipeline', {
      depthCompare: 'greater-equal',
      depthWriteEnabled: false,
      cullMode: 'none',
    });
    const solidPipeline = makePipeline('Primitives3D_SolidPipeline', {
      depthCompare: 'greater-equal',
      depthWriteEnabled: true,
      cullMode: 'back',
    });
    const xrayPipeline = makePipeline('Primitives3D_XRayPipeline', {
      depthCompare: 'always',
      depthWriteEnabled: false,
      cullMode: 'none',
    });

    return {
      primGroup2Layout,
      translucentPipeline,
      solidPipeline,
      xrayPipeline,
    };
  })();

  sharedPrimitivesPipelineCache.set(gpu, promise);
  return promise;
}

/**
 * 规范化颜色参数为 [r, g, b, a]。
 * @param {ArrayLike<number>} color
 * @returns {[number, number, number, number]}
 */
function normalizeColor4(color) {
  return [
    color[0] ?? 1,
    color[1] ?? 1,
    color[2] ?? 1,
    color.length >= 4 ? color[3] : 1,
  ];
}

export class Primitives3D {
  /**
   * @param {import('../rhi/GPUContext.js').GPUContext} gpu
   * @param {{
   *   label?: string,
   *   visible?: boolean,
   *   depthTest?: boolean,
   *   depthWrite?: boolean,
   *   shading?: number,
   *   nodeId?: number,
   *   tint?: [number, number, number, number],
   *   initialTriangleCapacity?: number,
   * }} [options]
   */
  constructor(gpu, options = {}) {
    this.gpu = gpu;
    this.label = options.label ?? 'Primitives3D';
    this.visible = options.visible ?? true;
    this.depthTest = options.depthTest ?? true;
    this.depthWrite = options.depthWrite ?? false;
    this._shading = options.shading ?? 0.0;
    this._nodeId = options.nodeId ?? INVALID_ID;
    this._tint = new Float32Array(options.tint ?? [1, 1, 1, 1]);

    this._pipelines = null;
    this._uniformBuffer = null;
    this._uniformBindGroup = null;
    this._uniformStaging = Primitives3DUniformSchema.createArray(1);
    this._uniformDirty = true;

    this._posBuffer = null;
    this._colorBuffer = null;
    this._capacityTriangles = 0;
    this._initialCapacity = Math.max(16, (options.initialTriangleCapacity ?? 256) | 0);
    this.numTriangles = 0;

    /** @type {number[]} */
    this._buildPos = [];
    /** @type {number[]} */
    this._buildColor = [];
    this._builderDirty = false;
    this._initialized = false;
    this._disposed = false;
  }

  get nodeId() {
    return this._nodeId;
  }

  set nodeId(v) {
    const next = v === undefined || v === null ? INVALID_ID : (v >>> 0);
    if (next !== this._nodeId) {
      this._nodeId = next;
      this._uniformDirty = true;
    }
  }

  get shading() {
    return this._shading;
  }

  set shading(v) {
    const next = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
    if (next !== this._shading) {
      this._shading = next;
      this._uniformDirty = true;
    }
  }

  /**
   * @param {number} r
   * @param {number} g
   * @param {number} b
   * @param {number} [a=1]
   */
  setTint(r, g, b, a = 1) {
    this._tint[0] = r;
    this._tint[1] = g;
    this._tint[2] = b;
    this._tint[3] = a;
    this._uniformDirty = true;
  }

  async init() {
    if (this._initialized || this._disposed) return this;
    this._pipelines = await getSharedPrimitivesPipelines(this.gpu);
    const { device } = this.gpu;

    this._uniformBuffer = device.createBuffer({
      label: `${this.label}_UniformBuffer`,
      size: Primitives3DUniformSchema.byteSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this._uniformBindGroup = device.createBindGroup({
      label: `${this.label}_UniformBindGroup`,
      layout: this._pipelines.primGroup2Layout,
      entries: [{ binding: 0, resource: { buffer: this._uniformBuffer } }],
    });

    this._ensureCapacity(this._initialCapacity);
    this._uploadUniforms();
    this._initialized = true;
    return this;
  }

  _ensureCapacity(minTriangles) {
    if (minTriangles <= this._capacityTriangles && this._posBuffer && this._colorBuffer) return;
    let nextCap = Math.max(this._initialCapacity, this._capacityTriangles || 16);
    while (nextCap < minTriangles) nextCap *= 2;

    this._posBuffer?.destroy();
    this._colorBuffer?.destroy();

    const { device } = this.gpu;
    // 每个三角形 3 顶点：position 3 * 12B = 36B，color 3 * 16B = 48B
    this._posBuffer = device.createBuffer({
      label: `${this.label}_PosBuffer`,
      size: nextCap * 36,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    this._colorBuffer = device.createBuffer({
      label: `${this.label}_ColorBuffer`,
      size: nextCap * 48,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    this._capacityTriangles = nextCap;
  }

  _uploadUniforms() {
    if (!this._uniformBuffer) return;
    const f32 = this._uniformStaging.f32;
    const u32 = this._uniformStaging.u32;
    const fOff = Primitives3DUniformSchema.f32Offsets;
    const uOff = Primitives3DUniformSchema.u32Offsets;

    f32[fOff.tint] = this._tint[0];
    f32[fOff.tint + 1] = this._tint[1];
    f32[fOff.tint + 2] = this._tint[2];
    f32[fOff.tint + 3] = this._tint[3];
    u32[uOff.nodeId] = this._nodeId;
    u32[uOff.useNodeTransform] = this._nodeId !== INVALID_ID ? 1 : 0;
    f32[fOff.shading] = this._shading;
    u32[uOff.pad0] = 0;

    this.gpu.device.queue.writeBuffer(this._uniformBuffer, 0, this._uniformStaging.buffer);
    this._uniformDirty = false;
  }

  /**
   * 批量直传三角形顶点位置（每三角形 9 float）与 RGBA 颜色（每三角形 12 float）。
   * @param {Float32Array} positions
   * @param {Float32Array} colors
   * @param {number} [numTriangles]
   */
  setTriangles(positions, colors, numTriangles = Math.floor(positions.length / 9)) {
    this._buildPos.length = 0;
    this._buildColor.length = 0;
    this._builderDirty = false;

    const count = Math.max(0, numTriangles | 0);
    this.numTriangles = count;
    if (count === 0 || !this._initialized) return;

    this._ensureCapacity(count);
    const { queue } = this.gpu.device;
    queue.writeBuffer(this._posBuffer, 0, positions.buffer, positions.byteOffset, count * 36);
    queue.writeBuffer(this._colorBuffer, 0, colors.buffer, colors.byteOffset, count * 48);
  }

  /** 清空便捷构建器累积的图元 */
  clear() {
    this._buildPos.length = 0;
    this._buildColor.length = 0;
    this.numTriangles = 0;
    this._builderDirty = true;
  }

  /**
   * 追加单个三角形。
   * @param {ArrayLike<number>} a
   * @param {ArrayLike<number>} b
   * @param {ArrayLike<number>} c
   * @param {ArrayLike<number>} [color]
   */
  addTriangle(a, b, c, color = [0.2, 0.6, 1.0, 0.4]) {
    const [r, g, bl, al] = normalizeColor4(color);
    this._buildPos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    this._buildColor.push(r, g, bl, al, r, g, bl, al, r, g, bl, al);
    this._builderDirty = true;
  }

  /**
   * 追加四边形（按 a-b-c、a-c-d 拆分）。
   * @param {ArrayLike<number>} a
   * @param {ArrayLike<number>} b
   * @param {ArrayLike<number>} c
   * @param {ArrayLike<number>} d
   * @param {ArrayLike<number>} [color]
   */
  addQuad(a, b, c, d, color = [0.2, 0.6, 1.0, 0.4]) {
    this.addTriangle(a, b, c, color);
    this.addTriangle(a, c, d, color);
  }

  /**
   * 追加凸多边形（扇形三角化）。
   * @param {ArrayLike<ArrayLike<number>>} verts
   * @param {ArrayLike<number>} [color]
   */
  addPolygon(verts, color = [0.2, 0.6, 1.0, 0.4]) {
    const n = verts.length;
    if (n < 3) return;
    for (let i = 1; i < n - 1; i++) {
      this.addTriangle(verts[0], verts[i], verts[i + 1], color);
    }
  }

  /**
   * 追加 XZ 平面实心圆盘（常用于 MOBA 圆形技能预警）。
   * @param {ArrayLike<number>} center
   * @param {number} radius
   * @param {ArrayLike<number>} [color]
   * @param {number} [segments=32]
   */
  addDisk(center, radius, color = [0.2, 0.6, 1.0, 0.4], segments = 32) {
    this.addSector(center, radius, 0, Math.PI * 2, color, segments);
  }

  /**
   * 追加 XZ 平面扇形（常用于 MOBA 锥形技能预警）。
   * @param {ArrayLike<number>} center
   * @param {number} radius
   * @param {number} startAngle
   * @param {number} endAngle
   * @param {ArrayLike<number>} [color]
   * @param {number} [segments=24]
   */
  addSector(center, radius, startAngle, endAngle, color = [1.0, 0.35, 0.2, 0.35], segments = 24) {
    const cx = center[0], cy = center[1], cz = center[2];
    const step = (endAngle - startAngle) / segments;
    for (let i = 0; i < segments; i++) {
      const a0 = startAngle + i * step;
      const a1 = a0 + step;
      this.addTriangle(
        [cx, cy, cz],
        [cx + Math.cos(a0) * radius, cy, cz + Math.sin(a0) * radius],
        [cx + Math.cos(a1) * radius, cy, cz + Math.sin(a1) * radius],
        color
      );
    }
  }

  /**
   * 追加 XZ 平面圆环。
   * @param {ArrayLike<number>} center
   * @param {number} innerRadius
   * @param {number} outerRadius
   * @param {ArrayLike<number>} [color]
   * @param {number} [segments=32]
   */
  addRing(center, innerRadius, outerRadius, color = [0.2, 0.85, 1.0, 0.45], segments = 32) {
    const cx = center[0], cy = center[1], cz = center[2];
    const step = (Math.PI * 2) / segments;
    for (let i = 0; i < segments; i++) {
      const a0 = i * step;
      const a1 = a0 + step;
      const c0 = Math.cos(a0), s0 = Math.sin(a0);
      const c1 = Math.cos(a1), s1 = Math.sin(a1);
      this.addQuad(
        [cx + c0 * innerRadius, cy, cz + s0 * innerRadius],
        [cx + c0 * outerRadius, cy, cz + s0 * outerRadius],
        [cx + c1 * outerRadius, cy, cz + s1 * outerRadius],
        [cx + c1 * innerRadius, cy, cz + s1 * innerRadius],
        color
      );
    }
  }

  /**
   * 追加轴对齐长方体（CCW 外法线）。
   * @param {ArrayLike<number>} center
   * @param {ArrayLike<number>} halfExtents
   * @param {ArrayLike<number>} [color]
   */
  addBox(center, halfExtents, color = [0.3, 0.7, 1.0, 0.5]) {
    const cx = center[0], cy = center[1], cz = center[2];
    const hx = halfExtents[0], hy = halfExtents[1], hz = halfExtents[2];
    const v = [
      [cx - hx, cy - hy, cz - hz],
      [cx + hx, cy - hy, cz - hz],
      [cx + hx, cy + hy, cz - hz],
      [cx - hx, cy + hy, cz - hz],
      [cx - hx, cy - hy, cz + hz],
      [cx + hx, cy - hy, cz + hz],
      [cx + hx, cy + hy, cz + hz],
      [cx - hx, cy + hy, cz + hz],
    ];
    this.addQuad(v[3], v[7], v[6], v[2], color); // +Y
    this.addQuad(v[0], v[1], v[5], v[4], color); // -Y
    this.addQuad(v[4], v[5], v[6], v[7], color); // +Z
    this.addQuad(v[1], v[0], v[3], v[2], color); // -Z
    this.addQuad(v[5], v[1], v[2], v[6], color); // +X
    this.addQuad(v[0], v[4], v[7], v[3], color); // -X
  }

  /**
   * 追加沿 Y 轴的实心圆柱体。
   * @param {ArrayLike<number>} center
   * @param {number} radius
   * @param {number} height
   * @param {ArrayLike<number>} [color]
   * @param {number} [segments=20]
   */
  addCylinder(center, radius, height, color = [0.3, 0.7, 1.0, 0.5], segments = 20) {
    const cx = center[0], cy = center[1], cz = center[2];
    const y0 = cy - height * 0.5;
    const y1 = cy + height * 0.5;
    const step = (Math.PI * 2) / segments;
    for (let i = 0; i < segments; i++) {
      const a0 = i * step;
      const a1 = a0 + step;
      const x0 = cx + Math.cos(a0) * radius, z0 = cz + Math.sin(a0) * radius;
      const x1 = cx + Math.cos(a1) * radius, z1 = cz + Math.sin(a1) * radius;
      this.addQuad([x0, y0, z0], [x1, y0, z1], [x1, y1, z1], [x0, y1, z0], color);
      this.addTriangle([cx, y1, cz], [x0, y1, z0], [x1, y1, z1], color);
      this.addTriangle([cx, y0, cz], [x1, y0, z1], [x0, y0, z0], color);
    }
  }

  /**
   * 追加沿 +Y 轴的实心圆锥体。
   * @param {ArrayLike<number>} baseCenter
   * @param {number} radius
   * @param {number} height
   * @param {ArrayLike<number>} [color]
   * @param {number} [segments=20]
   */
  addCone(baseCenter, radius, height, color = [1.0, 0.6, 0.2, 0.7], segments = 20) {
    const cx = baseCenter[0], cy = baseCenter[1], cz = baseCenter[2];
    const tip = [cx, cy + height, cz];
    const step = (Math.PI * 2) / segments;
    for (let i = 0; i < segments; i++) {
      const a0 = i * step;
      const a1 = a0 + step;
      const p0 = [cx + Math.cos(a0) * radius, cy, cz + Math.sin(a0) * radius];
      const p1 = [cx + Math.cos(a1) * radius, cy, cz + Math.sin(a1) * radius];
      this.addTriangle(p0, p1, tip, color);
      this.addTriangle([cx, cy, cz], p1, p0, color);
    }
  }

  /**
   * 追加 UV 球体。
   * @param {ArrayLike<number>} center
   * @param {number} radius
   * @param {ArrayLike<number>} [color]
   * @param {number} [latSegments=10]
   * @param {number} [lonSegments=16]
   */
  addSphere(center, radius, color = [0.3, 0.8, 1.0, 0.5], latSegments = 10, lonSegments = 16) {
    const cx = center[0], cy = center[1], cz = center[2];
    const pt = (lat, lon) => {
      const theta = (lat / latSegments) * Math.PI;
      const phi = (lon / lonSegments) * Math.PI * 2;
      const st = Math.sin(theta);
      return [
        cx + radius * st * Math.cos(phi),
        cy + radius * Math.cos(theta),
        cz + radius * st * Math.sin(phi),
      ];
    };
    for (let lat = 0; lat < latSegments; lat++) {
      for (let lon = 0; lon < lonSegments; lon++) {
        const a = pt(lat, lon);
        const b = pt(lat + 1, lon);
        const c = pt(lat + 1, lon + 1);
        const d = pt(lat, lon + 1);
        if (lat > 0) this.addTriangle(a, b, d, color);
        if (lat < latSegments - 1) this.addTriangle(b, c, d, color);
      }
    }
  }

  /** 将便捷构建器累积的三角形提交至 GPU（`encodeRender` 也会按需自动调用） */
  upload() {
    if (!this._builderDirty) return;
    const count = Math.floor(this._buildPos.length / 9);
    this.numTriangles = count;
    this._builderDirty = false;
    if (count === 0) return;

    const posArr = new Float32Array(this._buildPos);
    const colArr = new Float32Array(this._buildColor);
    this._ensureCapacity(count);
    const { queue } = this.gpu.device;
    queue.writeBuffer(this._posBuffer, 0, posArr);
    queue.writeBuffer(this._colorBuffer, 0, colArr);
  }

  /**
   * 由 `DeferredRenderer` 在 ForwardTransparentPass 自动调用。
   * @param {GPURenderPassEncoder} pass
   * @param {{ engineGroup0: GPUBindGroup, forwardViewGroup1: GPUBindGroup, viewDynOffset: number }} ctx
   */
  encodeRender(pass, ctx) {
    if (this._disposed || !this.visible || !this._initialized) return;
    if (this._builderDirty) this.upload();
    if (this.numTriangles <= 0) return;
    if (this._uniformDirty) this._uploadUniforms();

    const pipeline = !this.depthTest
      ? this._pipelines.xrayPipeline
      : this.depthWrite
      ? this._pipelines.solidPipeline
      : this._pipelines.translucentPipeline;

    pass.setPipeline(pipeline);
    pass.setBindGroup(0, ctx.engineGroup0);
    pass.setBindGroup(1, ctx.forwardViewGroup1, [ctx.viewDynOffset]);
    pass.setBindGroup(2, this._uniformBindGroup);
    pass.setVertexBuffer(0, this._posBuffer);
    pass.setVertexBuffer(1, this._colorBuffer);
    pass.draw(this.numTriangles * 3, 1, 0, 0);
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this._posBuffer?.destroy();
    this._colorBuffer?.destroy();
    this._uniformBuffer?.destroy();
    this._posBuffer = null;
    this._colorBuffer = null;
    this._uniformBuffer = null;
    this._uniformBindGroup = null;
    this.numTriangles = 0;
  }
}
