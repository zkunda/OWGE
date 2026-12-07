import assert from 'node:assert/strict';
import { createChineseChessServer } from '../server/index.js';
import { NetClient } from '../../../LastDance/src/net/NetClient.js';
import { ClientType } from '../../../shared/protocol/Codec.js';
import { GameStatus, Side, cellIndex } from '../common/ChineseChessRules.js';
import {
  MoveRejectReason,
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

function waitFor(predicate, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      if (predicate()) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        reject(new Error('waitFor timeout'));
      }
    }, 15);
  });
}

function createTestClient(url) {
  const ctx = {
    seat: null,
    state: null,
    remoteSelect: null,
    restartEvent: null,
    moveResults: [],
    client: null,
  };
  ctx.client = new NetClient({
    url,
    clientType: ClientType.TEST,
    autoReconnect: false,
    pingIntervalMs: 60000,
    onMessage(msgType, buf) {
      if (msgType === ChineseChessMsgType.S2C_SEAT) {
        ctx.seat = decodeSeat(buf);
      } else if (msgType === ChineseChessMsgType.S2C_STATE) {
        ctx.state = decodeGameState(buf);
      } else if (msgType === ChineseChessMsgType.S2C_MOVE_RESULT) {
        ctx.moveResults.push(decodeMoveResult(buf));
      } else if (msgType === ChineseChessMsgType.S2C_SELECT) {
        ctx.remoteSelect = decodeSelectBroadcast(buf);
      } else if (msgType === ChineseChessMsgType.S2C_RESTART_EVENT) {
        ctx.restartEvent = decodeRestartEvent(buf);
      }
    },
  });
  ctx.client.connect();
  return ctx;
}

const server = createChineseChessServer({ host: '127.0.0.1', port: 0, quiet: true });
const addr = await server.start();
const wsUrl = `ws://127.0.0.1:${addr.port}`;

const p1 = createTestClient(wsUrl);
const p2 = createTestClient(wsUrl);

try {
  // 等待两位玩家分配红/黑座位并开局
  await waitFor(() => p1.seat && p2.seat && p1.state?.status === GameStatus.PLAYING && p2.state?.status === GameStatus.PLAYING);
  const red = p1.seat.seat === Side.RED ? p1 : p2;
  const black = p1.seat.seat === Side.BLACK ? p1 : p2;
  assert.equal(red.seat.seat, Side.RED);
  assert.equal(black.seat.seat, Side.BLACK);
  assert.equal(red.state.turn, Side.RED);

  // 黑方抢先落子 -> 必须被拒绝
  black.client.sendBinary(encodeMoveReq(1, 2, 4, 2));
  await waitFor(() => black.moveResults.length === 1);
  assert.equal(black.moveResults[0].ok, false);
  assert.equal(black.moveResults[0].reasonCode, MoveRejectReason.NOT_YOUR_TURN);

  // 红方选中炮 (1,7) -> 黑方应立即收到 S2C_SELECT 同步
  red.client.sendBinary(encodeSelectReq(true, 1, 7));
  await waitFor(() => black.remoteSelect && black.remoteSelect.hasSelection);
  assert.deepEqual(black.remoteSelect, { side: Side.RED, hasSelection: true, col: 1, row: 7 });

  // 红方当头炮 (1,7) -> (4,7) -> 合法并同步给双方，同时清空对方选子状态
  red.client.sendBinary(encodeMoveReq(1, 7, 4, 7));
  await waitFor(() => red.state.moveCount === 1 && black.state.moveCount === 1 && !black.remoteSelect.hasSelection);
  assert.equal(red.moveResults[0].ok, true);
  assert.equal(black.state.turn, Side.BLACK);
  assert.equal(black.state.board[cellIndex(1, 7)], 0);
  assert.notEqual(black.state.board[cellIndex(4, 7)], 0);

  // 黑方认输 -> 红方获胜
  black.client.sendBinary(encodeResignReq());
  await waitFor(() => red.state.status === GameStatus.FINISHED && black.state.status === GameStatus.FINISHED);
  assert.equal(red.state.winner, Side.RED);

  // 红方发起重新开局 -> 黑方拒绝 -> 不应重开
  red.client.sendBinary(encodeRestartReq());
  await waitFor(() => black.restartEvent?.eventType === RestartEventType.REQUESTED);
  assert.equal(black.restartEvent.requesterSide, Side.RED);
  assert.equal(red.state.status, GameStatus.FINISHED);

  black.client.sendBinary(encodeRestartResponse(false));
  await waitFor(() => red.restartEvent?.eventType === RestartEventType.REJECTED);
  assert.equal(red.state.status, GameStatus.FINISHED);

  // 红方再次发起重新开局 -> 黑方同意 -> 双方重开
  red.client.sendBinary(encodeRestartReq());
  await waitFor(() => black.restartEvent?.eventType === RestartEventType.REQUESTED);
  black.client.sendBinary(encodeRestartResponse(true));
  await waitFor(() => red.state.status === GameStatus.PLAYING && red.state.moveCount === 0);
  assert.equal(red.restartEvent.eventType, RestartEventType.ACCEPTED);
  assert.equal(black.state.turn, Side.RED);

  console.log('[chinese_chess_server.test] All networked multiplayer assertions passed!');
} finally {
  p1.client.dispose();
  p2.client.dispose();
  await server.stop();
}
