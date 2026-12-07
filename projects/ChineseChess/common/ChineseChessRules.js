/**
 * 中国象棋规则引擎（前后端同构纯 JS ESM，无平台依赖）。
 *
 * 棋盘坐标约定：
 * - col ∈ [0..8]（9 列，从左到右）
 * - row ∈ [0..9]（10 行，row 0..4 为黑方半场，row 5..9 为红方半场）
 * - 楚河汉界位于 row 4 与 row 5 之间
 * - 棋盘存储为 Uint8Array(90)，索引 idx = row * 9 + col
 */

export const BOARD_COLS = 9;
export const BOARD_ROWS = 10;
export const BOARD_CELLS = BOARD_COLS * BOARD_ROWS;

export const Side = Object.freeze({
  NONE: 0,
  RED: 1,
  BLACK: 2,
});

export const PieceType = Object.freeze({
  NONE: 0,
  GENERAL: 1,  // 帥 / 將
  ADVISOR: 2,  // 仕 / 士
  ELEPHANT: 3, // 相 / 象
  HORSE: 4,    // 傌 / 馬
  CHARIOT: 5,  // 俥 / 車
  CANNON: 6,   // 炮 / 砲
  SOLDIER: 7,  // 兵 / 卒
});

export const GameStatus = Object.freeze({
  WAITING: 0,
  PLAYING: 1,
  FINISHED: 2,
});

export const PIECE_LABELS = Object.freeze({
  [Side.RED]: {
    [PieceType.GENERAL]: '帥',
    [PieceType.ADVISOR]: '仕',
    [PieceType.ELEPHANT]: '相',
    [PieceType.HORSE]: '傌',
    [PieceType.CHARIOT]: '俥',
    [PieceType.CANNON]: '炮',
    [PieceType.SOLDIER]: '兵',
  },
  [Side.BLACK]: {
    [PieceType.GENERAL]: '將',
    [PieceType.ADVISOR]: '士',
    [PieceType.ELEPHANT]: '象',
    [PieceType.HORSE]: '馬',
    [PieceType.CHARIOT]: '車',
    [PieceType.CANNON]: '砲',
    [PieceType.SOLDIER]: '卒',
  },
});

export const PIECE_TEXTURE_KEYS = Object.freeze({
  [Side.RED]: {
    [PieceType.GENERAL]: 'red_general',
    [PieceType.ADVISOR]: 'red_advisor',
    [PieceType.ELEPHANT]: 'red_elephant',
    [PieceType.HORSE]: 'red_horse',
    [PieceType.CHARIOT]: 'red_chariot',
    [PieceType.CANNON]: 'red_cannon',
    [PieceType.SOLDIER]: 'red_soldier',
  },
  [Side.BLACK]: {
    [PieceType.GENERAL]: 'black_general',
    [PieceType.ADVISOR]: 'black_advisor',
    [PieceType.ELEPHANT]: 'black_elephant',
    [PieceType.HORSE]: 'black_horse',
    [PieceType.CHARIOT]: 'black_chariot',
    [PieceType.CANNON]: 'black_cannon',
    [PieceType.SOLDIER]: 'black_soldier',
  },
});

/**
 * @param {number} side
 * @param {number} type
 * @returns {number}
 */
export function makePiece(side, type) {
  if (side === Side.RED) return type;
  if (side === Side.BLACK) return 10 + type;
  return 0;
}

/**
 * @param {number} code
 * @returns {number}
 */
export function getPieceSide(code) {
  if (code >= 1 && code <= 7) return Side.RED;
  if (code >= 11 && code <= 17) return Side.BLACK;
  return Side.NONE;
}

/**
 * @param {number} code
 * @returns {number}
 */
export function getPieceType(code) {
  if (code >= 1 && code <= 7) return code;
  if (code >= 11 && code <= 17) return code - 10;
  return PieceType.NONE;
}

/**
 * @param {number} side
 * @returns {number}
 */
export function oppositeSide(side) {
  if (side === Side.RED) return Side.BLACK;
  if (side === Side.BLACK) return Side.RED;
  return Side.NONE;
}

/**
 * @param {number} col
 * @param {number} row
 * @returns {boolean}
 */
export function inBounds(col, row) {
  return col >= 0 && col < BOARD_COLS && row >= 0 && row < BOARD_ROWS;
}

/**
 * @param {number} col
 * @param {number} row
 * @returns {number}
 */
export function cellIndex(col, row) {
  return row * BOARD_COLS + col;
}

/**
 * @param {number} side
 * @param {number} col
 * @param {number} row
 * @returns {boolean}
 */
function inPalace(side, col, row) {
  if (col < 3 || col > 5) return false;
  if (side === Side.RED) return row >= 7 && row <= 9;
  if (side === Side.BLACK) return row >= 0 && row <= 2;
  return false;
}

/**
 * 创建标准开局棋盘。
 * @returns {Uint8Array}
 */
export function createInitialBoard() {
  const board = new Uint8Array(BOARD_CELLS);
  const put = (col, row, side, type) => {
    board[cellIndex(col, row)] = makePiece(side, type);
  };

  const backRank = [
    PieceType.CHARIOT,
    PieceType.HORSE,
    PieceType.ELEPHANT,
    PieceType.ADVISOR,
    PieceType.GENERAL,
    PieceType.ADVISOR,
    PieceType.ELEPHANT,
    PieceType.HORSE,
    PieceType.CHARIOT,
  ];

  // 黑方（row 0..4）
  for (let c = 0; c < BOARD_COLS; c++) {
    put(c, 0, Side.BLACK, backRank[c]);
  }
  put(1, 2, Side.BLACK, PieceType.CANNON);
  put(7, 2, Side.BLACK, PieceType.CANNON);
  for (let c = 0; c < BOARD_COLS; c += 2) {
    put(c, 3, Side.BLACK, PieceType.SOLDIER);
  }

  // 红方（row 5..9）
  for (let c = 0; c < BOARD_COLS; c++) {
    put(c, 9, Side.RED, backRank[c]);
  }
  put(1, 7, Side.RED, PieceType.CANNON);
  put(7, 7, Side.RED, PieceType.CANNON);
  for (let c = 0; c < BOARD_COLS; c += 2) {
    put(c, 6, Side.RED, PieceType.SOLDIER);
  }

  return board;
}

/**
 * 查找指定阵营的将/帅位置。
 * @param {Uint8Array} board
 * @param {number} side
 * @returns {{ col: number, row: number } | null}
 */
export function findGeneral(board, side) {
  const target = makePiece(side, PieceType.GENERAL);
  const rStart = side === Side.RED ? 7 : 0;
  const rEnd = side === Side.RED ? 9 : 2;
  for (let r = rStart; r <= rEnd; r++) {
    for (let c = 3; c <= 5; c++) {
      if (board[cellIndex(c, r)] === target) {
        return { col: c, row: r };
      }
    }
  }
  // 容错全盘扫描
  for (let r = 0; r < BOARD_ROWS; r++) {
    for (let c = 0; c < BOARD_COLS; c++) {
      if (board[cellIndex(c, r)] === target) {
        return { col: c, row: r };
      }
    }
  }
  return null;
}

/**
 * 检查双方将帅是否照面（同列且中间无任何棋子）。
 * @param {Uint8Array} board
 * @returns {boolean}
 */
export function areGeneralsFacing(board) {
  const redG = findGeneral(board, Side.RED);
  const blackG = findGeneral(board, Side.BLACK);
  if (!redG || !blackG) return false;
  if (redG.col !== blackG.col) return false;

  const col = redG.col;
  const minR = Math.min(redG.row, blackG.row);
  const maxR = Math.max(redG.row, blackG.row);
  for (let r = minR + 1; r < maxR; r++) {
    if (board[cellIndex(col, r)] !== 0) return false;
  }
  return true;
}

/**
 * 生成指定位置棋子的伪合法着法（不检查己方被将军与将帅照面）。
 * @param {Uint8Array} board
 * @param {number} col
 * @param {number} row
 * @returns {Array<{ col: number, row: number }>}
 */
export function getPseudoLegalMoves(board, col, row) {
  if (!inBounds(col, row)) return [];
  const code = board[cellIndex(col, row)];
  const side = getPieceSide(code);
  const type = getPieceType(code);
  if (side === Side.NONE) return [];

  /** @type {Array<{ col: number, row: number }>} */
  const moves = [];
  const canLand = (c, r) => inBounds(c, r) && getPieceSide(board[cellIndex(c, r)]) !== side;

  if (type === PieceType.GENERAL) {
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (const [dc, dr] of dirs) {
      const nc = col + dc;
      const nr = row + dr;
      if (inPalace(side, nc, nr) && canLand(nc, nr)) {
        moves.push({ col: nc, row: nr });
      }
    }
    return moves;
  }

  if (type === PieceType.ADVISOR) {
    const dirs = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
    for (const [dc, dr] of dirs) {
      const nc = col + dc;
      const nr = row + dr;
      if (inPalace(side, nc, nr) && canLand(nc, nr)) {
        moves.push({ col: nc, row: nr });
      }
    }
    return moves;
  }

  if (type === PieceType.ELEPHANT) {
    const dirs = [[2, 2], [2, -2], [-2, 2], [-2, -2]];
    for (const [dc, dr] of dirs) {
      const nc = col + dc;
      const nr = row + dr;
      if (!inBounds(nc, nr)) continue;
      // 象/相不可过河
      if (side === Side.RED && nr < 5) continue;
      if (side === Side.BLACK && nr > 4) continue;
      // 塞象眼检测
      const eyeC = col + (dc >> 1);
      const eyeR = row + (dr >> 1);
      if (board[cellIndex(eyeC, eyeR)] !== 0) continue;
      if (canLand(nc, nr)) {
        moves.push({ col: nc, row: nr });
      }
    }
    return moves;
  }

  if (type === PieceType.HORSE) {
    const steps = [
      { legC: 0, legR: -1, dc: -1, dr: -2 },
      { legC: 0, legR: -1, dc: 1, dr: -2 },
      { legC: 0, legR: 1, dc: -1, dr: 2 },
      { legC: 0, legR: 1, dc: 1, dr: 2 },
      { legC: -1, legR: 0, dc: -2, dr: -1 },
      { legC: -1, legR: 0, dc: -2, dr: 1 },
      { legC: 1, legR: 0, dc: 2, dr: -1 },
      { legC: 1, legR: 0, dc: 2, dr: 1 },
    ];
    for (const s of steps) {
      const lc = col + s.legC;
      const lr = row + s.legR;
      if (!inBounds(lc, lr) || board[cellIndex(lc, lr)] !== 0) continue;
      const nc = col + s.dc;
      const nr = row + s.dr;
      if (canLand(nc, nr)) {
        moves.push({ col: nc, row: nr });
      }
    }
    return moves;
  }

  if (type === PieceType.CHARIOT) {
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (const [dc, dr] of dirs) {
      let nc = col + dc;
      let nr = row + dr;
      while (inBounds(nc, nr)) {
        const target = board[cellIndex(nc, nr)];
        if (target === 0) {
          moves.push({ col: nc, row: nr });
        } else {
          if (getPieceSide(target) !== side) {
            moves.push({ col: nc, row: nr });
          }
          break;
        }
        nc += dc;
        nr += dr;
      }
    }
    return moves;
  }

  if (type === PieceType.CANNON) {
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (const [dc, dr] of dirs) {
      let nc = col + dc;
      let nr = row + dr;
      let jumped = false;
      while (inBounds(nc, nr)) {
        const target = board[cellIndex(nc, nr)];
        if (!jumped) {
          if (target === 0) {
            moves.push({ col: nc, row: nr });
          } else {
            jumped = true;
          }
        } else if (target !== 0) {
          if (getPieceSide(target) !== side) {
            moves.push({ col: nc, row: nr });
          }
          break;
        }
        nc += dc;
        nr += dr;
      }
    }
    return moves;
  }

  if (type === PieceType.SOLDIER) {
    const forwardDr = side === Side.RED ? -1 : 1;
    const crossedRiver = side === Side.RED ? row <= 4 : row >= 5;
    if (canLand(col, row + forwardDr)) {
      moves.push({ col, row: row + forwardDr });
    }
    if (crossedRiver) {
      if (canLand(col - 1, row)) moves.push({ col: col - 1, row });
      if (canLand(col + 1, row)) moves.push({ col: col + 1, row });
    }
    return moves;
  }

  return moves;
}

/**
 * 判断指定阵营的将/帅当前是否被将军。
 * @param {Uint8Array} board
 * @param {number} side
 * @returns {boolean}
 */
export function isInCheck(board, side) {
  const gen = findGeneral(board, side);
  if (!gen) return true;
  if (areGeneralsFacing(board)) return true;

  const enemy = oppositeSide(side);
  for (let r = 0; r < BOARD_ROWS; r++) {
    for (let c = 0; c < BOARD_COLS; c++) {
      const code = board[cellIndex(c, r)];
      if (getPieceSide(code) !== enemy) continue;
      const moves = getPseudoLegalMoves(board, c, r);
      for (let i = 0; i < moves.length; i++) {
        if (moves[i].col === gen.col && moves[i].row === gen.row) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * 获取指定位置棋子的全部严格合法着法（过滤送将、将帅照面）。
 * @param {Uint8Array} board
 * @param {number} col
 * @param {number} row
 * @returns {Array<{ col: number, row: number }>}
 */
export function getLegalMoves(board, col, row) {
  if (!inBounds(col, row)) return [];
  const fromIdx = cellIndex(col, row);
  const code = board[fromIdx];
  const side = getPieceSide(code);
  if (side === Side.NONE) return [];

  const pseudo = getPseudoLegalMoves(board, col, row);
  const legal = [];

  for (let i = 0; i < pseudo.length; i++) {
    const m = pseudo[i];
    const toIdx = cellIndex(m.col, m.row);
    const captured = board[toIdx];
    board[toIdx] = code;
    board[fromIdx] = 0;
    const ok = !areGeneralsFacing(board) && !isInCheck(board, side);
    board[fromIdx] = code;
    board[toIdx] = captured;
    if (ok) {
      legal.push(m);
    }
  }

  return legal;
}

/**
 * 检查指定阵营是否还有至少一步合法着法（无子可走即绝杀或困毙，均判负）。
 * @param {Uint8Array} board
 * @param {number} side
 * @returns {boolean}
 */
export function hasAnyLegalMove(board, side) {
  for (let r = 0; r < BOARD_ROWS; r++) {
    for (let c = 0; c < BOARD_COLS; c++) {
      if (getPieceSide(board[cellIndex(c, r)]) !== side) continue;
      if (getLegalMoves(board, c, r).length > 0) return true;
    }
  }
  return false;
}

/**
 * 校验并执行一步着法（返回执行结果，不修改非法棋盘）。
 * @param {Uint8Array} board
 * @param {number} turnSide
 * @param {number} fromCol
 * @param {number} fromRow
 * @param {number} toCol
 * @param {number} toRow
 * @returns {{
 *   ok: boolean,
 *   reason?: string,
 *   captured?: number,
 *   nextTurn?: number,
 *   inCheckSide?: number,
 *   winner?: number,
 * }}
 */
export function applyMove(board, turnSide, fromCol, fromRow, toCol, toRow) {
  if (!inBounds(fromCol, fromRow) || !inBounds(toCol, toRow)) {
    return { ok: false, reason: 'out_of_bounds' };
  }
  const fromIdx = cellIndex(fromCol, fromRow);
  const code = board[fromIdx];
  if (getPieceSide(code) !== turnSide) {
    return { ok: false, reason: 'not_your_piece' };
  }

  const legal = getLegalMoves(board, fromCol, fromRow);
  const found = legal.some((m) => m.col === toCol && m.row === toRow);
  if (!found) {
    return { ok: false, reason: 'illegal_move' };
  }

  const toIdx = cellIndex(toCol, toRow);
  const captured = board[toIdx];
  board[toIdx] = code;
  board[fromIdx] = 0;

  const nextTurn = oppositeSide(turnSide);
  const nextGeneralAlive = findGeneral(board, nextTurn) !== null;
  const nextInCheck = nextGeneralAlive ? isInCheck(board, nextTurn) : true;
  const nextHasMove = nextGeneralAlive ? hasAnyLegalMove(board, nextTurn) : false;

  let winner = Side.NONE;
  if (!nextGeneralAlive || !nextHasMove) {
    winner = turnSide;
  }

  return {
    ok: true,
    captured,
    nextTurn,
    inCheckSide: nextInCheck ? nextTurn : Side.NONE,
    winner,
  };
}
