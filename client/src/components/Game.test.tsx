// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import Game from './Game';
import { STORAGE_KEYS } from '../game/session';
import { GameState } from '../types/game';

const mocks = vi.hoisted(() => ({
  useSocket: vi.fn(),
}));

const soundMocks = vi.hoisted(() => ({
  initAudio: vi.fn(),
  playMoveSound: vi.fn(),
  playWinSound: vi.fn(),
  playLoseSound: vi.fn(),
  playDrawSound: vi.fn(),
  playJoinSound: vi.fn(),
}));

vi.mock('../hooks/useSocket', () => ({
  useSocket: mocks.useSocket,
}));

vi.mock('../utils/sound', () => soundMocks);

vi.mock('./Onboarding', () => ({
  default: (props: any) => (
    <div data-testid="onboarding">
      <button onClick={props.onFinish}>завершить-онбординг</button>
    </div>
  ),
}));

vi.mock('./LobbyScreen', () => ({
  default: (props: any) => (
    <div>
      <span data-testid="lobby-private">{String(props.isPrivate)}</span>
      <button onClick={() => props.onCreateRoom(3)}>создать-3</button>
      <button onClick={() => props.onCreateRoom(5)}>создать-5</button>
      <button onClick={props.onOpenJoin}>открыть-вход</button>
      <button onClick={props.onOpenRooms}>открыть-комнаты</button>
      <button onClick={props.onOpenProfile}>открыть-профиль</button>
      <button onClick={props.onOpenLeaderboard}>открыть-лидеры</button>
      <button onClick={props.onOpenSettings}>открыть-настройки</button>
      <button onClick={props.onOpenRules}>открыть-правила</button>
      <button onClick={props.onOpenPuzzles}>открыть-пазлы</button>
      <button onClick={() => props.onOpenBot('easy')}>бот-легко</button>
      <button onClick={() => props.onOpenBot('hard')}>бот-сложно</button>
      <button onClick={() => props.onPrivateChange(true)}>сделать-приватной</button>
    </div>
  ),
}));

vi.mock('./ConfirmDialog', () => ({
  default: (props: any) =>
    props.open ? (
      <div>
        <button onClick={props.onConfirm}>подтвердить-выход</button>
        <button onClick={props.onCancel}>отменить-выход</button>
      </div>
    ) : null,
}));

vi.mock('./GameScreen', () => ({
  default: (props: any) => (
    <div data-testid="game-screen">
      <span data-testid="status">{props.gameState.status}</span>
      <span data-testid="room">{props.roomId ?? ''}</span>
      <span data-testid="gameover">{props.personalGameOver ?? ''}</span>
      <span data-testid="reconnecting">{String(props.reconnecting)}</span>
      <span data-testid="waiting-restart">{String(props.waitingRestart)}</span>
      <span data-testid="opponent-typing">{String(props.opponentTyping)}</span>
      <span data-testid="shake">{String(props.shakeBoard)}</span>
      <span data-testid="messages">
        {(props.gameState.messages ?? []).map((m: any) => m.text).join(',')}
      </span>
      <span data-testid="vs">
        {props.vsAnimation ? `${props.vsAnimation.nick1}:${props.vsAnimation.nick2}` : ''}
      </span>
      <button onClick={props.onBackToMenu}>назад</button>
      <button onClick={() => props.onCellClick(0, 0)}>ход</button>
      <button onClick={() => props.onChatSend('hello')}>чат</button>
      <button onClick={props.onForfeit}>сдаться</button>
      <button onClick={props.onRestartRound}>реванш</button>
      <button onClick={props.onStartNewSeries}>новая-серия</button>
      <button onClick={props.onWaitForOpponent}>ждать</button>
      <button onClick={props.onClaimVictory}>присудить</button>
      <button onClick={props.onCopyRoomCode}>копировать</button>
      <button onClick={props.onOpenSettings}>настройки-в-игре</button>
    </div>
  ),
}));

vi.mock('./Profile', () => ({
  default: (props: any) => (
    <div data-testid="profile-modal">
      <button onClick={props.onClose}>закрыть-профиль</button>
    </div>
  ),
}));

vi.mock('./Leaderboard', () => ({
  default: (props: any) => (
    <div data-testid="leaderboard-modal">
      <button onClick={props.onClose}>закрыть-лидеров</button>
    </div>
  ),
}));

vi.mock('./RoomList', () => ({
  default: (props: any) => (
    <div data-testid="rooms-modal">
      <button onClick={() => props.onJoin('ABCD')}>войти-в-комнату</button>
      <button onClick={() => props.onSpectate('ABCD')}>смотреть-комнату</button>
      <button onClick={props.onClose}>закрыть-комнаты</button>
    </div>
  ),
}));

vi.mock('./Settings', () => ({
  default: (props: any) => (
    <div data-testid="settings-modal">
      <button onClick={props.onRestartOnboarding}>перезапустить-онбординг</button>
      <button onClick={props.onClose}>закрыть-настройки</button>
    </div>
  ),
}));

vi.mock('./RulesModal', () => ({
  default: (props: any) => (
    <div data-testid="rules-modal">
      {props.onStartTutorial && (
        <button onClick={props.onStartTutorial}>запустить-обучение</button>
      )}
      <button onClick={props.onClose}>закрыть-правила</button>
    </div>
  ),
}));

vi.mock('./TutorialGame', () => ({
  default: (props: any) => (
    <div data-testid="tutorial-modal">
      <button onClick={props.onClose}>закрыть-обучение</button>
    </div>
  ),
}));

vi.mock('./BotGame', () => ({
  default: (props: any) => (
    <div data-testid="bot-modal" data-difficulty={props.difficulty}>
      <button onClick={props.onClose}>закрыть-бота</button>
    </div>
  ),
}));

vi.mock('./PuzzleList', () => ({
  default: (props: any) => (
    <div data-testid="puzzle-list">
      <button onClick={() => props.onSelect(1)}>пазл-1</button>
      <button onClick={props.onSelectDaily}>пазл-дня</button>
      <button onClick={props.onClose}>закрыть-пазлы</button>
    </div>
  ),
}));

vi.mock('./PuzzleGame', () => ({
  default: (props: any) => (
    <div
      data-testid="puzzle-game"
      data-mode={props.mode.kind}
      data-difficulty={props.mode.kind === 'practice' ? props.mode.difficulty : ''}
    >
      <button onClick={props.onChangeDifficulty}>сменить-сложность</button>
      <button onClick={props.onClose}>закрыть-пазл</button>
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

function createRoom(
  socket: ReturnType<typeof makeSocket>,
  state: GameState = baseState(),
  roomId = 'ABCD',
) {
  fireEvent.click(screen.getByRole('button', { name: 'создать-3' }));
  const call = emitCall(socket, 'create_room')!;
  act(() => {
    call[2]({ roomId, playerToken: 'token-1', state });
  });
  return call;
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(STORAGE_KEYS.onboarded, '1');
  localStorage.setItem(STORAGE_KEYS.nick, 'Тестер');
  Element.prototype.scrollIntoView = vi.fn();
  mocks.useSocket.mockReset();
  Object.values(soundMocks).forEach((mock) => mock.mockClear());
  window.history.replaceState({}, '', '/');
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  document.title = 'Окийя — онлайн';
});

describe('Game: подключение, комната и сессия', () => {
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

  test('спрашивает ник, если его нет, и обрезает до 12 символов', () => {
    localStorage.removeItem(STORAGE_KEYS.nick);
    const prompt = vi.spyOn(window, 'prompt').mockReturnValue('ОченьДлинныйНикнейм123');
    const socket = makeSocket();
    renderGame(socket);

    fireEvent.click(screen.getByRole('button', { name: 'создать-3' }));
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(STORAGE_KEYS.nick)).toBe(
      'ОченьДлинныйНикнейм123'.slice(0, 12),
    );
    expect(emitCall(socket, 'create_room')![1].nick).toBe(
      'ОченьДлинныйНикнейм123'.slice(0, 12),
    );
  });

  test('при пустом ответе prompt использует ник по умолчанию', () => {
    localStorage.removeItem(STORAGE_KEYS.nick);
    vi.spyOn(window, 'prompt').mockReturnValue('');
    const socket = makeSocket();
    renderGame(socket);

    fireEvent.click(screen.getByRole('button', { name: 'создать-5' }));
    expect(localStorage.getItem(STORAGE_KEYS.nick)).toBe('Игрок');
    expect(emitCall(socket, 'create_room')![1].nick).toBe('Игрок');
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

  test('модалка входа: ввод, Enter, отмена и отсутствие соединения', () => {
    const socket = makeSocket();
    renderGame(socket);
    fireEvent.click(screen.getByRole('button', { name: 'открыть-вход' }));
    const input = screen.getByLabelText('Код комнаты') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'wxyz' } });
    expect(input.value).toBe('WXYZ');
    fireEvent.keyDown(input, { key: 'a' });
    fireEvent.click(screen.getByRole('button', { name: 'Отмена' }));
    expect(screen.queryByLabelText('Код комнаты')).toBeNull();

    // Повторно открываем, вводим код и отправляем Enter.
    fireEvent.click(screen.getByRole('button', { name: 'открыть-вход' }));
    const input2 = screen.getByLabelText('Код комнаты') as HTMLInputElement;
    fireEvent.change(input2, { target: { value: 'q1w2' } });
    fireEvent.keyDown(input2, { key: 'Enter' });
    expect(emitCall(socket, 'join_room')![1]).toMatchObject({ roomId: 'Q1W2' });

    // Закрытие по клику на оверлей.
    fireEvent.click(screen.getByLabelText('Код комнаты').closest('[role="dialog"]')!.parentElement!);
    expect(screen.queryByLabelText('Код комнаты')).toBeNull();
  });

  test('вход и зрительство без сокета показывают ошибку соединения', async () => {
    localStorage.setItem(STORAGE_KEYS.nick, 'Тестер');
    renderGame(null);

    fireEvent.click(screen.getByRole('button', { name: 'открыть-вход' }));
    fireEvent.change(screen.getByLabelText('Код комнаты'), { target: { value: 'AB12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Войти' }));
    expect(screen.getByRole('status').textContent).toBe('Нет соединения с сервером');

    fireEvent.click(screen.getByRole('button', { name: 'открыть-комнаты' }));
    fireEvent.click(await screen.findByRole('button', { name: 'смотреть-комнату' }));
    expect(screen.getByRole('status').textContent).toBe('Нет соединения с сервером');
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

  test('таймер возврата обновляется и очищается по истечении grace-периода', () => {
    vi.useFakeTimers();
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
      emitCall(socket, 'leave_room')![2]({ reserved: true, graceMs: 2000 });
    });
    expect(screen.getByText(/Можно вернуться: 2с/)).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByText(/Можно вернуться: 1с/)).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(screen.getByText('Вы вышли из партии.')).toBeTruthy();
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

  test('выход из ожидающей комнаты не запрашивает подтверждение слота', () => {
    const socket = makeSocket();
    renderGame(socket);
    createRoom(socket, baseState({ status: 'waiting' }));
    fireEvent.click(screen.getByRole('button', { name: 'назад' }));
    fireEvent.click(screen.getByRole('button', { name: 'подтвердить-выход' }));

    const leave = emitCall(socket, 'leave_room');
    expect(leave).toHaveLength(2);
    expect(leave![1]).toBe('ABCD');
    expect(localStorage.getItem(STORAGE_KEYS.roomId)).toBeNull();
    expect(screen.queryByTestId('game-screen')).toBeNull();
  });

  test('отмена подтверждения выхода возвращает в игру', () => {
    const socket = makeSocket();
    renderGame(socket);
    createRoom(socket);
    fireEvent.click(screen.getByRole('button', { name: 'назад' }));
    fireEvent.click(screen.getByRole('button', { name: 'отменить-выход' }));
    expect(screen.getByTestId('game-screen')).toBeTruthy();
    expect(emitCall(socket, 'leave_room')).toBeUndefined();
  });

  test('выход без сохранённой сессии и без roomId просто сбрасывает состояние', () => {
    const socket = makeSocket();
    renderGame(socket);
    socket.trigger('game_state', baseState({ status: 'playing' }));
    expect(screen.getByTestId('room').textContent).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'назад' }));
    fireEvent.click(screen.getByRole('button', { name: 'подтвердить-выход' }));
    expect(screen.queryByTestId('game-screen')).toBeNull();
    expect(emitCall(socket, 'leave_room')).toBeUndefined();
  });

  test('резерв без сохранённой сессии не показывает баннер возврата', () => {
    localStorage.setItem(STORAGE_KEYS.roomId, 'ABCD');
    localStorage.setItem(STORAGE_KEYS.playerToken, 'token');
    const socket = makeSocket();
    renderGame(socket);
    act(() => {
      emitCall(socket, 'reconnect_room')![3]({ success: true });
    });
    socket.trigger('game_state', baseState({ status: 'playing' }));
    fireEvent.click(screen.getByRole('button', { name: 'назад' }));
    localStorage.removeItem(STORAGE_KEYS.roomId);
    localStorage.removeItem(STORAGE_KEYS.playerToken);
    fireEvent.click(screen.getByRole('button', { name: 'подтвердить-выход' }));
    act(() => {
      emitCall(socket, 'leave_room')![2]({ reserved: true, graceMs: 5000 });
    });
    expect(screen.queryByRole('button', { name: 'Вернуться в игру' })).toBeNull();
    expect(localStorage.getItem(STORAGE_KEYS.roomId)).toBeNull();
  });

  test('возврат в игру без сессии и с ошибкой reconnect корректно закрывает баннер', () => {
    localStorage.setItem(STORAGE_KEYS.roomId, 'ABCD');
    localStorage.setItem(STORAGE_KEYS.playerToken, 'token');
    const socket = makeSocket();
    renderGame(socket);
    createRoom(socket);
    fireEvent.click(screen.getByRole('button', { name: 'назад' }));
    fireEvent.click(screen.getByRole('button', { name: 'подтвердить-выход' }));
    act(() => {
      emitCall(socket, 'leave_room')![2]({ reserved: true, graceMs: 5000 });
    });
    localStorage.removeItem(STORAGE_KEYS.roomId);
    localStorage.removeItem(STORAGE_KEYS.playerToken);
    fireEvent.click(screen.getByRole('button', { name: 'Вернуться в игру' }));
    expect(screen.queryByRole('button', { name: 'Вернуться в игру' })).toBeNull();

    // Повторный выход и ошибка reconnect.
    createRoom(socket);
    fireEvent.click(screen.getByRole('button', { name: 'назад' }));
    fireEvent.click(screen.getByRole('button', { name: 'подтвердить-выход' }));
    act(() => {
      emitCall(socket, 'leave_room')![2]({ reserved: true, graceMs: 5000 });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Вернуться в игру' }));
    const returnCall = emitCall(socket, 'reconnect_room');
    act(() => {
      returnCall![3]({ error: 'Не удалось вернуться' });
    });
    expect(screen.getByRole('status').textContent).toBe('Не удалось вернуться');
    expect(localStorage.getItem(STORAGE_KEYS.roomId)).toBeNull();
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

  test('game_over проигрыш/ничья, встряска и сброс состояния при новом ходе', () => {
    vi.useFakeTimers();
    const socket = makeSocket();
    renderGame(socket);
    socket.trigger('game_state', baseState({ status: 'waiting' }));
    socket.trigger('game_state', baseState({ status: 'playing' }));

    socket.trigger('game_over', { winner: 'black', yourResult: 'lose', seriesWinner: null });
    expect(screen.getByTestId('gameover').textContent).toContain('Поражение');
    expect(screen.getByTestId('shake').textContent).toBe('true');
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(screen.getByTestId('shake').textContent).toBe('false');

    socket.trigger('game_over', { winner: null, yourResult: 'draw', seriesWinner: null });
    expect(screen.getByTestId('gameover').textContent).toContain('Ничья');

    socket.trigger('chat_cleared');
    expect(screen.getByTestId('messages').textContent).toBe('');
    socket.trigger('chat_cleared');
  });

  test('обновляет сообщения, typing и заголовок страницы для игрока и зрителя', () => {
    const socket = makeSocket();
    renderGame(socket);
    socket.trigger(
      'game_state',
      baseState({
        status: 'playing',
        currentPlayer: 'red',
        myColor: 'red',
        messages: [{ sender: 'Я', text: 'Привет', timestamp: 1 }],
      }),
    );
    expect(screen.getByTestId('messages').textContent).toBe('Привет');
    expect(document.title).toBe('☀️ Ваш ход — Окийя');

    socket.trigger('opponent_typing', true);
    expect(screen.getByTestId('opponent-typing').textContent).toBe('true');
    socket.trigger('opponent_typing', false);
    expect(screen.getByTestId('opponent-typing').textContent).toBe('false');

    socket.trigger('game_state', baseState({ currentPlayer: 'black', myColor: 'red' }));
    expect(document.title).toBe('🌙 Ход соперника — Окийя');

    socket.trigger(
      'game_state',
      baseState({
        isSpectator: true,
        myColor: null,
        nickRed: 'Красный',
        nickBlack: 'Чёрный',
        status: 'playing',
      }),
    );
    expect(document.title).toBe('👁 Красный vs Чёрный — Окийя');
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

describe('Game: игровые действия, лобби и модалки', () => {
  test('ходы: проверки очереди, ошибка/успех сервера и звук', () => {
    const socket = makeSocket();
    renderGame(socket);
    createRoom(socket, baseState(), 'ABCD');

    fireEvent.click(screen.getByRole('button', { name: 'чат' }));
    expect(socket.emit).toHaveBeenCalledWith('chat_message', 'ABCD', 'hello');

    fireEvent.click(screen.getByRole('button', { name: 'ход' }));
    const moveCall = emitCall(socket, 'move')!;
    expect(moveCall.slice(1, 4)).toEqual(['ABCD', 0, 0]);
    act(() => {
      moveCall[4]({ error: 'Нельзя так ходить' });
    });
    expect(screen.getByRole('status').textContent).toBe('Нельзя так ходить');

    fireEvent.click(screen.getByRole('button', { name: 'ход' }));
    act(() => {
      emitCall(socket, 'move')![4]({ success: true });
    });
    expect(soundMocks.playMoveSound).toHaveBeenCalledTimes(1);

    socket.trigger('game_state', baseState({ currentPlayer: 'black', myColor: 'red' }));
    fireEvent.click(screen.getByRole('button', { name: 'ход' }));
    expect(screen.getByRole('status').textContent).toBe('Сейчас не ваш ход');

    socket.trigger(
      'game_state',
      baseState({ currentPlayer: 'red', myColor: 'red', opponentLeft: true }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'ход' }));
    expect(screen.getByRole('status').textContent).toBe(
      'Соперник вышел из игры — дождитесь возвращения или присудите победу',
    );
  });

  test('реванш и новая серия: ожидание и ошибка сервера', () => {
    const socket = makeSocket();
    renderGame(socket);
    createRoom(socket);

    fireEvent.click(screen.getByRole('button', { name: 'реванш' }));
    expect(screen.getByTestId('waiting-restart').textContent).toBe('true');
    act(() => {
      emitCall(socket, 'restart_round')![2]({ error: 'Нельзя' });
    });
    expect(screen.getByTestId('waiting-restart').textContent).toBe('false');

    fireEvent.click(screen.getByRole('button', { name: 'новая-серия' }));
    expect(screen.getByTestId('waiting-restart').textContent).toBe('true');
    act(() => {
      emitCall(socket, 'reset_room')![2]({ success: true });
    });
    expect(screen.getByTestId('waiting-restart').textContent).toBe('true');
  });

  test('сдача, ожидание и присуждение победы', () => {
    const socket = makeSocket();
    renderGame(socket);
    createRoom(socket);

    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(screen.getByRole('button', { name: 'сдаться' }));
    expect(emitCall(socket, 'forfeit')).toBeUndefined();

    fireEvent.click(screen.getByRole('button', { name: 'сдаться' }));
    expect(confirm).toHaveBeenCalledTimes(2);
    act(() => {
      emitCall(socket, 'forfeit')![2]({ error: 'Нельзя сдаться' });
    });
    expect(screen.getByRole('status').textContent).toBe('Нельзя сдаться');

    fireEvent.click(screen.getByRole('button', { name: 'ждать' }));
    act(() => {
      emitCall(socket, 'wait_for_opponent')![2]({ error: 'Ошибка ожидания' });
    });
    expect(screen.getByRole('status').textContent).toBe('Ошибка ожидания');

    fireEvent.click(screen.getByRole('button', { name: 'присудить' }));
    act(() => {
      emitCall(socket, 'claim_victory')![2]({ error: 'Ошибка присуждения' });
    });
    expect(screen.getByRole('status').textContent).toBe('Ошибка присуждения');
  });

  test('копирует ссылку на комнату: успех, ошибка и отсутствие clipboard', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    const socket = makeSocket();
    renderGame(socket);
    createRoom(socket);

    fireEvent.click(screen.getByRole('button', { name: 'копировать' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith('http://localhost:3000?room=ABCD');
    expect(screen.getByRole('status').textContent).toBe('Ссылка на комнату скопирована!');
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.queryByRole('status')).toBeNull();

    writeText.mockRejectedValueOnce(new Error('denied'));
    fireEvent.click(screen.getByRole('button', { name: 'копировать' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole('status').textContent).toBe('Не удалось скопировать ссылку');

    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    fireEvent.click(screen.getByRole('button', { name: 'копировать' }));
    expect(screen.getByRole('status').textContent).toBe('Не удалось скопировать ссылку');
  });

  test('баннер переподключения, таймаут 5 секунд и восстановление', () => {
    vi.useFakeTimers();
    const socket = makeSocket();
    const view = renderGame(socket);
    createRoom(socket);

    mocks.useSocket.mockReturnValue({ socket, connected: false, isOnline: true });
    view.rerender(<Game />);
    expect(screen.getByText('Подключение к серверу...')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe(
      'Потеряно соединение с сервером. Переподключение...',
    );

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByRole('status').textContent).toBe(
      'Не удалось переподключиться. Обновите страницу.',
    );

    mocks.useSocket.mockReturnValue({ socket, connected: true, isOnline: true });
    view.rerender(<Game />);
    expect(screen.getByTestId('reconnecting').textContent).toBe('false');
    expect(screen.queryByRole('status')).toBeNull();
  });

  test('онбординг показывается без флага и закрывается по завершении', async () => {
    localStorage.removeItem(STORAGE_KEYS.onboarded);
    renderGame(makeSocket());
    fireEvent.click(await screen.findByRole('button', { name: 'завершить-онбординг' }));
    await waitFor(() => {
      expect(screen.queryByTestId('onboarding')).toBeNull();
    });
  });

  test('все разделы лобби открываются, закрываются и меняют состояние', async () => {
    const socket = makeSocket();
    renderGame(socket);

    fireEvent.click(screen.getByRole('button', { name: 'сделать-приватной' }));
    expect(screen.getByTestId('lobby-private').textContent).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'открыть-профиль' }));
    const profile = await screen.findByTestId('profile-modal');
    fireEvent.click(profile);
    fireEvent.click(profile.parentElement!.parentElement!);
    await waitFor(() => expect(screen.queryByTestId('profile-modal')).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: 'открыть-лидеры' }));
    const leaderboard = await screen.findByTestId('leaderboard-modal');
    fireEvent.click(leaderboard.parentElement!.parentElement!);
    await waitFor(() => expect(screen.queryByTestId('leaderboard-modal')).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: 'открыть-комнаты' }));
    const rooms = await screen.findByTestId('rooms-modal');
    fireEvent.click(rooms);
    fireEvent.click(rooms.parentElement!.parentElement!);
    await waitFor(() => expect(screen.queryByTestId('rooms-modal')).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: 'открыть-настройки' }));
    const settings = await screen.findByTestId('settings-modal');
    fireEvent.click(settings.parentElement!.parentElement!);
    await waitFor(() => expect(screen.queryByTestId('settings-modal')).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: 'открыть-правила' }));
    fireEvent.click(await screen.findByRole('button', { name: 'закрыть-правила' }));
    await waitFor(() => expect(screen.queryByTestId('rules-modal')).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: 'открыть-правила' }));
    fireEvent.click(await screen.findByRole('button', { name: 'запустить-обучение' }));
    fireEvent.click(await screen.findByRole('button', { name: 'закрыть-обучение' }));
    await waitFor(() => expect(screen.queryByTestId('tutorial-modal')).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: 'бот-сложно' }));
    const bot = await screen.findByTestId('bot-modal');
    expect(bot.getAttribute('data-difficulty')).toBe('hard');
    fireEvent.click(screen.getByRole('button', { name: 'закрыть-бота' }));
    await waitFor(() => expect(screen.queryByTestId('bot-modal')).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: 'открыть-пазлы' }));
    fireEvent.click(await screen.findByRole('button', { name: 'пазл-дня' }));
    const daily = await screen.findByTestId('puzzle-game');
    expect(daily.getAttribute('data-mode')).toBe('daily');
    fireEvent.click(screen.getByRole('button', { name: 'сменить-сложность' }));
    fireEvent.click(await screen.findByRole('button', { name: 'пазл-1' }));
    const practice = await screen.findByTestId('puzzle-game');
    expect(practice.getAttribute('data-mode')).toBe('practice');
    expect(practice.getAttribute('data-difficulty')).toBe('1');
    fireEvent.click(screen.getByRole('button', { name: 'закрыть-пазл' }));
    await waitFor(() => expect(screen.queryByTestId('puzzle-game')).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: 'открыть-пазлы' }));
    fireEvent.click(await screen.findByRole('button', { name: 'закрыть-пазлы' }));
    await waitFor(() => expect(screen.queryByTestId('puzzle-list')).toBeNull());
  });

  test('перезапуск онбординга из настроек открывает его снова', async () => {
    renderGame(makeSocket());
    fireEvent.click(screen.getByRole('button', { name: 'открыть-настройки' }));
    fireEvent.click(await screen.findByRole('button', { name: 'перезапустить-онбординг' }));
    expect(await screen.findByTestId('onboarding')).toBeTruthy();
  });

  test('вход из списка комнат, ошибка зрительства и успешное зрительство с выходом', async () => {
    const socket = makeSocket();
    renderGame(socket);

    fireEvent.click(screen.getByRole('button', { name: 'открыть-комнаты' }));
    fireEvent.click(await screen.findByRole('button', { name: 'войти-в-комнату' }));
    const joinCall = emitCall(socket, 'join_room')!;
    expect(joinCall[1]).toMatchObject({ roomId: 'ABCD' });
    act(() => {
      joinCall[2]({ error: 'Комната закрыта' });
    });
    expect(screen.getByRole('status').textContent).toBe('Комната закрыта');

    fireEvent.click(screen.getByRole('button', { name: 'открыть-комнаты' }));
    fireEvent.click(await screen.findByRole('button', { name: 'смотреть-комнату' }));
    act(() => {
      emitCall(socket, 'spectate_room')![2]({ error: 'Комната уже идёт' });
    });
    expect(screen.getByRole('status').textContent).toBe('Комната уже идёт');

    fireEvent.click(screen.getByRole('button', { name: 'открыть-комнаты' }));
    fireEvent.click(await screen.findByRole('button', { name: 'смотреть-комнату' }));
    act(() => {
      emitCall(socket, 'spectate_room')![2]({
        state: baseState({ isSpectator: true, myColor: null }),
      });
    });
    expect(screen.getByTestId('game-screen')).toBeTruthy();
    expect(localStorage.getItem(STORAGE_KEYS.roomId)).toBe('ABCD');
    expect(localStorage.getItem(STORAGE_KEYS.playerToken)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'назад' }));
    expect(emitCall(socket, 'leave_room')![1]).toBe('ABCD');
    expect(screen.queryByTestId('game-screen')).toBeNull();
  });

  test('настройки доступны из игрового экрана', async () => {
    const socket = makeSocket();
    renderGame(socket);
    createRoom(socket);
    fireEvent.click(screen.getByRole('button', { name: 'настройки-в-игре' }));
    fireEvent.click(await screen.findByRole('button', { name: 'закрыть-настройки' }));
    await waitFor(() => expect(screen.queryByTestId('settings-modal')).toBeNull());
  });
});
