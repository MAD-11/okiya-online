import { createServer, Server as HttpServer } from 'http';
import { Server } from 'socket.io';
import { io as Client, Socket as ClientSocket } from 'socket.io-client';
import { pubClient } from '../src/redis';
import { setupSocket } from '../src/socket/handler';
import {
  generateDailyPuzzle,
  generateWinIn1,
  getDailyDifficulty,
} from '../src/puzzle/generator';
import {
  getDailyProgress,
  getLeaderboard,
  getPlayerStats,
  getUtcDate,
  recordDailyPuzzleSolved,
  recordPuzzleSolved,
  rememberPlayerNick,
  saveGameResult,
} from '../src/stats';

const RUN_ID = `feat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const player = (name: string) => `${RUN_ID}-${name}`;

async function cleanupPlayers(ids: string[]) {
  for (const id of ids) {
    const keys = await pubClient.keys(`okiya:*${id}*`);
    if (keys.length) await pubClient.del(...keys);
    await pubClient.hdel('okiya:player:nicks', id);
    await pubClient.zrem('okiya:leaderboard:rating', id);
    await pubClient.zrem('okiya:leaderboard:puzzles', id);
  }
}

describe('Ежедневный пазл: генерация', () => {
  test('generateDailyPuzzle детерминирован для одной даты и уникален по id', () => {
    const first = generateDailyPuzzle('2026-12-23');
    const second = generateDailyPuzzle('2026-12-23');
    expect(second).toEqual(first);
    expect(first.id).toBe('daily-2026-12-23');
    expect(first.board).toHaveLength(4);
    expect(first.solution).toHaveLength(1);
  });

  test('разные даты дают разные пазлы', () => {
    const a = generateDailyPuzzle('2026-12-23');
    const b = generateDailyPuzzle('2026-12-24');
    expect(b.id).toBe('daily-2026-12-24');
    expect(b.board).not.toEqual(a.board);
  });

  test('сложность чередуется по дням и совпадает с типом пазла', () => {
    const dates = ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'];
    const difficulties = dates.map(getDailyDifficulty);
    for (let i = 1; i < difficulties.length; i++) {
      expect(difficulties[i]).not.toBe(difficulties[i - 1]);
    }
    for (const date of dates) {
      const puzzle = generateDailyPuzzle(date);
      expect(puzzle.difficulty).toBe(getDailyDifficulty(date));
      expect(puzzle.type).toBe(puzzle.difficulty === 1 ? 'win' : 'block');
    }
  });

  test('seed не ломает валидность обычных генераторов', () => {
    const puzzle = generateWinIn1();
    expect(puzzle.type).toBe('win');
    expect(puzzle.difficulty).toBe(1);
  });
});

describe('Ежедневный пазл и лидерборд: Redis', () => {
  const ids: string[] = [];
  const make = (name: string) => {
    const id = player(name);
    ids.push(id);
    return id;
  };

  afterAll(async () => {
    await cleanupPlayers(ids);
  });

  test('засчёт ежедневного пазла один раз в день, серия и рекорд сохраняются', async () => {
    const id = make('daily');

    const day1 = await recordDailyPuzzleSolved(id, '2026-12-20');
    expect(day1).toEqual({ recorded: true, totalSolved: 1, streak: 1, bestStreak: 1 });

    const duplicate = await recordDailyPuzzleSolved(id, '2026-12-20');
    expect(duplicate.recorded).toBe(false);
    expect(duplicate.totalSolved).toBe(1);
    expect(duplicate.streak).toBe(1);

    const progressDay1 = await getDailyProgress(id, '2026-12-20');
    expect(progressDay1).toMatchObject({
      streak: 1,
      bestStreak: 1,
      solvedToday: true,
      total: 1,
      lastDate: '2026-12-20',
    });

    const day2 = await recordDailyPuzzleSolved(id, '2026-12-21');
    expect(day2.recorded).toBe(true);
    expect(day2.streak).toBe(2);
    expect(day2.bestStreak).toBe(2);
    expect(day2.totalSolved).toBe(2);

    // Пропуск дня сбрасывает текущую серию, рекорд остаётся.
    const day4 = await recordDailyPuzzleSolved(id, '2026-12-23');
    expect(day4.recorded).toBe(true);
    expect(day4.streak).toBe(1);
    expect(day4.bestStreak).toBe(2);
    expect(day4.totalSolved).toBe(3);

    // Серия ещё жива на следующий день после последнего решения...
    const nextDay = await getDailyProgress(id, '2026-12-24');
    expect(nextDay.streak).toBe(1);
    expect(nextDay.solvedToday).toBe(false);
    // ...но через день без решения отображается как прерванная.
    const stale = await getDailyProgress(id, '2026-12-25');
    expect(stale.streak).toBe(0);
    expect(stale.bestStreak).toBe(2);
    expect(stale.solvedToday).toBe(false);

    const current = await getDailyProgress(id);
    const profile = await getPlayerStats(id);
    expect(profile).toMatchObject({
      puzzlesSolved: 3,
      bestDailyStreak: 2,
      dailyTotal: 3,
      dailyStreak: current.streak,
      dailySolvedToday: current.solvedToday,
    });
  });

  test('getUtcDate и getDailyProgress не падают на текущей дате', async () => {
    const id = make('today');
    const today = getUtcDate();
    const progress = await getDailyProgress(id, today);
    expect(progress).toMatchObject({ streak: 0, bestStreak: 0, solvedToday: false, total: 0 });
  });

  test('лидерборд по пазлам и рейтингу учитывает результаты и находит своё место', async () => {
    const a = make('lb-a');
    const b = make('lb-b');

    await rememberPlayerNick(a, 'Alpha');
    await rememberPlayerNick(b, 'Beta');
    await recordPuzzleSolved(a);
    await recordPuzzleSolved(a);
    await recordPuzzleSolved(b);

    const puzzlesBoard = await getLeaderboard('puzzles', 50, a);
    const entryA = puzzlesBoard.entries.find(e => e.playerId === a);
    const entryB = puzzlesBoard.entries.find(e => e.playerId === b);
    expect(entryA).toBeDefined();
    expect(entryB).toBeDefined();
    expect(entryA!.nick).toBe('Alpha');
    expect(entryA!.puzzlesSolved).toBe(2);
    expect(entryB!.puzzlesSolved).toBe(1);
    expect(entryA!.rank).toBeLessThan(entryB!.rank);
    expect(puzzlesBoard.me).toMatchObject({ playerId: a, rank: entryA!.rank });
    expect(puzzlesBoard.me!.rating).toBe(1000);

    await saveGameResult({
      roomId: 'ROOM',
      gameId: 'game-1',
      winner: 'host',
      players: { host: a, guest: b },
      nicks: { host: 'Alpha', guest: 'Beta' },
      timestamp: Date.now(),
      maxWins: 1,
    });

    const ratingBoard = await getLeaderboard('rating', 50, a);
    const ratedA = ratingBoard.entries.find(e => e.playerId === a);
    const ratedB = ratingBoard.entries.find(e => e.playerId === b);
    expect(ratedA).toBeDefined();
    expect(ratedB).toBeDefined();
    expect(ratedA!.rating).toBeGreaterThan(1000);
    expect(ratedB!.rating).toBeLessThan(1000);
    expect(ratedA!.rank).toBeLessThan(ratedB!.rank);
    expect(ratingBoard.me).toMatchObject({ playerId: a, rating: ratedA!.rating });

    const statsA = await getPlayerStats(a);
    expect(statsA).toMatchObject({ games: 1, wins: 1, puzzlesSolved: 2 });
  });

  test('me возвращается с реальным рангом, даже если игрок вне топа', async () => {
    const top = make('top-1');
    const hunter = make('top-2');
    await pubClient.zadd('okiya:leaderboard:puzzles', 10_000_000, top);
    await pubClient.zadd('okiya:leaderboard:puzzles', 9_999_999, hunter);
    await rememberPlayerNick(hunter, 'Hunter');

    const board = await getLeaderboard('puzzles', 1, hunter);
    expect(board.entries).toHaveLength(1);
    expect(board.entries[0].playerId).toBe(top);
    expect(board.me).not.toBeNull();
    expect(board.me!.playerId).toBe(hunter);
    expect(board.me!.nick).toBe('Hunter');
    expect(board.me!.rank).toBe(2);
  });
});

describe('Ежедневный пазл: сокетный сценарий', () => {
  let httpServer: HttpServer;
  let io: Server;
  let port: number;
  let client: ClientSocket;
  const ids: string[] = [];
  const make = (name: string) => {
    const id = player(name);
    ids.push(id);
    return id;
  };

  function emitAck<T = any>(event: string, ...args: any[]): Promise<T> {
    return new Promise((resolve) => {
      client.emit(event, ...args, (res: T) => resolve(res));
    });
  }

  beforeAll((done) => {
    httpServer = createServer();
    io = new Server(httpServer);
    setupSocket(io, new Map());
    httpServer.listen(0, () => {
      port = (httpServer.address() as any).port;
      client = Client(`http://localhost:${port}`, { forceNew: true, reconnection: false });
      client.on('connect', () => done());
      client.on('connect_error', done);
    });
  });

  afterAll(async () => {
    client?.disconnect();
    await new Promise<void>((resolve) => {
      io.close(() => {
        httpServer.close(() => resolve());
      });
    });
    await cleanupPlayers(ids);
  });

  test('выдача, решение, повторный засчёт и профиль через сокет', async () => {
    const id = make('socket');

    const daily = await emitAck('puzzle:daily:request', { playerId: id });
    expect(daily.error).toBeUndefined();
    const today = getUtcDate();
    expect(daily.date).toBe(today);
    expect(daily.puzzle.id).toBe(`daily-${today}`);
    expect(daily.solvedToday).toBe(false);
    expect(daily.streak).toBe(0);
    expect(daily.puzzle.solution).toHaveLength(1);

    const { row, col } = daily.puzzle.solution[0];
    const solved = await emitAck('puzzle:daily:solved', {
      puzzleId: daily.puzzle.id,
      playerId: id,
      row,
      col,
    });
    expect(solved).toMatchObject({
      success: true,
      puzzlesSolved: 1,
      dailyStreak: 1,
      bestDailyStreak: 1,
    });

    const again = await emitAck('puzzle:daily:solved', {
      puzzleId: daily.puzzle.id,
      playerId: id,
      row,
      col,
    });
    expect(again.error).toMatch(/уже решён/i);
    expect(again.alreadySolved).toBe(true);
    expect(again.dailyStreak).toBe(1);

    const afterRequest = await emitAck('puzzle:daily:request', { playerId: id });
    expect(afterRequest.solvedToday).toBe(true);
    expect(afterRequest.streak).toBe(1);
    expect(afterRequest.bestStreak).toBe(1);

    const profile = await emitAck('get_profile', id);
    expect(profile).toMatchObject({
      puzzlesSolved: 1,
      dailyStreak: 1,
      bestDailyStreak: 1,
      dailySolvedToday: true,
      dailyTotal: 1,
    });

    const board = await emitAck('leaderboard:get', { mode: 'puzzles', playerId: id, limit: 50 });
    expect(board.error).toBeUndefined();
    expect(board.mode).toBe('puzzles');
    expect(board.entries.some((e: any) => e.playerId === id && e.puzzlesSolved === 1)).toBe(true);
    expect(board.me).toMatchObject({ playerId: id, puzzlesSolved: 1 });

    const rating = await emitAck('leaderboard:get', { mode: 'rating', playerId: id });
    expect(rating.error).toBeUndefined();
    expect(rating.mode).toBe('rating');
    expect(Array.isArray(rating.entries)).toBe(true);
  });

  test('неверные данные и чужая дата отклоняются', async () => {
    const id = make('socket-negative');
    const daily = await emitAck('puzzle:daily:request', { playerId: id });
    expect(daily.puzzle).toBeDefined();

    const badCoords = await emitAck('puzzle:daily:solved', {
      puzzleId: daily.puzzle.id,
      playerId: id,
      row: 9,
      col: 9,
    });
    expect(badCoords.error).toBeTruthy();

    const oldDate = await emitAck('puzzle:daily:solved', {
      puzzleId: 'daily-2000-01-01',
      playerId: id,
      row: 0,
      col: 0,
    });
    expect(oldDate.error).toMatch(/недоступен/i);

    const notSolved = await emitAck('puzzle:daily:solved', {
      puzzleId: 'daily-not-a-date',
      playerId: id,
      row: 0,
      col: 0,
    });
    expect(notSolved.error).toBeTruthy();

    const progress = await getDailyProgress(id);
    expect(progress.solvedToday).toBe(false);
  });
});
