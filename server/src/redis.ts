import Redis from 'ioredis';
import { Game } from './game/Game';
import type { GameAnalysis } from './analysis/analyzer';
import { logger } from './logger';
import crypto from 'crypto';

const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';

const redisOptions = {
  retryStrategy: (times: number) => {
    const delay = Math.min(times * 100, 3000);
    logger.warn(`Redis reconnecting, attempt ${times}, delay ${delay}ms`);
    return delay;
  },
  maxRetriesPerRequest: 3,
  enableReadyCheck: true,
};

export const pubClient = new Redis(redisUrl, redisOptions);
export const subClient = pubClient.duplicate();
export const dataClient = new Redis(redisUrl, redisOptions);
export const chatPublisher = new Redis(redisUrl, redisOptions);
export const chatSubscriber = chatPublisher.duplicate();

// Обработчики ошибок
const handleRedisError = (err: Error, name: string) => {
  logger.error(`Redis ${name} error:`, err);
};

pubClient.on('error', (err) => handleRedisError(err, 'pubClient'));
subClient.on('error', (err) => handleRedisError(err, 'subClient'));
dataClient.on('error', (err) => handleRedisError(err, 'dataClient'));
chatPublisher.on('error', (err) => handleRedisError(err, 'chatPublisher'));
chatSubscriber.on('error', (err) => handleRedisError(err, 'chatSubscriber'));

pubClient.on('connect', () => logger.info('Redis pubClient connected'));
subClient.on('connect', () => logger.info('Redis subClient connected'));
dataClient.on('connect', () => logger.info('Redis dataClient connected'));

const GAME_PREFIX = 'okiya:game:';
const GAME_TTL = 3600; // 1 час

function serializeGame(game: Game): string {
  return JSON.stringify({
    gameId: game.gameId,
    board: game.board,
    currentPlayer: game.currentPlayer,
    status: game.status,
    winner: game.winner,
    lastPickedTile: game.lastPickedTile,
    players: game.players,
    hostSocketId: game.hostSocketId,
    guestSocketId: game.guestSocketId,
    hostToken: game.hostToken,
    guestToken: game.guestToken,
    nickRed: game.nickRed,
    nickBlack: game.nickBlack,
    hostPlayerId: game.hostPlayerId,
    guestPlayerId: game.guestPlayerId,
    creatorPlayerId: game.creatorPlayerId,
    maxWins: game.maxWins,
    roundResultHandled: game.roundResultHandled,
    scores: game.scores,
    roundFinished: game.roundFinished,
    seriesWinner: game.seriesWinner,
    turnStartedAt: game.turnStartedAt,
    turnDuration: game.turnDuration,
    lastMove: game.lastMove,
    hostSkin: game.hostSkin,
    guestSkin: game.guestSkin,
    isPrivate: game.isPrivate,
    consecutiveSkips: game.consecutiveSkips,
    restartVotes: [...game.restartVotes],
    resetVotes: [...game.resetVotes],
    reservedSlot: game.reservedSlot,
    reservedUntil: game.reservedUntil,
    leaveStatus: game.leaveStatus,
  });
}

function deserializeGame(data: string): Game {
  const obj = JSON.parse(data);
  const turnDuration =
    typeof obj.turnDuration === 'number' && obj.turnDuration > 0
      ? obj.turnDuration
      : 30_000;
  const maxWins = [1, 3, 5].includes(obj.maxWins) ? obj.maxWins : 1;
  const game = new Game(maxWins, turnDuration);
  game.gameId = obj.gameId || crypto.randomBytes(6).toString('hex');
  game.board = Array.isArray(obj.board) ? obj.board : game.board;
  game.currentPlayer = obj.currentPlayer === 'black' ? 'black' : 'red';
  game.status = ['waiting', 'playing', 'finished'].includes(obj.status) ? obj.status : 'waiting';
  game.winner = ['red', 'black', 'draw'].includes(obj.winner) ? obj.winner : null;
  game.lastPickedTile = obj.lastPickedTile ?? null;
  game.players = obj.players && typeof obj.players === 'object' ? obj.players : {};
  game.hostSocketId = obj.hostSocketId ?? null;
  game.guestSocketId = obj.guestSocketId ?? null;
  game.hostToken = obj.hostToken ?? null;
  game.guestToken = obj.guestToken ?? null;
  game.nickRed = obj.nickRed || 'Красные';
  game.nickBlack = obj.nickBlack || 'Чёрные';
  game.hostPlayerId = obj.hostPlayerId || '';
  game.guestPlayerId = obj.guestPlayerId || '';
  game.creatorPlayerId = obj.creatorPlayerId || '';
  game.scores = {
    host: typeof obj.scores?.host === 'number' ? obj.scores.host : 0,
    guest: typeof obj.scores?.guest === 'number' ? obj.scores.guest : 0,
  };
  game.roundFinished = !!obj.roundFinished;
  game.seriesWinner = ['host', 'guest'].includes(obj.seriesWinner)
    ? obj.seriesWinner
    : null;
  game.turnStartedAt =
    typeof obj.turnStartedAt === 'number' ? obj.turnStartedAt : Date.now();
  game.turnDuration = turnDuration;
  game.lastMove = obj.lastMove ?? null;
  game.hostSkin = obj.hostSkin || 'sakura';
  game.guestSkin = obj.guestSkin || 'sakura';
  game.isPrivate = obj.isPrivate || false;
  game.consecutiveSkips = typeof obj.consecutiveSkips === 'number' ? obj.consecutiveSkips : 0;
  game.restartVotes = new Set(Array.isArray(obj.restartVotes) ? obj.restartVotes : []);
  game.resetVotes = new Set(Array.isArray(obj.resetVotes) ? obj.resetVotes : []);
  game.roundResultHandled = obj.roundResultHandled ?? obj.status === 'finished';
  game.reservedSlot = ['red', 'black'].includes(obj.reservedSlot) ? obj.reservedSlot : null;
  game.reservedUntil = typeof obj.reservedUntil === 'number' ? obj.reservedUntil : null;
  game.leaveStatus = ['grace', 'choice', 'waiting'].includes(obj.leaveStatus)
    ? obj.leaveStatus
    : null;
  return game;
}

export async function saveGame(roomId: string, game: Game): Promise<void> {
  try {
    const key = GAME_PREFIX + roomId;
    // SET ... EX атомарен: ключ не может остаться без TTL при обрыве между командами.
    await dataClient.set(key, serializeGame(game), 'EX', GAME_TTL);
  } catch (err) {
    logger.error(`Failed to save game ${roomId}:`, err);
  }
}

export async function loadGame(roomId: string): Promise<Game | null> {
  try {
    const key = GAME_PREFIX + roomId;
    const data = await dataClient.get(key);
    if (!data) return null;
    return deserializeGame(data);
  } catch (err) {
    logger.error(`Failed to load game ${roomId}:`, err);
    return null;
  }
}

export async function deleteGame(roomId: string): Promise<void> {
  try {
    await dataClient.del(GAME_PREFIX + roomId);
  } catch (err) {
    logger.error(`Failed to delete game ${roomId}:`, err);
  }
}

export async function loadAllGames(): Promise<Map<string, Game>> {
  const games = new Map<string, Game>();
  let cursor = '0';
  try {
    do {
      const reply = await dataClient.scan(cursor, 'MATCH', GAME_PREFIX + '*', 'COUNT', 100);
      cursor = reply[0];
      const keys = reply[1];
      for (const key of keys) {
        const roomId = key.replace(GAME_PREFIX, '');
        const game = await loadGame(roomId);
        if (game) {
          game.roomId = roomId;
          games.set(roomId, game);
        }
      }
    } while (cursor !== '0');
  } catch (err) {
    logger.error('Failed to load all games:', err);
  }
  return games;
}

export async function closeRedisConnections(): Promise<void> {
  await Promise.all([
    pubClient.quit(),
    subClient.quit(),
    dataClient.quit(),
    chatPublisher.quit(),
    chatSubscriber.quit(),
  ]);
}

// ============================================================
// ANALYSIS CACHE
// ============================================================
const ANALYSIS_PREFIX = 'okiya:analysis:';
const ANALYSIS_TTL = 7 * 24 * 60 * 60;

export async function getCachedAnalysis(gameId: string): Promise<GameAnalysis | null> {
  try {
    const raw = await dataClient.get(ANALYSIS_PREFIX + gameId);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (err) {
    logger.error('getCachedAnalysis failed:', err);
    return null;
  }
}

export async function cacheAnalysis(gameId: string, analysis: GameAnalysis): Promise<void> {
  try {
    await dataClient.set(
      ANALYSIS_PREFIX + gameId,
      JSON.stringify(analysis),
      'EX',
      ANALYSIS_TTL
    );
  } catch (err) {
    logger.error('cacheAnalysis failed:', err);
  }
}