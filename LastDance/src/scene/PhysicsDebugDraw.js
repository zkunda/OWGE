/**
 * PhysicsDebugDraw：挂载为 Scene 成员的物理调试线框渲染器（基于 Lines3D）。
 * - 统一管理静态碰撞体线框（`staticLines`）与角色 KCC 胶囊体+朝向箭头线框（`capsuleLines`）；
 * - 按需初始化，不调用时不产生任何 GPU 缓冲开销；`scene.dispose()` 时自动清理。
 */

import { Lines3D } from './Lines3D.js';

export class PhysicsDebugDraw {
  /**
   * @param {import('../rhi/GPUContext.js').GPUContext} gpu
   * @param {import('./Scene.js').Scene} scene
   */
  constructor(gpu, scene) {
    this.gpu = gpu;
    this.scene = scene;

    /** @type {Lines3D | null} */
    this.staticLines = null;
    /** @type {Lines3D | null} */
    this.capsuleLines = null;

    this.showStaticWireframe = false;
    this.showCapsule = true;

    this._tmpComPos = [0, 0, 0];
    this._tmpComQuat = [0, 0, 0, 1];
  }

  /**
   * 构建并上传静态碰撞体线框。
   * @param {any} crashcat
   * @param {any[]} staticBodies
   * @param {{ visible?: boolean, color?: [number, number, number] }} [options]
   */
  async setStaticBodies(crashcat, staticBodies, options = {}) {
    if (!this.gpu || !crashcat) return;
    if (options.visible !== undefined) this.showStaticWireframe = Boolean(options.visible);

    if (!staticBodies || staticBodies.length === 0) {
      if (this.staticLines) this.staticLines.clear();
      return;
    }

    if (!this.staticLines) {
      this.staticLines = new Lines3D(this.gpu, {
        label: 'PhysicsDebugDraw_StaticLines',
        depthTest: true,
        visible: this.showStaticWireframe,
      });
      await this.staticLines.init();
      this.scene?.addForwardRenderable?.(this.staticLines);
    }

    const color = options.color ?? [0.35, 0.7, 1.0];
    const allVerts = [];
    const allCols = [];
    for (const body of staticBodies) {
      const dbg = crashcat.debug.body(body, { color });
      for (let i = 0; i < dbg.vertices.length; i++) allVerts.push(dbg.vertices[i]);
      for (let i = 0; i < dbg.colors.length; i++) allCols.push(dbg.colors[i]);
    }
    this.staticLines.visible = this.showStaticWireframe;
    this.staticLines.setLines(new Float32Array(allVerts), new Float32Array(allCols), allVerts.length / 6);
  }

  async ensureCapsuleLines(visible = this.showCapsule) {
    if (!this.gpu) return null;
    this.showCapsule = Boolean(visible);
    if (!this.capsuleLines) {
      this.capsuleLines = new Lines3D(this.gpu, {
        label: 'PhysicsDebugDraw_CapsuleLines',
        depthTest: true,
        visible: this.showCapsule,
      });
      await this.capsuleLines.init();
      this.scene?.addForwardRenderable?.(this.capsuleLines);
    } else {
      this.capsuleLines.visible = this.showCapsule;
    }
    return this.capsuleLines;
  }

  setShowStaticWireframe(visible) {
    this.showStaticWireframe = Boolean(visible);
    if (this.staticLines) {
      this.staticLines.visible = this.showStaticWireframe;
    }
  }

  toggleStaticWireframe() {
    this.setShowStaticWireframe(!this.showStaticWireframe);
    return this.showStaticWireframe;
  }

  setShowCapsule(visible) {
    this.showCapsule = Boolean(visible);
    if (this.capsuleLines) {
      this.capsuleLines.visible = this.showCapsule;
    }
  }

  _drawCapsuleWithArrow(crashcat, shape, comPos, comQuat, basePos, facingYaw, onGround) {
    if (!this.capsuleLines || !shape || !this.showCapsule) return;
    const dbg = crashcat.debug.shape(shape, comPos, comQuat, {
      color: onGround ? [0.2, 1.0, 0.45] : [1.0, 0.78, 0.2],
    });
    const arrowY = basePos[1] + 0.9;
    const ax = basePos[0] + Math.sin(facingYaw) * 0.95;
    const az = basePos[2] + Math.cos(facingYaw) * 0.95;

    const verts = new Float32Array(dbg.vertices.length + 6);
    verts.set(dbg.vertices, 0);
    verts.set([basePos[0], arrowY, basePos[2], ax, arrowY, az], dbg.vertices.length);

    const cols = new Float32Array(dbg.colors.length + 6);
    cols.set(dbg.colors, 0);
    cols.set([1.0, 0.35, 0.25, 1.0, 0.35, 0.25], dbg.colors.length);

    this.capsuleLines.setLines(verts, cols, dbg.numLines + 1);
  }

  /**
   * 根据实时 Crashcat KCC 状态刷新胶囊体与朝向箭头。
   */
  updateCapsule(crashcat, character, facingYaw, onGround) {
    if (!crashcat || !character || !this.capsuleLines || !this.showCapsule) return;
    crashcat.kcc.getCenterOfMassTransform(character, this._tmpComPos, this._tmpComQuat);
    this._drawCapsuleWithArrow(
      crashcat,
      character.shape,
      this._tmpComPos,
      this._tmpComQuat,
      character.position,
      facingYaw,
      onGround
    );
  }

  /**
   * 在不修改物理 KCC 状态的前提下，按指定角色世界姿态刷新胶囊体调试线框与朝向箭头（适用于 Replay 回放）。
   * @param {any} crashcat
   * @param {any} character
   * @param {ArrayLike<number>} pos
   * @param {ArrayLike<number> | null} [rot]
   * @param {boolean} [onGround=true]
   * @param {number} [fallbackYaw=0]
   */
  syncCapsuleFromPose(crashcat, character, pos, rot = null, onGround = true, fallbackYaw = 0) {
    if (!crashcat || !this.capsuleLines || !character || !this.showCapsule || !pos) return;
    const cq = character.quaternion;
    const off = character.shapeOffset;
    if (cq && off) {
      const qx = cq[0], qy = cq[1], qz = cq[2], qw = cq[3];
      const ox = off[0], oy = off[1], oz = off[2];
      const tx = 2 * (qy * oz - qz * oy);
      const ty = 2 * (qz * ox - qx * oz);
      const tz = 2 * (qx * oy - qy * ox);
      this._tmpComPos[0] = pos[0] + ox + qw * tx + (qy * tz - qz * ty);
      this._tmpComPos[1] = pos[1] + oy + qw * ty + (qz * tx - qx * tz);
      this._tmpComPos[2] = pos[2] + oz + qw * tz + (qx * ty - qy * tx);
      this._tmpComQuat[0] = qx;
      this._tmpComQuat[1] = qy;
      this._tmpComQuat[2] = qz;
      this._tmpComQuat[3] = qw;
    } else {
      this._tmpComPos[0] = pos[0];
      this._tmpComPos[1] = pos[1];
      this._tmpComPos[2] = pos[2];
      this._tmpComQuat[0] = 0;
      this._tmpComQuat[1] = 0;
      this._tmpComQuat[2] = 0;
      this._tmpComQuat[3] = 1;
    }

    let facingYaw = fallbackYaw;
    if (rot) {
      const qx = rot[0], qy = rot[1], qz = rot[2], qw = rot[3];
      const fx = 2 * (qx * qz + qw * qy);
      const fz = 1 - 2 * (qx * qx + qy * qy);
      facingYaw = Math.atan2(fx, fz);
    }

    this._drawCapsuleWithArrow(
      crashcat,
      character.shape,
      this._tmpComPos,
      this._tmpComQuat,
      pos,
      facingYaw,
      onGround
    );
  }

  dispose() {
    if (this.staticLines) {
      this.scene?.removeForwardRenderable?.(this.staticLines);
      this.staticLines.dispose();
      this.staticLines = null;
    }
    if (this.capsuleLines) {
      this.scene?.removeForwardRenderable?.(this.capsuleLines);
      this.capsuleLines.dispose();
      this.capsuleLines = null;
    }
  }
}
