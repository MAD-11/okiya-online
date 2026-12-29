// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import Game from './Game';
import { STORAGE_KEYS } from '../game/session';
import { GameState } from '../types/game';

const mocks = vi.hoisted(() => ({
  useSocket: vi.fn(),
}));

vi.mock('../hooks/useSocket', () => ({
  useSocket: mocks.useSocket,
}));

vi.mock('../utils/sound', () => ({
  initAudio: vi.fn(),
  playMoveSound: vi.fn(),
  playWinSound: vi.fn(),
  playLoseSound: vi.fn(),
  playDrawSound: vi.fn(),
  playJoinSound: vi.fn(),
}));

vi.mock('./Onboarding', () => ({
  default: () => null,
}));

vi.mock('./LobbyScreen', () => ({
  default: (props: any) => (
    <div>
      <button onClick={() => props.onCreateRoom(3)}>создать-3</button>
      <button onClick={() => props.onCreateRoom(5)}>создать-5</button>
      <button onClick={props.onOpenJoin}>открыть-вход</button>
    </div>
  ),
}));

vi.mock('./ConfirmDialog', () => ({
  default: (props: any) =>
    props.open ? (
      <button onClick={props.onConfirm}>подтвердить-выход</button>
    ) : null,
}));

vi.mock('./GameScreen', () => ({
  default: (props: any) => (
    <div data-testid="game-screen">
      <span data-testid="status">{props.gameState.status}</span>
      <span data-testid="room">{props.roomId ?? ''}</span>
      <span data-testid="gameover">{props.personalGameOver ?? ''}</span>
      <span data-testid="reconnecting">{String(props.reconnecting)}</span>
      <span data-testid="vs">
        {props.vsAnimation ? `${props.vsAnimation.nick1}:${props.vsAnimation.nick2}` : ''}
      </span>
      <button onClick={props.onBackToMenu}>назад</button>
      <button onClick={() => props.onCellClick(0, 0)}>ход</button>
      <button onClick={props.onForfeit}>сдаться</button>
      <button onClick={props.onRestartRound}>реванш</button>
      <button onClick={props.onStartNewSeries}>новая-серия</button>
      <button onClick={props.onWaitForOpponent}>ждать</button>
      <button onClick={props.onClaimVictory}>присудить</button>
      <button onClick={props.onCopyRoomCode}>копировать</button>
    </div>
  ),
}));

const baseState = (overrides: Partial<GameState> = {}): GameState => ({
  board: Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => null)),
  currentPlayer: 'red',
  status: 'playing',
  winner: null,
  lastPickedTile: null,
  myColor: 'red',
  myScore: 0,
  opponentScore: 0,
  maxWins: 3,
  roundFinished: false,
  seriesWinner: null,
  isHost: true,
  turnStartedAt: 0,
  turnDuration: 30000,
  lastMove: null,
  opponentConnected: true,
  nickRed: 'Я',
  nickBlack: 'Соперник',
  myNick: 'Я',
  messages: [],
  hostSkin: 'sakura',
  guestSkin: 'sakura',
  ...overrides,
});

function makeSocket(socketId = 'sock-1') {
  const handlers = new Map<string, Set<(...args: any[]) => void>>();
  const emit = vi.fn();
  const socket = {
    id: socketId,
    emit,
    on: vi.fn((event: string, handler: (...args: any[]) => void) => {
      if (!handlers.has(event)) handlers.set(event, new Set());
      handlers.get(event)!.add(handler);
    }),
    off: vi.fn((event: string, handler: (...args: any[]) => void) => {
      handlers.get(event)?.delete(handler);
    }),
    trigger: (event: string, ...args: any[]) => {
      act(() => {
        for (const handler of handlers.get(event) ?? []) handler(...args);
      });
    },
  };
  return socket;
}

function emitCall(socket: ReturnType<typeof makeSocket>, event: string, index = -1) {
  const matched = socket.emit.mock.calls.filter((call) => call[0] === event);
  const resolvedIndex = index < 0 ? matched.length + index : index;
  return matched[resolvedIndex] as any[] | undefined;
}

function renderGame(
  socket: ReturnType<typeof makeSocket> | null,
  options: { connected?: boolean; isOnline?: boolean } = {},
) {
  mocks.useSocket.mockReturnValue({
    socket,
    connected: options.connected ?? true,
    isOnline: options.isOnline ?? true,
  });
  return render(<Game />);
}

describe('Game: подключение, комната и сессия', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(STORAGE_KEYS.onboarded, '1');
    localStorage.setItem(STORAGE_KEYS.nick, 'Тестер');
    Element.prototype.scrollIntoView = vi.fn();
    mocks.useSocket.mockReset();
    window.history.replaceState({}, '', '/');
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  test('создаёт комнату, сохраняет сессию и показывает игровой экран', () => {
    const socket = makeSocket();
    renderGame(socket);

    fireEvent.click(screen.getByRole('button', { name: 'создать-3' }));
    const call = emitCall(socket, 'create_room');
    expect(call).toBeTruthy();
    expect(call![1]).toMatchObject({
      maxWins: 3,
      nick: 'Тестер',
      skin: 'sakura',
      isPrivate: false,
    });
    expect(typeof call![1].playerId).toBe('string');

    act(() => {
      call![2]({
        roomId: 'ABCD',
        playerToken: 'token-1',
        state: baseState({ status: 'waiting' }),
      });
    });

    expect(localStorage.getItem(STORAGE_KEYS.roomId)).toBe('ABCD');
    expect(localStorage.getItem(STORAGE_KEYS.playerToken)).toBe('token-1');
    expect(screen.getByTestId('room').textContent).toBe('ABCD');
    expect(screen.getByTestId('status').textContent).toBe('waiting');
  });

  test('подключается к комнате по коду из URL', () => {
    window.history.replaceState({}, '', '/?room=ab12');
    const socket = makeSocket();
    renderGame(socket);

    const input = screen.getByLabelText('Код комнаты') as HTMLInputElement;
    expect(input.value).toBe('AB12');
    fireEvent.click(screen.getByRole('button', { name: 'Войти' }));

    const call = emitCall(socket, 'join_room');
    expect(call![1]).toMatchObject({
      roomId: 'AB12',
      nick: 'Тестер',
    });
    act(() => {
      call![2]({
        playerToken: 'token-join',
        state: baseState({ status: 'waiting' }),
      });
    });
    expect(localStorage.getItem(STORAGE_KEYS.roomId)).toBe('AB12');
    expect(localStorage.getItem(STORAGE_KEYS.playerToken)).toBe('token-join');
    expect(screen.getByTestId('status').textContent).toBe('waiting');
  });

  test('ошибка входа показывает сообщение и не сохраняет сессию', () => {
    window.history.replaceState({}, '', '/?room=ab12');
    const socket = makeSocket();
    renderGame(socket);
    fireEvent.click(screen.getByRole('button', { name: 'Войти' }));
    const call = emitCall(socket, 'join_room');
    act(() => {
      call![2]({ error: 'Комната не найдена' });
    });
    expect(screen.getByRole('status').textContent).toBe('Комната не найдена');
    expect(localStorage.getItem(STORAGE_KEYS.roomId)).toBeNull();
  });

  test('при новом socket.id автоматически переподключается по токену', () => {
    localStorage.setItem(STORAGE_KEYS.roomId, 'WXYZ');
    localStorage.setItem(STORAGE_KEYS.playerToken, 'saved-token');
    const socket = makeSocket('sock-2');
    renderGame(socket);

    const call = emitCall(socket, 'reconnect_room');
    expect(call).toBeTruthy();
    expect(call![1]).toBe('WXYZ');
    expect(call![2]).toBe('saved-token');

    act(() => {
      call![3]({ success: true });
    });
    socket.trigger('game_state', baseState({ status: 'playing' }));
    expect(screen.getByTestId('room').textContent).toBe('WXYZ');
    expect(screen.getByTestId('status').textContent).toBe('playing');
  });

  test('ошибка reconnect_room очищает сохранённую сессию и показывает ошибку', () => {
    localStorage.setItem(STORAGE_KEYS.roomId, 'WXYZ');
    localStorage.setItem(STORAGE_KEYS.playerToken, 'saved-token');
    const socket = makeSocket('sock-2');
    renderGame(socket);

    const call = emitCall(socket, 'reconnect_room');
    act(() => {
      call![3]({ error: 'Комната закрыта' });
    });
    expect(localStorage.getItem(STORAGE_KEYS.roomId)).toBeNull();
    expect(localStorage.getItem(STORAGE_KEYS.playerToken)).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('Комната закрыта');
  });

  test('явный выход в активной партии резервирует слот и оставляет возврат по токену', () => {
    localStorage.setItem(STORAGE_KEYS.roomId, 'ABCD');
    localStorage.setItem(STORAGE_KEYS.playerToken, 'token-leave');
    const socket = makeSocket();
    renderGame(socket);
    act(() => {
      emitCall(socket, 'reconnect_room')![3]({ success: true });
    });
    socket.trigger('game_state', baseState({ status: 'playing' }));

    fireEvent.click(screen.getByRole('button', { name: 'назад' }));
    fireEvent.click(screen.getByRole('button', { name: 'подтвердить-выход' }));

    const leaveCall = emitCall(socket, 'leave_room');
    expect(leaveCall![1]).toBe('ABCD');
    act(() => {
      leaveCall![2]({ reserved: true, graceMs: 20_000 });
    });

    expect(screen.queryByTestId('game-screen')).toBeNull();
    expect(screen.getByText(/Вы вышли из партии\. Можно вернуться: \d+с/)).toBeTruthy();
    expect(localStorage.getItem(STORAGE_KEYS.roomId)).toBe('ABCD');
    expect(localStorage.getItem(STORAGE_KEYS.playerToken)).toBe('token-leave');

    fireEvent.click(screen.getByRole('button', { name: 'Вернуться в игру' }));
    const returnCall = emitCall(socket, 'reconnect_room');
    expect(returnCall![1]).toBe('ABCD');
    expect(returnCall![2]).toBe('token-leave');
    act(() => {
      returnCall![3]({ success: true });
    });
    expect(screen.queryByRole('button', { name: 'Вернуться в игру' })).toBeNull();
  });

  test('после истечения grace-периода баннер и токен сохраняются', () => {
    localStorage.setItem(STORAGE_KEYS.roomId, 'ABCD');
    localStorage.setItem(STORAGE_KEYS.playerToken, 'token-leave');
    const socket = makeSocket();
    renderGame(socket);
    act(() => {
      emitCall(socket, 'reconnect_room')![3]({ success: true });
    });
    socket.trigger('game_state', baseState({ status: 'playing' }));
    fireEvent.click(screen.getByRole('button', { name: 'назад' }));
    fireEvent.click(screen.getByRole('button', { name: 'подтвердить-выход' }));
    act(() => {
      emitCall(socket, 'leave_room')![2]({ reserved: true, graceMs: 0 });
    });

    expect(screen.getByText('Вы вышли из партии.')).toBeTruthy();
    expect(localStorage.getItem(STORAGE_KEYS.roomId)).toBe('ABCD');
    expect(localStorage.getItem(STORAGE_KEYS.playerToken)).toBe('token-leave');
    expect(screen.getByRole('button', { name: 'Вернуться в игру' })).toBeTruthy();
  });

  test('выход без резерва очищает сессию и показывает ошибку', () => {
    localStorage.setItem(STORAGE_KEYS.roomId, 'ABCD');
    localStorage.setItem(STORAGE_KEYS.playerToken, 'token-leave');
    const socket = makeSocket();
    renderGame(socket);
    act(() => {
      emitCall(socket, 'reconnect_room')![3]({ success: true });
    });
    socket.trigger('game_state', baseState({ status: 'playing' }));
    fireEvent.click(screen.getByRole('button', { name: 'назад' }));
    fireEvent.click(screen.getByRole('button', { name: 'подтвердить-выход' }));
    act(() => {
      emitCall(socket, 'leave_room')![2]({ reserved: false, error: 'Не удалось выйти' });
    });

    expect(localStorage.getItem(STORAGE_KEYS.roomId)).toBeNull();
    expect(localStorage.getItem(STORAGE_KEYS.playerToken)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Вернуться в игру' })).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('Не удалось выйти');
  });

  test('обрабатывает game_over, session_replaced и room_closed', () => {
    const socket = makeSocket();
    renderGame(socket);
    socket.trigger('game_state', baseState({ status: 'playing', isHost: true }));
    socket.trigger('game_over', {
      winner: 'red',
      yourResult: 'win',
      seriesWinner: 'host',
    });
    expect(screen.getByTestId('gameover').textContent).toBe(
      '🎉 Вы выиграли! 🏆 Вы выиграли серию!',
    );

    localStorage.setItem(STORAGE_KEYS.roomId, 'ABCD');
    localStorage.setItem(STORAGE_KEYS.playerToken, 'token');
    socket.trigger('session_replaced');
    expect(screen.getByRole('status').textContent).toBe('Игра открыта в другом окне');
    expect(screen.queryByTestId('game-screen')).toBeNull();
    expect(localStorage.getItem(STORAGE_KEYS.playerToken)).toBe('token');

    socket.trigger('game_state', baseState({ status: 'playing' }));
    socket.trigger('room_closed', { reason: 'Соперник покинул комнату' });
    expect(screen.getByRole('status').textContent).toBe(
      'Комната закрыта: Соперник покинул комнату',
    );
    expect(localStorage.getItem(STORAGE_KEYS.roomId)).toBeNull();
    expect(localStorage.getItem(STORAGE_KEYS.playerToken)).toBeNull();
  });

  test('показывает анимацию VS и анимацию через 2.5 секунды убирает её', () => {
    vi.useFakeTimers();
    localStorage.setItem(STORAGE_KEYS.roomId, 'ABCD');
    localStorage.setItem(STORAGE_KEYS.playerToken, 'token-vs');
    const socket = makeSocket();
    renderGame(socket);
    act(() => {
      emitCall(socket, 'reconnect_room')![3]({ success: true });
    });
    socket.trigger('game_state', baseState({ status: 'waiting' }));
    socket.trigger('opponent_joined', { nick1: 'Я', nick2: 'Гость' });
    expect(screen.getByTestId('vs').textContent).toBe('Я:Гость');
    expect(socket.emit).toHaveBeenCalledWith('clear_chat', 'ABCD');

    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(screen.getByTestId('vs').textContent).toBe('');
  });

  test('показывает состояния отсутствия сети и подключения', () => {
    const { unmount } = renderGame(makeSocket(), { connected: true, isOnline: false });
    expect(screen.getByText('НЕТ СЕТИ')).toBeTruthy();
    expect(screen.getByText(/Нет подключения — игра приостановлена/)).toBeTruthy();
    unmount();

    renderGame(makeSocket(), { connected: false, isOnline: true });
    expect(screen.getByText('Подключение к серверу...')).toBeTruthy();
  });
});
