/**
 * Lines3D：通用、可插拔的 3D 线框渲染对象（不硬编码进 DeferredRenderer）。
 *
 * 特点：
 * - 通过 `scene.addForwardRenderable(lines)` 注册到任意 Scene，在 ForwardTransparentPass 自动渲染（支持多相机与 Reversed-Z）。
 * - 双流顶点布局（Stream 0: position vec3f, Stream 1: color vec3f），与 `crashcat.debug` 输出的 `{ vertices, colors, numLines }` 原生 1:1 零重排对齐。
 * - 同时支持：
 *   1. `setLines(vertices, colors, numLines)` 直接上传 Float32Array（适合静态/动态碰撞线框、导航网格等批量数据）
 *   2. `clear() / addLine() / addBox() / addWireBox() / addCircle() / addSphere() / addAxes() / addGrid()` 便捷构建接口
 * - 支持可选 `nodeId` 挂接：指定有效 `nodeId` 时由 GPU 顶点着色器直接乘以 `nodes[nodeId].worldMatrix`，节点移动时零 CPU 顶点重建。
 * - 支持 `depthTest: true`（Reversed-Z 正常遮挡）与 `depthTest: false`（X 光透视叠加）无缝切换。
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

export const Lines3DUniformSchema = defineStruct('Lines3DUniforms', [
  ['tint', 'vec4f'],
  ['nodeId', 'u32'],
  ['useNodeTransform', 'u32'],
  ['pad0', 'u32'],
  ['pad1', 'u32'],
]);

function buildLines3DWGSL() {
  return /* wgsl */ `
${EngineUniformSchema.wgsl}
${SceneUniformSchema.wgsl}
${SceneNodeSchema.wgsl}
${ViewUniformSchema.wgsl}
${Lines3DUniformSchema.wgsl}

@group(0) @binding(0) var<uniform> uEngine : EngineUniforms;
@group(1) @binding(0) var<uniform> uScene : SceneUniforms;
@group(1) @binding(1) var<storage, read> nodes : array<SceneNode>;
@group(2) @binding(0) var<uniform> uView : ViewUniforms;
@group(3) @binding(0) var<uniform> uLines : Lines3DUniforms;

struct VSIn {
  @location(0) position : vec3f,
  @location(1) color : vec3f,
};

struct VSOut {
  @builtin(position) clipPos : vec4f,
  @location(0) color : vec4f,
};

@vertex
fn vs_main(in : VSIn) -> VSOut {
  var worldPos = vec4f(in.position, 1.0);
  if (uLines.useNodeTransform != 0u) {
    worldPos = nodes[uLines.nodeId].worldMatrix * worldPos;
  }
  var out : VSOut;
  out.clipPos = uView.viewProj * worldPos;
  out.color = vec4f(in.color * uLines.tint.rgb, uLines.tint.a);
  return out;
}

@fragment
fn fs_main(in : VSOut) -> @location(0) vec4f {
  return in.color;
}
`;
}

/** @type {WeakMap<import('../rhi/GPUContext.js').GPUContext, Promise<object>>} */
const sharedLinesPipelineCache = new WeakMap();

async function getSharedLinesPipelines(gpu) {
  let promise = sharedLinesPipelineCache.get(gpu);
  if (promise) return promise;

  promise = (async () => {
    const { device } = gpu;
    const layouts = getSharedLayouts(gpu);

    const linesGroup3Layout = device.createBindGroupLayout({
      label: 'Lines3D_Group3Layout',
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: 'uniform', minBindingSize: Lines3DUniformSchema.byteSize },
        },
      ],
    });

    const pipelineLayout = device.createPipelineLayout({
      label: 'Lines3D_PipelineLayout',
      bindGroupLayouts: [
        layouts.engineGroupLayout,
        layouts.sceneReadGroup1Layout,
        layouts.particleRenderViewGroup2Layout,
        linesGroup3Layout,
      ],
    });

    const shaderModule = await gpu.createShaderModule('Lines3DShader', buildLines3DWGSL());

    const vertexBuffers = [
      {
        arrayStride: 12,
        stepMode: 'vertex',
        attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }],
      },
      {
        arrayStride: 12,
        stepMode: 'vertex',
        attributes: [{ shaderLocation: 1, offset: 0, format: 'float32x3' }],
      },
    ];

    const blend = {
      color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
      alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    };

    const makePipeline = (label, depthCompare) =>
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
            topology: 'line-list',
            cullMode: 'none',
          },
          depthStencil: {
            format: 'depth32float',
            depthWriteEnabled: false,
            depthCompare,
          },
        })
      );

    // Reversed-Z：近 1.0 远 0.0，depthCompare = 'greater-equal' 正常遮挡，'always' 透视叠加
    const depthPipeline = makePipeline('Lines3D_DepthPipeline', 'greater-equal');
    const xrayPipeline = makePipeline('Lines3D_XRayPipeline', 'always');

    return {
      linesGroup3Layout,
      depthPipeline,
      xrayPipeline,
    };
  })();

  sharedLinesPipelineCache.set(gpu, promise);
  return promise;
}

export class Lines3D {
  /**
   * @param {import('../rhi/GPUContext.js').GPUContext} gpu
   * @param {{
   *   label?: string,
   *   visible?: boolean,
   *   depthTest?: boolean,
   *   nodeId?: number,
   *   tint?: [number, number, number, number],
   *   initialLineCapacity?: number,
   * }} [options]
   */
  constructor(gpu, options = {}) {
    this.gpu = gpu;
    this.label = options.label ?? 'Lines3D';
    this.visible = options.visible ?? true;
    this.depthTest = options.depthTest ?? true;
    this._nodeId = options.nodeId ?? INVALID_ID;
    this._tint = new Float32Array(options.tint ?? [1, 1, 1, 1]);

    this._pipelines = null;
    this._uniformBuffer = null;
    this._uniformBindGroup = null;
    this._uniformStaging = Lines3DUniformSchema.createArray(1);
    this._uniformDirty = true;

    this._posBuffer = null;
    this._colorBuffer = null;
    this._capacityLines = 0;
    this._initialCapacity = Math.max(16, (options.initialLineCapacity ?? 256) | 0);
    this.numLines = 0;

    // 便捷构建器 CPU 暂存数组
    this._buildPos = [];
    this._buildColor = [];
    this._builderDirty = false;
    this._initialized = false;
    this._disposed = false;
  }

  get nodeId() {
    return this._nodeId;
  }

  set nodeId(value) {
    const next = value ?? INVALID_ID;
    if (next !== this._nodeId) {
      this._nodeId = next;
      this._uniformDirty = true;
    }
  }

  /**
   * 设置颜色倍乘（支持 >1.0 的 HDR 发光与 alpha 透明度）。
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
    if (this._initialized) return this;
    this._pipelines = await getSharedLinesPipelines(this.gpu);
    const { device } = this.gpu;

    this._uniformBuffer = device.createBuffer({
      label: `${this.label}_Uniforms`,
      size: Lines3DUniformSchema.byteSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this._uniformBindGroup = device.createBindGroup({
      label: `${this.label}_Group3`,
      layout: this._pipelines.linesGroup3Layout,
      entries: [{ binding: 0, resource: { buffer: this._uniformBuffer } }],
    });

    this._ensureCapacity(this._initialCapacity);
    this._uploadUniforms();
    this._initialized = true;
    return this;
  }

  _ensureCapacity(lineCount) {
    if (lineCount <= this._capacityLines && this._posBuffer && this._colorBuffer) return;
    let nextCap = Math.max(this._initialCapacity, this._capacityLines || this._initialCapacity);
    while (nextCap < lineCount) nextCap *= 2;

    this._posBuffer?.destroy();
    this._colorBuffer?.destroy();

    const byteSize = nextCap * 2 * 12; // 2 vertices/line * 3 floats * 4 bytes
    const { device } = this.gpu;
    this._posBuffer = device.createBuffer({
      label: `${this.label}_Positions`,
      size: byteSize,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    this._colorBuffer = device.createBuffer({
      label: `${this.label}_Colors`,
      size: byteSize,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    this._capacityLines = nextCap;
  }

  _uploadUniforms() {
    if (!this._uniformBuffer) return;
    const { f32, u32, buffer } = this._uniformStaging;
    const fOff = Lines3DUniformSchema.f32Offsets;
    const uOff = Lines3DUniformSchema.u32Offsets;

    f32.set(this._tint, fOff.tint);
    const hasNode = this._nodeId !== INVALID_ID;
    u32[uOff.nodeId] = hasNode ? (this._nodeId >>> 0) : 0;
    u32[uOff.useNodeTransform] = hasNode ? 1 : 0;
    u32[uOff.pad0] = 0;
    u32[uOff.pad1] = 0;

    this.gpu.device.queue.writeBuffer(this._uniformBuffer, 0, buffer);
    this._uniformDirty = false;
  }

  /**
   * 直接上传线段数组（与 `crashcat.debug` 返回的 `{ vertices, colors, numLines }` 格式 1:1 对齐）。
   *
   * @param {Float32Array | number[]} vertices `[ax,ay,az, bx,by,bz, ...]`
   * @param {Float32Array | number[]} colors `[r,g,b, r,g,b, ...]`
   * @param {number} [numLines] 缺省按 `vertices.length / 6` 推导
   */
  setLines(vertices, colors, numLines = Math.floor((vertices?.length ?? 0) / 6)) {
    this._builderDirty = false;
    this._buildPos.length = 0;
    this._buildColor.length = 0;

    const count = Math.max(0, numLines | 0);
    this.numLines = count;
    if (count === 0) return;

    const floatCount = count * 6;
    const posArr = vertices instanceof Float32Array ? vertices : new Float32Array(vertices);
    const colArr = colors instanceof Float32Array ? colors : new Float32Array(colors);

    this._ensureCapacity(count);
    const { queue } = this.gpu.device;
    queue.writeBuffer(this._posBuffer, 0, posArr, 0, floatCount);
    queue.writeBuffer(this._colorBuffer, 0, colArr, 0, floatCount);
  }

  /** 清空便捷构建器缓冲 */
  clear() {
    this._buildPos.length = 0;
    this._buildColor.length = 0;
    this._builderDirty = true;
    this.numLines = 0;
  }

  /**
   * 追加一条线段。
   * @param {ArrayLike<number>} a `[x, y, z]`
   * @param {ArrayLike<number>} b `[x, y, z]`
   * @param {ArrayLike<number>} [color] `[r, g, b]`
   * @param {ArrayLike<number>} [colorB] 可选终点颜色
   */
  addLine(a, b, color = [1, 1, 1], colorB = color) {
    this._buildPos.push(a[0], a[1], a[2], b[0], b[1], b[2]);
    this._buildColor.push(color[0], color[1], color[2], colorB[0], colorB[1], colorB[2]);
    this._builderDirty = true;
  }

  /**
   * 追加轴对齐包围盒（AABB）。
   * @param {ArrayLike<number>} min
   * @param {ArrayLike<number>} max
   * @param {ArrayLike<number>} [color]
   */
  addBox(min, max, color = [0, 1, 0]) {
    const x0 = min[0], y0 = min[1], z0 = min[2];
    const x1 = max[0], y1 = max[1], z1 = max[2];
    const p000 = [x0, y0, z0], p100 = [x1, y0, z0], p110 = [x1, y1, z0], p010 = [x0, y1, z0];
    const p001 = [x0, y0, z1], p101 = [x1, y0, z1], p111 = [x1, y1, z1], p011 = [x0, y1, z1];
    // 底面
    this.addLine(p000, p100, color);
    this.addLine(p100, p101, color);
    this.addLine(p101, p001, color);
    this.addLine(p001, p000, color);
    // 顶面
    this.addLine(p010, p110, color);
    this.addLine(p110, p111, color);
    this.addLine(p111, p011, color);
    this.addLine(p011, p010, color);
    // 竖边
    this.addLine(p000, p010, color);
    this.addLine(p100, p110, color);
    this.addLine(p101, p111, color);
    this.addLine(p001, p011, color);
  }

  /**
   * 按中心点与半尺寸追加线框盒。
   * @param {ArrayLike<number>} center
   * @param {ArrayLike<number>} halfExtents
   * @param {ArrayLike<number>} [color]
   */
  addWireBox(center, halfExtents, color = [0, 1, 0]) {
    this.addBox(
      [center[0] - halfExtents[0], center[1] - halfExtents[1], center[2] - halfExtents[2]],
      [center[0] + halfExtents[0], center[1] + halfExtents[1], center[2] + halfExtents[2]],
      color
    );
  }

  /**
   * 追加 3D 圆环。
   * @param {ArrayLike<number>} center
   * @param {ArrayLike<number>} normal 法线方向
   * @param {number} radius
   * @param {ArrayLike<number>} [color]
   * @param {number} [segments=24]
   */
  addCircle(center, normal, radius, color = [1, 1, 0], segments = 24) {
    const nLen = Math.hypot(normal[0], normal[1], normal[2]) || 1;
    const nx = normal[0] / nLen, ny = normal[1] / nLen, nz = normal[2] / nLen;
    // 构造与 normal 正交的局部基 (u, v)
    const refX = Math.abs(ny) < 0.9 ? 0 : 1;
    const refY = Math.abs(ny) < 0.9 ? 1 : 0;
    const refZ = 0;
    let ux = ny * refZ - nz * refY;
    let uy = nz * refX - nx * refZ;
    let uz = nx * refY - ny * refX;
    const uLen = Math.hypot(ux, uy, uz) || 1;
    ux /= uLen; uy /= uLen; uz /= uLen;
    const vx = ny * uz - nz * uy;
    const vy = nz * ux - nx * uz;
    const vz = nx * uy - ny * ux;

    const step = (Math.PI * 2) / segments;
    let prevX = center[0] + ux * radius;
    let prevY = center[1] + uy * radius;
    let prevZ = center[2] + uz * radius;
    for (let i = 1; i <= segments; i++) {
      const a = i * step;
      const ca = Math.cos(a) * radius;
      const sa = Math.sin(a) * radius;
      const px = center[0] + ux * ca + vx * sa;
      const py = center[1] + uy * ca + vy * sa;
      const pz = center[2] + uz * ca + vz * sa;
      this.addLine([prevX, prevY, prevZ], [px, py, pz], color);
      prevX = px; prevY = py; prevZ = pz;
    }
  }

  /**
   * 追加 3 正交圆环组成的球体线框。
   * @param {ArrayLike<number>} center
   * @param {number} radius
   * @param {ArrayLike<number>} [color]
   * @param {number} [segments=20]
   */
  addSphere(center, radius, color = [0, 0.85, 1], segments = 20) {
    this.addCircle(center, [1, 0, 0], radius, color, segments);
    this.addCircle(center, [0, 1, 0], radius, color, segments);
    this.addCircle(center, [0, 0, 1], radius, color, segments);
  }

  /**
   * 追加 RGB 三轴坐标架（X=红, Y=绿, Z=蓝）。
   * @param {ArrayLike<number>} [origin]
   * @param {number} [length=1]
   */
  addAxes(origin = [0, 0, 0], length = 1) {
    const ox = origin[0], oy = origin[1], oz = origin[2];
    this.addLine([ox, oy, oz], [ox + length, oy, oz], [1, 0.2, 0.2]);
    this.addLine([ox, oy, oz], [ox, oy + length, oz], [0.2, 1, 0.2]);
    this.addLine([ox, oy, oz], [ox, oy, oz + length], [0.25, 0.55, 1]);
  }

  /**
   * 追加 XZ 平面参考网格。
   * @param {number} [size=10]
   * @param {number} [divisions=10]
   * @param {ArrayLike<number>} [color]
   * @param {number} [y=0]
   */
  addGrid(size = 10, divisions = 10, color = [0.35, 0.38, 0.44], y = 0) {
    const half = size * 0.5;
    const step = size / divisions;
    for (let i = 0; i <= divisions; i++) {
      const t = -half + i * step;
      this.addLine([-half, y, t], [half, y, t], color);
      this.addLine([t, y, -half], [t, y, half], color);
    }
  }

  /** 将便捷构建器累积的线段提交至 GPU（`encodeRender` 也会按需自动调用） */
  upload() {
    if (!this._builderDirty) return;
    const count = Math.floor(this._buildPos.length / 6);
    this.numLines = count;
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
   * @param {{ engineGroup0: GPUBindGroup, sceneReadGroup1: GPUBindGroup, viewGroup2: GPUBindGroup, viewDynOffset: number }} ctx
   */
  encodeRender(pass, ctx) {
    if (this._disposed || !this.visible || !this._initialized) return;
    if (this._builderDirty) this.upload();
    if (this.numLines <= 0) return;
    if (this._uniformDirty) this._uploadUniforms();

    const pipeline = this.depthTest ? this._pipelines.depthPipeline : this._pipelines.xrayPipeline;
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, ctx.engineGroup0);
    pass.setBindGroup(1, ctx.sceneReadGroup1);
    pass.setBindGroup(2, ctx.viewGroup2, [ctx.viewDynOffset]);
    pass.setBindGroup(3, this._uniformBindGroup);
    pass.setVertexBuffer(0, this._posBuffer);
    pass.setVertexBuffer(1, this._colorBuffer);
    pass.draw(this.numLines * 2, 1, 0, 0);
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
    this.numLines = 0;
  }
}
