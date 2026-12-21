import { describe, expect, test } from 'vitest';
import { checkWin, initBoard, isValidMove } from './gameLogic';
import { Board } from '../types/game';

const emptyBoard = (): Board =>
  Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => null));

describe('client gameLogic', () => {
  test('initBoard создаёт 4x4 из 16 уникальных фишек', () => {
    const board = initBoard();
    expect(board).toHaveLength(4);
    expect(board.every(row => row.length === 4)).toBe(true);

    const keys = board.flat().map(cell => {
      expect(cell && typeof cell !== 'string').toBe(true);
      const tile = cell as { plant: string; symbol: string };
      return `${tile.plant}:${tile.symbol}`;
    });
    expect(new Set(keys).size).toBe(16);
  });

  test('первый ход разрешён только с края', () => {
    const board = initBoard();
    expect(isValidMove(board, 0, 0, null)).toBe(true);
    expect(isValidMove(board, 0, 3, null)).toBe(true);
    expect(isValidMove(board, 3, 0, null)).toBe(true);
    expect(isValidMove(board, 3, 3, null)).toBe(true);

    expect(isValidMove(board, 1, 1, null)).toBe(false);
    expect(isValidMove(board, 1, 2, null)).toBe(false);
    expect(isValidMove(board, 2, 1, null)).toBe(false);
    expect(isValidMove(board, 2, 2, null)).toBe(false);
  });

  test('следующий ход должен совпадать по растению или символу', () => {
    const board = initBoard();
    board[0][1] = { plant: 'sakura', symbol: 'sun' };
    board[0][2] = { plant: 'iris', symbol: 'rain' };

    expect(isValidMove(board, 0, 1, { plant: 'sakura', symbol: 'bird' })).toBe(true);
    expect(isValidMove(board, 0, 2, { plant: 'maple', symbol: 'rain' })).toBe(true);
    expect(isValidMove(board, 0, 2, { plant: 'sakura', symbol: 'sun' })).toBe(false);
  });

  test('нельзя ходить в занятую клетку или без фишки', () => {
    const board = initBoard();
    board[0][0] = 'red';
    board[0][1] = null;
    expect(isValidMove(board, 0, 0, null)).toBe(false);
    expect(isValidMove(board, 0, 1, null)).toBe(false);
  });

  test('checkWin находит горизонталь, вертикаль, диагонали и квадрат 2x2', () => {
    const horizontal = emptyBoard();
    horizontal[1] = ['red', 'red', 'red', 'red'];
    expect(checkWin(horizontal, 'red')).toBe(true);

    const vertical = emptyBoard();
    for (let r = 0; r < 4; r++) vertical[r][2] = 'black';
    expect(checkWin(vertical, 'black')).toBe(true);

    const mainDiagonal = emptyBoard();
    for (let i = 0; i < 4; i++) mainDiagonal[i][i] = 'red';
    expect(checkWin(mainDiagonal, 'red')).toBe(true);

    const antiDiagonal = emptyBoard();
    for (let i = 0; i < 4; i++) antiDiagonal[i][3 - i] = 'black';
    expect(checkWin(antiDiagonal, 'black')).toBe(true);

    const square = emptyBoard();
    square[2][1] = 'red';
    square[2][2] = 'red';
    square[3][1] = 'red';
    square[3][2] = 'red';
    expect(checkWin(square, 'red')).toBe(true);

    expect(checkWin(square, 'black')).toBe(false);
  });
});
