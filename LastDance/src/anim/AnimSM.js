/**
 * AnimSM：LastDance 动画状态机运行时驱动器。
 *
 * 核心特性：
 * - 零继承、零源码改写：通过 Duck Typing + 构造注入 `{ Cond, Blend, Sync, sm }` 驱动 `*.animSM.js` 纯类资源
 * - 固定容量 Blend Stack（最多 4 层）+ Top-4 裁剪，彻底消除过渡打断跳变
 * - 行业标准 Montage 插播（`playMontage` / `stopMontage`），支持 `fullBody` 与 `boneMask` 分层
 * - 热路径零 GC：预分配 `ctx` 与 `blendPlan`，同步驱动 `GPUAnimInstance.applyBlendPlan` 与 CPU Root Motion
 * - 因果 Callstack 追踪与断点调试（`debugEnabled = false` 时零发布开销）
 *
 * 拆分模块：
 * - `AnimSMCompiler.js`：蓝图编译与校验
 * - `AnimSMLocomotion.js`：Distance / Speed Matching、Sync Markers、Hold Events
 * - `AnimSMDebugger.js`：调用栈追踪与只读调试快照
 */

import { Blend, Sync } from './AnimHelpers.js';
import { compileAnimSMBlueprint } from './AnimSMCompiler.js';
import {
  computeStateRefSpeed,
  getEntryMarkerInfo,
  computeMarkerSyncTime,
  computeStopMatchTime,
  advanceEntryTime,
  queryEntryHoldEvent,
} from './AnimSMLocomotion.js';
import {
  captureJsCaller,
  recordCallstackEntry,
  buildDebugSnapshot,
} from './AnimSMDebugger.js';

const INVALID_ID = 0xFFFFFFFF;
const MAX_STACK_DEPTH = 4;

export class AnimSM {
  /**
   * @param {Function} BlueprintClass `*.animSM.js` 导出的类
   * @param {import('../scene/GPUAnimationSystem.js').GPUAnimInstance | null} gpuAnimInstance
   * @param {{
   *   validate?: boolean,
   *   debugEnabled?: boolean,
   *   captureOrigin?: boolean,
   *   maxCallstack?: number,
   *   clipResolver?: (name: string, opts?: object) => object | null,
   *   onEvent?: (event: string, payload?: any) => void,
   *   onBreakpointHit?: (entry: object) => void,
   * }} [options]
   */
  constructor(BlueprintClass, gpuAnimInstance = null, options = {}) {
    if (typeof BlueprintClass !== 'function') {
      throw new Error('[AnimSM] BlueprintClass must be a constructor/class.');
    }

    this.BlueprintClass = BlueprintClass;
    this.gpuAnim = gpuAnimInstance;
    this.source = null;
    this.manualOverride = false;
    this.paused = false;

    this.validate = options.validate !== false;
    this.debugEnabled = Boolean(options.debugEnabled);
    this.captureOrigin = Boolean(options.captureOrigin);
    this.maxCallstack = Math.max(8, options.maxCallstack || 64);
    this.clipResolver = options.clipResolver || null;
    this.onEvent = options.onEvent || null;
    this.onBreakpointHit = options.onBreakpointHit || null;

    this._frame = 0;
    this._callSeq = 0;
    this._callstack = [];
    this._prevSnapshot = null;
    this._breakpoints = new Set();
    this._lastCaller = null;

    // 预分配复用上下文（热路径零 GC）
    this._ctx = {
      sm: this,
      state: '',
      stateTime: 0,
      duration: 0,
      normalizedTime: 0,
      refSpeed: 0,
      playRate: 1.0,
      activeMarkerId: -1,
      markerPhase: 0,
      dt: 0,
      get: (name) => this.get(name),
      set: (name, val) => this.set(name, val),
      trigger: (name) => this.trigger(name),
      emit: (ev, payload) => this.emit(ev, payload),
    };
    this._markerScratch = { markerId: -1, phase: 0 };

    // 预分配 Flatten BlendPlan
    this._blendPlan = {
      baseCount: 0,
      baseClips: [null, null, null, null],
      basePrevTimes: new Float32Array(4),
      baseTimes: new Float32Array(4),
      baseLoops: [true, true, true, true],
      baseWeights: new Float32Array(4),
      baseRMWeights: new Float32Array(4),
      layerClip: null,
      layerTime: 0,
      layerWeight: 0,
      layerMaskOffset: INVALID_ID,
    };
    this._rawFlatClips = [];
    this._pendingNotifies = [];
    this._consumedTriggers = [];

    this._params = new Map();
    this._boneMasks = new Map();
    this._states = new Map();
    this._transitions = [];
    this._layers = [];
    this._notifies = new Map();
    this._syncMarkers = new Map();
    this._markerNames = [];
    this._markerIds = new Map();
    this._blendStack = [];
    this._fullBodyMontage = null;
    this._layerMontage = null;

    compileAnimSMBlueprint(this, BlueprintClass);
    this._enterInitialState();
  }

  _resolveClip(clipName, loop = true) {
    if (!clipName) return null;
    if (this.clipResolver) {
      return this.clipResolver(clipName, { loop });
    }
    const inst = this.gpuAnim;
    const res = inst?.scene?.resources;
    if (res && inst?.glbAsset) {
      return res.ensureGLBAnimationClip(inst.glbAsset, clipName, {
        sampleRate: inst.sampleRate,
        loop,
        rootMotionMode: inst.rootMotionMode,
        rootBone: inst.rootBone,
        persistent: false,
      });
    }
    return null;
  }

  _resolveSelectorClip(state) {
    if (!state || state.type !== 'selector' || !Array.isArray(state.selectorClips) || state.selectorClips.length === 0) {
      return null;
    }
    const raw = state.selectFn ? state.selectFn(this._ctx) : 0;
    let picked = null;
    if (typeof raw === 'string') {
      picked = state.selectorClipMap?.get(raw) || null;
    } else if (typeof raw === 'number' && Number.isFinite(raw)) {
      const idx = Math.max(0, Math.min(state.selectorClips.length - 1, Math.floor(raw)));
      picked = state.selectorClips[idx] || null;
    }
    return picked || state.selectorClips[0];
  }

  _enterInitialState() {
    this._blendStack.length = 0;
    const entryName = this.script.entry;
    const state = this._states.get(entryName);
    if (!state) return;

    this._syncCtxForEntry(null, 0);
    const picked = state.type === 'selector' ? this._resolveSelectorClip(state) : null;
    this._blendStack.push({
      stateName: entryName,
      state,
      selectedClipName: picked ? picked.clipName : null,
      selectedClip: picked ? picked.clip : null,
      selectedMarkerTable: picked ? picked.markerTable : null,
      time: 0,
      prevTime: 0,
      duration: picked ? picked.duration : state.duration,
      playRate: 1.0,
      dmDistance: 0,
      currentWeight: 1.0,
      weightSnapshot: 1.0,
      fadeElapsed: 0,
      fadeDuration: 0,
      curveFn: Blend.linear,
      isFadingOut: false,
    });
    this._syncCtxForEntry(this._blendStack[0], 0);
    state.onEnter?.(this._ctx);
  }

  bindSource(source) {
    this.source = source;
    return this;
  }

  setManualOverride(enabled) {
    this.manualOverride = Boolean(enabled);
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
  }

  setBreakpoint(stateName, enabled = true) {
    if (enabled) this._breakpoints.add(stateName);
    else this._breakpoints.delete(stateName);
  }

  getBreakpoints() {
    return Array.from(this._breakpoints);
  }

  /**
   * 仅更新黑板参数（支持 PIN 保护）
   */
  set(name, value, _fromUI = false) {
    const p = this._params.get(name);
    if (!p) return;
    if (p.pinned && !_fromUI) return;
    if (this.debugEnabled && this.captureOrigin && !_fromUI) {
      this._lastCaller = captureJsCaller();
    }
    if (p.type === 'bool' || p.type === 'trigger') {
      p.value = Boolean(value);
    } else if (p.type === 'int') {
      let v = Math.round(Number(value) || 0);
      if (p.min !== undefined) v = Math.max(p.min, v);
      if (p.max !== undefined) v = Math.min(p.max, v);
      p.value = v;
    } else if (p.type === 'float') {
      let v = Number(value) || 0;
      if (p.min !== undefined) v = Math.max(p.min, v);
      if (p.max !== undefined) v = Math.min(p.max, v);
      p.value = v;
    } else {
      p.value = String(value);
    }
  }

  get(name) {
    return this._params.get(name)?.value;
  }

  trigger(name, _fromUI = false) {
    const p = this._params.get(name);
    if (!p) return;
    if (p.pinned && !_fromUI) return;
    if (this.debugEnabled && this.captureOrigin && !_fromUI) {
      this._lastCaller = captureJsCaller();
    }
    p.value = true;
  }

  setParamPin(name, pinned, value = undefined) {
    const p = this._params.get(name);
    if (!p) return;
    p.pinned = Boolean(pinned);
    if (value !== undefined) {
      this.set(name, value, true);
    }
  }

  emit(eventName, payload = undefined) {
    this.onEvent?.(eventName, payload);
  }

  get activeStateName() {
    const top = this._blendStack[this._blendStack.length - 1];
    return top ? top.stateName : null;
  }

  /**
   * 当前活跃状态或全身 Montage 是否声明由 Root Motion 直接覆写 KCC 速度（由 `*.animSM.js` 唯一决定）。
   */
  get shouldDriveVelocity() {
    if (this._fullBodyMontage && this._fullBodyMontage.weight > 1e-4) {
      return Boolean(this._fullBodyMontage.driveVelocity);
    }
    const top = this._blendStack[this._blendStack.length - 1];
    return Boolean(top?.state?.driveVelocity);
  }

  computeMarkerSyncTime(fromEntry, toState) {
    return computeMarkerSyncTime(this, fromEntry, toState);
  }

  computeStopMatchTime(state, speedParam = 'speed', decelParam = 'groundDecel', clipOverride = null) {
    return computeStopMatchTime(this, state, speedParam, decelParam, clipOverride);
  }

  _syncCtxForEntry(entry, dt) {
    const ctx = this._ctx;
    ctx.state = entry ? entry.stateName : '';
    ctx.stateTime = entry ? entry.time : 0;
    ctx.duration = entry ? entry.duration : 0;
    if (entry && entry.duration > 1e-5) {
      const raw = entry.time / entry.duration;
      ctx.normalizedTime = entry.state.loop ? raw : Math.min(1.0, Math.max(0.0, raw));
    } else {
      ctx.normalizedTime = 0;
    }
    ctx.refSpeed = entry ? computeStateRefSpeed(this, entry.state, entry) : 0;
    ctx.playRate = entry ? (entry.playRate ?? 1.0) : 1.0;
    const mInfo = getEntryMarkerInfo(this, entry, this._markerScratch);
    ctx.activeMarkerId = mInfo.markerId;
    ctx.markerPhase = mInfo.phase;
    ctx.dt = dt;
    return ctx;
  }

  _transitionTo(targetStateName, {
    duration = 0.15,
    curveFn = Blend.linear,
    curveLabel = 'Blend.linear',
    syncFn = Sync.reset,
    rule = 'transition',
    condition = '-',
    caller = null,
    recordType = 'transition',
  } = {}) {
    const toState = this._states.get(targetStateName);
    if (!toState) return false;

    const fromEntry = this._blendStack[this._blendStack.length - 1] || null;
    const fromName = fromEntry ? fromEntry.stateName : null;
    const fromNorm = fromEntry && fromEntry.duration > 1e-5
      ? Number((fromEntry.time / fromEntry.duration).toFixed(2))
      : 0;

    this._syncCtxForEntry(fromEntry, 0);
    const picked = toState.type === 'selector' ? this._resolveSelectorClip(toState) : null;
    const entryDuration = picked ? picked.duration : toState.duration;
    let startTime = 0;
    if (syncFn && !syncFn._isDefaultReset) {
      startTime = Number(syncFn(fromEntry, toState, this._ctx)) || 0;
    } else if (toState.startOffsetFn) {
      startTime = Number(toState.startOffsetFn(this._ctx)) || 0;
    } else if (toState.startOffsetValue > 0) {
      startTime = toState.startOffsetValue;
    } else if (toState.distanceMatch?.mode === 'stop') {
      startTime = this.computeStopMatchTime(
        toState,
        toState.distanceMatch.speedParam,
        toState.distanceMatch.decelParam,
        picked ? picked.clip : null
      );
    }
    if (startTime < 0 || !Number.isFinite(startTime)) startTime = 0;

    const isInstant = duration <= 1e-4 || Boolean(curveFn?._isInstant);
    if (isInstant) {
      for (let i = 0; i < this._blendStack.length; i++) {
        const e = this._blendStack[i];
        e.state.lastExitTime = e.time;
        this._syncCtxForEntry(e, 0);
        e.state.onExit?.(this._ctx);
      }
      this._blendStack.length = 0;
      this._blendStack.push({
        stateName: targetStateName,
        state: toState,
        selectedClipName: picked ? picked.clipName : null,
        selectedClip: picked ? picked.clip : null,
        selectedMarkerTable: picked ? picked.markerTable : null,
        time: startTime,
        prevTime: startTime,
        duration: entryDuration,
        playRate: 1.0,
        dmDistance: 0,
        currentWeight: 1.0,
        weightSnapshot: 1.0,
        fadeElapsed: 0,
        fadeDuration: 0,
        curveFn: Blend.linear,
        isFadingOut: false,
      });
    } else {
      // 冻结已有槽位权重快照，准备统一淡出
      let sumW = 0;
      for (let i = 0; i < this._blendStack.length; i++) {
        sumW += this._blendStack[i].currentWeight;
      }
      const invSum = sumW > 1e-6 ? 1.0 / sumW : 1.0;
      for (let i = 0; i < this._blendStack.length; i++) {
        const e = this._blendStack[i];
        e.weightSnapshot = e.currentWeight * invSum;
        e.isFadingOut = true;
        e.fadeElapsed = 0;
        e.fadeDuration = duration;
        e.curveFn = curveFn;
      }

      if (this._blendStack.length >= MAX_STACK_DEPTH) {
        const evicted = this._blendStack.shift();
        evicted.state.lastExitTime = evicted.time;
        this._syncCtxForEntry(evicted, 0);
        evicted.state.onExit?.(this._ctx);
      }

      this._blendStack.push({
        stateName: targetStateName,
        state: toState,
        selectedClipName: picked ? picked.clipName : null,
        selectedClip: picked ? picked.clip : null,
        selectedMarkerTable: picked ? picked.markerTable : null,
        time: startTime,
        prevTime: startTime,
        duration: entryDuration,
        playRate: 1.0,
        dmDistance: 0,
        currentWeight: 0.0,
        weightSnapshot: 0.0,
        fadeElapsed: 0,
        fadeDuration: duration,
        curveFn,
        isFadingOut: false,
      });
    }

    const topEntry = this._blendStack[this._blendStack.length - 1];
    this._syncCtxForEntry(topEntry, 0);
    toState.onEnter?.(this._ctx);

    const traceEntry = recordCallstackEntry(this, recordType, {
      from: fromName,
      to: targetStateName,
      fromNorm,
      rule,
      condition,
      duration: isInstant ? 0 : duration,
      curve: curveLabel,
      caller,
    });

    if (this._breakpoints.has(targetStateName)) {
      this.paused = true;
      this.onBreakpointHit?.(traceEntry || { type: recordType, to: targetStateName, frame: this._frame });
    }

    return true;
  }

  /**
   * 编辑器强制切换至目标状态预览
   */
  forceState(stateName, fadeSec = 0.1) {
    return this._transitionTo(stateName, {
      duration: fadeSec,
      curveFn: fadeSec > 1e-4 ? Blend.smoothstep : Blend.instant,
      curveLabel: fadeSec > 1e-4 ? 'Blend.smoothstep' : 'Blend.instant',
      rule: 'Editor ForceState',
      condition: 'manual',
      recordType: 'force',
    });
  }

  /**
   * 行业标准 Montage 插播
   */
  playMontage(clipName, {
    slot = 'fullBody',
    mask = null,
    fadeIn = 0.08,
    fadeOut = 0.15,
    speed = 1.0,
    loop = false,
    driveVelocity = false,
    onEnd = null,
  } = {}) {
    const clip = this._resolveClip(clipName, loop);
    if (!clip) {
      throw new Error(`[AnimSM] playMontage: clip "${clipName}" not found.`);
    }

    const caller = (this.debugEnabled && this.captureOrigin) ? captureJsCaller() : null;
    const duration = Math.max(1e-4, clip.duration || 1.0);
    const entry = {
      clipName,
      clip,
      slot,
      driveVelocity: Boolean(driveVelocity),
      maskName: mask || (slot !== 'fullBody' ? slot : null),
      maskOffset: (mask || (slot !== 'fullBody' ? slot : null))
        ? (this._boneMasks.get(mask || slot) ?? INVALID_ID)
        : INVALID_ID,
      time: 0,
      prevTime: 0,
      duration,
      speed,
      loop,
      fadeIn: Math.max(0, fadeIn),
      fadeOut: Math.max(0, fadeOut),
      elapsed: 0,
      stopping: false,
      stopElapsed: 0,
      stopFadeOut: Math.max(0, fadeOut),
      stopStartWeight: 1.0,
      weight: fadeIn <= 1e-4 ? 1.0 : 0.0,
      onEnd,
    };

    if (slot === 'fullBody') {
      if (this._fullBodyMontage) {
        this._fullBodyMontage.onEnd?.(true);
      }
      this._fullBodyMontage = entry;
    } else {
      if (this._layerMontage) {
        this._layerMontage.onEnd?.(true);
      }
      this._layerMontage = entry;
    }

    recordCallstackEntry(this, 'montage', {
      from: slot,
      to: clipName,
      rule: `Montage (${slot})`,
      condition: `fadeIn ${fadeIn}s / fadeOut ${fadeOut}s`,
      duration: fadeIn,
      curve: 'Blend.linear',
      caller,
    });

    return entry;
  }

  /**
   * 异步 Montage 插播：若目标动作尚未加载，自动按需加载外部动画 `.glb` 后播放
   */
  async playMontageAsync(clipName, options = {}) {
    let clip = this._resolveClip(clipName, Boolean(options.loop));
    if (!clip && this.gpuAnim?.glbAsset && this.gpuAnim?.scene?.resources?.ensureGLBAnimationClipAsync) {
      clip = await this.gpuAnim.scene.resources.ensureGLBAnimationClipAsync(this.gpuAnim.glbAsset, clipName, {
        sampleRate: this.gpuAnim.sampleRate,
        loop: Boolean(options.loop),
        rootMotionMode: this.gpuAnim.rootMotionMode,
        rootBone: this.gpuAnim.rootBone,
        persistent: false,
      });
    }
    if (!clip) {
      throw new Error(`[AnimSM] playMontageAsync: clip "${clipName}" not found.`);
    }
    return this.playMontage(clipName, options);
  }

  stopMontage(slot = 'fullBody', fadeOut = 0.12) {
    const target = slot === 'fullBody' ? this._fullBodyMontage : this._layerMontage;
    if (!target) return false;
    if (fadeOut <= 1e-4) {
      if (slot === 'fullBody') this._fullBodyMontage = null;
      else this._layerMontage = null;
      target.onEnd?.(true);
      return true;
    }
    target.stopping = true;
    target.stopElapsed = 0;
    target.stopFadeOut = fadeOut;
    target.stopStartWeight = target.weight;
    return true;
  }

  _collectClipNotifies(clipName, prevTime, currTime, duration, loop) {
    const list = this._notifies.get(clipName);
    if (!list || list.length === 0 || duration <= 1e-5) return;

    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const atSec = item.unit === 'sec' ? item.at : item.at * duration;
      let hit = false;
      if (loop) {
        const c0 = Math.floor(prevTime / duration);
        const c1 = Math.floor(currTime / duration);
        const t0 = prevTime - c0 * duration;
        const t1 = currTime - c1 * duration;
        if (c0 === c1) {
          hit = t0 < atSec && atSec <= t1;
        } else if (c1 > c0) {
          hit = (atSec > t0 && atSec <= duration) || (atSec >= 0 && atSec <= t1);
        }
      } else {
        hit = prevTime < atSec && atSec <= currTime;
      }

      if (hit) {
        this._pendingNotifies.push({ clipName, item });
      }
    }
  }

  _evaluateTransitions(dt) {
    const active = this._blendStack[this._blendStack.length - 1];
    if (!active) return;

    this._syncCtxForEntry(active, dt);
    const activeTags = active.state.tags;

    for (let i = 0; i < this._transitions.length; i++) {
      const tr = this._transitions[i];
      if (!tr.toFn && !tr.allowSelf && tr.to === active.stateName) continue;

      let matchesSource = false;
      if (tr.any) {
        matchesSource = true;
      } else if (tr.from !== null) {
        matchesSource = tr.from === active.stateName;
      } else if (tr.fromTag !== null) {
        matchesSource = activeTags.includes(tr.fromTag);
      }
      if (!matchesSource) continue;

      if (tr.whenFn(this._ctx)) {
        const targetState = tr.toFn ? tr.toFn(this._ctx) : tr.to;
        if (typeof targetState !== 'string' || !this._states.has(targetState)) continue;
        if (!tr.allowSelf && targetState === active.stateName) continue;

        const consumed = tr.whenFn._consumesTriggers;
        if (consumed) {
          for (let c = 0; c < consumed.length; c++) {
            const p = this._params.get(consumed[c]);
            if (p) p.value = false;
          }
        }
        this._transitionTo(targetState, {
          duration: tr.duration,
          curveFn: tr.curveFn,
          curveLabel: tr.curveLabel,
          syncFn: tr.syncFn,
          rule: `transition #${tr.index} (${tr.fromTag ? `tag:${tr.fromTag}` : (tr.any ? 'any' : tr.from)} → ${targetState})`,
          condition: tr.whenLabel,
        });
        break;
      }
    }
  }

  _advanceMontageSlot(m, dt) {
    if (!m) return null;
    m.prevTime = m.time;
    m.time += dt * m.speed;
    m.elapsed += Math.abs(dt);

    if (!m.stopping && !m.loop) {
      const fadeOutStart = Math.max(0, m.duration - m.fadeOut);
      if (m.time >= fadeOutStart) {
        m.stopping = true;
        m.stopElapsed = Math.max(0, m.time - fadeOutStart);
        m.stopFadeOut = Math.max(1e-4, m.duration - fadeOutStart);
        m.stopStartWeight = m.weight > 1e-4 ? m.weight : 1.0;
      }
    }

    if (m.stopping) {
      m.stopElapsed += Math.abs(dt);
      const t = m.stopFadeOut > 1e-5 ? Math.min(1.0, m.stopElapsed / m.stopFadeOut) : 1.0;
      m.weight = m.stopStartWeight * (1.0 - t);
      if (t >= 1.0 || m.weight <= 1e-4) {
        this._collectClipNotifies(m.clipName, m.prevTime, m.time, m.duration, m.loop);
        m.onEnd?.(false);
        return null;
      }
    } else if (m.fadeIn > 1e-5 && m.elapsed < m.fadeIn) {
      m.weight = Math.min(1.0, m.elapsed / m.fadeIn);
    } else {
      m.weight = 1.0;
    }

    this._collectClipNotifies(m.clipName, m.prevTime, m.time, m.duration, m.loop);
    return m;
  }

  _pushRawClip(clip, prevTime, time, loop, weight, ignoreRootMotion = false) {
    if (!clip || !(weight > 1e-4)) return;
    const ignoreRM = Boolean(ignoreRootMotion || clip.ignoreRootMotion);
    this._rawFlatClips.push({ clip, prevTime, time, loop, weight, ignoreRM });
  }

  /**
   * 查询当前活跃状态剪辑在当前归一化相位是否处于指定 Hold Event（如 `FloorContact`）区间内。
   * @param {string} type
   * @param {string | null} [foot]
   */
  queryHoldEvent(type, foot = null) {
    if (!type || this._blendStack.length === 0) return false;
    const top = this._blendStack[this._blendStack.length - 1];
    return queryEntryHoldEvent(this, top, type, foot);
  }

  /**
   * 步进一帧动画状态机（支持 `forceStep` 用于暂停单步调试）
   */
  update(dt, { forceStep = false } = {}) {
    if (this.paused && !forceStep) {
      return null;
    }
    this._frame++;
    this._pendingNotifies.length = 0;

    // 1. 拉取外部数据源
    if (!this.manualOverride && this.source && typeof this.script.pullInputs === 'function') {
      this.script.pullInputs(this.source, dt, this);
    }

    // 2. 评估状态机过渡
    this._evaluateTransitions(dt);

    // 3. 推进 Blend Stack 时间与混合权重（支持 Distance Matching / Speed Matching / 自定义 speed）
    for (let i = 0; i < this._blendStack.length; i++) {
      const entry = this._blendStack[i];
      const st = entry.state;
      this._syncCtxForEntry(entry, dt);
      entry.prevTime = entry.time;
      advanceEntryTime(this, entry, dt);
      st.onUpdate?.(this._ctx);

      if (entry.isFadingOut) {
        entry.fadeElapsed += Math.abs(dt);
        const t = entry.fadeDuration > 1e-5 ? Math.min(1.0, entry.fadeElapsed / entry.fadeDuration) : 1.0;
        const alpha = entry.curveFn(t);
        entry.currentWeight = entry.weightSnapshot * (1.0 - alpha);
      } else if (entry.fadeDuration > 1e-5) {
        entry.fadeElapsed += Math.abs(dt);
        const t = Math.min(1.0, entry.fadeElapsed / entry.fadeDuration);
        entry.currentWeight = entry.curveFn(t);
      } else {
        entry.currentWeight = 1.0;
      }
    }

    // 清理淡出完成的旧状态
    for (let i = this._blendStack.length - 1; i >= 0; i--) {
      const entry = this._blendStack[i];
      if (entry.isFadingOut && (entry.fadeElapsed >= entry.fadeDuration || entry.currentWeight <= 1e-4)) {
        entry.state.lastExitTime = entry.time;
        this._syncCtxForEntry(entry, dt);
        entry.state.onExit?.(this._ctx);
        this._blendStack.splice(i, 1);
      }
    }

    // 归一化状态栈权重
    let stackSum = 0;
    for (let i = 0; i < this._blendStack.length; i++) {
      stackSum += this._blendStack[i].currentWeight;
    }
    if (stackSum > 1e-6) {
      const inv = 1.0 / stackSum;
      for (let i = 0; i < this._blendStack.length; i++) {
        this._blendStack[i].currentWeight *= inv;
      }
    }

    // 4. 推进 Montage
    this._fullBodyMontage = this._advanceMontageSlot(this._fullBodyMontage, dt);
    this._layerMontage = this._advanceMontageSlot(this._layerMontage, dt);

    // 5. 扁平化为 <= 4 路 Base Clips（含 FullBody Montage 融合与 Notify 采集）
    this._rawFlatClips.length = 0;
    const fm = this._fullBodyMontage;
    const fmWeight = fm ? Math.min(1.0, Math.max(0.0, fm.weight)) : 0.0;
    const smScale = 1.0 - fmWeight;

    if (smScale > 1e-4) {
      const topIdx = this._blendStack.length - 1;
      const topState = topIdx >= 0 ? this._blendStack[topIdx]?.state : null;
      // 当顶层状态显式声明 driveVelocity / driveYaw 时，底层正在淡出的旧状态仅参与骨骼姿态混合，
      // 屏蔽其 Root Motion 权重，避免 run_stop / 上一次转身尾帧稀释新转身的 Δyaw（如 90° 被稀释成 45°）。
      const isolateTopRM = Boolean(topState && (topState.driveVelocity || topState.driveYaw));
      for (let i = 0; i < this._blendStack.length; i++) {
        const entry = this._blendStack[i];
        const w = entry.currentWeight * smScale;
        if (w <= 1e-4) continue;
        const st = entry.state;
        const entryIgnoreRM = Boolean(st.ignoreRootMotion || (isolateTopRM && i < topIdx));
        if (st.type === 'clip') {
          this._pushRawClip(st.clip, entry.prevTime, entry.time, st.loop, w, entryIgnoreRM);
          this._collectClipNotifies(st.clipName, entry.prevTime, entry.time, st.duration, st.loop);
        } else if (st.type === 'selector') {
          this._pushRawClip(entry.selectedClip, entry.prevTime, entry.time, st.loop, w, entryIgnoreRM);
          this._collectClipNotifies(entry.selectedClipName, entry.prevTime, entry.time, entry.duration, st.loop);
        } else if (st.type === 'blend1d' && st.samples.length > 0) {
          const val = Number(this.get(st.param)) || 0;
          const samples = st.samples;
          if (samples.length === 1 || val <= samples[0].value) {
            const s = samples[0];
            this._pushRawClip(s.clip, entry.prevTime, entry.time, st.loop, w, entryIgnoreRM || s.ignoreRootMotion);
            this._collectClipNotifies(s.clipName, entry.prevTime, entry.time, s.clip?.duration || st.duration, st.loop);
          } else if (val >= samples[samples.length - 1].value) {
            const s = samples[samples.length - 1];
            this._pushRawClip(s.clip, entry.prevTime, entry.time, st.loop, w, entryIgnoreRM || s.ignoreRootMotion);
            this._collectClipNotifies(s.clipName, entry.prevTime, entry.time, s.clip?.duration || st.duration, st.loop);
          } else {
            let idx = 0;
            while (idx + 1 < samples.length && samples[idx + 1].value < val) idx++;
            const s0 = samples[idx];
            const s1 = samples[idx + 1];
            const span = Math.max(1e-6, s1.value - s0.value);
            const alpha = (val - s0.value) / span;
            this._pushRawClip(s0.clip, entry.prevTime, entry.time, st.loop, w * (1 - alpha), entryIgnoreRM || s0.ignoreRootMotion);
            this._pushRawClip(s1.clip, entry.prevTime, entry.time, st.loop, w * alpha, entryIgnoreRM || s1.ignoreRootMotion);
            if (1 - alpha >= 0.5) {
              this._collectClipNotifies(s0.clipName, entry.prevTime, entry.time, s0.clip?.duration || st.duration, st.loop);
            } else {
              this._collectClipNotifies(s1.clipName, entry.prevTime, entry.time, s1.clip?.duration || st.duration, st.loop);
            }
          }
        }
      }
    }

    if (fm && fmWeight > 1e-4) {
      this._pushRawClip(fm.clip, fm.prevTime, fm.time, fm.loop, fmWeight);
    }

    // Top-4 裁剪并重新归一化
    if (this._rawFlatClips.length > 4) {
      this._rawFlatClips.sort((a, b) => b.weight - a.weight);
      this._rawFlatClips.length = 4;
    }

    let flatSum = 0;
    for (let i = 0; i < this._rawFlatClips.length; i++) {
      flatSum += this._rawFlatClips[i].weight;
    }
    const flatInv = flatSum > 1e-6 ? 1.0 / flatSum : 1.0;

    const plan = this._blendPlan;
    plan.baseCount = this._rawFlatClips.length;
    for (let i = 0; i < 4; i++) {
      if (i < plan.baseCount) {
        const item = this._rawFlatClips[i];
        plan.baseClips[i] = item.clip;
        plan.basePrevTimes[i] = item.prevTime;
        plan.baseTimes[i] = item.time;
        plan.baseLoops[i] = item.loop;
        const normW = item.weight * flatInv;
        plan.baseWeights[i] = normW;
        plan.baseRMWeights[i] = item.ignoreRM ? 0 : normW;
      } else {
        plan.baseClips[i] = null;
        plan.basePrevTimes[i] = 0;
        plan.baseTimes[i] = 0;
        plan.baseLoops[i] = true;
        plan.baseWeights[i] = 0;
        plan.baseRMWeights[i] = 0;
      }
    }

    // 6. 推进分层叠加（Layer Montage 优先于常驻 layers[]）
    plan.layerClip = null;
    plan.layerTime = 0;
    plan.layerWeight = 0;
    plan.layerMaskOffset = INVALID_ID;

    const topActive = this._blendStack[this._blendStack.length - 1];
    this._syncCtxForEntry(topActive, dt);

    if (this._layerMontage && this._layerMontage.weight > 1e-4) {
      plan.layerClip = this._layerMontage.clip;
      plan.layerTime = this._layerMontage.time;
      plan.layerWeight = this._layerMontage.weight;
      plan.layerMaskOffset = this._layerMontage.maskOffset;
    } else {
      for (let i = 0; i < this._layers.length; i++) {
        const ly = this._layers[i];
        const w = ly.weightFn ? Number(ly.weightFn(this._ctx)) : ly.weightValue;
        ly.currentWeight = Math.max(0, Math.min(1, Number.isFinite(w) ? w : 0));
        const spd = ly.speedFn ? (Number(ly.speedFn(this._ctx)) || 0) : ly.speedValue;
        if (ly.currentWeight > 1e-4) {
          ly.prevTime = ly.time;
          ly.time += dt * spd;
          this._collectClipNotifies(ly.clipName, ly.prevTime, ly.time, ly.duration, ly.loop);
          if (!plan.layerClip) {
            plan.layerClip = ly.clip;
            plan.layerTime = ly.time;
            plan.layerWeight = ly.currentWeight;
            plan.layerMaskOffset = ly.maskOffset;
          }
        } else {
          ly.time = 0;
          ly.prevTime = 0;
        }
      }
    }

    // 7. 下发至 GPUAnimInstance 并计算多路 Root Motion
    let rm = null;
    if (this.gpuAnim) {
      rm = this.gpuAnim.applyBlendPlan(plan, dt);
    }

    // 8. 统一派发本帧触发的 Notifies
    for (let i = 0; i < this._pendingNotifies.length; i++) {
      const { clipName, item } = this._pendingNotifies[i];
      item.callFn?.(this._ctx);
      if (this.debugEnabled) {
        recordCallstackEntry(this, 'notify', {
          from: clipName,
          to: item.callLabel,
          rule: `Notify @${item.at}${item.unit === 'sec' ? 's' : ''}`,
          condition: `${clipName}`,
        });
      }
    }

    return rm;
  }

  /**
   * 保留黑板参数热重载蓝图类
   */
  hotReload(NewBlueprintClass) {
    const prevStateName = this.activeStateName;
    const savedParams = new Map(this._params);
    this.BlueprintClass = NewBlueprintClass;
    compileAnimSMBlueprint(this, NewBlueprintClass, savedParams);

    if (prevStateName && this._states.has(prevStateName)) {
      const state = this._states.get(prevStateName);
      this._syncCtxForEntry(null, 0);
      const picked = state.type === 'selector' ? this._resolveSelectorClip(state) : null;
      this._blendStack.length = 0;
      this._blendStack.push({
        stateName: prevStateName,
        state,
        selectedClipName: picked ? picked.clipName : null,
        selectedClip: picked ? picked.clip : null,
        selectedMarkerTable: picked ? picked.markerTable : null,
        time: 0,
        prevTime: 0,
        duration: picked ? picked.duration : state.duration,
        playRate: 1.0,
        dmDistance: 0,
        currentWeight: 1.0,
        weightSnapshot: 1.0,
        fadeElapsed: 0,
        fadeDuration: 0,
        curveFn: Blend.linear,
        isFadingOut: false,
      });
    } else {
      this._enterInitialState();
    }
  }

  getCallstack() {
    return this._callstack;
  }

  clearCallstack() {
    this._callstack.length = 0;
  }

  getDebugSnapshot() {
    return buildDebugSnapshot(this);
  }
}
