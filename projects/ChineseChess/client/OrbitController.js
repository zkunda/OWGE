/**
 * OrbitController：围绕棋盘中心 (0, 0, 0) 的轨道相机控制器（兼容桌面鼠标与 iPad/移动端多点触控）。
 * - 未选中己方棋子时（orbitEnabled = true），单指/左键拖拽可自由绕棋盘中心旋转视角；
 * - 已选中己方棋子时（orbitEnabled = false），锁定旋转，避免选择落点时误拖动镜头；
 * - 支持双指捏合平滑缩放 3D 镜头，并拦截 iOS/iPadOS Safari 的 gesture* / touchmove 防止整页缩放；
 * - 区分“点击”与“拖拽/双指缩放”（位移 < 6px 且未经历双指手势才触发 onClick），右键触发 onCancel。
 */

export class OrbitController {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {import('/LastDance/src/scene/Camera.js').Camera} camera
   * @param {{
   *   target?: [number, number, number],
   *   yaw?: number,
   *   pitch?: number,
   *   distance?: number,
   *   onClick?: (clientX: number, clientY: number) => void,
   *   onCancel?: () => void,
   * }} [options]
   */
  constructor(canvas, camera, options = {}) {
    this.canvas = canvas;
    this.camera = camera;
    this.target = options.target ?? [0, 0, 0];

    this.yaw = options.yaw ?? 0;
    this.pitch = options.pitch ?? 0.92;
    this.distance = options.distance ?? 13.5;

    this.targetYaw = this.yaw;
    this.targetPitch = this.pitch;
    this.targetDistance = this.distance;

    this.minPitch = 0.24;
    this.maxPitch = 1.46;
    this.minDistance = 6.5;
    this.maxDistance = 24.0;

    this.orbitEnabled = true;
    this.onClick = options.onClick ?? null;
    this.onCancel = options.onCancel ?? null;

    /** @type {Map<number, { x: number, y: number }>} */
    this._pointers = new Map();
    this._dragging = false;
    this._wasPinch = false;
    this._downX = 0;
    this._downY = 0;
    this._lastPinchDist = 0;

    this._onPointerDown = (e) => {
      if (e.pointerType === 'mouse' && e.button === 2) {
        this.onCancel?.();
        return;
      }
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.canvas.setPointerCapture?.(e.pointerId);

      if (this._pointers.size === 1) {
        this._dragging = false;
        this._wasPinch = false;
        this._downX = e.clientX;
        this._downY = e.clientY;
        this._lastPinchDist = 0;
      } else if (this._pointers.size === 2) {
        // 进入双指缩放：取消点击判定并记录初始指距
        this._wasPinch = true;
        this._dragging = true;
        this._lastPinchDist = this._getPinchDistance();
      }
    };

    this._onPointerMove = (e) => {
      const prev = this._pointers.get(e.pointerId);
      if (!prev) return;

      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      prev.x = e.clientX;
      prev.y = e.clientY;

      if (this._pointers.size >= 2) {
        const dist = this._getPinchDistance();
        if (this._lastPinchDist > 0 && dist > 0) {
          const delta = this._lastPinchDist - dist;
          this.targetDistance = Math.max(
            this.minDistance,
            Math.min(this.maxDistance, this.targetDistance + delta * 0.04)
          );
        }
        this._lastPinchDist = dist;
        return;
      }

      if (this._wasPinch) return;

      const totalDist = Math.hypot(e.clientX - this._downX, e.clientY - this._downY);
      if (totalDist > 6) {
        this._dragging = true;
      }

      if (this._dragging && this.orbitEnabled) {
        this.targetYaw -= dx * 0.0075;
        this.targetPitch = Math.max(
          this.minPitch,
          Math.min(this.maxPitch, this.targetPitch + dy * 0.0065)
        );
      }
    };

    this._onPointerUp = (e) => {
      if (!this._pointers.has(e.pointerId)) return;
      this._pointers.delete(e.pointerId);
      this.canvas.releasePointerCapture?.(e.pointerId);

      if (this._pointers.size < 2) {
        this._lastPinchDist = 0;
      }

      if (this._pointers.size === 0) {
        const shouldClick = !this._dragging && !this._wasPinch && (e.pointerType !== 'mouse' || e.button === 0);
        this._dragging = false;
        this._wasPinch = false;
        if (shouldClick) {
          this.onClick?.(e.clientX, e.clientY);
        }
      }
    };

    this._onPointerCancel = (e) => {
      this._pointers.delete(e.pointerId);
      if (this._pointers.size < 2) {
        this._lastPinchDist = 0;
      }
      if (this._pointers.size === 0) {
        this._dragging = false;
        this._wasPinch = false;
      }
    };

    this._onWheel = (e) => {
      e.preventDefault();
      this.targetDistance = Math.max(
        this.minDistance,
        Math.min(this.maxDistance, this.targetDistance + e.deltaY * 0.01)
      );
    };

    this._onContextMenu = (e) => {
      e.preventDefault();
    };

    // 专门拦截 iPadOS / iOS Safari 双指手势导致整页缩放
    this._preventGesture = (e) => {
      e.preventDefault();
    };

    this._preventCanvasTouchMove = (e) => {
      e.preventDefault();
    };

    canvas.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('pointercancel', this._onPointerCancel);
    canvas.addEventListener('wheel', this._onWheel, { passive: false });
    canvas.addEventListener('contextmenu', this._onContextMenu);
    canvas.addEventListener('touchmove', this._preventCanvasTouchMove, { passive: false });
    document.addEventListener('gesturestart', this._preventGesture, { passive: false });
    document.addEventListener('gesturechange', this._preventGesture, { passive: false });
    document.addEventListener('gestureend', this._preventGesture, { passive: false });

    this._applyCamera();
  }

  _getPinchDistance() {
    const iter = this._pointers.values();
    const a = iter.next().value;
    const b = iter.next().value;
    if (!a || !b) return 0;
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  /**
   * @param {boolean} enabled
   */
  setOrbitEnabled(enabled) {
    this.orbitEnabled = Boolean(enabled);
  }

  /**
   * 平滑切回指定阵营默认视角（红方 yaw=0，黑方 yaw=Math.PI）。
   * @param {number} yaw
   * @param {number} [pitch=0.92]
   * @param {number} [distance=13.5]
   */
  setPreset(yaw, pitch = 0.92, distance = 13.5) {
    this.targetYaw = yaw;
    this.targetPitch = pitch;
    this.targetDistance = distance;
  }

  /**
   * @param {number} dt
   * @param {number} aspect
   */
  update(dt, aspect) {
    const t = 1 - Math.exp(-Math.min(dt, 0.1) * 14);
    this.yaw += (this.targetYaw - this.yaw) * t;
    this.pitch += (this.targetPitch - this.pitch) * t;
    this.distance += (this.targetDistance - this.distance) * t;
    this._applyCamera();
    this.camera.updateMatrices(aspect);
  }

  _applyCamera() {
    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    const ex = this.target[0] + this.distance * cp * Math.sin(this.yaw);
    const ey = this.target[1] + this.distance * sp;
    const ez = this.target[2] + this.distance * cp * Math.cos(this.yaw);
    this.camera.setLookAt([ex, ey, ez], this.target, [0, 1, 0]);
  }

  dispose() {
    this.canvas.removeEventListener('pointerdown', this._onPointerDown);
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerup', this._onPointerUp);
    window.removeEventListener('pointercancel', this._onPointerCancel);
    this.canvas.removeEventListener('wheel', this._onWheel);
    this.canvas.removeEventListener('contextmenu', this._onContextMenu);
    this.canvas.removeEventListener('touchmove', this._preventCanvasTouchMove);
    document.removeEventListener('gesturestart', this._preventGesture);
    document.removeEventListener('gesturechange', this._preventGesture);
    document.removeEventListener('gestureend', this._preventGesture);
  }
}
