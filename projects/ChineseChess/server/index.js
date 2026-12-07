/**
 * 中国象棋权威联机服务器：
 * 直接复用 OWGE 核心 `createBattleServer`（RFC 6455 二进制 WebSocket + HELLO/WELCOME/PING/PONG 隧道），
 * 零代码侵入引擎与服务端核心目录。
 *
 * 启动方式：
 *   node projects/ChineseChess/server/index.js
 *   PORT=9001 node projects/ChineseChess/server/index.js
 */

import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createBattleServer } from '../../../server/src/index.js';
import {
  GameStatus,
  Side,
  applyMove,
  cellIndex,
  createInitialBoard,
  getPieceSide,
  inBounds,
  oppositeSide,
} from '../common/ChineseChessRules.js';
import {
  MoveRejectReason,
  RestartEventType,
  ChineseChessMsgType,
  decodeMoveReq,
  decodeRestartResponse,
  decodeSelectReq,
  encodeGameState,
  encodeMoveResult,
  encodeRestartEvent,
  encodeSeat,
  encodeSelectBroadcast,
} from '../common/ChineseChessProtocol.js';

/**
 * 创建中国象棋联机服务器实例。
 * @param {{ host?: string, port?: number, quiet?: boolean }} [options]
 */
export function createChineseChessServer(options = {}) {
  const quiet = options.quiet ?? false;

  /** @type {any} */
  let redConn = null;
  /** @type {any} */
  let blackConn = null;

  const game = {
    board: createInitialBoard(),
    turn: Side.RED,
    status: GameStatus.WAITING,
    winner: Side.NONE,
    inCheckSide: Side.NONE,
    lastMove: null,
    moveCount: 0,
  };

  /** @type {{ side: number, hasSelection: boolean, col: number, row: number }} */
  const selection = {
    side: Side.NONE,
    hasSelection: false,
    col: 0,
    row: 0,
  };

  /** 当前发起重新开局请求的一方（Side.NONE 表示无待确认请求） */
  let pendingRestartSide = Side.NONE;

  const clearSelection = () => {
    selection.side = Side.NONE;
    selection.hasSelection = false;
    selection.col = 0;
    selection.row = 0;
  };

  const resetGame = () => {
    game.board = createInitialBoard();
    game.turn = Side.RED;
    game.winner = Side.NONE;
    game.inCheckSide = Side.NONE;
    game.lastMove = null;
    game.moveCount = 0;
    game.status = redConn && blackConn ? GameStatus.PLAYING : GameStatus.WAITING;
    pendingRestartSide = Side.NONE;
    clearSelection();
  };

  const getSeatOf = (conn) => {
    if (conn === redConn) return Side.RED;
    if (conn === blackConn) return Side.BLACK;
    return Side.NONE;
  };

  const broadcastSeats = (ctx) => {
    const redId = redConn ? (ctx.sessions.get(redConn)?.playerId ?? 0) : 0;
    const blackId = blackConn ? (ctx.sessions.get(blackConn)?.playerId ?? 0) : 0;
    let spectatorCount = 0;
    for (const conn of ctx.sessions.keys()) {
      if (conn !== redConn && conn !== blackConn) spectatorCount++;
    }
    for (const conn of ctx.sessions.keys()) {
      conn.sendBinary(
        encodeSeat({
          seat: getSeatOf(conn),
          redPlayerId: redId,
          blackPlayerId: blackId,
          spectatorCount,
        })
      );
    }
  };

  const broadcastState = (ctx) => {
    ctx.broadcast(encodeGameState(game));
  };

  const broadcastSelection = (ctx, excludeConn = null) => {
    ctx.broadcast(encodeSelectBroadcast(selection), excludeConn);
  };

  const battleServer = createBattleServer({
    host: options.host,
    port: options.port,
    tickRate: 30,
    quiet,
    onPlayerJoin(session, conn, ctx) {
      if (!redConn) {
        redConn = conn;
      } else if (!blackConn) {
        blackConn = conn;
      }

      if (redConn && blackConn && game.status === GameStatus.WAITING) {
        if (game.winner !== Side.NONE) {
          resetGame();
        } else {
          game.status = GameStatus.PLAYING;
        }
      }

      const seat = getSeatOf(conn);
      const seatName = seat === Side.RED ? 'RED' : seat === Side.BLACK ? 'BLACK' : 'SPECTATOR';
      ctx.log(`[ChineseChess] Player #${session.playerId} seated as ${seatName}`);

      broadcastSeats(ctx);
      broadcastState(ctx);
      if (selection.hasSelection) {
        conn.sendBinary(encodeSelectBroadcast(selection));
      }
    },

    onPlayerLeave(session, conn, ctx) {
      let seatChanged = false;
      if (conn === redConn) {
        redConn = null;
        seatChanged = true;
      } else if (conn === blackConn) {
        blackConn = null;
        seatChanged = true;
      }

      if (seatChanged && game.status === GameStatus.PLAYING) {
        game.status = GameStatus.WAITING;
      }
      if (seatChanged && selection.hasSelection) {
        clearSelection();
      }
      if (seatChanged && pendingRestartSide !== Side.NONE) {
        pendingRestartSide = Side.NONE;
        ctx.broadcast(encodeRestartEvent({ eventType: RestartEventType.NONE, requesterSide: Side.NONE }));
      }

      if (ctx.sessions.size === 0) {
        resetGame();
      } else {
        broadcastSeats(ctx);
        broadcastState(ctx);
        broadcastSelection(ctx);
      }
      ctx.log(`[ChineseChess] Player #${session.playerId} left`);
    },

    onMessage(session, conn, msgType, payload, ctx) {
      const seat = getSeatOf(conn);

      if (msgType === ChineseChessMsgType.C2S_MOVE) {
        if (seat === Side.NONE) {
          conn.sendBinary(encodeMoveResult(false, MoveRejectReason.SPECTATOR));
          return;
        }
        if (game.status !== GameStatus.PLAYING) {
          conn.sendBinary(encodeMoveResult(false, MoveRejectReason.NOT_PLAYING));
          return;
        }
        if (seat !== game.turn) {
          conn.sendBinary(encodeMoveResult(false, MoveRejectReason.NOT_YOUR_TURN));
          return;
        }

        let req;
        try {
          req = decodeMoveReq(payload);
        } catch {
          conn.sendBinary(encodeMoveResult(false, MoveRejectReason.ILLEGAL_MOVE));
          return;
        }

        const res = applyMove(
          game.board,
          seat,
          req.fromCol,
          req.fromRow,
          req.toCol,
          req.toRow
        );

        if (!res.ok) {
          conn.sendBinary(encodeMoveResult(false, MoveRejectReason.ILLEGAL_MOVE));
          return;
        }

        game.moveCount++;
        game.lastMove = {
          fromCol: req.fromCol,
          fromRow: req.fromRow,
          toCol: req.toCol,
          toRow: req.toRow,
        };
        game.turn = res.nextTurn;
        game.inCheckSide = res.inCheckSide;
        if (res.winner !== Side.NONE) {
          game.winner = res.winner;
          game.status = GameStatus.FINISHED;
        }

        conn.sendBinary(encodeMoveResult(true, MoveRejectReason.NONE));
        clearSelection();
        broadcastSelection(ctx);
        broadcastState(ctx);
        ctx.log(
          `[ChineseChess] Move #${game.moveCount} by Player #${session.playerId}: (${req.fromCol},${req.fromRow}) -> (${req.toCol},${req.toRow})`
        );
        return;
      }

      if (msgType === ChineseChessMsgType.C2S_SELECT) {
        if (seat === Side.NONE || game.status !== GameStatus.PLAYING || seat !== game.turn) {
          return;
        }
        let req;
        try {
          req = decodeSelectReq(payload);
        } catch {
          return;
        }
        if (req.hasSelection) {
          if (!inBounds(req.col, req.row)) return;
          if (getPieceSide(game.board[cellIndex(req.col, req.row)]) !== seat) return;
          selection.side = seat;
          selection.hasSelection = true;
          selection.col = req.col;
          selection.row = req.row;
        } else {
          clearSelection();
        }
        broadcastSelection(ctx, conn);
        return;
      }

      if (msgType === ChineseChessMsgType.C2S_RESTART) {
        if (seat === Side.NONE) return;
        const opponentConn = seat === Side.RED ? blackConn : redConn;
        // 房间内只有自己时直接重开；双方都在时需对方同意（若对方已发起请求则直接视为同意）
        if (!opponentConn || pendingRestartSide === oppositeSide(seat)) {
          const requester = pendingRestartSide !== Side.NONE ? pendingRestartSide : seat;
          resetGame();
          ctx.broadcast(encodeRestartEvent({ eventType: RestartEventType.ACCEPTED, requesterSide: requester }));
          broadcastSelection(ctx);
          broadcastState(ctx);
          ctx.log(`[ChineseChess] Game restarted (confirmed by Player #${session.playerId})`);
          return;
        }
        if (pendingRestartSide === seat) {
          return;
        }
        pendingRestartSide = seat;
        ctx.broadcast(encodeRestartEvent({ eventType: RestartEventType.REQUESTED, requesterSide: seat }));
        ctx.log(`[ChineseChess] Restart requested by Player #${session.playerId}`);
        return;
      }

      if (msgType === ChineseChessMsgType.C2S_RESTART_RESPONSE) {
        if (seat === Side.NONE || pendingRestartSide === Side.NONE) return;
        if (seat !== oppositeSide(pendingRestartSide)) return;
        let resp;
        try {
          resp = decodeRestartResponse(payload);
        } catch {
          return;
        }
        const requester = pendingRestartSide;
        pendingRestartSide = Side.NONE;
        if (resp.accept) {
          resetGame();
          ctx.broadcast(encodeRestartEvent({ eventType: RestartEventType.ACCEPTED, requesterSide: requester }));
          broadcastSelection(ctx);
          broadcastState(ctx);
          ctx.log(`[ChineseChess] Restart accepted by Player #${session.playerId}`);
        } else {
          ctx.broadcast(encodeRestartEvent({ eventType: RestartEventType.REJECTED, requesterSide: requester }));
          ctx.log(`[ChineseChess] Restart rejected by Player #${session.playerId}`);
        }
        return;
      }

      if (msgType === ChineseChessMsgType.C2S_RESIGN) {
        if (seat === Side.NONE || game.status !== GameStatus.PLAYING) return;
        game.winner = oppositeSide(seat);
        game.status = GameStatus.FINISHED;
        pendingRestartSide = Side.NONE;
        clearSelection();
        ctx.broadcast(encodeRestartEvent({ eventType: RestartEventType.NONE, requesterSide: Side.NONE }));
        broadcastSelection(ctx);
        broadcastState(ctx);
        ctx.log(`[ChineseChess] Player #${session.playerId} resigned`);
      }
    },
  });

  return {
    battleServer,
    game,
    start: () => battleServer.start(),
    stop: () => battleServer.stop(),
  };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const server = createChineseChessServer();
  server.start().catch((err) => {
    console.error('[ChineseChessServer] Failed to start:', err);
    process.exit(1);
  });

  const shutdown = async () => {
    await server.stop();
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}
