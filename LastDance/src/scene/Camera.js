import { Mat4, Vec3 } from '../math/Math.js';

/**
 * Camera：封装相机姿态、Reversed-Z 透视/正交矩阵与可选离屏 RenderTarget。
 */
export class Camera {
  /**
   * @param {{
   *   name?: string,
   *   fovY?: number,
   *   near?: number,
   *   far?: number,
   *   eye?: number[],
   *   target?: number[],
   *   up?: number[],
   *   renderTarget?: import('../render/RenderTarget.js').RenderTarget | null,
   * }} [options]
   */
  constructor({
    name = 'Camera',
    fovY = Math.PI / 3,
    near = 0.1,
    far = 200.0,
    eye = [0, 3, 10],
    target = [0, 1.5, 0],
    up = [0, 1, 0],
    renderTarget = null,
  } = {}) {
    this.name = name;
    this.fovY = fovY;
    this.near = near;
    this.far = far;
    this.renderTarget = renderTarget;

    this.eyePos = Vec3.create(eye[0], eye[1], eye[2]);
    this.targetPos = Vec3.create(target[0], target[1], target[2]);
    this.upVec = Vec3.create(up[0], up[1], up[2]);

    this.viewMat = Mat4.create();
    this.projMat = Mat4.create();
    this.viewProjMat = Mat4.create();
    this.invViewProjMat = Mat4.create();
    this.invProjMat = Mat4.create();
  }

  setLookAt(eye, target, up) {
    Vec3.set(this.eyePos, eye[0], eye[1], eye[2]);
    Vec3.set(this.targetPos, target[0], target[1], target[2]);
    if (up) Vec3.set(this.upVec, up[0], up[1], up[2]);
  }

  updateMatrices(aspect) {
    Mat4.lookAt(this.viewMat, this.eyePos, this.targetPos, this.upVec);
    Mat4.perspectiveReversedZ(this.projMat, this.fovY, aspect, this.near, this.far);
    Mat4.multiply(this.viewProjMat, this.projMat, this.viewMat);
    Mat4.invert(this.invViewProjMat, this.viewProjMat);
    Mat4.invert(this.invProjMat, this.projMat);
  }

  /**
   * 将屏幕归一化设备坐标（NDC：x ∈ [-1, 1] 左到右，y ∈ [-1, 1] 下到上）反投影为世界空间射线。
   * 适配 Reversed-Z（近平面 z=1.0，中远平面 z=0.5，兼容 far=Infinity）。
   * @param {number} ndcX
   * @param {number} ndcY
   * @returns {{ origin: Float32Array, dir: Float32Array }}
   */
  screenPointToRay(ndcX, ndcY) {
    const nearClip = new Float32Array([ndcX, ndcY, 1.0, 1.0]);
    const midClip = new Float32Array([ndcX, ndcY, 0.5, 1.0]);
    const nearWorld = new Float32Array(4);
    const midWorld = new Float32Array(4);
    Mat4.transformVec4(nearWorld, this.invViewProjMat, nearClip);
    Mat4.transformVec4(midWorld, this.invViewProjMat, midClip);

    const invW0 = Math.abs(nearWorld[3]) > 1e-8 ? 1.0 / nearWorld[3] : 1.0;
    const invW1 = Math.abs(midWorld[3]) > 1e-8 ? 1.0 / midWorld[3] : 1.0;

    const ox = nearWorld[0] * invW0;
    const oy = nearWorld[1] * invW0;
    const oz = nearWorld[2] * invW0;
    const fx = midWorld[0] * invW1;
    const fy = midWorld[1] * invW1;
    const fz = midWorld[2] * invW1;

    const dir = Vec3.create(fx - ox, fy - oy, fz - oz);
    Vec3.normalize(dir, dir);
    return {
      origin: Vec3.create(ox, oy, oz),
      dir,
    };
  }

  /**
   * 计算射线与水平面 y = planeY 的交点；平行或背向时返回 null。
   * @param {{ origin: ArrayLike<number>, dir: ArrayLike<number> }} ray
   * @param {number} [planeY=0]
   * @returns {[number, number, number] | null}
   */
  static rayIntersectPlaneY(ray, planeY = 0) {
    const dy = ray.dir[1];
    if (Math.abs(dy) < 1e-6) return null;
    const t = (planeY - ray.origin[1]) / dy;
    if (t < 0) return null;
    return [
      ray.origin[0] + ray.dir[0] * t,
      planeY,
      ray.origin[2] + ray.dir[2] * t,
    ];
  }
}
