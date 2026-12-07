/**
 * PieceFactory：使用 OWGE `createCylinderMesh` 与自定义 WGSL Shader Hook
 * 渲染圆柱形棋子，并接入 `Assets/textures/chinese_chess_chars_512.ktx2`（4×4 透明底白字 ASTC KTX2 图集）。
 *
 * 4×4 图集网格布局（单格 128×128，UV 步长 0.25）：
 * - Row 0 (v=0.00): 帅(0,0)  仕(1,0)  相(2,0)  车(3,0)
 * - Row 1 (v=0.25): 马(0,1)  炮(1,1)  兵(2,1)  将(3,1)
 * - Row 2 (v=0.50): 士(0,2)  象(1,2)  砲(2,2)  卒(3,2)
 * - Row 3 (v=0.75): 楚(0,3)  河(1,3)  汉(2,3)  界(3,3)
 */

import {
  DefaultPBRShader,
  createCylinderMesh,
} from '/LastDance/src/resource/ResourceManager.js';
import {
  PieceType,
  Side,
  getPieceSide,
  makePiece,
} from '../common/ChineseChessRules.js';
import { PIECE_HEIGHT, PIECE_RADIUS } from './BoardRenderer.js';

export const CHAR_ATLAS_VFS_PATH = '/Assets/textures/chinese_chess_chars_512.ktx2';

/** 每个棋子编码在 4×4 图集中的 [col, row] 格坐标 */
export const PIECE_ATLAS_CELLS = Object.freeze({
  [makePiece(Side.RED, PieceType.GENERAL)]:  [0, 0], // 帅
  [makePiece(Side.RED, PieceType.ADVISOR)]:  [1, 0], // 仕
  [makePiece(Side.RED, PieceType.ELEPHANT)]: [2, 0], // 相
  [makePiece(Side.RED, PieceType.CHARIOT)]:  [3, 0], // 车
  [makePiece(Side.RED, PieceType.HORSE)]:    [0, 1], // 马
  [makePiece(Side.RED, PieceType.CANNON)]:   [1, 1], // 炮
  [makePiece(Side.RED, PieceType.SOLDIER)]:  [2, 1], // 兵

  [makePiece(Side.BLACK, PieceType.GENERAL)]:  [3, 1], // 将
  [makePiece(Side.BLACK, PieceType.ADVISOR)]:  [0, 2], // 士
  [makePiece(Side.BLACK, PieceType.ELEPHANT)]: [1, 2], // 象
  [makePiece(Side.BLACK, PieceType.CHARIOT)]:  [3, 0], // 车
  [makePiece(Side.BLACK, PieceType.HORSE)]:    [0, 1], // 马
  [makePiece(Side.BLACK, PieceType.CANNON)]:   [2, 2], // 砲
  [makePiece(Side.BLACK, PieceType.SOLDIER)]:  [3, 2], // 卒
});

/**
 * 棋子顶面自定义 WGSL Shader Hook（接入 OWGE DeferredRenderer G-Buffer）：
 * - `mat.baseColor.rgb`：棋面象牙/木纹底色
 * - `mat.custom0.rgb`：字形与双圆环着色（红方朱红 / 黑方墨黑）
 * - `mat.uvOffsetScale`：4×4 图集子格 UV 偏移与缩放 (uOff, vOff, 0.25, 0.25)
 * - `albedoTex`：共享单张 `chinese_chess_chars_512.png` 字符图集（透明底白字）
 */
export const PieceFaceShader = {
  id: 'chinese_chess_piece_face_atlas',
  alphaMask: false,
  doubleSided: false,
  skinned: false,
  code: /* wgsl */ `
fn user_vertex(in : VertexInput, node : SceneNode, instanceIdx : u32) -> VertexSurface {
    return default_vertex(in);
}

fn user_fragment(in : VertexOut, mat : MaterialData) -> SurfaceOutput {
    var surf = default_fragment(in, mat);
    let localUV = in.uv;
    let p = localUV - vec2f(0.5, 0.5);
    let r = length(p);

    // 象牙木底色 + 柔和径向明暗
    let radial = smoothstep(0.0, 0.52, r);
    var col = mat.baseColor.rgb * mix(1.06, 0.84, radial);

    let ink = mat.custom0.rgb;

    // 传统双圆环刻线
    let outerRing = smoothstep(0.458, 0.448, r) * smoothstep(0.418, 0.428, r);
    let innerRing = smoothstep(0.400, 0.393, r) * smoothstep(0.378, 0.385, r);
    let ringMask = clamp(outerRing + innerRing * 0.85, 0.0, 1.0);
    col = mix(col, ink, ringMask);

    // 中心区域采样 4x4 字符图集对应格点（缩放至 0.72 避免字形碰到内圆环）
    let glyphLocal = (localUV - vec2f(0.5, 0.5)) / 0.72 + vec2f(0.5, 0.5);
    let inGlyphBox = step(0.0, glyphLocal.x) * step(glyphLocal.x, 1.0)
                   * step(0.0, glyphLocal.y) * step(glyphLocal.y, 1.0);
    let clampedLocal = clamp(glyphLocal, vec2f(0.02, 0.02), vec2f(0.98, 0.98));
    let atlasUV = clampedLocal * mat.uvOffsetScale.zw + mat.uvOffsetScale.xy;
    let glyphSample = sampleAlbedo(atlasUV);
    let glyphAlpha = glyphSample.a * inGlyphBox;

    col = mix(col, ink, glyphAlpha);

    surf.albedo = col;
    surf.alpha = 1.0;
    surf.roughness = mix(mat.roughness, 0.28, clamp(glyphAlpha + ringMask, 0.0, 1.0));
    return surf;
}
`,
};

export class PieceFactory {
  /**
   * @param {import('/LastDance/src/resource/ResourceManager.js').ResourceManager} resources
   */
  constructor(resources) {
    this.resources = resources;
    this.pieceMesh = null;
    this.atlasTexture = null;
    this.atlasSampler = null;
    this.redBodyMat = null;
    this.blackBodyMat = null;
    /** @type {Map<number, any>} pieceCode -> topCap material */
    this.topMaterials = new Map();
  }

  /**
   * @param {string} [atlasPath] VFS 逻辑路径（由 HttpFileSystem 提供）
   */
  async init(atlasPath = CHAR_ATLAS_VFS_PATH) {
    // 1. 圆柱形棋子网格（双 SubMesh：0=侧面+底面，1=顶面贴图）
    this.pieceMesh = createCylinderMesh(this.resources, 'ChineseChess_PieceCylinder', {
      radiusTop: PIECE_RADIUS * 0.96,
      radiusBottom: PIECE_RADIUS,
      height: PIECE_HEIGHT,
      segments: 36,
      splitTopCap: true,
    });

    // 2. 通过 ResourceManager + VFS(HttpFileSystem) 加载 512×512 字符图集（全场景单张共享纹理）
    this.atlasSampler = this.resources.getSampler({
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
      magFilter: 'linear',
      minFilter: 'linear',
      mipmapFilter: 'linear',
    });
    this.atlasTexture = await this.resources.loadTexture(atlasPath, {
      colorSpace: 'srgb',
      mipmapped: true,
      persistent: true,
    });

    // 3. 棋子侧面/底面材质
    this.redBodyMat = this.resources.createMaterial({
      label: 'ChineseChess_RedPieceBody',
      effect: DefaultPBRShader,
      baseColor: [0.68, 0.22, 0.14, 1.0],
      metallic: 0.05,
      roughness: 0.42,
      persistent: true,
    });

    this.blackBodyMat = this.resources.createMaterial({
      label: 'ChineseChess_BlackPieceBody',
      effect: DefaultPBRShader,
      baseColor: [0.16, 0.18, 0.22, 1.0],
      metallic: 0.08,
      roughness: 0.38,
      persistent: true,
    });

    // 4. 为 14 种棋子创建共享图集、独立 UV 偏移与红/黑染色的顶面材质
    for (const [codeStr, [col, row]] of Object.entries(PIECE_ATLAS_CELLS)) {
      const code = Number(codeStr);
      const side = getPieceSide(code);
      const isRed = side === Side.RED;

      const topMat = this.resources.createMaterial({
        label: `ChineseChess_TopMat_${code}`,
        effect: PieceFaceShader,
        baseColor: isRed ? [0.95, 0.87, 0.70, 1.0] : [0.90, 0.86, 0.76, 1.0],
        custom0: isRed ? [0.74, 0.09, 0.08, 1.0] : [0.09, 0.11, 0.14, 1.0],
        metallic: 0.02,
        roughness: 0.46,
        uvTransform: {
          offset: [col * 0.25, row * 0.25],
          scale: [0.25, 0.25],
          rotation: 0,
        },
        textures: { albedo: this.atlasTexture },
        sampler: this.atlasSampler,
        persistent: true,
      });

      this.topMaterials.set(code, topMat);
    }
  }

  /**
   * 获取指定棋子编码的 [侧面材质, 顶面材质]。
   * @param {number} pieceCode
   * @returns {any[]}
   */
  getMaterialsForPiece(pieceCode) {
    const side = getPieceSide(pieceCode);
    const body = side === Side.RED ? this.redBodyMat : this.blackBodyMat;
    const top = this.topMaterials.get(pieceCode) || body;
    return [body, top];
  }
}
