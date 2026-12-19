/**
 * ReplaySession：极轻量动画录制与回放核心（零骨骼矩阵冗余、零 GPU readback、不录制相机）。
 *
 * 每帧为场景中所有活跃的 `GPUAnimInstance` 记录：
 * - 根变换：`pos[3] / rot[4] / scale[3]`
 * - 4 路 Base 混合态 + 1 路 Layer 分层态
 * - 若绑定了 `AnimSM`，一并记录 `activeState`、黑板参数快照与 `rootMotionDelta`
 */

const INVALID_ID = 0xFFFFFFFF;
const DEFAULT_MAX_FRAMES = 36000; // ~10 min @ 60fps

function readAnimSMParamsSnapshot(animSM) {
  if (!animSM || !animSM._params) return null;
  const out = {};
  for (const [k, entry] of animSM._params.entries()) {
    out[k] = entry?.value;
  }
  return out;
}

export class AnimRecorder {
  constructor({ maxFrames = DEFAULT_MAX_FRAMES } = {}) {
    this.maxFrames = Math.max(60, maxFrames | 0);
    this.recording = false;
    this.scene = null;
    /** @type {Map<number, object>} rootNodeId -> AnimSM */
    this.animSMMap = new Map();
    /** @type {Array<{ frameIndex: number, timeSec: number, dt: number, objects: Array<object> }>} */
    this.frames = [];
    this.elapsedSec = 0;
    /** @type {Set<object>} 录制期间持有引用计数，防止非 persistent Clip 切换后被释放导致回放无动画 */
    this._retainedClips = new Set();
  }

  _retainClip(clip) {
    if (!clip || clip.disposed || this._retainedClips.has(clip)) return;
    this._retainedClips.add(clip);
    this.scene?.resources?.retainAnimationClip?.(clip);
  }

  _releaseAllRetainedClips() {
    if (!this._retainedClips || this._retainedClips.size === 0) return;
    const res = this.scene?.resources;
    for (const clip of this._retainedClips) {
      res?.releaseAnimationClip?.(clip);
    }
    this._retainedClips.clear();
  }

  get frameCount() {
    return this.frames.length;
  }

  /**
   * @param {object} scene
   * @param {Map<number, object> | Record<number, object> | null} [animSMs]
   */
  start(scene, animSMs = null) {
    this._releaseAllRetainedClips();
    this.scene = scene;
    this.frames = [];
    this.elapsedSec = 0;
    this.animSMMap.clear();
    if (animSMs instanceof Map) {
      for (const [k, v] of animSMs.entries()) {
        if (v) this.animSMMap.set(k, v);
      }
    } else if (animSMs && typeof animSMs === 'object') {
      for (const [k, v] of Object.entries(animSMs)) {
        if (v) this.animSMMap.set(Number(k), v);
      }
    }
    this.recording = true;
  }

  captureFrame(dt) {
    if (!this.recording || !this.scene?.animations?.instances) return null;
    if (this.frames.length >= this.maxFrames) {
      this.stop();
      return null;
    }

    const safeDt = Math.max(0, Number(dt) || 0);
    this.elapsedSec += safeDt;

    const scene = this.scene;
    const instances = scene.animations.instances;
    const objects = [];

    for (let i = 0; i < instances.length; i++) {
      const inst = instances[i];
      if (!inst || inst.disposed) continue;
      const nodeId = inst.rootNodeId;
      if (nodeId === undefined || nodeId === INVALID_ID) continue;

      const p0 = nodeId * 3;
      const r0 = nodeId * 4;
      const pos = new Float32Array([
        scene.localPos[p0 + 0],
        scene.localPos[p0 + 1],
        scene.localPos[p0 + 2],
      ]);
      const rot = new Float32Array([
        scene.localRot[r0 + 0],
        scene.localRot[r0 + 1],
        scene.localRot[r0 + 2],
        scene.localRot[r0 + 3],
      ]);
      const scale = new Float32Array([
        scene.localScale[p0 + 0],
        scene.localScale[p0 + 1],
        scene.localScale[p0 + 2],
      ]);

      const baseCount = Math.min(4, Math.max(0, inst._baseClipCount | 0));
      const baseClips = [
        inst._baseClips?.[0] || null,
        inst._baseClips?.[1] || null,
        inst._baseClips?.[2] || null,
        inst._baseClips?.[3] || null,
      ];
      for (let s = 0; s < baseCount; s++) {
        this._retainClip(baseClips[s]);
      }
      if (inst.layerClip) {
        this._retainClip(inst.layerClip);
      }
      const baseTimes = new Float32Array(inst._baseClipTimes || [0, 0, 0, 0]);
      const baseWeights = new Float32Array(inst._baseClipWeights || [0, 0, 0, 0]);

      const sm = this.animSMMap.get(nodeId) || null;
      let animSMSnap = null;
      if (sm) {
        const rm = inst.getRootMotionDelta?.() || null;
        animSMSnap = {
          activeState: sm.activeStateName || '',
          params: readAnimSMParamsSnapshot(sm),
          rm: rm
            ? {
                active: Boolean(rm.active),
                mode: rm.mode || 'NONE',
                yaw: Number(rm.yaw) || 0,
                pos: rm.pos ? [rm.pos[0], rm.pos[1], rm.pos[2]] : [0, 0, 0],
              }
            : null,
        };
      }

      objects.push({
        inst,
        nodeId,
        pos,
        rot,
        scale,
        baseCount,
        baseClips,
        baseTimes,
        baseWeights,
        layerClip: inst.layerClip || null,
        layerTime: inst.layerTime || 0,
        layerWeight: inst.layerWeight || 0,
        layerMaskOffset: inst.layerMaskOffset !== undefined && inst.layerMaskOffset !== null
          ? inst.layerMaskOffset
          : INVALID_ID,
        animSM: animSMSnap,
      });
    }

    const frame = {
      frameIndex: this.frames.length,
      timeSec: this.elapsedSec,
      dt: safeDt,
      objects,
    };
    this.frames.push(frame);
    return frame;
  }

  stop() {
    this.recording = false;
    const retainedClips = new Set(this._retainedClips);
    // 将引用所有权移交给 ReplayController，避免 clear() 提前释放
    this._retainedClips.clear();
    return {
      scene: this.scene,
      frameCount: this.frames.length,
      durationSec: this.elapsedSec,
      frames: this.frames,
      retainedClips,
    };
  }

  clear() {
    this.recording = false;
    this._releaseAllRetainedClips();
    this.frames = [];
    this.elapsedSec = 0;
    this.animSMMap.clear();
  }
}

export class ReplayController {
  constructor(recording) {
    this.scene = recording?.scene || null;
    this.frames = Array.isArray(recording?.frames) ? recording.frames : [];
    this._retainedClips = recording?.retainedClips instanceof Set ? recording.retainedClips : new Set();
    this.durationSec = recording?.durationSec || (this.frames.length > 0 ? this.frames[this.frames.length - 1].timeSec : 0);
    this.frameIndex = Math.max(0, this.frames.length - 1);
    this.playing = false;
    this.speed = 1.0;
    this._playTimeSec = this.frames[this.frameIndex]?.timeSec || 0;
    this._planScratch = {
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
  }

  get frameCount() {
    return this.frames.length;
  }

  get currentFrame() {
    return this.frames[this.frameIndex] || null;
  }

  play() {
    if (this.frames.length === 0) return;
    if (this.frameIndex >= this.frames.length - 1) {
      this.seekFrame(0);
    }
    this.playing = true;
  }

  pause() {
    this.playing = false;
  }

  togglePlay() {
    if (this.playing) this.pause();
    else this.play();
    return this.playing;
  }

  setSpeed(rate) {
    const n = Number(rate);
    if (Number.isFinite(n) && n > 0) {
      this.speed = n;
    }
  }

  step(deltaFrames) {
    this.pause();
    this.seekFrame(this.frameIndex + (deltaFrames | 0));
  }

  seekFrame(idx) {
    if (this.frames.length === 0) return null;
    const clamped = Math.max(0, Math.min(this.frames.length - 1, idx | 0));
    this.frameIndex = clamped;
    const frame = this.frames[clamped];
    this._playTimeSec = frame.timeSec;
    this.applyFrame(frame);
    return frame;
  }

  update(deltaSec) {
    if (!this.playing || this.frames.length === 0) return false;
    this._playTimeSec += Math.max(0, Number(deltaSec) || 0) * this.speed;
    const endTime = this.frames[this.frames.length - 1].timeSec;
    if (this._playTimeSec >= endTime) {
      this.seekFrame(this.frames.length - 1);
      this.playing = false;
      return true;
    }
    let idx = this.frameIndex;
    while (idx + 1 < this.frames.length && this.frames[idx + 1].timeSec <= this._playTimeSec) {
      idx++;
    }
    while (idx > 0 && this.frames[idx].timeSec > this._playTimeSec) {
      idx--;
    }
    if (idx !== this.frameIndex) {
      this.frameIndex = idx;
      this.applyFrame(this.frames[idx]);
      return true;
    }
    return false;
  }

  applyFrame(frame = this.currentFrame) {
    if (!frame || !this.scene) return;
    const plan = this._planScratch;

    for (let i = 0; i < frame.objects.length; i++) {
      const snap = frame.objects[i];
      if (!snap.inst || snap.inst.disposed) continue;

      this.scene.setLocalTransform(snap.nodeId, {
        pos: snap.pos,
        rot: snap.rot,
        scale: snap.scale,
      });

      plan.baseCount = snap.baseCount;
      for (let s = 0; s < 4; s++) {
        plan.baseClips[s] = snap.baseClips[s];
        plan.basePrevTimes[s] = snap.baseTimes[s];
        plan.baseTimes[s] = snap.baseTimes[s];
        plan.baseWeights[s] = snap.baseWeights[s];
        plan.baseRMWeights[s] = 0;
        plan.baseLoops[s] = snap.baseClips[s]?.loop ?? true;
      }
      plan.layerClip = snap.layerClip;
      plan.layerTime = snap.layerTime;
      plan.layerWeight = snap.layerWeight;
      plan.layerMaskOffset = snap.layerMaskOffset;

      // deltaSec = 0：仅恢复 GPU 混合输入状态，不推进时间或产生 Root Motion 位移
      snap.inst.applyBlendPlan(plan, 0);
    }
  }

  getSummary() {
    const f = this.currentFrame;
    return {
      frameIndex: this.frameIndex,
      frameCount: this.frames.length,
      timeSec: f?.timeSec || 0,
      durationSec: this.durationSec,
      playing: this.playing,
      speed: this.speed,
      objects: f?.objects || [],
    };
  }

  /**
   * 构造与 `AnimSM.getDebugSnapshot()` 结构兼容的回放帧快照，
   * 供左侧状态列表与右侧 Live Blend Stack / Params 调试面板在拖动进度条时同步刷新。
   * @param {object | null} liveAnimSM 仅用于复用静态状态表、参数元数据与断点信息
   * @param {number | null} [targetNodeId]
   */
  toDebugSnapshot(liveAnimSM, targetNodeId = null) {
    if (!liveAnimSM || typeof liveAnimSM.getDebugSnapshot !== 'function') return null;
    const base = liveAnimSM.getDebugSnapshot();
    const frame = this.currentFrame;
    if (!frame || !Array.isArray(frame.objects) || frame.objects.length === 0) return base;

    const obj = targetNodeId !== null
      ? frame.objects.find((o) => o.nodeId === targetNodeId) || frame.objects[0]
      : frame.objects.find((o) => o.animSM) || frame.objects[0];
    if (!obj) return base;

    const activeClips = [];
    for (let i = 0; i < obj.baseCount; i++) {
      const c = obj.baseClips[i];
      if (!c) continue;
      activeClips.push({
        clip: c.label || `clip_${c.clipId}`,
        weight: obj.baseWeights[i],
        time: obj.baseTimes[i],
        duration: c.duration || 0,
        rootMotion: c.rootMotionTrack?.mode || 'NONE',
      });
    }

    const smSnap = obj.animSM;
    const recParams = smSnap?.params || null;
    const params = Array.isArray(base.params)
      ? base.params.map((p) => (
          recParams && Object.prototype.hasOwnProperty.call(recParams, p.name)
            ? { ...p, value: recParams[p.name] }
            : p
        ))
      : [];

    const activeState = smSnap?.activeState || base.activeState;
    const primaryClip = activeClips[0] || null;
    const dur = primaryClip?.duration || 0;
    const t = primaryClip?.time || 0;
    const stack = activeState
      ? [{
          state: activeState,
          type: 'replay',
          weight: 1.0,
          time: t,
          duration: dur,
          playRate: this.speed,
          marker: null,
          normalizedTime: dur > 1e-5 ? t / dur : 0,
          fadingOut: false,
        }]
      : [];

    return {
      ...base,
      frame: frame.frameIndex,
      paused: !this.playing,
      activeState,
      gpuBaseCount: obj.baseCount,
      stack,
      activeClips,
      fullBodyMontage: null,
      activeLayer: obj.layerClip
        ? {
            clip: obj.layerClip.label || 'layer',
            weight: obj.layerWeight || 0,
            time: obj.layerTime || 0,
          }
        : null,
      params,
    };
  }

  dispose() {
    this.playing = false;
    if (this._retainedClips.size > 0) {
      const res = this.scene?.resources;
      for (const clip of this._retainedClips) {
        res?.releaseAnimationClip?.(clip);
      }
      this._retainedClips.clear();
    }
  }
}
