/**
 * StandaloneFramework：极薄单机运行框架（零网络导入、零 NetClient 开销）。
 * - 生命周期跨场景常驻：init() 绑定 PlayerInput，切场景仅调用 detachScene() -> attachScene(loaded)；
 * - 具体职责全部委托给独立标准模块：
 *   - `PlayerInput`（输入采集）
 *   - `FollowCameraController`（第三人称跟随相机）
 *   - `CharacterController`（KCC 物理运动 + AnimSM/RootMotion 仲裁）
 *   - `scene.physicsDebugDraw`（静态碰撞体与角色胶囊体调试线框）
 * - Web 独立宿主、Editor PIE 与 NetClientFramework 共用同一基座。
 */

import { INVALID_ID } from '../scene/LevelPageAllocator.js';
import { RenderSyncSystem } from '../scene/RenderSyncSystem.js';
import { PlayerInput } from '../input/PlayerInput.js';
import { FollowCameraController } from '../scene/FollowCameraController.js';
import { CharacterController } from '../scene/CharacterController.js';

export class StandaloneFramework {
  /**
   * @param {{
   *   canvas?: HTMLCanvasElement | null,
   *   onStatusChange?: (text: string) => void,
   *   spawnPos?: number[],
   *   runSpeed?: number,
   *   sprintSpeed?: number,
   *   groundAccel?: number,
   *   groundDecel?: number,
   *   airAccel?: number,
   *   airDecel?: number,
   * }} [options]
   */
  constructor(options = {}) {
    this.mode = 'standalone';
    this.canvas = options.canvas ?? null;
    this.onStatusChange = options.onStatusChange ?? null;
    this.defaultSpawnPos = options.spawnPos ? [...options.spawnPos] : [0, 0.05, 6];

    this._defaultControllerConfig = {
      ...(options.runSpeed !== undefined ? { runSpeed: options.runSpeed } : {}),
      ...(options.sprintSpeed !== undefined ? { sprintSpeed: options.sprintSpeed } : {}),
      ...(options.groundAccel !== undefined ? { groundAccel: options.groundAccel } : {}),
      ...(options.groundDecel !== undefined ? { groundDecel: options.groundDecel } : {}),
      ...(options.airAccel !== undefined ? { airAccel: options.airAccel } : {}),
      ...(options.airDecel !== undefined ? { airDecel: options.airDecel } : {}),
    };

    this.followCamera = new FollowCameraController({ name: 'StandaloneFollowCamera' });
    this.input = new PlayerInput({
      canvas: this.canvas,
      onToggleWireframe: () => {
        if (this.loaded?.scene) this.loaded.scene.streamingPlayerNodeId = INVALID_ID;
    this.loaded?.scene?.physicsDebugDraw?.toggleStaticWireframe?.();
        this.onStatusChange?.(this.getStatusText());
      },
      onResetPosition: () => {
        this.playerController?.teleport(this.spawnPos);
      },
    });

    /** @type {any} */
    this.loaded = null;
    this.playerNodeId = INVALID_ID;
    /** @type {CharacterController | null} */
    this.playerController = null;
    /** @type {RenderSyncSystem | null} */
    this.renderSync = null;
    this.spawnPos = [...this.defaultSpawnPos];
    this.showCapsule = true;
    this.showStaticWireframe = false;

    this._moveCmd = {
      moveDir: null,
      stickLength: 0,
      sprint: false,
      jump: false,
      attack: false,
    };
  }

  get camera() {
    return this.followCamera.camera;
  }

  get character() {
    return this.playerController?.character ?? null;
  }

  get facingYaw() {
    return this.playerController?.facingYaw ?? 0;
  }

  async init() {
    this.input.bind();
    this.onStatusChange?.(this.getStatusText());
  }

  /**
   * 挂载一个由 SceneSerializer 或 PIE 构造的场景句柄（支持热切换，不重建 Framework）。
   * @param {{
   *   scene: import('../scene/Scene.js').Scene,
   *   gpu?: any,
   *   physics?: any,
   *   playerNodeId?: number,
   *   playerAnim?: any,
   *   playerAnimSM?: any,
   *   playerBlackboard?: any,
   *   characterController?: CharacterController | null,
   *   kccConfig?: object | null,
   *   idleClip?: string | null,
   *   runClip?: string | null,
   *   spawnPos?: number[],
   *   staticBodies?: any[],
   * }} loaded
   */
  async attachScene(loaded) {
    this.detachScene();
    this.loaded = loaded;
    this.spawnPos = loaded.spawnPos ? [...loaded.spawnPos] : [...this.defaultSpawnPos];
    this.input.reset();

    const { scene, physics } = loaded;
    this.renderSync = new RenderSyncSystem(scene);

    // 若场景无角色节点，自动创建空的 SceneNode 由 CharacterController 驱动
    this.playerNodeId =
      loaded.playerNodeId !== undefined && loaded.playerNodeId !== INVALID_ID
        ? loaded.playerNodeId
        : scene.createNode({ pos: this.spawnPos });
    scene.streamingPlayerNodeId = this.playerNodeId;
    if (loaded.playerBlackboard && this.playerNodeId !== INVALID_ID) {
      this.renderSync.bind(this.playerNodeId, loaded.playerBlackboard);
    }

    const ccCfg = { ...this._defaultControllerConfig, ...(loaded.kccConfig || {}) };
    this.showCapsule = ccCfg.showCapsule !== false;

    this.playerController = loaded.characterController ?? new CharacterController({
      scene,
      nodeId: this.playerNodeId,
      physics,
      config: ccCfg,
      spawnPos: this.spawnPos,
      anim: loaded.playerAnim ?? null,
      animSM: loaded.playerAnimSM ?? null,
      blackboard: loaded.playerBlackboard ?? null,
      idleClip: loaded.idleClip ?? null,
      runClip: loaded.runClip ?? null,
    });

    const physDbg = scene.physicsDebugDraw;
    if (physDbg && physics?.crashcat) {
      if (this.playerController.character) {
        await physDbg.ensureCapsuleLines(this.showCapsule);
      }
      if (loaded.staticBodies?.length) {
        await physDbg.setStaticBodies(physics.crashcat, loaded.staticBodies, {
          visible: this.showStaticWireframe,
        });
      }
    }

    this.onStatusChange?.(this.getStatusText());
  }

  detachScene() {
    this.loaded?.scene?.physicsDebugDraw?.dispose?.();
    this.playerController?.dispose?.();
    this.playerController = null;
    this.renderSync?.clear();
    this.renderSync = null;
    this.playerNodeId = INVALID_ID;
    this.loaded = null;
  }

  /**
   * @param {number} deltaSec
   * @param {number} aspect
   */
  update(deltaSec, aspect) {
    const dt = Math.min(deltaSec, 1 / 20);
    if (dt <= 0 || !this.loaded) return;

    const inp = this.input.sample();
    this.followCamera.applyLook(inp.lookDeltaX, inp.lookDeltaY, inp.zoomDelta);

    const moveDir = this.followCamera.inputToWorldDir(inp.moveX, inp.moveY);
    this._moveCmd.moveDir = moveDir;
    this._moveCmd.stickLength = inp.stickLength;
    this._moveCmd.sprint = inp.sprint;
    this._moveCmd.jump = inp.jump;
    this._moveCmd.attack = inp.attack;

    let pos = this.spawnPos;
    if (this.playerController) {
      const res = this.playerController.step(this._moveCmd, dt);
      pos = res.position;
      this.loaded.scene?.physicsDebugDraw?.updateCapsule(
        this.loaded.physics?.crashcat,
        this.playerController.character,
        this.playerController.facingYaw,
        res.onGround
      );
    }

    this.renderSync?.update();
    this.followCamera.update(pos, aspect);
  }

  setShowCapsule(visible) {
    this.showCapsule = Boolean(visible);
    this.loaded?.scene?.physicsDebugDraw?.setShowCapsule(this.showCapsule);
  }

  /**
   * 在不修改物理 KCC 状态的前提下，按指定角色世界姿态刷新胶囊体调试线框与朝向箭头（如回放模式）。
   * @param {ArrayLike<number>} pos
   * @param {ArrayLike<number> | null} [rot]
   * @param {boolean} [onGround=true]
   */
  syncKccDebugFromPose(pos, rot = null, onGround = true) {
    this.loaded?.scene?.physicsDebugDraw?.syncCapsuleFromPose(
      this.loaded?.physics?.crashcat,
      this.playerController?.character ?? null,
      pos,
      rot,
      onGround,
      this.playerController?.facingYaw ?? 0
    );
  }

  getPlayerPosition() {
    return this.playerController ? this.playerController.getPosition() : this.spawnPos;
  }

  isOnGround() {
    return this.playerController ? this.playerController.isOnGround() : false;
  }

  getStatusText() {
    return 'Standalone (Offline / Zero-Net)';
  }

  dispose() {
    this.detachScene();
    this.input.dispose();
  }
}
