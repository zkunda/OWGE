/**
 * BoardRenderer：使用 OWGE `Lines3D` 绘制中国象棋棋盘，并用 `Primitives3D` 渲染可移动位置的绿色虚影棋子。
 */

import { Lines3D } from '/LastDance/src/scene/Lines3D.js';
import { Primitives3D } from '/LastDance/src/scene/Primitives3D.js';
import { DefaultPBRShader, createBoxMesh } from '/LastDance/src/resource/ResourceManager.js';
import { BOARD_COLS, BOARD_ROWS } from '../common/ChineseChessRules.js';

export const CELL_SIZE = 1.0;
export const PIECE_RADIUS = 0.42;
export const PIECE_HEIGHT = 0.20;
export const LINE_Y = 0.008;

/**
 * 棋盘格点 (col, row) -> 世界坐标 [x, y, z]。
 * 棋盘中心位于 (0, 0, 0)：col ∈ [0..8] -> x ∈ [-4..4]，row ∈ [0..9] -> z ∈ [-4.5..4.5]。
 * @param {number} col
 * @param {number} row
 * @param {number} [y=0]
 * @returns {[number, number, number]}
 */
export function boardToWorld(col, row, y = 0) {
  return [(col - 4) * CELL_SIZE, y, (row - 4.5) * CELL_SIZE];
}

/**
 * 世界坐标 (x, z) -> 最近棋盘格点 { col, row }；超出有效拾取范围返回 null。
 * @param {number} x
 * @param {number} z
 * @param {number} [pickRadius=0.47]
 * @returns {{ col: number, row: number } | null}
 */
export function worldToBoard(x, z, pickRadius = 0.47) {
  const col = Math.round(x / CELL_SIZE + 4);
  const row = Math.round(z / CELL_SIZE + 4.5);
  if (col < 0 || col >= BOARD_COLS || row < 0 || row >= BOARD_ROWS) {
    return null;
  }
  const [cx, , cz] = boardToWorld(col, row, 0);
  if (Math.hypot(x - cx, z - cz) > pickRadius) {
    return null;
  }
  return { col, row };
}

export class BoardRenderer {
  /**
   * @param {import('/LastDance/src/rhi/GPUContext.js').GPUContext} gpu
   * @param {import('/LastDance/src/resource/ResourceManager.js').ResourceManager} resources
   * @param {import('/LastDance/src/scene/Scene.js').Scene} scene
   */
  constructor(gpu, resources, scene) {
    this.gpu = gpu;
    this.resources = resources;
    this.scene = scene;

    /** @type {Lines3D | null} */
    this.boardLines = null;
    /** @type {Primitives3D | null} */
    this.ghostPieces = null;
    /** @type {number} */
    this.tableNodeId = -1;
  }

  async init() {
    // 1. 棋盘底板（略低于 y=0，让 Lines3D 棋盘线清晰贴合在板面上并承接棋子阴影）
    const boxMesh = createBoxMesh(this.resources, 'ChineseChess_BoardSlab');
    const boardMat = this.resources.createMaterial({
      label: 'ChineseChess_BoardWoodMat',
      effect: DefaultPBRShader,
      baseColor: [0.56, 0.39, 0.21, 1.0],
      metallic: 0.02,
      roughness: 0.72,
      persistent: true,
    });
    const borderMat = this.resources.createMaterial({
      label: 'ChineseChess_BoardBorderMat',
      effect: DefaultPBRShader,
      baseColor: [0.24, 0.14, 0.08, 1.0],
      metallic: 0.05,
      roughness: 0.55,
      persistent: true,
    });

    this.tableNodeId = this.scene.createMeshNode({
      mesh: boxMesh,
      material: boardMat,
      pos: [0, -0.15, 0],
      scale: [9.4, 0.30, 10.4],
      castShadow: false,
    });

    // 深木色外框托盘
    this.scene.createMeshNode({
      mesh: boxMesh,
      material: borderMat,
      pos: [0, -0.22, 0],
      scale: [10.0, 0.24, 11.0],
      castShadow: true,
    });

    // 2. 用 Lines3D 绘制完整中国象棋棋盘
    this.boardLines = new Lines3D(this.gpu, {
      label: 'ChineseChess_BoardLines',
      depthTest: true,
      initialLineCapacity: 256,
    });
    await this.boardLines.init();
    this._buildBoardGeometry(this.boardLines);
    this.scene.addForwardRenderable(this.boardLines);

    // 3. 可移动位置的半透明虚影棋子模型（Primitives3D 圆柱体）
    this.ghostPieces = new Primitives3D(this.gpu, {
      label: 'ChineseChess_GreenGhostPieces',
      depthTest: true,
      depthWrite: false,
      shading: 0.55,
      initialTriangleCapacity: 1024,
    });
    await this.ghostPieces.init();
    this.scene.addForwardRenderable(this.ghostPieces);
  }

  /**
   * @param {Lines3D} lines
   */
  _buildBoardGeometry(lines) {
    lines.clear();
    const lineColor = [0.14, 0.08, 0.04];
    const frameColor = [0.10, 0.05, 0.02];
    const riverAccent = [0.22, 0.13, 0.07];
    const y = LINE_Y;

    // 10 条横线
    for (let r = 0; r < BOARD_ROWS; r++) {
      lines.addLine(boardToWorld(0, r, y), boardToWorld(8, r, y), lineColor);
    }

    // 2 条左右外竖线（贯通楚河汉界）
    lines.addLine(boardToWorld(0, 0, y), boardToWorld(0, 9, y), lineColor);
    lines.addLine(boardToWorld(8, 0, y), boardToWorld(8, 9, y), lineColor);

    // 7 条中间竖线（在楚河汉界 row 4..5 之间断开）
    for (let c = 1; c <= 7; c++) {
      lines.addLine(boardToWorld(c, 0, y), boardToWorld(c, 4, y), lineColor);
      lines.addLine(boardToWorld(c, 5, y), boardToWorld(c, 9, y), lineColor);
    }

    // 九宫斜线（黑方与红方）
    lines.addLine(boardToWorld(3, 0, y), boardToWorld(5, 2, y), lineColor);
    lines.addLine(boardToWorld(5, 0, y), boardToWorld(3, 2, y), lineColor);
    lines.addLine(boardToWorld(3, 7, y), boardToWorld(5, 9, y), lineColor);
    lines.addLine(boardToWorld(5, 7, y), boardToWorld(3, 9, y), lineColor);

    // 炮位与兵/卒位传统十字星标记
    const starPoints = [
      [1, 2], [7, 2], [1, 7], [7, 7],
      [0, 3], [2, 3], [4, 3], [6, 3], [8, 3],
      [0, 6], [2, 6], [4, 6], [6, 6], [8, 6],
    ];
    for (const [c, r] of starPoints) {
      this._addStarMark(lines, c, r, y, lineColor);
    }

    // 棋盘双层外边框
    const pad = 0.16;
    const minX = -4 * CELL_SIZE - pad;
    const maxX = 4 * CELL_SIZE + pad;
    const minZ = -4.5 * CELL_SIZE - pad;
    const maxZ = 4.5 * CELL_SIZE + pad;
    lines.addLine([minX, y, minZ], [maxX, y, minZ], frameColor);
    lines.addLine([maxX, y, minZ], [maxX, y, maxZ], frameColor);
    lines.addLine([maxX, y, maxZ], [minX, y, maxZ], frameColor);
    lines.addLine([minX, y, maxZ], [minX, y, minZ], frameColor);

    // 楚河汉界装饰中线虚线
    for (let i = 0; i < 8; i++) {
      const x0 = -3.7 + i * 0.95;
      const x1 = x0 + 0.52;
      lines.addLine([x0, y, 0], [x1, y, 0], riverAccent);
    }

    lines.upload();
  }

  /**
   * 使用 4×4 字符图集第 4 行（楚、河、汉、界）在棋盘河界处渲染传统文字印记。
   * @param {any} atlasTexture
   * @param {GPUSampler} atlasSampler
   */
  addRiverCharacters(atlasTexture, atlasSampler) {
    if (!atlasTexture) return;
    const quadMesh = this.resources.registerMesh({
      label: 'ChineseChess_RiverCharQuad',
      positions: [
        -0.5, 0,  0.5,
         0.5, 0,  0.5,
         0.5, 0, -0.5,
        -0.5, 0, -0.5,
      ],
      normals: [
        0, 1, 0,
        0, 1, 0,
        0, 1, 0,
        0, 1, 0,
      ],
      uvs: [
        0, 1,
        1, 1,
        1, 0,
        0, 0,
      ],
      tangents: [
        1, 0, 0, 1,
        1, 0, 0, 1,
        1, 0, 0, 1,
        1, 0, 0, 1,
      ],
      indices: [0, 1, 2, 0, 2, 3],
      bounds: [0, 0, 0, 0.72],
      persistent: true,
    });

    const riverChars = [
      { label: 'Chu', col: 0, x: -2.4 },
      { label: 'He',  col: 1, x: -1.3 },
      { label: 'Han', col: 2, x:  1.3 },
      { label: 'Jie', col: 3, x:  2.4 },
    ];

    for (const ch of riverChars) {
      const mat = this.resources.createMaterial({
        label: `ChineseChess_River_${ch.label}`,
        effect: DefaultPBRShader,
        renderState: { alphaMode: 'mask', castShadow: false },
        alphaCutoff: 0.35,
        baseColor: [0.16, 0.09, 0.04, 1.0],
        metallic: 0.0,
        roughness: 0.8,
        uvTransform: {
          offset: [ch.col * 0.25, 0.75],
          scale: [0.25, 0.25],
          rotation: 0,
        },
        textures: { albedo: atlasTexture },
        sampler: atlasSampler,
        persistent: true,
      });

      this.scene.createMeshNode({
        mesh: quadMesh,
        material: mat,
        pos: [ch.x, LINE_Y + 0.004, 0],
        scale: [0.76, 1, 0.76],
        castShadow: false,
      });
    }
  }

  _addStarMark(lines, col, row, y, color) {
    const [cx, , cz] = boardToWorld(col, row, y);
    const gap = 0.08;
    const len = 0.16;

    const drawCorner = (sx, sz) => {
      const x0 = cx + sx * gap;
      const z0 = cz + sz * gap;
      lines.addLine([x0, y, z0], [x0 + sx * len, y, z0], color);
      lines.addLine([x0, y, z0], [x0, y, z0 + sz * len], color);
    };

    if (col > 0) {
      drawCorner(-1, -1);
      drawCorner(-1, 1);
    }
    if (col < BOARD_COLS - 1) {
      drawCorner(1, -1);
      drawCorner(1, 1);
    }
  }

  /**
   * 更新己方绿色虚影与对方红色虚影棋子模型。
   * @param {{
   *   legalMoves: Array<{ col: number, row: number }>,
   *   remoteSelected?: { side: number, col: number, row: number } | null,
   *   remoteLegalMoves?: Array<{ col: number, row: number }>,
   *   board: Uint8Array,
   * }} state
   */
  updateHighlights({
    legalMoves,
    remoteSelected = null,
    remoteLegalMoves = [],
    board,
  }) {
    if (!this.ghostPieces) return;

    const ghosts = this.ghostPieces;
    ghosts.clear();

    // 己方合法落子点：绿色半透明虚影圆柱
    for (let i = 0; i < legalMoves.length; i++) {
      const m = legalMoves[i];
      const [gx, , gz] = boardToWorld(m.col, m.row, 0);
      const isCapture = board[m.row * BOARD_COLS + m.col] !== 0;

      const ghostY = isCapture ? PIECE_HEIGHT * 1.12 : PIECE_HEIGHT * 0.52;
      const ghostColor = isCapture
        ? [0.18, 1.0, 0.42, 0.56]
        : [0.16, 0.92, 0.36, 0.44];

      ghosts.addCylinder([gx, ghostY, gz], PIECE_RADIUS * 0.96, PIECE_HEIGHT, ghostColor, 28);
    }

    // 对方合法落子点：红色半透明虚影圆柱
    if (remoteSelected) {
      for (let i = 0; i < remoteLegalMoves.length; i++) {
        const m = remoteLegalMoves[i];
        const [gx, , gz] = boardToWorld(m.col, m.row, 0);
        const isCapture = board[m.row * BOARD_COLS + m.col] !== 0;

        const ghostY = isCapture ? PIECE_HEIGHT * 1.12 : PIECE_HEIGHT * 0.52;
        const ghostColor = isCapture
          ? [1.0, 0.22, 0.22, 0.58]
          : [0.96, 0.18, 0.18, 0.42];

        ghosts.addCylinder([gx, ghostY, gz], PIECE_RADIUS * 0.96, PIECE_HEIGHT, ghostColor, 28);
      }
    }

    ghosts.upload();
  }

  dispose() {
    if (this.boardLines) {
      this.scene.removeForwardRenderable(this.boardLines);
      this.boardLines.dispose();
      this.boardLines = null;
    }
    if (this.ghostPieces) {
      this.scene.removeForwardRenderable(this.ghostPieces);
      this.ghostPieces.dispose();
      this.ghostPieces = null;
    }
  }
}
