import { pubClient } from '../redis';
import { logger } from '../logger';
import { generateDailyPuzzle } from './generator';
import { Puzzle } from './types';

const DAILY_PUZZLE_PREFIX = 'okiya:daily:puzzle:';
const DAILY_PUZZLE_TTL_SECONDS = 3 * 24 * 60 * 60;
const REDIS_TIMEOUT = 2000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<T>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Redis timeout')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export async function getOrCreateDailyPuzzle(date: string): Promise<Puzzle> {
  const key = DAILY_PUZZLE_PREFIX + date;
  try {
    const raw = await withTimeout(pubClient.get(key), REDIS_TIMEOUT);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.board)) return parsed as Puzzle;
    }
  } catch (err) {
    logger.error('Daily puzzle cache read failed:', err);
  }

  const puzzle = generateDailyPuzzle(date);
  try {
    await withTimeout(
      pubClient.set(key, JSON.stringify(puzzle), 'EX', DAILY_PUZZLE_TTL_SECONDS),
      REDIS_TIMEOUT,
    );
  } catch (err) {
    logger.error('Daily puzzle cache write failed:', err);
  }
  return puzzle;
}
