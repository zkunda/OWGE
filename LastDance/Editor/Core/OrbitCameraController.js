/**
 * OrbitCameraController：3D 编辑器通用轨道相机控制器。
 * - 左键/右键拖拽旋转，Shift+拖拽 或 中键拖拽平移，滚轮缩放，F 键聚焦目标点。
 * - 仅响应绑定 canvas 上的输入，且支持在 PIE 模式下暂停（enabled = false）。
 */

import { Camera } from '../../src/scene/Camera.js';

export class OrbitCameraController {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{ yaw?: number, pitch?: number, distance?: number, target?: number[] }} [options]
   */
  constructor(canvas, {
    yaw = 0.65,
    pitch = 0.38,
    distance = 7.5,
    target = [0, 1.0, 0],
  } = {}) {
    this.canvas = canvas;
    this.yaw = yaw;
    this.pitch = pitch;
    this.distance = distance;
    this.target = new Float32Array(target);
    this.enabled = true;

    this.camera = new Camera({
      name: 'EditorOrbitCamera',
      fovY: Math.PI / 3,
      near: 0.08,
      far: 300.0,
      target: [target[0], target[1], target[2]],
    });

    this._dragMode = null; // 'orbit' | 'pan'
    this._lastX = 0;
    this._lastY = 0;

    this._onPointerDown = (e) => {
      if (!this.enabled) return;
      if (e.button === 1 || (e.button === 0 && e.shiftKey)) {
        this._dragMode = 'pan';
      } else if (e.button === 0 || e.button === 2) {
        this._dragMode = 'orbit';
      } else {
        return;
      }
      this._lastX = e.clientX;
      this._lastY = e.clientY;
    };

    this._onPointerMove = (e) => {
      if (!this.enabled || !this._dragMode) return;
      const dx = e.clientX - this._lastX;
      const dy = e.clientY - this._lastY;
      this._lastX = e.clientX;
      this._lastY = e.clientY;

      if (this._dragMode === 'orbit') {
        this.yaw -= dx * 0.006;
        this.pitch = Math.max(-1.48, Math.min(1.48, this.pitch + dy * 0.006));
      } else if (this._dragMode === 'pan') {
        const panSpeed = this.distance * 0.0018;
        const rightX = Math.cos(this.yaw);
        const rightZ = -Math.sin(this.yaw);
        this.target[0] -= rightX * dx * panSpeed;
        this.target[2] -= rightZ * dx * panSpeed;
        this.target[1] += dy * panSpeed;
      }
    };

    this._onPointerUp = () => {
      this._dragMode = null;
    };

    this._onWheel = (e) => {
      if (!this.enabled) return;
      e.preventDefault();
      this.distance = Math.max(0.8, Math.min(120.0, this.distance * (1 + e.deltaY * 0.001)));
    };

    this._onContextMenu = (e) => {
      if (this.enabled) e.preventDefault();
    };

    canvas.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onPointerUp);
    canvas.addEventListener('wheel', this._onWheel, { passive: false });
    canvas.addEventListener('contextmenu', this._onContextMenu);
  }

  focusOn(pos, distance = null) {
    this.target[0] = pos[0];
    this.target[1] = pos[1];
    this.target[2] = pos[2];
    if (distance !== null) {
      this.distance = Math.max(0.8, distance);
    }
  }

  update(aspect) {
    const cosP = Math.cos(this.pitch);
    const tx = this.target[0];
    const ty = this.target[1];
    const tz = this.target[2];
    this.camera.setLookAt(
      [
        tx + this.distance * cosP * Math.sin(this.yaw),
        ty + this.distance * Math.sin(this.pitch),
        tz + this.distance * cosP * Math.cos(this.yaw),
      ],
      [tx, ty, tz]
    );
    this.camera.updateMatrices(aspect);
    return this.camera;
  }

  dispose() {
    this.canvas.removeEventListener('pointerdown', this._onPointerDown);
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerup', this._onPointerUp);
    this.canvas.removeEventListener('wheel', this._onWheel);
    this.canvas.removeEventListener('contextmenu', this._onContextMenu);
  }
}
