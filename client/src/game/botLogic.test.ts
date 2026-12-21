import { describe, expect, test } from 'vitest';
import {
  chooseBotMove,
  countLines,
  evaluatePosition,
  isBoardFull,
  minimax,
  WIN_SCORE,
} from './botLogic';
import { Board, Plant, Symbol, Tile } from '../types/game';

const tile = (plant: Plant, symbol: Symbol): Tile => ({ plant, symbol });

const emptyBoard = (): Board =>
  Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => null));

// Полная доска без линий и квадратов 2x2 — корректная ничья.
const drawBoard = (): Board => {
  const board = emptyBoard();
  const pattern = [
    ['red', 'red', 'black', 'black'],
    ['black', 'black', 'red', 'red'],
    ['red', 'red', 'black', 'black'],
    ['black', 'black', 'red', 'red'],
  ] as const;
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) board[r][c] = pattern[r][c];
  }
  return board;
};

describe('botLogic: оценка позиции и ничьи', () => {
  test('полная доска без побед классифицируется как ничья (0)', () => {
    const board = drawBoard();
    expect(isBoardFull(board)).toBe(true);
    expect(evaluatePosition(board, 'black', 'red', null)).toBe(0);
    expect(minimax(board, 2, true, 'black', 'red', null)).toBe(0);
  });

  test('победа бота и победа игрока имеют крайние оценки', () => {
    const botWin = emptyBoard();
    for (let c = 0; c < 4; c++) botWin[0][c] = 'black';
    expect(evaluatePosition(botWin, 'black', 'red', null)).toBe(WIN_SCORE);

    const playerWin = emptyBoard();
    for (let r = 0; r < 4; r++) playerWin[r][3] = 'red';
    expect(evaluatePosition(playerWin, 'black', 'red', null)).toBe(-WIN_SCORE);
  });

  test('countLines считает только чистые линии без камней соперника', () => {
    const board = emptyBoard();
    board[0][0] = 'black';
    board[0][1] = 'black';
    board[0][2] = 'black';
    // Четвёртая клетка занята красным — линия не должна считаться.
    board[0][3] = 'red';
    expect(countLines(board, 'black', 3)).toBe(0);

    const clean = emptyBoard();
    clean[1][0] = 'black';
    clean[1][1] = 'black';
    clean[1][2] = 'black';
    expect(countLines(clean, 'black', 3)).toBe(1);
  });
});

describe('botLogic: выбор хода', () => {
  test('hard выбирает победный ход, если он есть', () => {
    const board = emptyBoard();
    board[0][0] = 'black';
    board[0][1] = 'black';
    board[0][2] = 'black';
    const winTile = tile('sakura', 'sun');
    board[0][3] = winTile;

    // Альтернативный легальный ход, не ведущий к победе.
    board[1][0] = tile('sakura', 'bird');

    const move = chooseBotMove(board, 'hard', 'black', 'red', winTile, () => 0);
    expect(move).not.toBeNull();
    expect({ row: move!.row, col: move!.col }).toEqual({ row: 0, col: 3 });
  });

  test('medium блокирует немедленную победу игрока', () => {
    const board = emptyBoard();
    board[0][0] = 'red';
    board[0][1] = 'red';
    board[0][2] = 'red';
    const last = tile('sakura', 'sun');
    board[0][3] = last; // клетка, куда красные иначе выиграют
    board[1][0] = tile('sakura', 'bird');
    board[1][1] = tile('sakura', 'rain');

    const move = chooseBotMove(board, 'medium', 'black', 'red', last, () => 0);
    expect(move).not.toBeNull();
    expect({ row: move!.row, col: move!.col }).toEqual({ row: 0, col: 3 });
  });

  test('easy возвращает легальный ход', () => {
    const board = emptyBoard();
    const last = tile('iris', 'rain');
    board[2][2] = tile('iris', 'sun');
    const move = chooseBotMove(board, 'easy', 'black', 'red', last, () => 0);
    expect(move).not.toBeNull();
    expect({ row: move!.row, col: move!.col }).toEqual({ row: 2, col: 2 });
  });

  test('при отсутствии легальных ходов возвращает null', () => {
    const board = emptyBoard();
    expect(chooseBotMove(board, 'hard', 'black', 'red', null)).toBeNull();
    expect(chooseBotMove(drawBoard(), 'hard', 'black', 'red', null)).toBeNull();
  });
});
