import assert from 'node:assert/strict';
import {
  BOARD_CELLS,
  GameStatus,
  PieceType,
  Side,
  applyMove,
  cellIndex,
  createInitialBoard,
  getLegalMoves,
  isInCheck,
  makePiece,
} from '../common/ChineseChessRules.js';
import {
  ChineseChessMsgType,
  decodeGameState,
  decodeMoveReq,
  decodeMoveResult,
  decodeSeat,
  encodeGameState,
  encodeMoveReq,
  encodeMoveResult,
  encodeSeat,
} from '../common/ChineseChessProtocol.js';
import { Camera } from '../../../LastDance/src/scene/Camera.js';

// 1. 开局 32 子校验
{
  const board = createInitialBoard();
  let count = 0;
  for (let i = 0; i < BOARD_CELLS; i++) {
    if (board[i] !== 0) count++;
  }
  assert.equal(count, 32, 'Initial board must contain 32 pieces');

  // 开局红炮 (1,7) 应该可以平炮到中路 (4,7)，也可以打掉黑马 (1,0)
  const cannonMoves = getLegalMoves(board, 1, 7);
  assert.ok(cannonMoves.some((m) => m.col === 4 && m.row === 7), 'Red cannon can move to center (4,7)');
  assert.ok(cannonMoves.some((m) => m.col === 1 && m.row === 0), 'Red cannon can capture black horse at (1,0)');

  // 开局红马 (1,9) 只能跳 (0,7) 和 (2,7)
  const horseMoves = getLegalMoves(board, 1, 9);
  assert.equal(horseMoves.length, 2);
}

// 2. 蹩马腿 & 塞象眼 & 象不过河
{
  const board = new Uint8Array(BOARD_CELLS);
  board[cellIndex(4, 9)] = makePiece(Side.RED, PieceType.GENERAL);
  board[cellIndex(4, 0)] = makePiece(Side.BLACK, PieceType.GENERAL);
  board[cellIndex(4, 5)] = makePiece(Side.RED, PieceType.HORSE);
  // 四个方向全部蹩马腿
  board[cellIndex(4, 4)] = makePiece(Side.RED, PieceType.SOLDIER);
  board[cellIndex(4, 6)] = makePiece(Side.RED, PieceType.SOLDIER);
  board[cellIndex(3, 5)] = makePiece(Side.RED, PieceType.SOLDIER);
  board[cellIndex(5, 5)] = makePiece(Side.RED, PieceType.SOLDIER);
  assert.equal(getLegalMoves(board, 4, 5).length, 0, 'Completely blocked horse has 0 moves');

  // 红相在 (2,5)，不能过河去 (0,3) 或 (4,3)，只能回 (0,7)/(4,7)；若 (3,6) 塞象眼则不能去 (4,7)
  board[cellIndex(2, 5)] = makePiece(Side.RED, PieceType.ELEPHANT);
  board[cellIndex(3, 6)] = makePiece(Side.BLACK, PieceType.SOLDIER);
  const eleMoves = getLegalMoves(board, 2, 5);
  assert.deepEqual(eleMoves, [{ col: 0, row: 7 }], 'Elephant cannot cross river or jump blocked eye');
}

// 3. 将帅照面禁手（不能移开唯一挡在中间的子）
{
  const board = new Uint8Array(BOARD_CELLS);
  board[cellIndex(4, 9)] = makePiece(Side.RED, PieceType.GENERAL);
  board[cellIndex(4, 0)] = makePiece(Side.BLACK, PieceType.GENERAL);
  board[cellIndex(4, 5)] = makePiece(Side.RED, PieceType.CHARIOT);
  // 红车若横向离开第 4 列会导致将帅照面，故只能沿第 4 列纵走
  const chariotMoves = getLegalMoves(board, 4, 5);
  assert.ok(chariotMoves.every((m) => m.col === 4), 'Chariot pinned by flying general cannot leave col 4');
}

// 4. 绝杀判定（双车错）
{
  const board = new Uint8Array(BOARD_CELLS);
  board[cellIndex(3, 9)] = makePiece(Side.RED, PieceType.GENERAL);
  board[cellIndex(4, 0)] = makePiece(Side.BLACK, PieceType.GENERAL);
  board[cellIndex(2, 1)] = makePiece(Side.RED, PieceType.CHARIOT);
  board[cellIndex(6, 2)] = makePiece(Side.RED, PieceType.CHARIOT);
  // 红车 (6,2) -> (6,0) 形成双车错绝杀
  const res = applyMove(board, Side.RED, 6, 2, 6, 0);
  assert.equal(res.ok, true);
  assert.equal(res.winner, Side.RED);
  assert.equal(isInCheck(board, Side.BLACK), true);
}

// 5. 二进制协议编解码校验
{
  const moveBuf = encodeMoveReq(1, 7, 4, 7);
  assert.deepEqual(decodeMoveReq(moveBuf), { fromCol: 1, fromRow: 7, toCol: 4, toRow: 7 });

  const seatBuf = encodeSeat({ seat: Side.RED, redPlayerId: 1, blackPlayerId: 2, spectatorCount: 3 });
  assert.deepEqual(decodeSeat(seatBuf), { seat: Side.RED, redPlayerId: 1, blackPlayerId: 2, spectatorCount: 3 });

  const board = createInitialBoard();
  const stateBuf = encodeGameState({
    turn: Side.BLACK,
    status: GameStatus.PLAYING,
    winner: Side.NONE,
    inCheckSide: Side.NONE,
    lastMove: { fromCol: 1, fromRow: 7, toCol: 4, toRow: 7 },
    moveCount: 1,
    board,
  });
  assert.equal(new Uint8Array(stateBuf)[0], ChineseChessMsgType.S2C_STATE);
  const decoded = decodeGameState(stateBuf);
  assert.equal(decoded.turn, Side.BLACK);
  assert.equal(decoded.moveCount, 1);
  assert.deepEqual(decoded.lastMove, { fromCol: 1, fromRow: 7, toCol: 4, toRow: 7 });
  assert.deepEqual(decoded.board, board);

  const resBuf = encodeMoveResult(true, 0);
  assert.deepEqual(decodeMoveResult(resBuf), { ok: true, reasonCode: 0 });
}

// 6. Camera.screenPointToRay + rayIntersectPlaneY（验证引擎新增拾取能力）
{
  const cam = new Camera({ eye: [0, 10, 10], target: [0, 0, 0] });
  cam.updateMatrices(16 / 9);
  const centerRay = cam.screenPointToRay(0, 0);
  const hit = Camera.rayIntersectPlaneY(centerRay, 0);
  assert.ok(hit !== null, 'Center ray should hit y=0 plane');
  assert.ok(Math.abs(hit[0]) < 1e-4 && Math.abs(hit[2]) < 1e-4, `Expected (0,0,0), got (${hit})`);
}

console.log('[chinese_chess_rules.test] All assertions passed!');
