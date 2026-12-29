// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
