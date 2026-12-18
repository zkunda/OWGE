/**
 * FootSyncDetector：基于骨骼局部链 FK 的左右脚触地相位自动检测器。
 * 仅对左右脚骨骼的祖先链（通常 4~6 根骨头）执行逐帧 FK，毫秒级找出 `foot_l` / `foot_r` 触地最低点。
 */

function sampleChannelVec3(ch, t, out) {
  const times = ch.times;
  const vals = ch.values;
  const n = times.length;
  if (n === 0) return;
  if (n === 1 || t <= times[0]) {
    const off = ch.interp === 'CUBICSPLINE' ? 3 : 0;
    out[0] = vals[off]; out[1] = vals[off + 1]; out[2] = vals[off + 2];
    return;
  }
  if (t >= times[n - 1]) {
    const base = ch.interp === 'CUBICSPLINE' ? (n - 1) * 9 + 3 : (n - 1) * 3;
    out[0] = vals[base]; out[1] = vals[base + 1]; out[2] = vals[base + 2];
    return;
  }
  let lo = 0;
  let hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid;
    else hi = mid;
  }
  const span = Math.max(1e-6, times[hi] - times[lo]);
  const a = ch.interp === 'STEP' ? 0 : (t - times[lo]) / span;
  const b0 = ch.interp === 'CUBICSPLINE' ? lo * 9 + 3 : lo * 3;
  const b1 = ch.interp === 'CUBICSPLINE' ? hi * 9 + 3 : hi * 3;
  out[0] = vals[b0] + (vals[b1] - vals[b0]) * a;
  out[1] = vals[b0 + 1] + (vals[b1 + 1] - vals[b0 + 1]) * a;
  out[2] = vals[b0 + 2] + (vals[b1 + 2] - vals[b0 + 2]) * a;
}

function sampleChannelQuat(ch, t, out) {
  const times = ch.times;
  const vals = ch.values;
  const n = times.length;
  if (n === 0) return;
  if (n === 1 || t <= times[0]) {
    const off = ch.interp === 'CUBICSPLINE' ? 4 : 0;
    out[0] = vals[off]; out[1] = vals[off + 1]; out[2] = vals[off + 2]; out[3] = vals[off + 3];
    return;
  }
  if (t >= times[n - 1]) {
    const base = ch.interp === 'CUBICSPLINE' ? (n - 1) * 12 + 4 : (n - 1) * 4;
    out[0] = vals[base]; out[1] = vals[base + 1]; out[2] = vals[base + 2]; out[3] = vals[base + 3];
    return;
  }
  let lo = 0;
  let hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid;
    else hi = mid;
  }
  const span = Math.max(1e-6, times[hi] - times[lo]);
  const a = ch.interp === 'STEP' ? 0 : (t - times[lo]) / span;
  const b0 = ch.interp === 'CUBICSPLINE' ? lo * 12 + 4 : lo * 4;
  const b1 = ch.interp === 'CUBICSPLINE' ? hi * 12 + 4 : hi * 4;
  let bx = vals[b1], by = vals[b1 + 1], bz = vals[b1 + 2], bw = vals[b1 + 3];
  const dot = vals[b0] * bx + vals[b0 + 1] * by + vals[b0 + 2] * bz + vals[b0 + 3] * bw;
  if (dot < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; }
  const rx = vals[b0] + (bx - vals[b0]) * a;
  const ry = vals[b0 + 1] + (by - vals[b0 + 1]) * a;
  const rz = vals[b0 + 2] + (bz - vals[b0 + 2]) * a;
  const rw = vals[b0 + 3] + (bw - vals[b0 + 3]) * a;
  const inv = 1.0 / (Math.hypot(rx, ry, rz, rw) || 1.0);
  out[0] = rx * inv; out[1] = ry * inv; out[2] = rz * inv; out[3] = rw * inv;
}

function rotateVec3(out, q, vx, vy, vz) {
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  out[0] = vx + qw * tx + (qy * tz - qz * ty);
  out[1] = vy + qw * ty + (qz * tx - qx * tz);
  out[2] = vz + qw * tz + (qx * ty - qy * tx);
}

function mulQuat(out, a, b) {
  const ax = a[0], ay = a[1], az = a[2], aw = a[3];
  const bx = b[0], by = b[1], bz = b[2], bw = b[3];
  out[0] = aw * bx + ax * bw + ay * bz - az * by;
  out[1] = aw * by - ax * bz + ay * bw + az * bx;
  out[2] = aw * bz + ax * by - ay * bx + az * bw;
  out[3] = aw * bw - ax * bx - ay * by - az * bz;
}

export function guessFootBones(skeleton) {
  const names = skeleton?.jointNames || [];
  const scoreBone = (name, side) => {
    const low = String(name || '').toLowerCase();
    if (low.startsWith('ph_') || low.includes('assist') || low.includes('support') || low.includes('pred')) {
      return -1;
    }
    const isL = side === 'L';
    const sideMatch = isL
      ? (/(^|[_\-.])l($|[_\-.])/.test(low) || low.includes('left'))
      : (/(^|[_\-.])r($|[_\-.])/.test(low) || low.includes('right'));
    if (!sideMatch) return -1;
    if (low.includes('toe')) return 100;
    if (low.includes('foot')) return 90;
    if (low.includes('ankle')) return 80;
    return -1;
  };

  let bestL = -1, bestLScore = -1;
  let bestR = -1, bestRScore = -1;
  for (let i = 0; i < names.length; i++) {
    const sL = scoreBone(names[i], 'L');
    if (sL > bestLScore) { bestLScore = sL; bestL = i; }
    const sR = scoreBone(names[i], 'R');
    if (sR > bestRScore) { bestRScore = sR; bestR = i; }
  }
  return { leftIndex: bestL, rightIndex: bestR };
}

function buildBoneChain(parentIndices, boneIdx) {
  const chain = [];
  let cur = boneIdx;
  let guard = 0;
  while (cur >= 0 && cur < parentIndices.length && guard++ < 256) {
    chain.push(cur);
    cur = parentIndices[cur];
  }
  chain.reverse();
  return chain;
}

/**
 * 自动检测动画中左右脚触地瞬间，返回 `[{ at, name: 'foot_l' | 'foot_r' }]`（归一化 `[0, 1)`）。
 */
export function detectFootSyncMarkers(skeleton, glbAnim, {
  sourceNodes = null,
  sampleRate = 60,
  leftBone = null,
  rightBone = null,
} = {}) {
  if (!skeleton || !glbAnim) return [];
  const anim = (glbAnim.lazy && typeof glbAnim.decode === 'function') ? glbAnim.decode() : glbAnim;
  const duration = anim?.duration || 0;
  if (!(duration > 1e-4)) return [];

  const guessed = guessFootBones(skeleton);
  const resolveIdx = (spec, fallback) => {
    if (typeof spec === 'number' && spec >= 0 && spec < skeleton.boneCount) return spec;
    if (typeof spec === 'string' && skeleton.jointNameMap?.has(spec)) return skeleton.jointNameMap.get(spec);
    return fallback;
  };
  const leftIdx = resolveIdx(leftBone, guessed.leftIndex);
  const rightIdx = resolveIdx(rightBone, guessed.rightIndex);
  if (leftIdx < 0 && rightIdx < 0) return [];

  const chainL = leftIdx >= 0 ? buildBoneChain(skeleton.parentIndices, leftIdx) : [];
  const chainR = rightIdx >= 0 ? buildBoneChain(skeleton.parentIndices, rightIdx) : [];
  const neededBones = new Set([...chainL, ...chainR]);

  const extNodes = sourceNodes ?? glbAnim._sourceNodes ?? null;
  const chByBone = new Map();
  for (const ch of anim.channels || []) {
    let boneIdx;
    if (extNodes && skeleton.jointNameMap) {
      const nName = extNodes[ch.targetNode]?.name;
      if (nName) boneIdx = skeleton.jointNameMap.get(nName);
    } else if (skeleton.nodeToJoint) {
      boneIdx = skeleton.nodeToJoint.get(ch.targetNode);
    }
    if (boneIdx === undefined || !neededBones.has(boneIdx)) continue;
    let entry = chByBone.get(boneIdx);
    if (!entry) { entry = {}; chByBone.set(boneIdx, entry); }
    entry[ch.path] = {
      times: ch.times,
      values: ch.values,
      interp: ch.interpolation || 'LINEAR',
    };
  }

  const samples = Math.max(16, Math.ceil(duration * sampleRate));
  const locP = new Float32Array(3);
  const locR = new Float32Array(4);
  const locS = new Float32Array(3);
  const rotP = new Float32Array(3);
  const tmpQ = new Float32Array(4);

  const evalChainY = (chain, t) => {
    let wx = 0, wy = 0, wz = 0;
    const wq = [0, 0, 0, 1];
    let wsx = 1, wsy = 1, wsz = 1;
    for (let i = 0; i < chain.length; i++) {
      const b = chain[i];
      locP[0] = skeleton.restPos[b * 3];
      locP[1] = skeleton.restPos[b * 3 + 1];
      locP[2] = skeleton.restPos[b * 3 + 2];
      locR[0] = skeleton.restRot[b * 4];
      locR[1] = skeleton.restRot[b * 4 + 1];
      locR[2] = skeleton.restRot[b * 4 + 2];
      locR[3] = skeleton.restRot[b * 4 + 3];
      locS[0] = skeleton.restScale[b * 3];
      locS[1] = skeleton.restScale[b * 3 + 1];
      locS[2] = skeleton.restScale[b * 3 + 2];

      const bCh = chByBone.get(b);
      if (bCh?.translation) sampleChannelVec3(bCh.translation, t, locP);
      if (bCh?.rotation) sampleChannelQuat(bCh.rotation, t, locR);
      if (bCh?.scale) sampleChannelVec3(bCh.scale, t, locS);

      rotateVec3(rotP, wq, locP[0] * wsx, locP[1] * wsy, locP[2] * wsz);
      wx += rotP[0]; wy += rotP[1]; wz += rotP[2];
      mulQuat(tmpQ, wq, locR);
      wq[0] = tmpQ[0]; wq[1] = tmpQ[1]; wq[2] = tmpQ[2]; wq[3] = tmpQ[3];
      wsx *= locS[0]; wsy *= locS[1]; wsz *= locS[2];
    }
    return wy;
  };

  const findContactNorm = (chain) => {
    if (chain.length === 0) return null;
    let bestF = 0;
    let bestY = Infinity;
    for (let f = 0; f < samples; f++) {
      const t = (f / samples) * duration;
      const y = evalChainY(chain, t);
      if (y < bestY) {
        bestY = y;
        bestF = f;
      }
    }
    return Number((bestF / samples).toFixed(4));
  };

  const result = [];
  const atL = findContactNorm(chainL);
  if (atL !== null) result.push({ at: atL, name: 'foot_l' });
  const atR = findContactNorm(chainR);
  if (atR !== null) result.push({ at: atR, name: 'foot_r' });
  result.sort((a, b) => a.at - b.at);
  return result;
}
