/**
 * AnimSMLocomotion：动画状态机 Locomotion 匹配与查询辅助模块
 * （Distance Matching、Speed Matching、Sync Markers 相位对齐、Hold Events 查询）。
 */

import { Sync } from './AnimHelpers.js';
import { isHoldEventActive } from '../resource/AnimationResourceStore.js';

const INVALID_ID = 0xFFFFFFFF;

/**
 * 在单调累积距离曲线 `track.cumDist` 上二分查找对应时间 `t ∈ [0, duration]`（零 GC）。
 * @param {object | null} track
 * @param {number} targetLocalDist
 */
export function findTimeForDistance(track, targetLocalDist) {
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
export function findTimeForRemainingDistance(track, remainingLocalDist) {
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

export function getHorizontalScale(gpuAnim) {
  if (gpuAnim && gpuAnim.rootNodeId !== INVALID_ID && gpuAnim.scene?.localScale) {
    const p0 = gpuAnim.rootNodeId * 3;
    const sx = Math.abs(gpuAnim.scene.localScale[p0 + 0]);
    const sz = Math.abs(gpuAnim.scene.localScale[p0 + 2]);
    return 0.5 * (sx + sz);
  }
  return 1.0;
}

export function computeStateRefSpeed(sm, state, entry = null) {
  if (!state) return 0;
  const scale = getHorizontalScale(sm.gpuAnim);
  if (state.type === 'clip') {
    return (state.clip?.rootMotionTrack?.refSpeed || 0) * scale;
  }
  if (state.type === 'selector') {
    const clip = entry?.selectedClip ?? state.selectorClips?.[0]?.clip;
    return (clip?.rootMotionTrack?.refSpeed || 0) * scale;
  }
  if (state.type === 'blend1d' && Array.isArray(state.samples) && state.samples.length > 0) {
    const val = Number(sm.get(state.param)) || 0;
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

export function getStatePrimaryClip(sm, state, entry = null) {
  if (!state) return null;
  if (state.type === 'clip') return { name: state.clipName, clip: state.clip };
  if (state.type === 'selector') {
    if (entry?.selectedClipName || entry?.selectedClip) {
      return { name: entry.selectedClipName, clip: entry.selectedClip };
    }
    const first = state.selectorClips?.[0];
    return first ? { name: first.clipName, clip: first.clip } : null;
  }
  if (state.type === 'blend1d' && Array.isArray(state.samples) && state.samples.length > 0) {
    const val = Number(sm.get(state.param)) || 0;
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

export function getStatePrimaryMarkerTable(sm, state, entry = null) {
  if (!state) return null;
  if (state.type === 'clip') return state.markerTable || null;
  if (state.type === 'selector') {
    return entry?.selectedMarkerTable ?? state.selectorClips?.[0]?.markerTable ?? null;
  }
  if (state.type === 'blend1d' && Array.isArray(state.samples) && state.samples.length > 0) {
    const val = Number(sm.get(state.param)) || 0;
    const samples = state.samples;
    if (samples.length === 1 || val <= samples[0].value) {
      return samples[0].markerTable || null;
    }
    if (val >= samples[samples.length - 1].value) {
      return samples[samples.length - 1].markerTable || null;
    }
    let idx = 0;
    while (idx + 1 < samples.length && samples[idx + 1].value < val) idx++;
    const s0 = samples[idx];
    const s1 = samples[idx + 1];
    const alpha = (val - s0.value) / Math.max(1e-6, s1.value - s0.value);
    const chosen = alpha >= 0.5 ? s1 : s0;
    return chosen.markerTable || null;
  }
  return null;
}

export function getEntryMarkerInfo(sm, entry, outScratch) {
  const out = outScratch;
  out.markerId = -1;
  out.phase = 0;
  if (!entry || !entry.state || entry.duration <= 1e-5) return out;
  const table = getStatePrimaryMarkerTable(sm, entry.state, entry);
  const markers = table?.list;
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

  out.markerId = cur.id;
  out.phase = Math.max(0, Math.min(1, delta / span));
  return out;
}

export function computeMarkerSyncTime(sm, fromEntry, toState) {
  if (!fromEntry || !toState || toState.duration <= 1e-5) return 0;
  const info = getEntryMarkerInfo(sm, fromEntry, sm._markerScratch);
  const toTable = getStatePrimaryMarkerTable(sm, toState, null);
  const indexById = toTable?.indexById;
  if (info.markerId < 0 || !indexById || info.markerId >= indexById.length) {
    return Sync.normalized(fromEntry, toState, sm._ctx);
  }
  const idx = indexById[info.markerId];
  if (idx < 0) {
    return Sync.normalized(fromEntry, toState, sm._ctx);
  }
  const toMarkers = toTable.list;
  const cur = toMarkers[idx];
  const next = toMarkers[(idx + 1) % toMarkers.length];
  let span = next.at - cur.at;
  if (span <= 1e-6) span += 1.0;
  let targetNorm = cur.at + info.phase * span;
  targetNorm = targetNorm - Math.floor(targetNorm);
  return targetNorm * toState.duration;
}

export function computeStopMatchTime(sm, state, speedParam = 'speed', decelParam = 'groundDecel', clipOverride = null) {
  if (!state) return 0;
  const clip = clipOverride ?? (state.type === 'clip' ? state.clip : null);
  const track = clip?.rootMotionTrack;
  if (!track?.cumDist || !(track.totalDist > 1e-5)) return 0;
  const spd = Math.max(0, Number(sm.get(speedParam)) || 0);
  const rawDecel = Number(sm.get(decelParam));
  const decel = rawDecel > 1e-3 ? rawDecel : (state.distanceMatch?.fallbackDecel || 22.0);
  const remWorldDist = (spd * spd) / (2.0 * decel);
  const scale = Math.max(1e-4, getHorizontalScale(sm.gpuAnim));
  return findTimeForRemainingDistance(track, remWorldDist / scale);
}

/**
 * 推进单个 BlendStack 槽位时间（支持 Distance Matching / Speed Matching / 自定义 speed）。
 */
export function advanceEntryTime(sm, entry, dt) {
  const st = entry.state;
  const dm = st.distanceMatch;
  const dmClip = st.type === 'selector' ? entry.selectedClip : (st.type === 'clip' ? st.clip : null);
  const dmTrack = dm ? dmClip?.rootMotionTrack : null;
  if (dm && dmTrack?.cumDist && dmTrack.totalDist > 1e-5 && dt > 1e-6) {
    const scale = Math.max(1e-4, getHorizontalScale(sm.gpuAnim));
    const spd = Math.max(0, Number(sm.get(dm.speedParam)) || 0);
    if (dm.mode === 'start') {
      if (dm.distanceParam) {
        entry.dmDistance = Math.max(entry.dmDistance, Number(sm.get(dm.distanceParam)) || 0);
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
      const rawDecel = Number(sm.get(dm.decelParam));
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
    return;
  }

  let rate = 1.0;
  if (st.speedMatch) {
    const actualSpd = Number(sm.get(st.speedMatch.param)) || 0;
    const ref = sm._ctx.refSpeed;
    if (ref > 1e-3 && actualSpd > st.speedMatch.minSpeed) {
      rate = Math.min(st.speedMatch.maxRate, Math.max(st.speedMatch.minRate, actualSpd / ref));
    }
  }
  const manualSpd = st.speedFn ? (Number(st.speedFn(sm._ctx)) || 0) : st.speedValue;
  const finalRate = rate * manualSpd;
  entry.playRate = finalRate;
  entry.time += dt * finalRate;
}

export function queryEntryHoldEvent(sm, entry, type, foot = null) {
  if (!type || !entry) return false;
  const dur = Math.max(1e-4, entry.duration || 1);
  const phase = entry.time / dur;
  const st = entry.state;
  if (st.type === 'clip') {
    return isHoldEventActive(st.clip?.holdEvents, phase, type, foot);
  }
  if (st.type === 'selector') {
    return isHoldEventActive(entry.selectedClip?.holdEvents, phase, type, foot);
  }
  if (st.type === 'blend1d' && st.samples?.length > 0) {
    const val = Number(sm.get(st.param)) || 0;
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
