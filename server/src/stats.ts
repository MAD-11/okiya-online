import { pubClient } from './redis';
import { logger } from './logger';

interface GameResult {
  roomId: string;
  gameId: string;
  winner: 'host' | 'guest' | 'draw';
  players: { host: string; guest: string };
  nicks: { host: string; guest: string };
  timestamp: number;
  maxWins: number;
}

const REDIS_TIMEOUT = 2000;
const RATING_PREFIX = 'okiya:rating:';
const DEFAULT_RATING = 1000;
const K_FACTOR = 32;

// Атомарно читает оба рейтинга, считает новый ELO и записывает результат.
const UPDATE_RATINGS_SCRIPT = `
local ra = tonumber(redis.call('GET', KEYS[1]) or ARGV[1]) or tonumber(ARGV[1])
local rb = tonumber(redis.call('GET', KEYS[2]) or ARGV[1]) or tonumber(ARGV[1])
local scoreA = tonumber(ARGV[2])
local k = tonumber(ARGV[3])
local expectedA = 1 / (1 + 10 ^ ((rb - ra) / 400))
local expectedB = 1 - expectedA
local newA = math.floor(ra + k * (scoreA - expectedA) + 0.5)
local newB = math.floor(rb + k * ((1 - scoreA) - expectedB) + 0.5)
redis.call('SET', KEYS[1], tostring(newA))
redis.call('SET', KEYS[2], tostring(newB))
return {newA, newB}
`;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<T>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Redis timeout')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function getPlayerRating(playerId: string): Promise<number> {
  try {
    const val = await withTimeout(pubClient.get(RATING_PREFIX + playerId), REDIS_TIMEOUT);
    return val ? parseInt(val, 10) : DEFAULT_RATING;
  } catch {
    return DEFAULT_RATING;
  }
}

export function calculateNewRatings(
  ratingA: number,
  ratingB: number,
  scoreA: number,
  kFactor: number = K_FACTOR
): { newA: number; newB: number } {
  const expectedA = 1 / (1 + Math.pow(10, (ratingB - ratingA) / 400));
  const expectedB = 1 - expectedA;
  const newA = Math.round(ratingA + kFactor * (scoreA - expectedA));
  const newB = Math.round(ratingB + kFactor * ((1 - scoreA) - expectedB));
  return { newA, newB };
}

async function updateRatings(result: GameResult): Promise<void> {
  const hostId = result.players.host;
  const guestId = result.players.guest;
  if (!hostId || !guestId || hostId === guestId) return;

  let hostScore: number;
  if (result.winner === 'host') hostScore = 1;
  else if (result.winner === 'guest') hostScore = 0;
  else hostScore = 0.5;

  // Чтение и запись рейтингов обоих игроков должны быть одной атомарной
  // операцией. Иначе два параллельно завершившихся матча с одним и тем же
  // игроком могут прочитать старое значение и потерять одно изменение ELO.
  await withTimeout(
    pubClient.eval(
      UPDATE_RATINGS_SCRIPT,
      2,
      RATING_PREFIX + hostId,
      RATING_PREFIX + guestId,
      String(DEFAULT_RATING),
      String(hostScore),
      String(K_FACTOR),
    ),
    REDIS_TIMEOUT,
  );
}

export async function saveGameResult(result: GameResult): Promise<void> {
  try {
    const hostKey = `okiya:stats:${result.players.host}`;
    const guestKey = `okiya:stats:${result.players.guest}`;
    const json = JSON.stringify(result);

    // Оба списка историй обновляем одной транзакцией: запись не должна
    // остаться только у одного игрока при ошибке/обрыве соединения.
    const multi = pubClient.multi();
    multi.lpush(hostKey, json);
    multi.ltrim(hostKey, 0, 99);
    if (guestKey !== hostKey) {
      multi.lpush(guestKey, json);
      multi.ltrim(guestKey, 0, 99);
    }
    await withTimeout(multi.exec(), REDIS_TIMEOUT);

    await updateRatings(result);
  } catch (err) {
    logger.error('saveGameResult failed (non-critical):', err);
  }
}

export async function getPlayerStats(playerId: string): Promise<{
  games: number;
  wins: number;
  draws: number;
  rating: number;
  puzzlesSolved: number; // ← добавить
  history: GameResult[];
}> {
  try {
    const key = `okiya:stats:${playerId}`;
    const data = await withTimeout(pubClient.lrange(key, 0, 99), REDIS_TIMEOUT);
    const games: GameResult[] = [];
    for (const d of data) {
      try {
        games.push(JSON.parse(d));
      } catch {
        // Пропускаем повреждённую запись, не теряя всю историю игрока.
      }
    }
    const rating = await getPlayerRating(playerId);
    const puzzlesSolved = await getPuzzlesSolved(playerId); // ← добавить

    let wins = 0, draws = 0;
    games.forEach((g: GameResult) => {
      const isHost = g.players.host === playerId;
      if (g.winner === 'draw') draws++;
      else if ((g.winner === 'host' && isHost) || (g.winner === 'guest' && !isHost)) wins++;
    });

    return {
      games: games.length,
      wins,
      draws,
      rating,
      puzzlesSolved, // ← добавить
      history: games,
    };
  } catch (err) {
    logger.error('getPlayerStats failed:', err);
    return {
      games: 0, wins: 0, draws: 0,
      rating: DEFAULT_RATING,
      puzzlesSolved: 0,
      history: [],
    };
  }
}

// ============================================================
// PUZZLES
// ============================================================

const PUZZLES_SOLVED_PREFIX = 'okiya:puzzlesSolved:';
const PUZZLE_PREFIX = 'okiya:puzzle:';
const PUZZLE_TTL = 30 * 60; // 30 минут

interface StoredPuzzle {
  puzzle: any;
  playerId: string;
  createdAt: number;
}

export async function recordPuzzleSolved(playerId: string): Promise<number> {
  try {
    const key = PUZZLES_SOLVED_PREFIX + playerId;
    return await withTimeout(pubClient.incr(key), REDIS_TIMEOUT);
  } catch (err) {
    logger.error('recordPuzzleSolved failed:', err);
    return 0;
  }
}

export async function getPuzzlesSolved(playerId: string): Promise<number> {
  try {
    const val = await withTimeout(pubClient.get(PUZZLES_SOLVED_PREFIX + playerId), REDIS_TIMEOUT);
    return val ? parseInt(val, 10) : 0;
  } catch (err) {
    logger.error('getPuzzlesSolved failed:', err);
    return 0;
  }
}

export async function storeActivePuzzle(
  puzzleId: string,
  puzzle: any,
  playerId: string,
): Promise<void> {
  try {
    const key = PUZZLE_PREFIX + puzzleId;
    const data: StoredPuzzle = { puzzle, playerId, createdAt: Date.now() };
    await withTimeout(
      pubClient.set(key, JSON.stringify(data), 'EX', PUZZLE_TTL),
      REDIS_TIMEOUT,
    );
  } catch (err) {
    logger.error('storeActivePuzzle failed:', err);
  }
}

/** Только чтение, без удаления. Нужно чтобы отклонить неверный ход, не сжигая пазл. */
export async function peekActivePuzzle(
  puzzleId: string,
  playerId: string,
): Promise<any | null> {
  try {
    const raw = await withTimeout(pubClient.get(PUZZLE_PREFIX + puzzleId), REDIS_TIMEOUT);
    if (!raw) return null;
    const stored: StoredPuzzle = JSON.parse(raw);
    if (stored.playerId !== playerId) return null;
    return stored.puzzle;
  } catch (err) {
    logger.error('peekActivePuzzle failed:', err);
    return null;
  }
}

/** Атомарно: прочитать, проверить playerId, удалить. Возвращает пазл или null. */
const CONSUME_PUZZLE_SCRIPT = `
local raw = redis.call('GET', KEYS[1])
if not raw then return nil end
local ok, stored = pcall(cjson.decode, raw)
if not ok or type(stored) ~= 'table' or stored.playerId ~= ARGV[1] then
  return nil
end
redis.call('DEL', KEYS[1])
return raw
`;

export async function consumeActivePuzzle(
  puzzleId: string,
  playerId: string,
): Promise<any | null> {
  try {
    const key = PUZZLE_PREFIX + puzzleId;
    const raw = await withTimeout(
      pubClient.eval(CONSUME_PUZZLE_SCRIPT, 1, key, playerId),
      REDIS_TIMEOUT,
    );
    if (typeof raw !== 'string') return null;
    const stored: StoredPuzzle = JSON.parse(raw);
    return stored.puzzle;
  } catch (err) {
    logger.error('consumeActivePuzzle failed:', err);
    return null;
  }
}