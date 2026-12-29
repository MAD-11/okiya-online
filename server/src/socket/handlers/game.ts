import { Server, Socket } from 'socket.io';
import { z } from 'zod';
import { saveGame } from '../../redis';
import { logger } from '../../logger';
import { saveReplayMeta, saveReplayMove } from '../../replay';
import { runtime } from '../state';
import {
  getRoomMutex,
  hasCallback,
  isPlayer,
  isSocketOnline,
  normalizeRoomId,
  syncRoomTimer,
  withRoomLock,
} from '../helpers';
import { checkMoveRate } from '../rateLimit';
import {
  sendPersonalGameState,
  sendSpectatorGameState,
} from '../gameView';
import {
  attachRoomTimer,
  handleGameFinished,
} from '../roomLifecycle';

const MoveSchema = z.object({
  roomId: z.string().length(4).regex(/^[A-Z0-9]+$/),
  row: z.number().int().min(0).max(3),
  col: z.number().int().min(0).max(3),
});

/** Игровые действия текущей партии/серии. */
export function registerGameHandlers(io: Server, socket: Socket): void {
  // --------------------------------------------------------
  // MOVE
  // --------------------------------------------------------
  socket.on('move', async (roomIdRaw: string, row: number, col: number, callback) => {
    if (typeof callback !== 'function') return;
    if (!checkMoveRate(socket.id)) {
      logger.warn(`Rate limit: move from ${socket.id}`);
      return callback({ error: 'Слишком быстро. Подождите секунду.' });
    }
    const roomId = normalizeRoomId(roomIdRaw);
    const validation = MoveSchema.safeParse({ roomId, row, col });
    if (!validation.success || !roomId) {
      return callback({ error: 'Недопустимые координаты' });
    }

    let replied = false;
    const reply = (response: unknown) => {
      if (replied) return;
      replied = true;
      callback(response);
    };

    const mutex = getRoomMutex(roomId);
    const release = await mutex.acquire();
    try {
      logger.info(`move from ${socket.id} in ${roomId} (${row},${col})`);
      const game = runtime.games.get(roomId);
      if (!game) return reply({ error: 'Игра не найдена' });
      if (!isSocketOnline(io, socket.id) || !isPlayer(game, socket.id)) {
        return reply({ error: 'Только игроки могут ходить' });
      }
      if (game.reservedSlot) {
        return reply({ error: 'Соперник вышел из игры — дождитесь возвращения или присудите победу' });
      }

      // === REPLAY: запомнить начальную доску при первом ходе ===
      const isFirstMove = game.lastPickedTile === null;
      const initialBoardSnapshot = isFirstMove ? game.board.map(r => [...r]) : null;

      const success = game.makeMove(row, col, socket.id);
      if (!success) return reply({ error: 'Недопустимый ход' });

      // === REPLAY: сохранить meta при первом ходе ===
      // Не блокируем игровой цикл ожиданием Redis: запись реплея
      // не должна задерживать ход и удерживать мьютекс комнаты.
      if (isFirstMove && initialBoardSnapshot) {
        saveReplayMeta({
          gameId: game.gameId,
          board: initialBoardSnapshot,
          lastPickedTile: null,
          players: { red: game.nickRed, black: game.nickBlack },
          roomId,
          maxWins: game.maxWins,
          startedAt: Date.now(),
        });
      }

      // === REPLAY: сохранить ход ===
      if (game.lastPickedTile) {
        saveReplayMove(game.gameId, {
          row,
          col,
          player: game.players.red === socket.id ? 'red' : 'black',
          tile: game.lastPickedTile,
          timestamp: Date.now(),
        });
      }

      if (game.winner) {
        handleGameFinished(io, roomId, game);
      } else {
        // Если соперник не в сети, новый ход должен сразу встать на паузу.
        syncRoomTimer(io, game);
        sendPersonalGameState(io, game);
        sendSpectatorGameState(io, game);
        saveGame(roomId, game);
      }
      reply({ success: true });
    } catch (err) {
      logger.error(`move error in ${roomId}:`, err);
      reply({ error: 'Не удалось выполнить ход' });
    } finally {
      release();
    }
  });

  // --------------------------------------------------------
  // RESTART ROUND
  // --------------------------------------------------------
  socket.on('restart_round', (roomIdRaw: string, callback) => {
    if (!hasCallback(callback)) return;
    const roomId = normalizeRoomId(roomIdRaw);
    if (!roomId) {
      return callback({ error: 'Некорректный roomId' });
    }
    logger.info(`restart_round from ${socket.id} in ${roomId}`);
    withRoomLock(roomId, () => {
      const game = runtime.games.get(roomId);
      if (!game) return callback({ error: 'Игра не найдена' });
      if (!isPlayer(game, socket.id)) {
        return callback({ error: 'Только игроки могут начать новый раунд' });
      }
      if (game.reservedSlot) {
        return callback({ error: 'Соперник вышел из игры' });
      }
      const started = game.voteRestart(socket.id);
      if (started) {
        attachRoomTimer(io, roomId, game);
        syncRoomTimer(io, game);
        saveGame(roomId, game);
        sendPersonalGameState(io, game);
        sendSpectatorGameState(io, game);
        logger.info(`New round in ${roomId}`);
      }
      callback({ success: true });
    }).catch(err => {
      logger.error('restart_round error', err);
      callback({ error: 'Не удалось начать новый раунд' });
    });
  });

  // --------------------------------------------------------
  // RESET ROOM
  // --------------------------------------------------------
  socket.on('reset_room', (roomIdRaw: string, callback) => {
    if (!hasCallback(callback)) return;
    const roomId = normalizeRoomId(roomIdRaw);
    if (!roomId) {
      return callback({ error: 'Некорректный roomId' });
    }
    logger.info(`reset_room from ${socket.id} in ${roomId}`);
    withRoomLock(roomId, () => {
      const game = runtime.games.get(roomId);
      if (!game) return callback({ error: 'Игра не найдена' });
      if (!isPlayer(game, socket.id)) {
        return callback({ error: 'Только игроки могут сбросить игру' });
      }
      if (game.reservedSlot) {
        return callback({ error: 'Соперник вышел из игры' });
      }
      const success = game.voteReset(socket.id);
      if (success) {
        attachRoomTimer(io, roomId, game);
        syncRoomTimer(io, game);
        saveGame(roomId, game);
        sendPersonalGameState(io, game);
        sendSpectatorGameState(io, game);
        logger.info(`Room ${roomId} fully reset`);
      }
      callback({ success: true });
    }).catch(err => {
      logger.error('reset_room error', err);
      callback({ error: 'Не удалось сбросить игру' });
    });
  });

  // --------------------------------------------------------
  // FORFEIT
  // --------------------------------------------------------
  socket.on('forfeit', (roomIdRaw: string, callback) => {
    if (!hasCallback(callback)) return;
    const roomId = normalizeRoomId(roomIdRaw);
    if (!roomId) {
      return callback({ error: 'Некорректный roomId' });
    }
    logger.info(`forfeit from ${socket.id} in ${roomId}`);
    withRoomLock(roomId, () => {
      const game = runtime.games.get(roomId);
      if (!game) return callback({ error: 'Игра не найдена' });
      if (!isPlayer(game, socket.id)) {
        return callback({ error: 'Только игроки могут сдаться' });
      }
      if (game.status !== 'playing') return callback({ error: 'Игра не активна' });
      if (game.reservedSlot) {
        return callback({ error: 'Соперник вышел из игры — дождитесь возвращения или присудите победу' });
      }

      const playerColor = game.players.red === socket.id ? 'red' : 'black';
      const opponent = playerColor === 'red' ? 'black' : 'red';
      game.winner = opponent;
      game.handleGameOver();
      logger.info(`Player ${socket.id} forfeited, winner: ${opponent}`);
      handleGameFinished(io, roomId, game);
      callback({ success: true });
    }).catch(err => {
      logger.error('forfeit error', err);
      callback({ error: 'Не удалось сдаться' });
    });
  });
}
