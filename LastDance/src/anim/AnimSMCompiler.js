/**
 * AnimSMCompiler：将 `*.animSM.js` 蓝图类编译为 AnimSM 运行时表
 * （参数黑板、骨骼遮罩、状态表、过渡规则、分层、Notifies、Sync Markers）。
 */

import { Cond, Blend, Sync } from './AnimHelpers.js';
import { validateAnimSM } from './AnimSMValidator.js';

const INVALID_ID = 0xFFFFFFFF;

export function resolveCallable(script, fnOrName) {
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

export function getCallableLabel(fnOrName, fallback = '-') {
  if (typeof fnOrName === 'string') return fnOrName;
  if (typeof fnOrName === 'function') return fnOrName._debugLabel || fnOrName.name || 'customFn';
  return fallback;
}

export function collectKnownClipNames(gpuAnim) {
  const glb = gpuAnim?.glbAsset;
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

/**
 * 编译 `BlueprintClass` 并写入 `sm` 的编译结果容器。
 * @param {import('./AnimSM.js').AnimSM} sm
 * @param {Function} BlueprintClass
 * @param {Map<string, object> | null} [preservedParams]
 */
export function compileAnimSMBlueprint(sm, BlueprintClass, preservedParams = null) {
  const script = new BlueprintClass({ Cond, Blend, Sync, sm });
  sm.script = script;

  if (sm.validate) {
    const check = validateAnimSM(script, {
      skeleton: sm.gpuAnim?.skeleton || null,
      clipNames: collectKnownClipNames(sm.gpuAnim),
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
  sm._params.clear();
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
      sm._params.set(name, {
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
  sm._boneMasks.clear();
  const meta = BlueprintClass.meta || script.constructor?.meta || script.meta || null;
  const skeleton = sm.gpuAnim?.skeleton || null;
  const res = sm.gpuAnim?.scene?.resources || null;
  if (meta?.boneMasks && typeof meta.boneMasks === 'object') {
    for (const [maskName, def] of Object.entries(meta.boneMasks)) {
      if (res && skeleton) {
        const maskEntry = res.registerBoneMask(skeleton, def);
        sm._boneMasks.set(maskName, maskEntry.offset);
      } else {
        sm._boneMasks.set(maskName, INVALID_ID);
      }
    }
  }

  // 2.5 初始化本状态机私有 SyncMarker 编号表（来自 static meta.syncMarkers，运行时纯整型 O(1) 查找）
  sm._markerNames = [];
  sm._markerIds = new Map();
  const internMarker = (nameOrId) => {
    if (typeof nameOrId === 'number' && Number.isFinite(nameOrId)) {
      const id = Math.max(0, nameOrId | 0);
      while (sm._markerNames.length <= id) {
        sm._markerNames.push(`#${sm._markerNames.length}`);
      }
      return id;
    }
    if (typeof nameOrId !== 'string' || !nameOrId) return -1;
    const existing = sm._markerIds.get(nameOrId);
    if (existing !== undefined) return existing;
    const id = sm._markerNames.length;
    sm._markerNames.push(nameOrId);
    sm._markerIds.set(nameOrId, id);
    return id;
  };
  if (Array.isArray(meta?.syncMarkers)) {
    for (let i = 0; i < meta.syncMarkers.length; i++) {
      internMarker(meta.syncMarkers[i]);
    }
  }

  // 预收集脚本级 syncMarkers 覆写（按 clipName）
  sm._syncMarkers.clear();
  const rawMarkerOverrides = new Map();
  if (script.syncMarkers && typeof script.syncMarkers === 'object') {
    for (const [clipName, list] of Object.entries(script.syncMarkers)) {
      if (!Array.isArray(list) || list.length === 0) continue;
      rawMarkerOverrides.set(clipName, list);
    }
  }

  const allMarkerTables = [];
  const createMarkerTable = (clipName, clipObj) => {
    const rawList = (clipName && rawMarkerOverrides.get(clipName))
      || (Array.isArray(clipObj?.syncMarkers) && clipObj.syncMarkers.length > 0 ? clipObj.syncMarkers : null);
    if (!rawList || rawList.length === 0) return null;
    const list = [];
    for (let i = 0; i < rawList.length; i++) {
      const m = rawList[i];
      if (!m || typeof m.at !== 'number' || !Number.isFinite(m.at)) continue;
      const id = m.id !== undefined ? internMarker(m.id) : internMarker(m.name);
      if (id < 0) continue;
      let at = m.at - Math.floor(m.at);
      if (at < 0) at += 1.0;
      list.push({ at, id, name: sm._markerNames[id] });
    }
    if (list.length === 0) return null;
    list.sort((a, b) => a.at - b.at);
    const table = { list, indexById: null };
    allMarkerTables.push(table);
    return table;
  };

  // 3. 编译状态表
  sm._states.clear();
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
      markerTable: null,
      param: def.param || null,
      samples: null,
      selectorClips: null,
      selectorClipMap: null,
      selectFn: null,
    };

    if (type === 'clip') {
      compiled.clipName = def.clip;
      compiled.clip = sm._resolveClip(def.clip, loop);
      compiled.duration = Math.max(1e-4, compiled.clip?.duration || 1.0);
      compiled.markerTable = createMarkerTable(def.clip, compiled.clip);
    } else if (type === 'blend1d') {
      const rawSamples = (def.samples || []).map((s) => {
        const val = Array.isArray(s) ? s[0] : s.value;
        const cName = Array.isArray(s) ? s[1] : s.clip;
        const clip = sm._resolveClip(cName, loop);
        const ignoreRM = Boolean((!Array.isArray(s) && s?.ignoreRootMotion) || clip?.ignoreRootMotion);
        return { value: val, clipName: cName, clip, ignoreRootMotion: ignoreRM, markerTable: createMarkerTable(cName, clip) };
      });
      rawSamples.sort((a, b) => a.value - b.value);
      compiled.samples = rawSamples;
      let maxDur = 0;
      for (const s of rawSamples) {
        if (s.clip?.duration && s.clip.duration > maxDur) maxDur = s.clip.duration;
      }
      compiled.duration = Math.max(1e-4, maxDur || 1.0);
    } else if (type === 'selector') {
      const entries = (def.clips || []).map((cName) => {
        const clip = sm._resolveClip(cName, loop);
        return {
          clipName: cName,
          clip,
          duration: Math.max(1e-4, clip?.duration || 1.0),
          markerTable: createMarkerTable(cName, clip),
        };
      });
      const clipMap = new Map();
      let maxDur = 0;
      for (const e of entries) {
        clipMap.set(e.clipName, e);
        if (e.duration > maxDur) maxDur = e.duration;
      }
      compiled.selectorClips = entries;
      compiled.selectorClipMap = clipMap;
      compiled.selectFn = resolveCallable(script, def.select);
      compiled.duration = Math.max(1e-4, maxDur || 1.0);
    }

    sm._states.set(name, compiled);
  }

  // 4. 编译过渡规则（按 priority 降序，保留声明顺序；支持静态状态名或动态 to(ctx)）
  const rawTrans = Array.isArray(script.transitions) ? script.transitions : [];
  sm._transitions = rawTrans.map((tr, idx) => {
    const isStaticTo = typeof tr.to === 'string' && sm._states.has(tr.to);
    return {
      index: idx,
      from: tr.from || null,
      fromTag: tr.fromTag || null,
      any: Boolean(tr.any),
      allowSelf: Boolean(tr.allowSelf),
      to: isStaticTo ? tr.to : null,
      toFn: isStaticTo ? null : resolveCallable(script, tr.to),
      priority: typeof tr.priority === 'number' ? tr.priority : 0,
      duration: typeof tr.duration === 'number' ? Math.max(0, tr.duration) : 0.15,
      whenFn: resolveCallable(script, tr.when) || (() => true),
      whenLabel: getCallableLabel(tr.when, 'always'),
      curveFn: resolveCallable(script, tr.curve) || Blend.linear,
      curveLabel: getCallableLabel(tr.curve, 'Blend.linear'),
      syncFn: resolveCallable(script, tr.sync) || Sync.reset,
      syncLabel: getCallableLabel(tr.sync, 'Sync.reset'),
    };
  });
  sm._transitions.sort((a, b) => (b.priority - a.priority) || (a.index - b.index));

  // 5. 编译分层叠加
  const rawLayers = Array.isArray(script.layers) ? script.layers : [];
  sm._layers = rawLayers.map((ly, idx) => {
    const loop = ly.loop !== false;
    const clip = sm._resolveClip(ly.clip, loop);
    return {
      name: ly.name || `layer_${idx}`,
      maskName: ly.mask || null,
      maskOffset: ly.mask ? (sm._boneMasks.get(ly.mask) ?? INVALID_ID) : INVALID_ID,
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
  sm._notifies.clear();
  if (script.notifies && typeof script.notifies === 'object') {
    for (const [clipName, list] of Object.entries(script.notifies)) {
      if (!Array.isArray(list)) continue;
      sm._notifies.set(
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

  // 7. 统一生成每个 markerTable 的 Int8Array O(1) 编号直查表，并同步 _syncMarkers 兼容只读访问
  const markerCount = sm._markerNames.length;
  for (let i = 0; i < allMarkerTables.length; i++) {
    const table = allMarkerTables[i];
    const indexById = new Int8Array(markerCount);
    indexById.fill(-1);
    for (let j = 0; j < table.list.length; j++) {
      const id = table.list[j].id;
      if (id >= 0 && id < markerCount && indexById[id] < 0) {
        indexById[id] = j;
      }
    }
    table.indexById = indexById;
  }
  for (const [clipName, list] of rawMarkerOverrides.entries()) {
    const t = createMarkerTable(clipName, null);
    if (t) {
      const indexById = new Int8Array(sm._markerNames.length);
      indexById.fill(-1);
      for (let j = 0; j < t.list.length; j++) {
        if (indexById[t.list[j].id] < 0) indexById[t.list[j].id] = j;
      }
      t.indexById = indexById;
      sm._syncMarkers.set(clipName, t.list);
    }
  }
}
