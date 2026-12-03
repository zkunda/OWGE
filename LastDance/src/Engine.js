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
    this._keys = new Set();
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

    // === Scene 4：Crashcat 碰撞与 KCC 角色控制器测试场景（按需懒加载可选模块） ===
    await this._buildKccDemoScene({ boxMesh, floorMat, armAMat, armBMat, goldMat, pillarMat, cargoMat });
  }

  async _buildKccDemoScene({ boxMesh, floorMat, armAMat, armBMat, goldMat, pillarMat, cargoMat }) {
    const [crashcat, { PhysicsSync }, { Lines3D }] = await Promise.all([
      import('./thirdparty/crashcat.js'),
      import('./scene/PhysicsSync.js'),
      import('./scene/Lines3D.js'),
    ]);

    crashcat.registerAll();

    const kccScene = await this.createScene({ name: 'Crashcat_KCC_Sandbox', maxPages: 128 });
    kccScene.dirLight.direction = [-0.45, -0.82, -0.38];
    kccScene.dirLight.color = [1.0, 0.96, 0.90];
    kccScene.dirLight.intensity = 3.1;
    kccScene.dirLight.shadowExtent = 18;
    kccScene.ambient = { color: [0.24, 0.28, 0.36], intensity: 0.78 };

    kccScene.addPointLight({
      nodeId: INVALID_ID,
      localOffset: [-6, 5.0, 4],
      color: [0.35, 0.8, 1.0],
      intensity: 14.0,
      radius: 18.0,
    });
    kccScene.addPointLight({
      nodeId: INVALID_ID,
      localOffset: [6, 5.0, -5],
      color: [1.0, 0.62, 0.32],
      intensity: 14.0,
      radius: 18.0,
    });

    // Crashcat World 配置（两级层：Static 与 Moving）
    const worldSettings = crashcat.createWorldSettings();
    const bpMoving = crashcat.addBroadphaseLayer(worldSettings);
    const bpStatic = crashcat.addBroadphaseLayer(worldSettings);
    const objMoving = crashcat.addObjectLayer(worldSettings, bpMoving);
    const objStatic = crashcat.addObjectLayer(worldSettings, bpStatic);
    crashcat.enableCollision(worldSettings, objMoving, objStatic);
    crashcat.enableCollision(worldSettings, objMoving, objMoving);
    worldSettings.gravity = [0, -9.81, 0];

    const world = crashcat.createWorld(worldSettings);
    const sync = new PhysicsSync(kccScene, world);
    const staticBodies = [];

    const addStaticBox = ({ pos, size, rot = [0, 0, 0, 1], material = pillarMat, castShadow = true }) => {
      const nodeId = kccScene.createMeshNode({
        mesh: boxMesh,
        material,
        pos,
        rot,
        scale: size,
        castShadow,
      });
      const body = crashcat.rigidBody.create(world, {
        motionType: crashcat.MotionType.STATIC,
        shape: crashcat.box.create({ halfExtents: [size[0] * 0.5, size[1] * 0.5, size[2] * 0.5] }),
        objectLayer: objStatic,
        position: pos,
        quaternion: rot,
      });
      sync.bindBody(nodeId, body);
      staticBodies.push(body);
      return { nodeId, body };
    };

    // 1. 地面
    addStaticBox({ pos: [0, -0.25, 0], size: [34, 0.5, 34], material: floorMat, castShadow: false });

    // 2. 四级台阶（每级高 0.30m，测试 KCC 自动跨台阶 walkStairs）
    for (let i = 0; i < 4; i++) {
      const h = (i + 1) * 0.3;
      addStaticBox({
        pos: [4.0 + i * 0.85, h * 0.5, 0],
        size: [0.85, h, 3.6],
        material: pillarMat,
      });
    }

    // 3. 高台（高 1.2m，衔接台阶与斜坡）
    addStaticBox({ pos: [9.4, 0.6, 0], size: [5.2, 1.2, 5.2], material: armBMat });

    // 4. 可行走缓坡（约 22°，测试爬坡与 stickToFloor 下坡贴地）
    const gentleSlopeRot = Quat.fromEulerXYZ(new Float32Array(4), 0.38, 0, 0);
    addStaticBox({ pos: [9.4, 0.45, 4.35], size: [3.4, 0.35, 3.8], rot: Array.from(gentleSlopeRot), material: goldMat });

    // 5. 过陡斜坡（约 62°，超过 maxSlopeAngle 测试滑落阻挡）
    const steepSlopeRot = Quat.fromEulerXYZ(new Float32Array(4), -1.08, 0, 0);
    addStaticBox({ pos: [9.4, 0.9, -3.55], size: [3.2, 0.35, 2.8], rot: Array.from(steepSlopeRot), material: armAMat });

    // 6. 围墙、柱子与可跳上的低箱子
    addStaticBox({ pos: [-5.0, 1.2, -3.0], size: [1.0, 2.4, 6.0], material: pillarMat });
    addStaticBox({ pos: [-2.0, 1.2, -6.0], size: [6.0, 2.4, 1.0], material: pillarMat });
    addStaticBox({ pos: [-3.2, 0.4, 3.2], size: [1.8, 0.8, 1.8], material: armAMat });
    addStaticBox({ pos: [-5.6, 0.75, 3.2], size: [1.8, 1.5, 1.8], material: goldMat });
    addStaticBox({ pos: [0.0, 1.0, 6.2], size: [1.4, 2.0, 1.4], material: armBMat });

    // 7. 门廊横梁（底面 y = 1.95，高 1.6m 胶囊体刚好可穿过）
    addStaticBox({ pos: [-2.5, 2.2, 0.0], size: [3.2, 0.5, 1.2], material: cargoMat });

    // 8. 水平往复移动的 Kinematic 平台（测试站立跟随移动平台）
    const kinInitPos = [0, 0.35, -3.5];
    const kinPlatformNode = kccScene.createMeshNode({
      mesh: boxMesh,
      material: cargoMat,
      pos: kinInitPos,
      scale: [3.0, 0.35, 2.6],
    });
    const kinPlatformBody = crashcat.rigidBody.create(world, {
      motionType: crashcat.MotionType.KINEMATIC,
      shape: crashcat.box.create({ halfExtents: [1.5, 0.175, 1.3] }),
      objectLayer: objMoving,
      position: kinInitPos,
    });
    sync.bindBody(kinPlatformNode, kinPlatformBody);

    // 9. 角色节点（复用已加载的 Player_Child.glb，无资产时回退为 Box 替身）
    const spawnPos = [0, 0.05, 0];
    let playerNodeId;
    let playerAnim = null;
    let idleClipName = null;
    let runClipName = null;
    if (this.demo.glbAsset) {
      const animNames = this.demo.glbAsset.allAnimationNames || [];
      idleClipName = animNames.find((n) => n === 'Wait_Normal' || n === 'Wait') || animNames.find((n) => n.startsWith('Wait_')) || animNames[0] || null;
      runClipName = animNames.find((n) => n === 'Move_Dash') || animNames.find((n) => n.startsWith('Move_')) || idleClipName;

      playerAnim = kccScene.animations.instantiateGLB(this.demo.glbAsset, {
        pos: spawnPos,
        scale: [1.35, 1.35, 1.35],
        animIndex: 0,
        loop: true,
        castShadow: true,
        fallbackMaterial: floorMat,
      });
      if (idleClipName) {
        playerAnim.setClipAsync(idleClipName, { loop: true });
      }
      playerNodeId = playerAnim.rootNodeId;
    } else {
      playerNodeId = kccScene.createNode({ pos: spawnPos });
      kccScene.createMeshNode({
        parentId: playerNodeId,
        mesh: boxMesh,
        material: armBMat,
        pos: [0, 0.775, 0],
        scale: [0.6, 1.55, 0.6],
      });
    }

    // 10. Crashcat KCC 角色控制器（shapeOffset 抬高半个身高，使 character.position 精确对齐脚底）
    const kccRadius = 0.35;
    const kccHalfCylinder = 0.45; // 总高 = 2*0.45 + 2*0.35 = 1.60m
    const kccShapeOffset = [0, kccHalfCylinder + kccRadius, 0];
    const kccShape = crashcat.capsule.create({
      halfHeightOfCylinder: kccHalfCylinder,
      radius: kccRadius,
    });
    const character = crashcat.kcc.create(
      {
        shape: kccShape,
        shapeOffset: kccShapeOffset,
        maxSlopeAngle: (45 * Math.PI) / 180,
        enhancedInternalEdgeRemoval: true,
        innerRigidBody: { shape: kccShape, objectLayer: objMoving },
      },
      spawnPos,
      [0, 0, 0, 1]
    );
    crashcat.kcc.add(world, character);
    sync.bindKCC(playerNodeId, character, { syncRotation: false });

    const kccUpdateSettings = crashcat.kcc.createDefaultUpdateSettings();
    const kccFilter = crashcat.filter.create(world.settings.layers);

    // 11. 通用 Lines3D 线框调试（动静分离：静态盒只上传 1 次，动态体/KCC 按需每帧更新）
    const staticDebugLines = await new Lines3D(this.gpu, {
      label: 'KCC_StaticCollisionLines',
      depthTest: true,
    }).init();
    kccScene.addForwardRenderable(staticDebugLines);

    // 合并所有静态碰撞盒线框一次性上传
    const mergedVerts = [];
    const mergedCols = [];
    for (const b of staticBodies) {
      const dbg = crashcat.debug.body(b, { color: [0.25, 0.85, 0.95] });
      for (let i = 0; i < dbg.vertices.length; i++) mergedVerts.push(dbg.vertices[i]);
      for (let i = 0; i < dbg.colors.length; i++) mergedCols.push(dbg.colors[i]);
    }
    staticDebugLines.setLines(new Float32Array(mergedVerts), new Float32Array(mergedCols));

    const dynamicDebugLines = await new Lines3D(this.gpu, {
      label: 'KCC_DynamicCollisionLines',
      depthTest: false, // 默认透视叠加，方便观察胶囊体贴地与穿模边界
    }).init();
    kccScene.addForwardRenderable(dynamicDebugLines);

    this.demo.kccScene = kccScene;
    this.demo.kcc = {
      crashcat,
      world,
      sync,
      character,
      kccUpdateSettings,
      kccFilter,
      playerNodeId,
      playerAnim,
      idleClipName,
      runClipName,
      currentAnimState: 'idle',
      kinPlatformNode,
      kinPlatformBody,
      staticDebugLines,
      dynamicDebugLines,
      debugVisible: true,
      velY: 0,
      facingYaw: 0,
      spawnPos,
      jumpRequested: false,
      tmpComPos: [0, 0, 0],
      tmpComQuat: [0, 0, 0, 1],
      tmpRmVel: new Float32Array(3),
    };

    // 默认切到第 4 个测试场景，方便启动后直接体验 WASD + Space
    this.setActiveScene(kccScene);
    this.distance = 10.5;
    this.pitch = 0.42;
    this.yaw = 0.45;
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
    const totalAnims = Math.max(1, d.glbAsset.allAnimationNames?.length || d.glbAsset.animations.length);
    const stride = Math.max(1, Math.floor(totalAnims / Math.max(1, clamped)));

    while (d.animPlayers.length < clamped) {
      const idx = d.animPlayers.length;
      const animIdx = (d.animBatchOffset + idx * stride + 1) % totalAnims;
      const player = d.stressScene.animations.instantiateGLB(d.glbAsset, {
        pos: [0, 0, 0],
        scale: [1.45, 1.45, 1.45],
        animIndex: animIdx,
        time: (idx * 0.37) % 2.0,
        speed: 0.9 + (idx % 5) * 0.08,
        loop: true,
        castShadow: true,
        fallbackMaterial: d.floorMat,
      });
      player.playing = !this.animPaused;
      if (!player.currentClip) {
        player.setClipAsync(animIdx, { time: (idx * 0.37) % 2.0, loop: true });
      }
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
    const totalAnims = Math.max(1, d.glbAsset.allAnimationNames?.length || d.glbAsset.animations.length);
    d.animBatchOffset = (d.animBatchOffset + step) % totalAnims;
    for (let i = 0; i < d.animPlayers.length; i++) {
      const animIdx = (d.animBatchOffset + i) % totalAnims;
      d.animPlayers[i].setClipAsync(animIdx, { time: (i * 0.17) % 1.0, blendDuration: 0.25 });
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
      const code = e.code;
      this._keys.add(code);

      if (e.key === 'Tab') {
        e.preventDefault();
        this.switchScene();
        return;
      }

      // Scene 4（Crashcat KCC）专属按键，避免 W/A/S/D/Space/R 与其他场景快捷键冲突
      if (this.activeScene === this.demo.kccScene && this.demo.kcc) {
        const k = this.demo.kcc;
        if (code === 'Space') {
          e.preventDefault();
          k.jumpRequested = true;
          return;
        }
        if (code === 'KeyW' || code === 'KeyA' || code === 'KeyS' || code === 'KeyD' ||
            code === 'ArrowUp' || code === 'ArrowDown' || code === 'ArrowLeft' || code === 'ArrowRight') {
          return;
        }
        if (e.key === 'v' || e.key === 'V') {
          k.debugVisible = !k.debugVisible;
          k.staticDebugLines.visible = k.debugVisible;
          k.dynamicDebugLines.visible = k.debugVisible;
          this._updateHud();
          return;
        }
        if (e.key === 'x' || e.key === 'X') {
          k.dynamicDebugLines.depthTest = !k.dynamicDebugLines.depthTest;
          this._updateHud();
          return;
        }
        if (e.key === 'r' || e.key === 'R') {
          k.crashcat.kcc.setPosition(k.world, k.character, [...k.spawnPos]);
          k.velY = 0;
          k.sync.syncToScene();
          this._updateHud();
          return;
        }
      }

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
        for (const p of this.demo.animPlayers || []) {
          p.playing = !this.animPaused;
        }
        this._updateHud();
      } else if (e.key >= '0' && e.key <= '4') {
        this.renderer.debugMode = Number(e.key);
        this._updateHud();
      }
    });

    window.addEventListener('keyup', (e) => {
      this._keys.delete(e.code);
    });
    window.addEventListener('blur', () => {
      this._keys.clear();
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
      // GPUAnimationSystem 在 Scene.encodeUpdate 中全 GPU 并行采样与 FK，主线程零骨骼矩阵拷贝
      d.animCpuMs = 0;
    } else if (this.activeScene === d.kccScene && d.kcc) {
      this._updateKccScene(timeSec, deltaSec);
    }
  }

  _updateKccScene(timeSec, deltaSec) {
    const k = this.demo.kcc;
    const { crashcat, world, sync, character, kccUpdateSettings, kccFilter } = k;
    const dt = Math.min(deltaSec, 1 / 20);
    if (dt <= 0) return;

    // 1. 驱动水平往复移动平台（Scene -> Kinematic Body）
    const platX = Math.sin(timeSec * 1.1) * 3.2;
    this.demo.kccScene.setLocalTransform(k.kinPlatformNode, { pos: [platX, 0.35, -3.5] });
    sync.syncToPhysics(dt);
    crashcat.updateWorld(world, undefined, dt);

    // 2. 相机相对方向 WASD / 方向键输入
    let inputForward = 0;
    let inputRight = 0;
    if (this._keys.has('KeyW') || this._keys.has('ArrowUp')) inputForward += 1;
    if (this._keys.has('KeyS') || this._keys.has('ArrowDown')) inputForward -= 1;
    if (this._keys.has('KeyD') || this._keys.has('ArrowRight')) inputRight += 1;
    if (this._keys.has('KeyA') || this._keys.has('ArrowLeft')) inputRight -= 1;

    const len = Math.hypot(inputForward, inputRight);
    if (len > 0) {
      inputForward /= len;
      inputRight /= len;
    }

    // Orbit 相机从 target 指向 eye 的水平向量为 (sin(yaw), cos(yaw))，故相机前向为 (-sin(yaw), -cos(yaw))
    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);

    // 2.1 先更新状态切换与朝向，再推进动画并提取同帧 Root Motion 速度（与 GPU 蒙皮严格帧同步）
    if (k.playerAnim && k.idleClipName && k.runClipName && k.idleClipName !== k.runClipName) {
      const nextState = len > 0.01 ? 'run' : 'idle';
      if (nextState !== k.currentAnimState) {
        k.currentAnimState = nextState;
        k.playerAnim.setClipAsync(nextState === 'run' ? k.runClipName : k.idleClipName, {
          blendDuration: 0.18,
          loop: true,
        });
      }
    }
    if (len > 0.01) {
      const targetYaw = Math.atan2(fwdX * inputForward + rightX * inputRight, fwdZ * inputForward + rightZ * inputRight);
      let diff = targetYaw - k.facingYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      k.facingYaw += diff * Math.min(1, dt * 12);
      this.demo.kccScene.setLocalTransform(k.playerNodeId, {
        rot: Quat.fromEulerXYZ(this._qTmp, 0, k.facingYaw, 0),
      });
    }

    let useRootMotion = false;
    let rmGravity = true;
    let rmMode = 'NONE';
    if (k.playerAnim) {
      k.playerAnim.advance(dt);
      const rm = k.playerAnim.getRootMotionDelta();
      if (rm.active && k.playerAnim.computeRootMotionVelocity(k.tmpRmVel)) {
        useRootMotion = true;
        rmGravity = rm.useGravity;
        rmMode = rm.mode;
        if (Math.abs(rm.yaw) > 1e-6) {
          k.facingYaw += rm.yaw;
          this.demo.kccScene.setLocalTransform(k.playerNodeId, {
            rot: Quat.fromEulerXYZ(this._qTmp, 0, k.facingYaw, 0),
          });
        }
      }
    }

    let moveX = 0;
    let moveZ = 0;
    if (useRootMotion) {
      moveX = k.tmpRmVel[0];
      moveZ = k.tmpRmVel[2];
    } else {
      const speed = (this._keys.has('ShiftLeft') || this._keys.has('ShiftRight')) ? 8.5 : 5.2;
      moveX = (fwdX * inputForward + rightX * inputRight) * speed;
      moveZ = (fwdZ * inputForward + rightZ * inputRight) * speed;
    }

    // 3. 重力与跳跃（含移动平台速度叠加；FULL_3D 且关闭重力时直接采用 Root Motion Y 速度）
    const onGround = character.ground.state === crashcat.kcc.GroundState.ON_GROUND;
    if (useRootMotion && rmMode === 'FULL_3D' && !rmGravity) {
      k.velY = k.tmpRmVel[1];
    } else if (onGround) {
      if (k.jumpRequested) {
        k.velY = 8.4;
      } else {
        k.velY = Math.min(0, character.ground.velocity[1]);
      }
      // 站在移动平台上时继承平台水平速度
      moveX += character.ground.velocity[0];
      moveZ += character.ground.velocity[2];
    } else {
      k.velY = Math.max(-28.0, k.velY - 22.0 * dt);
    }
    k.jumpRequested = false;

    const kccGravity = (useRootMotion && rmMode === 'FULL_3D' && !rmGravity) ? [0, 0, 0] : [0, -22.0, 0];
    character.linearVelocity = [moveX, k.velY, moveZ];
    crashcat.kcc.update(world, character, dt, kccGravity, kccUpdateSettings, undefined, kccFilter);

    // 掉出地板边界自动复位
    if (character.position[1] < -10) {
      crashcat.kcc.setPosition(world, character, [...k.spawnPos]);
      k.velY = 0;
    }

    // 4. 同步 KCC 位置至 SceneNode
    sync.syncToScene();

    // 5. 动态调试线框（仅开启时更新 KCC 胶囊体与移动平台，静态盒零重建）
    if (k.debugVisible) {
      crashcat.kcc.getCenterOfMassTransform(character, k.tmpComPos, k.tmpComQuat);
      const kccColor = onGround ? [0.2, 1.0, 0.45] : [1.0, 0.75, 0.2];
      const capDbg = crashcat.debug.shape(character.shape, k.tmpComPos, k.tmpComQuat, { color: kccColor });
      const platDbg = crashcat.debug.body(k.kinPlatformBody, { color: [1.0, 0.45, 0.9] });

      const vTotal = new Float32Array(capDbg.vertices.length + platDbg.vertices.length);
      vTotal.set(capDbg.vertices, 0);
      vTotal.set(platDbg.vertices, capDbg.vertices.length);

      const cTotal = new Float32Array(capDbg.colors.length + platDbg.colors.length);
      cTotal.set(capDbg.colors, 0);
      cTotal.set(platDbg.colors, capDbg.colors.length);

      k.dynamicDebugLines.setLines(vTotal, cTotal, capDbg.numLines + platDbg.numLines);
    }
  }

  _updateCameras(timeSec) {
    const cosP = Math.cos(this.pitch);
    const t = this.mainCamera.targetPos;
    if (this.activeScene === this.demo.kccScene && this.demo.kcc) {
      const p = this.demo.kcc.character.position;
      t[0] = p[0];
      t[1] = p[1] + 1.15;
      t[2] = p[2];
    } else {
      t[0] = 0;
      t[1] = 1.5;
      t[2] = 0;
    }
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
      if (this.activeScene === this.demo.kccScene && this.demo.kcc) {
        const p = this.demo.kcc.character.position;
        this.pipCamera.setLookAt(
          [p[0] + Math.cos(ang) * 7.5, p[1] + 11.0, p[2] + Math.sin(ang) * 7.5],
          [p[0], p[1] + 0.8, p[2]]
        );
      } else {
        this.pipCamera.setLookAt(
          [Math.cos(ang) * 9.0, 12.5, Math.sin(ang) * 9.0],
          [0, 1.0, 0]
        );
      }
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
      const totalAnims = d.glbAsset?.allAnimationNames?.length ?? d.glbAsset?.animations?.length ?? 0;
      const bakedClips = this.resources.animationClips.filter(Boolean).length;
      const texMB = (this.resources.gpuTextureBytes / (1024 * 1024)).toFixed(1);
      extraLine =
        `GPU Anim: ${charCount} chars (${boneCount} bones) | Clips: ${bakedClips}/${totalAnims} baked (offset=${d.animBatchOffset}) | AnimCPU: ${d.animCpuMs.toFixed(2)}ms | Load: ${Math.round(d.glbLoadMs)}ms | TexVRAM: ${texMB}MB\n`;
    } else if (this.activeScene === d.kccScene && d.kcc) {
      const k = d.kcc;
      const p = k.character.position;
      const groundNames = ['ON_GROUND', 'ON_STEEP_GROUND', 'NOT_SUPPORTED', 'IN_AIR'];
      const gName = groundNames[k.character.ground.state] ?? String(k.character.ground.state);
      extraLine =
        `Crashcat KCC: Pos=(${p[0].toFixed(2)}, ${p[1].toFixed(2)}, ${p[2].toFixed(2)}) | Ground=${gName} | VelY=${k.velY.toFixed(1)} | Wireframe[V]=${k.debugVisible ? 'ON' : 'OFF'} | XRay[X]=${k.dynamicDebugLines.depthTest ? 'OFF' : 'ON'}\n`;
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

    const controlsLine = this.activeScene === d.kccScene
      ? `Controls: [WASD/Arrows]=Move | [Shift]=Sprint | [Space]=Jump | [V]=Wireframe | [X]=XRay | [R]=Reset | [Tab]=SwitchScene | [P]=PIP | [0-4]=Debug`
      : this.activeScene === d.stressScene
      ? `Controls: Drag=Orbit | Wheel=Zoom | [Tab/S]=SwitchScene | [N]=NextAnims | [+]/[-]=Chars(${d.animPlayers.length}) | [Space]=Pause | [P]=PIP | [0-4]=Debug`
      : `Controls: Drag=Orbit | Wheel=Zoom | [Tab/S]=SwitchScene | [P]=TogglePIP | [R]=Reparent | [A]=AutoReparent | [0-4]=Debug`;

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
    if (this.demo.kcc) {
      this.demo.kcc.playerAnim?.dispose();
      this.demo.kcc.staticDebugLines?.dispose();
      this.demo.kcc.dynamicDebugLines?.dispose();
      this.demo.kcc.sync?.clear();
      this.demo.kcc = null;
    }
    for (const scene of this.scenes) {
      scene.dispose();
    }
    this.pipRenderTarget?.dispose();
    this.renderer?.dispose();
    this.resources?.dispose();
    this.engineUniformBuffer?.destroy();
  }
}
