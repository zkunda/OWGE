/**
 * AnimSM：LastDance 动画状态机运行时驱动器。
 *
 * 核心特性：
 * - 零继承、零源码改写：通过 Duck Typing + 构造注入 `{ Cond, Blend, Sync, sm }` 驱动 `*.animSM.js` 纯类资源
 * - 固定容量 Blend Stack（最多 4 层）+ Top-4 裁剪，彻底消除过渡打断跳变
 * - 行业标准 Montage 插播（`playMontage` / `stopMontage`），支持 `fullBody` 与 `boneMask` 分层
 * - 热路径零 GC：预分配 `ctx` 与 `blendPlan`，同步驱动 `GPUAnimInstance.applyBlendPlan` 与 CPU Root Motion
 * - 因果 Callstack 追踪与断点调试（`debugEnabled = false` 时零发布开销）
 */

import { Cond, Blend, Sync } from './AnimHelpers.js';
import { validateAnimSM } from './AnimSMValidator.js';
import { isHoldEventActive } from '../resource/AnimationResourceStore.js';

const INVALID_ID = 0xFFFFFFFF;
const MAX_STACK_DEPTH = 4;

/**
 * 在单调累积距离曲线 `track.cumDist` 上二分查找对应时间 `t ∈ [0, duration]`（零 GC）。
 * @param {object | null} track
 * @param {number} targetLocalDist
 */
function findTimeForDistance(track, targetLocalDist) {
  const cum = track?.cumDist;
  const n = track?.frameCount || 0;
  const dur = track?.duration || 0;
  if (!cum || n < 2 || dur <= 1e-5) return 0;
  if (targetLocalDist <= 0) return 0;
  const total = cum[n - 1];
  if (total <= 1e-6 || targetLocalDist >= total) return dur;

  let lo = 0;
  let hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= targetLocalDist) lo = mid;
    else hi = mid;
  }
  const d0 = cum[lo];
  const d1 = cum[hi];
  const span = d1 - d0;
  const frac = span > 1e-6 ? (targetLocalDist - d0) / span : 0;
  const f = lo + frac;
  return (f / (n - 1)) * dur;
}

/**
 * 停步 Distance Matching：查找距离末帧剩余位移正好等于 `remainingLocalDist` 的时间 `t`（零 GC）。
 */
function findTimeForRemainingDistance(track, remainingLocalDist) {
  const cum = track?.cumDist;
  const n = track?.frameCount || 0;
  const dur = track?.duration || 0;
  if (!cum || n < 2 || dur <= 1e-5) return 0;
  const total = cum[n - 1];
  if (total <= 1e-6) return 0;
  if (remainingLocalDist <= 0) return dur;
  if (remainingLocalDist >= total) return 0;
  return findTimeForDistance(track, total - remainingLocalDist);
}

function resolveCallable(script, fnOrName) {
  if (typeof fnOrName === 'function') return fnOrName;
  if (typeof fnOrName === 'string' && typeof script[fnOrName] === 'function') {
    const fn = script[fnOrName];
    const bound = function (...args) {
      return fn.apply(script, args);
    };
    bound._debugLabel = fnOrName;
    bound._isInstant = Boolean(fn._isInstant);
    bound._consumesTriggers = fn._consumesTriggers;
    return bound;
  }
  return null;
}

function getCallableLabel(fnOrName, fallback = '-') {
  if (typeof fnOrName === 'string') return fnOrName;
  if (typeof fnOrName === 'function') return fnOrName._debugLabel || fnOrName.name || 'customFn';
  return fallback;
}

function captureJsCaller() {
  try {
    const err = new Error();
    const lines = String(err.stack || '').split('\n');
    for (let i = 2; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      if (line.includes('AnimSM.js') || line.includes('AnimHelpers.js')) continue;
      return line.replace(/^at\s+/, '');
    }
  } catch {
    // ignore
  }
  return null;
}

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
      activeMarker: null,
      markerPhase: 0,
      dt: 0,
      get: (name) => this.get(name),
      set: (name, val) => this.set(name, val),
      trigger: (name) => this.trigger(name),
      emit: (ev, payload) => this.emit(ev, payload),
    };
    this._markerScratch = { marker: null, phase: 0 };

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
    this._blendStack = [];
    this._fullBodyMontage = null;
    this._layerMontage = null;

    this._compile(BlueprintClass);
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

  _collectKnownClipNames() {
    const glb = this.gpuAnim?.glbAsset;
    if (!glb) return null;
    const set = new Set();
    for (const a of glb.animations || []) {
      if (a?.name) set.add(a.name);
    }
    for (const n of glb.allAnimationNames || []) {
      if (n) set.add(n);
    }
    return set.size > 0 ? set : null;
  }

  _compile(BlueprintClass, preservedParams = null) {
    const script = new BlueprintClass({ Cond, Blend, Sync, sm: this });
    this.script = script;

    if (this.validate) {
      const check = validateAnimSM(script, {
        skeleton: this.gpuAnim?.skeleton || null,
        clipNames: this._collectKnownClipNames(),
      });
      if (check.warnings.length > 0 && typeof console !== 'undefined') {
        for (const w of check.warnings) {
          console.warn(`[AnimSM] Warning: ${w}`);
        }
      }
      if (!check.valid) {
        throw new Error(`[AnimSM] Validation failed:\n- ${check.errors.join('\n- ')}`);
      }
    }

    // 1. 编译参数黑板
    this._params.clear();
    if (script.params && typeof script.params === 'object') {
      for (const [name, def] of Object.entries(script.params)) {
        const type = def.type || 'float';
        let value = def.value;
        if (value === undefined) {
          if (type === 'bool' || type === 'trigger') value = false;
          else if (type === 'string') value = '';
          else value = 0;
        }
        const prev = preservedParams?.get(name);
        if (prev && prev.type === type) {
          value = prev.value;
        }
        this._params.set(name, {
          name,
          type,
          value,
          defaultValue: def.value,
          min: def.min,
          max: def.max,
          options: def.options,
          pinned: prev ? prev.pinned : false,
        });
      }
    }

    // 2. 注册骨骼遮罩
    this._boneMasks.clear();
    const meta = BlueprintClass.meta || script.constructor?.meta || script.meta || null;
    const skeleton = this.gpuAnim?.skeleton || null;
    const res = this.gpuAnim?.scene?.resources || null;
    if (meta?.boneMasks && typeof meta.boneMasks === 'object') {
      for (const [maskName, def] of Object.entries(meta.boneMasks)) {
        if (res && skeleton) {
          const maskEntry = res.registerBoneMask(skeleton, def);
          this._boneMasks.set(maskName, maskEntry.offset);
        } else {
          this._boneMasks.set(maskName, INVALID_ID);
        }
      }
    }

    // 3. 编译状态表
    this._states.clear();
    for (const [name, def] of Object.entries(script.states || {})) {
      const type = def.type || 'clip';
      const loop = def.loop !== false;
      const compiled = {
        name,
        type,
        loop,
        driveVelocity: Boolean(def.driveVelocity),
        tags: Array.isArray(def.tags) ? def.tags : [],
        speedValue: typeof def.speed === 'number' ? def.speed : 1.0,
        speedFn: typeof def.speed === 'number' ? null : resolveCallable(script, def.speed),
        startOffsetValue: typeof def.startOffset === 'number' ? Math.max(0, def.startOffset) : 0,
        startOffsetFn: typeof def.startOffset === 'number' ? null : resolveCallable(script, def.startOffset),
        speedMatch: def.speedMatch && typeof def.speedMatch === 'object'
          ? {
              param: def.speedMatch.param || def.param || 'speed',
              minRate: typeof def.speedMatch.minRate === 'number' ? def.speedMatch.minRate : 0.55,
              maxRate: typeof def.speedMatch.maxRate === 'number' ? def.speedMatch.maxRate : 2.2,
              minSpeed: typeof def.speedMatch.minSpeed === 'number' ? def.speedMatch.minSpeed : 0.05,
            }
          : null,
        distanceMatch: def.distanceMatch && typeof def.distanceMatch === 'object'
          ? {
              mode: def.distanceMatch.mode === 'stop' ? 'stop' : 'start',
              speedParam: def.distanceMatch.speedParam || 'speed',
              decelParam: def.distanceMatch.decelParam || 'groundDecel',
              distanceParam: def.distanceMatch.distanceParam || null,
              minRate: typeof def.distanceMatch.minRate === 'number' ? def.distanceMatch.minRate : 0.5,
              maxRate: typeof def.distanceMatch.maxRate === 'number' ? def.distanceMatch.maxRate : 2.0,
              settleRate: typeof def.distanceMatch.settleRate === 'number' ? def.distanceMatch.settleRate : 1.0,
              fallbackDecel: typeof def.distanceMatch.fallbackDecel === 'number' ? def.distanceMatch.fallbackDecel : 22.0,
            }
          : null,
        onEnter: resolveCallable(script, def.onEnter),
        onUpdate: resolveCallable(script, def.onUpdate),
        onExit: resolveCallable(script, def.onExit),
        ignoreRootMotion: Boolean(def.ignoreRootMotion),
        driveYaw: Boolean(def.driveYaw),
        lastExitTime: 0,
        duration: 1.0,
        clip: null,
        clipName: null,
        param: def.param || null,
        samples: null,
      };

      if (type === 'clip') {
        compiled.clipName = def.clip;
        compiled.clip = this._resolveClip(def.clip, loop);
        compiled.duration = Math.max(1e-4, compiled.clip?.duration || 1.0);
      } else if (type === 'blend1d') {
        const rawSamples = (def.samples || []).map((s) => {
          const val = Array.isArray(s) ? s[0] : s.value;
          const cName = Array.isArray(s) ? s[1] : s.clip;
          const clip = this._resolveClip(cName, loop);
          const ignoreRM = Boolean((!Array.isArray(s) && s?.ignoreRootMotion) || clip?.ignoreRootMotion);
          return { value: val, clipName: cName, clip, ignoreRootMotion: ignoreRM };
        });
        rawSamples.sort((a, b) => a.value - b.value);
        compiled.samples = rawSamples;
        let maxDur = 0;
        for (const s of rawSamples) {
          if (s.clip?.duration && s.clip.duration > maxDur) maxDur = s.clip.duration;
        }
        compiled.duration = Math.max(1e-4, maxDur || 1.0);
      }

      this._states.set(name, compiled);
    }

    // 4. 编译过渡规则（按 priority 降序，保留声明顺序）
    const rawTrans = Array.isArray(script.transitions) ? script.transitions : [];
    this._transitions = rawTrans.map((tr, idx) => ({
      index: idx,
      from: tr.from || null,
      fromTag: tr.fromTag || null,
      any: Boolean(tr.any),
      allowSelf: Boolean(tr.allowSelf),
      to: tr.to,
      priority: typeof tr.priority === 'number' ? tr.priority : 0,
      duration: typeof tr.duration === 'number' ? Math.max(0, tr.duration) : 0.15,
      whenFn: resolveCallable(script, tr.when) || (() => true),
      whenLabel: getCallableLabel(tr.when, 'always'),
      curveFn: resolveCallable(script, tr.curve) || Blend.linear,
      curveLabel: getCallableLabel(tr.curve, 'Blend.linear'),
      syncFn: resolveCallable(script, tr.sync) || Sync.reset,
      syncLabel: getCallableLabel(tr.sync, 'Sync.reset'),
    }));
    this._transitions.sort((a, b) => (b.priority - a.priority) || (a.index - b.index));

    // 5. 编译分层叠加
    const rawLayers = Array.isArray(script.layers) ? script.layers : [];
    this._layers = rawLayers.map((ly, idx) => {
      const loop = ly.loop !== false;
      const clip = this._resolveClip(ly.clip, loop);
      return {
        name: ly.name || `layer_${idx}`,
        maskName: ly.mask || null,
        maskOffset: ly.mask ? (this._boneMasks.get(ly.mask) ?? INVALID_ID) : INVALID_ID,
        clipName: ly.clip,
        clip,
        loop,
        duration: Math.max(1e-4, clip?.duration || 1.0),
        time: 0,
        prevTime: 0,
        weightValue: typeof ly.weight === 'number' ? ly.weight : 0,
        weightFn: typeof ly.weight === 'number' ? null : resolveCallable(script, ly.weight),
        currentWeight: 0,
        speedValue: typeof ly.speed === 'number' ? ly.speed : 1.0,
        speedFn: typeof ly.speed === 'number' ? null : resolveCallable(script, ly.speed),
      };
    });

    // 6. 编译 Notifies
    this._notifies.clear();
    if (script.notifies && typeof script.notifies === 'object') {
      for (const [clipName, list] of Object.entries(script.notifies)) {
        if (!Array.isArray(list)) continue;
        this._notifies.set(
          clipName,
          list.map((item) => ({
            at: item.at,
            unit: item.unit === 'sec' ? 'sec' : 'norm',
            callFn: resolveCallable(script, item.call),
            callLabel: getCallableLabel(item.call, 'notify'),
          }))
        );
      }
    }

    // 7. 编译 Sync Markers（按归一化进度升序，支持左右脚相位对齐与选 Clip）
    this._syncMarkers.clear();
    if (script.syncMarkers && typeof script.syncMarkers === 'object') {
      for (const [clipName, list] of Object.entries(script.syncMarkers)) {
        if (!Array.isArray(list) || list.length === 0) continue;
        const normalized = list
          .filter((m) => m && typeof m.name === 'string' && typeof m.at === 'number')
          .map((m) => {
            const raw = m.at;
            const at = raw - Math.floor(raw);
            return { at, name: m.name };
          })
          .sort((a, b) => a.at - b.at);
        if (normalized.length > 0) {
          this._syncMarkers.set(clipName, normalized);
        }
      }
    }
  }

  _enterInitialState() {
    this._blendStack.length = 0;
    const entryName = this.script.entry;
    const state = this._states.get(entryName);
    if (!state) return;

    this._blendStack.push({
      stateName: entryName,
      state,
      time: 0,
      prevTime: 0,
      duration: state.duration,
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

  _getHorizontalScale() {
    const inst = this.gpuAnim;
    if (inst && inst.rootNodeId !== INVALID_ID && inst.scene?.localScale) {
      const p0 = inst.rootNodeId * 3;
      const sx = Math.abs(inst.scene.localScale[p0 + 0]);
      const sz = Math.abs(inst.scene.localScale[p0 + 2]);
      return 0.5 * (sx + sz);
    }
    return 1.0;
  }

  _computeStateRefSpeed(state) {
    if (!state) return 0;
    const scale = this._getHorizontalScale();
    if (state.type === 'clip') {
      return (state.clip?.rootMotionTrack?.refSpeed || 0) * scale;
    }
    if (state.type === 'blend1d' && Array.isArray(state.samples) && state.samples.length > 0) {
      const val = Number(this.get(state.param)) || 0;
      const samples = state.samples;
      if (samples.length === 1 || val <= samples[0].value) {
        return (samples[0].clip?.rootMotionTrack?.refSpeed || 0) * scale;
      }
      if (val >= samples[samples.length - 1].value) {
        return (samples[samples.length - 1].clip?.rootMotionTrack?.refSpeed || 0) * scale;
      }
      let idx = 0;
      while (idx + 1 < samples.length && samples[idx + 1].value < val) idx++;
      const s0 = samples[idx];
      const s1 = samples[idx + 1];
      const span = Math.max(1e-6, s1.value - s0.value);
      const alpha = (val - s0.value) / span;
      const r0 = s0.clip?.rootMotionTrack?.refSpeed || 0;
      const r1 = s1.clip?.rootMotionTrack?.refSpeed || 0;
      return (r0 * (1 - alpha) + r1 * alpha) * scale;
    }
    return 0;
  }

  _getStatePrimaryClip(state) {
    if (!state) return null;
    if (state.type === 'clip') return { name: state.clipName, clip: state.clip };
    if (state.type === 'blend1d' && Array.isArray(state.samples) && state.samples.length > 0) {
      const val = Number(this.get(state.param)) || 0;
      const samples = state.samples;
      if (samples.length === 1 || val <= samples[0].value) {
        return { name: samples[0].clipName, clip: samples[0].clip };
      }
      if (val >= samples[samples.length - 1].value) {
        const last = samples[samples.length - 1];
        return { name: last.clipName, clip: last.clip };
      }
      let idx = 0;
      while (idx + 1 < samples.length && samples[idx + 1].value < val) idx++;
      const s0 = samples[idx];
      const s1 = samples[idx + 1];
      const alpha = (val - s0.value) / Math.max(1e-6, s1.value - s0.value);
      const chosen = alpha >= 0.5 ? s1 : s0;
      return { name: chosen.clipName, clip: chosen.clip };
    }
    return null;
  }

  _getClipSyncMarkers(clipName, clipObj) {
    if (clipName && this._syncMarkers.has(clipName)) {
      return this._syncMarkers.get(clipName);
    }
    const assetMarkers = clipObj?.syncMarkers;
    return Array.isArray(assetMarkers) && assetMarkers.length > 0 ? assetMarkers : null;
  }

  _getEntryMarkerInfo(entry) {
    const out = this._markerScratch;
    out.marker = null;
    out.phase = 0;
    if (!entry || !entry.state || entry.duration <= 1e-5) return out;
    const primary = this._getStatePrimaryClip(entry.state);
    const markers = primary ? this._getClipSyncMarkers(primary.name, primary.clip) : null;
    if (!markers || markers.length === 0) return out;

    const rawNorm = entry.time / entry.duration;
    const norm = entry.state.loop ? (rawNorm - Math.floor(rawNorm)) : Math.min(0.999999, Math.max(0, rawNorm));

    let curIdx = markers.length - 1;
    for (let i = 0; i < markers.length; i++) {
      if (markers[i].at <= norm + 1e-6) curIdx = i;
      else break;
    }
    const cur = markers[curIdx];
    const next = markers[(curIdx + 1) % markers.length];
    let span = next.at - cur.at;
    if (span <= 1e-6) span += 1.0;
    let delta = norm - cur.at;
    if (delta < 0) delta += 1.0;

    out.marker = cur.name;
    out.phase = Math.max(0, Math.min(1, delta / span));
    return out;
  }

  computeMarkerSyncTime(fromEntry, toState) {
    if (!fromEntry || !toState || toState.duration <= 1e-5) return 0;
    const info = this._getEntryMarkerInfo(fromEntry);
    const toPrimary = this._getStatePrimaryClip(toState);
    const toMarkers = toPrimary ? this._getClipSyncMarkers(toPrimary.name, toPrimary.clip) : null;
    if (!info.marker || !toMarkers || toMarkers.length === 0) {
      return Sync.normalized(fromEntry, toState, this._ctx);
    }
    const idx = toMarkers.findIndex((m) => m.name === info.marker);
    if (idx < 0) {
      return Sync.normalized(fromEntry, toState, this._ctx);
    }
    const cur = toMarkers[idx];
    const next = toMarkers[(idx + 1) % toMarkers.length];
    let span = next.at - cur.at;
    if (span <= 1e-6) span += 1.0;
    let targetNorm = cur.at + info.phase * span;
    targetNorm = targetNorm - Math.floor(targetNorm);
    return targetNorm * toState.duration;
  }

  computeStopMatchTime(state, speedParam = 'speed', decelParam = 'groundDecel') {
    if (!state || state.type !== 'clip') return 0;
    const track = state.clip?.rootMotionTrack;
    if (!track?.cumDist || !(track.totalDist > 1e-5)) return 0;
    const spd = Math.max(0, Number(this.get(speedParam)) || 0);
    const rawDecel = Number(this.get(decelParam));
    const decel = rawDecel > 1e-3 ? rawDecel : (state.distanceMatch?.fallbackDecel || 22.0);
    const remWorldDist = (spd * spd) / (2.0 * decel);
    const scale = Math.max(1e-4, this._getHorizontalScale());
    return findTimeForRemainingDistance(track, remWorldDist / scale);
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
    ctx.refSpeed = entry ? this._computeStateRefSpeed(entry.state) : 0;
    ctx.playRate = entry ? (entry.playRate ?? 1.0) : 1.0;
    const mInfo = this._getEntryMarkerInfo(entry);
    ctx.activeMarker = mInfo.marker;
    ctx.markerPhase = mInfo.phase;
    ctx.dt = dt;
    return ctx;
  }

  _recordCallstack(type, info) {
    if (!this.debugEnabled) return;

    const snap = {};
    const changed = [];
    for (const [k, p] of this._params.entries()) {
      snap[k] = p.value;
      if (this._prevSnapshot && this._prevSnapshot[k] !== p.value) {
        changed.push({ name: k, prev: this._prevSnapshot[k], curr: p.value });
      }
    }
    this._prevSnapshot = snap;

    const entry = {
      seq: ++this._callSeq,
      frame: this._frame,
      type,
      from: info.from ?? null,
      to: info.to ?? null,
      fromNorm: info.fromNorm ?? null,
      rule: info.rule ?? null,
      condition: info.condition ?? null,
      duration: info.duration ?? 0,
      curve: info.curve ?? null,
      caller: info.caller ?? this._lastCaller ?? null,
      paramsSnapshot: snap,
      changedParams: changed,
    };

    this._callstack.unshift(entry);
    if (this._callstack.length > this.maxCallstack) {
      this._callstack.length = this.maxCallstack;
    }
    this._lastCaller = null;
    return entry;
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
        toState.distanceMatch.decelParam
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
        time: startTime,
        prevTime: startTime,
        duration: toState.duration,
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
        time: startTime,
        prevTime: startTime,
        duration: toState.duration,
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

    const traceEntry = this._recordCallstack(recordType, {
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

    this._recordCallstack('montage', {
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
      if (!tr.allowSelf && tr.to === active.stateName) continue;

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
        const consumed = tr.whenFn._consumesTriggers;
        if (consumed) {
          for (let c = 0; c < consumed.length; c++) {
            const p = this._params.get(consumed[c]);
            if (p) p.value = false;
          }
        }
        this._transitionTo(tr.to, {
          duration: tr.duration,
          curveFn: tr.curveFn,
          curveLabel: tr.curveLabel,
          syncFn: tr.syncFn,
          rule: `transition #${tr.index} (${tr.fromTag ? `tag:${tr.fromTag}` : (tr.any ? 'any' : tr.from)} → ${tr.to})`,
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
    const dur = Math.max(1e-4, top.duration || 1);
    const phase = top.time / dur;
    const st = top.state;
    if (st.type === 'clip') {
      return isHoldEventActive(st.clip?.holdEvents, phase, type, foot);
    }
    if (st.type === 'blend1d' && st.samples?.length > 0) {
      const val = Number(this.get(st.param)) || 0;
      let pick = st.samples[0];
      let bestDist = Math.abs(pick.value - val);
      for (let i = 1; i < st.samples.length; i++) {
        const d = Math.abs(st.samples[i].value - val);
        if (d < bestDist) {
          bestDist = d;
          pick = st.samples[i];
        }
      }
      return isHoldEventActive(pick.clip?.holdEvents, phase, type, foot);
    }
    return false;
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

      const dm = st.distanceMatch;
      const dmTrack = dm && st.type === 'clip' ? st.clip?.rootMotionTrack : null;
      if (dm && dmTrack?.cumDist && dmTrack.totalDist > 1e-5 && dt > 1e-6) {
        const scale = Math.max(1e-4, this._getHorizontalScale());
        const spd = Math.max(0, Number(this.get(dm.speedParam)) || 0);
        if (dm.mode === 'start') {
          if (dm.distanceParam) {
            entry.dmDistance = Math.max(entry.dmDistance, Number(this.get(dm.distanceParam)) || 0);
          } else {
            entry.dmDistance += spd * dt;
          }
          const targetT = findTimeForDistance(dmTrack, entry.dmDistance / scale);
          const minStep = dt * dm.minRate;
          const maxStep = dt * dm.maxRate;
          const step = Math.max(minStep, Math.min(maxStep, targetT - entry.time));
          entry.time = st.loop ? (entry.time + step) : Math.min(entry.duration, entry.time + step);
          entry.playRate = step / dt;
        } else {
          const rawDecel = Number(this.get(dm.decelParam));
          const decel = rawDecel > 1e-3 ? rawDecel : dm.fallbackDecel;
          const remWorldDist = (spd * spd) / (2.0 * decel);
          if (remWorldDist > 1e-3) {
            const targetT = findTimeForRemainingDistance(dmTrack, remWorldDist / scale);
            const rawStep = Math.max(0, targetT - entry.time);
            const step = Math.min(dt * dm.maxRate, rawStep);
            entry.time = Math.min(entry.duration, entry.time + step);
            entry.playRate = step / dt;
          } else {
            // 角色已刹停：余韵/收脚帧按 settleRate 正常播完，彻底规避 0/0 定格
            const step = dt * dm.settleRate;
            entry.time = Math.min(entry.duration, entry.time + step);
            entry.playRate = dm.settleRate;
          }
        }
      } else {
        let rate = 1.0;
        if (st.speedMatch) {
          const actualSpd = Number(this.get(st.speedMatch.param)) || 0;
          const ref = this._ctx.refSpeed;
          if (ref > 1e-3 && actualSpd > st.speedMatch.minSpeed) {
            rate = Math.min(st.speedMatch.maxRate, Math.max(st.speedMatch.minRate, actualSpd / ref));
          }
        }
        const manualSpd = st.speedFn ? (Number(st.speedFn(this._ctx)) || 0) : st.speedValue;
        const finalRate = rate * manualSpd;
        entry.playRate = finalRate;
        entry.time += dt * finalRate;
      }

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
      for (let i = 0; i < this._blendStack.length; i++) {
        const entry = this._blendStack[i];
        const w = entry.currentWeight * smScale;
        if (w <= 1e-4) continue;
        const st = entry.state;
        if (st.type === 'clip') {
          this._pushRawClip(st.clip, entry.prevTime, entry.time, st.loop, w, st.ignoreRootMotion);
          this._collectClipNotifies(st.clipName, entry.prevTime, entry.time, st.duration, st.loop);
        } else if (st.type === 'blend1d' && st.samples.length > 0) {
          const val = Number(this.get(st.param)) || 0;
          const samples = st.samples;
          if (samples.length === 1 || val <= samples[0].value) {
            const s = samples[0];
            this._pushRawClip(s.clip, entry.prevTime, entry.time, st.loop, w, st.ignoreRootMotion || s.ignoreRootMotion);
            this._collectClipNotifies(s.clipName, entry.prevTime, entry.time, s.clip?.duration || st.duration, st.loop);
          } else if (val >= samples[samples.length - 1].value) {
            const s = samples[samples.length - 1];
            this._pushRawClip(s.clip, entry.prevTime, entry.time, st.loop, w, st.ignoreRootMotion || s.ignoreRootMotion);
            this._collectClipNotifies(s.clipName, entry.prevTime, entry.time, s.clip?.duration || st.duration, st.loop);
          } else {
            let idx = 0;
            while (idx + 1 < samples.length && samples[idx + 1].value < val) idx++;
            const s0 = samples[idx];
            const s1 = samples[idx + 1];
            const span = Math.max(1e-6, s1.value - s0.value);
            const alpha = (val - s0.value) / span;
            this._pushRawClip(s0.clip, entry.prevTime, entry.time, st.loop, w * (1 - alpha), st.ignoreRootMotion || s0.ignoreRootMotion);
            this._pushRawClip(s1.clip, entry.prevTime, entry.time, st.loop, w * alpha, st.ignoreRootMotion || s1.ignoreRootMotion);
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
        this._recordCallstack('notify', {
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
    this._compile(NewBlueprintClass, savedParams);

    if (prevStateName && this._states.has(prevStateName)) {
      const state = this._states.get(prevStateName);
      this._blendStack.length = 0;
      this._blendStack.push({
        stateName: prevStateName,
        state,
        time: 0,
        prevTime: 0,
        duration: state.duration,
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
    const params = [];
    for (const p of this._params.values()) {
      params.push({
        name: p.name,
        type: p.type,
        value: p.value,
        min: p.min,
        max: p.max,
        options: p.options,
        pinned: p.pinned,
      });
    }

    const stack = this._blendStack.map((e) => {
      const mInfo = this._getEntryMarkerInfo(e);
      return {
        state: e.stateName,
        type: e.state.type,
        weight: e.currentWeight,
        time: e.time,
        duration: e.duration,
        playRate: e.playRate ?? 1.0,
        marker: mInfo.marker,
        normalizedTime: e.duration > 1e-5 ? (e.time / e.duration) : 0,
        fadingOut: e.isFadingOut,
      };
    });

    const stateDetails = [];
    for (const st of this._states.values()) {
      let rmPolicy = null;
      if (st.driveVelocity) rmPolicy = 'Drive';
      else if (st.distanceMatch) rmPolicy = st.distanceMatch.mode === 'stop' ? 'DM:Stop' : 'DM:Start';
      else if (st.speedMatch) rmPolicy = 'Speed';
      stateDetails.push({
        name: st.name,
        type: st.type,
        loop: st.loop,
        tags: st.tags,
        rmPolicy,
        clip: st.type === 'clip' ? st.clipName : null,
        rootMotion: st.type === 'clip' ? (st.clip?.rootMotionTrack?.mode || 'NONE') : 'NONE',
        param: st.type === 'blend1d' ? st.param : null,
        samples: st.type === 'blend1d' && Array.isArray(st.samples)
          ? st.samples.map((s) => ({
              value: s.value,
              clip: s.clipName,
              rootMotion: s.clip?.rootMotionTrack?.mode || 'NONE',
            }))
          : null,
      });
    }

    const activeClips = [];
    for (let i = 0; i < this._blendPlan.baseCount; i++) {
      const c = this._blendPlan.baseClips[i];
      if (!c) continue;
      activeClips.push({
        clip: c.label || `clip_${c.clipId}`,
        weight: this._blendPlan.baseWeights[i],
        time: this._blendPlan.baseTimes[i],
        duration: c.duration || 0,
        rootMotion: c.rootMotionTrack?.mode || 'NONE',
      });
    }

    return {
      frame: this._frame,
      paused: this.paused,
      manualOverride: this.manualOverride,
      activeState: this.activeStateName,
      gpuBaseCount: this._blendPlan.baseCount,
      stack,
      activeClips,
      fullBodyMontage: this._fullBodyMontage
        ? {
            clip: this._fullBodyMontage.clipName,
            weight: this._fullBodyMontage.weight,
            time: this._fullBodyMontage.time,
            duration: this._fullBodyMontage.duration,
            rootMotion: this._fullBodyMontage.clip?.rootMotionTrack?.mode || 'NONE',
          }
        : null,
      activeLayer: this._blendPlan.layerClip
        ? {
            clip: this._layerMontage ? this._layerMontage.clipName : (this._layers.find((l) => l.clip === this._blendPlan.layerClip)?.name || 'layer'),
            weight: this._blendPlan.layerWeight,
            time: this._blendPlan.layerTime,
          }
        : null,
      params,
      states: Array.from(this._states.keys()),
      stateDetails,
      breakpoints: this.getBreakpoints(),
    };
  }
}
