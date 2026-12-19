/**
 * StandaloneFramework：纯单机运行框架（零网络导入、零 NetClient 开销）。
 * - 生命周期跨场景常驻：init() 绑定键鼠输入，切场景仅调用 detachScene() -> attachScene(loaded)；
 * - 自动兼容“带骨架动画/Root Motion 角色”与“无模型空 SceneNode”两种测试场景；
 * - Web 独立宿主与 Editor PIE 共用同一实现。
 */

import { Camera } from '../scene/Camera.js';
import { INVALID_ID } from '../scene/LevelPageAllocator.js';
import { Lines3D } from '../scene/Lines3D.js';
import { RenderSyncSystem } from '../scene/RenderSyncSystem.js';
import { Quat } from '../math/Math.js';

export class StandaloneFramework {
  /**
   * @param {{
   *   canvas?: HTMLCanvasElement | null,
   *   onStatusChange?: (text: string) => void,
   *   spawnPos?: number[],
   * }} [options]
   */
  constructor(options = {}) {
    this.mode = 'standalone';
    this.canvas = options.canvas ?? null;
    this.onStatusChange = options.onStatusChange ?? null;
    this.defaultSpawnPos = options.spawnPos ? [...options.spawnPos] : [0, 0.05, 6];

    this.camera = new Camera({
      name: 'StandaloneFollowCamera',
      fovY: Math.PI / 3,
      near: 0.1,
      far: 200.0,
      target: [0, 1.1, 0],
    });

    this.camYaw = 0.0;
    this.camPitch = 0.35;
    this.camDistance = 9.0;
    this.facingYaw = 0.0;
    this.velX = 0.0;
    this.velY = 0.0;
    this.velZ = 0.0;
    this.runSpeed = options.runSpeed ?? 5.5;
    this.sprintSpeed = options.sprintSpeed ?? 8.5;
    this.groundAccel = options.groundAccel ?? 12.0;
    this.groundDecel = options.groundDecel ?? 22.0;
    this.airAccel = options.airAccel ?? 10.0;
    this.airDecel = options.airDecel ?? 4.0;
    this._defaultKccConfig = {
      runSpeed: this.runSpeed,
      sprintSpeed: this.sprintSpeed,
      groundAccel: this.groundAccel,
      groundDecel: this.groundDecel,
      airAccel: this.airAccel,
      airDecel: this.airDecel,
    };
    this.jumpRequested = false;
    this.attackRequested = false;
    this.showStaticWireframe = false;

    this._keys = new Set();
    this._unbindInputFns = [];
    this._qTmp = new Float32Array(4);
    this._tmpComPos = [0, 0, 0];
    this._tmpComQuat = [0, 0, 0, 1];
    this._tmpRmVel = new Float32Array(3);

    /** @type {any} */
    this.loaded = null;
    this.playerNodeId = INVALID_ID;
    /** @type {any} */
    this.playerAnim = null;
    /** @type {import('../anim/AnimSM.js').AnimSM | null} */
    this.playerAnimSM = null;
    /** @type {import('../scene/EntityBlackboard.js').EntityBlackboard | null} */
    this.playerBlackboard = null;
    /** @type {RenderSyncSystem | null} */
    this.renderSync = null;
    this.idleClip = null;
    this.runClip = null;
    this.animState = 'idle';
    /** @type {any} */
    this.character = null;
    /** @type {any} */
    this.kccSettings = null;
    /** @type {any} */
    this.kccFilter = null;
    /** @type {Lines3D | null} */
    this.kccLines = null;
    /** @type {Lines3D | null} */
    this.staticLines = null;
    this.spawnPos = [...this.defaultSpawnPos];
  }

  async init() {
    this._bindInput();
    this.onStatusChange?.(this.getStatusText());
  }

  /**
   * 挂载一个由 SceneSerializer 或 PIE 构造的场景句柄（支持热切换，不重建 Framework）。
   * @param {{
   *   scene: import('../scene/Scene.js').Scene,
   *   gpu: any,
   *   physics?: any,
   *   playerNodeId?: number,
   *   playerAnim?: any,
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
    this.facingYaw = 0;
    this.velX = 0;
    this.velY = 0;
    this.velZ = 0;
    this.jumpRequested = false;
    this.attackRequested = false;

    const { scene, gpu, physics } = loaded;
    this.playerAnim = loaded.playerAnim ?? null;
    this.playerAnimSM = loaded.playerAnimSM ?? null;
    this.playerBlackboard = loaded.playerBlackboard ?? null;
    this.renderSync = new RenderSyncSystem(scene);
    this.idleClip = loaded.idleClip ?? null;
    this.runClip = loaded.runClip ?? null;
    this.animState = 'idle';

    // 若场景无角色节点，自动创建空的 SceneNode 由 KCC 直接驱动
    this.playerNodeId =
      loaded.playerNodeId !== undefined && loaded.playerNodeId !== INVALID_ID
        ? loaded.playerNodeId
        : scene.createNode({ pos: this.spawnPos });
    if (this.playerBlackboard && this.playerNodeId !== INVALID_ID) {
      this.renderSync.bind(this.playerNodeId, this.playerBlackboard);
    }

    const kccCfg = loaded.kccConfig || null;
    this.showCapsule = kccCfg?.showCapsule !== false;
    this.runSpeed = kccCfg?.runSpeed ?? this._defaultKccConfig.runSpeed;
    this.sprintSpeed = kccCfg?.sprintSpeed ?? this._defaultKccConfig.sprintSpeed;
    this.groundAccel = kccCfg?.groundAccel ?? this._defaultKccConfig.groundAccel;
    this.groundDecel = kccCfg?.groundDecel ?? this._defaultKccConfig.groundDecel;
    this.airAccel = kccCfg?.airAccel ?? this._defaultKccConfig.airAccel;
    this.airDecel = kccCfg?.airDecel ?? this._defaultKccConfig.airDecel;

    if (physics?.crashcat && physics?.world && physics?.sync) {
      const { crashcat, world, sync, objMoving } = physics;
      const radius = kccCfg?.radius ?? 0.35;
      const halfCyl = kccCfg?.halfHeightOfCylinder ?? 0.45;
      const kccShape = crashcat.capsule.create({ halfHeightOfCylinder: halfCyl, radius });
      const ch = crashcat.kcc.create(
        {
          shape: kccShape,
          shapeOffset: kccCfg?.shapeOffset ?? [0, halfCyl + radius, 0],
          maxSlopeAngle: ((kccCfg?.maxSlopeAngleDeg ?? 45) * Math.PI) / 180,
          enhancedInternalEdgeRemoval: true,
          innerRigidBody: { shape: kccShape, objectLayer: objMoving },
        },
        this.spawnPos,
        [0, 0, 0, 1]
      );
      crashcat.kcc.add(world, ch);
      sync.bindKCC(this.playerNodeId, ch, { syncRotation: false });

      this.character = ch;
      this.kccSettings = crashcat.kcc.createDefaultUpdateSettings();
      this.kccFilter = crashcat.filter.create(world.settings.layers);

      if (gpu) {
        this.kccLines = new Lines3D(gpu, { label: 'Framework_KCCLines', depthTest: true, visible: this.showCapsule });
        await this.kccLines.init();
        scene.addForwardRenderable(this.kccLines);

        if (loaded.staticBodies?.length) {
          this.staticLines = new Lines3D(gpu, {
            label: 'Framework_StaticLines',
            depthTest: true,
            visible: this.showStaticWireframe,
          });
          await this.staticLines.init();
          scene.addForwardRenderable(this.staticLines);
          const allVerts = [];
          const allCols = [];
          for (const body of loaded.staticBodies) {
            const dbg = crashcat.debug.body(body, { color: [0.35, 0.7, 1.0] });
            for (let i = 0; i < dbg.vertices.length; i++) allVerts.push(dbg.vertices[i]);
            for (let i = 0; i < dbg.colors.length; i++) allCols.push(dbg.colors[i]);
          }
          this.staticLines.setLines(new Float32Array(allVerts), new Float32Array(allCols), allVerts.length / 6);
        }
      }
    }

    this.onStatusChange?.(this.getStatusText());
  }

  detachScene() {
    this.kccLines?.dispose();
    this.kccLines = null;
    this.staticLines?.dispose();
    this.staticLines = null;
    this.character = null;
    this.kccSettings = null;
    this.kccFilter = null;
    this.playerAnim = null;
    this.playerAnimSM = null;
    this.playerBlackboard = null;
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

    const { scene, physics } = this.loaded;
    let fwd = 0;
    let right = 0;
    if (this._keys.has('KeyW') || this._keys.has('ArrowUp')) fwd += 1;
    if (this._keys.has('KeyS') || this._keys.has('ArrowDown')) fwd -= 1;
    if (this._keys.has('KeyD') || this._keys.has('ArrowRight')) right += 1;
    if (this._keys.has('KeyA') || this._keys.has('ArrowLeft')) right -= 1;
    const len = Math.hypot(fwd, right);
    if (len > 0) {
      fwd /= len;
      right /= len;
    }

    if (!this.playerAnimSM && this.playerAnim && this.idleClip && this.runClip && this.idleClip !== this.runClip) {
      const nextState = len > 0.01 ? 'run' : 'idle';
      if (nextState !== this.animState) {
        this.animState = nextState;
        this.playerAnim.setClipAsync(nextState === 'run' ? this.runClip : this.idleClip, {
          blendDuration: 0.15,
          loop: true,
        });
      }
    }

    const fwdX = -Math.sin(this.camYaw);
    const fwdZ = -Math.cos(this.camYaw);
    const rightX = Math.cos(this.camYaw);
    const rightZ = -Math.sin(this.camYaw);
    const dirX = fwdX * fwd + rightX * right;
    const dirZ = fwdZ * fwd + rightZ * right;

    let angleDiffDeg = 0;
    let rawAngleDiffRad = 0;
    if (len > 0.01 && this.playerNodeId !== INVALID_ID) {
      const targetYaw = Math.atan2(dirX, dirZ);
      let diff = targetYaw - this.facingYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      rawAngleDiffRad = diff;
      angleDiffDeg = (diff * 180) / Math.PI;

      // 若当前状态机状态显式声明 driveYaw: true（如 Start / Brake_180），由动画 Root Δyaw 驱动转身，避免代码抢转
      const topEntry = this.playerAnimSM?._blendStack?.[this.playerAnimSM._blendStack.length - 1];
      const animDrivesYaw = Boolean(topEntry?.state?.driveYaw);
      if (!animDrivesYaw) {
        // 帧率无关指数阻尼 + 归一化，避免卡顿帧 Math.min(1, dt * 14) = 1.0 造成单帧瞬移朝向
        const turnAlpha = 1.0 - Math.exp(-10.0 * Math.max(0, dt));
        const maxTurnStep = 10.0 * Math.max(0, dt); // 上限约 573°/s，保持小/中角度转向手感一致
        const rawStep = diff * turnAlpha;
        const step = Math.abs(rawStep) > maxTurnStep ? Math.sign(rawStep) * maxTurnStep : rawStep;
        this.facingYaw += step;
        while (this.facingYaw > Math.PI) this.facingYaw -= Math.PI * 2;
        while (this.facingYaw < -Math.PI) this.facingYaw += Math.PI * 2;
        scene.setLocalTransform(this.playerNodeId, {
          rot: Quat.fromEulerXYZ(this._qTmp, 0, this.facingYaw, 0),
        });
      }
    }

    let pos = this.spawnPos;
    if (physics?.crashcat && this.character) {
      const { crashcat, world, sync } = physics;
      const desiredSpeed = this._keys.has('ShiftLeft') || this._keys.has('ShiftRight')
        ? this.sprintSpeed
        : this.runSpeed;
      const onGroundBefore = this.character.ground.state === crashcat.kcc.GroundState.ON_GROUND;

      // 真实水平速度由加速度 / 制动减速度积分得到，并在 desiredSpeed 处 clamp
      const targetVx = len > 0.01 ? dirX * desiredSpeed : 0;
      const targetVz = len > 0.01 ? dirZ * desiredSpeed : 0;
      const dvx = targetVx - this.velX;
      const dvz = targetVz - this.velZ;
      const dvLen = Math.hypot(dvx, dvz);
      if (dvLen > 1e-6) {
        let rate;
        if (len > 0.01) {
          const braking = (this.velX * targetVx + this.velZ * targetVz) < 0;
          rate = onGroundBefore
            ? (braking ? this.groundDecel : this.groundAccel)
            : this.airAccel;
        } else {
          rate = onGroundBefore ? this.groundDecel : this.airDecel;
        }
        const maxStep = rate * dt;
        if (dvLen <= maxStep) {
          this.velX = targetVx;
          this.velZ = targetVz;
        } else {
          const s = maxStep / dvLen;
          this.velX += dvx * s;
          this.velZ += dvz * s;
        }
      }
      if (len > 0.01) {
        const curSpd = Math.hypot(this.velX, this.velZ);
        if (curSpd > desiredSpeed) {
          const clampScale = desiredSpeed / curSpd;
          this.velX *= clampScale;
          this.velZ *= clampScale;
        }
      }
      const actualSpeed = Math.hypot(this.velX, this.velZ);

      let useRmOverride = false;
      let rmGravity = true;
      let rmMode = 'NONE';
      if (this.playerAnimSM && this.playerBlackboard) {
        // 写入真实加速后的水平速率与输入意图，由 AnimSM 结合 Distance Matching / Speed Matching 驱动动画
        const loco = this.playerBlackboard.locomotion;
        loco.speed = actualSpeed;
        loco.desiredSpeed = len > 0.01 ? desiredSpeed : 0;
        loco.hasInput = len > 0.01;
        loco.leftStickLength = Math.min(1, len);
        loco.radDiffDirAndLeftStick = angleDiffDeg;
        loco.angleDiffDeg = angleDiffDeg;
        loco.steer = Math.max(-1, Math.min(1, angleDiffDeg / 90));
        loco.groundDecel = this.groundDecel;
        loco.isGrounded = onGroundBefore;
        loco.moveDir[0] = dirX;
        loco.moveDir[1] = dirZ;
        if (this.jumpRequested && onGroundBefore) loco.jumpRequested = true;
        if (this.attackRequested) {
          loco.attackRequested = true;
          this.attackRequested = false;
        }

        const rm = this.playerAnimSM.update(dt);
        this.playerBlackboard.anim.activeState = this.playerAnimSM.activeStateName || '';
        const hasRmVel = Boolean(rm?.active && this.playerAnim?.computeRootMotionVelocity(this._tmpRmVel, { dt }));
        if (hasRmVel) {
          this.playerBlackboard.anim.rootMotionVel[0] = this._tmpRmVel[0];
          this.playerBlackboard.anim.rootMotionVel[1] = this._tmpRmVel[1];
          this.playerBlackboard.anim.rootMotionVel[2] = this._tmpRmVel[2];
          this.playerBlackboard.anim.useGravity = rm.useGravity;
          this.playerBlackboard.anim.mode = rm.mode;
        } else {
          this.playerBlackboard.anim.rootMotionVel[0] = 0;
          this.playerBlackboard.anim.rootMotionVel[1] = 0;
          this.playerBlackboard.anim.rootMotionVel[2] = 0;
          this.playerBlackboard.anim.useGravity = true;
          this.playerBlackboard.anim.mode = 'NONE';
        }

        // 消费 Brake_180 等 GPU Root+Skl_Root 同帧求值动作退出时一次性提交的朝向增量
        if (this.playerAnimSM.pendingFacingYawDelta) {
          this.facingYaw += this.playerAnimSM.pendingFacingYawDelta;
          this.playerAnimSM.pendingFacingYawDelta = 0;
          while (this.facingYaw > Math.PI) this.facingYaw -= Math.PI * 2;
          while (this.facingYaw < -Math.PI) this.facingYaw += Math.PI * 2;
          scene.setLocalTransform(this.playerNodeId, {
            rot: Quat.fromEulerXYZ(this._qTmp, 0, this.facingYaw, 0),
          });
        }

        // 若当前状态声明 driveYaw: true，即使不覆写水平速度也让动画 Root Δyaw 驱动角色朝向
        const activeTop = this.playerAnimSM._blendStack?.[this.playerAnimSM._blendStack.length - 1];
        const animDrivesYaw = Boolean(activeTop?.state?.driveYaw);
        if (hasRmVel && !this.playerAnimSM.shouldDriveVelocity && animDrivesYaw && Math.abs(rm.yaw) > 1e-6) {
          this.facingYaw += rm.yaw;
          while (this.facingYaw > Math.PI) this.facingYaw -= Math.PI * 2;
          while (this.facingYaw < -Math.PI) this.facingYaw += Math.PI * 2;
          scene.setLocalTransform(this.playerNodeId, {
            rot: Quat.fromEulerXYZ(this._qTmp, 0, this.facingYaw, 0),
          });
        }

        // 仅当状态或 Montage 显式声明 driveVelocity: true 或资产 usage === 'DRIVE_VELOCITY' 时，由 Root Motion 覆写 KCC 速度
        if (hasRmVel && this.playerAnimSM.shouldDriveVelocity) {
          useRmOverride = true;
          rmGravity = rm.useGravity;
          rmMode = rm.mode;
          // 同步回写 KCC 内部速度，确保 Root Motion 驱动段结束切回 KCC 控速时零速度跳变
          this.velX = this._tmpRmVel[0];
          this.velZ = this._tmpRmVel[2];
          loco.speed = Math.hypot(this.velX, this.velZ);
          // 仅在 XZ_YAW / FULL_3D 剥离了 Root Yaw 时才累加 rm.yaw；XZ_ONLY 下 Root Yaw 留在 GPU 同帧求值
          if (rmMode !== 'XZ_ONLY' && rmMode !== 'NONE' && Math.abs(rm.yaw) > 1e-6) {
            this.facingYaw += rm.yaw;
            while (this.facingYaw > Math.PI) this.facingYaw -= Math.PI * 2;
            while (this.facingYaw < -Math.PI) this.facingYaw += Math.PI * 2;
            scene.setLocalTransform(this.playerNodeId, {
              rot: Quat.fromEulerXYZ(this._qTmp, 0, this.facingYaw, 0),
            });
          }
        }
      } else if (this.playerAnim) {
        const rm = this.playerAnim.advance(dt);
        if (rm?.active && this.playerAnim.computeRootMotionVelocity(this._tmpRmVel, { dt })) {
          useRmOverride = true;
          rmGravity = rm.useGravity;
          rmMode = rm.mode;
          // 仅在 XZ_YAW / FULL_3D 剥离了 Root Yaw 时才累加 rm.yaw；XZ_ONLY 下 Root Yaw 留在 GPU 同帧求值
          if (rmMode !== 'XZ_ONLY' && rmMode !== 'NONE' && Math.abs(rm.yaw) > 1e-6) {
            this.facingYaw += rm.yaw;
            while (this.facingYaw > Math.PI) this.facingYaw -= Math.PI * 2;
            while (this.facingYaw < -Math.PI) this.facingYaw += Math.PI * 2;
            scene.setLocalTransform(this.playerNodeId, {
              rot: Quat.fromEulerXYZ(this._qTmp, 0, this.facingYaw, 0),
            });
          }
        }
      }

      const moveX = useRmOverride ? this._tmpRmVel[0] : this.velX;
      const moveZ = useRmOverride ? this._tmpRmVel[2] : this.velZ;
      const onGround = onGroundBefore;

      if (useRmOverride && rmMode === 'FULL_3D' && !rmGravity) {
        this.velY = this._tmpRmVel[1];
      } else if (onGround) {
        this.velY = this.jumpRequested ? 8.0 : 0;
      } else {
        this.velY = Math.max(-25, this.velY - 22 * dt);
      }
      this.jumpRequested = false;

      const grav = useRmOverride && rmMode === 'FULL_3D' && !rmGravity ? [0, 0, 0] : [0, -22, 0];
      this.character.linearVelocity = [moveX, this.velY, moveZ];
      crashcat.kcc.update(world, this.character, dt, grav, this.kccSettings, undefined, this.kccFilter);
      sync.syncToScene();

      pos = this.character.position;
      this._updateKccDebugLines(crashcat, onGround, pos);
    }

    this.renderSync?.update();

    const cosP = Math.cos(this.camPitch);
    const ty = pos[1] + 1.1;
    this.camera.setLookAt(
      [
        pos[0] + this.camDistance * cosP * Math.sin(this.camYaw),
        ty + this.camDistance * Math.sin(this.camPitch),
        pos[2] + this.camDistance * cosP * Math.cos(this.camYaw),
      ],
      [pos[0], ty, pos[2]]
    );
    this.camera.updateMatrices(aspect);
  }

  setShowCapsule(visible) {
    this.showCapsule = Boolean(visible);
    if (this.kccLines) {
      this.kccLines.visible = this.showCapsule;
    }
  }

  _drawKccDebugLines(crashcat, comPos, comQuat, basePos, facingYaw, onGround) {
    if (!this.kccLines || !this.character || !this.showCapsule) return;
    const dbg = crashcat.debug.shape(this.character.shape, comPos, comQuat, {
      color: onGround ? [0.2, 1.0, 0.45] : [1.0, 0.78, 0.2],
    });
    const arrowY = basePos[1] + 0.9;
    const ax = basePos[0] + Math.sin(facingYaw) * 0.95;
    const az = basePos[2] + Math.cos(facingYaw) * 0.95;

    const verts = new Float32Array(dbg.vertices.length + 6);
    verts.set(dbg.vertices, 0);
    verts.set([basePos[0], arrowY, basePos[2], ax, arrowY, az], dbg.vertices.length);

    const cols = new Float32Array(dbg.colors.length + 6);
    cols.set(dbg.colors, 0);
    cols.set([1.0, 0.35, 0.25, 1.0, 0.35, 0.25], dbg.colors.length);

    this.kccLines.setLines(verts, cols, dbg.numLines + 1);
  }

  _updateKccDebugLines(crashcat, onGround, p) {
    if (!this.kccLines || !this.character || !this.showCapsule) return;
    crashcat.kcc.getCenterOfMassTransform(this.character, this._tmpComPos, this._tmpComQuat);
    this._drawKccDebugLines(crashcat, this._tmpComPos, this._tmpComQuat, p, this.facingYaw, onGround);
  }

  /**
   * 在不修改物理 KCC 状态的前提下，按指定角色世界姿态刷新胶囊体调试线框与朝向箭头（如回放模式）。
   * @param {ArrayLike<number>} pos
   * @param {ArrayLike<number> | null} [rot]
   * @param {boolean} [onGround=true]
   */
  syncKccDebugFromPose(pos, rot = null, onGround = true) {
    const crashcat = this.loaded?.physics?.crashcat;
    if (!crashcat || !this.kccLines || !this.character || !this.showCapsule || !pos) return;
    const cq = this.character.quaternion;
    const off = this.character.shapeOffset;
    if (cq && off) {
      const qx = cq[0], qy = cq[1], qz = cq[2], qw = cq[3];
      const ox = off[0], oy = off[1], oz = off[2];
      const tx = 2 * (qy * oz - qz * oy);
      const ty = 2 * (qz * ox - qx * oz);
      const tz = 2 * (qx * oy - qy * ox);
      this._tmpComPos[0] = pos[0] + ox + qw * tx + (qy * tz - qz * ty);
      this._tmpComPos[1] = pos[1] + oy + qw * ty + (qz * tx - qx * tz);
      this._tmpComPos[2] = pos[2] + oz + qw * tz + (qx * ty - qy * tx);
      this._tmpComQuat[0] = qx;
      this._tmpComQuat[1] = qy;
      this._tmpComQuat[2] = qz;
      this._tmpComQuat[3] = qw;
    } else {
      this._tmpComPos[0] = pos[0];
      this._tmpComPos[1] = pos[1];
      this._tmpComPos[2] = pos[2];
      this._tmpComQuat[0] = 0;
      this._tmpComQuat[1] = 0;
      this._tmpComQuat[2] = 0;
      this._tmpComQuat[3] = 1;
    }

    let facingYaw = this.facingYaw;
    if (rot) {
      const qx = rot[0], qy = rot[1], qz = rot[2], qw = rot[3];
      const fx = 2 * (qx * qz + qw * qy);
      const fz = 1 - 2 * (qx * qx + qy * qy);
      facingYaw = Math.atan2(fx, fz);
    }

    this._drawKccDebugLines(crashcat, this._tmpComPos, this._tmpComQuat, pos, facingYaw, onGround);
  }

  getPlayerPosition() {
    return this.character ? this.character.position : this.spawnPos;
  }

  isOnGround() {
    const crashcat = this.loaded?.physics?.crashcat;
    return Boolean(
      crashcat && this.character && this.character.ground.state === crashcat.kcc.GroundState.ON_GROUND
    );
  }

  getStatusText() {
    return 'Standalone (Offline / Zero-Net)';
  }

  dispose() {
    this.detachScene();
    for (const fn of this._unbindInputFns) fn();
    this._unbindInputFns.length = 0;
  }

  _bindInput() {
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    const onPointerDown = (e) => {
      if (e.button === 0 || e.button === 2) {
        dragging = true;
        lastX = e.clientX;
        lastY = e.clientY;
      }
    };
    const onPointerMove = (e) => {
      if (!dragging) return;
      this.camYaw -= (e.clientX - lastX) * 0.006;
      this.camPitch = Math.max(0.08, Math.min(1.35, this.camPitch + (e.clientY - lastY) * 0.006));
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const onPointerUp = () => {
      dragging = false;
    };
    const onWheel = (e) => {
      e.preventDefault();
      this.camDistance = Math.max(3.5, Math.min(28, this.camDistance * (1 + e.deltaY * 0.001)));
    };
    const onContextMenu = (e) => e.preventDefault();
    const onKeyDown = (e) => {
      this._keys.add(e.code);
      if (e.code === 'Space') {
        e.preventDefault();
        this.jumpRequested = true;
      } else if (e.code === 'KeyJ') {
        this.attackRequested = true;
      } else if (e.code === 'KeyV') {
        this.showStaticWireframe = !this.showStaticWireframe;
        if (this.staticLines) this.staticLines.visible = this.showStaticWireframe;
        this.onStatusChange?.(this.getStatusText());
      } else if (e.code === 'KeyR' && this.loaded?.physics?.crashcat && this.character) {
        this.loaded.physics.crashcat.kcc.setPosition(
          this.loaded.physics.world,
          this.character,
          [...this.spawnPos]
        );
        this.velY = 0;
      }
    };
    const onKeyUp = (e) => this._keys.delete(e.code);

    if (this.canvas) {
      this.canvas.addEventListener('pointerdown', onPointerDown);
      this.canvas.addEventListener('wheel', onWheel, { passive: false });
      this.canvas.addEventListener('contextmenu', onContextMenu);
    }
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    this._unbindInputFns.push(() => {
      if (this.canvas) {
        this.canvas.removeEventListener('pointerdown', onPointerDown);
        this.canvas.removeEventListener('wheel', onWheel);
        this.canvas.removeEventListener('contextmenu', onContextMenu);
      }
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    });
  }
}
