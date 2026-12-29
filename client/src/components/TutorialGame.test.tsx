// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import TutorialGame from './TutorialGame';

const soundMocks = vi.hoisted(() => ({
  playMoveSound: vi.fn(),
  playWinSound: vi.fn(),
}));

vi.mock('../utils/sound', () => soundMocks);

vi.mock('./Board', () => ({
  default: (props: any) => (
    <div data-testid="board">
      {props.board.flatMap((row: any[], r: number) =>
        row.map((cell: any, c: number) => (
          <button
            key={`${r}-${c}`}
            data-testid={`cell-${r}-${c}`}
            data-valid={props.validMoves?.[r]?.[c] ? 'true' : 'false'}
            onClick={() => props.onClick(r, c)}
          >
            {typeof cell === 'string'
              ? cell
              : cell
                ? `${cell.plant}-${cell.symbol}`
                : ''}
          </button>
        )),
      )}
    </div>
  ),
}));

function clickFirstValid() {
  const cells = document.querySelectorAll<HTMLButtonElement>('[data-valid="true"]');
  expect(cells.length).toBeGreaterThan(0);
  fireEvent.click(cells[0]);
}

describe('TutorialGame', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
    soundMocks.playMoveSound.mockClear();
    soundMocks.playWinSound.mockClear();
  });

  afterEach(() => {
    cleanup();
  });

  test('показывает подсказку и сообщает о неверном ходе', () => {
    render(<TutorialGame onClose={vi.fn()} />);
    expect(screen.getByRole('heading', { name: /Первый ход/ })).toBeTruthy();
    expect(screen.getByText('Шаг 1 из 5')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Подсказка/ }));
    expect(screen.getByText(/Кликни на любую фишку в верхнем или нижнем ряду/)).toBeTruthy();

    fireEvent.click(screen.getByTestId('cell-1-1'));
    expect(screen.getByText('❌ Неправильный ход. Попробуй ещё раз.')).toBeTruthy();
  });

  test('проходит все пять шагов обучения до экрана завершения', () => {
    const onClose = vi.fn();
    render(<TutorialGame onClose={onClose} />);

    clickFirstValid();
    expect(screen.getByRole('heading', { name: /Совпадение символов/ })).toBeTruthy();
    expect(screen.getByText('Шаг 2 из 5')).toBeTruthy();

    clickFirstValid();
    expect(screen.getByRole('heading', { name: /Выигрышная комбинация/ })).toBeTruthy();

    fireEvent.click(screen.getByTestId('cell-0-3'));
    expect(screen.getByRole('heading', { name: /Блокировка соперника/ })).toBeTruthy();

    fireEvent.click(screen.getByTestId('cell-3-1'));
    expect(screen.getByRole('heading', { name: /Ничья/ })).toBeTruthy();

    fireEvent.click(screen.getByTestId('cell-3-3'));
    expect(screen.getByText('🎉 Обучение завершено!')).toBeTruthy();
    expect(screen.getByText(/Вы прошли обучение/)).toBeTruthy();
    expect(soundMocks.playMoveSound).toHaveBeenCalledTimes(5);

    fireEvent.click(screen.getByRole('button', { name: 'Выйти в меню' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('кнопка сброса возвращает к первому шагу, а крестик закрывает обучение', () => {
    const onClose = vi.fn();
    render(<TutorialGame onClose={onClose} />);

    clickFirstValid();
    expect(screen.getByRole('heading', { name: /Совпадение символов/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Начать заново' }));
    expect(screen.getByRole('heading', { name: /Первый ход/ })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Закрыть обучение' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
