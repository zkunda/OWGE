/**
 * AnimationPlayer：面向 glTF/GLB 骨骼资产的轻量级动画采样与蒙皮矩阵驱动器。
 *
 * 设计要点：
 * - 支持多 Mesh 共享单套骨架（一个角色实例仅分配 1 份 skinOffset 槽位、每帧计算 1 次 FK + IBM）
 * - 支持千级动作资产的按需延迟解码（lazyAnimations）与每骨架共享的编译通道缓存
 * - 使用单调游标（channelCursors）加速顺序时间轴关键帧查找，热路径零 GC 分配
 */

import { INVALID_ID } from './LevelPageAllocator.js';

const PATH_TRANSLATION = 0;
const PATH_ROTATION = 1;
const PATH_SCALE = 2;

const INTERP_LINEAR = 0;
const INTERP_STEP = 1;
const INTERP_CUBICSPLINE = 2;

function findKeyframeIndex(times, t, cursor) {
  const n = times.length;
  if (n <= 1 || t <= times[0]) return 0;
  if (t >= times[n - 1]) return n - 1;

  if (cursor < n - 1 && times[cursor] <= t && t < times[cursor + 1]) {
    return cursor;
  }
  if (cursor + 1 < n - 1 && times[cursor + 1] <= t && t < times[cursor + 2]) {
    return cursor + 1;
  }

  let lo = 0;
  let hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1;
    if (times[mid] <= t) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return lo;
}

function slerpWrite(out, outOff, values, off0, off1, alpha) {
  let ax = values[off0 + 0];
  let ay = values[off0 + 1];
  let az = values[off0 + 2];
  let aw = values[off0 + 3];

  let bx = values[off1 + 0];
  let by = values[off1 + 1];
  let bz = values[off1 + 2];
  let bw = values[off1 + 3];

  let dot = ax * bx + ay * by + az * bz + aw * bw;
  if (dot < 0) {
    dot = -dot;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }

  let s0, s1;
  if (dot > 0.9995) {
    s0 = 1.0 - alpha;
    s1 = alpha;
  } else {
    const omega = Math.acos(Math.min(1.0, dot));
    const invSin = 1.0 / Math.sin(omega);
    s0 = Math.sin((1.0 - alpha) * omega) * invSin;
    s1 = Math.sin(alpha * omega) * invSin;
  }

  const rx = s0 * ax + s1 * bx;
  const ry = s0 * ay + s1 * by;
  const rz = s0 * az + s1 * bz;
  const rw = s0 * aw + s1 * bw;
  const invLen = 1.0 / (Math.hypot(rx, ry, rz, rw) || 1.0);

  out[outOff + 0] = rx * invLen;
  out[outOff + 1] = ry * invLen;
  out[outOff + 2] = rz * invLen;
  out[outOff + 3] = rw * invLen;
}

function mulMat4Slice(out, outOff, a, aOff, b, bOff) {
  const a00 = a[aOff + 0],  a01 = a[aOff + 1],  a02 = a[aOff + 2],  a03 = a[aOff + 3];
  const a10 = a[aOff + 4],  a11 = a[aOff + 5],  a12 = a[aOff + 6],  a13 = a[aOff + 7];
  const a20 = a[aOff + 8],  a21 = a[aOff + 9],  a22 = a[aOff + 10], a23 = a[aOff + 11];
  const a30 = a[aOff + 12], a31 = a[aOff + 13], a32 = a[aOff + 14], a33 = a[aOff + 15];

  let b0 = b[bOff + 0], b1 = b[bOff + 1], b2 = b[bOff + 2], b3 = b[bOff + 3];
  out[outOff + 0] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
  out[outOff + 1] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
  out[outOff + 2] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
  out[outOff + 3] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;

  b0 = b[bOff + 4]; b1 = b[bOff + 5]; b2 = b[bOff + 6]; b3 = b[bOff + 7];
  out[outOff + 4] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
  out[outOff + 5] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
  out[outOff + 6] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
  out[outOff + 7] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;

  b0 = b[bOff + 8]; b1 = b[bOff + 9]; b2 = b[bOff + 10]; b3 = b[bOff + 11];
  out[outOff + 8]  = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
  out[outOff + 9]  = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
  out[outOff + 10] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
  out[outOff + 11] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;

  b0 = b[bOff + 12]; b1 = b[bOff + 13]; b2 = b[bOff + 14]; b3 = b[bOff + 15];
  out[outOff + 12] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
  out[outOff + 13] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
  out[outOff + 14] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
  out[outOff + 15] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;
}

export class AnimationPlayer {
  /**
   * @param {import('./Scene.js').Scene} scene
   * @param {object} options
   */
  constructor(scene, {
    skeleton,
    animations = [],
    decodeAnimation = null,
    skinOffset = INVALID_ID,
    alignedBoneCount = 0,
    rootNodeId = INVALID_ID,
    meshNodeIds = [],
    ownsSkinSlot = false,
  }) {
    this.scene = scene;
    this.skeleton = skeleton;
    this.animations = animations;
    this.decodeAnimation = decodeAnimation;
    this.boneCount = skeleton.boneCount;
    this.skinOffset = skinOffset;
    this.alignedBoneCount = alignedBoneCount;
    this.rootNodeId = rootNodeId;
    this.meshNodeIds = meshNodeIds;
    this.ownsSkinSlot = ownsSkinSlot;

    this.localPos = new Float32Array(this.boneCount * 3);
    this.localRot = new Float32Array(this.boneCount * 4);
    this.localScale = new Float32Array(this.boneCount * 3);
    this.globalMatrices = new Float32Array(this.boneCount * 16);
    this.skinMatrices = new Float32Array(this.boneCount * 16);
    this._tmpLocalMat = new Float32Array(16);

    this._animNameToIndex = new Map();
    for (let i = 0; i < animations.length; i++) {
      const name = animations[i]?.name;
      if (name && !this._animNameToIndex.has(name)) {
        this._animNameToIndex.set(name, i);
      }
    }

    this.currentClipIndex = -1;
    this.currentClip = null;
    this._cursors = new Uint32Array(0);
    this.time = 0;
    this.speed = 1.0;
    this.loop = true;
    this.playing = true;
    this.disposed = false;

    this.resetToRestPose();
  }

  /**
   * 将 ResourceManager.loadGLB() 返回的资产实例化到场景中（共享骨架槽位与动画驱动）
   */
  static instantiateGLB(scene, glbAsset, {
    pos = [0, 0, 0],
    rot = [0, 0, 0, 1],
    scale = [1, 1, 1],
    animIndex = 0,
    time = 0,
    speed = 1.0,
    loop = true,
    castShadow = true,
    fallbackMaterial = null,
  } = {}) {
    const skeleton = glbAsset.skeletons?.[0] || null;
    if (!skeleton) {
      throw new Error(`[AnimationPlayer] GLB "${glbAsset.path}" has no skin/skeleton.`);
    }

    scene.resources?.retainSkeleton?.(skeleton);
    const slot = scene.allocSkinSlot(skeleton.boneCount);
    const validMeshes = (glbAsset.meshes || []).filter((m) => m && (m.mesh || (m.primitives && m.primitives.length > 0)));

    let rootNodeId = INVALID_ID;
    const meshNodeIds = [];

    const resolveMeshMaterials = (meshDef) => {
      if (Array.isArray(meshDef.materials) && meshDef.materials.length > 0) {
        return meshDef.materials.map((m) => m || fallbackMaterial).filter(Boolean);
      }
      return (meshDef.primitives || [])
        .map((p) => p.material || fallbackMaterial)
        .filter(Boolean);
    };

    if (validMeshes.length === 1 && validMeshes[0].mesh) {
      // 原生 SubMesh 单 SceneNode 路径：整模型只占 1 个节点，整体视锥裁剪后批量发射全部 SubMesh 桶
      const meshDef = validMeshes[0];
      const mats = resolveMeshMaterials(meshDef);
      if (mats.length > 0) {
        rootNodeId = scene.createMeshNode({
          mesh: meshDef.mesh,
          materials: mats,
          pos,
          rot,
          scale,
          castShadow,
          skinOffset: meshDef.mesh.isSkinned ? slot.offset : INVALID_ID,
        });
      }
    } else {
      rootNodeId = scene.createNode({ pos, rot, scale });
      for (const meshDef of validMeshes) {
        if (meshDef.mesh) {
          const mats = resolveMeshMaterials(meshDef);
          if (mats.length === 0) continue;
          const nodeId = scene.createMeshNode({
            mesh: meshDef.mesh,
            materials: mats,
            parentId: rootNodeId,
            castShadow,
            skinOffset: meshDef.mesh.isSkinned ? slot.offset : INVALID_ID,
          });
          meshNodeIds.push(nodeId);
        } else {
          for (const prim of meshDef.primitives || []) {
            const material = prim.material || fallbackMaterial;
            if (!material) continue;
            const nodeId = scene.createMeshNode({
              mesh: prim.mesh,
              material,
              parentId: rootNodeId,
              castShadow,
              skinOffset: prim.mesh.isSkinned ? slot.offset : INVALID_ID,
            });
            meshNodeIds.push(nodeId);
          }
        }
      }
    }

    const player = new AnimationPlayer(scene, {
      skeleton,
      animations: glbAsset.animations || [],
      decodeAnimation: glbAsset.decodeAnimation || null,
      skinOffset: slot.offset,
      alignedBoneCount: slot.alignedCount,
      rootNodeId,
      meshNodeIds,
      ownsSkinSlot: true,
    });

    if (player.animations.length > 0 && animIndex >= 0) {
      player.setClip(animIndex, { time, speed, loop });
    }
    player.update(0);
    return player;
  }

  resetToRestPose() {
    this.localPos.set(this.skeleton.restPos);
    this.localRot.set(this.skeleton.restRot);
    this.localScale.set(this.skeleton.restScale);
  }

  _compileClip(animIndex) {
    const skel = this.skeleton;
    if (!skel._compiledClipCache) {
      skel._compiledClipCache = new Map();
    }
    const cached = skel._compiledClipCache.get(animIndex);
    if (cached) return cached;

    let anim = this.animations[animIndex];
    if (!anim) return null;
    if (anim.lazy || !anim.channels) {
      if (typeof anim.decode === 'function') {
        anim = anim.decode();
      } else if (typeof this.decodeAnimation === 'function') {
        anim = this.decodeAnimation(animIndex);
      }
      if (!anim || !anim.channels) return null;
      this.animations[animIndex] = anim;
    }

    const nodeToJoint = skel.nodeToJoint;
    const compiledChannels = [];
    for (const ch of anim.channels) {
      const boneIndex = nodeToJoint ? nodeToJoint.get(ch.targetNode) : undefined;
      if (boneIndex === undefined) continue;

      let pathCode = -1;
      if (ch.path === 'translation') pathCode = PATH_TRANSLATION;
      else if (ch.path === 'rotation') pathCode = PATH_ROTATION;
      else if (ch.path === 'scale') pathCode = PATH_SCALE;
      else continue;

      let interpCode = INTERP_LINEAR;
      if (ch.interpolation === 'STEP') interpCode = INTERP_STEP;
      else if (ch.interpolation === 'CUBICSPLINE') interpCode = INTERP_CUBICSPLINE;

      if (!ch.times || ch.times.length === 0) continue;

      compiledChannels.push({
        boneIndex,
        pathCode,
        interpCode,
        times: ch.times,
        values: ch.values,
      });
    }

    const compiled = {
      index: animIndex,
      name: anim.name || `anim_${animIndex}`,
      duration: anim.duration > 0 ? anim.duration : 0,
      channels: compiledChannels,
    };
    skel._compiledClipCache.set(animIndex, compiled);
    return compiled;
  }

  /**
   * @param {number | string} animIndexOrName
   * @param {{ time?: number, speed?: number, loop?: boolean }} [options]
   */
  setClip(animIndexOrName, { time = 0, speed, loop } = {}) {
    if (this.disposed || this.animations.length === 0) return null;
    let idx = typeof animIndexOrName === 'number'
      ? animIndexOrName
      : this._animNameToIndex.get(animIndexOrName);

    if (idx === undefined || idx < 0) idx = 0;
    idx = idx % this.animations.length;

    const compiled = this._compileClip(idx);
    if (!compiled) return null;

    this.currentClipIndex = idx;
    this.currentClip = compiled;
    if (this._cursors.length !== compiled.channels.length) {
      this._cursors = new Uint32Array(compiled.channels.length);
    } else {
      this._cursors.fill(0);
    }

    this.time = time;
    if (speed !== undefined) this.speed = speed;
    if (loop !== undefined) this.loop = loop;
    return compiled;
  }

  sample(timeSec) {
    this.resetToRestPose();
    const clip = this.currentClip;
    if (!clip || clip.channels.length === 0) return;

    const duration = clip.duration;
    let t = timeSec;
    if (duration > 0) {
      if (this.loop) {
        t = ((t % duration) + duration) % duration;
      } else {
        t = Math.max(0, Math.min(duration, t));
      }
    } else {
      t = 0;
    }

    const channels = clip.channels;
    const cursors = this._cursors;
    const lPos = this.localPos;
    const lRot = this.localRot;
    const lScale = this.localScale;

    for (let i = 0; i < channels.length; i++) {
      const ch = channels[i];
      const times = ch.times;
      const values = ch.values;
      const n = times.length;
      const stride = ch.pathCode === PATH_ROTATION ? 4 : 3;
      const outOff = ch.boneIndex * stride;

      if (n === 1 || t <= times[0]) {
        const srcOff = ch.interpCode === INTERP_CUBICSPLINE ? stride : 0;
        if (ch.pathCode === PATH_ROTATION) {
          lRot[outOff + 0] = values[srcOff + 0];
          lRot[outOff + 1] = values[srcOff + 1];
          lRot[outOff + 2] = values[srcOff + 2];
          lRot[outOff + 3] = values[srcOff + 3];
        } else {
          const target = ch.pathCode === PATH_TRANSLATION ? lPos : lScale;
          target[outOff + 0] = values[srcOff + 0];
          target[outOff + 1] = values[srcOff + 1];
          target[outOff + 2] = values[srcOff + 2];
        }
        cursors[i] = 0;
        continue;
      }

      if (t >= times[n - 1]) {
        const lastIdx = n - 1;
        const srcOff = ch.interpCode === INTERP_CUBICSPLINE
          ? (lastIdx * 3 + 1) * stride
          : lastIdx * stride;
        if (ch.pathCode === PATH_ROTATION) {
          lRot[outOff + 0] = values[srcOff + 0];
          lRot[outOff + 1] = values[srcOff + 1];
          lRot[outOff + 2] = values[srcOff + 2];
          lRot[outOff + 3] = values[srcOff + 3];
        } else {
          const target = ch.pathCode === PATH_TRANSLATION ? lPos : lScale;
          target[outOff + 0] = values[srcOff + 0];
          target[outOff + 1] = values[srcOff + 1];
          target[outOff + 2] = values[srcOff + 2];
        }
        cursors[i] = n - 2;
        continue;
      }

      const k0 = findKeyframeIndex(times, t, cursors[i]);
      cursors[i] = k0;
      const k1 = Math.min(k0 + 1, n - 1);

      if (ch.interpCode === INTERP_STEP || k0 === k1) {
        const srcOff = k0 * stride;
        if (ch.pathCode === PATH_ROTATION) {
          lRot[outOff + 0] = values[srcOff + 0];
          lRot[outOff + 1] = values[srcOff + 1];
          lRot[outOff + 2] = values[srcOff + 2];
          lRot[outOff + 3] = values[srcOff + 3];
        } else {
          const target = ch.pathCode === PATH_TRANSLATION ? lPos : lScale;
          target[outOff + 0] = values[srcOff + 0];
          target[outOff + 1] = values[srcOff + 1];
          target[outOff + 2] = values[srcOff + 2];
        }
        continue;
      }

      const dt = times[k1] - times[k0];
      const u = dt > 1e-8 ? (t - times[k0]) / dt : 0;

      if (ch.interpCode === INTERP_CUBICSPLINE) {
        const u2 = u * u;
        const u3 = u2 * u;
        const h00 = 2 * u3 - 3 * u2 + 1;
        const h10 = u3 - 2 * u2 + u;
        const h01 = -2 * u3 + 3 * u2;
        const h11 = u3 - u2;
        const p0Off = (k0 * 3 + 1) * stride;
        const b0Off = (k0 * 3 + 2) * stride;
        const a1Off = (k1 * 3 + 0) * stride;
        const p1Off = (k1 * 3 + 1) * stride;

        if (ch.pathCode === PATH_ROTATION) {
          const x = h00 * values[p0Off + 0] + h10 * dt * values[b0Off + 0] + h01 * values[p1Off + 0] + h11 * dt * values[a1Off + 0];
          const y = h00 * values[p0Off + 1] + h10 * dt * values[b0Off + 1] + h01 * values[p1Off + 1] + h11 * dt * values[a1Off + 1];
          const z = h00 * values[p0Off + 2] + h10 * dt * values[b0Off + 2] + h01 * values[p1Off + 2] + h11 * dt * values[a1Off + 2];
          const w = h00 * values[p0Off + 3] + h10 * dt * values[b0Off + 3] + h01 * values[p1Off + 3] + h11 * dt * values[a1Off + 3];
          const invLen = 1.0 / (Math.hypot(x, y, z, w) || 1.0);
          lRot[outOff + 0] = x * invLen;
          lRot[outOff + 1] = y * invLen;
          lRot[outOff + 2] = z * invLen;
          lRot[outOff + 3] = w * invLen;
        } else {
          const target = ch.pathCode === PATH_TRANSLATION ? lPos : lScale;
          for (let c = 0; c < 3; c++) {
            target[outOff + c] =
              h00 * values[p0Off + c] +
              h10 * dt * values[b0Off + c] +
              h01 * values[p1Off + c] +
              h11 * dt * values[a1Off + c];
          }
        }
        continue;
      }

      // LINEAR
      const off0 = k0 * stride;
      const off1 = k1 * stride;
      if (ch.pathCode === PATH_ROTATION) {
        slerpWrite(lRot, outOff, values, off0, off1, u);
      } else {
        const target = ch.pathCode === PATH_TRANSLATION ? lPos : lScale;
        target[outOff + 0] = values[off0 + 0] + (values[off1 + 0] - values[off0 + 0]) * u;
        target[outOff + 1] = values[off0 + 1] + (values[off1 + 1] - values[off0 + 1]) * u;
        target[outOff + 2] = values[off0 + 2] + (values[off1 + 2] - values[off0 + 2]) * u;
      }
    }
  }

  updateSkinMatrices() {
    if (this.disposed) return;

    const parents = this.skeleton.parentIndices;
    const ibms = this.skeleton.inverseBindMatrices;
    const lPos = this.localPos;
    const lRot = this.localRot;
    const lScale = this.localScale;
    const globals = this.globalMatrices;
    const skins = this.skinMatrices;
    const lm = this._tmpLocalMat;

    for (let b = 0; b < this.boneCount; b++) {
      const pOff = b * 3;
      const rOff = b * 4;
      const mOff = b * 16;

      const x = lRot[rOff + 0], y = lRot[rOff + 1], z = lRot[rOff + 2], w = lRot[rOff + 3];
      const x2 = x + x, y2 = y + y, z2 = z + z;
      const xx = x * x2, xy = x * y2, xz = x * z2;
      const yy = y * y2, yz = y * z2, zz = z * z2;
      const wx = w * x2, wy = w * y2, wz = w * z2;
      const sx = lScale[pOff + 0], sy = lScale[pOff + 1], sz = lScale[pOff + 2];

      lm[0] = (1 - (yy + zz)) * sx;
      lm[1] = (xy + wz) * sx;
      lm[2] = (xz - wy) * sx;
      lm[3] = 0;
      lm[4] = (xy - wz) * sy;
      lm[5] = (1 - (xx + zz)) * sy;
      lm[6] = (yz + wx) * sy;
      lm[7] = 0;
      lm[8] = (xz + wy) * sz;
      lm[9] = (yz - wx) * sz;
      lm[10] = (1 - (xx + yy)) * sz;
      lm[11] = 0;
      lm[12] = lPos[pOff + 0];
      lm[13] = lPos[pOff + 1];
      lm[14] = lPos[pOff + 2];
      lm[15] = 1;

      const parent = parents[b];
      if (parent !== INVALID_ID && parent < b) {
        mulMat4Slice(globals, mOff, globals, parent * 16, lm, 0);
      } else {
        globals.set(lm, mOff);
      }

      if (ibms) {
        mulMat4Slice(skins, mOff, globals, mOff, ibms, mOff);
      } else {
        skins.set(globals.subarray(mOff, mOff + 16), mOff);
      }
    }

    if (this.skinOffset !== INVALID_ID) {
      this.scene.writeBoneMatrices(this.skinOffset, skins, this.boneCount);
    }
  }

  update(deltaSec) {
    if (this.disposed) return;
    if (this.playing && deltaSec !== 0) {
      this.time += deltaSec * this.speed;
    }
    this.sample(this.time);
    this.updateSkinMatrices();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const nodeId of this.meshNodeIds) {
      this.scene.destroyNode(nodeId);
    }
    this.meshNodeIds.length = 0;
    if (this.rootNodeId !== INVALID_ID) {
      this.scene.destroyNode(this.rootNodeId);
      this.rootNodeId = INVALID_ID;
    }
    if (this.ownsSkinSlot && this.skinOffset !== INVALID_ID) {
      this.scene.freeSkinSlot(this.skinOffset, this.alignedBoneCount);
      this.skinOffset = INVALID_ID;
    }
    if (this.skeleton && this.scene.resources) {
      this.scene.resources.releaseSkeleton?.(this.skeleton);
    }
  }
}
