import { createServer, Server as HttpServer } from 'http';
import { Server } from 'socket.io';
import { io as Client, Socket as ClientSocket } from 'socket.io-client';
import { setupSocket, clearAllDisconnectTimers } from '../src/socket/handler';
import { runtime } from '../src/socket/state';
import { checkActionRate, checkAnalyzeRate } from '../src/socket/rateLimit';
import { pubClient } from '../src/redis';
import { storeActivePuzzle } from '../src/stats';
import { saveReplayMeta, saveReplayMove, ReplayMeta } from '../src/replay';
import { initBoard } from '../src/game/Board';
import { isValidForColor } from '../src/game/evaluate';
import { Board, Tile } from '../src/game/types';
import { Puzzle } from '../src/puzzle/types';

let httpServer: HttpServer;
let io: Server;
let port: number;
const clients: ClientSocket[] = [];
const players: string[] = [];
const puzzleIds: string[] = [];
const gameIds: string[] = [];
let seq = 0;

const RUN_ID = `feat-h-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function makePlayer(name: string): string {
  const id = `${RUN_ID}-${name}-${++seq}`;
  players.push(id);
  return id;
}

function connectClient(): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const c = Client(`http://localhost:${port}`, { forceNew: true, reconnection: false });
    clients.push(c);
    c.on('connect', () => resolve(c));
    c.on('connect_error', reject);
  });
}

function emitAck<T = any>(client: ClientSocket, event: string, ...args: any[]): Promise<T> {
  return new Promise((resolve) => {
    client.emit(event, ...args, (res: T) => resolve(res));
  });
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const emptyBoard = (): Board => Array.from({ length: 4 }, () => Array(4).fill(null));

const winPuzzle = (id: string): Puzzle => {
  const board = emptyBoard();
  board[0][0] = 'red';
  board[0][1] = 'red';
  board[0][2] = 'red';
  board[0][3] = { plant: 'sakura', symbol: 'rain' };
  board[1][0] = { plant: 'iris', symbol: 'sun' };
  board[2][1] = { plant: 'pine', symbol: 'bird' };
  return {
    id,
    difficulty: 1,
    type: 'win',
    board,
    lastPickedTile: { plant: 'sakura', symbol: 'sun' },
    solution: [{ row: 0, col: 3 }],
    hint: 'hint',
  };
};

const blockPuzzle = (id: string): Puzzle => {
  const board = emptyBoard();
  board[0][0] = 'black';
  board[0][1] = 'black';
  board[0][2] = 'black';
  board[0][3] = { plant: 'sakura', symbol: 'rain' };
  board[2][1] = { plant: 'pine', symbol: 'bird' };
  return {
    id,
    difficulty: 2,
    type: 'block',
    board,
    lastPickedTile: { plant: 'sakura', symbol: 'sun' },
    solution: [{ row: 0, col: 3 }],
    hint: 'hint',
  };
};

async function cleanupRedis() {
  for (const id of players) {
    const keys = await pubClient.keys(`okiya:*${id}*`);
    if (keys.length) await pubClient.del(...keys);
    await pubClient.hdel('okiya:player:nicks', id);
    await pubClient.zrem('okiya:leaderboard:rating', id);
    await pubClient.zrem('okiya:leaderboard:puzzles', id);
  }
  for (const id of puzzleIds) {
    await pubClient.del(`okiya:puzzle:${id}`);
  }
  for (const id of gameIds) {
    await pubClient.del(
      `okiya:replay:meta:${id}`,
      `okiya:replay:moves:${id}`,
      `okiya:analysis:${id}`,
    );
  }
}

beforeAll((done) => {
  httpServer = createServer();
  io = new Server(httpServer);
  setupSocket(io, new Map());
  httpServer.listen(0, () => {
    port = (httpServer.address() as any).port;
    done();
  });
});

afterEach(async () => {
  for (const c of clients.splice(0)) c.disconnect();
  await wait(30);
  clearAllDisconnectTimers();
  runtime.games.clear();
  runtime.chatMessages.clear();
  runtime.userRoomCount.clear();
});

afterAll(async () => {
  clearAllDisconnectTimers();
  await cleanupRedis();
  await new Promise<void>((resolve) => {
    io.close(() => {
      httpServer.close(() => resolve());
    });
  });
});

describe('Feature handlers: валидация, лимиты и ошибки', () => {
  test('get_profile: пустой профиль для некорректного id и rate limit', async () => {
    const c = await connectClient();
    const id = makePlayer('profile');

    c.emit('get_profile');
    c.emit('get_profile', id);

    const invalid = await emitAck(c, 'get_profile', 123);
    expect(invalid).toMatchObject({ games: 0, rating: 1000, history: [] });

    const empty = await emitAck(c, 'get_profile', '');
    expect(empty).toMatchObject({ games: 0, rating: 1000, history: [] });

    const tooLong = await emitAck(c, 'get_profile', 'x'.repeat(129));
    expect(tooLong).toMatchObject({ games: 0, rating: 1000, history: [] });

    const ok = await emitAck(c, 'get_profile', id);
    expect(ok).toMatchObject({ rating: 1000, history: [] });

    for (let i = 0; i < 30; i++) checkActionRate(c.id!, 'profile');
    const limited = await emitAck(c, 'get_profile', id);
    expect(limited).toMatchObject({ games: 0, rating: 1000, history: [] });
  });

  test('puzzle:request: валидация, выдача пазлов и rate limit', async () => {
    const c = await connectClient();
    const playerId = makePlayer('puzzle-req');

    // Без callback и с некорректными данными сервер молча игнорирует событие.
    c.emit('puzzle:request');
    c.emit('puzzle:request', null, () => {});
    c.emit('puzzle:request', { difficulty: 1, playerId });

    const badDifficulty = await emitAck(c, 'puzzle:request', {
      difficulty: 9,
      playerId,
    });
    expect(badDifficulty.error).toMatch(/сложность/i);

    const noPlayer = await emitAck(c, 'puzzle:request', { difficulty: 1 });
    expect(noPlayer.error).toMatch(/playerId/i);

    const win = await emitAck(c, 'puzzle:request', { difficulty: 1, playerId });
    expect(win.puzzle.type).toBe('win');
    puzzleIds.push(win.puzzle.id);

    const block = await emitAck(c, 'puzzle:request', { difficulty: 2, playerId });
    expect(block.puzzle.type).toBe('block');
    puzzleIds.push(block.puzzle.id);

    for (let i = 0; i < 20; i++) checkActionRate(c.id!, 'puzzleRequest');
    const limited = await emitAck(c, 'puzzle:request', { difficulty: 1, playerId });
    expect(limited.error).toMatch(/Слишком много запросов/);
  });

  test('puzzle:solved: ошибки хода, оба типа пазла и защита от повторного засчёта', async () => {
    const c = await connectClient();
    const playerId = makePlayer('puzzle-solved');

    c.emit('puzzle:solved', null, () => {});
    c.emit('puzzle:solved', { puzzleId: 'x' });

    const invalid = await emitAck(c, 'puzzle:solved', {
      puzzleId: 'x',
      playerId,
      row: 9,
      col: 0,
    });
    expect(invalid.error).toMatch(/Некорректные данные/);

    const notFound = await emitAck(c, 'puzzle:solved', {
      puzzleId: `${RUN_ID}-missing`,
      playerId,
      row: 0,
      col: 0,
    });
    expect(notFound.error).toMatch(/не найден/);

    const win = winPuzzle(`${RUN_ID}-win-${++seq}`);
    puzzleIds.push(win.id);
    await storeActivePuzzle(win.id, win, playerId);

    const stoneCell = await emitAck(c, 'puzzle:solved', {
      puzzleId: win.id,
      playerId,
      row: 0,
      col: 0,
    });
    expect(stoneCell.error).toBe('Недопустимый ход');

    const emptyCell = await emitAck(c, 'puzzle:solved', {
      puzzleId: win.id,
      playerId,
      row: 3,
      col: 3,
    });
    expect(emptyCell.error).toBe('Недопустимый ход');

    const wrongTile = await emitAck(c, 'puzzle:solved', {
      puzzleId: win.id,
      playerId,
      row: 2,
      col: 1,
    });
    expect(wrongTile.error).toBe('Недопустимый ход');

    const notSolving = await emitAck(c, 'puzzle:solved', {
      puzzleId: win.id,
      playerId,
      row: 1,
      col: 0,
    });
    expect(notSolving.error).toBe('Ход не решает пазл');

    const solved = await emitAck(c, 'puzzle:solved', {
      puzzleId: win.id,
      playerId,
      row: 0,
      col: 3,
    });
    expect(solved.success).toBe(true);
    expect(typeof solved.puzzlesSolved).toBe('number');

    const again = await emitAck(c, 'puzzle:solved', {
      puzzleId: win.id,
      playerId,
      row: 0,
      col: 3,
    });
    expect(again.error).toMatch(/не найден или уже решён/);

    const block = blockPuzzle(`${RUN_ID}-block-${++seq}`);
    puzzleIds.push(block.id);
    await storeActivePuzzle(block.id, block, playerId);
    const blockSolved = await emitAck(c, 'puzzle:solved', {
      puzzleId: block.id,
      playerId,
      row: 0,
      col: 3,
    });
    expect(blockSolved.success).toBe(true);
    expect(blockSolved.puzzlesSolved).toBe(2);
  });

  test('puzzle:solved: rate limit', async () => {
    const c = await connectClient();
    for (let i = 0; i < 30; i++) checkActionRate(c.id!, 'puzzleSolved');
    const limited = await emitAck(c, 'puzzle:solved', {
      puzzleId: `${RUN_ID}-anything`,
      playerId: 'p',
      row: 0,
      col: 0,
    });
    expect(limited.error).toMatch(/Слишком много запросов/);
  });

  test('ежедневный пазл: ошибки запроса и решения, альтернативный ход и лимиты', async () => {
    const c = await connectClient();
    const playerId = makePlayer('daily');

    c.emit('puzzle:daily:request', null, () => {});
    c.emit('puzzle:daily:request', {});
    const noId = await emitAck(c, 'puzzle:daily:request', {});
    expect(noId.error).toMatch(/playerId/i);

    const longId = await emitAck(c, 'puzzle:daily:request', {
      playerId: 'x'.repeat(129),
    });
    expect(longId.error).toMatch(/playerId/i);

    const daily = await emitAck(c, 'puzzle:daily:request', { playerId });
    expect(daily.puzzle.id).toBe(`daily-${daily.date}`);

    c.emit('puzzle:daily:solved', null, () => {});
    c.emit('puzzle:daily:solved', { puzzleId: 'x' });

    const badCoords = await emitAck(c, 'puzzle:daily:solved', {
      puzzleId: daily.puzzle.id,
      playerId,
      row: 5,
      col: 0,
    });
    expect(badCoords.error).toBe('Некорректные данные');

    const badId = await emitAck(c, 'puzzle:daily:solved', {
      puzzleId: 'not-a-daily-id',
      playerId,
      row: 0,
      col: 0,
    });
    expect(badId.error).toBe('Некорректный пазл');

    const oldDate = await emitAck(c, 'puzzle:daily:solved', {
      puzzleId: 'daily-2000-01-01',
      playerId,
      row: 0,
      col: 0,
    });
    expect(oldDate.error).toMatch(/недоступен/i);

    const solution = daily.puzzle.solution[0];
    let stoneCell: { row: number; col: number } | null = null;
    let wrongTile: { row: number; col: number } | null = null;
    let altLegal: { row: number; col: number } | null = null;
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 4; col++) {
        if (row === solution.row && col === solution.col) continue;
        const cell = daily.puzzle.board[row][col];
        if (typeof cell === 'string' && !stoneCell) {
          stoneCell = { row, col };
        } else if (cell && typeof cell !== 'string') {
          if (!isValidForColor(daily.puzzle.board, row, col, daily.puzzle.lastPickedTile)) {
            if (!wrongTile) wrongTile = { row, col };
          } else if (!altLegal) {
            altLegal = { row, col };
          }
        }
      }
    }

    if (stoneCell) {
      const res = await emitAck(c, 'puzzle:daily:solved', {
        puzzleId: daily.puzzle.id,
        playerId,
        ...stoneCell,
      });
      expect(res.error).toBe('Недопустимый ход');
    }
    if (wrongTile) {
      const res = await emitAck(c, 'puzzle:daily:solved', {
        puzzleId: daily.puzzle.id,
        playerId,
        ...wrongTile,
      });
      expect(res.error).toBe('Недопустимый ход');
    }
    if (altLegal) {
      const res = await emitAck(c, 'puzzle:daily:solved', {
        puzzleId: daily.puzzle.id,
        playerId,
        ...altLegal,
      });
      expect(res.error).toBe('Ход не решает пазл');
    }

    for (let i = 0; i < 20; i++) checkActionRate(c.id!, 'puzzleRequest');
    const limitedRequest = await emitAck(c, 'puzzle:daily:request', { playerId });
    expect(limitedRequest.error).toMatch(/Слишком много запросов/);

    for (let i = 0; i < 30; i++) checkActionRate(c.id!, 'puzzleSolved');
    const limitedSolve = await emitAck(c, 'puzzle:daily:solved', {
      puzzleId: daily.puzzle.id,
      playerId,
      row: solution.row,
      col: solution.col,
    });
    expect(limitedSolve.error).toMatch(/Слишком много запросов/);
  });

  test('leaderboard:get: валидация, дефолтные параметры и rate limit', async () => {
    const c = await connectClient();
    const playerId = makePlayer('leaderboard');

    c.emit('leaderboard:get');
    c.emit('leaderboard:get', { mode: 'rating' });

    const invalid = await emitAck(c, 'leaderboard:get', null);
    expect(invalid.error).toBe('Некорректные данные');

    const defaulted = await emitAck(c, 'leaderboard:get', {
      mode: 'unknown',
      limit: 'nope',
      playerId: 123,
    });
    expect(defaulted.error).toBeUndefined();
    expect(defaulted.mode).toBe('rating');
    expect(Array.isArray(defaulted.entries)).toBe(true);

    const puzzles = await emitAck(c, 'leaderboard:get', {
      mode: 'puzzles',
      limit: 5,
      playerId,
    });
    expect(puzzles.mode).toBe('puzzles');
    expect(puzzles.entries.length).toBeLessThanOrEqual(5);

    for (let i = 0; i < 30; i++) checkActionRate(c.id!, 'leaderboard');
    const limited = await emitAck(c, 'leaderboard:get', { mode: 'rating' });
    expect(limited.error).toMatch(/Слишком много запросов/);
  });

  test('replay:get: валидация, отсутствие реплея, выдача и rate limit', async () => {
    const c = await connectClient();

    c.emit('replay:get');
    c.emit('replay:get', 'some-game-id');

    const badId = await emitAck(c, 'replay:get', 'short');
    expect(badId.error).toBe('Некорректный gameId');

    const missing = await emitAck(c, 'replay:get', `${RUN_ID}-missing`);
    expect(missing.error).toMatch(/не найден/);

    const gameId = `${RUN_ID}-replay-${++seq}`;
    gameIds.push(gameId);
    const board = initBoard();
    const meta: ReplayMeta = {
      gameId,
      board,
      lastPickedTile: null,
      players: { red: 'red-player', black: 'black-player' },
      roomId: 'ABCD',
      maxWins: 1,
      startedAt: Date.now(),
    };
    await saveReplayMeta(meta);
    await saveReplayMove(gameId, {
      row: 0,
      col: 0,
      player: 'red',
      tile: board[0][0] as Tile,
      timestamp: 1,
    });

    const replay = await emitAck(c, 'replay:get', gameId);
    expect(replay.error).toBeUndefined();
    expect(replay.meta.gameId).toBe(gameId);
    expect(replay.moves).toHaveLength(1);

    for (let i = 0; i < 20; i++) checkActionRate(c.id!, 'replayGet');
    const limited = await emitAck(c, 'replay:get', gameId);
    expect(limited.error).toMatch(/Слишком много запросов/);
  });

  test('replay:analyze: ошибки, кэширование и rate limit', async () => {
    const clientA = await connectClient();
    const clientB = await connectClient();
    const clientC = await connectClient();

    clientA.emit('replay:analyze');
    clientA.emit('replay:analyze', 'some-game-id');

    const badId = await emitAck(clientA, 'replay:analyze', 'short');
    expect(badId.error).toBe('Некорректный gameId');

    const missing = await emitAck(clientA, 'replay:analyze', `${RUN_ID}-missing`);
    expect(missing.error).toMatch(/не найден/);

    const emptyId = `${RUN_ID}-empty-${++seq}`;
    gameIds.push(emptyId);
    const board = initBoard();
    const baseMeta: ReplayMeta = {
      gameId: emptyId,
      board,
      lastPickedTile: null,
      players: { red: 'red-player', black: 'black-player' },
      roomId: 'ABCD',
      maxWins: 1,
      startedAt: Date.now(),
    };
    await saveReplayMeta(baseMeta);
    const empty = await emitAck(clientA, 'replay:analyze', emptyId);
    expect(empty.error).toBe('В партии нет ходов');

    const gameId = `${RUN_ID}-analyze-${++seq}`;
    gameIds.push(gameId);
    const meta: ReplayMeta = { ...baseMeta, gameId };
    await saveReplayMeta(meta);
    await saveReplayMove(gameId, {
      row: 0,
      col: 0,
      player: 'red',
      tile: board[0][0] as Tile,
      timestamp: 1,
    });

    const analyzed = await emitAck(clientA, 'replay:analyze', gameId);
    expect(analyzed.error).toBeUndefined();
    expect(analyzed.cached).toBe(false);
    expect(analyzed.analysis.moves).toHaveLength(1);

    const cached = await emitAck(clientB, 'replay:analyze', gameId);
    expect(cached.error).toBeUndefined();
    expect(cached.cached).toBe(true);
    expect(cached.analysis.gameId).toBe(gameId);

    for (let i = 0; i < 3; i++) checkAnalyzeRate(clientC.id!);
    const limited = await emitAck(clientC, 'replay:analyze', gameId);
    expect(limited.error).toMatch(/Слишком много запросов/);
  });
});
