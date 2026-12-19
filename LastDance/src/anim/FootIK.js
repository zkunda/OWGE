/**
 * FootIK：解析双骨 IK（Two-Bone IK）、骨盆补偿（Waist Offset）与 FootLocking 状态机。
 * 纯 JS 零依赖，无 WebGPU 耦合，可供 CPU 角色控制器/测试及未来 GPU FootIKCS 共用同一套契约。
 */

function vLen(x, y, z) {
  return Math.hypot(x, y, z);
}

function vNorm(out, x, y, z) {
  const l = Math.hypot(x, y, z);
  if (l > 1e-6) {
    out[0] = x / l;
    out[1] = y / l;
    out[2] = z / l;
  } else {
    out[0] = 0;
    out[1] = 1;
    out[2] = 0;
  }
  return out;
}

function moveToward(curr, target, maxDelta) {
  if (Math.abs(target - curr) <= maxDelta) return target;
  return curr + Math.sign(target - curr) * maxDelta;
}

function wrapAngleRad(rad) {
  let a = rad % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  if (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * 解析 Two-Bone IK（余弦定理，零迭代抖动）。
 * @param {ArrayLike<number>} hipPos 大腿根世界位置 `[x, y, z]`
 * @param {ArrayLike<number>} kneePos 膝盖初始世界位置 `[x, y, z]`
 * @param {ArrayLike<number>} anklePos 脚踝初始世界位置 `[x, y, z]`
 * @param {ArrayLike<number>} targetPos 目标脚踝世界位置 `[x, y, z]`
 * @param {ArrayLike<number>} poleVec 膝盖朝向参考向量（如角色正前方）
 * @param {Float32Array | number[]} [outKnee] 输出膝盖世界位置
 * @param {Float32Array | number[]} [outAnkle] 输出脚踝世界位置
 */
export function solveTwoBoneIK(
  hipPos,
  kneePos,
  anklePos,
  targetPos,
  poleVec,
  outKnee = new Float32Array(3),
  outAnkle = new Float32Array(3)
) {
  const l1 = Math.max(1e-4, vLen(kneePos[0] - hipPos[0], kneePos[1] - hipPos[1], kneePos[2] - hipPos[2]));
  const l2 = Math.max(1e-4, vLen(anklePos[0] - kneePos[0], anklePos[1] - kneePos[1], anklePos[2] - kneePos[2]));

  let tx = targetPos[0] - hipPos[0];
  let ty = targetPos[1] - hipPos[1];
  let tz = targetPos[2] - hipPos[2];
  const rawDist = Math.hypot(tx, ty, tz);
  const minDist = Math.max(1e-3, Math.abs(l1 - l2) + 1e-4);
  const maxDist = Math.max(minDist, l1 + l2 - 1e-4);
  const dist = Math.max(minDist, Math.min(maxDist, rawDist));

  const dir = [0, -1, 0];
  if (rawDist > 1e-6) {
    dir[0] = tx / rawDist;
    dir[1] = ty / rawDist;
    dir[2] = tz / rawDist;
  }

  outAnkle[0] = hipPos[0] + dir[0] * dist;
  outAnkle[1] = hipPos[1] + dir[1] * dist;
  outAnkle[2] = hipPos[2] + dir[2] * dist;

  // 余弦定理求大腿与 hip->target 的夹角
  const cosAngle = Math.max(-1, Math.min(1, (l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist)));
  const sinAngle = Math.sqrt(Math.max(0, 1 - cosAngle * cosAngle));

  // 将 poleVec 正交投影到垂直于 dir 的平面作为膝盖弯曲方向
  const dotP = poleVec[0] * dir[0] + poleVec[1] * dir[1] + poleVec[2] * dir[2];
  const bend = [0, 0, 1];
  vNorm(bend, poleVec[0] - dir[0] * dotP, poleVec[1] - dir[1] * dotP, poleVec[2] - dir[2] * dotP);

  outKnee[0] = hipPos[0] + (dir[0] * cosAngle + bend[0] * sinAngle) * l1;
  outKnee[1] = hipPos[1] + (dir[1] * cosAngle + bend[1] * sinAngle) * l1;
  outKnee[2] = hipPos[2] + (dir[2] * cosAngle + bend[2] * sinAngle) * l1;

  return { knee: outKnee, ankle: outAnkle, upperLen: l1, lowerLen: l2, clampedDist: dist };
}

/**
 * 计算左右脚相对地面的骨盆高度补偿（Waist 下沉至较低脚能踩实的高度）。
 * @param {number} leftGroundY 左脚下方地面 Y
 * @param {number} rightGroundY 右脚下方地面 Y
 * @param {number} refGroundY 角色胶囊体脚底参考 Y
 * @param {number} [maxOffset] 最大允许下沉距离（米）
 */
export function computeWaistOffset(leftGroundY, rightGroundY, refGroundY, maxOffset = 0.5) {
  const lowest = Math.min(leftGroundY, rightGroundY);
  const delta = lowest - refGroundY;
  return Math.max(-Math.abs(maxOffset), Math.min(Math.abs(maxOffset), delta));
}

/**
 * FootLocking 控制器（双脚独立跟踪 `locked / lockPos / lockYaw / weight`）。
 */
export class FootLockController {
  constructor(config = {}) {
    this.enabled = config.enabled ?? true;
    this.toeAnchor = config.toeAnchor ?? true;
    this.limitRange = config.limitRange ?? 0.2;
    this.transitionSec = Math.max(1e-3, config.transitionSec ?? 0.1);
    this.minStrength = config.minStrength ?? 0.0;
    this.maxRotDiffRad = ((config.maxRotDiffDeg ?? 40) * Math.PI) / 180;
    this.disableRot = config.disableRot ?? false;
    this.disableY = config.disableY ?? false;

    this.feet = {
      L: this._createFootState(),
      R: this._createFootState(),
    };
  }

  _createFootState() {
    return {
      locked: false,
      lockPos: new Float32Array(3),
      lockYaw: 0,
      weight: 0,
      outPos: new Float32Array(3),
      outYaw: 0,
    };
  }

  reset() {
    for (const key of ['L', 'R']) {
      const f = this.feet[key];
      f.locked = false;
      f.weight = 0;
    }
  }

  /**
   * 更新单只脚的锁定状态并返回混合后的目标位置与偏航角。
   * @param {'L' | 'R'} side
   * @param {boolean} contact 是否处于 `FloorContact` 触地期
   * @param {ArrayLike<number>} fkPos 当前 FK 脚世界位置 `[x, y, z]`
   * @param {number} fkYaw 当前 FK 脚偏航角（弧度）
   * @param {number} dt 帧步长（秒）
   */
  updateFoot(side, contact, fkPos, fkYaw, dt) {
    const f = this.feet[side];
    if (!f) throw new Error(`[FootLockController] Invalid foot side: ${side}`);

    if (!this.enabled) {
      f.locked = false;
      f.weight = 0;
      f.outPos[0] = fkPos[0];
      f.outPos[1] = fkPos[1];
      f.outPos[2] = fkPos[2];
      f.outYaw = fkYaw;
      return f;
    }

    if (contact && !f.locked) {
      f.locked = true;
      f.lockPos[0] = fkPos[0];
      f.lockPos[1] = fkPos[1];
      f.lockPos[2] = fkPos[2];
      f.lockYaw = fkYaw;
    }

    if (f.locked) {
      const distErr = Math.hypot(f.lockPos[0] - fkPos[0], f.lockPos[2] - fkPos[2]);
      const yawErr = Math.abs(wrapAngleRad(f.lockYaw - fkYaw));
      if (!contact || distErr > this.limitRange || (!this.disableRot && yawErr > this.maxRotDiffRad)) {
        f.locked = false;
      }
    }

    const targetW = f.locked ? 1.0 : this.minStrength;
    f.weight = moveToward(f.weight, targetW, Math.max(0, dt) / this.transitionSec);

    const w = f.weight;
    f.outPos[0] = fkPos[0] + (f.lockPos[0] - fkPos[0]) * w;
    f.outPos[1] = this.disableY ? fkPos[1] : fkPos[1] + (f.lockPos[1] - fkPos[1]) * w;
    f.outPos[2] = fkPos[2] + (f.lockPos[2] - fkPos[2]) * w;
    f.outYaw = this.disableRot ? fkYaw : fkYaw + wrapAngleRad(f.lockYaw - fkYaw) * w;
    return f;
  }
}
