/**
 * PlayerInput：纯输入采集层（键鼠，预留 Gamepad 扩展）。
 * - 与相机、KCC、场景完全解耦，仅输出屏幕/摇杆空间的标准化纯数据快照；
 * - 一次性脉冲输入（jump / attack / lookDelta / zoomDelta）在 `sample()` 时自动消费清零。
 */

export class PlayerInput {
  /**
   * @param {{
   *   canvas?: HTMLCanvasElement | null,
   *   lookSensitivity?: number,
   *   zoomSensitivity?: number,
   *   onToggleWireframe?: () => void,
   *   onResetPosition?: () => void,
   * }} [options]
   */
  constructor(options = {}) {
    this.canvas = options.canvas ?? null;
    this.lookSensitivity = options.lookSensitivity ?? 0.006;
    this.zoomSensitivity = options.zoomSensitivity ?? 0.001;
    this.onToggleWireframe = options.onToggleWireframe ?? null;
    this.onResetPosition = options.onResetPosition ?? null;

    this._keys = new Set();
    this._unbindFns = [];
    this._bound = false;

    this._jumpQueued = false;
    this._attackQueued = false;
    this._lookDeltaX = 0;
    this._lookDeltaY = 0;
    this._zoomDelta = 0;

    // 复用输出对象，避免每帧 GC
    this._frame = {
      moveX: 0,
      moveY: 0,
      stickLength: 0,
      sprint: false,
      jump: false,
      attack: false,
      lookDeltaX: 0,
      lookDeltaY: 0,
      zoomDelta: 0,
    };
  }

  bind() {
    if (this._bound || typeof window === 'undefined') return;
    this._bound = true;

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
      this._lookDeltaX += (e.clientX - lastX) * this.lookSensitivity;
      this._lookDeltaY += (e.clientY - lastY) * this.lookSensitivity;
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const onPointerUp = () => {
      dragging = false;
    };
    const onWheel = (e) => {
      e.preventDefault();
      this._zoomDelta += e.deltaY * this.zoomSensitivity;
    };
    const onContextMenu = (e) => e.preventDefault();
    const onKeyDown = (e) => {
      this._keys.add(e.code);
      if (e.code === 'Space') {
        e.preventDefault();
        this._jumpQueued = true;
      } else if (e.code === 'KeyJ') {
        this._attackQueued = true;
      } else if (e.code === 'KeyV') {
        this.onToggleWireframe?.();
      } else if (e.code === 'KeyR') {
        this.onResetPosition?.();
      }
    };
    const onKeyUp = (e) => this._keys.delete(e.code);
    const onBlur = () => {
      dragging = false;
      this._keys.clear();
    };

    if (this.canvas) {
      this.canvas.addEventListener('pointerdown', onPointerDown);
      this.canvas.addEventListener('wheel', onWheel, { passive: false });
      this.canvas.addEventListener('contextmenu', onContextMenu);
    }
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);

    this._unbindFns.push(() => {
      if (this.canvas) {
        this.canvas.removeEventListener('pointerdown', onPointerDown);
        this.canvas.removeEventListener('wheel', onWheel);
        this.canvas.removeEventListener('contextmenu', onContextMenu);
      }
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    });
  }

  /**
   * 采样本帧标准化输入快照，并自动消费一次性脉冲（jump / attack / lookDelta / zoomDelta）。
   */
  sample() {
    let fwd = 0;
    let right = 0;
    if (this._keys.has('KeyW') || this._keys.has('ArrowUp')) fwd += 1;
    if (this._keys.has('KeyS') || this._keys.has('ArrowDown')) fwd -= 1;
    if (this._keys.has('KeyD') || this._keys.has('ArrowRight')) right += 1;
    if (this._keys.has('KeyA') || this._keys.has('ArrowLeft')) right -= 1;

    const rawLen = Math.hypot(right, fwd);
    const stickLength = Math.min(1, rawLen);
    if (rawLen > 1e-6) {
      right /= rawLen;
      fwd /= rawLen;
    }

    const out = this._frame;
    out.moveX = right;
    out.moveY = fwd;
    out.stickLength = stickLength;
    out.sprint = this._keys.has('ShiftLeft') || this._keys.has('ShiftRight');
    out.jump = this._jumpQueued;
    out.attack = this._attackQueued;
    out.lookDeltaX = this._lookDeltaX;
    out.lookDeltaY = this._lookDeltaY;
    out.zoomDelta = this._zoomDelta;

    this._jumpQueued = false;
    this._attackQueued = false;
    this._lookDeltaX = 0;
    this._lookDeltaY = 0;
    this._zoomDelta = 0;
    return out;
  }

  reset() {
    this._keys.clear();
    this._jumpQueued = false;
    this._attackQueued = false;
    this._lookDeltaX = 0;
    this._lookDeltaY = 0;
    this._zoomDelta = 0;
  }

  dispose() {
    for (const fn of this._unbindFns) fn();
    this._unbindFns.length = 0;
    this._bound = false;
    this.reset();
  }
}
