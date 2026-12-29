import { pubClient } from './redis';
import { logger } from './logger';
import { Puzzle } from './puzzle/types';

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
const LEADERBOARD_RATING_KEY = 'okiya:leaderboard:rating';
const LEADERBOARD_PUZZLES_KEY = 'okiya:leaderboard:puzzles';
const PLAYER_NICKS_KEY = 'okiya:player:nicks';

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
redis.call('ZADD', KEYS[3], newA, ARGV[4])
redis.call('ZADD', KEYS[3], newB, ARGV[5])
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
      3,
      RATING_PREFIX + hostId,
      RATING_PREFIX + guestId,
      LEADERBOARD_RATING_KEY,
      String(DEFAULT_RATING),
      String(hostScore),
      String(K_FACTOR),
      hostId,
      guestId,
    ),
    REDIS_TIMEOUT,
  );
}

export async function rememberPlayerNick(playerId: string, nick: string): Promise<void> {
  if (!playerId || !nick) return;
  try {
    const cleanNick = String(nick).slice(0, 12);
    await withTimeout(
      pubClient.hset(PLAYER_NICKS_KEY, playerId, cleanNick),
      REDIS_TIMEOUT,
    );
  } catch (err) {
    logger.error('rememberPlayerNick failed:', err);
  }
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
    if (result.nicks?.host) {
      multi.hset(PLAYER_NICKS_KEY, result.players.host, result.nicks.host.slice(0, 12));
    }
    if (result.nicks?.guest) {
      multi.hset(PLAYER_NICKS_KEY, result.players.guest, result.nicks.guest.slice(0, 12));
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
  puzzlesSolved: number;
  dailyStreak: number;
  bestDailyStreak: number;
  dailySolvedToday: boolean;
  dailyTotal: number;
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
    const puzzlesSolved = await getPuzzlesSolved(playerId);
    const daily = await getDailyProgress(playerId);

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
      puzzlesSolved,
      dailyStreak: daily.streak,
      bestDailyStreak: daily.bestStreak,
      dailySolvedToday: daily.solvedToday,
      dailyTotal: daily.total,
      history: games,
    };
  } catch (err) {
    logger.error('getPlayerStats failed:', err);
    return {
      games: 0, wins: 0, draws: 0,
      rating: DEFAULT_RATING,
      puzzlesSolved: 0,
      dailyStreak: 0,
      bestDailyStreak: 0,
      dailySolvedToday: false,
      dailyTotal: 0,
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
  puzzle: Puzzle;
  playerId: string;
  createdAt: number;
}

const RECORD_PUZZLE_SCRIPT = `
local total = redis.call('INCR', KEYS[1])
redis.call('ZADD', KEYS[2], total, ARGV[1])
return total
`;

export async function recordPuzzleSolved(playerId: string): Promise<number> {
  try {
    const total = await withTimeout(
      pubClient.eval(
        RECORD_PUZZLE_SCRIPT,
        2,
        PUZZLES_SOLVED_PREFIX + playerId,
        LEADERBOARD_PUZZLES_KEY,
        playerId,
      ),
      REDIS_TIMEOUT,
    );
    return Number(total) || 0;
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
  puzzle: Puzzle,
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
): Promise<Puzzle | null> {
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
): Promise<Puzzle | null> {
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
// ============================================================
// DAILY PUZZLE PROGRESS
// ============================================================

const DAILY_PROGRESS_PREFIX = 'okiya:daily:progress:';
const DAILY_SOLVED_PREFIX = 'okiya:daily:solved:';

export interface DailyProgress {
  streak: number;
  bestStreak: number;
  lastDate: string;
  solvedToday: boolean;
  total: number;
}

export function getUtcDate(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function getPreviousUtcDate(date: string): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return '';
  parsed.setUTCDate(parsed.getUTCDate() - 1);
  return parsed.toISOString().slice(0, 10);
}

export async function getDailyProgress(
  playerId: string,
  today: string = getUtcDate(),
): Promise<DailyProgress> {
  try {
    const raw = await withTimeout(
      pubClient.hgetall(DAILY_PROGRESS_PREFIX + playerId),
      REDIS_TIMEOUT,
    );
    const lastDate = raw?.lastDate || '';
    const storedStreak = Number(raw?.streak) || 0;
    const bestStreak = Number(raw?.bestStreak) || 0;
    const total = Number(raw?.total) || 0;
    const yesterday = getPreviousUtcDate(today);
    const solvedToday = lastDate === today;
    // Серия ещё «жива», если решали сегодня или вчера; иначе она прервана.
    const streak = solvedToday || lastDate === yesterday ? storedStreak : 0;
    return { streak, bestStreak, lastDate, solvedToday, total };
  } catch (err) {
    logger.error('getDailyProgress failed:', err);
    return { streak: 0, bestStreak: 0, lastDate: '', solvedToday: false, total: 0 };
  }
}

const RECORD_DAILY_PUZZLE_SCRIPT = `
local existing = redis.call('GET', KEYS[1])
if existing then
  local streak = tonumber(redis.call('HGET', KEYS[2], 'streak') or '0') or 0
  local best = tonumber(redis.call('HGET', KEYS[2], 'bestStreak') or '0') or 0
  local total = tonumber(redis.call('GET', KEYS[3]) or '0') or 0
  return {0, total, streak, best}
end
redis.call('SET', KEYS[1], '1', 'EX', 172800)
local last = redis.call('HGET', KEYS[2], 'lastDate')
local streak = tonumber(redis.call('HGET', KEYS[2], 'streak') or '0') or 0
if last == ARGV[2] then
  streak = streak + 1
else
  streak = 1
end
local best = tonumber(redis.call('HGET', KEYS[2], 'bestStreak') or '0') or 0
if streak > best then
  best = streak
end
local total = redis.call('INCR', KEYS[3])
redis.call('HSET', KEYS[2], 'lastDate', ARGV[1], 'streak', tostring(streak), 'bestStreak', tostring(best))
redis.call('HINCRBY', KEYS[2], 'total', 1)
redis.call('ZADD', KEYS[4], total, ARGV[3])
return {1, total, streak, best}
`;

export interface DailySolveResult {
  recorded: boolean;
  totalSolved: number;
  streak: number;
  bestStreak: number;
}

export async function recordDailyPuzzleSolved(
  playerId: string,
  date: string,
): Promise<DailySolveResult> {
  try {
    const previousDate = getPreviousUtcDate(date);
    const result = await withTimeout(
      pubClient.eval(
        RECORD_DAILY_PUZZLE_SCRIPT,
        4,
        `${DAILY_SOLVED_PREFIX}${playerId}:${date}`,
        DAILY_PROGRESS_PREFIX + playerId,
        PUZZLES_SOLVED_PREFIX + playerId,
        LEADERBOARD_PUZZLES_KEY,
        date,
        previousDate,
        playerId,
      ),
      REDIS_TIMEOUT,
    ) as unknown[];
    return {
      recorded: Number(result?.[0]) === 1,
      totalSolved: Number(result?.[1]) || 0,
      streak: Number(result?.[2]) || 0,
      bestStreak: Number(result?.[3]) || 0,
    };
  } catch (err) {
    logger.error('recordDailyPuzzleSolved failed:', err);
    return { recorded: false, totalSolved: 0, streak: 0, bestStreak: 0 };
  }
}

// ============================================================
// LEADERBOARD
// ============================================================

export type LeaderboardMode = 'rating' | 'puzzles';

export interface LeaderboardEntry {
  rank: number;
  playerId: string;
  nick: string;
  rating: number;
  puzzlesSolved: number;
  dailyStreak: number;
}

async function buildLeaderboardEntry(
  playerId: string,
  rank: number,
): Promise<LeaderboardEntry> {
  const [nick, rating, puzzlesSolved, progress] = await Promise.all([
    withTimeout(pubClient.hget(PLAYER_NICKS_KEY, playerId), REDIS_TIMEOUT).catch(() => null),
    getPlayerRating(playerId),
    getPuzzlesSolved(playerId),
    getDailyProgress(playerId),
  ]);
  return {
    rank,
    playerId,
    nick: nick || `Игрок ${playerId.slice(0, 6)}`,
    rating,
    puzzlesSolved,
    dailyStreak: progress.streak,
  };
}

export async function getLeaderboard(
  mode: LeaderboardMode = 'rating',
  limit = 10,
  playerId?: string,
): Promise<{ entries: LeaderboardEntry[]; me: LeaderboardEntry | null }> {
  const safeLimit = Math.max(1, Math.min(50, Math.floor(limit) || 10));
  const key = mode === 'puzzles' ? LEADERBOARD_PUZZLES_KEY : LEADERBOARD_RATING_KEY;
  try {
    const raw = await withTimeout(
      pubClient.zrevrange(key, 0, safeLimit - 1, 'WITHSCORES'),
      REDIS_TIMEOUT,
    );
    const members: Array<{ playerId: string; score: number }> = [];
    for (let i = 0; i + 1 < raw.length; i += 2) {
      members.push({ playerId: raw[i], score: Number(raw[i + 1]) });
    }
    const entries = await Promise.all(
      members.map((member, index) => buildLeaderboardEntry(member.playerId, index + 1)),
    );

    let me: LeaderboardEntry | null = null;
    if (playerId) {
      me = entries.find((entry) => entry.playerId === playerId) || null;
      if (!me) {
        const rank = await withTimeout(
          pubClient.zrevrank(key, playerId),
          REDIS_TIMEOUT,
        );
        if (rank !== null && rank !== undefined) {
          me = await buildLeaderboardEntry(playerId, Number(rank) + 1);
        }
      }
    }
    return { entries, me };
  } catch (err) {
    logger.error('getLeaderboard failed:', err);
    return { entries: [], me: null };
  }
}
