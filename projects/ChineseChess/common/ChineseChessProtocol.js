/**
 * 中国象棋扩展二进制协议编解码器（纯 JS 原生 ESM，前后端共用）。
 * 使用 MsgType >= 100 空间，与 OWGE 核心协议（1..5）完全正交无冲突。
 */

import { BOARD_CELLS } from './ChineseChessRules.js';

export const ChineseChessMsgType = Object.freeze({
  C2S_MOVE: 101,
  C2S_RESTART: 102,
  C2S_RESIGN: 103,
  C2S_SELECT: 104,
  C2S_RESTART_RESPONSE: 105,

  S2C_SEAT: 110,
  S2C_STATE: 111,
  S2C_MOVE_RESULT: 112,
  S2C_SELECT: 113,
  S2C_RESTART_EVENT: 114,
});

export const RestartEventType = Object.freeze({
  NONE: 0,
  REQUESTED: 1,
  ACCEPTED: 2,
  REJECTED: 3,
});

export const MoveRejectReason = Object.freeze({
  NONE: 0,
  NOT_PLAYING: 1,
  NOT_YOUR_TURN: 2,
  ILLEGAL_MOVE: 3,
  SPECTATOR: 4,
});

/**
 * @param {ArrayBuffer | ArrayBufferView} data
 * @returns {DataView}
 */
function toView(data) {
  if (data instanceof DataView) return data;
  if (data instanceof ArrayBuffer) return new DataView(data);
  if (ArrayBuffer.isView(data)) {
    return new DataView(data.buffer, data.byteOffset, data.byteLength);
  }
  throw new TypeError('[ChineseChessProtocol] Expected ArrayBuffer or ArrayBufferView');
}

/**
 * Client -> Server: MOVE (5 bytes)
 * @param {number} fromCol
 * @param {number} fromRow
 * @param {number} toCol
 * @param {number} toRow
 * @returns {ArrayBuffer}
 */
export function encodeMoveReq(fromCol, fromRow, toCol, toRow) {
  const buf = new ArrayBuffer(5);
  const v = new DataView(buf);
  v.setUint8(0, ChineseChessMsgType.C2S_MOVE);
  v.setUint8(1, fromCol & 0xff);
  v.setUint8(2, fromRow & 0xff);
  v.setUint8(3, toCol & 0xff);
  v.setUint8(4, toRow & 0xff);
  return buf;
}

/**
 * @param {ArrayBuffer | ArrayBufferView} data
 * @returns {{ fromCol: number, fromRow: number, toCol: number, toRow: number }}
 */
export function decodeMoveReq(data) {
  const v = toView(data);
  if (v.byteLength < 5 || v.getUint8(0) !== ChineseChessMsgType.C2S_MOVE) {
    throw new Error('[ChineseChessProtocol] Invalid C2S_MOVE packet');
  }
  return {
    fromCol: v.getUint8(1),
    fromRow: v.getUint8(2),
    toCol: v.getUint8(3),
    toRow: v.getUint8(4),
  };
}

/**
 * Client -> Server: RESTART (1 byte)
 * @returns {ArrayBuffer}
 */
export function encodeRestartReq() {
  const buf = new ArrayBuffer(1);
  new DataView(buf).setUint8(0, ChineseChessMsgType.C2S_RESTART);
  return buf;
}

/**
 * Client -> Server: RESIGN (1 byte)
 * @returns {ArrayBuffer}
 */
export function encodeResignReq() {
  const buf = new ArrayBuffer(1);
  new DataView(buf).setUint8(0, ChineseChessMsgType.C2S_RESIGN);
  return buf;
}

/**
 * Client -> Server: SELECT (4 bytes)
 * [0] u8 msgType = C2S_SELECT
 * [1] u8 hasSelection (0=取消选中, 1=选中)
 * [2] u8 col
 * [3] u8 row
 * @param {boolean} hasSelection
 * @param {number} [col=0]
 * @param {number} [row=0]
 * @returns {ArrayBuffer}
 */
export function encodeSelectReq(hasSelection, col = 0, row = 0) {
  const buf = new ArrayBuffer(4);
  const v = new DataView(buf);
  v.setUint8(0, ChineseChessMsgType.C2S_SELECT);
  v.setUint8(1, hasSelection ? 1 : 0);
  v.setUint8(2, col & 0xff);
  v.setUint8(3, row & 0xff);
  return buf;
}

/**
 * @param {ArrayBuffer | ArrayBufferView} data
 * @returns {{ hasSelection: boolean, col: number, row: number }}
 */
export function decodeSelectReq(data) {
  const v = toView(data);
  if (v.byteLength < 4 || v.getUint8(0) !== ChineseChessMsgType.C2S_SELECT) {
    throw new Error('[ChineseChessProtocol] Invalid C2S_SELECT packet');
  }
  return {
    hasSelection: v.getUint8(1) !== 0,
    col: v.getUint8(2),
    row: v.getUint8(3),
  };
}

/**
 * Server -> Client: SELECT (5 bytes)
 * [0] u8 msgType = S2C_SELECT
 * [1] u8 side (0=None, 1=Red, 2=Black)
 * [2] u8 hasSelection (0 or 1)
 * [3] u8 col
 * [4] u8 row
 * @param {{ side: number, hasSelection: boolean, col?: number, row?: number }} payload
 * @returns {ArrayBuffer}
 */
export function encodeSelectBroadcast({ side, hasSelection, col = 0, row = 0 }) {
  const buf = new ArrayBuffer(5);
  const v = new DataView(buf);
  v.setUint8(0, ChineseChessMsgType.S2C_SELECT);
  v.setUint8(1, side & 0xff);
  v.setUint8(2, hasSelection ? 1 : 0);
  v.setUint8(3, col & 0xff);
  v.setUint8(4, row & 0xff);
  return buf;
}

/**
 * @param {ArrayBuffer | ArrayBufferView} data
 * @returns {{ side: number, hasSelection: boolean, col: number, row: number }}
 */
export function decodeSelectBroadcast(data) {
  const v = toView(data);
  if (v.byteLength < 5 || v.getUint8(0) !== ChineseChessMsgType.S2C_SELECT) {
    throw new Error('[ChineseChessProtocol] Invalid S2C_SELECT packet');
  }
  return {
    side: v.getUint8(1),
    hasSelection: v.getUint8(2) !== 0,
    col: v.getUint8(3),
    row: v.getUint8(4),
  };
}

/**
 * Client -> Server: RESTART_RESPONSE (2 bytes)
 * [0] u8 msgType = C2S_RESTART_RESPONSE
 * [1] u8 accept (0=拒绝, 1=同意)
 * @param {boolean} accept
 * @returns {ArrayBuffer}
 */
export function encodeRestartResponse(accept) {
  const buf = new ArrayBuffer(2);
  const v = new DataView(buf);
  v.setUint8(0, ChineseChessMsgType.C2S_RESTART_RESPONSE);
  v.setUint8(1, accept ? 1 : 0);
  return buf;
}

/**
 * @param {ArrayBuffer | ArrayBufferView} data
 * @returns {{ accept: boolean }}
 */
export function decodeRestartResponse(data) {
  const v = toView(data);
  if (v.byteLength < 2 || v.getUint8(0) !== ChineseChessMsgType.C2S_RESTART_RESPONSE) {
    throw new Error('[ChineseChessProtocol] Invalid C2S_RESTART_RESPONSE packet');
  }
  return {
    accept: v.getUint8(1) !== 0,
  };
}

/**
 * Server -> Client: RESTART_EVENT (3 bytes)
 * [0] u8 msgType = S2C_RESTART_EVENT
 * [1] u8 eventType (RestartEventType)
 * [2] u8 requesterSide (Side)
 * @param {{ eventType: number, requesterSide?: number }} payload
 * @returns {ArrayBuffer}
 */
export function encodeRestartEvent({ eventType, requesterSide = 0 }) {
  const buf = new ArrayBuffer(3);
  const v = new DataView(buf);
  v.setUint8(0, ChineseChessMsgType.S2C_RESTART_EVENT);
  v.setUint8(1, eventType & 0xff);
  v.setUint8(2, requesterSide & 0xff);
  return buf;
}

/**
 * @param {ArrayBuffer | ArrayBufferView} data
 * @returns {{ eventType: number, requesterSide: number }}
 */
export function decodeRestartEvent(data) {
  const v = toView(data);
  if (v.byteLength < 3 || v.getUint8(0) !== ChineseChessMsgType.S2C_RESTART_EVENT) {
    throw new Error('[ChineseChessProtocol] Invalid S2C_RESTART_EVENT packet');
  }
  return {
    eventType: v.getUint8(1),
    requesterSide: v.getUint8(2),
  };
}

/**
 * Server -> Client: SEAT (8 bytes)
 * [0]    u8  msgType = S2C_SEAT
 * [1]    u8  seat (0=Spectator, 1=Red, 2=Black)
 * [2..3] u16 redPlayerId
 * [4..5] u16 blackPlayerId
 * [6..7] u16 spectatorCount
 * @param {{ seat: number, redPlayerId: number, blackPlayerId: number, spectatorCount: number }} payload
 * @returns {ArrayBuffer}
 */
export function encodeSeat({ seat, redPlayerId, blackPlayerId, spectatorCount }) {
  const buf = new ArrayBuffer(8);
  const v = new DataView(buf);
  v.setUint8(0, ChineseChessMsgType.S2C_SEAT);
  v.setUint8(1, seat & 0xff);
  v.setUint16(2, redPlayerId & 0xffff, true);
  v.setUint16(4, blackPlayerId & 0xffff, true);
  v.setUint16(6, spectatorCount & 0xffff, true);
  return buf;
}

/**
 * @param {ArrayBuffer | ArrayBufferView} data
 * @returns {{ seat: number, redPlayerId: number, blackPlayerId: number, spectatorCount: number }}
 */
export function decodeSeat(data) {
  const v = toView(data);
  if (v.byteLength < 8 || v.getUint8(0) !== ChineseChessMsgType.S2C_SEAT) {
    throw new Error('[ChineseChessProtocol] Invalid S2C_SEAT packet');
  }
  return {
    seat: v.getUint8(1),
    redPlayerId: v.getUint16(2, true),
    blackPlayerId: v.getUint16(4, true),
    spectatorCount: v.getUint16(6, true),
  };
}

/**
 * Server -> Client: STATE (14 + 90 = 104 bytes)
 * [0]      u8  msgType = S2C_STATE
 * [1]      u8  turn (1=Red, 2=Black)
 * [2]      u8  status (0=Waiting, 1=Playing, 2=Finished)
 * [3]      u8  winner (0=None, 1=Red, 2=Black)
 * [4]      u8  inCheckSide (0=None, 1=Red, 2=Black)
 * [5]      u8  hasLastMove (0 or 1)
 * [6]      u8  lastFromCol
 * [7]      u8  lastFromRow
 * [8]      u8  lastToCol
 * [9]      u8  lastToRow
 * [10..11] u16 moveCount
 * [12..13] u16 reserved
 * [14..103] u8[90] board
 *
 * @param {{
 *   turn: number,
 *   status: number,
 *   winner: number,
 *   inCheckSide: number,
 *   lastMove: { fromCol: number, fromRow: number, toCol: number, toRow: number } | null,
 *   moveCount: number,
 *   board: Uint8Array,
 * }} state
 * @returns {ArrayBuffer}
 */
export function encodeGameState(state) {
  const buf = new ArrayBuffer(14 + BOARD_CELLS);
  const v = new DataView(buf);
  v.setUint8(0, ChineseChessMsgType.S2C_STATE);
  v.setUint8(1, state.turn & 0xff);
  v.setUint8(2, state.status & 0xff);
  v.setUint8(3, state.winner & 0xff);
  v.setUint8(4, state.inCheckSide & 0xff);
  if (state.lastMove) {
    v.setUint8(5, 1);
    v.setUint8(6, state.lastMove.fromCol & 0xff);
    v.setUint8(7, state.lastMove.fromRow & 0xff);
    v.setUint8(8, state.lastMove.toCol & 0xff);
    v.setUint8(9, state.lastMove.toRow & 0xff);
  } else {
    v.setUint8(5, 0);
  }
  v.setUint16(10, state.moveCount & 0xffff, true);
  v.setUint16(12, 0, true);
  new Uint8Array(buf, 14, BOARD_CELLS).set(state.board.subarray(0, BOARD_CELLS));
  return buf;
}

/**
 * @param {ArrayBuffer | ArrayBufferView} data
 * @returns {{
 *   turn: number,
 *   status: number,
 *   winner: number,
 *   inCheckSide: number,
 *   lastMove: { fromCol: number, fromRow: number, toCol: number, toRow: number } | null,
 *   moveCount: number,
 *   board: Uint8Array,
 * }}
 */
export function decodeGameState(data) {
  const v = toView(data);
  if (v.byteLength < 14 + BOARD_CELLS || v.getUint8(0) !== ChineseChessMsgType.S2C_STATE) {
    throw new Error('[ChineseChessProtocol] Invalid S2C_STATE packet');
  }
  const hasLast = v.getUint8(5) !== 0;
  const board = new Uint8Array(BOARD_CELLS);
  for (let i = 0; i < BOARD_CELLS; i++) {
    board[i] = v.getUint8(14 + i);
  }
  return {
    turn: v.getUint8(1),
    status: v.getUint8(2),
    winner: v.getUint8(3),
    inCheckSide: v.getUint8(4),
    lastMove: hasLast
      ? {
          fromCol: v.getUint8(6),
          fromRow: v.getUint8(7),
          toCol: v.getUint8(8),
          toRow: v.getUint8(9),
        }
      : null,
    moveCount: v.getUint16(10, true),
    board,
  };
}

/**
 * Server -> Client: MOVE_RESULT (3 bytes)
 * @param {boolean} ok
 * @param {number} [reasonCode=0]
 * @returns {ArrayBuffer}
 */
export function encodeMoveResult(ok, reasonCode = MoveRejectReason.NONE) {
  const buf = new ArrayBuffer(3);
  const v = new DataView(buf);
  v.setUint8(0, ChineseChessMsgType.S2C_MOVE_RESULT);
  v.setUint8(1, ok ? 1 : 0);
  v.setUint8(2, reasonCode & 0xff);
  return buf;
}

/**
 * @param {ArrayBuffer | ArrayBufferView} data
 * @returns {{ ok: boolean, reasonCode: number }}
 */
export function decodeMoveResult(data) {
  const v = toView(data);
  if (v.byteLength < 3 || v.getUint8(0) !== ChineseChessMsgType.S2C_MOVE_RESULT) {
    throw new Error('[ChineseChessProtocol] Invalid S2C_MOVE_RESULT packet');
  }
  return {
    ok: v.getUint8(1) !== 0,
    reasonCode: v.getUint8(2),
  };
}
