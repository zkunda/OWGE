/**
 * ChineseChessApp：基于 OWGE 引擎与 OWGE Server 的 3D 联网中国象棋 Web 客户端。
 *
 * 核心特性：
 * - 棋盘使用 `Lines3D` 绘制，棋子为圆柱形网格（支持外部贴图热替换）；
 * - 点击己方棋子选中后，在所有合法可移动位置渲染绿色虚影圆柱模型（`Primitives3D`）；
 * - 未选中己方棋子时可自由拖拽绕棋盘中心旋转镜头，选中后锁定镜头以便精准落子；
 * - 通过 OWGE `NetClient` 二进制协议接入 `projects/ChineseChess/server/index.js`（底层为 OWGE `createBattleServer`）；
 * - 支持 `?local=1` 或离线时点击“本地双人试玩”在单窗口内体验完整规则与交互。
 */

import { Engine } from '/LastDance/src/Engine.js';
import { Camera } from '/LastDance/src/scene/Camera.js';
import { NetClient } from '/LastDance/src/net/NetClient.js';
import { HttpFileSystem } from '/LastDance/src/resource/HttpFileSystem.js';
import { Quat } from '/LastDance/src/math/Math.js';
import { ClientType } from '/shared/protocol/Codec.js';

import {
  BOARD_CELLS,
  BOARD_COLS,
  BOARD_ROWS,
  GameStatus,
  Side,
  applyMove,
  cellIndex,
  createInitialBoard,
  getLegalMoves,
  getPieceSide,
  oppositeSide,
} from '../common/ChineseChessRules.js';
import {
  RestartEventType,
  ChineseChessMsgType,
  decodeGameState,
  decodeMoveResult,
  decodeRestartEvent,
  decodeSeat,
  decodeSelectBroadcast,
  encodeMoveReq,
  encodeResignReq,
  encodeRestartReq,
  encodeRestartResponse,
  encodeSelectReq,
} from '../common/ChineseChessProtocol.js';
import {
  BoardRenderer,
  PIECE_HEIGHT,
  PIECE_RADIUS,
  boardToWorld,
  worldToBoard,
} from './BoardRenderer.js';
import { PieceFactory } from './PieceFactory.js';
import { OrbitController } from './OrbitController.js';

const SIDE_NAME = {
  [Side.NONE]: '观战',
  [Side.RED]: '红方',
  [Side.BLACK]: '黑方',
};

const RED_ROT = Quat.identity();
const BLACK_ROT = Quat.fromAxisAngle(new Float32Array(4), [0, 1, 0], Math.PI);

/**
 * 吃子球形鲜红色 GPU 粒子特效（约 1.55~1.95 秒消散，飞行半径严格限制在 2 倍棋子半径以内）。
 */
const CaptureBurstParticleEffect = {
  id: 'chinese_chess_capture_sphere_red',
  blend: 'alpha',
  spawn: /* wgsl */ `
fn user_particle_spawn(p : ptr<function, Particle>, emitter : EmitterData, rng : ptr<function, u32>) {
    let origin = engine_getNodeWorldPoint(emitter.nodeId, emitter.localOffset);

    // 球面均匀随机方向（略微抬高垂直分量，避免大部分贴地被棋子遮挡）
    let theta = engine_rand(rng) * 6.2831853;
    let u = engine_rand(rng) * 1.75 - 0.75;
    let uClamped = clamp(u, -1.0, 1.0);
    let rHoriz = sqrt(max(1.0 - uClamped * uClamped, 0.0));
    let dir = normalize(vec3f(rHoriz * cos(theta), uClamped, rHoriz * sin(theta)));

    let speed = mix(emitter.speedMin, emitter.speedMax, engine_rand(rng));
    let life = mix(emitter.minLife, emitter.maxLife, engine_rand(rng));

    // 明艳鲜红色（高饱和正红 ~ 绯红亮星，经 ToneMapping 后仍保持鲜红）
    let tintMix = engine_rand(rng);
    let vividRed = mix(vec3f(2.0, 0.05, 0.06), vec3f(2.6, 0.16, 0.10), tintMix);

    (*p).position = origin + dir * (0.08 * engine_rand(rng));
    (*p).originPos = origin;
    (*p).velocity = dir * speed;
    (*p).life = life;
    (*p).maxLife = life;
    (*p).size = emitter.startSize * mix(0.75, 1.35, engine_rand(rng));
    (*p).color = vec4f(vividRed, 1.0);
    (*p).custom = vec4f(vividRed, (*p).size);
    (*p).rotation = engine_rand(rng) * 6.2831853;
    (*p).angularVel = (engine_rand(rng) - 0.5) * 6.0;
    (*p).seed = *rng;
    (*p).flags = 1u;
}
`,
  update: /* wgsl */ `
fn user_particle_update(p : ptr<function, Particle>, emitter : EmitterData, dt : f32, time : f32) {
    let lightGravity = vec3f(0.0, -1.2, 0.0);
    (*p).velocity = ((*p).velocity + lightGravity * dt) * exp(-emitter.drag * dt);
    (*p).position += (*p).velocity * dt;

    // 防止穿过棋盘表面
    if ((*p).position.y < 0.08) {
        (*p).position.y = 0.08;
        (*p).velocity.y = abs((*p).velocity.y) * 0.3;
    }

    // 严格约束在 2 倍棋子半径球壳内（emitter.custom0.x）
    let maxRadius = max(emitter.custom0.x, 0.1);
    let offset = (*p).position - (*p).originPos;
    let dist = length(offset);
    if (dist > maxRadius) {
        (*p).position = (*p).originPos + offset * (maxRadius / dist);
        (*p).velocity *= 0.2;
    }

    let t = clamp(1.0 - ((*p).life / max((*p).maxLife, 1e-4)), 0.0, 1.0);
    let baseSize = max((*p).custom.w, emitter.startSize);
    (*p).size = mix(baseSize, emitter.endSize, t);
    let fade = 1.0 - t * t;
    (*p).color = vec4f(mix((*p).custom.rgb, emitter.endColor.rgb, t * 0.35), fade);
}
`,
  fragment: /* wgsl */ `
fn user_particle_fragment(in : ParticleVSOut, emitter : EmitterData) -> vec4f {
    let d = length(in.uv - vec2f(0.5)) * 2.0;
    let disc = 1.0 - smoothstep(0.45, 1.0, d);
    return vec4f(in.color.rgb, in.color.a * disc);
}
`,
};

export class ChineseChessApp {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{
   *   statusEl?: HTMLElement | null,
   *   bannerEl?: HTMLElement | null,
   *   hintEl?: HTMLElement | null,
   * }} [ui]
   */
  constructor(canvas, ui = {}) {
    this.canvas = canvas;
    this.ui = ui;

    this.camera = new Camera({
      name: 'ChineseChessCamera',
      fovY: (42 * Math.PI) / 180,
      near: 0.1,
      far: 120.0,
      eye: [0, 10.5, 9.5],
      target: [0, 0, 0],
    });

    this.engine = new Engine(canvas, {
      mountAssets: false,
      onUpdate: (timeSec, deltaSec) => this._onUpdate(timeSec, deltaSec),
      getCameras: () => [this.camera],
      onHudTick: () => this._updateUI(),
    });

    /** @type {import('/LastDance/src/scene/Scene.js').Scene | null} */
    this.scene = null;
    /** @type {BoardRenderer | null} */
    this.boardRenderer = null;
    /** @type {PieceFactory | null} */
    this.pieceFactory = null;
    /** @type {OrbitController | null} */
    this.orbit = null;
    /** @type {NetClient | null} */
    this.net = null;
    /** @type {import('/LastDance/src/scene/GPUParticleSystem.js').ParticleEmitter | null} */
    this.captureEmitter = null;

    // 对局状态
    this.localMode = false;
    this.mySeat = Side.NONE;
    this.redPlayerId = 0;
    this.blackPlayerId = 0;
    this.spectatorCount = 0;
    this.board = createInitialBoard();
    this.turn = Side.RED;
    this.status = GameStatus.WAITING;
    this.winner = Side.NONE;
    this.inCheckSide = Side.NONE;
    this.lastMove = null;
    this.moveCount = 0;
    this.toastText = '';
    this.toastTimer = 0;

    // 己方选中与合法走法
    /** @type {{ col: number, row: number } | null} */
    this.selected = null;
    /** @type {Array<{ col: number, row: number }>} */
    this.legalMoves = [];

    // 对方选子同步（震动 + 红色可移动虚影）
    /** @type {{ side: number, col: number, row: number } | null} */
    this.remoteSelected = null;
    /** @type {Array<{ col: number, row: number }>} */
    this.remoteLegalMoves = [];

    // 棋子 SceneNode 池（索引 0..89 对应当前格点上的 nodeId 与 pieceCode）
    /** @type {Array<{ nodeId: number, code: number } | null>} */
    this.cellNodes = new Array(BOARD_CELLS).fill(null);

    // 被吃掉的棋子战利品区（按吃子方排在各自棋盘后面，每行 9 颗，满行自动换行）
    /** @type {{ [Side.RED]: Array<{ nodeId: number, code: number }>, [Side.BLACK]: Array<{ nodeId: number, code: number }> }} */
    this.capturedTrays = {
      [Side.RED]: [],
      [Side.BLACK]: [],
    };

    // 走子平滑弧线动画 & 被吃棋子飞入战利品区动画
    /** @type {{ nodeId: number, fromPos: [number,number,number], toPos: [number,number,number], rot: Float32Array, elapsed: number, duration: number } | null} */
    this.moveAnim = null;
    /** @type {Array<{ nodeId: number, fromPos: [number,number,number], toPos: [number,number,number], rot: Float32Array, elapsed: number, duration: number, arcHeight: number }>} */
    this.captureAnims = [];

    this._hasOrientedForSeat = false;
  }

  async init() {
    await this.engine.init();
    const { gpu, resources } = this.engine;

    // 通过引擎 VFS + HttpFileSystem 挂载象棋项目运行期资产目录（Assets/）
    const httpFS = new HttpFileSystem({
      baseUrl: '.',
      label: 'ChineseChessHttpFS',
    });
    await httpFS.loadIndex('./Assets/index.json');
    resources.vfs.mount('/Assets/', httpFS, 10);

    this.scene = await this.engine.createScene({ name: 'ChineseChessScene', maxPages: 32 });
    this.scene.dirLight.direction = [-0.42, -0.86, -0.35];
    this.scene.dirLight.color = [1.0, 0.97, 0.92];
    this.scene.dirLight.intensity = 2.9;
    this.scene.dirLight.shadowExtent = 10.5;
    this.scene.ambient = { color: [0.28, 0.30, 0.36], intensity: 0.78 };

    this.boardRenderer = new BoardRenderer(gpu, resources, this.scene);
    await this.boardRenderer.init();

    this.pieceFactory = new PieceFactory(resources);
    await this.pieceFactory.init();
    this.boardRenderer.addRiverCharacters(this.pieceFactory.atlasTexture, this.pieceFactory.atlasSampler);

    // 吃子瞬时爆发球形鲜红 GPU 粒子发射器（最大飞行半径 = 2 × 棋子半径，持续 1.55 ~ 1.95s）
    this.captureEmitter = await this.scene.createParticleEmitter({
      effect: CaptureBurstParticleEffect,
      maxParticles: 512,
      emitting: false,
      rate: 0,
      startColor: [2.2, 0.06, 0.06, 1.0],
      endColor: [1.1, 0.02, 0.03, 0.0],
      startSize: 0.48,
      endSize: 0.12,
      minLife: 1.55,
      maxLife: 1.95,
      speedMin: 1.5,
      speedMax: 3.4,
      drag: 4.2,
      softDistance: 0.0,
      custom0: [PIECE_RADIUS * 2.0, 0, 0, 0],
    });

    this.orbit = new OrbitController(this.canvas, this.camera, {
      target: [0, 0, 0],
      yaw: 0,
      pitch: 0.92,
      distance: 13.5,
      onClick: (x, y) => this._handleCanvasClick(x, y),
      onCancel: () => this.clearSelection(),
    });

    this.engine.setActiveScene(this.scene);
    this._syncPieceNodes();

    const params = new URLSearchParams(window.location.search || '');
    if (params.get('local') === '1') {
      this.enableLocalMode();
    } else {
      this._connectNetwork();
    }

    this._updateUI();
  }

  start() {
    this.engine.start();
  }

  _connectNetwork() {
    this.localMode = false;
    this.net?.dispose();
    this.net = new NetClient({
      clientType: ClientType.WEB,
      onStatusChange: () => this._updateUI(),
      onWelcome: () => {
        this._showToast('已连接到 OWGE 象棋服务器');
        this._updateUI();
      },
      onMessage: (msgType, buf) => this._handleNetMessage(msgType, buf),
    });
    this.net.connect();
  }

  /**
   * 切换至本地热座试玩模式（无需启动服务端也可测试 3D 棋盘、选子、绿色虚影、旋转镜头）。
   */
  enableLocalMode() {
    this.net?.dispose();
    this.net = null;
    this.localMode = true;
    this.mySeat = Side.RED;
    this.board = createInitialBoard();
    this.turn = Side.RED;
    this.status = GameStatus.PLAYING;
    this.winner = Side.NONE;
    this.inCheckSide = Side.NONE;
    this.lastMove = null;
    this.moveCount = 0;
    this.clearSelection(false);
    this._clearRemoteSelection();
    this._clearCapturedTrays();
    this._hideRestartDialog();
    this._syncPieceNodes();
    this._showToast('已进入本地双人热座模式（红黑交替落子）');
    this._updateUI();
  }

  reconnectOnline() {
    this.clearSelection();
    this._hasOrientedForSeat = false;
    this._connectNetwork();
    this._updateUI();
  }

  requestRestart() {
    if (this.localMode) {
      this.enableLocalMode();
      return;
    }
    if (this.mySeat === Side.NONE) return;
    this.net?.sendBinary(encodeRestartReq());
  }

  /**
   * 响应对方发来的重新开局请求。
   * @param {boolean} accept
   */
  respondRestart(accept) {
    this._hideRestartDialog();
    if (this.localMode) return;
    this.net?.sendBinary(encodeRestartResponse(accept));
  }

  _showRestartDialog(requesterSide) {
    const { restartDialogEl, restartDialogTextEl } = this.ui;
    if (restartDialogTextEl) {
      restartDialogTextEl.textContent = `对方（${SIDE_NAME[requesterSide] || '对手'}）请求重新开局，是否同意？`;
    }
    restartDialogEl?.classList.add('visible');
  }

  _hideRestartDialog() {
    this.ui.restartDialogEl?.classList.remove('visible');
  }

  requestResign() {
    if (this.localMode) {
      if (this.status === GameStatus.PLAYING) {
        this.winner = oppositeSide(this.turn);
        this.status = GameStatus.FINISHED;
        this.clearSelection();
        this._updateUI();
      }
      return;
    }
    this.net?.sendBinary(encodeResignReq());
  }

  resetCamera() {
    const yaw = !this.localMode && this.mySeat === Side.BLACK ? Math.PI : 0;
    this.orbit?.setPreset(yaw, 0.92, 13.5);
  }

  /**
   * @param {number} msgType
   * @param {ArrayBuffer} buf
   */
  _handleNetMessage(msgType, buf) {
    if (msgType === ChineseChessMsgType.S2C_SEAT) {
      const info = decodeSeat(buf);
      const prevSeat = this.mySeat;
      this.mySeat = info.seat;
      this.redPlayerId = info.redPlayerId;
      this.blackPlayerId = info.blackPlayerId;
      this.spectatorCount = info.spectatorCount;

      if (!this._hasOrientedForSeat || prevSeat !== info.seat) {
        this._hasOrientedForSeat = true;
        const defaultYaw = info.seat === Side.BLACK ? Math.PI : 0;
        this.orbit?.setPreset(defaultYaw, 0.92, 13.5);
      }
      this._updateUI();
      return;
    }

    if (msgType === ChineseChessMsgType.S2C_STATE) {
      const state = decodeGameState(buf);
      const prevMoveCount = this.moveCount;
      this.board = state.board;
      this.turn = state.turn;
      this.status = state.status;
      this.winner = state.winner;
      this.inCheckSide = state.inCheckSide;
      this.lastMove = state.lastMove;
      this.moveCount = state.moveCount;

      this.clearSelection(false);
      this._clearRemoteSelection();
      if (state.moveCount === 0) {
        this._clearCapturedTrays();
      }
      const animateLast = state.moveCount > prevMoveCount && state.lastMove !== null;
      this._syncPieceNodes(animateLast ? state.lastMove : null);
      this._updateUI();
      return;
    }

    if (msgType === ChineseChessMsgType.S2C_SELECT) {
      const sel = decodeSelectBroadcast(buf);
      if (sel.side === this.mySeat && this.mySeat !== Side.NONE) {
        return;
      }
      this._applyRemoteSelection(sel.hasSelection ? sel : null);
      return;
    }

    if (msgType === ChineseChessMsgType.S2C_RESTART_EVENT) {
      const ev = decodeRestartEvent(buf);
      if (ev.eventType === RestartEventType.REQUESTED) {
        if (ev.requesterSide === this.mySeat) {
          this._showToast('已发送重新开局请求，等待对方同意…');
        } else if (this.mySeat !== Side.NONE && ev.requesterSide === oppositeSide(this.mySeat)) {
          this._showRestartDialog(ev.requesterSide);
        }
      } else if (ev.eventType === RestartEventType.ACCEPTED) {
        this._hideRestartDialog();
        this._showToast('双方已同意，重新开局！');
      } else if (ev.eventType === RestartEventType.REJECTED) {
        this._hideRestartDialog();
        if (ev.requesterSide === this.mySeat) {
          this._showToast('对方拒绝了重新开局请求');
        }
      } else {
        this._hideRestartDialog();
      }
      this._updateUI();
    }

    if (msgType === ChineseChessMsgType.S2C_MOVE_RESULT) {
      const res = decodeMoveResult(buf);
      if (!res.ok) {
        this._showToast('落子被服务器拒绝');
        this.clearSelection();
      }
    }
  }

  /**
   * 增量同步 3D 圆柱棋子节点：
   * - 正常走子直接复用原 SceneNode 并通过 `setLocalTransform` 平滑移动（吃子时仅销毁被吃掉的那 1 颗）；
   * - 重开/断线重连等全局变化仅对差异格点做增删，避免全量重建触发多余的 DrawBucket 变动。
   * @param {{ fromCol: number, fromRow: number, toCol: number, toRow: number } | null} [animMove=null]
   */
  _syncPieceNodes(animMove = null) {
    if (!this.scene || !this.pieceFactory) return;

    const baseY = PIECE_HEIGHT * 0.5;

    // 若上一步动画尚未播完，先立即对齐到目标位置
    if (this.moveAnim) {
      this.scene.setLocalTransform(this.moveAnim.nodeId, {
        pos: this.moveAnim.toPos,
        rot: this.moveAnim.rot,
      });
      this.moveAnim = null;
    }

    // 1. 走子快路径：直接把起点格的 SceneNode 移到终点格，零节点重建；被吃棋子飞到吃子方棋盘后方排列
    if (animMove) {
      const fromIdx = cellIndex(animMove.fromCol, animMove.fromRow);
      const toIdx = cellIndex(animMove.toCol, animMove.toRow);
      const movingEntry = this.cellNodes[fromIdx];
      if (movingEntry && this.board[fromIdx] === 0 && this.board[toIdx] === movingEntry.code) {
        const capturedEntry = this.cellNodes[toIdx];
        if (capturedEntry) {
          this.cellNodes[toIdx] = null;
          const capturerSide = getPieceSide(movingEntry.code);
          this._sendCapturedPieceToTray(capturedEntry, capturerSide, animMove.toCol, animMove.toRow);
        }
        this.cellNodes[fromIdx] = null;
        this.cellNodes[toIdx] = movingEntry;

        const rot = getPieceSide(movingEntry.code) === Side.BLACK ? BLACK_ROT : RED_ROT;
        const fromPos = boardToWorld(animMove.fromCol, animMove.fromRow, baseY);
        const toPos = boardToWorld(animMove.toCol, animMove.toRow, baseY);
        this.scene.setLocalTransform(movingEntry.nodeId, { pos: fromPos, rot });
        this.moveAnim = {
          nodeId: movingEntry.nodeId,
          fromPos,
          toPos,
          rot,
          elapsed: 0,
          duration: 0.22,
        };
      }
    }

    // 2. 差异兜底同步（仅处理编码不一致的格点：重开、断线重连、首次开局等）
    for (let r = 0; r < BOARD_ROWS; r++) {
      for (let c = 0; c < BOARD_COLS; c++) {
        const idx = cellIndex(c, r);
        const wantCode = this.board[idx];
        const cur = this.cellNodes[idx];

        if (cur && cur.code === wantCode) {
          continue;
        }

        if (cur) {
          this.scene.destroyNode(cur.nodeId);
          this.cellNodes[idx] = null;
        }

        if (wantCode !== 0) {
          const rot = getPieceSide(wantCode) === Side.BLACK ? BLACK_ROT : RED_ROT;
          const pos = boardToWorld(c, r, baseY);
          const mats = this.pieceFactory.getMaterialsForPiece(wantCode);
          const nodeId = this.scene.createMeshNode({
            mesh: this.pieceFactory.pieceMesh,
            materials: mats,
            pos,
            rot,
            scale: [1, 1, 1],
            castShadow: true,
          });
          this.cellNodes[idx] = { nodeId, code: wantCode };

          if (animMove && !this.moveAnim && animMove.toCol === c && animMove.toRow === r) {
            const fromPos = boardToWorld(animMove.fromCol, animMove.fromRow, baseY);
            this.scene.setLocalTransform(nodeId, { pos: fromPos, rot });
            this.moveAnim = {
              nodeId,
              fromPos,
              toPos: pos,
              rot,
              elapsed: 0,
              duration: 0.22,
            };
          }
        }
      }
    }

    this._syncHighlights();
  }

  _getControllableSide() {
    if (this.status !== GameStatus.PLAYING) return Side.NONE;
    if (this.localMode) return this.turn;
    if (this.mySeat !== Side.NONE && this.mySeat === this.turn) return this.mySeat;
    return Side.NONE;
  }

  /**
   * @param {number} clientX
   * @param {number} clientY
   */
  _handleCanvasClick(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = 1 - ((clientY - rect.top) / rect.height) * 2;

    const ray = this.camera.screenPointToRay(ndcX, ndcY);
    const hit = Camera.rayIntersectPlaneY(ray, PIECE_HEIGHT * 0.5);
    if (!hit) {
      this.clearSelection();
      return;
    }

    const cell = worldToBoard(hit[0], hit[2]);
    if (!cell) {
      this.clearSelection();
      return;
    }

    const controllableSide = this._getControllableSide();
    if (controllableSide === Side.NONE) {
      this.clearSelection();
      return;
    }

    const clickedCode = this.board[cellIndex(cell.col, cell.row)];
    const clickedSide = getPieceSide(clickedCode);

    // 若已选中己方棋子：优先检查是否点击了绿色虚影合法落子点
    if (this.selected) {
      if (this.selected.col === cell.col && this.selected.row === cell.row) {
        this.clearSelection();
        return;
      }

      const isLegalDest = this.legalMoves.some((m) => m.col === cell.col && m.row === cell.row);
      if (isLegalDest) {
        this._submitMove(this.selected.col, this.selected.row, cell.col, cell.row);
        return;
      }
    }

    // 点击己方棋子 -> 选中并展示绿色虚影
    if (clickedSide === controllableSide) {
      this._selectCell(cell.col, cell.row);
    } else {
      this.clearSelection();
    }
  }

  _selectCell(col, row) {
    // 先放下旧选中棋子
    if (this.selected) {
      this._setPieceLift(this.selected.col, this.selected.row, false);
    }

    this.selected = { col, row };
    this.legalMoves = getLegalMoves(this.board, col, row);
    this._setPieceLift(col, row, true);

    // 选中己方棋子时锁定镜头旋转，避免点击落点时误旋转
    this.orbit?.setOrbitEnabled(false);
    if (!this.localMode) {
      this.net?.sendBinary(encodeSelectReq(true, col, row));
    }
    this._syncHighlights();
    this._updateUI();
  }

  clearSelection(notifyRemote = true) {
    const hadSelection = this.selected !== null;
    if (this.selected) {
      this._setPieceLift(this.selected.col, this.selected.row, false);
      this.selected = null;
    }
    this.legalMoves = [];
    // 未选中己方棋子时恢复自由绕棋盘中心旋转镜头
    this.orbit?.setOrbitEnabled(true);
    if (notifyRemote && hadSelection && !this.localMode) {
      this.net?.sendBinary(encodeSelectReq(false, 0, 0));
    }
    this._syncHighlights();
    this._updateUI();
  }

  /**
   * 应用对方选子状态（显示红色可移动虚影并驱动棋子震动）。
   * @param {{ side: number, col: number, row: number } | null} sel
   */
  _applyRemoteSelection(sel) {
    // 先把之前震动的棋子复位到静止坐标
    this._restoreRemotePieceTransform();
    if (!sel) {
      this.remoteSelected = null;
      this.remoteLegalMoves = [];
    } else {
      this.remoteSelected = { side: sel.side, col: sel.col, row: sel.row };
      this.remoteLegalMoves = getLegalMoves(this.board, sel.col, sel.row);
    }
    this._syncHighlights();
  }

  _clearRemoteSelection() {
    this._restoreRemotePieceTransform();
    this.remoteSelected = null;
    this.remoteLegalMoves = [];
  }

  _restoreRemotePieceTransform() {
    if (!this.remoteSelected || !this.scene) return;
    const { col, row } = this.remoteSelected;
    const entry = this.cellNodes[cellIndex(col, row)];
    if (!entry) return;
    if (this.moveAnim && this.moveAnim.nodeId === entry.nodeId) return;
    const rot = getPieceSide(entry.code) === Side.BLACK ? BLACK_ROT : RED_ROT;
    this.scene.setLocalTransform(entry.nodeId, {
      pos: boardToWorld(col, row, PIECE_HEIGHT * 0.5),
      rot,
    });
  }

  /**
   * 将被吃掉的棋子飞到吃子方棋盘后方按顺序排列（每行 9 颗，满行自动排下一行）。
   * @param {{ nodeId: number, code: number }} entry
   * @param {number} capturerSide
   * @param {number} fromCol
   * @param {number} fromRow
   */
  _sendCapturedPieceToTray(entry, capturerSide, fromCol, fromRow) {
    const tray = this.capturedTrays[capturerSide];
    if (!tray) {
      this.scene?.destroyNode(entry.nodeId);
      return;
    }
    const slotIndex = tray.length;
    tray.push(entry);

    const PER_ROW = BOARD_COLS; // 每行 9 颗，与棋盘宽度对齐
    const rowIdx = Math.floor(slotIndex / PER_ROW);
    const colIdx = slotIndex % PER_ROW;
    const baseY = PIECE_HEIGHT * 0.5;

    let toX;
    let toZ;
    if (capturerSide === Side.RED) {
      // 排在红方棋盘后方（+Z 侧，从左到右，满行继续往 +Z 排第二行）
      toX = -4.0 + colIdx * 1.0;
      toZ = 5.8 + rowIdx * 1.0;
    } else {
      // 排在黑方棋盘后方（-Z 侧，从黑方视角左到右，满行继续往 -Z 排第二行）
      toX = 4.0 - colIdx * 1.0;
      toZ = -5.8 - rowIdx * 1.0;
    }

    const fromPos = boardToWorld(fromCol, fromRow, baseY);
    const toPos = [toX, baseY, toZ];
    const rot = getPieceSide(entry.code) === Side.BLACK ? BLACK_ROT : RED_ROT;

    // 在吃子目标格点上方触发鲜红色球形 GPU 粒子爆发
    this.captureEmitter?.burst(120, [fromPos[0], PIECE_HEIGHT * 1.55, fromPos[2]]);

    this.captureAnims.push({
      nodeId: entry.nodeId,
      fromPos,
      toPos,
      rot,
      elapsed: 0,
      duration: 0.48,
      arcHeight: 1.65,
    });
  }

  _clearCapturedTrays() {
    this.captureAnims.length = 0;
    for (const side of [Side.RED, Side.BLACK]) {
      const tray = this.capturedTrays[side];
      for (let i = 0; i < tray.length; i++) {
        this.scene?.destroyNode(tray[i].nodeId);
      }
      tray.length = 0;
    }
  }

  _setPieceLift(col, row, lifted) {
    if (!this.scene) return;
    const entry = this.cellNodes[cellIndex(col, row)];
    if (!entry) return;
    const y = PIECE_HEIGHT * 0.5 + (lifted ? 0.10 : 0);
    this.scene.setLocalTransform(entry.nodeId, { pos: boardToWorld(col, row, y) });
  }

  _submitMove(fromCol, fromRow, toCol, toRow) {
    if (this.localMode) {
      const res = applyMove(this.board, this.turn, fromCol, fromRow, toCol, toRow);
      if (!res.ok) {
        this.clearSelection();
        return;
      }
      this.moveCount++;
      this.lastMove = { fromCol, fromRow, toCol, toRow };
      this.turn = res.nextTurn;
      this.inCheckSide = res.inCheckSide;
      if (res.winner !== Side.NONE) {
        this.winner = res.winner;
        this.status = GameStatus.FINISHED;
      }
      this.clearSelection(false);
      this._syncPieceNodes(this.lastMove);
      this._updateUI();
      return;
    }

    this.net?.sendBinary(encodeMoveReq(fromCol, fromRow, toCol, toRow));
    this.clearSelection(false);
  }

  _syncHighlights() {
    this.boardRenderer?.updateHighlights({
      selected: this.selected,
      legalMoves: this.legalMoves,
      remoteSelected: this.remoteSelected,
      remoteLegalMoves: this.remoteLegalMoves,
      lastMove: this.lastMove,
      board: this.board,
    });
  }

  _showToast(msg) {
    this.toastText = msg;
    this.toastTimer = 2.6;
  }

  _onUpdate(timeSec, deltaSec) {
    const gpu = this.engine.gpu;
    const aspect = gpu ? gpu.width / Math.max(1, gpu.height) : 16 / 9;
    this.orbit?.update(deltaSec, aspect);

    // 走子抛物线动画
    if (this.moveAnim && this.scene) {
      const a = this.moveAnim;
      a.elapsed += deltaSec;
      const u = Math.min(1, a.elapsed / a.duration);
      const ease = 1 - Math.pow(1 - u, 3);
      const arcY = Math.sin(u * Math.PI) * 0.42;
      const x = a.fromPos[0] + (a.toPos[0] - a.fromPos[0]) * ease;
      const y = a.fromPos[1] + (a.toPos[1] - a.fromPos[1]) * ease + arcY;
      const z = a.fromPos[2] + (a.toPos[2] - a.fromPos[2]) * ease;
      this.scene.setLocalTransform(a.nodeId, { pos: [x, y, z], rot: a.rot });
      if (u >= 1) {
        this.moveAnim = null;
      }
    }

    // 被吃棋子飞往吃子方棋盘后方排列动画
    if (this.captureAnims.length > 0 && this.scene) {
      for (let i = this.captureAnims.length - 1; i >= 0; i--) {
        const a = this.captureAnims[i];
        a.elapsed += deltaSec;
        const u = Math.min(1, a.elapsed / a.duration);
        const ease = 1 - Math.pow(1 - u, 3);
        const arcY = Math.sin(u * Math.PI) * a.arcHeight;
        const x = a.fromPos[0] + (a.toPos[0] - a.fromPos[0]) * ease;
        const y = a.fromPos[1] + (a.toPos[1] - a.fromPos[1]) * ease + arcY;
        const z = a.fromPos[2] + (a.toPos[2] - a.fromPos[2]) * ease;
        this.scene.setLocalTransform(a.nodeId, { pos: [x, y, z], rot: a.rot });
        if (u >= 1) {
          this.captureAnims.splice(i, 1);
        }
      }
    }

    // 对方选中棋子高频震动动画
    if (this.remoteSelected && this.scene) {
      const { col, row } = this.remoteSelected;
      const entry = this.cellNodes[cellIndex(col, row)];
      if (entry && (!this.moveAnim || this.moveAnim.nodeId !== entry.nodeId)) {
        const [bx, , bz] = boardToWorld(col, row, 0);
        const shakeX = Math.sin(timeSec * 46) * 0.036;
        const shakeZ = Math.cos(timeSec * 39) * 0.036;
        const liftY = PIECE_HEIGHT * 0.5 + 0.06 + Math.abs(Math.sin(timeSec * 22)) * 0.035;
        this.scene.setLocalTransform(entry.nodeId, {
          pos: [bx + shakeX, liftY, bz + shakeZ],
        });
      }
    }

    if (this.toastTimer > 0) {
      this.toastTimer = Math.max(0, this.toastTimer - deltaSec);
      if (this.toastTimer === 0) {
        this.toastText = '';
        this._updateUI();
      }
    }
  }

  _updateUI() {
    const { statusEl, bannerEl } = this.ui;
    if (statusEl) {
      const netLine = this.localMode
        ? '模式：本地双人热座'
        : `联机：${this.net ? this.net.getStatusText() : '未连接'}`;
      const seatLine = this.localMode
        ? `当前操作：${SIDE_NAME[this.turn]}`
        : `我的阵营：${SIDE_NAME[this.mySeat]}  |  红方 #${this.redPlayerId || '-'} vs 黑方 #${this.blackPlayerId || '-'}${this.spectatorCount > 0 ? `  |  观战 ${this.spectatorCount}` : ''}`;
      statusEl.textContent = `${netLine}\n${seatLine}\n回合：${SIDE_NAME[this.turn]}  |  步数：${this.moveCount}  |  FPS: ${this.engine.currentFps}`;
    }

    if (bannerEl) {
      let text = '';
      let tone = 'info';
      if (!this.localMode && this.net?.state !== 'connected') {
        text = '正在连接 OWGE 象棋服务器…（也可点击右上角“本地试玩”）';
        tone = 'warn';
      } else if (this.status === GameStatus.WAITING) {
        text = '等待另一位玩家加入对局…（新开一个浏览器标签页即可红黑对战）';
        tone = 'warn';
      } else if (this.status === GameStatus.FINISHED) {
        text = `对局结束：${SIDE_NAME[this.winner]} 获胜！`;
        tone = 'win';
      } else if (this.inCheckSide !== Side.NONE) {
        text = `将军！${SIDE_NAME[this.inCheckSide]} 被将军，请应将`;
        tone = 'danger';
      } else if (this.toastText) {
        text = this.toastText;
        tone = 'info';
      } else if (this._getControllableSide() !== Side.NONE) {
        // 己方正常操作时隐藏底部提示条
        text = '';
      } else {
        text = `等待对方（${SIDE_NAME[this.turn]}）落子…`;
        tone = 'info';
      }
      bannerEl.style.display = text ? '' : 'none';
      bannerEl.textContent = text;
      bannerEl.dataset.tone = tone;
    }
  }

  dispose() {
    this.net?.dispose();
    this.orbit?.dispose();
    this.boardRenderer?.dispose();
    this.engine.dispose();
  }
}
