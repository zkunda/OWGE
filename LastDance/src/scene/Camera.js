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
}
