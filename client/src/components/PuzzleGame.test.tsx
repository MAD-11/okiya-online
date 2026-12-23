// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import PuzzleGame from './PuzzleGame';
import { Board as BoardType, Puzzle, Tile } from '../types/game';

const solutionTile: Tile = { plant: 'sakura', symbol: 'sun' };
const lastPickedTile: Tile = { plant: 'sakura', symbol: 'bird' };

const makePuzzle = (id = 'daily-2026-12-23'): Puzzle => {
  const board: BoardType = [
    [null, solutionTile, null, null],
    [null, null, null, null],
    [null, null, null, null],
    [null, null, null, null],
  ];
  return {
    id,
    difficulty: 1,
    type: 'win',
    board,
    lastPickedTile,
    solution: [{ row: 0, col: 1 }],
    hint: 'Подсказка',
  };
};

const makeSocket = (handlers: Record<string, (data: any, cb: (res: any) => void) => void>) => ({
  emit: vi.fn((event: string, data: any, cb: (res: any) => void) => {
    handlers[event]?.(data, cb);
  }),
});

const clickSolutionCell = () => {
  fireEvent.click(screen.getByRole('gridcell', { name: /Строка 1, столбец 2/ }));
};

describe('PuzzleGame: ежедневный режим и практика', () => {
  beforeEach(() => {
    localStorage.setItem('okiya_soundEnabled', 'false');
  });

  afterEach(() => {
    cleanup();
  });

  test('ежедневный пазл запрашивается через puzzle:daily:request и показывает серию', async () => {
    const socket = makeSocket({
      'puzzle:daily:request': (_data, cb) => cb({
        puzzle: makePuzzle(),
        date: '2026-12-23',
        difficulty: 1,
        solvedToday: false,
        streak: 2,
        bestStreak: 4,
        totalDaily: 5,
      }),
      'puzzle:daily:solved': (_data, cb) => cb({
        success: true,
        puzzlesSolved: 7,
        dailyStreak: 3,
        bestDailyStreak: 4,
      }),
    });

    render(
      <PuzzleGame
        mode={{ kind: 'daily' }}
        playerId="p1"
        socket={socket as any}
        onChangeDifficulty={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(socket.emit).toHaveBeenCalledWith('puzzle:daily:request', { playerId: 'p1' }, expect.any(Function));
    expect(screen.getByText('📅 Ежедневный пазл')).toBeTruthy();
    expect(screen.getByText('🔥 Серия: 2')).toBeTruthy();
    expect(screen.getByText('🏆 Рекорд: 4')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Следующий пазл/ })).toBeNull();

    clickSolutionCell();

    expect(socket.emit).toHaveBeenCalledWith(
      'puzzle:daily:solved',
      expect.objectContaining({ puzzleId: 'daily-2026-12-23', playerId: 'p1', row: 0, col: 1 }),
      expect.any(Function),
    );
    expect(await screen.findByText(/Ежедневный пазл решён/)).toBeTruthy();
    expect(screen.getByText('🔥 Серия: 3')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Следующий пазл/ })).toBeNull();
    expect(screen.getByText('Всего решено: 7')).toBeTruthy();
  });

  test('уже решённый сегодня пазл блокирует повторный засчёт и показывает прогресс', () => {
    const socket = makeSocket({
      'puzzle:daily:request': (_data, cb) => cb({
        puzzle: makePuzzle(),
        date: '2026-12-23',
        difficulty: 1,
        solvedToday: true,
        streak: 4,
        bestStreak: 7,
        totalDaily: 9,
      }),
    });

    render(
      <PuzzleGame
        mode={{ kind: 'daily' }}
        playerId="p1"
        socket={socket as any}
        onChangeDifficulty={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText('✅ Сегодняшний пазл уже решён')).toBeTruthy();
    expect(screen.getByText('🔥 Серия: 4')).toBeTruthy();
    expect(screen.getByText('🏆 Рекорд: 7')).toBeTruthy();
    expect(screen.getByText('✅ Решён сегодня')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Сброс/ })).toBeNull();

    clickSolutionCell();
    expect(socket.emit).not.toHaveBeenCalledWith(
      'puzzle:daily:solved',
      expect.anything(),
      expect.anything(),
    );
  });

  test('практика использует puzzle:request и позволяет взять следующий пазл', async () => {
    const socket = makeSocket({
      'puzzle:request': (_data, cb) => cb({ puzzle: makePuzzle('practice-1') }),
      'puzzle:solved': (_data, cb) => cb({
        success: true,
        puzzlesSolved: 5,
      }),
    });

    render(
      <PuzzleGame
        mode={{ kind: 'practice', difficulty: 1 }}
        playerId="p1"
        socket={socket as any}
        onChangeDifficulty={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(socket.emit).toHaveBeenCalledWith(
      'puzzle:request',
      { difficulty: 1, playerId: 'p1' },
      expect.any(Function),
    );
    expect(screen.getByText(/Выиграй за 1 ход/)).toBeTruthy();

    clickSolutionCell();

    expect(socket.emit).toHaveBeenCalledWith(
      'puzzle:solved',
      expect.objectContaining({ puzzleId: 'practice-1', playerId: 'p1', row: 0, col: 1 }),
      expect.any(Function),
    );
    expect(await screen.findByText(/Пазл решён/)).toBeTruthy();
    expect(screen.getByText('Всего решено: 5')).toBeTruthy();

    const next = screen.getByRole('button', { name: /Следующий пазл/ });
    fireEvent.click(next);
    await waitFor(() => {
      const calls = socket.emit.mock.calls.filter((c: any[]) => c[0] === 'puzzle:request');
      expect(calls).toHaveLength(2);
    });
  });
});
