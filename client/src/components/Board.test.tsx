// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import Board from './Board';
import { Board as BoardType, ValidMoves } from '../types/game';

const tile = (plant: any, symbol: any) => ({ plant, symbol });

const board: BoardType = [
  [tile('sakura', 'sun'), tile('iris', 'bird'), tile('pine', 'rain'), tile('maple', 'tanzaku')],
  [tile('sakura', 'bird'), tile('iris', 'sun'), tile('pine', 'tanzaku'), tile('maple', 'rain')],
  [tile('sakura', 'rain'), tile('iris', 'tanzaku'), tile('pine', 'sun'), tile('maple', 'bird')],
  [tile('sakura', 'tanzaku'), tile('iris', 'rain'), tile('pine', 'bird'), tile('maple', 'sun')],
];

const validMoves: ValidMoves = Array.from({ length: 4 }, (_, r) =>
  Array.from({ length: 4 }, (_, c) => r === 0 && c === 1),
);

const renderBoard = (onClick = vi.fn()) => {
  render(
    <Board
      board={board}
      validMoves={validMoves}
      onClick={onClick}
      currentPlayer="red"
      myColor="red"
      lastMove={null}
      hostSkin="sakura"
      guestSkin="sakura"
    />,
  );
  return { onClick, grid: screen.getByRole('grid', { name: 'Игровое поле 4 на 4' }) };
};

describe('Board: доступность и клавиатура', () => {
  beforeEach(() => {
    localStorage.setItem('okiya_soundEnabled', 'false');
  });

  afterEach(() => {
    cleanup();
  });

  test('доска размечена как grid, а допустимая клетка получает видимый курсор и live-описание', () => {
    const { grid } = renderBoard();
    expect(screen.getAllByRole('row')).toHaveLength(4);
    expect(screen.getAllByRole('gridcell')).toHaveLength(16);

    fireEvent.focus(grid);
    fireEvent.keyDown(grid, { key: 'ArrowUp' });

    const cell = screen.getByRole('gridcell', {
      name: /Строка 1, столбец 2.*доступный ход/,
    });
    expect(cell.style.outline).toContain('var(--accent)');
    expect(document.querySelector('[aria-live="polite"]')?.textContent).toContain(
      'Строка 1, столбец 2',
    );
  });

  test('Enter на допустимой клетке делает ход, клик по недоступной клетке — нет', () => {
    const { grid, onClick } = renderBoard();
    fireEvent.focus(grid);
    fireEvent.keyDown(grid, { key: 'ArrowUp' });
    fireEvent.keyDown(grid, { key: 'Enter' });
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onClick).toHaveBeenLastCalledWith(0, 1);

    const blocked = screen.getByRole('gridcell', {
      name: /Строка 2, столбец 2/,
    });
    fireEvent.click(blocked);
    expect(onClick).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('gridcell', { name: /Строка 1, столбец 2.*доступный ход/ }));
    expect(onClick).toHaveBeenCalledTimes(2);
    expect(onClick).toHaveBeenLastCalledWith(0, 1);
  });

  test('стрелки перемещают курсор по кругу, Escape сбрасывает его', () => {
    const { grid } = renderBoard();
    fireEvent.focus(grid);
    fireEvent.keyDown(grid, { key: 'ArrowUp' });
    fireEvent.keyDown(grid, { key: 'ArrowLeft' });
    // Из (0,1) влево попадаем в (0,0). Затем вверх — по кругу в (3,0).
    fireEvent.keyDown(grid, { key: 'ArrowUp' });

    const cell = screen.getByRole('gridcell', { name: /Строка 4, столбец 1/ });
    expect(cell.style.outline).toContain('var(--accent)');

    fireEvent.keyDown(grid, { key: 'Escape' });
    expect(document.querySelectorAll('[role="gridcell"]')).toHaveLength(16);
    expect(
      Array.from(document.querySelectorAll<HTMLElement>('[role="gridcell"]'))
        .some(el => el.style.outline),
    ).toBe(false);
  });
});
