// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import GameScreen from './GameScreen';
import { GameState } from '../types/game';

const baseState = (overrides: Partial<GameState> = {}): GameState => ({
  board: Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => null)),
  currentPlayer: 'red',
  status: 'finished',
  winner: 'red',
  lastPickedTile: null,
  myColor: 'red',
  myScore: 1,
  opponentScore: 0,
  maxWins: 3,
  roundFinished: true,
  seriesWinner: null,
  isHost: true,
  turnStartedAt: 0,
  turnDuration: 30000,
  lastMove: null,
  opponentConnected: true,
  nickRed: 'Host',
  nickBlack: 'Guest',
  myNick: 'Host',
  messages: [],
  hostSkin: 'sakura',
  guestSkin: 'sakura',
  ...overrides,
});

const renderGame = (gameState: GameState, waitingRestart = false) => {
  const onRestartRound = vi.fn();
  const onStartNewSeries = vi.fn();
  const onWaitForOpponent = vi.fn();
  const onClaimVictory = vi.fn();
  render(
    <GameScreen
      socket={null}
      gameState={gameState}
      roomId="ABCD"
      isMobile={false}
      validMoves={Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => false))}
      reconnecting={false}
      vsAnimation={null}
      personalGameOver="🎉 Вы выиграли!"
      waitingRestart={waitingRestart}
      opponentTyping={false}
      shakeBoard={false}
      onCellClick={vi.fn()}
      onCopyRoomCode={vi.fn()}
      onChatSend={vi.fn()}
      onBackToMenu={vi.fn()}
      onForfeit={vi.fn()}
      onRestartRound={onRestartRound}
      onStartNewSeries={onStartNewSeries}
      onWaitForOpponent={onWaitForOpponent}
      onClaimVictory={onClaimVictory}
      onOpenSettings={vi.fn()}
    />,
  );
  return { onRestartRound, onStartNewSeries, onWaitForOpponent, onClaimVictory };
};

describe('GameScreen: действия после партии и серии', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    cleanup();
  });

  test('в середине серии предлагает следующую партию и не показывает новую серию', () => {
    const { onRestartRound } = renderGame(baseState());
    const button = screen.getByRole('button', { name: 'Следующая партия' });
    expect(screen.queryByRole('button', { name: 'Новая серия' })).toBeNull();
    fireEvent.click(button);
    expect(onRestartRound).toHaveBeenCalledTimes(1);
  });

  test('после завершения серии предлагает только новую серию', () => {
    const { onStartNewSeries } = renderGame(
      baseState({ myScore: 3, seriesWinner: 'host', roundFinished: false }),
    );
    const button = screen.getByRole('button', { name: 'Новая серия' });
    expect(screen.queryByRole('button', { name: 'Следующая партия' })).toBeNull();
    fireEvent.click(button);
    expect(onStartNewSeries).toHaveBeenCalledTimes(1);
  });

  test('во время ожидания соперника скрывает кнопки и показывает статус', () => {
    renderGame(
      baseState({ myScore: 3, seriesWinner: 'host', roundFinished: false }),
      true,
    );
    expect(screen.queryByRole('button', { name: 'Новая серия' })).toBeNull();
    expect(screen.getByText('Ожидание соперника…')).toBeTruthy();
  });

  test('во время grace-периода после выхода соперника показывает обратный отсчёт', () => {
    const now = Date.now();
    renderGame(
      baseState({
        status: 'playing',
        roundFinished: false,
        seriesWinner: null,
        opponentLeft: true,
        opponentLeftGraceEndsAt: now + 15_000,
        serverNow: now,
        leaveStatus: 'grace',
      }),
    );
    expect(screen.getByText(/Соперник вышел из игры/)).toBeTruthy();
    expect(screen.getByText(/Ожидание возвращения: \d+с/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ждать' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Следующая партия' })).toBeNull();
  });

  test('после таймаута предлагает ждать или присудить победу', () => {
    const { onWaitForOpponent, onClaimVictory } = renderGame(
      baseState({
        status: 'playing',
        roundFinished: false,
        seriesWinner: null,
        opponentLeft: true,
        leaveStatus: 'choice',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Ждать' }));
    expect(onWaitForOpponent).toHaveBeenCalledTimes(1);
    fireEvent.click(
      screen.getByRole('button', { name: 'Присудить победу и ждать нового противника' }),
    );
    expect(onClaimVictory).toHaveBeenCalledTimes(1);
  });

  test('после выбора «Ждать» оставляет возможность присудить победу', () => {
    const { onClaimVictory } = renderGame(
      baseState({
        status: 'playing',
        roundFinished: false,
        seriesWinner: null,
        opponentLeft: true,
        leaveStatus: 'waiting',
      }),
    );
    expect(screen.getByText('Ожидание возвращения соперника…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ждать' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Присудить победу' }));
    expect(onClaimVictory).toHaveBeenCalledTimes(1);
  });

  test('после присуждения победы показывает ожидание нового соперника', () => {
    renderGame(
      baseState({
        status: 'waiting',
        roundFinished: false,
        seriesWinner: null,
        myScore: 0,
        opponentScore: 0,
        opponentLeft: false,
      }),
    );
    expect(screen.getByText('Ожидание нового соперника…')).toBeTruthy();
  });

  test('при закрытой вкладке соперника показывает обратный отсчёт reconnect-grace', () => {
    const now = Date.now();
    renderGame(
      baseState({
        status: 'playing',
        roundFinished: false,
        seriesWinner: null,
        myScore: 1,
        opponentScore: 0,
        opponentConnected: false,
        opponentLeft: false,
        opponentGraceEndsAt: now + 15_000,
        serverNow: now,
      }),
    );
    expect(screen.getByText('Соперник не в сети.')).toBeTruthy();
    expect(screen.getByText(/Ожидание возвращения: \d+с/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Следующая партия' })).toBeNull();
  });
});

describe('GameScreen: раскладки, зритель и игровые элементы', () => {
  const validMoves = Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => false));

  const setup = (overrides: Partial<React.ComponentProps<typeof GameScreen>> = {}) => {
    const handlers = {
      onCellClick: vi.fn(),
      onCopyRoomCode: vi.fn(),
      onChatSend: vi.fn(),
      onBackToMenu: vi.fn(),
      onForfeit: vi.fn(),
      onRestartRound: vi.fn(),
      onStartNewSeries: vi.fn(),
      onWaitForOpponent: vi.fn(),
      onClaimVictory: vi.fn(),
      onOpenSettings: vi.fn(),
    };
    const props: React.ComponentProps<typeof GameScreen> = {
      socket: null,
      gameState: baseState({
        status: 'playing',
        roundFinished: false,
        winner: null,
        turnStartedAt: Date.now(),
        turnDuration: 30_000,
      }),
      roomId: 'ABCD',
      isMobile: false,
      validMoves,
      reconnecting: false,
      vsAnimation: null,
      personalGameOver: null,
      waitingRestart: false,
      opponentTyping: false,
      shakeBoard: false,
      ...handlers,
      ...overrides,
    };
    const view = render(<GameScreen {...props} />);
    return { ...handlers, view };
  };

  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  test('desktop: игра, чат, таймер, копирование, сдача, меню и настройки', () => {
    const { onCopyRoomCode, onBackToMenu, onForfeit, onOpenSettings, onChatSend } = setup({
      gameState: baseState({
        status: 'playing',
        roundFinished: false,
        winner: null,
        isPrivate: true,
        turnStartedAt: Date.now(),
        turnDuration: 30_000,
        messages: [{ sender: 'Host', text: 'привет', timestamp: 1 }],
      }),
      roomId: 'ABCD',
    });

    expect(screen.getByText('ABCD')).toBeTruthy();
    expect(screen.getByText('🔒')).toBeTruthy();
    expect(screen.getByText('☀️ Ваш ход')).toBeTruthy();
    expect(screen.getByText('привет')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Скопировать ссылку на комнату' }));
    expect(onCopyRoomCode).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Выйти в меню' }));
    expect(onBackToMenu).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Сдаться' }));
    expect(onForfeit).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Настройки' }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);

    const input = screen.getByPlaceholderText('Сообщение...');
    fireEvent.change(input, { target: { value: 'тест' } });
    fireEvent.click(screen.getByRole('button', { name: 'Отправить сообщение' }));
    expect(onChatSend).toHaveBeenCalledWith('тест');
  });

  test('desktop: ход соперника, оффлайн-статус, без комнаты и без игроков', () => {
    setup({
      roomId: null,
      personalGameOver: null,
      gameState: baseState({
        status: 'playing',
        roundFinished: false,
        winner: null,
        currentPlayer: 'black',
        myColor: 'red',
        opponentConnected: false,
        myNick: 'Я',
        nickBlack: 'Гость',
        turnStartedAt: Date.now(),
        turnDuration: 30_000,
      }),
    });
    expect(screen.getByText('🌙 Ход противника')).toBeTruthy();
    expect(screen.getByText('Соперник не в сети')).toBeTruthy();
    expect(screen.getByText('Я vs Гость')).toBeTruthy();
    expect(screen.queryByText('Комната')).toBeNull();
  });

  test('desktop: зритель видит бейдж, имена и не видит чат, таймер и сдачу', () => {
    setup({
      gameState: baseState({
        status: 'playing',
        roundFinished: false,
        winner: null,
        myColor: null,
        isSpectator: true,
        nickRed: 'Красный',
        nickBlack: 'Чёрный',
        turnStartedAt: Date.now(),
        turnDuration: 30_000,
      }),
    });
    expect(screen.getByText('👁 Зритель')).toBeTruthy();
    expect(screen.getByText('Красный vs Чёрный')).toBeTruthy();
    expect(screen.queryByText('☀️ Ваш ход')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Сдаться' })).toBeNull();
    expect(screen.queryByPlaceholderText('Сообщение...')).toBeNull();
  });

  test('desktop: reconnect-баннер и VS-оверлей', () => {
    setup({
      reconnecting: true,
      vsAnimation: { nick1: 'Первый', nick2: 'Второй' },
    });
    expect(screen.getByText('Переподключение...')).toBeTruthy();
    expect(screen.getByText('Первый')).toBeTruthy();
    expect(screen.getByText('VS')).toBeTruthy();
    expect(screen.getByText('Второй')).toBeTruthy();
  });

  test('desktop: серия завершена без personalGameOver и с ожиданием при личном результате', () => {
    const first = setup({
      personalGameOver: null,
      gameState: baseState({ seriesWinner: 'host', roundFinished: false }),
    });
    expect(screen.getByText('Серия завершена.')).toBeTruthy();
    first.view.unmount();

    setup({
      personalGameOver: 'Вы победили',
      gameState: baseState({
        status: 'waiting',
        roundFinished: false,
        seriesWinner: null,
        myScore: 0,
        opponentScore: 0,
      }),
    });
    expect(screen.getByText('Вы победили')).toBeTruthy();
    expect(screen.getByText('Ожидание нового соперника…')).toBeTruthy();
  });

  test('desktop: ожидание соперника без личного результата', () => {
    setup({
      personalGameOver: null,
      gameState: baseState({
        status: 'waiting',
        roundFinished: false,
        seriesWinner: null,
        myScore: 0,
        opponentScore: 0,
      }),
    });
    expect(screen.getByText('Ожидание соперника…')).toBeTruthy();
  });

  test('mobile: полная раскладка с чатом, таймером, кнопками и зрителем', () => {
    const {
      onCopyRoomCode,
      onBackToMenu,
      onForfeit,
      onOpenSettings,
      onChatSend,
      view,
    } = setup({ isMobile: true, reconnecting: true, vsAnimation: { nick1: 'A', nick2: 'B' } });
    expect(screen.getByText('Переподключение...')).toBeTruthy();
    expect(screen.getByText('Соперник в сети')).toBeTruthy();
    expect(screen.getByText('💬 Чат')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Скопировать ссылку на комнату' }));
    expect(onCopyRoomCode).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Меню' }));
    fireEvent.click(screen.getByRole('button', { name: 'Сдаться' }));
    fireEvent.click(screen.getByRole('button', { name: 'Настройки' }));
    expect(onBackToMenu).toHaveBeenCalledTimes(1);
    expect(onForfeit).toHaveBeenCalledTimes(1);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);

    const input = screen.getByPlaceholderText('Сообщение...');
    fireEvent.change(input, { target: { value: 'мобильное' } });
    fireEvent.click(screen.getByRole('button', { name: 'Отправить сообщение' }));
    expect(onChatSend).toHaveBeenCalledWith('мобильное');
    view.unmount();

    setup({
      isMobile: true,
      personalGameOver: null,
      gameState: baseState({
        status: 'playing',
        roundFinished: false,
        winner: null,
        myColor: null,
        isSpectator: true,
        isPrivate: true,
        nickRed: 'R',
        nickBlack: 'B',
        opponentConnected: false,
        turnStartedAt: Date.now(),
        turnDuration: 30_000,
      }),
    });
    expect(screen.getByText('👁 Зритель')).toBeTruthy();
    expect(screen.getByText('R vs B')).toBeTruthy();
    expect(screen.getByText('Соперник не в сети')).toBeTruthy();
    expect(screen.queryByText('💬 Чат')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Сдаться' })).toBeNull();
    expect(screen.queryByText('☀️ Ваш ход')).toBeNull();
  });

  test('mobile: leave-notice choice/waiting/grace и серия/рестарт', () => {
    const { onWaitForOpponent, onClaimVictory, onRestartRound, view } = setup({
      isMobile: true,
      personalGameOver: 'Результат',
      gameState: baseState({
        status: 'playing',
        roundFinished: false,
        winner: null,
        opponentLeft: true,
        leaveStatus: 'choice',
      }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ждать' }));
    expect(onWaitForOpponent).toHaveBeenCalledTimes(1);
    fireEvent.click(
      screen.getByRole('button', { name: 'Присудить победу и ждать нового противника' }),
    );
    expect(onClaimVictory).toHaveBeenCalledTimes(1);
    view.unmount();

    const waitingView = setup({
      isMobile: true,
      gameState: baseState({
        status: 'playing',
        roundFinished: false,
        winner: null,
        opponentLeft: true,
        leaveStatus: 'waiting',
      }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Присудить победу' }));
    expect(waitingView.onClaimVictory).toHaveBeenCalledTimes(1);
    waitingView.view.unmount();

    const roundView = setup({
      isMobile: true,
      personalGameOver: 'Готово',
      gameState: baseState({ roundFinished: true }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Следующая партия' }));
    expect(roundView.onRestartRound).toHaveBeenCalledTimes(1);
    roundView.view.unmount();

    setup({
      isMobile: true,
      gameState: baseState({
        status: 'waiting',
        roundFinished: false,
        seriesWinner: null,
        myScore: 0,
        opponentScore: 0,
        opponentConnected: false,
        opponentGraceEndsAt: Date.now() + 5000,
        serverNow: Date.now(),
      }),
    });
    expect(screen.getByText('Соперник не в сети.')).toBeTruthy();
    expect(screen.getByText(/Ожидание возвращения: \d+с/)).toBeTruthy();
  });

  test('mobile: после присуждения и без личного результата показывает ожидание', () => {
    setup({
      isMobile: true,
      personalGameOver: null,
      gameState: baseState({
        status: 'waiting',
        roundFinished: false,
        seriesWinner: null,
        myScore: 0,
        opponentScore: 0,
      }),
    });
    expect(screen.getByText('Ожидание соперника…')).toBeTruthy();
  });

  test('mobile: без комнаты не показывает бейдж комнаты', () => {
    setup({ isMobile: true, roomId: null });
    expect(screen.queryByText('ABCD')).toBeNull();
  });

  test('grace-таймер тикает и останавливается по истечении', () => {
    vi.useFakeTimers();
    const now = Date.now();
    setup({
      gameState: baseState({
        status: 'playing',
        roundFinished: false,
        opponentLeft: true,
        leaveStatus: 'grace',
        opponentLeftGraceEndsAt: now + 2000,
        serverNow: now,
      }),
    });
    expect(screen.getByText('Ожидание возвращения: 2с')).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByText('Ожидание возвращения: 1с')).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByText('Ожидание возвращения: 0с')).toBeTruthy();
  });

  test('при отсутствии обратного отсчёта сбрасывает grace до нуля', () => {
    const { view } = setup({
      gameState: baseState({ status: 'playing', roundFinished: false, opponentLeft: true, leaveStatus: 'grace', opponentLeftGraceEndsAt: Date.now() + 1000 }),
    });
    expect(screen.getByText('Ожидание возвращения: 1с')).toBeTruthy();
    view.rerender(
      <GameScreen
        socket={null}
        gameState={baseState({ status: 'playing', roundFinished: false })}
        roomId="ABCD"
        isMobile={false}
        validMoves={validMoves}
        reconnecting={false}
        vsAnimation={null}
        personalGameOver={null}
        waitingRestart={false}
        opponentTyping={false}
        shakeBoard={false}
        onCellClick={vi.fn()}
        onCopyRoomCode={vi.fn()}
        onChatSend={vi.fn()}
        onBackToMenu={vi.fn()}
        onForfeit={vi.fn()}
        onRestartRound={vi.fn()}
        onStartNewSeries={vi.fn()}
        onWaitForOpponent={vi.fn()}
        onClaimVictory={vi.fn()}
        onOpenSettings={vi.fn()}
      />,
    );
    expect(screen.getByText('☀️ Ваш ход')).toBeTruthy();
  });
});
