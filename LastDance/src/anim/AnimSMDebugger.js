/**
 * AnimSMDebugger：动画状态机调试辅助模块（调用栈抓取、因果 Callstack 记录、只读调试快照）。
 */

import { getEntryMarkerInfo } from './AnimSMLocomotion.js';

export function captureJsCaller() {
  try {
    const err = new Error();
    const lines = String(err.stack || '').split('\n');
    for (let i = 2; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      if (
        line.includes('AnimSM.js') ||
        line.includes('AnimSMDebugger.js') ||
        line.includes('AnimHelpers.js')
      ) {
        continue;
      }
      return line.replace(/^at\s+/, '');
    }
  } catch {
    // ignore
  }
  return null;
}

export function recordCallstackEntry(sm, type, info) {
  if (!sm.debugEnabled) return;

  const snap = {};
  const changed = [];
  for (const [k, p] of sm._params.entries()) {
    snap[k] = p.value;
    if (sm._prevSnapshot && sm._prevSnapshot[k] !== p.value) {
      changed.push({ name: k, prev: sm._prevSnapshot[k], curr: p.value });
    }
  }
  sm._prevSnapshot = snap;

  const entry = {
    seq: ++sm._callSeq,
    frame: sm._frame,
    type,
    from: info.from ?? null,
    to: info.to ?? null,
    fromNorm: info.fromNorm ?? null,
    rule: info.rule ?? null,
    condition: info.condition ?? null,
    duration: info.duration ?? 0,
    curve: info.curve ?? null,
    caller: info.caller ?? sm._lastCaller ?? null,
    paramsSnapshot: snap,
    changedParams: changed,
  };

  sm._callstack.unshift(entry);
  if (sm._callstack.length > sm.maxCallstack) {
    sm._callstack.length = sm.maxCallstack;
  }
  sm._lastCaller = null;
  return entry;
}

export function buildDebugSnapshot(sm) {
  const params = [];
  for (const p of sm._params.values()) {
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

  const stack = sm._blendStack.map((e) => {
    const mInfo = getEntryMarkerInfo(sm, e, sm._markerScratch);
    const markerName = mInfo.markerId >= 0
      ? (sm._markerNames?.[mInfo.markerId] ?? `#${mInfo.markerId}`)
      : null;
    return {
      state: e.stateName,
      type: e.state.type,
      weight: e.currentWeight,
      time: e.time,
      duration: e.duration,
      playRate: e.playRate ?? 1.0,
      marker: markerName,
      normalizedTime: e.duration > 1e-5 ? (e.time / e.duration) : 0,
      fadingOut: e.isFadingOut,
    };
  });

  const stateDetails = [];
  for (const st of sm._states.values()) {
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
      clip: st.type === 'clip' ? st.clipName : (st.type === 'selector' ? `${st.selectorClips?.length || 0} clips` : null),
      rootMotion: st.type === 'clip'
        ? (st.clip?.rootMotionTrack?.mode || 'NONE')
        : (st.type === 'selector' ? (st.selectorClips?.[0]?.clip?.rootMotionTrack?.mode || 'NONE') : 'NONE'),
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
  for (let i = 0; i < sm._blendPlan.baseCount; i++) {
    const c = sm._blendPlan.baseClips[i];
    if (!c) continue;
    activeClips.push({
      clip: c.label || `clip_${c.clipId}`,
      weight: sm._blendPlan.baseWeights[i],
      time: sm._blendPlan.baseTimes[i],
      duration: c.duration || 0,
      rootMotion: c.rootMotionTrack?.mode || 'NONE',
    });
  }

  return {
    frame: sm._frame,
    paused: sm.paused,
    manualOverride: sm.manualOverride,
    activeState: sm.activeStateName,
    gpuBaseCount: sm._blendPlan.baseCount,
    stack,
    activeClips,
    fullBodyMontage: sm._fullBodyMontage
      ? {
          clip: sm._fullBodyMontage.clipName,
          weight: sm._fullBodyMontage.weight,
          time: sm._fullBodyMontage.time,
          duration: sm._fullBodyMontage.duration,
          rootMotion: sm._fullBodyMontage.clip?.rootMotionTrack?.mode || 'NONE',
        }
      : null,
    activeLayer: sm._blendPlan.layerClip
      ? {
          clip: sm._layerMontage ? sm._layerMontage.clipName : (sm._layers.find((l) => l.clip === sm._blendPlan.layerClip)?.name || 'layer'),
          weight: sm._blendPlan.layerWeight,
          time: sm._blendPlan.layerTime,
        }
      : null,
    params,
    states: Array.from(sm._states.keys()),
    stateDetails,
    breakpoints: sm.getBreakpoints(),
  };
}
