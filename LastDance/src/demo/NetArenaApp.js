/**
 * NetArenaApp：零模型加载的 30m × 20m 篮球场独立 Web/Electron 宿主。
 * - 只负责初始化 Engine 与静态场地场景，运行控制完全交由 Framework（StandaloneFramework / NetClientFramework）；
 * - 支持通过 URL 参数 `?mode=standalone` 或 `?mode=net_client` 切换框架（默认遵循 net_client）。
 */

import { Engine } from '../Engine.js';
import { PhysicsSync } from '../scene/PhysicsSync.js';
import { DefaultPBRShader, createBoxMesh } from '../resource/ResourceManager.js';
import { FrameworkMode, createFramework } from '../framework/FrameworkFactory.js';
import { ClientType } from '../../../shared/protocol/Codec.js';

export class NetArenaApp {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {HTMLElement | null} [hudEl=null]
   */
  constructor(canvas, hudEl = null) {
    this.canvas = canvas;
    this.hudEl = hudEl;
    /** @type {any} */
    this.framework = null;
    /** @type {any} */
    this.loaded = null;

    this.engine = new Engine(canvas, {
      mountAssets: false,
      onUpdate: (_timeSec, deltaSec) => {
        const gpu = this.engine.gpu;
        const aspect = gpu ? gpu.width / Math.max(1, gpu.height) : 16 / 9;
        this.framework?.update(deltaSec, aspect);
      },
      getCameras: () => (this.framework ? [this.framework.camera] : []),
      onHudTick: () => this._updateHud(),
    });
  }

  async init() {
    await this.engine.init();

    const { gpu, resources } = this.engine;
    const crashcat = await import('../../../shared/thirdparty/crashcat.js');
    crashcat.registerAll();

    const scene = await this.engine.createScene('NetArena_30x20', { maxPages: 64 });
    scene.dirLight.direction = [0.45, -0.82, 0.35];
    scene.dirLight.color = [1.0, 0.98, 0.94];
    scene.dirLight.intensity = 2.6;
    scene.ambient = { color: [0.22, 0.25, 0.3], intensity: 0.7 };

    const boxMesh = createBoxMesh(resources, 'NetArena_Box');
    const floorMat = resources.createMaterial({
      label: 'NetArena_FloorMat',
      effect: DefaultPBRShader,
      baseColor: [0.2, 0.24, 0.3, 1.0],
      metallic: 0.0,
      roughness: 0.85,
      persistent: true,
    });
    const wallMat = resources.createMaterial({
      label: 'NetArena_WallMat',
      effect: DefaultPBRShader,
      baseColor: [0.34, 0.39, 0.46, 1.0],
      metallic: 0.05,
      roughness: 0.7,
      persistent: true,
    });
    const obstacleMat = resources.createMaterial({
      label: 'NetArena_ObstacleMat',
      effect: DefaultPBRShader,
      baseColor: [0.68, 0.42, 0.24, 1.0],
      metallic: 0.1,
      roughness: 0.6,
      persistent: true,
    });

    const worldSettings = crashcat.createWorldSettings();
    const bpMoving = crashcat.addBroadphaseLayer(worldSettings);
    const bpStatic = crashcat.addBroadphaseLayer(worldSettings);
    const objMoving = crashcat.addObjectLayer(worldSettings, bpMoving);
    const objStatic = crashcat.addObjectLayer(worldSettings, bpStatic);
    crashcat.enableCollision(worldSettings, objMoving, objStatic);
    crashcat.enableCollision(worldSettings, objMoving, objMoving);
    worldSettings.gravity = [0, -22, 0];

    const world = crashcat.createWorld(worldSettings);
    const sync = new PhysicsSync(scene, world);
    const staticBodies = [];

    const addStaticBox = (pos, size, mat) => {
      scene.createMeshNode({
        mesh: boxMesh,
        material: mat,
        pos,
        scale: size,
        castShadow: size[1] < 10 && pos[1] > -0.1,
      });
      const body = crashcat.rigidBody.create(world, {
        shape: crashcat.box.create({ halfExtents: [size[0] * 0.5, size[1] * 0.5, size[2] * 0.5] }),
        objectLayer: objStatic,
        motionType: crashcat.MotionType.STATIC,
        position: pos,
      });
      staticBodies.push(body);
    };

    // 30m × 20m 篮球场地面、四周围栏、2 根中场柱、2 个低矮高台
    addStaticBox([0, -0.25, 0], [30, 0.5, 20], floorMat);
    addStaticBox([0, 0.75, -10.25], [30.5, 1.5, 0.5], wallMat);
    addStaticBox([0, 0.75, 10.25], [30.5, 1.5, 0.5], wallMat);
    addStaticBox([-15.25, 0.75, 0], [0.5, 1.5, 20], wallMat);
    addStaticBox([15.25, 0.75, 0], [0.5, 1.5, 20], wallMat);
    addStaticBox([-4.5, 1.5, 0], [1.6, 3.0, 1.6], obstacleMat);
    addStaticBox([4.5, 1.5, 0], [1.6, 3.0, 1.6], obstacleMat);
    addStaticBox([-10.5, 0.25, 0], [4.0, 0.5, 6.0], wallMat);
    addStaticBox([10.5, 0.25, 0], [4.0, 0.5, 6.0], wallMat);

    this.loaded = {
      scene,
      gpu,
      physics: { crashcat, world, sync, objMoving, objStatic },
      staticBodies,
      netSyncNodes: [],
      spawnPos: [0, 0.05, 6],
    };

    const queryMode =
      typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search || '').get('mode')
        : null;
    const mode = queryMode === FrameworkMode.STANDALONE
      ? FrameworkMode.STANDALONE
      : FrameworkMode.NET_CLIENT;

    this.framework = await createFramework(mode, {
      canvas: this.canvas,
      clientType: ClientType.WEB,
      onStatusChange: () => this._updateHud(),
    });
    await this.framework.init();
    await this.framework.attachScene(this.loaded);

    await this.engine.setActiveScene(0);
    this._updateHud();
  }

  start() {
    this.engine.start();
  }

  _updateHud() {
    if (!this.hudEl || !this.framework) return;
    const p = this.framework.getPlayerPosition();
    const onGround = this.framework.isOnGround();
    this.hudEl.textContent =
      `OWGE NetArena Sandbox (Zero-Model / Empty SceneNode KCC)\n` +
      `Framework: ${this.framework.getStatusText()}\n` +
      `FPS: ${this.engine.currentFps} | Node #${this.framework.playerNodeId} Pos: (${p[0].toFixed(2)}, ${p[1].toFixed(2)}, ${p[2].toFixed(2)}) | Yaw: ${this.framework.facingYaw.toFixed(2)} | Ground: ${onGround ? 'YES' : 'AIR'}\n` +
      `Controls: [WASD/Arrows]=Move | [Shift]=Sprint | [Space]=Jump | Drag=Orbit | Wheel=Zoom | [V]=StaticWire(${this.framework.showStaticWireframe ? 'ON' : 'OFF'}) | [R]=Reset`;
  }

  dispose() {
    this.framework?.dispose();
    this.framework = null;
    this.loaded?.physics?.sync?.clear();
    this.loaded = null;
    this.engine.dispose();
  }
}
