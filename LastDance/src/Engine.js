/**
 * LastDance 核心引擎运行时：
 * - 管理 GPUContext、ResourceManager、DeferredRenderer 与多 Scene 实例
 * - 提供标准生命周期：init() / createScene() / setActiveScene() / start() / stop() / dispose()
 * - 通过回调钩子（onUpdate / getCameras / getRenderOptions / onHudTick / onResize）与具体应用/Demo 解耦
 */

import { GPUContext } from './rhi/GPUContext.js';
import { EngineUniformSchema } from './rhi/StructSchema.js';
import { ResourceManager } from './resource/ResourceManager.js';
import { DeferredRenderer } from './render/DeferredRenderer.js';
import { Scene } from './scene/Scene.js';

export class Engine {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {object} [options]
   * @param {boolean} [options.mountAssets=true]
   * @param {(timeSec: number, deltaSec: number) => void} [options.onUpdate]
   * @param {() => import('./scene/Camera.js').Camera[]} [options.getCameras]
   * @param {() => object} [options.getRenderOptions]
   * @param {(fps: number) => void} [options.onHudTick]
   * @param {(width: number, height: number) => void} [options.onResize]
   */
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.options = options;
    /** @type {GPUContext | null} */
    this.gpu = null;
    /** @type {ResourceManager | null} */
    this.resources = null;
    /** @type {DeferredRenderer | null} */
    this.renderer = null;
    /** @type {GPUBuffer | null} */
    this.engineUniformBuffer = null;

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

    this.onUpdate = options.onUpdate || null;
    this.getCameras = options.getCameras || null;
    this.getRenderOptions = options.getRenderOptions || null;
    this.onHudTick = options.onHudTick || null;
    this.onResize = options.onResize || null;

    this._boundResize = () => {
      if (this.gpu && typeof window !== 'undefined') {
        this.gpu.resize(window.innerWidth, window.innerHeight);
        this.onResize?.(this.gpu.width, this.gpu.height);
      }
    };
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

    if (this.options.mountAssets !== false) {
      const localFS = await this.resources.mountElectronLocalFS();
      if (!localFS && typeof window !== 'undefined' && /^https?:$/i.test(window.location?.protocol || '')) {
        try {
          await this.resources.mountWebAssets();
        } catch (err) {
          console.warn('[Engine] Web manifest not loaded, falling back to built-in assets:', err.message);
        }
      }
    }

    this.renderer = new DeferredRenderer(this.gpu, this.resources);
    await this.renderer.init(this.engineUniformBuffer);

    if (typeof window !== 'undefined') {
      window.addEventListener('resize', this._boundResize);
    }
  }

  /**
   * 预热渲染管线及所有已创建场景的 RenderBundle
   */
  async warmUp() {
    if (!this.renderer) return;
    await this.renderer.warmUpPipelines();
    for (const s of this.scenes) {
      await this.renderer.warmUpScene(s);
    }
  }

  /**
   * @param {object} [options]
   * @returns {Promise<Scene>}
   */
  async createScene(options = {}) {
    if (!this.gpu || !this.resources) {
      throw new Error('Engine must be initialized before creating a scene');
    }
    const scene = new Scene(this.gpu, { ...options, resources: this.resources });
    await scene.init();
    this.scenes.push(scene);
    if (!this.activeScene) {
      this.activeScene = scene;
      this.activeSceneIdx = 0;
    }
    return scene;
  }

  /**
   * @param {number | Scene} indexOrScene
   */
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
  }

  renderFrame = (now) => {
    if (!this.running || !this.activeScene || !this.gpu || !this.renderer) return;
    if (typeof window !== 'undefined') {
      this.gpu.resize(window.innerWidth, window.innerHeight);
    }

    const timeSec = (now - this.startTime) * 0.001;
    const deltaSec = Math.min(0.1, (now - this.lastFrameTime) * 0.001);
    this.lastFrameTime = now;

    this.onUpdate?.(timeSec, deltaSec);

    const cameras = this.getCameras ? this.getCameras() : [];
    const renderOptions = this.getRenderOptions ? this.getRenderOptions() : {};

    this.renderer.beginFrame(timeSec, deltaSec, this.frameId);
    this.renderer.render(this.activeScene, cameras, renderOptions);

    this.frameId++;
    this.fpsFrames++;
    if (now - this.lastFpsTime >= 500) {
      this.currentFps = Math.round((this.fpsFrames * 1000) / (now - this.lastFpsTime));
      this.fpsFrames = 0;
      this.lastFpsTime = now;
      this.onHudTick?.(this.currentFps);
    }

    this.rafId = requestAnimationFrame(this.renderFrame);
  };

  start() {
    if (this.running) return;
    this.running = true;
    this.lastFrameTime = performance.now();
    this.lastFpsTime = this.lastFrameTime;
    this.onHudTick?.(this.currentFps);
    this.rafId = requestAnimationFrame(this.renderFrame);
  }

  stop() {
    this.running = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  dispose() {
    this.stop();
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', this._boundResize);
    }
    for (const scene of this.scenes) {
      scene.dispose();
    }
    this.scenes.length = 0;
    this.activeScene = null;
    this.renderer?.dispose();
    this.resources?.dispose();
    this.engineUniformBuffer?.destroy();
  }
}
