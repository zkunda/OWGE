/**
 * CharacterController：引擎标准角色运动控制组件（对应 `components.characterController`，向下兼容 `components.kcc`）。
 *
 * 职责：
 * - 内部持有并驱动 Crashcat 原生 KCC（`this.character`、`kccSettings`、`kccFilter`）；
 * - 统一管理运动参数（速度、加减速、转向速率、跳跃初速、重力、坡度上限）；
 * - 提供地面「速率与朝向分离」（零侧滑、转弯不掉速）与空中惯性运动模型；
 * - 可选桥接 `EntityBlackboard`、`AnimSM` 与 `GPUAnimInstance` 的 Root Motion 驱动权仲裁；
 * - 与输入设备、相机解耦，可直接复用于玩家、AI/NPC、联机预测与无头单元测试。
 */

import { INVALID_ID } from './LevelPageAllocator.js';
import { Quat } from '../math/Math.js';

export const DEFAULT_CHARACTER_CONTROLLER_CONFIG = Object.freeze({
  radius: 0.35,
  halfHeightOfCylinder: 0.45,
  maxSlopeAngleDeg: 45,
  syncRotation: false,
  runSpeed: 5.5,
  sprintSpeed: 8.5,
  groundAccel: 12.0,
  groundDecel: 22.0,
  airAccel: 10.0,
  airDecel: 4.0,
  turnRate: 10.0,
  jumpSpeed: 8.0,
  gravity: -22.0,
  maxFallSpeed: 25.0,
  stepHeight: 0.4,
  showCapsule: true,
});

function wrapAngleRad(rad) {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export class CharacterController {
  /**
   * @param {{
   *   scene: import('./Scene.js').Scene,
   *   nodeId: number,
   *   physics?: { crashcat: any, world: any, sync: any, objMoving: any } | null,
   *   config?: Partial<typeof DEFAULT_CHARACTER_CONTROLLER_CONFIG> & { shapeOffset?: number[] },
   *   spawnPos?: ArrayLike<number>,
   *   spawnRot?: ArrayLike<number>,
   *   anim?: any,
   *   animSM?: import('../anim/AnimSM.js').AnimSM | null,
   *   blackboard?: import('./EntityBlackboard.js').EntityBlackboard | null,
   *   idleClip?: string | null,
   *   runClip?: string | null,
   * }} options
   */
  constructor(options) {
    this.scene = options.scene;
    this.nodeId = options.nodeId ?? INVALID_ID;
    this.physics = options.physics ?? null;
    this.spawnPos = options.spawnPos ? [options.spawnPos[0], options.spawnPos[1], options.spawnPos[2]] : [0, 0.05, 0];

    const cfg = { ...DEFAULT_CHARACTER_CONTROLLER_CONFIG, ...(options.config || {}) };
    this.config = cfg;
    this.runSpeed = cfg.runSpeed;
    this.sprintSpeed = cfg.sprintSpeed;
    this.groundAccel = cfg.groundAccel;
    this.groundDecel = cfg.groundDecel;
    this.airAccel = cfg.airAccel;
    this.airDecel = cfg.airDecel;
    this.turnRate = cfg.turnRate;
    this.jumpSpeed = cfg.jumpSpeed;
    this.gravity = cfg.gravity;
    this.maxFallSpeed = cfg.maxFallSpeed;
    this.stepHeight = cfg.stepHeight;

    this.anim = options.anim ?? null;
    this.animSM = options.animSM ?? null;
    this.blackboard = options.blackboard ?? null;
    this.idleClip = options.idleClip ?? null;
    this.runClip = options.runClip ?? null;
    this._fallbackAnimState = 'idle';

    this.facingYaw = 0;
    this.velX = 0;
    this.velY = 0;
    this.velZ = 0;
    this._inJump = false;

    this._qTmp = new Float32Array(4);
    this._tmpRmVel = new Float32Array(3);

    /** @type {any} */
    this.character = null;
    /** @type {any} */
    this.kccSettings = null;
    /** @type {any} */
    this.kccFilter = null;

    if (this.physics?.crashcat && this.physics?.world && this.physics?.sync) {
      const { crashcat, world, sync, objMoving } = this.physics;
      const radius = cfg.radius;
      const halfCyl = cfg.halfHeightOfCylinder;
      const kccShape = crashcat.capsule.create({ halfHeightOfCylinder: halfCyl, radius });
      const ch = crashcat.kcc.create(
        {
          shape: kccShape,
          shapeOffset: cfg.shapeOffset ?? [0, halfCyl + radius, 0],
          maxSlopeAngle: (cfg.maxSlopeAngleDeg * Math.PI) / 180,
          enhancedInternalEdgeRemoval: true,
          innerRigidBody: { shape: kccShape, objectLayer: objMoving },
        },
        this.spawnPos,
        options.spawnRot ? [...options.spawnRot] : [0, 0, 0, 1]
      );
      crashcat.kcc.add(world, ch);
      if (this.nodeId !== INVALID_ID) {
        sync.bindKCC(this.nodeId, ch, { syncRotation: Boolean(cfg.syncRotation) });
      }
      this.character = ch;
      this.kccSettings = crashcat.kcc.createDefaultUpdateSettings();
      this.kccFilter = crashcat.filter.create(world.settings.layers);
    }
  }

  _applyFacingYaw(yaw) {
    this.facingYaw = wrapAngleRad(yaw);
    if (this.scene && this.nodeId !== INVALID_ID) {
      this.scene.setLocalTransform(this.nodeId, {
        rot: Quat.fromEulerXYZ(this._qTmp, 0, this.facingYaw, 0),
      });
    }
  }

  _turnToward(rawAngleDiffRad, dt) {
    const rate = Math.max(0, this.turnRate);
    const turnAlpha = 1.0 - Math.exp(-rate * Math.max(0, dt));
    const maxTurnStep = rate * Math.max(0, dt);
    const rawStep = rawAngleDiffRad * turnAlpha;
    const step = Math.abs(rawStep) > maxTurnStep ? Math.sign(rawStep) * maxTurnStep : rawStep;
    this._applyFacingYaw(this.facingYaw + step);
  }

  /**
   * 推进单帧角色运动、动画状态机、Root Motion 仲裁与 Crashcat KCC 更新。
   *
   * @param {{
   *   moveDir?: ArrayLike<number> | null,
   *   stickLength?: number,
   *   sprint?: boolean,
   *   jump?: boolean,
   *   attack?: boolean,
   * }} cmd
   * @param {number} dt
   * @returns {{ position: ArrayLike<number>, onGround: boolean }}
   */
  step(cmd, dt) {
    const dirX = Number(cmd?.moveDir?.[0]) || 0;
    const dirZ = Number(cmd?.moveDir?.[1]) || 0;
    const rawDirLen = Math.hypot(dirX, dirZ);
    const stickLength = cmd?.stickLength !== undefined
      ? Math.max(0, Math.min(1, Number(cmd.stickLength) || 0))
      : Math.min(1, rawDirLen);
    const hasInput = stickLength > 0.01 && rawDirLen > 1e-4;
    const normDirX = hasInput ? dirX / rawDirLen : 0;
    const normDirZ = hasInput ? dirZ / rawDirLen : 0;

    // 降级：无 AnimSM 时自动切换 idleClip / runClip
    if (!this.animSM && this.anim && this.idleClip && this.runClip && this.idleClip !== this.runClip) {
      const nextState = hasInput ? 'run' : 'idle';
      if (nextState !== this._fallbackAnimState) {
        this._fallbackAnimState = nextState;
        this.anim.setClipAsync(nextState === 'run' ? this.runClip : this.idleClip, {
          blendDuration: 0.15,
          loop: true,
        });
      }
    }

    let angleDiffDeg = 0;
    let rawAngleDiffRad = 0;
    if (hasInput && this.nodeId !== INVALID_ID) {
      const targetYaw = Math.atan2(normDirX, normDirZ);
      rawAngleDiffRad = wrapAngleRad(targetYaw - this.facingYaw);
      angleDiffDeg = (rawAngleDiffRad * 180) / Math.PI;

      // 无状态机时直接由代码平滑转向；有状态机时延后到 animSM.update() 后再决定，避免切入 driveYaw 首帧抢转
      if (!this.animSM) {
        this._turnToward(rawAngleDiffRad, dt);
      }
    }

    if (!this.physics?.crashcat || !this.character) {
      return { position: this.getPosition(), onGround: true };
    }

    const { crashcat, world, sync } = this.physics;
    const desiredSpeed = cmd?.sprint ? this.sprintSpeed : this.runSpeed;
    const onGroundBefore = this.character.ground.state === crashcat.kcc.GroundState.ON_GROUND;

    // 地面有输入时采用「速率与朝向分离」模型（沿 facingYaw 推进，转弯不掉速、零侧滑漂移）；
    // 地面松手制动与空中移动保留笛卡尔加速度/惯性模型。
    if (onGroundBefore && hasInput) {
      const curSpd = Math.hypot(this.velX, this.velZ);
      const targetSpd = desiredSpeed * stickLength;
      const rate = targetSpd >= curSpd ? this.groundAccel : this.groundDecel;
      const maxStep = rate * dt;
      const nextSpd = Math.abs(targetSpd - curSpd) <= maxStep
        ? targetSpd
        : curSpd + Math.sign(targetSpd - curSpd) * maxStep;
      this.velX = Math.sin(this.facingYaw) * nextSpd;
      this.velZ = Math.cos(this.facingYaw) * nextSpd;
    } else {
      const targetVx = hasInput ? normDirX * desiredSpeed * stickLength : 0;
      const targetVz = hasInput ? normDirZ * desiredSpeed * stickLength : 0;
      const dvx = targetVx - this.velX;
      const dvz = targetVz - this.velZ;
      const dvLen = Math.hypot(dvx, dvz);
      if (dvLen > 1e-6) {
        const rate = hasInput
          ? this.airAccel
          : (onGroundBefore ? this.groundDecel : this.airDecel);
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
      if (hasInput) {
        const curSpd = Math.hypot(this.velX, this.velZ);
        if (curSpd > desiredSpeed) {
          const clampScale = desiredSpeed / curSpd;
          this.velX *= clampScale;
          this.velZ *= clampScale;
        }
      }
    }
    const actualSpeed = Math.hypot(this.velX, this.velZ);

    let useRmOverride = false;
    let rmGravity = true;
    let rmMode = 'NONE';
    if (this.animSM && this.blackboard) {
      const loco = this.blackboard.locomotion;
      loco.speed = actualSpeed;
      loco.desiredSpeed = hasInput ? desiredSpeed * stickLength : 0;
      loco.hasInput = hasInput;
      loco.leftStickLength = stickLength;
      loco.radDiffDirAndLeftStick = angleDiffDeg;
      loco.angleDiffDeg = angleDiffDeg;
      loco.steer = Math.max(-1, Math.min(1, angleDiffDeg / 90));
      loco.groundDecel = this.groundDecel;
      loco.isGrounded = onGroundBefore;
      loco.moveDir[0] = normDirX;
      loco.moveDir[1] = normDirZ;
      if (cmd?.jump && onGroundBefore) loco.jumpRequested = true;
      if (cmd?.attack) loco.attackRequested = true;

      const rm = this.animSM.update(dt);
      this.blackboard.anim.activeState = this.animSM.activeStateName || '';
      const hasRmVel = Boolean(rm?.active && this.anim?.computeRootMotionVelocity(this._tmpRmVel, { dt }));
      if (hasRmVel) {
        this.blackboard.anim.rootMotionVel[0] = this._tmpRmVel[0];
        this.blackboard.anim.rootMotionVel[1] = this._tmpRmVel[1];
        this.blackboard.anim.rootMotionVel[2] = this._tmpRmVel[2];
        this.blackboard.anim.useGravity = rm.useGravity;
        this.blackboard.anim.mode = rm.mode;
      } else {
        this.blackboard.anim.rootMotionVel[0] = 0;
        this.blackboard.anim.rootMotionVel[1] = 0;
        this.blackboard.anim.rootMotionVel[2] = 0;
        this.blackboard.anim.useGravity = true;
        this.blackboard.anim.mode = 'NONE';
      }

      // 消费 Brake_180 等 GPU Root+Skl_Root 同帧求值动作退出时一次性提交的朝向增量
      if (this.animSM.pendingFacingYawDelta) {
        const deltaYaw = this.animSM.pendingFacingYawDelta;
        this.animSM.pendingFacingYawDelta = 0;
        this._applyFacingYaw(this.facingYaw + deltaYaw);
      }

      // 根据活跃状态决定转向权：driveYaw: true 由动画 Root Δyaw 驱动，否则由代码平滑转向
      const activeTop = this.animSM._blendStack?.[this.animSM._blendStack.length - 1];
      const animDrivesYaw = Boolean(activeTop?.state?.driveYaw);
      if (!animDrivesYaw && hasInput && this.nodeId !== INVALID_ID) {
        this._turnToward(rawAngleDiffRad, dt);
        if (onGroundBefore) {
          const spd = Math.hypot(this.velX, this.velZ);
          this.velX = Math.sin(this.facingYaw) * spd;
          this.velZ = Math.cos(this.facingYaw) * spd;
        }
      } else if (hasRmVel && !this.animSM.shouldDriveVelocity && animDrivesYaw && Math.abs(rm.yaw) > 1e-6) {
        this._applyFacingYaw(this.facingYaw + rm.yaw);
      }

      // 仅当状态/Montage 显式声明 driveVelocity: true 时由 Root Motion 覆写 KCC 速度
      if (hasRmVel && this.animSM.shouldDriveVelocity) {
        useRmOverride = true;
        rmGravity = rm.useGravity;
        rmMode = rm.mode;
        this.velX = this._tmpRmVel[0];
        this.velZ = this._tmpRmVel[2];
        loco.speed = Math.hypot(this.velX, this.velZ);
        if (rmMode !== 'XZ_ONLY' && rmMode !== 'NONE' && Math.abs(rm.yaw) > 1e-6) {
          this._applyFacingYaw(this.facingYaw + rm.yaw);
        }
      }
    } else if (this.anim) {
      const rm = this.anim.advance(dt);
      if (rm?.active && this.anim.computeRootMotionVelocity(this._tmpRmVel, { dt })) {
        useRmOverride = true;
        rmGravity = rm.useGravity;
        rmMode = rm.mode;
        if (rmMode !== 'XZ_ONLY' && rmMode !== 'NONE' && Math.abs(rm.yaw) > 1e-6) {
          this._applyFacingYaw(this.facingYaw + rm.yaw);
        }
      }
    }

    const moveX = useRmOverride ? this._tmpRmVel[0] : this.velX;
    const moveZ = useRmOverride ? this._tmpRmVel[2] : this.velZ;

    if (useRmOverride && rmMode === 'FULL_3D' && !rmGravity) {
      this.velY = this._tmpRmVel[1];
      this._inJump = false;
    } else if (onGroundBefore) {
      if (cmd?.jump) {
        this.velY = this.jumpSpeed;
        this._inJump = true;
      } else {
        this.velY = 0;
        this._inJump = false;
      }
    } else {
      this.velY = Math.max(-this.maxFallSpeed, this.velY + this.gravity * dt);
    }

    const grav = useRmOverride && rmMode === 'FULL_3D' && !rmGravity ? [0, 0, 0] : [0, this.gravity, 0];
    // 跳跃滞空期间禁用 walkStairs，防止贴障碍物起跳在半空被吸上台面；
    // 正常走楼梯（非跳跃且非上升）全程保持 walkStairs 开启，避免台阶棱角短暂离地导致反复 fall/land
    if (this.kccSettings?.walkStairsStepUp) {
      this.kccSettings.walkStairsStepUp[1] = (!this._inJump && this.velY <= 0) ? this.stepHeight : 0;
    }
    this.character.linearVelocity = [moveX, this.velY, moveZ];
    crashcat.kcc.update(world, this.character, dt, grav, this.kccSettings, undefined, this.kccFilter);
    sync.syncToScene();

    return {
      position: this.character.position,
      onGround: onGroundBefore,
    };
  }

  /**
   * 将角色瞬移到指定世界坐标并清零速度。
   * @param {ArrayLike<number>} pos
   */
  teleport(pos) {
    if (!pos) return;
    if (this.physics?.crashcat && this.physics?.world && this.character) {
      this.physics.crashcat.kcc.setPosition(
        this.physics.world,
        this.character,
        [pos[0], pos[1], pos[2]]
      );
      this.physics.sync?.syncToScene?.();
    } else if (this.scene && this.nodeId !== INVALID_ID) {
      this.scene.setLocalTransform(this.nodeId, { pos: [pos[0], pos[1], pos[2]] });
    }
    this.velX = 0;
    this.velY = 0;
    this.velZ = 0;
    this._inJump = false;
  }

  getPosition() {
    return this.character ? this.character.position : this.spawnPos;
  }

  getVelocity() {
    return this.character ? this.character.linearVelocity : [this.velX, this.velY, this.velZ];
  }

  isOnGround() {
    const crashcat = this.physics?.crashcat;
    return Boolean(
      crashcat && this.character && this.character.ground.state === crashcat.kcc.GroundState.ON_GROUND
    );
  }

  dispose() {
    this.character = null;
    this.kccSettings = null;
    this.kccFilter = null;
    this.anim = null;
    this.animSM = null;
    this.blackboard = null;
    this.physics = null;
  }
}
