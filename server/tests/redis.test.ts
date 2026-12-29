import { Game } from '../src/game/Game';
import {
  cacheAnalysis,
  dataClient,
  deleteGame,
  getCachedAnalysis,
  loadAllGames,
  loadGame,
  saveGame,
} from '../src/redis';

const RUN_ID = `redis-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const roomKey = (roomId: string) => `okiya:game:${roomId}`;
const analysisKey = (gameId: string) => `okiya:analysis:${gameId}`;

async function cleanupKeys(pattern: string): Promise<void> {
  let cursor = '0';
  const keys: string[] = [];
  do {
    const [next, batch] = await dataClient.scan(cursor, 'MATCH', pattern, 'COUNT', 100);
    cursor = next;
    keys.push(...batch);
  } while (cursor !== '0');
  if (keys.length) await dataClient.del(...keys);
}

afterEach(() => {
  jest.restoreAllMocks();
});

afterAll(async () => {
  await cleanupKeys(`okiya:game:${RUN_ID}*`);
  await cleanupKeys(`okiya:analysis:${RUN_ID}*`);
});

describe('Redis: сохранение состояния игры', () => {
  test('полный round-trip сохраняет серию, слот выхода и голоса', async () => {
    const roomId = `${RUN_ID}-full`;
    const game = new Game(5, 45_000);
    game.gameId = `${RUN_ID}-full-game`;
    game.board[0][0] = 'red';
    game.board[0][1] = { plant: 'iris', symbol: 'bird' };
    game.currentPlayer = 'black';
    game.status = 'playing';
    game.winner = 'red';
    game.lastPickedTile = { plant: 'maple', symbol: 'rain' };
    game.players = { red: 'socket-red', black: 'socket-black' };
    game.hostSocketId = 'socket-red';
    game.guestSocketId = 'socket-black';
    game.hostToken = 'token-red';
    game.guestToken = 'token-black';
    game.nickRed = 'Акацуки';
    game.nickBlack = 'Хару';
    game.hostPlayerId = 'player-red';
    game.guestPlayerId = 'player-black';
    game.creatorPlayerId = 'player-red';
    game.hostSkin = 'fuji';
    game.guestSkin = 'torii';
    game.isPrivate = true;
    game.scores = { host: 2, guest: 1 };
    game.roundFinished = true;
    game.seriesWinner = 'guest';
    game.roundResultHandled = true;
    game.turnStartedAt = 123_456;
    game.turnDuration = 45_000;
    game.lastMove = { row: 2, col: 3 };
    game.consecutiveSkips = 2;
    game.restartVotes = new Set(['socket-red']);
    game.resetVotes = new Set(['socket-black']);
    game.reservedSlot = 'black';
    game.reservedUntil = 987_654_321;
    game.leaveStatus = 'choice';

    await saveGame(roomId, game);

    const ttl = await dataClient.ttl(roomKey(roomId));
    expect(ttl).toBeGreaterThan(3500);
    expect(ttl).toBeLessThanOrEqual(3600);

    const loaded = await loadGame(roomId);
    expect(loaded).not.toBeNull();
    expect(loaded!.gameId).toBe(game.gameId);
    expect(loaded!.board).toEqual(game.board);
    expect(loaded!.currentPlayer).toBe('black');
    expect(loaded!.status).toBe('playing');
    expect(loaded!.winner).toBe('red');
    expect(loaded!.lastPickedTile).toEqual(game.lastPickedTile);
    expect(loaded!.players).toEqual(game.players);
    expect(loaded!.hostSocketId).toBe('socket-red');
    expect(loaded!.guestSocketId).toBe('socket-black');
    expect(loaded!.hostToken).toBe('token-red');
    expect(loaded!.guestToken).toBe('token-black');
    expect(loaded!.nickRed).toBe('Акацуки');
    expect(loaded!.nickBlack).toBe('Хару');
    expect(loaded!.hostPlayerId).toBe('player-red');
    expect(loaded!.guestPlayerId).toBe('player-black');
    expect(loaded!.creatorPlayerId).toBe('player-red');
    expect(loaded!.hostSkin).toBe('fuji');
    expect(loaded!.guestSkin).toBe('torii');
    expect(loaded!.isPrivate).toBe(true);
    expect(loaded!.maxWins).toBe(5);
    expect(loaded!.scores).toEqual({ host: 2, guest: 1 });
    expect(loaded!.roundFinished).toBe(true);
    expect(loaded!.seriesWinner).toBe('guest');
    expect(loaded!.roundResultHandled).toBe(true);
    expect(loaded!.turnStartedAt).toBe(123_456);
    expect(loaded!.turnDuration).toBe(45_000);
    expect(loaded!.lastMove).toEqual({ row: 2, col: 3 });
    expect(loaded!.consecutiveSkips).toBe(2);
    expect([...loaded!.restartVotes]).toEqual(['socket-red']);
    expect([...loaded!.resetVotes]).toEqual(['socket-black']);
    expect(loaded!.reservedSlot).toBe('black');
    expect(loaded!.reservedUntil).toBe(987_654_321);
    expect(loaded!.leaveStatus).toBe('choice');
  });

  test('битые и неполные поля заменяются безопасными значениями', async () => {
    const roomId = `${RUN_ID}-defaults`;
    await dataClient.set(
      roomKey(roomId),
      JSON.stringify({
        turnDuration: -1,
        maxWins: 7,
        currentPlayer: 'green',
        status: 'bogus',
        winner: 'blue',
        players: null,
        scores: { host: '1', guest: null },
        seriesWinner: 'red',
        reservedSlot: 'blue',
        leaveStatus: 'bogus',
        restartVotes: 'not-an-array',
        resetVotes: 42,
        nickname: 'ignored',
      }),
    );

    const loaded = await loadGame(roomId);
    expect(loaded).not.toBeNull();
    expect(loaded!.maxWins).toBe(1);
    expect(loaded!.turnDuration).toBe(30_000);
    expect(loaded!.currentPlayer).toBe('red');
    expect(loaded!.status).toBe('waiting');
    expect(loaded!.winner).toBeNull();
    expect(loaded!.players).toEqual({});
    expect(loaded!.scores).toEqual({ host: 0, guest: 0 });
    expect(loaded!.seriesWinner).toBeNull();
    expect(loaded!.reservedSlot).toBeNull();
    expect(loaded!.reservedUntil).toBeNull();
    expect(loaded!.leaveStatus).toBeNull();
    expect(loaded!.nickRed).toBe('Красные');
    expect(loaded!.nickBlack).toBe('Чёрные');
    expect(loaded!.hostSkin).toBe('sakura');
    expect(loaded!.guestSkin).toBe('sakura');
    expect(loaded!.isPrivate).toBe(false);
    expect(loaded!.consecutiveSkips).toBe(0);
    expect(loaded!.restartVotes.size).toBe(0);
    expect(loaded!.resetVotes.size).toBe(0);
    expect(loaded!.roundResultHandled).toBe(false);
    expect(typeof loaded!.turnStartedAt).toBe('number');
    expect(typeof loaded!.gameId).toBe('string');
  });

  test('завершённая старая запись без roundResultHandled считается обработанной', async () => {
    const roomId = `${RUN_ID}-finished`;
    await dataClient.set(roomKey(roomId), JSON.stringify({ status: 'finished' }));
    const loaded = await loadGame(roomId);
    expect(loaded!.status).toBe('finished');
    expect(loaded!.roundResultHandled).toBe(true);
  });

  test('loadGame возвращает null для отсутствующей и повреждённой записи', async () => {
    expect(await loadGame(`${RUN_ID}-missing`)).toBeNull();

    const roomId = `${RUN_ID}-corrupt`;
    await dataClient.set(roomKey(roomId), '{not-json');
    expect(await loadGame(roomId)).toBeNull();
  });

  test('deleteGame удаляет запись комнаты', async () => {
    const roomId = `${RUN_ID}-delete`;
    await saveGame(roomId, new Game(3));
    expect(await dataClient.exists(roomKey(roomId))).toBe(1);

    await deleteGame(roomId);
    expect(await dataClient.exists(roomKey(roomId))).toBe(0);
  });

  test('loadAllGames сканирует комнаты, назначает roomId и пропускает битые записи', async () => {
    const firstId = `${RUN_ID}-list-a`;
    const secondId = `${RUN_ID}-list-b`;
    const corruptId = `${RUN_ID}-list-corrupt`;
    const first = new Game(3);
    first.nickRed = 'Первый';
    const second = new Game(5);
    second.nickBlack = 'Второй';
    await saveGame(firstId, first);
    await saveGame(secondId, second);
    await dataClient.set(roomKey(corruptId), 'oops');

    const loaded = await loadAllGames();
    expect(loaded.get(firstId)?.roomId).toBe(firstId);
    expect(loaded.get(firstId)?.nickRed).toBe('Первый');
    expect(loaded.get(secondId)?.roomId).toBe(secondId);
    expect(loaded.get(secondId)?.maxWins).toBe(5);
    expect(loaded.has(corruptId)).toBe(false);
  });

  test('ошибки Redis не выбрасываются наружу', async () => {
    const failSet = jest.spyOn(dataClient, 'set').mockRejectedValueOnce(new Error('set failed'));
    await expect(saveGame(`${RUN_ID}-err-set`, new Game())).resolves.toBeUndefined();
    failSet.mockRestore();

    const failGet = jest.spyOn(dataClient, 'get').mockRejectedValueOnce(new Error('get failed'));
    await expect(loadGame(`${RUN_ID}-err-get`)).resolves.toBeNull();
    failGet.mockRestore();

    const failDel = jest.spyOn(dataClient, 'del').mockRejectedValueOnce(new Error('del failed'));
    await expect(deleteGame(`${RUN_ID}-err-del`)).resolves.toBeUndefined();
    failDel.mockRestore();

    const failScan = jest.spyOn(dataClient, 'scan').mockRejectedValueOnce(new Error('scan failed'));
    await expect(loadAllGames()).resolves.toEqual(new Map());
    failScan.mockRestore();
  });
});

describe('Redis: кэш анализа партии', () => {
  test('cacheAnalysis и getCachedAnalysis сохраняют результат с TTL', async () => {
    const gameId = `${RUN_ID}-analysis`;
    const playerStats = {
      accuracy: 100,
      brilliant: 0,
      good: 0,
      inaccuracy: 0,
      mistake: 0,
      blunder: 0,
      moves: 0,
    };
    const analysis = {
      gameId,
      depth: 1,
      moves: [],
      stats: { red: playerStats, black: playerStats },
      analyzedAt: 123,
    };

    await cacheAnalysis(gameId, analysis);
    const ttl = await dataClient.ttl(analysisKey(gameId));
    expect(ttl).toBeGreaterThan(6 * 24 * 60 * 60);
    expect(ttl).toBeLessThanOrEqual(7 * 24 * 60 * 60);
    expect(await getCachedAnalysis(gameId)).toEqual(analysis);
  });

  test('отсутствующий и повреждённый кэш возвращают null', async () => {
    expect(await getCachedAnalysis(`${RUN_ID}-analysis-missing`)).toBeNull();
    const gameId = `${RUN_ID}-analysis-corrupt`;
    await dataClient.set(analysisKey(gameId), '{bad-json');
    expect(await getCachedAnalysis(gameId)).toBeNull();
  });

  test('ошибки Redis при работе с кэшем не выбрасываются наружу', async () => {
    const errorAnalysis = {
      gameId: `${RUN_ID}-analysis-err-set`,
      depth: 0,
      moves: [],
      stats: {
        red: { accuracy: 0, brilliant: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0, moves: 0 },
        black: { accuracy: 0, brilliant: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0, moves: 0 },
      },
      analyzedAt: 0,
    };
    const failSet = jest.spyOn(dataClient, 'set').mockRejectedValueOnce(new Error('set failed'));
    await expect(cacheAnalysis(errorAnalysis.gameId, errorAnalysis)).resolves.toBeUndefined();
    failSet.mockRestore();

    const failGet = jest.spyOn(dataClient, 'get').mockRejectedValueOnce(new Error('get failed'));
    await expect(getCachedAnalysis(`${RUN_ID}-analysis-err-get`)).resolves.toBeNull();
    failGet.mockRestore();
  });
});
