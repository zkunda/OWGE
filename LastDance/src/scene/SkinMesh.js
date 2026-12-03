/**
 * SkinMesh：基于组合模式（has-a nodeId）的骨骼蒙皮网格场景实例。
 *
 * 职责边界（不包含动画状态机，状态机与 GPU 动画更新管线在后续阶段接入）：
 * - 在 Scene 中持有独立的 SceneNode（通过 skinOffset 指向 @group(1) boneMatrices[] 连续段）
 * - 通过 Scene.boneSlabAllocator 分配与归还按 16 骨对齐的连续骨骼槽位
 * - 维护局部骨骼 TRS（支持任意三轴非等比缩放以表达果冻扭曲等变形）、执行拓扑序 FK + IBM 乘算并上传至 GPU
 */

import { INVALID_ID } from './LevelPageAllocator.js';
import { Mat4 } from '../math/Math.js';

export class SkinMesh {
  /**
   * @param {import('./Scene.js').Scene} scene
   * @param {object} options
   * @param {object} options.mesh 由 ResourceManager.registerMesh 创建的 Skinned Mesh（isSkinned === true）
   * @param {object} [options.material] 材质（effect.skinned === true，例如 DefaultSkinnedPBRShader）
   * @param {object[] | null} [options.materials=null] 多图元材质数组
   * @param {object | null} [options.skeleton=null] 共享 Skeleton 资产（缺省自动取 mesh.skeletonId）
   * @param {number} [options.parentId=INVALID_ID]
   * @param {number[]} [options.pos=[0, 0, 0]]
   * @param {number[]} [options.rot=[0, 0, 0, 1]]
   * @param {number[]} [options.scale=[1, 1, 1]]
   * @param {boolean} [options.visible=true]
   * @param {boolean} [options.castShadow=true]
   * @param {boolean} [options.autoUpdate=true] 构造时是否立即计算并上传初始 Rest Pose 骨骼矩阵
   */
  constructor(scene, {
    mesh,
    material = null,
    materials = null,
    skeleton = null,
    parentId = INVALID_ID,
    pos = [0, 0, 0],
    rot = [0, 0, 0, 1],
    scale = [1, 1, 1],
    visible = true,
    castShadow = true,
    autoUpdate = true,
  }) {
    if (!mesh || !mesh.isSkinned) {
      throw new Error(`[SkinMesh] Mesh "${mesh?.label || mesh?.meshId}" is not a skinned mesh (missing joints/weights Stream 1).`);
    }

    this.scene = scene;
    this.mesh = mesh;
    this.material = material || (Array.isArray(materials) ? materials[0] : null);
    this.materials = materials || (material ? [material] : null);
    this.skeleton = skeleton
      || (mesh.skeletonId !== INVALID_ID ? scene.resources?.skeletons?.[mesh.skeletonId] || null : null);

    this.boneCount = this.skeleton ? this.skeleton.boneCount : (mesh.boneCount || 0);
    if (this.boneCount <= 0) {
      throw new Error(`[SkinMesh] Invalid boneCount (${this.boneCount}) for mesh "${mesh.label}".`);
    }

    if (this.skeleton && scene.resources) {
      scene.resources.retainSkeleton?.(this.skeleton);
    }

    const slot = scene.allocSkinSlot(this.boneCount);
    this.skinOffset = slot.offset;
    this.alignedBoneCount = slot.alignedCount;

    this.nodeId = scene.createMeshNode({
      mesh,
      material: this.material,
      materials: this.materials,
      parentId,
      pos,
      rot,
      scale,
      visible,
      castShadow,
      skinOffset: this.skinOffset,
    });

    this.localPos = new Float32Array(this.boneCount * 3);
    this.localRot = new Float32Array(this.boneCount * 4);
    this.localScale = new Float32Array(this.boneCount * 3);
    this.globalMatrices = new Float32Array(this.boneCount * 16);
    this.skinMatrices = new Float32Array(this.boneCount * 16);

    this._tmpLocalMat = Mat4.create();
    this._tmpRot = new Float32Array(4);
    this._tmpPos = new Float32Array(3);
    this._tmpScale = new Float32Array(3);
    this._tmpGlobal = new Float32Array(16);
    this._tmpParent = new Float32Array(16);
    this._tmpIBM = new Float32Array(16);
    this._tmpOut = new Float32Array(16);

    this.dirty = true;
    this.disposed = false;

    this.resetToRestPose();
    if (autoUpdate) {
      this.updateSkinMatrices(true);
    }
  }

  setTransform(transform) {
    if (this.disposed) return;
    this.scene.setLocalTransform(this.nodeId, transform);
  }

  reparent(newParentId = INVALID_ID) {
    if (this.disposed) return;
    this.scene.reparent(this.nodeId, newParentId);
  }

  getBoneIndex(name) {
    const idx = this.skeleton?.jointNameMap?.get(name);
    return idx === undefined ? -1 : idx;
  }

  resetToRestPose() {
    if (this.disposed) return;
    const skel = this.skeleton;
    if (skel) {
      this.localPos.set(skel.restPos);
      this.localRot.set(skel.restRot);
      this.localScale.set(skel.restScale);
    } else {
      this.localPos.fill(0);
      this.localRot.fill(0);
      this.localScale.fill(1);
      for (let i = 0; i < this.boneCount; i++) {
        this.localRot[i * 4 + 3] = 1;
      }
    }
    this.dirty = true;
  }

  /**
   * 设置单根骨骼的局部 TRS（支持任意三轴非等比 scale，用于果冻/拉伸变形）
   * @param {number} boneIndex
   * @param {{ pos?: ArrayLike<number>, rot?: ArrayLike<number>, scale?: ArrayLike<number> }} trs
   */
  setBoneLocalTRS(boneIndex, { pos, rot, scale } = {}) {
    if (this.disposed || boneIndex < 0 || boneIndex >= this.boneCount) return;
    if (pos) {
      const pOff = boneIndex * 3;
      this.localPos[pOff + 0] = pos[0];
      this.localPos[pOff + 1] = pos[1];
      this.localPos[pOff + 2] = pos[2];
    }
    if (rot) {
      const rOff = boneIndex * 4;
      this.localRot[rOff + 0] = rot[0];
      this.localRot[rOff + 1] = rot[1];
      this.localRot[rOff + 2] = rot[2];
      this.localRot[rOff + 3] = rot[3];
    }
    if (scale) {
      const sOff = boneIndex * 3;
      this.localScale[sOff + 0] = scale[0];
      this.localScale[sOff + 1] = scale[1];
      this.localScale[sOff + 2] = scale[2];
    }
    this.dirty = true;
  }

  setBoneLocalPos(boneIndex, pos) {
    this.setBoneLocalTRS(boneIndex, { pos });
  }

  setBoneLocalRot(boneIndex, rot) {
    this.setBoneLocalTRS(boneIndex, { rot });
  }

  setBoneLocalScale(boneIndex, scale) {
    this.setBoneLocalTRS(boneIndex, { scale });
  }

  /**
   * 按骨架拓扑序（parent < boneIndex）计算全局骨骼矩阵与最终蒙皮矩阵（global * IBM）并写入 GPU
   * @param {boolean} [force=false]
   * @returns {boolean} 本次是否实际执行了计算与上传
   */
  updateSkinMatrices(force = false) {
    if (this.disposed || (!this.dirty && !force)) {
      return false;
    }

    const parents = this.skeleton ? this.skeleton.parentIndices : null;
    const ibms = this.skeleton ? this.skeleton.inverseBindMatrices : null;

    for (let b = 0; b < this.boneCount; b++) {
      const pOff = b * 3;
      const rOff = b * 4;
      const mOff = b * 16;

      this._tmpPos[0] = this.localPos[pOff + 0];
      this._tmpPos[1] = this.localPos[pOff + 1];
      this._tmpPos[2] = this.localPos[pOff + 2];

      this._tmpRot[0] = this.localRot[rOff + 0];
      this._tmpRot[1] = this.localRot[rOff + 1];
      this._tmpRot[2] = this.localRot[rOff + 2];
      this._tmpRot[3] = this.localRot[rOff + 3];

      this._tmpScale[0] = this.localScale[pOff + 0];
      this._tmpScale[1] = this.localScale[pOff + 1];
      this._tmpScale[2] = this.localScale[pOff + 2];

      Mat4.fromRotationTranslationScale(this._tmpLocalMat, this._tmpRot, this._tmpPos, this._tmpScale);

      const parent = parents ? parents[b] : INVALID_ID;
      if (parent !== INVALID_ID && parent < b) {
        const pmOff = parent * 16;
        for (let k = 0; k < 16; k++) {
          this._tmpParent[k] = this.globalMatrices[pmOff + k];
        }
        Mat4.multiply(this._tmpGlobal, this._tmpParent, this._tmpLocalMat);
      } else {
        this._tmpGlobal.set(this._tmpLocalMat);
      }

      this.globalMatrices.set(this._tmpGlobal, mOff);

      if (ibms) {
        for (let k = 0; k < 16; k++) {
          this._tmpIBM[k] = ibms[mOff + k];
        }
        Mat4.multiply(this._tmpOut, this._tmpGlobal, this._tmpIBM);
        this.skinMatrices.set(this._tmpOut, mOff);
      } else {
        this.skinMatrices.set(this._tmpGlobal, mOff);
      }
    }

    this.scene.writeBoneMatrices(this.skinOffset, this.skinMatrices, this.boneCount);
    this.dirty = false;
    return true;
  }

  /**
   * 直接覆盖写入外部计算好的蒙皮矩阵（如测试验证或外部求解结果）
   * @param {Float32Array} matricesF32
   */
  setRawSkinMatrices(matricesF32) {
    if (this.disposed) return;
    const count = Math.min(this.boneCount, matricesF32.length >>> 4);
    this.skinMatrices.set(matricesF32.subarray(0, count * 16), 0);
    this.scene.writeBoneMatrices(this.skinOffset, this.skinMatrices, count);
    this.dirty = false;
  }

  /**
   * 获取指定骨骼的模型空间全局矩阵（不含 IBM）
   * @param {Float32Array} out
   * @param {number} boneIndex
   */
  getBoneModelMatrix(out, boneIndex) {
    if (boneIndex < 0 || boneIndex >= this.boneCount) return out;
    const mOff = boneIndex * 16;
    for (let k = 0; k < 16; k++) {
      out[k] = this.globalMatrices[mOff + k];
    }
    return out;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.scene.freeSkinSlot(this.skinOffset, this.alignedBoneCount);
    this.scene.destroyNode(this.nodeId);
    if (this.skeleton && this.scene.resources) {
      this.scene.resources.releaseSkeleton?.(this.skeleton);
    }
    this.skinOffset = INVALID_ID;
    this.nodeId = INVALID_ID;
  }
}
