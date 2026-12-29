// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

  test('без сокета показывает ошибку, кнопки повтора и закрытия работают', () => {
    const onClose = vi.fn();
    render(
      <PuzzleGame
        mode={{ kind: 'practice', difficulty: 2 }}
        playerId="p1"
        socket={null}
        onChangeDifficulty={vi.fn()}
        onClose={onClose}
      />,
    );

    expect(screen.getByRole('alert').textContent).toContain('Нет соединения с сервером');
    expect(screen.getByText(/Заблокируй соперника/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Попробовать снова' }));
    expect(screen.getByRole('alert').textContent).toContain('Нет соединения с сервером');
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть пазл' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('ошибка сервера, пустой ответ и успешный повтор', async () => {
    let call = 0;
    const socket = makeSocket({
      'puzzle:request': (_data, cb) => {
        call += 1;
        if (call === 1) cb({ error: 'Сервер занят' });
        else if (call === 2) cb({});
        else cb({ puzzle: makePuzzle('retry-1') });
      },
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

    expect(screen.getByRole('alert').textContent).toContain('Сервер занят');
    fireEvent.click(screen.getByRole('button', { name: 'Попробовать снова' }));
    expect(screen.getByRole('alert').textContent).toContain('Не удалось получить пазл');
    fireEvent.click(screen.getByRole('button', { name: 'Попробовать снова' }));
    expect(
      await screen.findByRole('gridcell', { name: /Строка 1, столбец 2/ }),
    ).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('ежедневный пазл без числовых серий показывает нули', async () => {
    const socket = makeSocket({
      'puzzle:daily:request': (_data, cb) => cb({
        puzzle: makePuzzle(),
        date: '2026-12-23',
        solvedToday: false,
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

    expect(await screen.findByText('🔥 Серия: 0')).toBeTruthy();
    expect(screen.getByText('🏆 Рекорд: 0')).toBeTruthy();
  });

  test('подсказка, сброс, проверки клика и блокирующий пазл', async () => {
    const puzzle = makePuzzle('block-1');
    puzzle.type = 'block';
    puzzle.difficulty = 2;
    puzzle.hint = 'Секретная подсказка';
    puzzle.board[0][3] = { plant: 'pine', symbol: 'rain' };
    const socket = makeSocket({
      'puzzle:request': (_data, cb) => cb({ puzzle }),
      'puzzle:solved': (_data, cb) => cb({ success: true }),
    });
    render(
      <PuzzleGame
        mode={{ kind: 'practice', difficulty: 2 }}
        playerId="p1"
        socket={socket as any}
        onChangeDifficulty={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.queryByText('Секретная подсказка')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Подсказка/ }));
    expect(screen.getByText('Секретная подсказка')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Подсказка/ }));
    expect(screen.queryByText('Секретная подсказка')).toBeNull();

    fireEvent.click(screen.getByRole('gridcell', { name: /Строка 1, столбец 4/ }));
    expect(screen.getByText('❌ Эта фишка не совпадает с предыдущей')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Сброс/ }));
    expect(screen.queryByText('❌ Эта фишка не совпадает с предыдущей')).toBeNull();

    clickSolutionCell();
    expect(await screen.findByText('🎉 Вы заблокировали соперника!')).toBeTruthy();
    expect(screen.queryByText(/Всего решено/)).toBeNull();
    expect(screen.getByRole('button', { name: /Следующий пазл/ })).toBeTruthy();
  });

  test('успешный ответ без success не меняет состояние', async () => {
    const socket = makeSocket({
      'puzzle:request': (_data, cb) => cb({ puzzle: makePuzzle() }),
      'puzzle:solved': (_data, cb) => cb({}),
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

    clickSolutionCell();
    await waitFor(() => {
      expect(socket.emit.mock.calls.filter((c: any[]) => c[0] === 'puzzle:solved')).toHaveLength(1);
    });
    expect(screen.queryByText(/Пазл решён/)).toBeNull();
    expect(screen.getByRole('button', { name: /Сброс/ })).toBeTruthy();
  });

  test('alreadySolved в ежедневном режиме обновляет серию и рекорд', async () => {
    const socket = makeSocket({
      'puzzle:daily:request': (_data, cb) => cb({
        puzzle: makePuzzle(),
        solvedToday: false,
        streak: 2,
        bestStreak: 4,
      }),
      'puzzle:daily:solved': (_data, cb) => cb({
        error: 'Пазл уже решён',
        alreadySolved: true,
        dailyStreak: 5,
        bestDailyStreak: 8,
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

    clickSolutionCell();
    expect(await screen.findByText('✅ Сегодняшний пазл уже решён')).toBeTruthy();
    expect(screen.getByText('🔥 Серия: 5')).toBeTruthy();
    expect(screen.getByText('🏆 Рекорд: 8')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Сброс/ })).toBeNull();
  });

  test('alreadySolved без числовых серий сохраняет прежние значения', async () => {
    const socket = makeSocket({
      'puzzle:daily:request': (_data, cb) => cb({
        puzzle: makePuzzle(),
        solvedToday: false,
        streak: 2,
        bestStreak: 4,
      }),
      'puzzle:daily:solved': (_data, cb) => cb({
        error: 'Пазл уже решён',
        alreadySolved: true,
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

    clickSolutionCell();
    expect(await screen.findByText('✅ Сегодняшний пазл уже решён')).toBeTruthy();
    expect(screen.getByText('🔥 Серия: 2')).toBeTruthy();
    expect(screen.getByText('🏆 Рекорд: 4')).toBeTruthy();
  });

  test('ежедневный успех без числовых серий сохраняет прежние значения и пишет 0 в сообщении', async () => {
    const socket = makeSocket({
      'puzzle:daily:request': (_data, cb) => cb({
        puzzle: makePuzzle(),
        solvedToday: false,
        streak: 2,
        bestStreak: 4,
      }),
      'puzzle:daily:solved': (_data, cb) => cb({ success: true }),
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

    clickSolutionCell();
    expect(await screen.findByText('🎉 Ежедневный пазл решён! Серия: 0')).toBeTruthy();
    expect(screen.getByText('🔥 Серия: 2')).toBeTruthy();
    expect(screen.getByText('🏆 Рекорд: 4')).toBeTruthy();
  });

  test('ошибка решения показывает текст ошибки', async () => {
    const socket = makeSocket({
      'puzzle:request': (_data, cb) => cb({ puzzle: makePuzzle() }),
      'puzzle:solved': (_data, cb) => cb({ error: 'Ход не решает пазл' }),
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

    clickSolutionCell();
    expect(await screen.findByText('❌ Ход не решает пазл')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Сброс/ })).toBeTruthy();
  });

  test('игнорирует устаревшие ответы на запрос и решение', async () => {
    const requestCallbacks: Array<(res: any) => void> = [];
    const solveCallbacks: Array<(res: any) => void> = [];
    const socket = {
      emit: vi.fn((event: string, _data: any, cb: (res: any) => void) => {
        if (event === 'puzzle:request') requestCallbacks.push(cb);
        if (event === 'puzzle:solved') solveCallbacks.push(cb);
      }),
    };
    const { rerender } = render(
      <PuzzleGame
        mode={{ kind: 'practice', difficulty: 1 }}
        playerId="p1"
        socket={socket as any}
        onChangeDifficulty={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(requestCallbacks).toHaveLength(1);
    expect(screen.getByText('Генерация пазла...')).toBeTruthy();

    rerender(
      <PuzzleGame
        mode={{ kind: 'practice', difficulty: 1 }}
        playerId="p2"
        socket={socket as any}
        onChangeDifficulty={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(requestCallbacks).toHaveLength(2);
    act(() => {
      requestCallbacks[0]({ puzzle: makePuzzle('stale') });
    });
    expect(screen.getByText('Генерация пазла...')).toBeTruthy();
    act(() => {
      requestCallbacks[1]({ puzzle: makePuzzle('fresh') });
    });
    expect(screen.getByRole('gridcell', { name: /Строка 1, столбец 2/ })).toBeTruthy();

    clickSolutionCell();
    expect(solveCallbacks).toHaveLength(1);

    rerender(
      <PuzzleGame
        mode={{ kind: 'practice', difficulty: 1 }}
        playerId="p3"
        socket={socket as any}
        onChangeDifficulty={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    act(() => {
      solveCallbacks[0]({ success: true, puzzlesSolved: 9 });
    });
    expect(screen.getByText('Генерация пазла...')).toBeTruthy();
    act(() => {
      requestCallbacks[2]({ puzzle: makePuzzle('fresh-2') });
    });
    expect(screen.getByRole('gridcell', { name: /Строка 1, столбец 2/ })).toBeTruthy();
  });
});
