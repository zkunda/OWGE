/**
 * EntityBlackboard：实体切片化黑板（Sliced Blackboard）+ 轻量事件总线（对齐 EntityBlackboard.md）。
 *
 * 设计要点：
 * - 禁止组件间 GetComponent / 搜寻 sibling 节点，统一通过领域切片（单写多读）与 events 通信；
 * - 标准内置切片：`locomotion`、`anim`、`visual`；业务可随时通过 `mountSlice` 挂载自定义切片；
 * - 提供与 WGSL `pack4x8unorm` / `unpack4x8unorm` 完全对齐的打包工具，供 RenderSyncSystem 写入 SceneNode.custom0/1。
 */

export function pack4x8unorm(x = 0, y = 0, z = 0, w = 0) {
  const b0 = Math.round(Math.max(0, Math.min(1, Number(x) || 0)) * 255) & 0xff;
  const b1 = Math.round(Math.max(0, Math.min(1, Number(y) || 0)) * 255) & 0xff;
  const b2 = Math.round(Math.max(0, Math.min(1, Number(z) || 0)) * 255) & 0xff;
  const b3 = Math.round(Math.max(0, Math.min(1, Number(w) || 0)) * 255) & 0xff;
  return (b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) >>> 0;
}

export function unpack4x8unorm(packed, out = [0, 0, 0, 0]) {
  const u = packed >>> 0;
  out[0] = (u & 0xff) / 255;
  out[1] = ((u >>> 8) & 0xff) / 255;
  out[2] = ((u >>> 16) & 0xff) / 255;
  out[3] = ((u >>> 24) & 0xff) / 255;
  return out;
}

export class EventBus {
  constructor() {
    /** @type {Map<string, Set<Function>>} */
    this._listeners = new Map();
  }

  on(event, fn) {
    if (typeof fn !== 'function') return () => {};
    let set = this._listeners.get(event);
    if (!set) {
      set = new Set();
      this._listeners.set(event, set);
    }
    set.add(fn);
    return () => this.off(event, fn);
  }

  once(event, fn) {
    if (typeof fn !== 'function') return () => {};
    const wrapped = (payload) => {
      this.off(event, wrapped);
      fn(payload);
    };
    return this.on(event, wrapped);
  }

  off(event, fn) {
    const set = this._listeners.get(event);
    if (!set) return;
    set.delete(fn);
    if (set.size === 0) this._listeners.delete(event);
  }

  emit(event, payload = undefined) {
    const set = this._listeners.get(event);
    if (!set || set.size === 0) return;
    // 浅拷贝防御回调内取消订阅
    for (const fn of Array.from(set)) {
      fn(payload);
    }
  }

  clear() {
    this._listeners.clear();
  }
}

export class EntityBlackboard {
  /**
   * @param {{ entityId?: string | null, slices?: Record<string, object> }} [options]
   */
  constructor({ entityId = null, slices = null } = {}) {
    this.entityId = entityId;

    // 1. 移动与物理切片（单写者：KCC / 移动控制器）
    this.locomotion = {
      speed: 0,
      desiredSpeed: 0,
      hasInput: null,
      groundDecel: 22.0,
      velocity: [0, 0, 0],
      isGrounded: true,
      moveDir: [0, 0],
      jumpRequested: false,
      attackRequested: false,
    };

    // 2. 动画切片（单写者：AnimSM）
    this.anim = {
      activeState: '',
      rootMotionVel: [0, 0, 0],
      useGravity: true,
      mode: 'NONE',
    };

    // 3. 视觉表现切片（玩法写意图，RenderSyncSystem 统一消费同步到 GPU）
    this.visual = {
      hitFlash: 0.0,
      dissolve: 0.0,
      emissiveBoost: 0.0,
      rimIntensity: 0.0,
      tint: [1.0, 1.0, 1.0, 1.0],
      overlays: {},
      materialOverrides: {},
      hiddenParts: [],
      _dirty: true,
    };

    // 4. 瞬态事件总线
    this.events = new EventBus();

    if (slices && typeof slices === 'object') {
      for (const [name, data] of Object.entries(slices)) {
        this.mountSlice(name, data);
      }
    }
  }

  /**
   * 按需挂载业务领域切片（如 combat / stamina / climb）
   * @param {string} name
   * @param {object} initialData
   */
  mountSlice(name, initialData = {}) {
    if (!name || name === 'events') {
      throw new Error(`[EntityBlackboard] Invalid slice name: "${name}"`);
    }
    this[name] = { ...initialData };
    return this[name];
  }

  /**
   * 更新 visual 切片并自动标脏供 RenderSyncSystem 同步
   * @param {Partial<EntityBlackboard['visual']>} patch
   */
  setVisual(patch) {
    if (!patch || typeof patch !== 'object') return;
    const v = this.visual;
    if (patch.hitFlash !== undefined) v.hitFlash = patch.hitFlash;
    if (patch.dissolve !== undefined) v.dissolve = patch.dissolve;
    if (patch.emissiveBoost !== undefined) v.emissiveBoost = patch.emissiveBoost;
    if (patch.rimIntensity !== undefined) v.rimIntensity = patch.rimIntensity;
    if (patch.tint) {
      v.tint[0] = patch.tint[0] ?? 1;
      v.tint[1] = patch.tint[1] ?? 1;
      v.tint[2] = patch.tint[2] ?? 1;
      v.tint[3] = patch.tint[3] ?? 1;
    }
    if (patch.materialOverrides) v.materialOverrides = { ...patch.materialOverrides };
    if (patch.hiddenParts) v.hiddenParts = [...patch.hiddenParts];
    v._dirty = true;
  }

  /**
   * 开关命名动态 Overlay Multi-Pass 槽位（多 Buff 共存不互相踩踏）
   * @param {string} slot
   * @param {string | null} materialPath
   */
  setOverlay(slot, materialPath) {
    if (!slot) return;
    if (materialPath) {
      this.visual.overlays[slot] = materialPath;
    } else {
      delete this.visual.overlays[slot];
    }
    this.visual._dirty = true;
  }

  markVisualDirty() {
    this.visual._dirty = true;
  }

  packVisualCustom0() {
    const v = this.visual;
    return pack4x8unorm(v.hitFlash, v.dissolve, v.emissiveBoost, v.rimIntensity);
  }

  packVisualCustom1() {
    const t = this.visual.tint;
    return pack4x8unorm(t[0], t[1], t[2], t[3]);
  }

  /**
   * 消费一次性跳跃请求（供 AnimSM.pullInputs 使用）
   */
  consumeJump() {
    if (!this.locomotion.jumpRequested) return false;
    this.locomotion.jumpRequested = false;
    return true;
  }

  /**
   * 消费一次性攻击请求（供 AnimSM.pullInputs 使用）
   */
  consumeAttack() {
    if (!this.locomotion.attackRequested) return false;
    this.locomotion.attackRequested = false;
    return true;
  }

  dispose() {
    this.events.clear();
  }
}

export function createBlackboard(options = {}) {
  return new EntityBlackboard(options);
}
