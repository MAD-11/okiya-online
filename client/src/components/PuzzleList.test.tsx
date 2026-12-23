// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import PuzzleList from './PuzzleList';

describe('PuzzleList: ежедневный пазл', () => {
  afterEach(() => {
    cleanup();
  });

  test('показывает прогресс ежедневного пазла и передаёт выбор режима', () => {
    const socket = {
      emit: vi.fn((event: string, playerId: string, cb: (res: any) => void) => {
        if (event === 'get_profile') {
          cb({
            dailySolvedToday: false,
            dailyStreak: 3,
            bestDailyStreak: 6,
          });
        }
      }),
    };
    const onSelect = vi.fn();
    const onSelectDaily = vi.fn();

    render(
      <PuzzleList
        onSelect={onSelect}
        onSelectDaily={onSelectDaily}
        onClose={vi.fn()}
        socket={socket as any}
        playerId="p1"
      />,
    );

    expect(socket.emit).toHaveBeenCalledWith('get_profile', 'p1', expect.any(Function));
    expect(screen.getByText('Серия: 3 · рекорд: 6')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Ежедневный пазл/ }));
    expect(onSelectDaily).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Выиграй за 1 ход/ }));
    expect(onSelect).toHaveBeenCalledWith(1);

    fireEvent.click(screen.getByRole('button', { name: /Заблокируй соперника/ }));
    expect(onSelect).toHaveBeenCalledWith(2);
  });

  test('для сегодняшнего решённого пазла показывает статус', () => {
    const socket = {
      emit: vi.fn((_event: string, _playerId: string, cb: (res: any) => void) => {
        cb({ dailySolvedToday: true, dailyStreak: 5, bestDailyStreak: 8 });
      }),
    };

    render(
      <PuzzleList
        onSelect={vi.fn()}
        onSelectDaily={vi.fn()}
        onClose={vi.fn()}
        socket={socket as any}
        playerId="p1"
      />,
    );

    expect(screen.getByText('Сегодня решён ✅ · серия 5')).toBeTruthy();
  });
});
