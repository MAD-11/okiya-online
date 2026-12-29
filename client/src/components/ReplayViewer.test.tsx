// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import ReplayViewer from './ReplayViewer';
import { Replay } from '../types/game';

vi.mock('./Board', () => ({
  default: (props: any) => (
    <div
      data-testid="board"
      data-player={props.currentPlayer}
      data-highlight={
        props.highlightCell ? `${props.highlightCell.row}-${props.highlightCell.col}` : ''
      }
      data-last-move={props.lastMove ? `${props.lastMove.row}-${props.lastMove.col}` : ''}
    />
  ),
}));

const makeBoard = () =>
  Array.from({ length: 4 }, () =>
    Array.from({ length: 4 }, () => ({ plant: 'sakura' as const, symbol: 'sun' as const })),
  );

const replay: Replay = {
  meta: {
    gameId: 'g1',
    board: makeBoard(),
    lastPickedTile: null,
    players: { red: 'Красный', black: 'Чёрный' },
    roomId: 'ABCD',
    maxWins: 3,
    startedAt: 1,
  },
  moves: [
    { row: 0, col: 0, player: 'red', tile: { plant: 'sakura', symbol: 'sun' }, timestamp: 1 },
    { row: 0, col: 1, player: 'black', tile: { plant: 'iris', symbol: 'bird' }, timestamp: 2 },
    { row: 1, col: 0, player: 'red', tile: { plant: 'pine', symbol: 'rain' }, timestamp: 3 },
  ],
};

const analysis = {
  gameId: 'g1',
  depth: 4,
  analyzedAt: 1,
  moves: [
    {
      moveIndex: 0,
      player: 'red',
      actual: { row: 0, col: 0 },
      best: { row: 0, col: 0 },
      bestScore: 100,
      actualScore: 100,
      delta: 0,
      verdict: 'brilliant',
      isBest: true,
      actualWasWinning: true,
      bestWasWinning: true,
    },
    {
      moveIndex: 1,
      player: 'black',
      actual: { row: 0, col: 1 },
      best: { row: 1, col: 1 },
      bestScore: 0,
      actualScore: 200,
      delta: 200,
      verdict: 'blunder',
      isBest: false,
      actualWasWinning: false,
      bestWasWinning: false,
    },
    {
      moveIndex: 2,
      player: 'red',
      actual: { row: 1, col: 0 },
      best: { row: 1, col: 0 },
      bestScore: 100,
      actualScore: 100,
      delta: 0,
      verdict: 'good',
      isBest: true,
      actualWasWinning: false,
      bestWasWinning: false,
    },
  ],
  stats: {
    red: { accuracy: 90, brilliant: 1, good: 1, inaccuracy: 0, mistake: 0, blunder: 0, moves: 2 },
    black: { accuracy: 40, brilliant: 0, good: 0, inaccuracy: 1, mistake: 1, blunder: 1, moves: 1 },
  },
};

function setWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', {
    writable: true,
    configurable: true,
    value: width,
  });
}

function makeSocket() {
  return { emit: vi.fn() };
}

function renderViewer(options: { width?: number; gameId?: string } = {}) {
  setWidth(options.width ?? 1200);
  const socket = makeSocket();
  const onClose = vi.fn();
  render(
    <ReplayViewer
      gameId={options.gameId ?? 'g1'}
      socket={socket as any}
      onClose={onClose}
    />,
  );
  return { socket, onClose };
}

function lastCall(socket: ReturnType<typeof makeSocket>, event: string) {
  const calls = socket.emit.mock.calls.filter((call) => call[0] === event);
  return calls[calls.length - 1] as any[] | undefined;
}

function loadReplay(socket: ReturnType<typeof makeSocket>, data: unknown = replay) {
  const call = lastCall(socket, 'replay:get');
  act(() => {
    call![2](data);
  });
}

describe('ReplayViewer', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    setWidth(1024);
  });

  test('показывает загрузку, ошибки загрузки и закрывает по кнопке', () => {
    const { socket, onClose } = renderViewer();
    expect(screen.getByText('Загрузка реплея...')).toBeTruthy();

    loadReplay(socket, { error: 'Реплей не найден или истёк срок хранения' });
    expect(screen.getByText(/Реплей не найден или истёк срок хранения/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('обрабатывает ответ без meta', () => {
    const { socket } = renderViewer();
    loadReplay(socket, { moves: [] });
    expect(screen.getByText('⚠️ Реплей не найден')).toBeTruthy();
  });

  test('загружает реплей, показывает широкую раскладку и навигацию по ходам', () => {
    const { socket } = renderViewer();
    loadReplay(socket);
    expect(screen.queryByText('Загрузка реплея...')).toBeNull();
    expect(screen.getByText('ABCD · 3 хода')).toBeTruthy();
    expect(screen.getByText('Красный')).toBeTruthy();
    expect(screen.getByText('Чёрный')).toBeTruthy();
    expect(screen.getByText('Начальная позиция')).toBeTruthy();
    expect(screen.getByText('0 / 3')).toBeTruthy();
    expect(screen.getByTestId('board').getAttribute('data-player')).toBe('red');
    expect(screen.getByText('← → · Space · Home/End · Esc')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Следующий ход' }));
    expect(screen.getByText('1 / 3')).toBeTruthy();
    expect(screen.getByText('Ход 1/3: 🔴 → (1, 1)')).toBeTruthy();
    expect(screen.getByTestId('board').getAttribute('data-player')).toBe('black');
    expect(screen.getByTestId('board').getAttribute('data-last-move')).toBe('0-0');

    fireEvent.click(screen.getByRole('button', { name: 'В конец' }));
    expect(screen.getByText('3 / 3')).toBeTruthy();
    expect(screen.getByText('Ход 3/3: 🔴 → (2, 1)')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Предыдущий ход' }));
    expect(screen.getByText('2 / 3')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'В начало' }));
    expect(screen.getByText('0 / 3')).toBeTruthy();
  });

  test('мобильная раскладка обновляется при resize', () => {
    const { socket } = renderViewer({ width: 600 });
    loadReplay(socket);
    expect(screen.queryByText('← → · Space · Home/End · Esc')).toBeNull();
    expect(screen.getByText('ABCD · 3 хода')).toBeTruthy();

    act(() => {
      setWidth(1200);
      window.dispatchEvent(new Event('resize'));
    });
    expect(screen.getByText('← → · Space · Home/End · Esc')).toBeTruthy();
  });

  test('автовоспроизведение идёт по таймеру и останавливается в конце', () => {
    vi.useFakeTimers();
    const { socket } = renderViewer();
    loadReplay(socket);
    fireEvent.click(screen.getByRole('button', { name: 'Воспроизвести' }));
    expect(screen.getByRole('button', { name: 'Пауза' })).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(1100);
    });
    expect(screen.getByText('1 / 3')).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(1100);
    });
    act(() => {
      vi.advanceTimersByTime(1100);
    });
    expect(screen.getByText('3 / 3')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Воспроизвести' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Воспроизвести' }));
    expect(screen.getByText('0 / 3')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Пауза' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Пауза' }));
  });

  test('управление с клавиатуры: стрелки, Home/End, Space и Esc', () => {
    const { socket, onClose } = renderViewer();
    loadReplay(socket);

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByText('1 / 3')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'End' });
    expect(screen.getByText('3 / 3')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(screen.getByText('2 / 3')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Home' });
    expect(screen.getByText('0 / 3')).toBeTruthy();
    fireEvent.keyDown(window, { key: ' ' });
    expect(screen.getByRole('button', { name: 'Пауза' })).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByText('Выйти из просмотра?')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByText('0 / 3')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Отмена' }));
    expect(screen.queryByText('Выйти из просмотра?')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть просмотр реплея' }));
    expect(screen.getByText('Выйти из просмотра?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Выйти' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('без воспроизведения Escape закрывает просмотр сразу', () => {
    const { socket, onClose } = renderViewer();
    loadReplay(socket);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('анализ показывает загрузку, ошибку и статистику с вердиктами', () => {
    const { socket } = renderViewer();
    loadReplay(socket);
    fireEvent.click(screen.getByRole('button', { name: /Анализ/ }));
    expect(screen.getByText('⏳ Анализ…')).toBeTruthy();
    expect(socket.emit).toHaveBeenCalledWith('replay:analyze', 'g1', expect.any(Function));

    const askCall = lastCall(socket, 'replay:analyze')!;
    act(() => {
      askCall[2]({ error: 'Сервис недоступен' });
    });
    expect(screen.getByText(/Не удалось проанализировать: Сервис недоступен/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Анализ/ }));
    const secondAsk = lastCall(socket, 'replay:analyze')!;
    act(() => {
      secondAsk[2]({ analysis });
    });
    expect(screen.getByTitle('Анализ готов')).toBeTruthy();
    expect(screen.getByText('📊 Точность')).toBeTruthy();
    expect(screen.getByText('90%')).toBeTruthy();
    expect(screen.getByText('40%')).toBeTruthy();
    expect(screen.getAllByTitle('Отличных')).toHaveLength(1);
    expect(screen.getAllByTitle('Хороших')).toHaveLength(1);
    expect(screen.getAllByTitle('Неточности')).toHaveLength(1);
    expect(screen.getAllByTitle('Ошибки')).toHaveLength(1);
    expect(screen.getAllByTitle('Зевки')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Следующий ход' }));
    expect(screen.getByText('⭐ Отличный ход')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Лучший ход/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Следующий ход' }));
    expect(screen.getByText('💀 Зевок')).toBeTruthy();
    const showBest = screen.getByRole('button', { name: /Лучший ход/ });
    fireEvent.click(showBest);
    expect(screen.getByRole('button', { name: /Скрыть/ })).toBeTruthy();
    expect(screen.getByTestId('board').getAttribute('data-highlight')).toBe('1-1');
    fireEvent.click(screen.getByRole('button', { name: /Скрыть/ }));
    expect(screen.getByTestId('board').getAttribute('data-highlight')).toBe('');

    fireEvent.click(screen.getByRole('button', { name: 'Следующий ход' }));
    expect(screen.getByText('✅ Хороший ход')).toBeTruthy();
  });

  test('пустой реплей отключает воспроизведение и анализ', () => {
    const { socket } = renderViewer();
    loadReplay(socket, { meta: { ...replay.meta, maxWins: 1 }, moves: [] });
    expect(screen.getByText('0 / 0')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Воспроизвести' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.queryByRole('button', { name: /Анализ/ })).toBeNull();
  });

  test('без сокета остаётся в состоянии загрузки', () => {
    setWidth(1200);
    render(<ReplayViewer gameId="g1" socket={null} onClose={vi.fn()} />);
    expect(screen.getByText('Загрузка реплея...')).toBeTruthy();
  });
});
