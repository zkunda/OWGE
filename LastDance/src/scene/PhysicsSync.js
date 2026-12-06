/**
 * PhysicsSync（可选碰撞/物理胶水模块）：
 * - 不对 Crashcat 做任何二次封装，业务代码直接 import 并使用 `../../../shared/thirdparty/crashcat.js` 的原生 API 与对象。
 * - 本文件仅处理 Crashcat 无法感知的引擎衔接工作：
 *   1. `nodeId ↔ RigidBody / KCC` 双向索引映射（方便 castRay / 碰撞回调快速反查 SceneNode）
 *   2. CPU 端按 `scene.allocator.parentOf` 轻量级联计算节点世界变换（绝不触发 GPU 回读）
 *   3. `Scene` 与 Crashcat `World` 之间的增量变换同步（静止/休眠刚体不触发 `NodePatch` 上传）
 *   4. 将 `GLBParser` / `ResourceManager` 网格顶点索引提取为 `crashcat.triangleMesh.create()` 所需格式
 *
 * 模块完全可选：`Scene.js` 不依赖本文件，未主动 import 时 0 字节加载、0 每帧开销。
 */

import { INVALID_ID } from './LevelPageAllocator.js';
import { MotionType, rigidBody } from '../../../shared/thirdparty/crashcat.js';

const SYNC_EPS_SQ = 1e-10;

// 复用临时缓冲，避免热路径每帧产生临时数组
const _tmpPos = new Float32Array(3);
const _tmpRot = new Float32Array(4);
const _tmpScale = new Float32Array(3);
const _chain = [];

function quatMul(out, a, b) {
  const ax = a[0], ay = a[1], az = a[2], aw = a[3];
  const bx = b[0], by = b[1], bz = b[2], bw = b[3];
  out[0] = aw * bx + ax * bw + ay * bz - az * by;
  out[1] = aw * by - ax * bz + ay * bw + az * bx;
  out[2] = aw * bz + ax * by - ay * bx + az * bw;
  out[3] = aw * bw - ax * bx - ay * by - az * bz;
}

function quatRotateVec3(out, q, v) {
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  const vx = v[0], vy = v[1], vz = v[2];
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  out[0] = vx + qw * tx + (qy * tz - qz * ty);
  out[1] = vy + qw * ty + (qz * tx - qx * tz);
  out[2] = vz + qw * tz + (qx * ty - qy * tx);
}

/**
 * 纯 CPU 端计算 SceneNode 的世界空间 TRS（沿 `allocator.parentOf` 链向上级联，零 GPU 回读）。
 * 根节点走 O(1) 快速路径。
 *
 * @param {import('./Scene.js').Scene} scene
 * @param {number} nodeId
 * @param {Float32Array | number[]} [outPos]
 * @param {Float32Array | number[]} [outRot]
 * @param {Float32Array | number[]} [outScale]
 * @returns {{ pos: Float32Array | number[], rot: Float32Array | number[], scale: Float32Array | number[] }}
 */
export function computeNodeWorldTransform(
  scene,
  nodeId,
  outPos = new Float32Array(3),
  outRot = new Float32Array(4),
  outScale = new Float32Array(3)
) {
  const parentOf = scene.allocator.parentOf;
  const p0 = nodeId * 3;
  const r0 = nodeId * 4;

  // 根节点快速路径
  if (parentOf[nodeId] === INVALID_ID) {
    outPos[0] = scene.localPos[p0];
    outPos[1] = scene.localPos[p0 + 1];
    outPos[2] = scene.localPos[p0 + 2];

    outRot[0] = scene.localRot[r0];
    outRot[1] = scene.localRot[r0 + 1];
    outRot[2] = scene.localRot[r0 + 2];
    outRot[3] = scene.localRot[r0 + 3];

    outScale[0] = scene.localScale[p0];
    outScale[1] = scene.localScale[p0 + 1];
    outScale[2] = scene.localScale[p0 + 2];
    return { pos: outPos, rot: outRot, scale: outScale };
  }

  // 收集从 root -> nodeId 的祖先链
  _chain.length = 0;
  let cur = nodeId;
  while (cur !== INVALID_ID) {
    _chain.push(cur);
    cur = parentOf[cur];
  }

  const root = _chain[_chain.length - 1];
  const rp = root * 3;
  const rr = root * 4;
  outPos[0] = scene.localPos[rp];
  outPos[1] = scene.localPos[rp + 1];
  outPos[2] = scene.localPos[rp + 2];
  outRot[0] = scene.localRot[rr];
  outRot[1] = scene.localRot[rr + 1];
  outRot[2] = scene.localRot[rr + 2];
  outRot[3] = scene.localRot[rr + 3];
  outScale[0] = scene.localScale[rp];
  outScale[1] = scene.localScale[rp + 1];
  outScale[2] = scene.localScale[rp + 2];

  const scaledLocal = _tmpPos;
  const childRot = _tmpRot;
  for (let i = _chain.length - 2; i >= 0; i--) {
    const id = _chain[i];
    const lp = id * 3;
    const lr = id * 4;

    // pos = parentPos + parentRot * (parentScale * localPos)
    scaledLocal[0] = scene.localPos[lp] * outScale[0];
    scaledLocal[1] = scene.localPos[lp + 1] * outScale[1];
    scaledLocal[2] = scene.localPos[lp + 2] * outScale[2];
    quatRotateVec3(scaledLocal, outRot, scaledLocal);
    outPos[0] += scaledLocal[0];
    outPos[1] += scaledLocal[1];
    outPos[2] += scaledLocal[2];

    // rot = parentRot * localRot
    childRot[0] = scene.localRot[lr];
    childRot[1] = scene.localRot[lr + 1];
    childRot[2] = scene.localRot[lr + 2];
    childRot[3] = scene.localRot[lr + 3];
    quatMul(outRot, outRot, childRot);

    // scale = parentScale * localScale
    outScale[0] *= scene.localScale[lp];
    outScale[1] *= scene.localScale[lp + 1];
    outScale[2] *= scene.localScale[lp + 2];
  }

  return { pos: outPos, rot: outRot, scale: outScale };
}

/**
 * 从 LastDance 网格数据（`GLBParser` 的 `meshes` 数组、`createBoxMesh`/`createSphereMesh` 返回值，
 * 或单个 `{ positions, indices }`）提取 `crashcat.triangleMesh.create()` 所需的平面数组。
 *
 * @param {{ positions: ArrayLike<number>, indices: ArrayLike<number> } | Array<{ positions: ArrayLike<number>, indices: ArrayLike<number> }>} meshOrPrimitives
 * @param {{ scale?: ArrayLike<number> | null }} [options]
 * @returns {{ positions: number[], indices: number[] }}
 */
export function extractMeshTriangles(meshOrPrimitives, { scale = null } = {}) {
  const primitives = Array.isArray(meshOrPrimitives) ? meshOrPrimitives : [meshOrPrimitives];
  const sx = scale ? scale[0] : 1;
  const sy = scale ? scale[1] : 1;
  const sz = scale ? scale[2] : 1;
  const hasScale = scale !== null && (sx !== 1 || sy !== 1 || sz !== 1);

  const positions = [];
  const indices = [];
  let vertexOffset = 0;

  for (let p = 0; p < primitives.length; p++) {
    const prim = primitives[p];
    if (!prim || !prim.positions || !prim.indices) continue;

    const srcPos = prim.positions;
    const srcIdx = prim.indices;
    const vCount = (srcPos.length / 3) | 0;

    if (hasScale) {
      for (let i = 0; i < srcPos.length; i += 3) {
        positions.push(srcPos[i] * sx, srcPos[i + 1] * sy, srcPos[i + 2] * sz);
      }
    } else {
      for (let i = 0; i < srcPos.length; i++) {
        positions.push(srcPos[i]);
      }
    }

    for (let i = 0; i < srcIdx.length; i++) {
      indices.push(srcIdx[i] + vertexOffset);
    }

    vertexOffset += vCount;
  }

  return { positions, indices };
}

function posChanged(scene, nodeId, pos) {
  const p = nodeId * 3;
  const dx = scene.localPos[p] - pos[0];
  const dy = scene.localPos[p + 1] - pos[1];
  const dz = scene.localPos[p + 2] - pos[2];
  return dx * dx + dy * dy + dz * dz > SYNC_EPS_SQ;
}

function rotChanged(scene, nodeId, rot) {
  const r = nodeId * 4;
  const dx = scene.localRot[r] - rot[0];
  const dy = scene.localRot[r + 1] - rot[1];
  const dz = scene.localRot[r + 2] - rot[2];
  const dw = scene.localRot[r + 3] - rot[3];
  return dx * dx + dy * dy + dz * dz + dw * dw > SYNC_EPS_SQ;
}

/**
 * 轻量级 `Scene ↔ Crashcat World` 双向同步器。
 * 直接持有用户原生创建的 Crashcat `world`、`RigidBody` 与 `KCC`，零 API 包装。
 */
export class PhysicsSync {
  /**
   * @param {import('./Scene.js').Scene} scene
   * @param {any} world
   */
  constructor(scene, world) {
    this.scene = scene;
    this.world = world;

    /** @type {Map<number, { body: object, sync: 'physicsToScene' | 'sceneToPhysics' | 'none' }>} */
    this._nodeToEntry = new Map();
    /** @type {Map<number, number>} body.id -> nodeId */
    this._bodyIdToNode = new Map();
    /** @type {Map<number, { character: object, syncRotation: boolean }>} nodeId -> KCC */
    this._nodeToKcc = new Map();
  }

  /**
   * 绑定一个 SceneNode 与原生 Crashcat RigidBody。
   *
   * @param {number} nodeId
   * @param {object} body Crashcat RigidBody（由 `crashcat.rigidBody.create` 返回）
   * @param {{ sync?: 'auto' | 'physicsToScene' | 'sceneToPhysics' | 'none', initFromScene?: boolean }} [options]
   */
  bindBody(nodeId, body, { sync = 'auto', initFromScene = false } = {}) {
    const mt = /** @type {any} */ (MotionType);
    let resolvedSync = sync;
    if (resolvedSync === 'auto') {
      if (body.motionType === mt.DYNAMIC) {
        resolvedSync = 'physicsToScene';
      } else if (body.motionType === mt.KINEMATIC) {
        resolvedSync = 'sceneToPhysics';
      } else {
        resolvedSync = 'none';
      }
    }

    if (initFromScene) {
      const pos = [0, 0, 0];
      const rot = [0, 0, 0, 1];
      computeNodeWorldTransform(this.scene, nodeId, pos, rot, _tmpScale);
      rigidBody.setTransform(this.world, body, pos, rot, false);
    }

    if (body.userData == null) {
      body.userData = nodeId;
    }

    this._nodeToEntry.set(nodeId, { body, sync: resolvedSync });
    this._bodyIdToNode.set(body.id, nodeId);
    return body;
  }

  /**
   * 解除 SceneNode 与 RigidBody 的绑定（不销毁 Crashcat body 本身，由调用方按需 `rigidBody.remove`）。
   * @param {number} nodeId
   */
  unbindNode(nodeId) {
    const entry = this._nodeToEntry.get(nodeId);
    if (!entry) return;
    this._bodyIdToNode.delete(entry.body.id);
    this._nodeToEntry.delete(nodeId);
  }

  /**
   * 按 RigidBody 或 BodyId 解绑。
   * @param {object | number} bodyOrId
   */
  unbindBody(bodyOrId) {
    const id = typeof bodyOrId === 'number' ? bodyOrId : bodyOrId?.id;
    const nodeId = this._bodyIdToNode.get(id);
    if (nodeId !== undefined) {
      this._nodeToEntry.delete(nodeId);
      this._bodyIdToNode.delete(id);
    }
  }

  /**
   * 绑定一个 SceneNode 与原生 Crashcat KCC（角色控制器）。
   *
   * @param {number} nodeId
   * @param {object} character Crashcat KCC（由 `crashcat.kcc.create` 返回）
   * @param {{ syncRotation?: boolean }} [options]
   */
  bindKCC(nodeId, character, { syncRotation = true } = {}) {
    this._nodeToKcc.set(nodeId, { character, syncRotation });
    return character;
  }

  /**
   * @param {number} nodeId
   */
  unbindKCC(nodeId) {
    this._nodeToKcc.delete(nodeId);
  }

  /**
   * 由 nodeId 查询绑定的原生 Crashcat RigidBody。
   * @param {number} nodeId
   */
  getBody(nodeId) {
    return this._nodeToEntry.get(nodeId)?.body ?? null;
  }

  /**
   * 由 Crashcat RigidBody 或 BodyId（如 `castRay` 命中的 `hit.bodyIdB`）反查 SceneNode 的 nodeId。
   * @param {object | number} bodyOrId
   * @returns {number} 未找到返回 `INVALID_ID`
   */
  getNodeId(bodyOrId) {
    const id = typeof bodyOrId === 'number' ? bodyOrId : bodyOrId?.id;
    const nodeId = this._bodyIdToNode.get(id);
    return nodeId !== undefined ? nodeId : INVALID_ID;
  }

  /**
   * 物理步进前调用：将 `sceneToPhysics` 模式的节点变换同步到 Crashcat。
   * - Kinematic 刚体在 `dt > 0` 时调用 `rigidBody.moveKinematic`（携带速度信息，可正确推动动态物体与角色）；
   * - 其余情况调用 `rigidBody.setTransform` 直接定位。
   *
   * @param {number} [dt=0]
   */
  syncToPhysics(dt = 0) {
    const pos = [0, 0, 0];
    const rot = [0, 0, 0, 1];
    for (const [nodeId, entry] of this._nodeToEntry) {
      if (entry.sync !== 'sceneToPhysics') continue;
      const body = entry.body;
      if (body._pooled || !this.scene.allocator.active[nodeId]) continue;

      computeNodeWorldTransform(this.scene, nodeId, pos, rot, _tmpScale);
      const mt = /** @type {any} */ (MotionType);
      if (body.motionType === mt.KINEMATIC && dt > 0) {
        rigidBody.moveKinematic(body, pos, rot, dt);
      } else {
        rigidBody.setTransform(this.world, body, pos, rot, true);
      }
    }
  }

  /**
   * 物理步进与 KCC 更新后调用：将 `physicsToScene` 动态刚体与绑定 KCC 的变换增量写回 Scene。
   * 仅当位置/旋转实际变化超过阈值时才调用 `scene.setLocalTransform`，静止/休眠物体零 GPU 上传开销。
   *
   * 注意：动态刚体与 KCC 建议挂在 Scene 根节点（`parentId = INVALID_ID`），直接以世界坐标写回 `localPos/localRot`。
   */
  syncToScene() {
    for (const [nodeId, entry] of this._nodeToEntry) {
      if (entry.sync !== 'physicsToScene') continue;
      const body = entry.body;
      if (body._pooled || !this.scene.allocator.active[nodeId]) continue;

      const pChanged = posChanged(this.scene, nodeId, body.position);
      const rChanged = rotChanged(this.scene, nodeId, body.quaternion);
      if (pChanged || rChanged) {
        this.scene.setLocalTransform(nodeId, {
          pos: pChanged ? body.position : undefined,
          rot: rChanged ? body.quaternion : undefined,
        });
      }
    }

    for (const [nodeId, entry] of this._nodeToKcc) {
      if (!this.scene.allocator.active[nodeId]) continue;
      const ch = entry.character;
      const pChanged = posChanged(this.scene, nodeId, ch.position);
      const rChanged = entry.syncRotation && rotChanged(this.scene, nodeId, ch.quaternion);
      if (pChanged || rChanged) {
        this.scene.setLocalTransform(nodeId, {
          pos: pChanged ? ch.position : undefined,
          rot: rChanged ? ch.quaternion : undefined,
        });
      }
    }
  }

  /** 清空所有绑定关系 */
  clear() {
    this._nodeToEntry.clear();
    this._bodyIdToNode.clear();
    this._nodeToKcc.clear();
  }
}
