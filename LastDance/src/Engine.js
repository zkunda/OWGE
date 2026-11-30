/**
 * LastDance 主引擎：
 * - 支持多 Scene 实例管理与实时切换（`createScene` / `setActiveScene`）
 * - 支持同帧多 Camera（MainCamera -> SwapChain, PipCamera -> 离屏 RenderTarget）共享单次 Culling 与 Shadow
 * - 演示：多层父子 Box 移动、旋转、实时 Reparent、多场景切换与双视角画中画
 */

import { GPUContext } from './rhi/GPUContext.js';
import { EngineUniformSchema } from './rhi/StructSchema.js';
import { INVALID_ID } from './scene/LevelPageAllocator.js';
import { Scene } from './scene/Scene.js';
import { Camera } from './scene/Camera.js';
import { RenderTarget } from './render/RenderTarget.js';
import { ResourceManager, DefaultPBRShader, createBoxMesh } from './resource/ResourceManager.js';
import { DeferredRenderer } from './render/DeferredRenderer.js';
import { AnimationPlayer } from './scene/AnimationPlayer.js';
import { Quat } from './math/Math.js';

const PulseStripeShader = {
  id: 'pulse_stripe_pbr',
  alphaMask: false,
  doubleSided: false,
  vertex: /* wgsl */ `
    fn user_vertex(in : VertexInput, node : SceneNode, instanceIdx : u32) -> VertexSurface {
        var surf = default_vertex(in);
        let wave = sin(uScene.sceneTime * 4.0 + in.position.y * 6.0) * 0.04;
        // 按位置径向缩放（而非按裂口硬法线外推），避免立方体顶面与侧面在脉冲动画时撕裂出缝隙
        surf.localPos.x *= 1.0 + wave * 2.0;
        surf.localPos.z *= 1.0 + wave * 2.0;
        return surf;
    }
  `,
  fragment: /* wgsl */ `
    fn user_fragment(in : VertexOut, mat : MaterialData) -> SurfaceOutput {
        var surf = default_fragment(in, mat);
        let band = smoothstep(0.55, 0.95, sin(in.uv.y * 18.0 - uScene.sceneTime * 5.0));
        surf.emissive = mat.custom0.rgb * band * 2.2;
        return surf;
    }
  `,
};

// 粒子特效 1：带 Curl Noise 湍流与情景重力/风场的机械臂火花
const ArmSparksParticleEffect = {
  id: 'arm_sparks',
  blend: 'additive',
  update: /* wgsl */ `
    fn user_particle_update(p : ptr<function, Particle>, emitter : EmitterData, dt : f32, time : f32) {
        let turb = engine_curlNoise((*p).position * 1.6 + vec3f(time * 0.8)) * emitter.custom0.x;
        let acc = uScene.gravity * 0.45 + uScene.windDirAndSpeed.xyz * uScene.windDirAndSpeed.w + turb;
        (*p).velocity = ((*p).velocity + acc * dt) * exp(-emitter.drag * dt);
        (*p).position += (*p).velocity * dt;

        let t = clamp(1.0 - ((*p).life / max((*p).maxLife, 1e-4)), 0.0, 1.0);
        (*p).size = mix(emitter.startSize, emitter.endSize, t);
        (*p).color = mix(emitter.startColor, emitter.endColor, t);
    }
  `,
};

// 粒子特效 2：从移动节点 A 沿随机 3D 贝塞尔弧线飞渡到移动/可 Reparent 目标节点 B
const HomingBezierParticleEffect = {
  id: 'homing_bezier',
  blend: 'additive',
  spawn: /* wgsl */ `
    fn user_particle_spawn(p : ptr<function, Particle>, emitter : EmitterData, rng : ptr<function, u32>) {
        default_particle_spawn(p, emitter, rng);
        let arcSpread = emitter.custom0.x;
        let arcHeight = emitter.custom0.y;
        (*p).custom = vec4f(
            (engine_rand(rng) - 0.5) * arcSpread,
            engine_rand(rng) * arcHeight + 1.0,
            (engine_rand(rng) - 0.5) * arcSpread,
            0.0
        );
    }
  `,
  update: /* wgsl */ `
    fn user_particle_update(p : ptr<function, Particle>, emitter : EmitterData, dt : f32, time : f32) {
        let t = clamp(1.0 - ((*p).life / max((*p).maxLife, 1e-4)), 0.0, 1.0);
        let u = 1.0 - t;
        let startPos = (*p).originPos;
        let endPos = engine_getNodeWorldPoint(emitter.targetNodeId, emitter.targetOffset);
        let ctrlPos = (startPos + endPos) * 0.5 + (*p).custom.xyz;

        (*p).position = u * u * startPos + 2.0 * u * t * ctrlPos + t * t * endPos;
        (*p).size = mix(emitter.startSize, emitter.endSize, t) * (0.7 + 0.5 * sin(t * 3.14159));
        (*p).color = mix(emitter.startColor, emitter.endColor, t);
    }
  `,
  fragment: /* wgsl */ `
    fn user_particle_fragment(in : ParticleVSOut, emitter : EmitterData) -> vec4f {
        let base = default_particle_fragment(in, emitter);
        let d = length(in.uv - vec2f(0.5)) * 2.0;
        let core = exp(-d * d * 5.0);
        return vec4f(base.rgb * (1.0 + core * 1.8), clamp(base.a + core * 0.4, 0.0, 1.0));
    }
  `,
};

// 粒子特效 3：Scene 2 中心塔物理转向追踪粒子（向目标旋转汇聚）
const TowerVortexParticleEffect = {
  id: 'tower_vortex',
  blend: 'additive',
  spawn: /* wgsl */ `
    fn user_particle_spawn(p : ptr<function, Particle>, emitter : EmitterData, rng : ptr<function, u32>) {
        default_particle_spawn(p, emitter, rng);
        let ang = engine_rand(rng) * 6.2831853;
        let rad = 3.0 + engine_rand(rng) * 3.5;
        let center = engine_getNodeWorldPoint(emitter.nodeId, emitter.localOffset);
        (*p).position = center + vec3f(cos(ang) * rad, (engine_rand(rng) - 0.5) * 3.0, sin(ang) * rad);
        (*p).velocity = vec3f(-sin(ang), 0.2, cos(ang)) * 2.4;
    }
  `,
  update: /* wgsl */ `
    fn user_particle_update(p : ptr<function, Particle>, emitter : EmitterData, dt : f32, time : f32) {
        let targetPos = engine_getNodeWorldPoint(emitter.targetNodeId, emitter.targetOffset);
        let toCenter = targetPos - (*p).position;
        let dist = length(toCenter);
        let radial = toCenter / max(dist, 1e-4);
        let tangent = normalize(cross(vec3f(0.0, 1.0, 0.0), radial) + vec3f(1e-4, 0.0, 0.0));
        let acc = radial * emitter.custom0.x + tangent * emitter.custom0.y;

        (*p).velocity = ((*p).velocity + acc * dt) * exp(-emitter.drag * dt);
        (*p).position += (*p).velocity * dt;

        let t = clamp(1.0 - ((*p).life / max((*p).maxLife, 1e-4)), 0.0, 1.0);
        (*p).size = mix(emitter.startSize, emitter.endSize, t);
        (*p).color = mix(emitter.startColor, emitter.endColor, t);
    }
  `,
};

export class Engine {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {HTMLElement | null} hudEl
   */
  constructor(canvas, hudEl = null) {
    this.canvas = canvas;
    this.hudEl = hudEl;
    this.gpu = null;
    this.resources = null;
    this.renderer = null;

    /** @type {Scene[]} */
    this.scenes = [];
    /** @type {Scene | null} */
    this.activeScene = null;
    this.activeSceneIdx = 0;

    this.running = false;
    this.rafId = 0;
    this.frameId = 1;
    this.startTime = performance.now();
    this.lastFrameTime = this.startTime;
    this.lastFpsTime = this.startTime;
    this.fpsFrames = 0;
    this.currentFps = 0;

    // 主轨道相机 & 辅助画中画相机
    this.yaw = 0.65;
    this.pitch = 0.48;
    this.distance = 16.5;
    this.mainCamera = new Camera({
      name: 'MainOrbitCamera',
      fovY: Math.PI / 3,
      near: 0.1,
      far: 200.0,
      target: [0, 1.5, 0],
    });
    this.pipRenderTarget = null;
    this.pipCamera = null;
    this.enablePipCamera = true;

    this._qTmp = new Float32Array(4);
    this.demo = {};
    this.reparentTargetIdx = 0;
    this.autoReparent = false;
    this.lastAutoReparentTime = 0;
    this.animPaused = false;
  }

  async init() {
    this.gpu = await GPUContext.create(this.canvas);
    const { device } = this.gpu;

    this.engineUniformBuffer = device.createBuffer({
      label: 'Tier0_EngineUniformBuffer',
      size: EngineUniformSchema.byteSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this.resources = new ResourceManager(this.gpu);
    this.resources.init();
    const localFS = await this.resources.mountElectronLocalFS();
    if (!localFS && typeof window !== 'undefined' && /^https?:$/i.test(window.location?.protocol || '')) {
      try {
        await this.resources.mountWebAssets();
      } catch (err) {
        console.warn('[Engine] Web manifest not loaded, falling back to built-in assets:', err.message);
      }
    }

    this.renderer = new DeferredRenderer(this.gpu, this.resources);
    await this.renderer.init(this.engineUniformBuffer);

    this.pipRenderTarget = new RenderTarget(this.gpu, {
      label: 'PipCamRT',
      width: 420,
      height: 260,
    });
    this.pipCamera = new Camera({
      name: 'TopDroneCamera',
      fovY: Math.PI / 3.2,
      near: 0.2,
      far: 150.0,
      eye: [0, 14, 0.1],
      target: [0, 1.0, 0],
      renderTarget: this.pipRenderTarget,
    });

    await this._buildDemoScenes();
    await this.renderer.warmUpPipelines();
    for (const s of this.scenes) {
      await this.renderer.warmUpScene(s);
    }

    this._bindEvents();
  }

  async createScene(options = {}) {
    const scene = new Scene(this.gpu, { ...options, resources: this.resources });
    await scene.init();
    this.scenes.push(scene);
    if (!this.activeScene) {
      this.activeScene = scene;
      this.activeSceneIdx = 0;
    }
    return scene;
  }

  setActiveScene(indexOrScene) {
    if (typeof indexOrScene === 'number') {
      if (indexOrScene < 0 || indexOrScene >= this.scenes.length) return;
      this.activeSceneIdx = indexOrScene;
      this.activeScene = this.scenes[indexOrScene];
    } else {
      const idx = this.scenes.indexOf(indexOrScene);
      if (idx === -1) return;
      this.activeSceneIdx = idx;
      this.activeScene = indexOrScene;
    }
    this._updateHud();
  }

  async _buildDemoScenes() {
    const boxMesh = createBoxMesh(this.resources, 'BoxMesh');

    const floorMat = this.resources.createMaterial({
      label: 'FloorMat',
      effect: DefaultPBRShader,
      baseColor: [0.32, 0.34, 0.38, 1.0],
      metallic: 0.05,
      roughness: 0.85,
      persistent: true,
    });
    const armAMat = this.resources.createMaterial({
      label: 'ArmAMat',
      effect: DefaultPBRShader,
      baseColor: [0.85, 0.32, 0.24, 1.0],
      metallic: 0.2,
      roughness: 0.4,
      persistent: true,
    });
    const armBMat = this.resources.createMaterial({
      label: 'ArmBMat',
      effect: DefaultPBRShader,
      baseColor: [0.22, 0.65, 0.88, 1.0],
      metallic: 0.4,
      roughness: 0.35,
      persistent: true,
    });
    const goldMat = this.resources.createMaterial({
      label: 'GoldMat',
      effect: DefaultPBRShader,
      baseColor: [0.95, 0.78, 0.32, 1.0],
      metallic: 0.92,
      roughness: 0.22,
      persistent: true,
    });
    const cargoMat = this.resources.vfs.exists('/materials/cargo_pulse.material.json')
      ? await this.resources.loadMaterial('/materials/cargo_pulse.material.json', { persistent: true })
      : this.resources.createMaterial({
          label: 'CargoHookMat',
          effect: PulseStripeShader,
          baseColor: [0.24, 0.85, 0.55, 1.0],
          metallic: 0.3,
          roughness: 0.35,
          custom0: [0.2, 1.0, 0.6, 1.0],
          persistent: true,
        });
    const violetPulseMat = this.resources.createMaterial({
      label: 'VioletPulseMat',
      effect: PulseStripeShader,
      baseColor: [0.55, 0.35, 0.95, 1.0],
      metallic: 0.55,
      roughness: 0.28,
      custom0: [0.85, 0.3, 1.0, 1.0],
      persistent: true,
    });
    const pillarMat = this.resources.createMaterial({
      label: 'PillarMat',
      effect: DefaultPBRShader,
      baseColor: [0.68, 0.68, 0.72, 1.0],
      metallic: 0.1,
      roughness: 0.6,
      persistent: true,
    });

    // === Scene 1：多层父子机械臂 + 实时 Reparent 测试场景 ===
    const scene1 = await this.createScene({ name: 'Hierarchy_Reparent_Lab', maxPages: 256 });
    scene1.createMeshNode({
      mesh: boxMesh,
      material: floorMat,
      pos: [0, -0.25, 0],
      scale: [28, 0.5, 28],
      castShadow: false,
    });

    for (let i = 0; i < 16; i++) {
      const ang = (i / 16) * Math.PI * 2;
      const r = 10.5;
      scene1.createMeshNode({
        mesh: boxMesh,
        material: i % 2 === 0 ? pillarMat : goldMat,
        pos: [Math.cos(ang) * r, 0.75, Math.sin(ang) * r],
        scale: [0.9, 1.5, 0.9],
      });
    }

    const armARoot = scene1.createMeshNode({ mesh: boxMesh, material: armAMat, pos: [-3.5, 0.8, 0], scale: [1.6, 1.6, 1.6] });
    const armAMid = scene1.createMeshNode({ mesh: boxMesh, material: goldMat, parentId: armARoot, pos: [2.2, 1.2, 0], scale: [1.2, 0.6, 0.6] });
    const armATip = scene1.createMeshNode({ mesh: boxMesh, material: armAMat, parentId: armAMid, pos: [1.5, 0.9, 0], scale: [0.65, 0.65, 0.65] });
    const armASat = scene1.createMeshNode({ mesh: boxMesh, material: goldMat, parentId: armATip, pos: [0, 1.1, 0], scale: [0.35, 0.35, 0.35] });

    scene1.addPointLight({
      nodeId: armASat,
      localOffset: [0, 0.6, 0],
      color: [1.0, 0.35, 0.2],
      intensity: 12.0,
      radius: 7.5,
    });

    const armBRoot = scene1.createMeshNode({ mesh: boxMesh, material: armBMat, pos: [3.8, 0.8, 0], scale: [1.8, 1.4, 1.8] });
    const armBSocket = scene1.createMeshNode({ mesh: boxMesh, material: goldMat, parentId: armBRoot, pos: [0, 1.4, 0], scale: [0.9, 0.7, 0.9] });

    const cargoRoot = scene1.createMeshNode({ mesh: boxMesh, material: cargoMat, parentId: armARoot, pos: [0, 1.5, 0], scale: [0.95, 0.95, 0.95] });
    const cargoMid = scene1.createMeshNode({ mesh: boxMesh, material: cargoMat, parentId: cargoRoot, pos: [1.35, 0.5, 0], scale: [0.6, 0.6, 0.6] });
    const cargoLeaf = scene1.createMeshNode({ mesh: boxMesh, material: goldMat, parentId: cargoMid, pos: [0.9, 0.4, 0], scale: [0.35, 0.35, 0.35] });

    scene1.addPointLight({
      nodeId: cargoLeaf,
      localOffset: [0, 0.4, 0],
      color: [0.25, 1.0, 0.55],
      intensity: 10.0,
      radius: 6.5,
    });

    scene1.addPointLight({
      nodeId: INVALID_ID,
      localOffset: [0, 4.0, 2.5],
      color: [0.4, 0.65, 1.0],
      intensity: 8.0,
      radius: 10.0,
    });

    // Scene 1 GPU Particles：
    // 1) 挂在 4 级旋转机械臂末端 armASat 的火花喷泉
    await scene1.createParticleEmitter({
      effect: ArmSparksParticleEffect,
      nodeId: armASat,
      localOffset: [0, 0.2, 0],
      maxParticles: 1024,
      rate: 90,
      startColor: [1.0, 0.65, 0.2, 1.0],
      endColor: [1.0, 0.15, 0.02, 0.0],
      startSize: 0.28,
      endSize: 0.04,
      minLife: 0.8,
      maxLife: 1.5,
      speedMin: 1.2,
      speedMax: 3.0,
      drag: 0.6,
      custom0: [3.0, 0, 0, 0],
      softDistance: 0.5,
    });

    // 2) 从移动节点 armATip 沿 3D 贝塞尔弧线飞向移动/可 Reparent 目标 cargoLeaf 的能量粒子
    await scene1.createParticleEmitter({
      effect: HomingBezierParticleEffect,
      nodeId: armATip,
      targetNodeId: cargoLeaf,
      maxParticles: 1024,
      rate: 110,
      startColor: [0.2, 1.0, 0.8, 1.0],
      endColor: [0.4, 0.7, 1.0, 0.0],
      startSize: 0.34,
      endSize: 0.12,
      minLife: 0.75,
      maxLife: 1.15,
      custom0: [4.5, 2.5, 0, 0],
      softDistance: 0.45,
    });

    // === Scene 2：独立光照与层级轨道的第二个场景 ===
    const scene2 = await this.createScene({ name: 'Crystal_Orbit_Arena', maxPages: 64 });
    scene2.dirLight.direction = [0.65, -0.75, 0.35];
    scene2.dirLight.color = [0.85, 0.92, 1.0];
    scene2.dirLight.intensity = 2.4;
    scene2.ambient = { color: [0.15, 0.18, 0.3], intensity: 0.55 };

    scene2.createMeshNode({
      mesh: boxMesh,
      material: floorMat,
      pos: [0, -0.25, 0],
      scale: [22, 0.5, 22],
      castShadow: false,
    });

    const coreTower = scene2.createMeshNode({
      mesh: boxMesh,
      material: violetPulseMat,
      pos: [0, 2.0, 0],
      scale: [1.6, 4.0, 1.6],
    });

    const ringNodes = [];
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const orbiter = scene2.createMeshNode({
        mesh: boxMesh,
        material: i % 2 === 0 ? armBMat : goldMat,
        parentId: coreTower,
        pos: [Math.cos(ang) * 4.0, 0.4, Math.sin(ang) * 4.0],
        scale: [0.75, 0.45, 0.75],
      });
      const moon = scene2.createMeshNode({
        mesh: boxMesh,
        material: violetPulseMat,
        parentId: orbiter,
        pos: [1.1, 0.5, 0],
        scale: [0.4, 0.4, 0.4],
      });
      ringNodes.push({ orbiter, moon });
      if (i % 2 === 0) {
        scene2.addPointLight({
          nodeId: moon,
          localOffset: [0, 0.3, 0],
          color: i === 0 ? [0.2, 0.9, 1.0] : [1.0, 0.3, 0.8],
          intensity: 11.0,
          radius: 7.0,
        });
      }
    }

    await scene2.createParticleEmitter({
      effect: TowerVortexParticleEffect,
      nodeId: coreTower,
      targetNodeId: coreTower,
      localOffset: [0, 0.2, 0],
      targetOffset: [0, 0.5, 0],
      maxParticles: 1024,
      rate: 120,
      startColor: [0.4, 0.9, 1.0, 0.9],
      endColor: [0.9, 0.3, 1.0, 0.0],
      startSize: 0.32,
      endSize: 0.06,
      minLife: 1.4,
      maxLife: 2.4,
      drag: 0.35,
      custom0: [5.5, 4.5, 0, 0],
      softDistance: 0.5,
    });

    this.demo = {
      scene1,
      scene2,
      armARoot,
      armAMid,
      armATip,
      armASat,
      armBRoot,
      armBSocket,
      cargoRoot,
      cargoMid,
      cargoLeaf,
      coreTower,
      ringNodes,
      reparentTargets: [
        { name: 'ArmA_Root (L0->L1..L3)', id: armARoot, localPos: [0, 1.5, 0] },
        { name: 'ArmB_Socket (L1->L2..L4)', id: armBSocket, localPos: [0, 1.2, 0] },
        { name: 'WorldRoot (Root->L0..L2)', id: INVALID_ID, localPos: [0, 2.2, 3.0] },
      ],
      stressScene: null,
      glbAsset: null,
      animPlayers: [],
      animBatchOffset: 0,
      glbLoadMs: 0,
      animCpuMs: 0,
      floorMat,
    };

    // === Scene 3：GLB 千级动画蒙皮压测场景（若存在 Player_Child.glb 则自动装配并设为默认场景） ===
    const stressGlbPath = '/Player_Child/Player_Child.glb';
    if (this.resources.vfs.exists(stressGlbPath)) {
      if (this.hudEl) {
        this.hudEl.textContent = `LastDance Engine — Loading ${stressGlbPath} (52 PNGs + 1659 animations)...`;
      }
      const tLoadStart = performance.now();
      const glbAsset = await this.resources.loadGLB(stressGlbPath, {
        persistent: true,
        lazyAnimations: true,
        mergeSubMeshes: true,
      });
      const glbLoadMs = performance.now() - tLoadStart;

      const stressScene = await this.createScene({ name: 'GLB_Animation_StressTest', maxPages: 256 });
      stressScene.dirLight.direction = [-0.45, -0.82, -0.35];
      stressScene.dirLight.color = [1.0, 0.97, 0.92];
      stressScene.dirLight.intensity = 3.0;
      stressScene.dirLight.shadowExtent = 16;
      stressScene.ambient = { color: [0.28, 0.32, 0.42], intensity: 0.85 };

      stressScene.createMeshNode({
        mesh: boxMesh,
        material: floorMat,
        pos: [0, -0.25, 0],
        scale: [36, 0.5, 36],
        castShadow: false,
      });

      stressScene.addPointLight({
        nodeId: INVALID_ID,
        localOffset: [-5, 4.5, 5],
        color: [0.35, 0.75, 1.0],
        intensity: 14.0,
        radius: 16.0,
      });
      stressScene.addPointLight({
        nodeId: INVALID_ID,
        localOffset: [5, 4.5, -5],
        color: [1.0, 0.55, 0.3],
        intensity: 14.0,
        radius: 16.0,
      });

      this.demo.stressScene = stressScene;
      this.demo.glbAsset = glbAsset;
      this.demo.glbLoadMs = glbLoadMs;

      this._setStressCharacterCount(16);
      this.setActiveScene(stressScene);
      this.distance = 13.5;
      this.pitch = 0.36;
      this.yaw = 0.55;
    }
  }

  _layoutStressCharacters() {
    const players = this.demo.animPlayers;
    const count = players.length;
    if (count === 0) return;
    const cols = Math.ceil(Math.sqrt(count));
    const rows = Math.ceil(count / cols);
    const spacing = 2.2;
    for (let i = 0; i < count; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = (col - (cols - 1) * 0.5) * spacing;
      const z = (row - (rows - 1) * 0.5) * spacing;
      this.demo.stressScene.setLocalTransform(players[i].rootNodeId, {
        pos: [x, 0, z],
        scale: [1.45, 1.45, 1.45],
      });
    }
  }

  _setStressCharacterCount(targetCount) {
    const d = this.demo;
    if (!d.stressScene || !d.glbAsset) return;
    const clamped = Math.max(1, Math.min(64, targetCount | 0));
    const totalAnims = Math.max(1, d.glbAsset.animations.length);
    const stride = Math.max(1, Math.floor(totalAnims / Math.max(1, clamped)));

    while (d.animPlayers.length < clamped) {
      const idx = d.animPlayers.length;
      const animIdx = (d.animBatchOffset + idx * stride + 1) % totalAnims;
      const player = AnimationPlayer.instantiateGLB(d.stressScene, d.glbAsset, {
        pos: [0, 0, 0],
        scale: [1.45, 1.45, 1.45],
        animIndex: animIdx,
        time: (idx * 0.37) % 2.0,
        speed: 0.9 + (idx % 5) * 0.08,
        loop: true,
        castShadow: true,
        fallbackMaterial: d.floorMat,
      });
      d.animPlayers.push(player);
    }

    while (d.animPlayers.length > clamped) {
      const removed = d.animPlayers.pop();
      removed?.dispose();
    }

    this._layoutStressCharacters();
    this._updateHud();
  }

  cycleStressAnimations(step = 16) {
    const d = this.demo;
    if (!d.glbAsset || d.animPlayers.length === 0) return;
    const totalAnims = Math.max(1, d.glbAsset.animations.length);
    d.animBatchOffset = (d.animBatchOffset + step) % totalAnims;
    for (let i = 0; i < d.animPlayers.length; i++) {
      const animIdx = (d.animBatchOffset + i) % totalAnims;
      d.animPlayers[i].setClip(animIdx, { time: (i * 0.17) % 1.0 });
      d.animPlayers[i].update(0);
    }
    this._updateHud();
  }

  cycleReparent() {
    if (this.activeScene !== this.demo.scene1) return;
    this.reparentTargetIdx = (this.reparentTargetIdx + 1) % this.demo.reparentTargets.length;
    const target = this.demo.reparentTargets[this.reparentTargetIdx];
    this.demo.scene1.reparent(this.demo.cargoRoot, target.id);
    this.demo.scene1.setLocalTransform(this.demo.cargoRoot, { pos: target.localPos });
    this._updateHud();
  }

  switchScene() {
    const nextIdx = (this.activeSceneIdx + 1) % this.scenes.length;
    this.setActiveScene(nextIdx);
  }

  _bindEvents() {
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    this.canvas.addEventListener('pointerdown', (e) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
    });
    window.addEventListener('pointerup', () => { dragging = false; });
    window.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      this.yaw -= dx * 0.006;
      this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch + dy * 0.006));
    });
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.distance = Math.max(2.0, Math.min(45.0, this.distance * (1 + e.deltaY * 0.001)));
    }, { passive: false });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'r' || e.key === 'R') {
        this.cycleReparent();
      } else if (e.key === 'a' || e.key === 'A') {
        this.autoReparent = !this.autoReparent;
        this._updateHud();
      } else if (e.key === 's' || e.key === 'S') {
        this.switchScene();
      } else if (e.key === 'p' || e.key === 'P') {
        this.enablePipCamera = !this.enablePipCamera;
        this._updateHud();
      } else if (e.key === 'n' || e.key === 'N') {
        this.cycleStressAnimations();
      } else if (e.key === '=' || e.key === '+') {
        this._setStressCharacterCount(this.demo.animPlayers.length + 4);
      } else if (e.key === '-' || e.key === '_') {
        this._setStressCharacterCount(this.demo.animPlayers.length - 4);
      } else if (e.key === ' ') {
        this.animPaused = !this.animPaused;
        this._updateHud();
      } else if (e.key >= '0' && e.key <= '4') {
        this.renderer.debugMode = Number(e.key);
        this._updateHud();
      }
    });

    window.addEventListener('resize', () => {
      this.gpu.resize(window.innerWidth, window.innerHeight);
    });
  }

  _animateActiveScene(timeSec, deltaSec) {
    const d = this.demo;

    if (this.activeScene === d.scene1) {
      const s = d.scene1;
      s.setLocalTransform(d.armARoot, {
        pos: [-3.5 + Math.sin(timeSec * 0.8) * 1.4, 0.8, Math.cos(timeSec * 0.6) * 1.2],
        rot: Quat.fromEulerXYZ(this._qTmp, 0, timeSec * 0.6, 0),
      });
      s.setLocalTransform(d.armAMid, {
        rot: Quat.fromEulerXYZ(this._qTmp, 0, timeSec * 1.2, Math.sin(timeSec * 1.5) * 0.35),
      });
      s.setLocalTransform(d.armATip, {
        rot: Quat.fromEulerXYZ(this._qTmp, timeSec * 1.4, timeSec * 2.0, 0),
      });
      s.setLocalTransform(d.armASat, {
        pos: [Math.cos(timeSec * 3.0) * 0.9, 1.0, Math.sin(timeSec * 3.0) * 0.9],
        rot: Quat.fromEulerXYZ(this._qTmp, 0, -timeSec * 3.0, 0),
      });
      s.setLocalTransform(d.armBRoot, {
        pos: [3.8, 0.8 + Math.sin(timeSec * 1.3) * 0.45, Math.sin(timeSec * 0.7) * 1.5],
        rot: Quat.fromEulerXYZ(this._qTmp, 0, -timeSec * 0.7, 0),
      });
      s.setLocalTransform(d.armBSocket, {
        rot: Quat.fromEulerXYZ(this._qTmp, Math.sin(timeSec) * 0.25, timeSec * 1.6, 0),
      });
      s.setLocalTransform(d.cargoRoot, {
        rot: Quat.fromEulerXYZ(this._qTmp, 0, timeSec * 1.1, 0),
      });
      s.setLocalTransform(d.cargoMid, {
        rot: Quat.fromEulerXYZ(this._qTmp, timeSec * 1.8, 0, timeSec * 0.9),
      });

      if (this.autoReparent && timeSec - this.lastAutoReparentTime > 3.0) {
        this.lastAutoReparentTime = timeSec;
        this.cycleReparent();
      }
    } else if (this.activeScene === d.scene2) {
      const s = d.scene2;
      s.setLocalTransform(d.coreTower, {
        rot: Quat.fromEulerXYZ(this._qTmp, 0, timeSec * 0.55, 0),
      });
      for (let i = 0; i < d.ringNodes.length; i++) {
        const { orbiter, moon } = d.ringNodes[i];
        s.setLocalTransform(orbiter, {
          rot: Quat.fromEulerXYZ(this._qTmp, 0, timeSec * (1.2 + i * 0.2), Math.sin(timeSec + i) * 0.3),
        });
        s.setLocalTransform(moon, {
          rot: Quat.fromEulerXYZ(this._qTmp, timeSec * 2.2, timeSec * 1.5, 0),
        });
      }
    } else if (this.activeScene === d.stressScene) {
      const players = d.animPlayers;
      const dt = this.animPaused ? 0 : deltaSec;
      const t0 = performance.now();
      for (let i = 0; i < players.length; i++) {
        if (dt !== 0) {
          players[i].update(dt);
        }
      }
      if (dt !== 0) {
        d.animCpuMs = performance.now() - t0;
      }
    }
  }

  _updateCameras(timeSec) {
    const cosP = Math.cos(this.pitch);
    const t = this.mainCamera.targetPos;
    this.mainCamera.setLookAt(
      [
        t[0] + this.distance * cosP * Math.sin(this.yaw),
        t[1] + this.distance * Math.sin(this.pitch),
        t[2] + this.distance * cosP * Math.cos(this.yaw),
      ],
      [t[0], t[1], t[2]]
    );
    this.mainCamera.updateMatrices(this.gpu.width / this.gpu.height);

    if (this.enablePipCamera && this.pipCamera) {
      const ang = timeSec * 0.35;
      this.pipCamera.setLookAt(
        [Math.cos(ang) * 9.0, 12.5, Math.sin(ang) * 9.0],
        [0, 1.0, 0]
      );
      this.pipCamera.updateMatrices(this.pipRenderTarget.width / this.pipRenderTarget.height);
    }
  }

  renderFrame = (now) => {
    if (!this.running || !this.activeScene) return;
    this.gpu.resize(window.innerWidth, window.innerHeight);

    const timeSec = (now - this.startTime) * 0.001;
    const deltaSec = Math.min(0.1, (now - this.lastFrameTime) * 0.001);
    this.lastFrameTime = now;

    this._animateActiveScene(timeSec, deltaSec);
    this._updateCameras(timeSec);

    const cameras = this.enablePipCamera
      ? [this.mainCamera, this.pipCamera]
      : [this.mainCamera];

    this.renderer.beginFrame(timeSec, deltaSec, this.frameId);
    this.renderer.render(
      this.activeScene,
      cameras,
      { pipTarget: this.enablePipCamera ? this.pipRenderTarget : null }
    );

    this.frameId++;
    this.fpsFrames++;
    if (now - this.lastFpsTime >= 500) {
      this.currentFps = Math.round((this.fpsFrames * 1000) / (now - this.lastFpsTime));
      this.fpsFrames = 0;
      this.lastFpsTime = now;
      this._updateHud();
    }

    this.rafId = requestAnimationFrame(this.renderFrame);
  };

  _updateHud() {
    if (!this.hudEl || !this.activeScene) return;
    const s = this.renderer.lastStats;
    const d = this.demo;
    const alloc = this.activeScene.allocator;
    const debugNames = ['0:Lit(PBR+Vol+Shadow)', '1:Albedo', '2:OctNormal', '3:MR/AO', '4:Depth(RevZ)'];

    let extraLine = '';
    if (this.activeScene === d.scene1) {
      const target = d.reparentTargets?.[this.reparentTargetIdx];
      extraLine =
        `CargoSubtree (nodeId不变): Root#${d.cargoRoot}(L${alloc.levelOf[d.cargoRoot]}) -> Mid#${d.cargoMid}(L${alloc.levelOf[d.cargoMid]}) -> Leaf#${d.cargoLeaf}(L${alloc.levelOf[d.cargoLeaf]})\n` +
        `ParentTarget: ${target?.name ?? '-'} | AutoReparent[A]: ${this.autoReparent ? 'ON' : 'OFF'}\n`;
    } else if (this.activeScene === d.stressScene) {
      const charCount = d.animPlayers.length;
      const boneCount = charCount > 0 ? d.animPlayers[0].boneCount * charCount : 0;
      const totalAnims = d.glbAsset?.animations?.length ?? 0;
      const texMB = (this.resources.gpuTextureBytes / (1024 * 1024)).toFixed(1);
      extraLine =
        `GLB Stress: ${charCount} chars (${boneCount} bones) | Clips: ${totalAnims} (offset=${d.animBatchOffset}) | AnimCPU: ${d.animCpuMs.toFixed(2)}ms | Load: ${Math.round(d.glbLoadMs)}ms | TexVRAM: ${texMB}MB\n`;
    } else {
      extraLine = `OrbitArena: ${d.ringNodes?.length ?? 0} orbiting satellites with local moons\n`;
    }

    const valErr = this.gpu.firstError && this.gpu.firstError !== this.gpu.lastError
      ? `${this.gpu.firstError} (Last: ${this.gpu.lastError})`
      : (this.gpu.lastError || 'OK');
    let vfsInfo = 'MemoryOnly';
    if (this.resources.electronLocalFS) {
      vfsInfo = `ElectronLocalFS(${this.resources.electronLocalFS.fileCount} files)`;
    } else if (this.resources.manifestManager) {
      const m = this.resources.manifestManager.getSummary();
      vfsInfo = `PakVFS(${m.pakCount} paks, ${m.totalFiles} files, idbHits=${m.cacheHits})`;
    }

    const controlsLine = this.activeScene === d.stressScene
      ? `Controls: Drag=Orbit | Wheel=Zoom | [S]=SwitchScene | [N]=NextAnims | [+]/[-]=Chars(${d.animPlayers.length}) | [Space]=Pause | [P]=PIP | [0-4]=Debug`
      : `Controls: Drag=Orbit | Wheel=Zoom | [S]=SwitchScene | [P]=TogglePIP | [R]=Reparent | [A]=AutoReparent | [0-4]=Debug`;

    this.hudEl.textContent =
      `LastDance Engine [Scene ${this.activeSceneIdx + 1}/${this.scenes.length}: ${this.activeScene.name}]\n` +
      `Res: ${this.gpu.width}x${this.gpu.height} | FPS: ${this.currentFps} | Cams: ${s.cameraCount} (PIP[P]: ${this.enablePipCamera ? 'ON' : 'OFF'}) | View: ${debugNames[this.renderer.debugMode]}\n` +
      `Nodes: ${s.activeNodes} | ActivePages: ${s.activePages} | MaxDepth: ${s.maxDepth} | Buckets: ${s.buckets} | PtLights: ${s.pointLights} | Emitters: ${s.emitterCount ?? 0}\n` +
      extraLine +
      `VFS: ${vfsInfo} | indirect-first-instance: ${this.gpu.supportsIndirectFirstInstance} | Validation: ${valErr}\n` +
      controlsLine;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._updateHud();
    this.rafId = requestAnimationFrame(this.renderFrame);
  }

  dispose() {
    this.running = false;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    for (const p of this.demo.animPlayers || []) {
      p.dispose();
    }
    this.demo.animPlayers = [];
    for (const scene of this.scenes) {
      scene.dispose();
    }
    this.pipRenderTarget?.dispose();
    this.renderer?.dispose();
    this.resources?.dispose();
    this.engineUniformBuffer?.destroy();
  }
}
