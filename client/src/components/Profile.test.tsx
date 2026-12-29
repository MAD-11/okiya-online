// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import Profile from './Profile';

vi.mock('./ReplayViewer', () => ({
  default: (props: any) => (
    <div data-testid="replay-viewer">
      <span>{props.gameId}</span>
      <button onClick={props.onClose}>закрыть-реплей</button>
    </div>
  ),
}));

const makeSocket = (data: any, deferred = false) => {
  let callback: ((res: any) => void) | undefined;
  const socket = {
    emit: vi.fn((event: string, _playerId: string, cb: (res: any) => void) => {
      if (event !== 'get_profile') return;
      if (deferred) {
        callback = cb;
        return;
      }
      cb(data);
    }),
  };
  return { socket, resolve: (value: any) => callback?.(value) };
};

const game = (overrides: Record<string, any> = {}) => ({
  roomId: 'ABCD',
  gameId: 'game-1',
  winner: 'host',
  players: { host: 'player-id-host', guest: 'guest-player-id' },
  nicks: { host: 'Хост', guest: 'Гость' },
  timestamp: Date.UTC(2026, 0, 15, 12, 30),
  maxWins: 3,
  ...overrides,
});

const statsWith = (overrides: Record<string, any> = {}) => ({
  games: 3,
  wins: 2,
  draws: 1,
  rating: 1040,
  puzzlesSolved: 12,
  dailyStreak: 4,
  bestDailyStreak: 9,
  dailySolvedToday: true,
  dailyTotal: 11,
  history: [],
  ...overrides,
});

describe('Profile: статистика ежедневного пазла', () => {
  afterEach(() => {
    cleanup();
  });

  test('показывает серию, рекорд и статус сегодняшнего пазла', async () => {
    const { socket } = makeSocket(statsWith());

    render(<Profile onClose={vi.fn()} socket={socket as any} playerId="p1" />);

    expect(await screen.findByText('1040')).toBeTruthy();
    expect(screen.getByText('✅ Пазл дня решён')).toBeTruthy();
    expect(screen.getByText('Всего: 11')).toBeTruthy();
    expect(screen.getByText('🔥 4')).toBeTruthy();
    expect(screen.getByText('🏆 9')).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy();
  });

  test('для нерешённого сегодняшнего пазла показывает приглашение', async () => {
    const { socket } = makeSocket(
      statsWith({ games: 0, wins: 0, draws: 0, puzzlesSolved: 0, dailyStreak: 0, bestDailyStreak: 2, dailySolvedToday: false, dailyTotal: 2 }),
    );

    render(<Profile onClose={vi.fn()} socket={socket as any} playerId="p1" />);

    expect(await screen.findByText('📅 Пазл дня ещё не решён')).toBeTruthy();
    expect(screen.getByText('🏆 2')).toBeTruthy();
  });

  test('показывает загрузку до ответа сервера и пустые значения при отсутствии полей', async () => {
    const { socket, resolve } = makeSocket(null, true);
    render(<Profile onClose={vi.fn()} socket={socket as any} playerId="p1" />);
    expect(screen.getByText('Загрузка...')).toBeTruthy();

    resolve({ rating: 1000, history: [] });
    expect(await screen.findByText('Всего: 0')).toBeTruthy();
    expect(screen.getByText('🔥 0')).toBeTruthy();
    expect(screen.getByText('🏆 0')).toBeTruthy();
    expect(screen.getByText('Нет сыгранных игр')).toBeTruthy();
  });

  test('без сокета или playerId сразу показывает пустой профиль', async () => {
    const { socket } = makeSocket({ rating: 999 });
    const first = render(<Profile onClose={vi.fn()} socket={null} playerId="p1" />);
    expect(await screen.findByText('1000')).toBeTruthy();
    expect(screen.getByText('Нет сыгранных игр')).toBeTruthy();
    first.unmount();

    render(<Profile onClose={vi.fn()} socket={socket as any} playerId="" />);
    expect(await screen.findByText('1000')).toBeTruthy();
    expect(socket.emit).not.toHaveBeenCalled();
  });

  test('ответ null заменяется пустой статистикой', async () => {
    const { socket } = makeSocket(null);
    render(<Profile onClose={vi.fn()} socket={socket as any} playerId="p1" />);
    expect(await screen.findByText('1000')).toBeTruthy();
    expect(screen.getByText('Нет сыгранных игр')).toBeTruthy();
  });

  test('не обновляет состояние после размонтирования до ответа', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { socket, resolve } = makeSocket(null, true);
    const { unmount } = render(<Profile onClose={vi.fn()} socket={socket as any} playerId="p1" />);
    unmount();
    resolve(statsWith());
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  test('закрытие профиля вызывает onClose', async () => {
    const onClose = vi.fn();
    const { socket } = makeSocket(statsWith());
    render(<Profile onClose={onClose} socket={socket as any} playerId="p1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Закрыть' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('Profile: история игр и реплеи', () => {
  afterEach(() => {
    cleanup();
  });

  test('показывает победы, поражения, ничьи, ники и fallback по укороченным id', async () => {
    const history = [
      game({ gameId: 'g-win-host', winner: 'host', nicks: { host: 'Хост', guest: 'Гость' } }),
      game({
        gameId: 'g-win-guest',
        winner: 'guest',
        players: { host: 'player-id-host', guest: 'guest-player-id' },
        nicks: { host: '', guest: 'ПолныйНик' },
      }),
      game({ gameId: 'g-draw', winner: 'draw', nicks: undefined }),
      game({
        gameId: undefined,
        winner: 'host',
        players: { host: 'player-id-host', guest: 'other-guest-id' },
        nicks: undefined,
      }),
    ];
    const { socket } = makeSocket(statsWith({ history }));
    render(<Profile onClose={vi.fn()} socket={socket as any} playerId="player-id-host" />);

    expect(await screen.findByText('vs Гость')).toBeTruthy();
    expect(screen.getByText('vs ПолныйНик')).toBeTruthy();
    expect(screen.getByText('vs other-gu')).toBeTruthy();
    expect(screen.getAllByText('Победа')).toHaveLength(2);
    expect(screen.getAllByText('Поражение')).toHaveLength(1);
    expect(screen.getByText('Ничья')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: '▶ Смотреть' })).toHaveLength(3);
    expect(screen.getAllByText('—')).toHaveLength(1);
  });

  test('гостевой профиль видит свою победу и подставляет ник хоста', async () => {
    const history = [
      game({
        winner: 'guest',
        nicks: { host: '', guest: 'Я' },
        players: { host: 'abcdefghijkl', guest: 'guest-id' },
      }),
    ];
    const { socket } = makeSocket(statsWith({ history }));
    render(<Profile onClose={vi.fn()} socket={socket as any} playerId="guest-id" />);

    expect(await screen.findByText('Победа')).toBeTruthy();
    expect(screen.getByText('vs abcdefgh')).toBeTruthy();
  });

  test('история ограничена 15 последними играми', async () => {
    const history = Array.from({ length: 17 }, (_, i) =>
      game({
        gameId: `game-${i}`,
        nicks: { host: 'Хост', guest: `Гость-${i}` },
      }),
    );
    const { socket } = makeSocket(statsWith({ history }));
    render(<Profile onClose={vi.fn()} socket={socket as any} playerId="player-id-host" />);

    expect(await screen.findByText('vs Гость-14')).toBeTruthy();
    expect(screen.queryByText('vs Гость-15')).toBeNull();
    expect(screen.getAllByRole('button', { name: '▶ Смотреть' })).toHaveLength(15);
  });

  test('открывает реплей по кнопке и закрывает его', async () => {
    const history = [game({ gameId: 'replay-42' })];
    const { socket } = makeSocket(statsWith({ history }));
    render(<Profile onClose={vi.fn()} socket={socket as any} playerId="player-id-host" />);

    fireEvent.click(await screen.findByRole('button', { name: '▶ Смотреть' }));
    expect(screen.getByTestId('replay-viewer').textContent).toContain('replay-42');
    fireEvent.click(screen.getByRole('button', { name: 'закрыть-реплей' }));
    expect(screen.queryByTestId('replay-viewer')).toBeNull();
  });

  test('не открывает реплей без сокета', async () => {
    render(<Profile onClose={vi.fn()} socket={null} playerId="player-id-host" />);
    expect(await screen.findByText('Нет сыгранных игр')).toBeTruthy();
    expect(screen.queryByTestId('replay-viewer')).toBeNull();
  });
});
