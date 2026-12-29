// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import BotGame from './BotGame';

const soundMocks = vi.hoisted(() => ({
  initAudio: vi.fn(),
  playMoveSound: vi.fn(),
  playWinSound: vi.fn(),
  playLoseSound: vi.fn(),
  playDrawSound: vi.fn(),
}));

vi.mock('../utils/sound', () => soundMocks);

const logicMocks = vi.hoisted(() => ({
  checkWin: vi.fn(),
  isValidMove: vi.fn(),
}));

vi.mock('../game/gameLogic', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../game/gameLogic')>();
  return {
    ...actual,
    checkWin: logicMocks.checkWin,
    isValidMove: logicMocks.isValidMove,
  };
});

const botMocks = vi.hoisted(() => ({
  chooseBotMove: vi.fn(),
  getValidMoves: vi.fn(),
  isBoardFull: vi.fn(),
}));

vi.mock('../game/botLogic', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../game/botLogic')>();
  return {
    ...actual,
    chooseBotMove: botMocks.chooseBotMove,
    getValidMoves: botMocks.getValidMoves,
    isBoardFull: botMocks.isBoardFull,
  };
});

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

const botMove = (row = 0, col = 1) => ({
  row,
  col,
  tile: { plant: 'iris', symbol: 'bird' },
});

function renderBotGame(onClose = vi.fn(), difficulty: 'easy' | 'medium' | 'hard' = 'medium') {
  const utils = render(<BotGame onClose={onClose} difficulty={difficulty} />);
  return { onClose, ...utils };
}

describe('BotGame', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Element.prototype.scrollIntoView = vi.fn();
    soundMocks.initAudio.mockClear();
    soundMocks.playMoveSound.mockClear();
    soundMocks.playWinSound.mockClear();
    soundMocks.playLoseSound.mockClear();
    soundMocks.playDrawSound.mockClear();

    logicMocks.checkWin.mockReset().mockReturnValue(false);
    logicMocks.isValidMove.mockReset().mockReturnValue(true);
    botMocks.chooseBotMove.mockReset().mockReturnValue(null);
    botMocks.getValidMoves.mockReset().mockReturnValue([{ row: 0, col: 0 }]);
    botMocks.isBoardFull.mockReset().mockReturnValue(false);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  test('показывает сложность, допустимые ходы и ход игрока запускает бота', () => {
    renderBotGame(vi.fn(), 'hard');
    expect(screen.getByRole('heading', { name: /Игра с ботом — 🔴 Сложный/ })).toBeTruthy();
    expect(screen.getByTestId('cell-0-0').getAttribute('data-valid')).toBe('true');
    expect(screen.getByText('☀️ Ваш ход')).toBeTruthy();

    fireEvent.click(screen.getByTestId('cell-0-0'));
    expect(screen.getByTestId('cell-0-0').textContent).toBe('red');
    expect(screen.getByText('🌙 Ход бота...')).toBeTruthy();
    expect(screen.getByText('Бот думает...')).toBeTruthy();
    expect(soundMocks.playMoveSound).toHaveBeenCalledTimes(1);

    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(screen.getByText('🎉 Вы победили (бот заблокирован)!')).toBeTruthy();
    expect(soundMocks.playWinSound).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Сыграть ещё' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Сыграть ещё' }));
    expect(screen.getByText('☀️ Ваш ход')).toBeTruthy();
    expect(screen.getByTestId('cell-0-0').textContent).not.toBe('red');
  });

  test('бот делает ход и возвращает очередь игроку', () => {
    botMocks.chooseBotMove.mockReturnValue(botMove());
    renderBotGame();

    fireEvent.click(screen.getByTestId('cell-0-0'));
    act(() => {
      vi.advanceTimersByTime(400);
    });

    expect(screen.getByTestId('cell-0-1').textContent).toBe('black');
    expect(screen.getByText('☀️ Ваш ход')).toBeTruthy();
    expect(soundMocks.playMoveSound).toHaveBeenCalledTimes(2);
    expect(botMocks.chooseBotMove).toHaveBeenCalledWith(
      expect.any(Array),
      'medium',
      'black',
      'red',
      expect.objectContaining({ plant: expect.any(String), symbol: expect.any(String) }),
    );
  });

  test('неправильный ход показывает ошибку и через секунду скрывает её', () => {
    logicMocks.isValidMove.mockReturnValue(false);
    renderBotGame();
    const before = screen.getByTestId('cell-0-0').textContent;

    fireEvent.click(screen.getByTestId('cell-0-0'));
    expect(screen.getByText('❌ Неправильный ход')).toBeTruthy();
    expect(screen.getByTestId('cell-0-0').textContent).toBe(before);

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.queryByText('❌ Неправильный ход')).toBeNull();
  });

  test('победа и ничья игрока завершают партию', () => {
    logicMocks.checkWin.mockReturnValue(true);
    const { unmount } = renderBotGame();
    fireEvent.click(screen.getByTestId('cell-0-0'));
    expect(screen.getByText('🎉 Вы победили!')).toBeTruthy();
    expect(soundMocks.playWinSound).toHaveBeenCalledTimes(1);
    unmount();

    logicMocks.checkWin.mockReturnValue(false);
    botMocks.isBoardFull.mockReturnValue(true);
    renderBotGame();
    fireEvent.click(screen.getByTestId('cell-0-0'));
    expect(screen.getByText('Ничья!')).toBeTruthy();
    expect(soundMocks.playDrawSound).toHaveBeenCalledTimes(1);
  });

  test('победа, ничья и блокировка игрока ботом', () => {
    botMocks.chooseBotMove.mockReturnValue(botMove());
    logicMocks.checkWin.mockReturnValueOnce(false).mockReturnValueOnce(true);
    const { unmount } = renderBotGame();
    fireEvent.click(screen.getByTestId('cell-0-0'));
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(screen.getByText('🤖 Бот победил!')).toBeTruthy();
    expect(soundMocks.playLoseSound).toHaveBeenCalledTimes(1);
    unmount();

    logicMocks.checkWin.mockReturnValue(false);
    botMocks.isBoardFull.mockReturnValueOnce(false).mockReturnValueOnce(true);
    const second = renderBotGame();
    fireEvent.click(screen.getByTestId('cell-0-0'));
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(screen.getByText('Ничья!')).toBeTruthy();
    expect(soundMocks.playDrawSound).toHaveBeenCalledTimes(1);
    second.onClose.mockClear();
    cleanup();

    logicMocks.isValidMove.mockReturnValueOnce(true).mockReturnValue(false);
    renderBotGame();
    fireEvent.click(screen.getByTestId('cell-0-0'));
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(screen.getByText('🤖 Бот победил (вы заблокированы)!')).toBeTruthy();
  });

  test('по истечении 30 секунд ход переходит боту', () => {
    renderBotGame();
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(screen.getByText('⏰ Время вышло — ход переходит боту')).toBeTruthy();
    expect(screen.getByText('🌙 Ход бота...')).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(screen.getByText('🎉 Вы победили (бот заблокирован)!')).toBeTruthy();
  });

  test('подтверждение выхода и сброс партии', () => {
    const { onClose } = renderBotGame();
    fireEvent.click(screen.getByRole('button', { name: 'Выйти в меню' }));
    expect(screen.getByText('Выйти из игры с ботом?')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Отмена' }));
    expect(screen.queryByText('Выйти из игры с ботом?')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Закрыть игру с ботом' }));
    expect(screen.getByText('Выйти из игры с ботом?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Выйти' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
