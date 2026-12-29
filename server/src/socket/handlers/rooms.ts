import { Server, Socket } from 'socket.io';
import { z } from 'zod';
import { Game } from '../../game/Game';
import { saveGame } from '../../redis';
import { rememberPlayerNick, saveGameResult } from '../../stats';
import { logger } from '../../logger';
import { runtime } from '../state';
import {
  MAX_ROOMS_PER_USER,
  MAX_SPECTATORS_PER_ROOM,
  generatePlayerToken,
  generateRoomCode,
  hasCallback,
  incrementUserRoomCount,
  isPlayer,
  isSocketOnline,
  normalizeRoomId,
  removePlayerVotes,
  sanitize,
  socketData,
  syncRoomTimer,
  withRoomLock,
} from '../helpers';
import { cleanupRateLimits } from '../rateLimit';
import {
  buildGameOverData,
  buildSpectatorState,
  countSpectators,
  getClientGameState,
  notifySpectatorsRoomClosed,
  sendPersonalGameState,
  sendSpectatorGameState,
} from '../gameView';
import {
  attachRoomTimer,
  clearDisconnectTimer,
  clearLeaveTimer,
  finalizeRoom,
  isActiveMatchForLeave,
  resetRoomForRemaining,
  scheduleDisconnectTimer,
  scheduleLeaveExpiry,
} from '../roomLifecycle';

const JoinRoomSchema = z.object({
  roomId: z.string().length(4).regex(/^[A-Z0-9]+$/),
  playerId: z.string().min(1).max(128),
  nick: z.string().max(12),
  skin: z.string().max(32).optional(),
});

export interface RoomHandlerOptions {
  disconnectGraceMs: number;
  leaveGraceMs: number;
  turnDurationMs: number;
}

/** Комнаты, подключение/выход игроков и зрителей. */
export function registerRoomHandlers(
  io: Server,
  socket: Socket,
  options: RoomHandlerOptions,
): void {
  const { disconnectGraceMs, leaveGraceMs, turnDurationMs } = options;

  // --------------------------------------------------------
  // CREATE ROOM
  // --------------------------------------------------------
  socket.on('create_room', (
    data: { maxWins: number; playerId: string; nick: string; skin?: string; isPrivate?: boolean },
    callback
  ) => {
    if (!data || typeof data !== 'object' || typeof callback !== 'function') return;
    const nick = sanitize(data.nick || 'Игрок').slice(0, 12);
    const skin = typeof data.skin === 'string' && data.skin ? data.skin.slice(0, 32) : 'sakura';
    const isPrivate = data.isPrivate === true;
    const creatorPlayerId =
      typeof data.playerId === 'string' && data.playerId
        ? data.playerId
        : socket.id;
    void rememberPlayerNick(creatorPlayerId, nick);
    logger.info(`create_room from ${socket.id} maxWins=${data.maxWins} playerId=${creatorPlayerId} nick=${nick} skin=${skin} private=${isPrivate}`);

    const validWins = [1, 3, 5];
    let maxWins = data.maxWins;
    if (!validWins.includes(maxWins)) maxWins = 1;

    const currentCount = runtime.userRoomCount.get(creatorPlayerId) || 0;
    if (currentCount >= MAX_ROOMS_PER_USER) {
      logger.warn(`User ${creatorPlayerId} exceeded room limit`);
      return callback({ error: 'Вы создали слишком много комнат (максимум 3). Закройте лишние.' });
    }

    const roomId = generateRoomCode();
    const game = new Game(maxWins, turnDurationMs);
    game.roomId = roomId;
    game.isPrivate = isPrivate;
    game.addPlayer(socket.id);
    game.nickRed = nick;
    game.nickBlack = 'Чёрные';
    game.hostPlayerId = typeof data.playerId === 'string' ? data.playerId : '';
    game.guestPlayerId = '';
    game.creatorPlayerId = creatorPlayerId;
    game.hostSkin = skin;
    game.guestSkin = 'sakura';

    const hostToken = generatePlayerToken();
    game.hostToken = hostToken;
    game.guestToken = null;

    attachRoomTimer(io, roomId, game);

    // Если этот сокет был зрителем другой комнаты — освобождаем его.
    const previousSpectatingRoom = socketData(socket).spectatingRoom;
    if (previousSpectatingRoom) {
      socket.leave(previousSpectatingRoom);
    }
    socketData(socket).isSpectator = false;
    socketData(socket).spectatingRoom = null;

    runtime.games.set(roomId, game);
    socket.join(roomId);
    saveGame(roomId, game);
    incrementUserRoomCount(creatorPlayerId);
    logger.info(`Room ${roomId} created by host ${socket.id}`);

    callback({
      roomId,
      playerToken: hostToken,
      state: getClientGameState(game, socket.id, io),
    });
  });

  // --------------------------------------------------------
  // JOIN ROOM (as player)
  // --------------------------------------------------------
  socket.on('join_room', (
    data: { roomId: string; playerId: string; nick: string; skin?: string },
    callback
  ) => {
    if (!data || typeof data !== 'object' || typeof callback !== 'function') return;
    const normalizedRoomId = normalizeRoomId(data.roomId);
    const validation = JoinRoomSchema.safeParse({
      ...data,
      roomId: normalizedRoomId ?? data.roomId,
    });
    if (!validation.success || !normalizedRoomId) {
      return callback({ error: 'Некорректные данные' });
    }
    const roomId = normalizedRoomId;
    const nick = sanitize(data.nick || 'Игрок').slice(0, 12);
    const skin = typeof data.skin === 'string' && data.skin
      ? data.skin.slice(0, 32)
      : 'sakura';
    if (typeof data.playerId === 'string' && data.playerId) {
      void rememberPlayerNick(data.playerId, nick);
    }
    logger.info(`join_room from ${socket.id} room=${roomId} playerId=${data.playerId} nick=${nick} skin=${skin}`);

    const game = runtime.games.get(roomId);
    if (!game) {
      logger.warn(`Room ${roomId} not found`);
      return callback({ error: 'Комната не найдена' });
    }

    if (isPlayer(game, socket.id)) {
      return callback({ error: 'Вы уже в этой комнате' });
    }

    // Вторая вкладка/устройство с тем же профилем не должно занимать второй слот.
    if (
      data.playerId &&
      ((game.hostPlayerId && game.hostPlayerId === data.playerId) ||
        (game.guestPlayerId && game.guestPlayerId === data.playerId))
    ) {
      return callback({ error: 'Нельзя войти в комнату со своим же профилем' });
    }

    // В активную или завершённую игру нельзя войти как новый игрок:
    // после разрыва соединения слот сохраняется за игроком до reconnect
    // по токену, а не передаётся случайному участнику.
    if (game.status !== 'waiting') {
      logger.warn(`Room ${roomId} is not waiting for players (status=${game.status})`);
      return callback({ error: 'Игра уже началась' });
    }

    const canJoinAsRed = !game.players.red;
    const canJoinAsBlack = !game.players.black;
    if (!canJoinAsRed && !canJoinAsBlack) {
      logger.warn(`Room ${roomId} full`);
      return callback({ error: 'Комната полна' });
    }

    let role: 'red' | 'black';
    if (canJoinAsRed) {
      role = 'red';
      game.players.red = socket.id;
      game.hostSocketId = socket.id;
      game.hostToken = generatePlayerToken();
      game.nickRed = nick;
      game.hostPlayerId = data.playerId;
      game.hostSkin = skin;
    } else {
      role = 'black';
      game.players.black = socket.id;
      game.guestSocketId = socket.id;
      game.guestToken = generatePlayerToken();
      game.nickBlack = nick;
      game.guestPlayerId = data.playerId;
      game.guestSkin = skin;
    }

    if (game.players.red && game.players.black) {
      if (game.status === 'waiting') {
        game.status = 'playing';
        game.turnStartedAt = Date.now();
      }
      attachRoomTimer(io, roomId, game);
      syncRoomTimer(io, game);
    }

    // Если пользователь был зрителем другой комнаты — выходим оттуда
    const joinedFromSpectating = socketData(socket).spectatingRoom;
    if (joinedFromSpectating && joinedFromSpectating !== roomId) {
      socket.leave(joinedFromSpectating);
    }
    socketData(socket).isSpectator = false;
    socketData(socket).spectatingRoom = null;

    socket.join(roomId);
    logger.info(`Player ${socket.id} joined room ${roomId} as ${role}`);

    const playerToken = role === 'red' ? game.hostToken : game.guestToken;
    callback({ playerToken, state: getClientGameState(game, socket.id, io) });
    saveGame(roomId, game);

    if (game.players.red && game.players.black) {
      io.to(roomId).emit('opponent_joined', {
        nick1: game.nickRed,
        nick2: game.nickBlack,
      });
      sendPersonalGameState(io, game);
      sendSpectatorGameState(io, game);
    }
  });

  // --------------------------------------------------------
  // RECONNECT ROOM
  // --------------------------------------------------------
  socket.on('reconnect_room', (roomIdRaw: string, playerToken: string, callback) => {
    if (!hasCallback(callback)) return;
    const roomId = normalizeRoomId(roomIdRaw);
    if (!roomId || typeof playerToken !== 'string' || !playerToken || playerToken.length > 128) {
      return callback({ error: 'Некорректные данные' });
    }
    logger.info(`reconnect_room from ${socket.id} to ${roomId}`);
    withRoomLock(roomId, () => {
      const game = runtime.games.get(roomId);
      if (!game) return callback({ error: 'Комната не найдена' });

      let role: 'host' | 'guest' | null = null;
      if (game.hostToken && game.hostToken === playerToken) role = 'host';
      else if (game.guestToken && game.guestToken === playerToken) role = 'guest';
      if (!role) return callback({ error: 'Неверный токен' });

      const previousSocketId = role === 'host' ? game.players.red : game.players.black;
      const data = socketData(socket);
      if (data.spectatingRoom && data.spectatingRoom !== roomId) {
        socket.leave(data.spectatingRoom);
      }
      // Сброс spectator-флагов (на случай если этот socket был зрителем)
      data.isSpectator = false;
      data.spectatingRoom = null;

      if (previousSocketId && previousSocketId !== socket.id) {
        // Голоса за следующую партию/серию привязаны к текущему socket.id:
        // переносим голос на новый сокет, иначе повторное голосование
        // после реконнекта засчиталось бы как голос второго игрока.
        if (game.restartVotes.delete(previousSocketId)) game.restartVotes.add(socket.id);
        if (game.resetVotes.delete(previousSocketId)) game.resetVotes.add(socket.id);

        // Старая вкладка/соединение больше не управляет игроком.
        const previousSocket = io.sockets.sockets.get(previousSocketId);
        if (previousSocket && previousSocket.connected) {
          previousSocket.leave(roomId);
          previousSocket.emit('session_replaced', { roomId });
        }
      }

      if (role === 'host') {
        game.players.red = socket.id;
        game.hostSocketId = socket.id;
      } else {
        game.players.black = socket.id;
        game.guestSocketId = socket.id;
      }

      // Возвращение игрока, который ранее вышел из активной партии/серии:
      // снимаем резерв слота и отменяем таймер выбора для соперника.
      // Если же зарезервирован слот соперника, его leave-таймер не трогаем,
      // иначе ожидание выбора «зависает» после реконнекта оставшегося игрока.
      const roleColor = role === 'host' ? 'red' : 'black';
      if (game.reservedSlot === roleColor) {
        game.clearReservation();
        clearLeaveTimer(roomId);
      }

      socket.join(roomId);
      logger.info(`Player ${socket.id} reconnected to room ${roomId} as ${role}`);

      // Таймер авто-поражения был заведён на старый socket.id — снимаем его,
      // иначе после успешного реконнекта он останется висеть до срабатывания.
      clearDisconnectTimer(roomId, previousSocketId);
      clearDisconnectTimer(roomId, socket.id);

      attachRoomTimer(io, roomId, game);
      syncRoomTimer(io, game);
      // Отправляем состояние обоим игрокам: соперник должен сразу увидеть,
      // что игрок вернулся в сеть (opponentConnected), а не ждать хода.
      sendPersonalGameState(io, game);
      sendSpectatorGameState(io, game);
      if (game.status === 'finished') {
        // После F5/реконнекта на завершённой партии клиент должен снова
        // получить итог, иначе пропадают сообщение и кнопки реванша/серии.
        const color = game.players.red === socket.id ? 'red' : 'black';
        socket.emit('game_over', buildGameOverData(game, color));
      }
      saveGame(roomId, game);
      callback({ success: true });
    }).catch(err => {
      logger.error('reconnect_room error', err);
      callback({ error: 'Не удалось переподключиться' });
    });
  });

  // --------------------------------------------------------
  // SPECTATE ROOM
  // --------------------------------------------------------
  socket.on('spectate_room', (
    data: { roomId: string; playerId?: string },
    callback
  ) => {
    if (!hasCallback(callback)) return;
    try {
      if (!data || typeof data !== 'object') {
        return callback({ error: 'Некорректный roomId' });
      }
      const roomId = normalizeRoomId(data.roomId);
      if (!roomId) {
        return callback({ error: 'Некорректный roomId' });
      }
      const game = runtime.games.get(roomId);

      if (!game) return callback({ error: 'Комната не найдена' });
      if (game.isPrivate) return callback({ error: 'Приватная комната — вход только по коду' });
      if (isPlayer(game, socket.id)) {
        return callback({ error: 'Вы уже в этой комнате как игрок' });
      }
      // NEW: защита от второй вкладки с тем же playerId
      const reqPlayerId = typeof data.playerId === 'string' ? data.playerId : '';
      if (
        reqPlayerId &&
        (game.hostPlayerId === reqPlayerId || game.guestPlayerId === reqPlayerId)
      ) {
        return callback({ error: 'Вы уже в этой комнате как игрок' });
      }
      if (!game.players.red || !game.players.black) {
        return callback({ error: 'Игра ещё не началась — некого смотреть' });
      }
      if (game.status !== 'playing') {
        return callback({ error: 'Игра не активна' });
      }
      if (game.reservedSlot) {
        return callback({ error: 'Игра приостановлена — один из игроков вышел' });
      }

      // Повторный запрос от уже подключённого зрителя не занимает второй слот.
      if (socketData(socket).isSpectator && socketData(socket).spectatingRoom === roomId) {
        return callback({ state: buildSpectatorState(game, io) });
      }

      const spectatorCount = countSpectators(io, roomId);
      if (spectatorCount >= MAX_SPECTATORS_PER_ROOM) {
        return callback({ error: 'Слишком много зрителей в этой комнате' });
      }

      // Выходим из предыдущей комнаты, если были там зрителем
      const previousSpectatingRoom = socketData(socket).spectatingRoom;
      if (previousSpectatingRoom && previousSpectatingRoom !== roomId) {
        socket.leave(previousSpectatingRoom);
      }

      socketData(socket).isSpectator = true;
      socketData(socket).spectatingRoom = roomId;
      socket.join(roomId);

      logger.info(`Spectator ${socket.id} joined room ${roomId} (${spectatorCount + 1}/${MAX_SPECTATORS_PER_ROOM})`);

      callback({ state: buildSpectatorState(game, io) });
    } catch (err) {
      logger.error('spectate_room error', err);
      callback({ error: 'Не удалось подключиться как зритель' });
    }
  });

  // --------------------------------------------------------
  // LEAVE ROOM
  // --------------------------------------------------------
  socket.on('leave_room', (roomIdRaw: string, callback?: unknown) => {
    const reply = (payload: unknown) => {
      if (hasCallback(callback)) callback(payload);
    };
    const roomId = normalizeRoomId(roomIdRaw);
    if (!roomId) {
      reply({ error: 'Некорректный roomId' });
      return;
    }
    logger.info(`leave_room from ${socket.id} in ${roomId}`);
    withRoomLock(roomId, () => {
      const game = runtime.games.get(roomId);
      const isRed = !!game && game.players.red === socket.id;
      const isBlack = !!game && game.players.black === socket.id;

      // Это не игрок данной комнаты — возможно, зритель или старый сокет,
      // заменённый после реконнекта. В любом случае выходим из Socket.IO-комнаты.
      if (!game || (!isRed && !isBlack)) {
        const data = socketData(socket);
        socket.leave(roomId);
        if (data.spectatingRoom === roomId) {
          data.isSpectator = false;
          data.spectatingRoom = null;
          logger.info(`Spectator ${socket.id} left room ${roomId}`);
        }
        reply({ success: true, reserved: false });
        return;
      }

      clearDisconnectTimer(roomId, socket.id);

      const leaveSocketRoom = () => {
        socket.leave(roomId);
        const leaveData = socketData(socket);
        if (leaveData.spectatingRoom === roomId) {
          leaveData.isSpectator = false;
          leaveData.spectatingRoom = null;
        }
      };

      // Второй игрок уже вышел (его слот в резерве), теперь уходит и оставшийся —
      // возвращаться некому, поэтому закрываем комнату.
      if (game.reservedSlot) {
        leaveSocketRoom();
        notifySpectatorsRoomClosed(io, roomId, 'Игроки покинули комнату');
        finalizeRoom(roomId, game);
        logger.info(`Room ${roomId} deleted (both players left)`);
        reply({ success: true, reserved: false });
        return;
      }

      const leavingColor: 'red' | 'black' = isRed ? 'red' : 'black';
      const otherColor: 'red' | 'black' = isRed ? 'black' : 'red';
      const otherSocketId = otherColor === 'red' ? game.players.red : game.players.black;

      // Активная партия или незавершённая серия: сохраняем слот, счёт и токен,
      // чтобы игрок успел вернуться, а оставшийся после таймаута получил выбор.
      if (
        isActiveMatchForLeave(game) &&
        otherSocketId &&
        isSocketOnline(io, otherSocketId)
      ) {
        removePlayerVotes(game, socket.id);
        if (isRed) {
          game.players.red = undefined;
          game.hostSocketId = null;
        } else {
          game.players.black = undefined;
          game.guestSocketId = null;
        }
        leaveSocketRoom();

        game.reservePlayer(leavingColor, leaveGraceMs);
        scheduleLeaveExpiry(io, roomId, game, leaveGraceMs);
        saveGame(roomId, game);
        sendPersonalGameState(io, game);
        sendSpectatorGameState(io, game);
        logger.info(
          `Room ${roomId}: ${leavingColor} player left, slot reserved for ${leaveGraceMs}ms`,
        );
        reply({
          success: true,
          reserved: true,
          graceMs: leaveGraceMs,
          graceEndsAt: game.reservedUntil,
          serverNow: Date.now(),
        });
        return;
      }

      // Обычный выход (ожидание соперника, завершённая одиночная игра/серия):
      // освобождаем слот и пересоздаём комнату ожидания.
      if (isRed) {
        game.players.red = undefined;
        game.hostSocketId = null;
      } else {
        game.players.black = undefined;
        game.guestSocketId = null;
      }
      leaveSocketRoom();

      if (!game.players.red && !game.players.black) {
        notifySpectatorsRoomClosed(io, roomId, 'Игроки покинули комнату');
        finalizeRoom(roomId, game);
        logger.info(`Room ${roomId} deleted (empty)`);
        reply({ success: true, reserved: false });
        return;
      }

      const remainingSocketId = (game.players.red || game.players.black)!;
      if (!isSocketOnline(io, remainingSocketId)) {
        // Оставшийся слот принадлежит уже отключённому игроку —
        // не создаём фантомную комнату, а освобождаем её.
        notifySpectatorsRoomClosed(io, roomId, 'Игроки покинули комнату');
        finalizeRoom(roomId, game);
        logger.info(`Room ${roomId} deleted (remaining player offline)`);
        reply({ success: true, reserved: false });
        return;
      }

      const newGame = resetRoomForRemaining(
        io,
        roomId,
        game,
        remainingSocketId,
        'Один из игроков покинул игру',
      );
      if (newGame) {
        logger.info(`Room ${roomId} restarted after player left`);
      } else {
        notifySpectatorsRoomClosed(io, roomId, 'Игроки покинули комнату');
        finalizeRoom(roomId, game);
      }
      reply({ success: true, reserved: false });
    }).catch(err => {
      logger.error('leave_room error', err);
      reply({ error: 'Не удалось выйти из комнаты' });
    });
  });

  // --------------------------------------------------------
  // WAIT FOR OPPONENT AFTER LEAVE GRACE
  // --------------------------------------------------------
  socket.on('wait_for_opponent', (roomIdRaw: string, callback) => {
    if (!hasCallback(callback)) return;
    const roomId = normalizeRoomId(roomIdRaw);
    if (!roomId) {
      return callback({ error: 'Некорректный roomId' });
    }
    withRoomLock(roomId, () => {
      const game = runtime.games.get(roomId);
      if (!game) return callback({ error: 'Игра не найдена' });
      if (!game.reservedSlot || !game.leaveStatus) {
        return callback({ error: 'Соперник не покидал игру' });
      }
      const remainingColor = game.reservedSlot === 'red' ? 'black' : 'red';
      const remainingSocketId =
        remainingColor === 'red' ? game.players.red : game.players.black;
      if (!isPlayer(game, socket.id) || remainingSocketId !== socket.id) {
        return callback({ error: 'Только оставшийся игрок может выбрать ожидание' });
      }
      if (game.leaveStatus === 'grace') {
        return callback({ error: 'Подождите — соперник ещё может вернуться' });
      }
      if (game.leaveStatus !== 'waiting') {
        game.leaveStatus = 'waiting';
        saveGame(roomId, game);
        sendPersonalGameState(io, game);
        sendSpectatorGameState(io, game);
        logger.info(`Room ${roomId}: remaining player chose to wait`);
      }
      callback({ success: true });
    }).catch(err => {
      logger.error('wait_for_opponent error', err);
      callback({ error: 'Не удалось сохранить выбор' });
    });
  });

  // --------------------------------------------------------
  // CLAIM VICTORY AFTER OPPONENT LEFT
  // --------------------------------------------------------
  socket.on('claim_victory', (roomIdRaw: string, callback) => {
    if (!hasCallback(callback)) return;
    const roomId = normalizeRoomId(roomIdRaw);
    if (!roomId) {
      return callback({ error: 'Некорректный roomId' });
    }
    logger.info(`claim_victory from ${socket.id} in ${roomId}`);
    withRoomLock(roomId, () => {
      const game = runtime.games.get(roomId);
      if (!game) return callback({ error: 'Игра не найдена' });
      if (!game.reservedSlot || !game.leaveStatus) {
        return callback({ error: 'Соперник не покидал игру' });
      }
      if (game.leaveStatus === 'grace') {
        return callback({ error: 'Подождите — соперник ещё может вернуться' });
      }
      const remainingColor = game.reservedSlot === 'red' ? 'black' : 'red';
      const remainingSocketId =
        remainingColor === 'red' ? game.players.red : game.players.black;
      if (!isPlayer(game, socket.id) || remainingSocketId !== socket.id) {
        return callback({ error: 'Только оставшийся игрок может присудить победу' });
      }
      if (game.seriesWinner || game.status === 'waiting') {
        return callback({ error: 'Серия уже завершена' });
      }

      const remainingSlot: 'host' | 'guest' = remainingColor === 'red' ? 'host' : 'guest';
      const wasSingleGame = game.maxWins === 1;

      game.stopTimer();
      game.clearReservation();
      game.winner = remainingColor;
      if (wasSingleGame) {
        if (remainingSlot === 'host') {
          game.scores.host = Math.max(1, game.scores.host);
        } else {
          game.scores.guest = Math.max(1, game.scores.guest);
        }
        game.seriesWinner = null;
        game.roundFinished = true;
      } else {
        if (remainingSlot === 'host') {
          game.scores.host = game.maxWins;
        } else {
          game.scores.guest = game.maxWins;
        }
        game.seriesWinner = remainingSlot;
        game.roundFinished = false;
      }
      game.status = 'finished';
      game.roundResultHandled = true;

      const gameOverData = buildGameOverData(game, remainingColor);
      saveGameResult({
        roomId,
        gameId: game.gameId,
        winner: remainingSlot,
        players: { host: game.hostPlayerId, guest: game.guestPlayerId },
        nicks: { host: game.nickRed, guest: game.nickBlack },
        timestamp: Date.now(),
        maxWins: game.maxWins,
      }).catch(err => logger.error('saveGameResult failed', err));

      socket.emit('game_over', gameOverData);
      const newGame = resetRoomForRemaining(
        io,
        roomId,
        game,
        socket.id,
        'Серия завершена — ожидание нового соперника',
      );
      if (!newGame) {
        notifySpectatorsRoomClosed(io, roomId, 'Игроки покинули комнату');
        finalizeRoom(roomId, game);
        return callback({ error: 'Не удалось подготовить комнату' });
      }
      logger.info(
        `Room ${roomId}: victory awarded to ${remainingSlot} after opponent left`,
      );
      callback({
        success: true,
        awarded: true,
        seriesWinner: wasSingleGame ? null : remainingSlot,
      });
    }).catch(err => {
      logger.error('claim_victory error', err);
      callback({ error: 'Не удалось присудить победу' });
    });
  });

  // --------------------------------------------------------
  // LIST ROOMS
  // --------------------------------------------------------
  socket.on('list_rooms', (callback) => {
    if (!hasCallback(callback)) return;
    const rooms: Array<{
      roomId: string;
      players: string;
      status: string;
      nickRed: string;
      nickBlack: string;
      isActive: boolean;
      canJoin: boolean;
      canSpectate: boolean;
    }> = [];
    for (const [roomId, game] of runtime.games.entries()) {
      // Не мутируем состояние игры: отключённый игрок может переподключиться
      // в течение grace-периода, а слот должен оставаться за ним.
      const redOnline = isSocketOnline(io, game.players.red);
      const blackOnline = isSocketOnline(io, game.players.black);
      const onlineCount = (redOnline ? 1 : 0) + (blackOnline ? 1 : 0);

      // В список попадают только комнаты, в которые можно войти
      // (ожидание свободного слота) или за которыми можно наблюдать
      // (активная партия, где оба игрока в сети). Комнаты с отключившимся
      // или вышедшим игроком не показываем как «Полная» без действий.
      const canJoin =
        game.status === 'waiting' && onlineCount > 0 && onlineCount < 2;
      const canSpectate =
        !game.isPrivate && game.status === 'playing' && redOnline && blackOnline;

      if (!game.isPrivate && !game.reservedSlot && (canJoin || canSpectate)) {
        rooms.push({
          roomId,
          players: `${onlineCount}/2`,
          status: game.status,
          nickRed: redOnline ? game.nickRed : 'ожидание',
          nickBlack: blackOnline ? game.nickBlack : 'ожидание',
          isActive: canSpectate,
          canJoin,
          canSpectate,
        });
      }
    }
    logger.info(`Returning ${rooms.length} public rooms`);
    callback(rooms);
  });

  // --------------------------------------------------------
  // DISCONNECT
  // --------------------------------------------------------
  socket.on('disconnect', () => {
    logger.info(`User disconnected: ${socket.id}`);
    cleanupRateLimits(socket.id);

    // Сбрасываем spectator-флаги, но не выходим из обработки игровых комнат:
    // сокет может быть игроком в одной комнате и зрителем в другой.
    const disconnectedData = socketData(socket);
    disconnectedData.disconnected = true;
    const spectatingRoom = disconnectedData.spectatingRoom;
    if (disconnectedData.isSpectator && spectatingRoom) {
      socket.leave(spectatingRoom);
    }
    disconnectedData.isSpectator = false;
    disconnectedData.spectatingRoom = null;

    for (const [roomId, game] of runtime.games.entries()) {
      if (game.players.red === socket.id || game.players.black === socket.id) {
        const otherSocketId = game.players.red === socket.id ? game.players.black : game.players.red;
        if (otherSocketId) {
          const otherSocket = io.sockets.sockets.get(otherSocketId);
          otherSocket?.emit('opponent_typing', false);
        }

        // Часы хода замирают на время grace-периода: иначе ход может
        // сгореть/смениться, пока игрок переподключается.
        if (game.status === 'playing') {
          game.pauseTimer();
        }

        const otherConnected = isSocketOnline(io, otherSocketId);
        // Если партия уже завершена и второй игрок тоже не в сети,
        // комнату можно освобождать (реванш уже некому запросить).
        if (game.status === 'finished' && !otherConnected && !game.reservedSlot) {
          notifySpectatorsRoomClosed(io, roomId, 'Игроки покинули комнату');
          finalizeRoom(roomId, game);
          continue;
        }

        // Сначала взводим таймер и дедлайн, чтобы в отправленном состоянии
        // уже был opponentGraceEndsAt для обратного отсчёта.
        scheduleDisconnectTimer(io, roomId, socket.id, disconnectGraceMs, game);
        sendPersonalGameState(io, game);
        sendSpectatorGameState(io, game);
      }
    }
  });
}
