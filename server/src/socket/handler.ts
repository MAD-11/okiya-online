import { Server, Socket } from 'socket.io';
import { Game } from '../game/Game';
import { logger } from '../logger';
import { runtime } from './state';
import {
  DEFAULT_DISCONNECT_GRACE_MS,
  DEFAULT_LEAVE_GRACE_MS,
  DEFAULT_TURN_DURATION_MS,
  isSocketOnline,
  socketData,
} from './helpers';
import {
  attachRoomTimer,
  clearAllDisconnectTimers,
  getActiveGamesCount,
  getAllActiveGames,
  scheduleDisconnectTimer,
  scheduleLeaveExpiry,
} from './roomLifecycle';
import { registerRoomHandlers } from './handlers/rooms';
import { registerGameHandlers } from './handlers/game';
import { registerChatHandlers } from './handlers/chat';
import { registerFeatureHandlers } from './handlers/features';

export { clearAllDisconnectTimers, getActiveGamesCount, getAllActiveGames };

export interface SocketSetupOptions {
  disconnectGraceMs?: number;
  leaveGraceMs?: number;
  turnDurationMs?: number;
}

/**
 * Точка входа сокет-слоя: восстанавливает активные комнаты и подключает
 * доменные обработчики (комнаты, игра, чат, профиль/пазлы/реплеи).
 */
export function setupSocket(
  io: Server,
  loadedGames: Map<string, Game>,
  options: SocketSetupOptions = {},
): void {
  const disconnectGraceMs =
    options.disconnectGraceMs ?? DEFAULT_DISCONNECT_GRACE_MS;
  const leaveGraceMs =
    options.leaveGraceMs ?? DEFAULT_LEAVE_GRACE_MS;
  const turnDurationMs =
    options.turnDurationMs ?? DEFAULT_TURN_DURATION_MS;
  runtime.games = loadedGames;

  for (const [roomId, game] of runtime.games.entries()) {
    attachRoomTimer(io, roomId, game);
    if (game.status === 'playing') {
      // После рестарта сервера сокеты ещё не подключены — держим часы
      // на паузе и даём игрокам grace-период на восстановление сессии.
      game.pauseTimer();
    }
    if (game.reservedSlot && game.leaveStatus === 'grace') {
      const delay = Math.max(0, (game.reservedUntil ?? Date.now()) - Date.now());
      if (delay > 0) {
        scheduleLeaveExpiry(io, roomId, game, delay);
      } else {
        game.leaveStatus = 'choice';
      }
    }
    for (const socketId of [game.players.red, game.players.black]) {
      if (socketId && !isSocketOnline(io, socketId)) {
        scheduleDisconnectTimer(io, roomId, socketId, disconnectGraceMs, game);
      }
    }
  }

  io.on('connection', (socket: Socket) => {
    logger.info('User connected: ' + socket.id);

    // Инициализируем spectator-флаги
    socketData(socket).isSpectator = false;
    socketData(socket).spectatingRoom = null;
    socketData(socket).disconnected = false;

    registerRoomHandlers(io, socket, {
      disconnectGraceMs,
      leaveGraceMs,
      turnDurationMs,
    });
    registerGameHandlers(io, socket);
    registerChatHandlers(io, socket);
    registerFeatureHandlers(socket);
  });
}
