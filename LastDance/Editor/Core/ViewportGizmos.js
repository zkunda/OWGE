/**
 * ViewportGizmos：基于 LastDance 原生 Lines3D 的编辑器视口辅助线（地面网格、XYZ 坐标轴、自定义轨迹）。
 */

import { Lines3D } from '../../src/scene/Lines3D.js';

export class ViewportGizmos {
  /**
   * @param {import('../../src/rhi/GPUContext.js').GPUContext} gpu
   * @param {import('../../src/scene/Scene.js').Scene} scene
   */
  constructor(gpu, scene) {
    this.gpu = gpu;
    this.scene = scene;
    this.gridLines = null;
  }

  async init({ halfExtent = 16, step = 1 } = {}) {
    this.gridLines = await new Lines3D(this.gpu, {
      label: 'Editor_GridAndAxes',
      depthTest: true,
    }).init();

    this.gridLines.clear();
    const majorCol = [0.32, 0.36, 0.44];
    const minorCol = [0.2, 0.22, 0.27];

    for (let i = -halfExtent; i <= halfExtent; i += step) {
      if (i === 0) continue;
      const col = (i % 4 === 0) ? majorCol : minorCol;
      this.gridLines.addLine([i, 0.002, -halfExtent], [i, 0.002, halfExtent], col);
      this.gridLines.addLine([-halfExtent, 0.002, i], [halfExtent, 0.002, i], col);
    }

    // 世界原点 XYZ 坐标轴
    this.gridLines.addLine([0, 0.004, 0], [halfExtent, 0.004, 0], [0.95, 0.28, 0.28]);
    this.gridLines.addLine([-halfExtent, 0.004, 0], [0, 0.004, 0], [0.45, 0.18, 0.18]);
    this.gridLines.addLine([0, 0.004, 0], [0, 3.0, 0], [0.28, 0.92, 0.42]);
    this.gridLines.addLine([0, 0.004, 0], [0, 0.004, halfExtent], [0.28, 0.56, 0.98]);
    this.gridLines.addLine([0, 0.004, -halfExtent], [0, 0.004, 0], [0.18, 0.28, 0.48]);

    this.gridLines.upload();
    this.scene.addForwardRenderable(this.gridLines);
  }

  setVisible(visible) {
    if (this.gridLines) {
      this.gridLines.visible = visible;
    }
  }

  dispose() {
    if (this.gridLines) {
      this.scene.removeForwardRenderable?.(this.gridLines);
      this.gridLines.dispose();
      this.gridLines = null;
    }
  }
}
