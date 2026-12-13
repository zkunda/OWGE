/**
 * GPUParticleSystem：
 * - 以组合方式通过 nodeId / targetNodeId 挂接到 Scene（不占 SceneNode、不进 SceneNode Culling）
 * - 3-Pass GPU 自驱环形 DeadList + Ping-Pong AliveList，CPU 零回读
 * - 多相机共享同一份粒子显存，各自在 Forward Transparent Pass 中按 uCamera 实时展开 Billboard
 */

import { INVALID_ID } from './LevelPageAllocator.js';
import {
  ParticleSchema,
  EmitterUniformSchema,
  ViewUniformSchema,
} from '../rhi/StructSchema.js';
import { getSharedLayouts } from '../rhi/SharedLayouts.js';
import { ShaderAssembler } from '../render/ShaderAssembler.js';

export const DefaultParticleEffect = {
  id: 'default_particle',
  blend: 'additive', // 'additive' | 'alpha'
};

function nextPowerOfTwo(v) {
  let n = Math.max(64, v | 0);
  n--;
  n |= n >> 1;
  n |= n >> 2;
  n |= n >> 4;
  n |= n >> 8;
  n |= n >> 16;
  return n + 1;
}

/** @type {WeakMap<import('../rhi/GPUContext.js').GPUContext, Promise<object>>} */
const sharedParticleBaseCache = new WeakMap();

async function getSharedParticleBase(gpu) {
  let promise = sharedParticleBaseCache.get(gpu);
  if (promise) return promise;

  promise = (async () => {
    const { device } = gpu;
    const layouts = getSharedLayouts(gpu);

    const prepareGroup0Layout = device.createBindGroupLayout({
      label: 'ParticlePrepareGroup0Layout',
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      ],
    });

    const simGroup2Layout = device.createBindGroupLayout({
      label: 'ParticleSimGroup2Layout',
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      ],
    });

    const renderViewGroup1Layout = layouts.forwardViewGroup1Layout;

    const renderEmitterGroup2Layout = device.createBindGroupLayout({
      label: 'ParticleRenderEmitterGroup2Layout',
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
      ],
    });

    // 注意：buildParticlePrepareShader 依赖 @group(1) nodes 但 cs_prepare 本身没用到，只传组0
    const prepareAsm = ShaderAssembler.buildParticlePrepareShader();
    const prepareMod = await gpu.createShaderModule('ParticlePrepareCS', prepareAsm.code, prepareAsm.sections);
    const preparePipeline = gpu.trackValidation('Create_ParticlePreparePipeline', () =>
      device.createComputePipeline({
        label: 'ParticlePreparePipeline',
        layout: device.createPipelineLayout({
          label: 'ParticlePreparePipelineLayout',
          bindGroupLayouts: [prepareGroup0Layout],
        }),
        compute: { module: prepareMod, entryPoint: 'cs_prepare' },
      })
    );

    const simPipelineLayout = device.createPipelineLayout({
      label: 'ParticleSimPipelineLayout',
      bindGroupLayouts: [
        layouts.engineGroupLayout,
        layouts.sceneReadGroup1Layout,
        simGroup2Layout,
      ],
    });

    const renderPipelineLayout = device.createPipelineLayout({
      label: 'ParticleRenderPipelineLayout',
      bindGroupLayouts: [
        layouts.engineGroupLayout,
        renderViewGroup1Layout,
        renderEmitterGroup2Layout,
      ],
    });

    // 默认 1x1 白色柔光粒子贴图与采样器
    const defaultTex = device.createTexture({
      label: 'DefaultParticleWhiteTex',
      size: [1, 1],
      format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    device.queue.writeTexture({ texture: defaultTex }, new Uint8Array([255, 255, 255, 255]), { bytesPerRow: 4 }, [1, 1]);
    const defaultSampler = device.createSampler({
      label: 'DefaultParticleSampler',
      magFilter: 'linear',
      minFilter: 'linear',
    });

    return {
      prepareGroup0Layout,
      simGroup2Layout,
      renderViewGroup1Layout,
      renderEmitterGroup3Layout: renderEmitterGroup2Layout,
      preparePipeline,
      simPipelineLayout,
      renderPipelineLayout,
      defaultTex,
      defaultTexView: defaultTex.createView(),
      defaultSampler,
      effectCache: new Map(), // effect.id -> { emitPipeline, simPipeline, renderPipeline }
    };
  })();

  sharedParticleBaseCache.set(gpu, promise);
  return promise;
}

async function getEffectPipelines(gpu, base, effect) {
  const blend = effect.blend || 'additive';
  const key = `${effect.id}:${blend}`;
  if (base.effectCache.has(key)) {
    return base.effectCache.get(key);
  }

  const { device } = gpu;
  const simAsm = ShaderAssembler.buildParticleSimulateShader(effect);
  const simMod = await gpu.createShaderModule(`ParticleSim_${effect.id}`, simAsm.code, simAsm.sections);

  const emitPipeline = gpu.trackValidation(`Create_ParticleEmit_${effect.id}`, () =>
    device.createComputePipeline({
      label: `ParticleEmit_${effect.id}`,
      layout: base.simPipelineLayout,
      compute: { module: simMod, entryPoint: 'cs_emit' },
    })
  );

  const simPipeline = gpu.trackValidation(`Create_ParticleSimulate_${effect.id}`, () =>
    device.createComputePipeline({
      label: `ParticleSimulate_${effect.id}`,
      layout: base.simPipelineLayout,
      compute: { module: simMod, entryPoint: 'cs_simulate' },
    })
  );

  const renAsm = ShaderAssembler.buildParticleRenderShader(effect);
  const renMod = await gpu.createShaderModule(`ParticleRender_${effect.id}`, renAsm.code, renAsm.sections);

  const blendState = blend === 'alpha'
    ? {
        color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
        alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
      }
    : {
        color: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
        alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
      };

  const renderPipeline = gpu.trackValidation(`Create_ParticleRender_${effect.id}`, () =>
    device.createRenderPipeline({
      label: `ParticleRender_${effect.id}`,
      layout: base.renderPipelineLayout,
      vertex: { module: renMod, entryPoint: 'vs_particle' },
      fragment: {
        module: renMod,
        entryPoint: 'fs_particle',
        targets: [{ format: 'rgba16float', blend: blendState }],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: {
        format: 'depth32float',
        depthWriteEnabled: false,
        depthCompare: 'greater-equal',
      },
    })
  );

  const entry = { emitPipeline, simPipeline, renderPipeline };
  base.effectCache.set(key, entry);
  return entry;
}

export class ParticleEmitter {
  constructor(gpu, base, effectPipelines, options) {
    this.gpu = gpu;
    this.base = base;
    this.pipelines = effectPipelines;
    this.effect = options.effect || DefaultParticleEffect;
    this.maxParticles = nextPowerOfTwo(options.maxParticles ?? 2048);

    this.emitting = options.emitting ?? true;
    this.visible = options.visible ?? true;
    this.rate = options.rate ?? 120; // particles / sec
    this._emitAccumulator = 0;
    this._pendingBurst = 0;
    this.pingPong = 0; // 0: read=A, write=B | 1: read=B, write=A

    this.params = {
      localOffset: options.localOffset || [0, 0, 0],
      nodeId: options.nodeId ?? INVALID_ID,
      targetOffset: options.targetOffset || [0, 0, 0],
      targetNodeId: options.targetNodeId ?? INVALID_ID,
      startColor: options.startColor || [1.0, 0.7, 0.25, 1.0],
      endColor: options.endColor || [1.0, 0.2, 0.05, 0.0],
      startSize: options.startSize ?? 0.35,
      endSize: options.endSize ?? 0.05,
      minLife: options.minLife ?? 0.8,
      maxLife: options.maxLife ?? 1.6,
      speedMin: options.speedMin ?? 1.5,
      speedMax: options.speedMax ?? 3.5,
      drag: options.drag ?? 1.0,
      spreadAngle: options.spreadAngle ?? 0.6,
      custom0: options.custom0 || [0, 0, 0, 0],
      custom1: options.custom1 || [0, 0, 0, 0],
      softDistance: options.softDistance ?? 0.6,
      rngSeed: (options.rngSeed ?? Math.floor(Math.random() * 0xFFFFFFFF)) >>> 0,
    };

    this.staging = EmitterUniformSchema.createArray(1);
    this._createBuffers(options.textureView || base.defaultTexView);
  }

  _createBuffers(texView) {
    const { device } = this.gpu;
    const N = this.maxParticles;

    this.emitterBuffer = device.createBuffer({
      label: `EmitterUniform_${this.effect.id}`,
      size: EmitterUniformSchema.byteSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this.particlesBuffer = device.createBuffer({
      label: `ParticlesBuffer_${this.effect.id}`,
      size: N * ParticleSchema.byteSize,
      usage: GPUBufferUsage.STORAGE,
    });

    this.aliveListA = device.createBuffer({
      label: `AliveListA_${this.effect.id}`,
      size: N * 4,
      usage: GPUBufferUsage.STORAGE,
    });

    this.aliveListB = device.createBuffer({
      label: `AliveListB_${this.effect.id}`,
      size: N * 4,
      usage: GPUBufferUsage.STORAGE,
    });

    this.deadListBuffer = device.createBuffer({
      label: `DeadList_${this.effect.id}`,
      size: N * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    const initDead = new Uint32Array(N);
    for (let i = 0; i < N; i++) initDead[i] = i;
    device.queue.writeBuffer(this.deadListBuffer, 0, initDead);

    // ParticleCounters: 8 u32 = 32 bytes
    this.countersBuffer = device.createBuffer({
      label: `ParticleCounters_${this.effect.id}`,
      size: 32,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
    });
    // [aliveRead=0, aliveWrite=0, deadCount=N, deadHead=0, deadTail=0, actualSpawn=0, deadHeadStart=0, pad0=0]
    device.queue.writeBuffer(this.countersBuffer, 0, new Uint32Array([0, 0, N, 0, 0, 0, 0, 0]));

    this.simIndirectBuffer = device.createBuffer({
      label: `SimIndirect_${this.effect.id}`,
      size: 16,
      usage: GPUBufferUsage.INDIRECT | GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });

    this.drawIndirectBuffer = device.createBuffer({
      label: `DrawIndirect_${this.effect.id}`,
      size: 16,
      usage: GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_DST,
    });
    // vertexCount = 6, instanceCount = 0, firstVertex = 0, firstInstance = 0
    device.queue.writeBuffer(this.drawIndirectBuffer, 0, new Uint32Array([6, 0, 0, 0]));

    this.prepareGroup0 = device.createBindGroup({
      layout: this.base.prepareGroup0Layout,
      entries: [
        { binding: 0, resource: { buffer: this.emitterBuffer } },
        { binding: 1, resource: { buffer: this.countersBuffer } },
        { binding: 2, resource: { buffer: this.simIndirectBuffer } },
      ],
    });

    const makeSimGroup = (readBuf, writeBuf) => device.createBindGroup({
      layout: this.base.simGroup2Layout,
      entries: [
        { binding: 0, resource: { buffer: this.emitterBuffer } },
        { binding: 1, resource: { buffer: this.particlesBuffer } },
        { binding: 2, resource: { buffer: readBuf } },
        { binding: 3, resource: { buffer: writeBuf } },
        { binding: 4, resource: { buffer: this.deadListBuffer } },
        { binding: 5, resource: { buffer: this.countersBuffer } },
      ],
    });

    this.simGroupA = makeSimGroup(this.aliveListA, this.aliveListB);
    this.simGroupB = makeSimGroup(this.aliveListB, this.aliveListA);

    const makeRenderGroup = (aliveBuf) => device.createBindGroup({
      layout: this.base.renderEmitterGroup3Layout,
      entries: [
        { binding: 0, resource: { buffer: this.emitterBuffer } },
        { binding: 1, resource: { buffer: this.particlesBuffer } },
        { binding: 2, resource: { buffer: aliveBuf } },
        { binding: 3, resource: texView },
        { binding: 4, resource: this.base.defaultSampler },
      ],
    });

    // 本帧渲染读取的是 Simulate 刚刚写入的 aliveListWrite
    this.renderGroup3A = makeRenderGroup(this.aliveListB); // pingPong == 0 -> write = B
    this.renderGroup3B = makeRenderGroup(this.aliveListA); // pingPong == 1 -> write = A
  }

  /**
   * 触发一次瞬时粒子爆发（下一帧 `encodeSimulate` 消费并自动清零，不受 `emitting` 开关限制）。
   * @param {number} count 本次爆发的粒子数量
   * @param {ArrayLike<number> | null} [localOffset=null] 可选更新发射偏移位置（未绑定 nodeId 时即世界坐标）
   */
  burst(count, localOffset = null) {
    const n = Math.max(0, count | 0);
    if (n <= 0) return;
    if (localOffset) {
      this.params.localOffset = [localOffset[0], localOffset[1], localOffset[2]];
    }
    this._pendingBurst = Math.min(this.maxParticles, this._pendingBurst + n);
    this.params.rngSeed = ((this.params.rngSeed * 1664525 + 1013904223) >>> 0) || 1;
  }

  _uploadUniforms(spawnCount) {
    const { f32, u32, buffer } = this.staging;
    const fOff = EmitterUniformSchema.f32Offsets;
    const uOff = EmitterUniformSchema.u32Offsets;
    const p = this.params;

    f32.set(p.localOffset, fOff.localOffset);
    u32[uOff.nodeId] = p.nodeId;
    f32.set(p.targetOffset, fOff.targetOffset);
    u32[uOff.targetNodeId] = p.targetNodeId;
    f32.set(p.startColor, fOff.startColor);
    f32.set(p.endColor, fOff.endColor);
    f32[fOff.startSize] = p.startSize;
    f32[fOff.endSize] = p.endSize;
    f32[fOff.minLife] = p.minLife;
    f32[fOff.maxLife] = p.maxLife;
    f32[fOff.speedMin] = p.speedMin;
    f32[fOff.speedMax] = p.speedMax;
    f32[fOff.drag] = p.drag;
    f32[fOff.spreadAngle] = p.spreadAngle;
    f32.set(p.custom0, fOff.custom0);
    f32.set(p.custom1, fOff.custom1);
    u32[uOff.spawnCount] = spawnCount;
    u32[uOff.maxParticles] = this.maxParticles;
    u32[uOff.rngSeed] = p.rngSeed;
    f32[fOff.softDistance] = p.softDistance;

    this.gpu.device.queue.writeBuffer(this.emitterBuffer, 0, buffer);
  }

  dispose() {
    this.emitterBuffer?.destroy();
    this.particlesBuffer?.destroy();
    this.aliveListA?.destroy();
    this.aliveListB?.destroy();
    this.deadListBuffer?.destroy();
    this.countersBuffer?.destroy();
    this.simIndirectBuffer?.destroy();
    this.drawIndirectBuffer?.destroy();
  }
}

export class GPUParticleSystem {
  /**
   * @param {import('../rhi/GPUContext.js').GPUContext} gpu
   * @param {import('./Scene.js').Scene} scene
   */
  constructor(gpu, scene) {
    this.gpu = gpu;
    this.scene = scene;
    /** @type {ParticleEmitter[]} */
    this.emitters = [];
    this.base = null;
  }

  async init() {
    this.base = await getSharedParticleBase(this.gpu);
  }

  async createEmitter(options = {}) {
    if (!this.base) await this.init();
    const effect = options.effect || DefaultParticleEffect;
    const pipelines = await getEffectPipelines(this.gpu, this.base, effect);
    const emitter = new ParticleEmitter(this.gpu, this.base, pipelines, options);
    this.emitters.push(emitter);
    return emitter;
  }

  /**
   * 整帧执行 1 次：Prepare -> Emit -> Simulate -> 拷贝存活数到 drawIndirect.instanceCount
   */
  encodeSimulate(encoder, engineGroup0, deltaSec, profiler = null) {
    if (!this.base || this.emitters.length === 0) return;

    const dt = this.scene.paused ? 0 : Math.min(deltaSec * this.scene.timeScale, 0.05);

    for (const em of this.emitters) {
      // 若绑定的宿主节点已被销毁，停止继续生成新粒子（保留存量粒子自然消亡）
      let canEmit = em.emitting;
      if (canEmit && em.params.nodeId !== INVALID_ID && !this.scene.allocator.active[em.params.nodeId]) {
        canEmit = false;
      }

      let spawnCount = 0;
      if (canEmit && dt > 0) {
        em._emitAccumulator += em.rate * dt;
        spawnCount = Math.floor(em._emitAccumulator);
        em._emitAccumulator -= spawnCount;
      }
      if (em._pendingBurst > 0) {
        spawnCount += em._pendingBurst;
        em._pendingBurst = 0;
      }
      spawnCount = Math.min(spawnCount, em.maxParticles);

      em._uploadUniforms(spawnCount);

      // 翻转 pingPong：先确定本帧哪个是 read、哪个是 write
      const simGroup = em.pingPong === 0 ? em.simGroupA : em.simGroupB;

      // Pass 1: Prepare
      const p1 = encoder.beginComputePass({ timestampWrites: profiler?.timestamp('Particle prepare'), label: 'ParticlePreparePass' });
      p1.setPipeline(this.base.preparePipeline);
      p1.setBindGroup(0, em.prepareGroup0);
      p1.dispatchWorkgroups(1);
      p1.end();

      // Pass 2: Emit
      if (spawnCount > 0) {
        const p2 = encoder.beginComputePass({ timestampWrites: profiler?.timestamp('Particle emit'), label: 'ParticleEmitPass' });
        p2.setPipeline(em.pipelines.emitPipeline);
        p2.setBindGroup(0, engineGroup0);
        p2.setBindGroup(1, this.scene.sharedReadGroup1);
        p2.setBindGroup(2, simGroup);
        p2.dispatchWorkgroups(Math.ceil(spawnCount / 64));
        p2.end();
      }

      // Pass 3: Simulate（GPU 自驱 dispatchWorkgroupsIndirect）
      const p3 = encoder.beginComputePass({ timestampWrites: profiler?.timestamp('Particle simulate'), label: 'ParticleSimulatePass' });
      p3.setPipeline(em.pipelines.simPipeline);
      p3.setBindGroup(0, engineGroup0);
      p3.setBindGroup(1, this.scene.sharedReadGroup1);
      p3.setBindGroup(2, simGroup);
      p3.dispatchWorkgroupsIndirect(em.simIndirectBuffer, 0);
      p3.end();

      // 拷贝 aliveCountWrite (offset 4) -> drawIndirect.instanceCount (offset 4)
      encoder.copyBufferToBuffer(em.countersBuffer, 4, em.drawIndirectBuffer, 4, 4);
    }
  }

  /**
   * 在各 Camera 的 Forward Transparent Pass 中绘制（读取合并后的 forwardViewGroup1 + 深度，空出 @group(3)）
   */
  encodeRender(renderPass, engineGroup0, forwardViewGroup1, camDynOffset) {
    if (!this.base || this.emitters.length === 0) return;

    renderPass.setBindGroup(0, engineGroup0);
    renderPass.setBindGroup(1, forwardViewGroup1, [camDynOffset]);

    let lastPipeline = null;
    for (const em of this.emitters) {
      if (!em.visible) continue;
      if (em.pipelines.renderPipeline !== lastPipeline) {
        renderPass.setPipeline(em.pipelines.renderPipeline);
        lastPipeline = em.pipelines.renderPipeline;
      }
      const renderGroup2 = em.pingPong === 0 ? em.renderGroup3A : em.renderGroup3B;
      renderPass.setBindGroup(2, renderGroup2);
      renderPass.drawIndirect(em.drawIndirectBuffer, 0);
    }
  }

  /**
   * 帧末提交命令后交换所有 Emitter 的读写列表
   */
  swapBuffers() {
    for (const em of this.emitters) {
      em.pingPong = 1 - em.pingPong;
    }
  }

  dispose() {
    for (const em of this.emitters) {
      em.dispose();
    }
    this.emitters.length = 0;
  }
}
