// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import Profile from './Profile';

describe('Profile: статистика ежедневного пазла', () => {
  afterEach(() => {
    cleanup();
  });

  test('показывает серию, рекорд и статус сегодняшнего пазла', async () => {
    const socket = {
      emit: vi.fn((event: string, playerId: string, cb: (res: any) => void) => {
        if (event === 'get_profile') {
          cb({
            games: 3,
            wins: 2,
            draws: 1,
            rating: 1040,
            puzzlesSolved: 12,
            dailyStreak: 4,
            bestDailyStreak: 9,
            dailySolvedToday: true,
            dailyTotal: 11,
            history: [],
          });
        }
      }),
    };

    render(<Profile onClose={vi.fn()} socket={socket as any} playerId="p1" />);

    expect(await screen.findByText('1040')).toBeTruthy();
    expect(screen.getByText('✅ Пазл дня решён')).toBeTruthy();
    expect(screen.getByText('Всего: 11')).toBeTruthy();
    expect(screen.getByText('🔥 4')).toBeTruthy();
    expect(screen.getByText('🏆 9')).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy();
  });

  test('для нерешённого сегодняшнего пазла показывает приглашение', async () => {
    const socket = {
      emit: vi.fn((_event: string, _playerId: string, cb: (res: any) => void) => {
        cb({
          games: 0,
          wins: 0,
          draws: 0,
          rating: 1000,
          puzzlesSolved: 0,
          dailyStreak: 0,
          bestDailyStreak: 2,
          dailySolvedToday: false,
          dailyTotal: 2,
          history: [],
        });
      }),
    };

    render(<Profile onClose={vi.fn()} socket={socket as any} playerId="p1" />);

    expect(await screen.findByText('📅 Пазл дня ещё не решён')).toBeTruthy();
    expect(screen.getByText('🏆 2')).toBeTruthy();
  });
});
