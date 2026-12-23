// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import Leaderboard from './Leaderboard';

const entry = (overrides: Record<string, any> = {}) => ({
  rank: 1,
  playerId: 'p2',
  nick: 'Alpha',
  rating: 1120,
  puzzlesSolved: 9,
  dailyStreak: 2,
  ...overrides,
});

describe('Leaderboard', () => {
  afterEach(() => {
    cleanup();
  });

  test('загружает рейтинг, переключается на пазлы и показывает своё место', async () => {
    const onClose = vi.fn();
    const socket = {
      emit: vi.fn((event: string, data: any, cb: (res: any) => void) => {
        if (event !== 'leaderboard:get') return;
        if (data.mode === 'puzzles') {
          cb({
            mode: 'puzzles',
            entries: [entry({ rank: 1, playerId: 'p2', nick: 'Alpha', puzzlesSolved: 12 })],
            me: entry({ rank: 4, playerId: 'p1', nick: 'Me', puzzlesSolved: 3 }),
          });
        } else {
          cb({
            mode: 'rating',
            entries: [entry({ rank: 1, playerId: 'p2', nick: 'Alpha', rating: 1120 })],
            me: entry({ rank: 2, playerId: 'p1', nick: 'Me', rating: 1050 }),
          });
        }
      }),
    };

    render(<Leaderboard socket={socket as any} playerId="p1" onClose={onClose} />);

    expect(socket.emit).toHaveBeenCalledWith(
      'leaderboard:get',
      { mode: 'rating', playerId: 'p1', limit: 10 },
      expect.any(Function),
    );
    expect(await screen.findByText('Alpha')).toBeTruthy();
    expect(screen.getByText('1120')).toBeTruthy();
    expect(screen.getByText('Ваше место')).toBeTruthy();
    expect(screen.getByText('Me (вы)')).toBeTruthy();
    expect(screen.getByText('🥈')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'Пазлы' }));

    await waitFor(() => {
      expect(socket.emit).toHaveBeenCalledWith(
        'leaderboard:get',
        { mode: 'puzzles', playerId: 'p1', limit: 10 },
        expect.any(Function),
      );
    });
    expect(await screen.findByText('12')).toBeTruthy();
    expect(screen.getByText('#4')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('показывает ошибку и повторяет загрузку', async () => {
    let attempts = 0;
    const socket = {
      emit: vi.fn((_event: string, _data: any, cb: (res: any) => void) => {
        attempts++;
        if (attempts === 1) cb({ error: 'Сервис недоступен' });
        else cb({ mode: 'rating', entries: [entry()], me: null });
      }),
    };

    render(<Leaderboard socket={socket as any} playerId="p1" onClose={vi.fn()} />);

    expect(await screen.findByText(/Сервис недоступен/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Попробовать снова' }));
    expect(await screen.findByText('Alpha')).toBeTruthy();
    expect(attempts).toBe(2);
  });

  test('пустой лидерборд показывает приглашение', async () => {
    const socket = {
      emit: vi.fn((_event: string, _data: any, cb: (res: any) => void) => {
        cb({ mode: 'rating', entries: [], me: null });
      }),
    };

    render(<Leaderboard socket={socket as any} playerId="p1" onClose={vi.fn()} />);

    expect(await screen.findByText(/Пока нет результатов/)).toBeTruthy();
  });
});
