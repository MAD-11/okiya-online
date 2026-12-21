import { Board, Tile } from '../types/game';
import { checkWin, isValidMove } from './gameLogic';

export type PlayerColor = 'red' | 'black';
export type BotDifficulty = 'easy' | 'medium' | 'hard';

export interface BotMove {
  row: number;
  col: number;
  tile: Tile;
}

export const WIN_SCORE = 100000;
export const BLOCK_WIN_SCORE = 90000;
export const CREATE_THREE_SCORE = 1000;
export const BLOCK_THREE_SCORE = 800;
export const CREATE_TWO_SCORE = 40;
export const BLOCK_TWO_SCORE = 30;
export const CENTER_BONUS = 8;
export const FLEXIBILITY_BONUS = 2;

// ============================================================
// countLines — считаем ТОЛЬКО камни цвета и ТОЛЬКО соперника.
// Раньше "typeof c !== 'string'" считал Tile и null за камень соперника,
// из-за чего 3-в-линию никогда не детектилось.
// ============================================================
const countLineCells = (
  cells: unknown[],
  color: PlayerColor,
  oppColor: PlayerColor,
): { mine: number; opp: number } => {
  let mine = 0;
  let opp = 0;
  for (const c of cells) {
    if (c === color) mine++;
    else if (c === oppColor) opp++;
  }
  return { mine, opp };
};

export const countLines = (board: Board, color: PlayerColor, count: number): number => {
  const oppColor: PlayerColor = color === 'red' ? 'black' : 'red';
  let result = 0;
  const check = (cells: unknown[]) => {
    const { mine, opp } = countLineCells(cells, color, oppColor);
    if (mine === count && opp === 0) result++;
  };

  for (let i = 0; i < 4; i++) check(board[i]);
  for (let j = 0; j < 4; j++) check([board[0][j], board[1][j], board[2][j], board[3][j]]);
  check([board[0][0], board[1][1], board[2][2], board[3][3]]);
  check([board[0][3], board[1][2], board[2][1], board[3][0]]);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      check([board[r][c], board[r][c + 1], board[r + 1][c], board[r + 1][c + 1]]);
    }
  }
  return result;
};

const canWinNextMove = (board: Board, color: PlayerColor, last: Tile | null): boolean => {
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
    if (!isValidMove(board, r, c, last)) continue;
    const nb = board.map(row => [...row]);
    nb[r][c] = color;
    if (checkWin(nb, color)) return true;
  }
  return false;
};

export const getValidMoves = (board: Board, last: Tile | null): BotMove[] => {
  const moves: BotMove[] = [];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
    if (!isValidMove(board, r, c, last)) continue;
    moves.push({ row: r, col: c, tile: board[r][c] as Tile });
  }
  return moves;
};

export const isBoardFull = (board: Board): boolean =>
  board.every(row => row.every(cell => typeof cell === 'string'));

export const evaluatePosition = (
  board: Board,
  bot: PlayerColor,
  player: PlayerColor,
  last: Tile | null,
): number => {
  let score = 0;
  if (checkWin(board, bot)) return WIN_SCORE;
  if (checkWin(board, player)) return -WIN_SCORE;
  if (isBoardFull(board)) return 0;
  if (canWinNextMove(board, player, last)) score -= BLOCK_WIN_SCORE;

  score += countLines(board, bot, 3) * CREATE_THREE_SCORE;
  score += countLines(board, bot, 2) * CREATE_TWO_SCORE;
  score -= countLines(board, player, 3) * BLOCK_THREE_SCORE;
  score -= countLines(board, player, 2) * BLOCK_TWO_SCORE;

  for (const [r, c] of [[1, 1], [1, 2], [2, 1], [2, 2]] as const) {
    if (board[r][c] === bot) score += CENTER_BONUS;
    else if (board[r][c] === player) score -= CENTER_BONUS / 2;
  }

  // Больше ходов у оппонента = хуже для нас
  score -= getValidMoves(board, last).length * FLEXIBILITY_BONUS;

  return score;
};

export const minimax = (
  board: Board,
  depth: number,
  isBot: boolean,
  bot: PlayerColor,
  player: PlayerColor,
  last: Tile | null,
): number => {
  if (depth === 0) return evaluatePosition(board, bot, player, last);
  if (checkWin(board, bot)) return WIN_SCORE;
  if (checkWin(board, player)) return -WIN_SCORE;
  const moves = getValidMoves(board, last);
  if (moves.length === 0) {
    // Полная доска без победной линии — ничья, а не победа/поражение.
    if (isBoardFull(board)) return 0;
    // Ходов нет, но клетки остались — игрок, которому нечем ходить, проиграл.
    return isBot ? -WIN_SCORE : WIN_SCORE;
  }
  if (isBot) {
    let best = -Infinity;
    for (const m of moves) {
      const nb = board.map(row => [...row]);
      nb[m.row][m.col] = bot;
      best = Math.max(best, minimax(nb, depth - 1, false, bot, player, m.tile));
    }
    return best;
  }
  let worst = Infinity;
  for (const m of moves) {
    const nb = board.map(row => [...row]);
    nb[m.row][m.col] = player;
    worst = Math.min(worst, minimax(nb, depth - 1, true, bot, player, m.tile));
  }
  return worst;
};

export const chooseBotMove = (
  board: Board,
  difficulty: BotDifficulty,
  bot: PlayerColor,
  player: PlayerColor,
  last: Tile | null,
  random: () => number = Math.random,
): BotMove | null => {
  const moves = getValidMoves(board, last);
  if (moves.length === 0) return null;

  if (difficulty === 'easy') {
    return moves[Math.floor(random() * moves.length)];
  }

  // medium = смотрит на 1 свой ход; hard = на 1 свой + ответ соперника
  const depth = difficulty === 'hard' ? 2 : 1;
  let bestMoves: BotMove[] = [moves[0]];
  let bestScore = -Infinity;
  for (const m of moves) {
    const tb = board.map(r => [...r]);
    tb[m.row][m.col] = bot;
    const sc = minimax(tb, depth - 1, false, bot, player, m.tile);
    if (sc > bestScore) { bestScore = sc; bestMoves = [m]; }
    else if (Math.abs(sc - bestScore) < 0.1) bestMoves.push(m);
  }
  return bestMoves[Math.floor(random() * bestMoves.length)];
};
