/**
 * FollowCameraController：第三人称轨道跟随相机控制器（has-a Camera）。
 * - 保持 Camera 类的纯数学/渲染职责；
 * - 负责视角旋转/缩放约束、目标点跟随，以及将屏幕空间摇杆输入投影为世界 XZ 移动方向。
 */

import { Camera } from './Camera.js';

export class FollowCameraController {
  /**
   * @param {{
   *   camera?: Camera,
   *   name?: string,
   *   fovY?: number,
   *   near?: number,
   *   far?: number,
   *   yaw?: number,
   *   pitch?: number,
   *   distance?: number,
   *   minPitch?: number,
   *   maxPitch?: number,
   *   minDistance?: number,
   *   maxDistance?: number,
   *   targetOffsetY?: number,
   * }} [options]
   */
  constructor(options = {}) {
    this.camera = options.camera ?? new Camera({
      name: options.name ?? 'FollowCamera',
      fovY: options.fovY ?? Math.PI / 3,
      near: options.near ?? 0.1,
      far: options.far ?? 200.0,
      target: [0, options.targetOffsetY ?? 1.1, 0],
    });

    this.yaw = options.yaw ?? 0.0;
    this.pitch = options.pitch ?? 0.35;
    this.distance = options.distance ?? 9.0;
    this.minPitch = options.minPitch ?? 0.08;
    this.maxPitch = options.maxPitch ?? 1.35;
    this.minDistance = options.minDistance ?? 3.5;
    this.maxDistance = options.maxDistance ?? 28.0;
    this.targetOffsetY = options.targetOffsetY ?? 1.1;

    this._tmpDir = new Float32Array(2);
    this._tmpEye = [0, 0, 0];
    this._tmpTarget = [0, 0, 0];
  }

  /**
   * 应用来自 PlayerInput 的视角增量与滚轮缩放增量。
   * @param {number} lookDeltaX
   * @param {number} lookDeltaY
   * @param {number} [zoomDelta=0]
   */
  applyLook(lookDeltaX, lookDeltaY, zoomDelta = 0) {
    if (lookDeltaX) this.yaw -= lookDeltaX;
    if (lookDeltaY) {
      this.pitch = Math.max(this.minPitch, Math.min(this.maxPitch, this.pitch + lookDeltaY));
    }
    if (zoomDelta) {
      this.distance = Math.max(this.minDistance, Math.min(this.maxDistance, this.distance * (1 + zoomDelta)));
    }
  }

  /**
   * 将屏幕/摇杆空间输入 (moveX=右, moveY=前) 投影为当前相机水平朝向下的世界 XZ 方向。
   * @param {number} moveX
   * @param {number} moveY
   * @param {Float32Array | number[]} [out]
   * @returns {Float32Array | number[]} `[dirX, dirZ]`
   */
  inputToWorldDir(moveX, moveY, out = this._tmpDir) {
    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);
    out[0] = fwdX * moveY + rightX * moveX;
    out[1] = fwdZ * moveY + rightZ * moveX;
    return out;
  }

  /**
   * 按目标世界坐标更新相机姿态与视图/投影矩阵。
   * @param {ArrayLike<number>} targetPos `[x, y, z]`
   * @param {number} aspect
   */
  update(targetPos, aspect) {
    const px = Number(targetPos?.[0]) || 0;
    const py = Number(targetPos?.[1]) || 0;
    const pz = Number(targetPos?.[2]) || 0;
    const ty = py + this.targetOffsetY;
    const cosP = Math.cos(this.pitch);

    this._tmpEye[0] = px + this.distance * cosP * Math.sin(this.yaw);
    this._tmpEye[1] = ty + this.distance * Math.sin(this.pitch);
    this._tmpEye[2] = pz + this.distance * cosP * Math.cos(this.yaw);

    this._tmpTarget[0] = px;
    this._tmpTarget[1] = ty;
    this._tmpTarget[2] = pz;

    this.camera.setLookAt(this._tmpEye, this._tmpTarget);
    this.camera.updateMatrices(aspect);
  }
}
