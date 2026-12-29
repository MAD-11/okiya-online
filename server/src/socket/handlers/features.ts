import { Socket } from 'socket.io';
import { logger } from '../../logger';
import {
  consumeActivePuzzle,
  getDailyProgress,
  getLeaderboard,
  getPlayerStats,
  getUtcDate,
  LeaderboardMode,
  peekActivePuzzle,
  recordDailyPuzzleSolved,
  recordPuzzleSolved,
  storeActivePuzzle,
} from '../../stats';
import { generatePuzzle } from '../../puzzle/generator';
import { getOrCreateDailyPuzzle } from '../../puzzle/daily';
import { PuzzleDifficulty } from '../../puzzle/types';
import { getReplay } from '../../replay';
import { analyzeGame } from '../../analysis/analyzer';
import { cacheAnalysis, getCachedAnalysis } from '../../redis';
import { canWinNextMove, isValidForColor } from '../../game/evaluate';
import { checkWin } from '../../game/Board';
import { checkActionRate, checkAnalyzeRate } from '../rateLimit';
import { hasCallback } from '../helpers';

/**
 * Неигровые события: профиль, пазлы (обычные и ежедневные), лидерборд,
 * реплеи и анализ. Не зависят от карты комнат и состояния таймеров.
 */
export function registerFeatureHandlers(socket: Socket): void {
  // --------------------------------------------------------
  // GET PROFILE
  // --------------------------------------------------------
  socket.on('get_profile', (playerId: string, callback) => {
    if (!hasCallback(callback)) return;
    const emptyProfile = {
      games: 0, wins: 0, draws: 0, rating: 1000, puzzlesSolved: 0,
      dailyStreak: 0, bestDailyStreak: 0, dailySolvedToday: false, dailyTotal: 0,
      history: [],
    };
    if (!checkActionRate(socket.id, 'profile')) {
      logger.warn(`Rate limit: get_profile from ${socket.id}`);
      return callback(emptyProfile);
    }
    logger.info(`get_profile from ${socket.id} for playerId: ${playerId}`);
    if (typeof playerId !== 'string' || !playerId || playerId.length > 128) {
      callback(emptyProfile);
      return;
    }
    getPlayerStats(playerId)
      .then((stats) => callback(stats))
      .catch((err) => {
        logger.error('get_profile error', err);
        callback(emptyProfile);
      });
  });

  // --------------------------------------------------------
  // PUZZLE: REQUEST
  // --------------------------------------------------------
  socket.on('puzzle:request', async (data: { difficulty?: number; playerId?: string }, callback) => {
    if (!data || typeof data !== 'object' || typeof callback !== 'function') return;
    if (!checkActionRate(socket.id, 'puzzleRequest')) {
      logger.warn(`Rate limit: puzzle:request from ${socket.id}`);
      return callback({ error: 'Слишком много запросов. Подождите минуту.' });
    }
    try {
      const difficulty = data.difficulty;
      const playerId = typeof data.playerId === 'string' ? data.playerId : '';
      if (difficulty !== 1 && difficulty !== 2) {
        return callback({ error: 'Недопустимая сложность' });
      }
      if (!playerId) {
        return callback({ error: 'Нет playerId' });
      }
      const puzzle = generatePuzzle(difficulty as PuzzleDifficulty);
      await storeActivePuzzle(puzzle.id, puzzle, playerId);
      logger.info(`Puzzle ${puzzle.id} (type=${puzzle.type}) for ${playerId} via ${socket.id}`);
      callback({ puzzle });
    } catch (err) {
      logger.error('puzzle:request error', err);
      callback({ error: 'Не удалось создать пазл' });
    }
  });

  // --------------------------------------------------------
  // PUZZLE: SOLVED
  // --------------------------------------------------------
  socket.on('puzzle:solved', async (
    data: { puzzleId?: string; playerId?: string; row?: number; col?: number },
    callback,
  ) => {
    if (!data || typeof data !== 'object' || typeof callback !== 'function') return;
    if (!checkActionRate(socket.id, 'puzzleSolved')) {
      logger.warn(`Rate limit: puzzle:solved from ${socket.id}`);
      return callback({ error: 'Слишком много запросов. Подождите минуту.' });
    }
    try {
      const { puzzleId, playerId } = data;
      const row = data.row;
      const col = data.col;

      if (
        typeof puzzleId !== 'string' ||
        typeof playerId !== 'string' ||
        typeof row !== 'number' ||
        typeof col !== 'number' ||
        !Number.isInteger(row) ||
        !Number.isInteger(col) ||
        row < 0 || row > 3 || col < 0 || col > 3
      ) {
        return callback({ error: 'Некорректные данные' });
      }

      // 1. Прочитать без удаления
      const puzzle = await peekActivePuzzle(puzzleId, playerId);
      if (!puzzle) {
        return callback({ error: 'Пазл не найден или уже решён' });
      }

      // 2. Валидировать ход
      const cell = puzzle.board[row][col];
      if (!cell || typeof cell === 'string') {
        return callback({ error: 'Недопустимый ход' });
      }
      if (!isValidForColor(puzzle.board, row, col, puzzle.lastPickedTile)) {
        return callback({ error: 'Недопустимый ход' });
      }

      const sim = puzzle.board.map((r) => [...r]);
      sim[row][col] = 'red';

      let solved = false;
      if (puzzle.type === 'win') {
        solved = checkWin(sim, 'red');
      } else {
        const pickedTile = cell;
        solved = !canWinNextMove(sim, 'black', pickedTile);
      }
      if (!solved) {
        return callback({ error: 'Ход не решает пазл' });
      }

      // 3. Атомарно удалить — защита от двойного засчёта
      const consumed = await consumeActivePuzzle(puzzleId, playerId);
      if (!consumed) {
        return callback({ error: 'Пазл уже засчитан' });
      }

      const totalSolved = await recordPuzzleSolved(playerId);
      logger.info(`Puzzle ${puzzleId} solved by ${playerId} at (${row},${col}), total=${totalSolved}`);
      callback({ success: true, puzzlesSolved: totalSolved });
    } catch (err) {
      logger.error('puzzle:solved error', err);
      callback({ error: 'Не удалось засчитать' });
    }
  });

  // --------------------------------------------------------
  // DAILY PUZZLE: REQUEST
  // --------------------------------------------------------
  socket.on('puzzle:daily:request', async (
    data: { playerId?: string },
    callback,
  ) => {
    if (!data || typeof data !== 'object' || typeof callback !== 'function') return;
    if (!checkActionRate(socket.id, 'puzzleRequest')) {
      logger.warn(`Rate limit: puzzle:daily:request from ${socket.id}`);
      return callback({ error: 'Слишком много запросов. Подождите минуту.' });
    }
    try {
      const playerId = typeof data.playerId === 'string' ? data.playerId : '';
      if (!playerId || playerId.length > 128) {
        return callback({ error: 'Нет playerId' });
      }
      const date = getUtcDate();
      const [puzzle, progress] = await Promise.all([
        getOrCreateDailyPuzzle(date),
        getDailyProgress(playerId, date),
      ]);
      logger.info(`Daily puzzle ${date} requested by ${playerId} via ${socket.id}`);
      callback({
        puzzle,
        date,
        difficulty: puzzle.difficulty,
        solvedToday: progress.solvedToday,
        streak: progress.streak,
        bestStreak: progress.bestStreak,
        totalDaily: progress.total,
      });
    } catch (err) {
      logger.error('puzzle:daily:request error', err);
      callback({ error: 'Не удалось получить ежедневный пазл' });
    }
  });

  // --------------------------------------------------------
  // DAILY PUZZLE: SOLVED
  // --------------------------------------------------------
  socket.on('puzzle:daily:solved', async (
    data: { puzzleId?: string; playerId?: string; row?: number; col?: number },
    callback,
  ) => {
    if (!data || typeof data !== 'object' || typeof callback !== 'function') return;
    if (!checkActionRate(socket.id, 'puzzleSolved')) {
      logger.warn(`Rate limit: puzzle:daily:solved from ${socket.id}`);
      return callback({ error: 'Слишком много запросов. Подождите минуту.' });
    }
    try {
      const { puzzleId, playerId, row, col } = data;
      if (
        typeof puzzleId !== 'string' ||
        typeof playerId !== 'string' ||
        !playerId ||
        playerId.length > 128 ||
        typeof row !== 'number' ||
        typeof col !== 'number' ||
        !Number.isInteger(row) ||
        !Number.isInteger(col) ||
        row < 0 || row > 3 || col < 0 || col > 3
      ) {
        return callback({ error: 'Некорректные данные' });
      }

      const match = /^daily-(\d{4}-\d{2}-\d{2})$/.exec(puzzleId);
      if (!match) {
        return callback({ error: 'Некорректный пазл' });
      }
      const date = match[1];
      const today = getUtcDate();
      if (date !== today) {
        return callback({ error: 'Этот ежедневный пазл уже недоступен' });
      }

      const progress = await getDailyProgress(playerId, today);
      if (progress.solvedToday) {
        return callback({
          error: 'Сегодняшний пазл уже решён',
          alreadySolved: true,
          dailyStreak: progress.streak,
          bestDailyStreak: progress.bestStreak,
        });
      }

      const puzzle = await getOrCreateDailyPuzzle(date);
      const cell = puzzle.board[row][col];
      if (!cell || typeof cell === 'string') {
        return callback({ error: 'Недопустимый ход' });
      }
      if (!isValidForColor(puzzle.board, row, col, puzzle.lastPickedTile)) {
        return callback({ error: 'Недопустимый ход' });
      }

      const sim = puzzle.board.map((r) => [...r]);
      sim[row][col] = 'red';
      const solved = puzzle.type === 'win'
        ? checkWin(sim, 'red')
        : !canWinNextMove(sim, 'black', cell);
      if (!solved) {
        return callback({ error: 'Ход не решает пазл' });
      }

      const result = await recordDailyPuzzleSolved(playerId, date);
      if (!result.recorded) {
        return callback({
          error: 'Сегодняшний пазл уже решён',
          alreadySolved: true,
          puzzlesSolved: result.totalSolved,
          dailyStreak: result.streak,
          bestDailyStreak: result.bestStreak,
        });
      }

      logger.info(
        `Daily puzzle ${date} solved by ${playerId} at (${row},${col}), streak=${result.streak}, total=${result.totalSolved}`,
      );
      callback({
        success: true,
        puzzlesSolved: result.totalSolved,
        dailyStreak: result.streak,
        bestDailyStreak: result.bestStreak,
      });
    } catch (err) {
      logger.error('puzzle:daily:solved error', err);
      callback({ error: 'Не удалось засчитать' });
    }
  });

  // --------------------------------------------------------
  // LEADERBOARD
  // --------------------------------------------------------
  socket.on('leaderboard:get', async (
    data: { mode?: string; playerId?: string; limit?: number },
    callback,
  ) => {
    if (!hasCallback(callback)) return;
    if (!data || typeof data !== 'object') {
      return callback({ error: 'Некорректные данные' });
    }
    if (!checkActionRate(socket.id, 'leaderboard')) {
      logger.warn(`Rate limit: leaderboard:get from ${socket.id}`);
      return callback({ error: 'Слишком много запросов. Подождите минуту.' });
    }
    const mode: LeaderboardMode = data.mode === 'puzzles' ? 'puzzles' : 'rating';
    const limit = typeof data.limit === 'number' && Number.isFinite(data.limit)
      ? data.limit
      : 10;
    const playerId = typeof data.playerId === 'string' && data.playerId.length <= 128
      ? data.playerId
      : undefined;
    try {
      const result = await getLeaderboard(mode, limit, playerId);
      logger.info(`leaderboard:get mode=${mode} entries=${result.entries.length}`);
      callback({ mode, ...result });
    } catch (err) {
      logger.error('leaderboard:get error', err);
      callback({ error: 'Не удалось загрузить таблицу лидеров' });
    }
  });

  // --------------------------------------------------------
  // REPLAY: GET
  // --------------------------------------------------------
  socket.on('replay:get', async (gameId: string, callback) => {
    if (!hasCallback(callback)) return;
    if (!checkActionRate(socket.id, 'replayGet')) {
      logger.warn(`Rate limit: replay:get from ${socket.id}`);
      return callback({ error: 'Слишком много запросов. Подождите минуту.' });
    }
    try {
      if (!gameId || typeof gameId !== 'string' || gameId.length < 6) {
        return callback({ error: 'Некорректный gameId' });
      }
      const { meta, moves } = await getReplay(gameId);
      if (!meta) {
        return callback({ error: 'Реплей не найден или истёк срок хранения' });
      }
      logger.info(`replay:get ${gameId} — ${moves.length} moves`);
      callback({ meta, moves });
    } catch (err) {
      logger.error('replay:get error', err);
      callback({ error: 'Не удалось загрузить реплей' });
    }
  });

  // --------------------------------------------------------
  // REPLAY: ANALYZE
  // --------------------------------------------------------
  socket.on('replay:analyze', async (gameId: string, callback) => {
    if (!hasCallback(callback)) return;
    try {
      if (!gameId || typeof gameId !== 'string' || gameId.length < 6) {
        return callback({ error: 'Некорректный gameId' });
      }

      if (!checkAnalyzeRate(socket.id)) {
        logger.warn(`Rate limit: analyze from ${socket.id}`);
        return callback({ error: 'Слишком много запросов. Подождите минуту.' });
      }

      // 1. Проверить кэш
      const cached = await getCachedAnalysis(gameId);
      if (cached) {
        logger.info(`replay:analyze ${gameId} — from cache`);
        return callback({ analysis: cached, cached: true });
      }

      // 2. Загрузить реплей
      const { meta, moves } = await getReplay(gameId);
      if (!meta) {
        return callback({ error: 'Реплей не найден или истёк срок хранения' });
      }
      if (moves.length === 0) {
        return callback({ error: 'В партии нет ходов' });
      }

      // 3. Анализ
      const analysis = analyzeGame(meta, moves);

      // 4. Кэш
      await cacheAnalysis(gameId, analysis);

      logger.info(`replay:analyze ${gameId} — ${analysis.moves.length} moves analyzed`);
      callback({ analysis, cached: false });
    } catch (err) {
      logger.error('replay:analyze error', err);
      callback({ error: 'Не удалось проанализировать партию' });
    }
  });
}
