/**
 * OrbitCameraController：3D 编辑器相机控制器（漫游 + Alt/Option 环绕，统一右键旋转）。
 * - 漫游模式（默认）：
 *   - 鼠标右键拖拽：相机自身原地旋转（Look Around）
 *   - W / S / A / D：沿相机朝向前 / 后 / 左 / 右移动（Q / E 垂直升降，Shift 加速）
 *   - 鼠标中键拖拽：相机平移；鼠标滚轮：沿视向前后推拉
 * - 环绕模式（按住 Alt / Option）：
 *   - Alt / Option + 鼠标右键拖拽：围绕选中对象（或当前焦点）环绕旋转（Orbit）
 *   - Alt / Option + 鼠标中键拖拽：平移视角（Pan）
 * - F 键聚焦目标点（`focusOn`）
 * - 仅在 `enabled === true` 且未聚焦输入框时响应，PIE 模式下自动暂停并清空按键状态。
 */

import { Camera } from '../../src/scene/Camera.js';

function isTypingElement(el) {
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

export class OrbitCameraController {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{
   *   yaw?: number,
   *   pitch?: number,
   *   distance?: number,
   *   target?: number[],
   *   moveSpeed?: number,
   *   getOrbitTarget?: (() => number[] | null) | null,
   * }} [options]
   */
  constructor(canvas, {
    yaw = 0.65,
    pitch = -0.32,
    distance = 7.5,
    target = [0, 1.0, 0],
    moveSpeed = 6.0,
    getOrbitTarget = null,
    keybindings = null,
  } = {}) {
    this.canvas = canvas;
    this.yaw = yaw;
    this.pitch = pitch;
    this.moveSpeed = moveSpeed;
    this.getOrbitTarget = getOrbitTarget;
    this.keybindings = keybindings;
    this.position = new Float32Array(3);
    this.target = new Float32Array([target[0], target[1], target[2]]);
    this._orbitPivot = new Float32Array([target[0], target[1], target[2]]);
    this._enabled = true;

    this.camera = new Camera({
      name: 'EditorSceneCamera',
      fovY: Math.PI / 3,
      near: 0.08,
      far: 300.0,
      target: [target[0], target[1], target[2]],
    });

    this.focusOn(target, distance);

    this._dragMode = null; // 'look' | 'orbit' | 'pan'
    this._activePointerId = null;
    this._lastX = 0;
    this._lastY = 0;
    this._keys = new Set();

    this._endDrag = () => {
      if (this._activePointerId !== null) {
        try {
          if (this.canvas.hasPointerCapture?.(this._activePointerId)) {
            this.canvas.releasePointerCapture(this._activePointerId);
          }
        } catch {
          // 忽略已释放或不支持 pointer capture 的环境
        }
        this._activePointerId = null;
      }
      this._dragMode = null;
    };

    this._startDrag = (mode, e) => {
      this._dragMode = mode;
      if (mode === 'orbit') {
        this._syncOrbitPivot();
      }
      this._lastX = e.clientX;
      this._lastY = e.clientY;
      if (typeof e.pointerId === 'number') {
        this._activePointerId = e.pointerId;
        try {
          this.canvas.setPointerCapture?.(e.pointerId);
        } catch {
          // 忽略 mock 或不支持 pointer capture 的环境
        }
      }
    };

    this._onPointerDown = (e) => {
      if (!this._enabled) return;
      if (e.button === 2) {
        e.preventDefault();
        this._startDrag(e.altKey ? 'orbit' : 'look', e);
      } else if (e.button === 1) {
        e.preventDefault();
        this._startDrag('pan', e);
      }
    };

    this._onPointerMove = (e) => {
      if (!this._enabled) return;

      // 兜底同步真实按键状态：处理 macOS / Chromium 偶发漏发 pointerdown 或 pointerup 的情况
      if (typeof e.buttons === 'number') {
        if (this._dragMode) {
          const expectedMask = this._dragMode === 'pan' ? 4 : 2;
          if ((e.buttons & expectedMask) === 0) {
            this._endDrag();
            return;
          }
        } else if (e.target === this.canvas) {
          if (e.buttons & 2) {
            this._startDrag(e.altKey ? 'orbit' : 'look', e);
            return;
          }
          if (e.buttons & 4) {
            this._startDrag('pan', e);
            return;
          }
        }
      }

      if (!this._dragMode) return;

      // 右键拖拽过程中实时响应 Option/Alt 切换，避免中途松开/按下修饰键卡顿
      if ((this._dragMode === 'look' || this._dragMode === 'orbit') && typeof e.altKey === 'boolean') {
        const desiredMode = e.altKey ? 'orbit' : 'look';
        if (desiredMode !== this._dragMode) {
          this._dragMode = desiredMode;
          if (desiredMode === 'orbit') {
            this._syncOrbitPivot();
          }
        }
      }

      const dx = e.clientX - this._lastX;
      const dy = e.clientY - this._lastY;
      this._lastX = e.clientX;
      this._lastY = e.clientY;

      if (this._dragMode === 'look') {
        this.yaw -= dx * 0.005;
        this.pitch = Math.max(-1.5, Math.min(1.5, this.pitch - dy * 0.005));
      } else if (this._dragMode === 'orbit') {
        const dYaw = -dx * 0.005;
        const nextPitch = Math.max(-1.5, Math.min(1.5, this.pitch - dy * 0.005));
        const dPitch = nextPitch - this.pitch;

        const px = this._orbitPivot[0];
        const py = this._orbitPivot[1];
        const pz = this._orbitPivot[2];
        let ox = this.position[0] - px;
        let oy = this.position[1] - py;
        let oz = this.position[2] - pz;

        // 1) 绕世界 Y 轴旋转 dYaw
        const cosY = Math.cos(dYaw);
        const sinY = Math.sin(dYaw);
        const rx1 = ox * cosY + oz * sinY;
        const ry1 = oy;
        const rz1 = -ox * sinY + oz * cosY;

        this.yaw += dYaw;

        // 2) 绕更新后的相机局部 Right 轴旋转 dPitch（Rodrigues 公式）
        const ux = Math.cos(this.yaw);
        const uz = -Math.sin(this.yaw);
        const cosP = Math.cos(dPitch);
        const sinP = Math.sin(dPitch);
        const dot = ux * rx1 + uz * rz1;
        // u × r1，其中 uy = 0
        const cx = -uz * ry1;
        const cy = uz * rx1 - ux * rz1;
        const cz = ux * ry1;

        ox = rx1 * cosP + cx * sinP + ux * dot * (1 - cosP);
        oy = ry1 * cosP + cy * sinP;
        oz = rz1 * cosP + cz * sinP + uz * dot * (1 - cosP);

        this.pitch = nextPitch;
        this.position[0] = px + ox;
        this.position[1] = py + oy;
        this.position[2] = pz + oz;
      } else if (this._dragMode === 'pan') {
        const panSpeed = 0.012;
        const rightX = Math.cos(this.yaw);
        const rightZ = -Math.sin(this.yaw);
        const moveX = -rightX * dx * panSpeed;
        const moveY = dy * panSpeed;
        const moveZ = -rightZ * dx * panSpeed;
        this.position[0] += moveX;
        this.position[1] += moveY;
        this.position[2] += moveZ;
        this.target[0] += moveX;
        this.target[1] += moveY;
        this.target[2] += moveZ;
      }
    };

    this._onPointerUp = () => {
      this._endDrag();
    };

    this._onPointerCancel = () => {
      this._endDrag();
    };

    this._onWheel = (e) => {
      if (!this._enabled) return;
      e.preventDefault();
      const [fx, fy, fz] = this._getForward();
      const step = -e.deltaY * 0.008;
      this.position[0] += fx * step;
      this.position[1] += fy * step;
      this.position[2] += fz * step;
    };

    this._onContextMenu = (e) => {
      if (!this._enabled) return;
      if (e.target === this.canvas || this._dragMode !== null) {
        e.preventDefault();
      }
    };

    this._onKeyDown = (e) => {
      if (!this._enabled || isTypingElement(document.activeElement)) return;
      this._keys.add(e.code);
    };

    this._onKeyUp = (e) => {
      this._keys.delete(e.code);
    };

    this._onBlur = () => {
      this._keys.clear();
      this._endDrag();
    };

    canvas.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('pointercancel', this._onPointerCancel);
    canvas.addEventListener('lostpointercapture', this._onPointerCancel);
    canvas.addEventListener('wheel', this._onWheel, { passive: false });
    window.addEventListener('contextmenu', this._onContextMenu);
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);
  }

  get enabled() {
    return this._enabled;
  }

  set enabled(v) {
    this._enabled = Boolean(v);
    if (!this._enabled) {
      this._keys.clear();
      this._endDrag();
    }
  }

  _syncOrbitPivot() {
    const dynamicTarget = this.getOrbitTarget?.();
    if (dynamicTarget && dynamicTarget.length >= 3) {
      this.target[0] = dynamicTarget[0];
      this.target[1] = dynamicTarget[1];
      this.target[2] = dynamicTarget[2];
    }
    this._orbitPivot[0] = this.target[0];
    this._orbitPivot[1] = this.target[1];
    this._orbitPivot[2] = this.target[2];
  }

  _getForward() {
    const cosP = Math.cos(this.pitch);
    return [
      -Math.sin(this.yaw) * cosP,
      Math.sin(this.pitch),
      -Math.cos(this.yaw) * cosP,
    ];
  }

  focusOn(pos, distance = 6.0) {
    const dist = Math.max(1.0, distance ?? 6.0);
    this.target[0] = pos[0];
    this.target[1] = pos[1];
    this.target[2] = pos[2];
    const [fx, fy, fz] = this._getForward();
    this.position[0] = pos[0] - fx * dist;
    this.position[1] = pos[1] - fy * dist;
    this.position[2] = pos[2] - fz * dist;
  }

  /**
   * 从世界空间 `(eye, target)` 同步相机位置、观察目标与 yaw/pitch（如从 PIE 相机无缝接管）。
   * @param {ArrayLike<number>} eye
   * @param {ArrayLike<number>} [target]
   */
  setLookAt(eye, target) {
    if (!eye || eye.length < 3) return;
    const ex = eye[0];
    const ey = eye[1];
    const ez = eye[2];
    this.position[0] = ex;
    this.position[1] = ey;
    this.position[2] = ez;

    if (target && target.length >= 3) {
      const tx = target[0];
      const ty = target[1];
      const tz = target[2];
      this.target[0] = tx;
      this.target[1] = ty;
      this.target[2] = tz;
      this._orbitPivot[0] = tx;
      this._orbitPivot[1] = ty;
      this._orbitPivot[2] = tz;

      const dx = tx - ex;
      const dy = ty - ey;
      const dz = tz - ez;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > 1e-6) {
        const fx = dx / dist;
        const fy = dy / dist;
        const fz = dz / dist;
        this.pitch = Math.max(-1.5, Math.min(1.5, Math.asin(Math.max(-1, Math.min(1, fy)))));
        if (Math.hypot(fx, fz) > 1e-6) {
          this.yaw = Math.atan2(-fx, -fz);
        }
      }
    }

    const [fx, fy, fz] = this._getForward();
    this.camera.setLookAt([ex, ey, ez], [ex + fx, ey + fy, ez + fz]);
  }

  getState() {
    return {
      position: [this.position[0], this.position[1], this.position[2]],
      yaw: this.yaw,
      pitch: this.pitch,
      target: [this.target[0], this.target[1], this.target[2]],
    };
  }

  setState(state) {
    if (!state || typeof state !== 'object') return false;
    const pos = state.position;
    if (!Array.isArray(pos) || pos.length < 3 || !pos.every(Number.isFinite)) return false;
    const yaw = Number(state.yaw);
    const pitch = Number(state.pitch);
    if (!Number.isFinite(yaw) || !Number.isFinite(pitch)) return false;

    this.position[0] = pos[0];
    this.position[1] = pos[1];
    this.position[2] = pos[2];
    this.yaw = yaw;
    this.pitch = Math.max(-1.5, Math.min(1.5, pitch));

    const [fx, fy, fz] = this._getForward();
    const tgt = state.target;
    if (Array.isArray(tgt) && tgt.length >= 3 && tgt.every(Number.isFinite)) {
      this.target[0] = tgt[0];
      this.target[1] = tgt[1];
      this.target[2] = tgt[2];
    } else {
      this.target[0] = pos[0] + fx * 6.0;
      this.target[1] = pos[1] + fy * 6.0;
      this.target[2] = pos[2] + fz * 6.0;
    }
    this._orbitPivot[0] = this.target[0];
    this._orbitPivot[1] = this.target[1];
    this._orbitPivot[2] = this.target[2];
    this.camera.setLookAt([pos[0], pos[1], pos[2]], [pos[0] + fx, pos[1] + fy, pos[2] + fz]);
    return true;
  }

  update(aspect, dt = 0) {
    const [fx, fy, fz] = this._getForward();
    if (this._enabled && dt > 0 && this._keys.size > 0) {
      let fwd = 0;
      let right = 0;
      let up = 0;
      const kb = this.keybindings;
      const fwdKey = kb?.getKeyCode('camera.moveForward') || 'KeyW';
      const bwdKey = kb?.getKeyCode('camera.moveBackward') || 'KeyS';
      const leftKey = kb?.getKeyCode('camera.moveLeft') || 'KeyA';
      const rightKey = kb?.getKeyCode('camera.moveRight') || 'KeyD';
      const upKey = kb?.getKeyCode('camera.moveUp') || 'KeyE';
      const downKey = kb?.getKeyCode('camera.moveDown') || 'KeyQ';
      if (fwdKey && this._keys.has(fwdKey)) fwd += 1;
      if (bwdKey && this._keys.has(bwdKey)) fwd -= 1;
      if (rightKey && this._keys.has(rightKey)) right += 1;
      if (leftKey && this._keys.has(leftKey)) right -= 1;
      if (upKey && this._keys.has(upKey)) up += 1;
      if (downKey && this._keys.has(downKey)) up -= 1;

      if (fwd !== 0 || right !== 0 || up !== 0) {
        const rightX = Math.cos(this.yaw);
        const rightZ = -Math.sin(this.yaw);
        let vx = fx * fwd + rightX * right;
        let vy = fy * fwd + up;
        let vz = fz * fwd + rightZ * right;
        const len = Math.hypot(vx, vy, vz);
        if (len > 1e-5) {
          const boost = (this._keys.has('ShiftLeft') || this._keys.has('ShiftRight')) ? 2.5 : 1.0;
          const dist = (this.moveSpeed * boost * dt) / len;
          const dx = vx * dist;
          const dy = vy * dist;
          const dz = vz * dist;
          this.position[0] += dx;
          this.position[1] += dy;
          this.position[2] += dz;
          this.target[0] += dx;
          this.target[1] += dy;
          this.target[2] += dz;
        }
      }
    }

    const px = this.position[0];
    const py = this.position[1];
    const pz = this.position[2];
    this.camera.setLookAt(
      [px, py, pz],
      [px + fx, py + fy, pz + fz]
    );
    this.camera.updateMatrices(aspect);
    return this.camera;
  }

  dispose() {
    this._endDrag();
    this.canvas.removeEventListener('pointerdown', this._onPointerDown);
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerup', this._onPointerUp);
    window.removeEventListener('pointercancel', this._onPointerCancel);
    this.canvas.removeEventListener('lostpointercapture', this._onPointerCancel);
    this.canvas.removeEventListener('wheel', this._onWheel);
    window.removeEventListener('contextmenu', this._onContextMenu);
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
  }
}
