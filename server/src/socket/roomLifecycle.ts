import { Server } from 'socket.io';
import { Game } from '../game/Game';
import { initBoard } from '../game/Board';
import { saveGame, deleteGame } from '../redis';
import { saveGameResult } from '../stats';
import { logger } from '../logger';
import { runtime } from './state';
import {
  areBothPlayersOnline,
  decrementUserRoomCount,
  incrementUserRoomCount,
  isSocketOnline,
  removePlayerVotes,
  withRoomLock,
} from './helpers';
import {
  getClientGameState,
  notifySpectatorsRoomClosed,
  sendPersonalGameOver,
  sendPersonalGameState,
  sendSpectatorGameState,
} from './gameView';

export function clearAllDisconnectTimers(): void {
  for (const timer of runtime.disconnectTimers.values()) {
    clearTimeout(timer);
  }
  runtime.disconnectTimers.clear();
  runtime.disconnectDeadlines.clear();
  for (const timer of runtime.leaveTimers.values()) {
    clearTimeout(timer);
  }
  runtime.leaveTimers.clear();
}

export function getActiveGamesCount(): number {
  return runtime.games ? runtime.games.size : 0;
}

export function getAllActiveGames(): Map<string, Game> {
  return runtime.games || new Map();
}

export function attachRoomTimer(io: Server, roomId: string, game: Game): void {
  game.setOnTimerExpired(() => {
    if (runtime.games.get(roomId) !== game) return;
    withRoomLock(roomId, () => {
      if (runtime.games.get(roomId) !== game || game.status !== 'playing') return;
      if (game.isTimerPaused() || !areBothPlayersOnline(io, game)) {
        game.pauseTimer();
        return;
      }
      // Старый timeout мог сработать уже после перезапуска таймера новым
      // ходом/после реконнекта — не завершаем актуальный ход по устаревшему.
      const deadline = game.turnStartedAt + game.turnDuration;
      if (Date.now() + 25 < deadline) return;
      onTurnExpired(io, roomId, game);
    }).catch(err => logger.error(`Timer handler failed for ${roomId}:`, err));
  });
}

export function clearDisconnectTimer(roomId: string, socketId: string | null | undefined): void {
  if (!socketId) return;
  const key = `${roomId}_${socketId}`;
  const timer = runtime.disconnectTimers.get(key);
  if (timer) {
    clearTimeout(timer);
    runtime.disconnectTimers.delete(key);
  }
  runtime.disconnectDeadlines.delete(key);
}

export function clearLeaveTimer(roomId: string): void {
  const timer = runtime.leaveTimers.get(roomId);
  if (timer) {
    clearTimeout(timer);
    runtime.leaveTimers.delete(roomId);
  }
}

export function cleanupRoomTimers(roomId: string): void {
  const prefix = roomId + '_';
  for (const [key, timer] of runtime.disconnectTimers.entries()) {
    if (key.startsWith(prefix)) {
      clearTimeout(timer);
      runtime.disconnectTimers.delete(key);
    }
  }
  for (const key of runtime.disconnectDeadlines.keys()) {
    if (key.startsWith(prefix)) runtime.disconnectDeadlines.delete(key);
  }
  clearLeaveTimer(roomId);
}

export function finalizeRoom(roomId: string, game: Game): void {
  game.stopTimer();

  // Если комнату уже заменила новая игра (рестарт после выхода игрока),
  // не трогаем ресурсы актуальной комнаты и не списываем лимит дважды.
  if (runtime.games.get(roomId) !== game) return;

  decrementUserRoomCount(game.creatorPlayerId);
  cleanupRoomTimers(roomId);
  runtime.chatMessages.delete(roomId);
  runtime.games.delete(roomId);
  deleteGame(roomId);
}

/** Идёт ли сейчас партия или незавершённая серия. */
export function isActiveMatchForLeave(game: Game): boolean {
  if (game.status === 'playing') return true;
  return game.status === 'finished' && game.maxWins > 1 && !game.seriesWinner;
}

export function scheduleLeaveExpiry(io: Server, roomId: string, game: Game, delayMs: number): void {
  clearLeaveTimer(roomId);
  const timer = setTimeout(() => {
    runtime.leaveTimers.delete(roomId);
    withRoomLock(roomId, () => {
      const current = runtime.games.get(roomId);
      if (current !== game) return;
      if (!game.reservedSlot || game.leaveStatus !== 'grace') return;

      game.leaveStatus = 'choice';
      saveGame(roomId, game);
      sendPersonalGameState(io, game);
      sendSpectatorGameState(io, game);
      logger.info(`Room ${roomId}: leave grace expired, waiting for player's decision`);
    }).catch(err => logger.error(`Leave grace expiry failed for ${roomId}:`, err));
  }, Math.max(0, delayMs));
  runtime.leaveTimers.set(roomId, timer);
}

/**
 * После истечения grace-периода отключившегося соперника в незавершённой серии
 * резервирует его слот и предлагает оставшемуся игроку выбор: ждать возвращения
 * или присудить победу и дождаться нового противника.
 */
function offerLeaveChoice(
  io: Server,
  roomId: string,
  game: Game,
  leavingColor: 'red' | 'black',
  remainingSocketId: string,
): void {
  const leavingSocketId = leavingColor === 'red' ? game.players.red : game.players.black;
  removePlayerVotes(game, leavingSocketId);
  if (leavingColor === 'red') {
    game.players.red = undefined;
    game.hostSocketId = null;
  } else {
    game.players.black = undefined;
    game.guestSocketId = null;
  }

  clearLeaveTimer(roomId);
  game.reservePlayer(leavingColor, 0);
  game.leaveStatus = 'choice';
  saveGame(roomId, game);
  sendPersonalGameState(io, game);
  sendSpectatorGameState(io, game);

  const remainingSocket = io.sockets.sockets.get(remainingSocketId);
  remainingSocket?.emit('opponent_typing', false);
  logger.info(`Room ${roomId}: opponent disconnected, waiting for player's decision`);
}

/**
 * Обрабатывает истечение grace-периода после дисконнекта игрока.
 * В серии до 3/5 побед отключившийся получает авто-поражение текущей партии,
 * а оставшийся игрок — выбор (ждать или присудить победу), как и при выходе.
 */
function handleDisconnectGraceExpired(
  io: Server,
  roomId: string,
  game: Game,
  disconnectedSocketId: string,
): void {
  const disconnectedColor: 'red' | 'black' =
    game.players.red === disconnectedSocketId ? 'red' : 'black';
  const remainingColor = disconnectedColor === 'red' ? 'black' : 'red';
  const remainingSocketId =
    remainingColor === 'red' ? game.players.red : game.players.black;
  const remainingOnline = isSocketOnline(io, remainingSocketId);

  // Если оставшийся игрок тоже не в сети (закрыл вкладку/потерял связь),
  // комнату закрываем без присуждения победы и записи результата.
  if (!remainingOnline) {
    notifySpectatorsRoomClosed(io, roomId, 'Игроки покинули комнату');
    finalizeRoom(roomId, game);
    return;
  }

  if (game.status === 'playing') {
    // Соперник уже вышел и его слот в резерве — возвращаться/присуждать победу некому.
    if (game.reservedSlot) {
      notifySpectatorsRoomClosed(io, roomId, 'Игроки покинули комнату');
      finalizeRoom(roomId, game);
      return;
    }
    game.winner = remainingColor;
    game.handleGameOver();
    logger.info(`Room ${roomId}: auto-forfeit, winner: ${remainingColor}`);
    handleGameFinished(io, roomId, game);
  }

  if (runtime.games.get(roomId) !== game) return;

  if (game.status !== 'finished') return;

  // Серия уже выиграна (в том числе авто-поражением) или одиночная игра
  // завершена — сразу готовим комнату к приходу нового соперника.
  if (game.maxWins === 1 || game.seriesWinner) {
    const newGame = resetRoomForRemaining(
      io,
      roomId,
      game,
      remainingSocketId!,
      'Соперник не вернулся — ожидание нового противника',
    );
    if (!newGame) {
      notifySpectatorsRoomClosed(io, roomId, 'Игроки покинули комнату');
      finalizeRoom(roomId, game);
    }
    return;
  }

  // Незавершённая серия: даём оставшемуся выбор, как при явном выходе.
  offerLeaveChoice(io, roomId, game, disconnectedColor, remainingSocketId!);
}

/**
 * Пересоздаёт комнату в статусе ожидания нового соперника, сохраняя слот,
 * цвет, токен и настройки оставшегося игрока.
 */
export function resetRoomForRemaining(
  io: Server,
  roomId: string,
  oldGame: Game,
  remainingSocketId: string,
  spectatorReason: string,
): Game | null {
  const remainingSocket = io.sockets.sockets.get(remainingSocketId);
  if (!remainingSocket) return null;

  const isRemainingRed = oldGame.players.red === remainingSocketId;
  const remainingPlayerId = isRemainingRed ? oldGame.hostPlayerId : oldGame.guestPlayerId;
  const remainingToken = isRemainingRed ? oldGame.hostToken : oldGame.guestToken;
  const maxWins = oldGame.maxWins;
  const turnDuration = oldGame.turnDuration;
  const hostSkin = oldGame.hostSkin;
  const guestSkin = oldGame.guestSkin;
  const nickRed = oldGame.nickRed;
  const nickBlack = oldGame.nickBlack;
  const hostPlayerId = oldGame.hostPlayerId;
  const guestPlayerId = oldGame.guestPlayerId;
  const creatorPlayerId = oldGame.creatorPlayerId;
  const wasPrivate = oldGame.isPrivate;

  oldGame.stopTimer();
  cleanupRoomTimers(roomId);
  notifySpectatorsRoomClosed(io, roomId, spectatorReason);
  remainingSocket.emit('opponent_typing', false);
  runtime.chatMessages.delete(roomId);

  // Переносим владение комнатой на оставшегося игрока,
  // чтобы лимит комнат не «тёк» и списывался с корректного игрока.
  let newCreatorPlayerId = creatorPlayerId;
  if (creatorPlayerId !== remainingPlayerId) {
    if (creatorPlayerId) decrementUserRoomCount(creatorPlayerId);
    newCreatorPlayerId = remainingPlayerId || '';
    if (newCreatorPlayerId) incrementUserRoomCount(newCreatorPlayerId);
  }

  const newGame = new Game(maxWins, turnDuration);
  newGame.roomId = roomId;
  newGame.isPrivate = wasPrivate;
  newGame.creatorPlayerId = newCreatorPlayerId;
  newGame.hostSkin = hostSkin;
  newGame.guestSkin = guestSkin;

  if (isRemainingRed) {
    newGame.players.red = remainingSocketId;
    newGame.hostSocketId = remainingSocketId;
    newGame.nickRed = nickRed;
    newGame.hostPlayerId = hostPlayerId;
    newGame.nickBlack = 'Ожидание...';
    newGame.guestPlayerId = '';
    newGame.guestSkin = 'sakura';
    // Сохраняем токен оставшегося игрока для переподключения.
    newGame.hostToken = remainingToken;
    newGame.guestToken = null;
  } else {
    newGame.players.black = remainingSocketId;
    newGame.guestSocketId = remainingSocketId;
    newGame.nickBlack = nickBlack;
    newGame.guestPlayerId = guestPlayerId;
    newGame.nickRed = 'Ожидание...';
    newGame.hostPlayerId = '';
    newGame.hostSkin = 'sakura';
    newGame.hostToken = null;
    newGame.guestToken = remainingToken;
  }

  newGame.status = 'waiting';
  newGame.currentPlayer = 'red';
  newGame.turnStartedAt = Date.now();
  newGame.turnDuration = turnDuration;
  newGame.scores = { host: 0, guest: 0 };
  newGame.roundFinished = false;
  newGame.seriesWinner = null;
  newGame.lastMove = null;
  newGame.lastPickedTile = null;
  newGame.board = initBoard();

  attachRoomTimer(io, roomId, newGame);
  runtime.games.set(roomId, newGame);
  saveGame(roomId, newGame);

  remainingSocket.emit('game_state', getClientGameState(newGame, remainingSocketId, io));
  return newGame;
}

export function handleGameFinished(io: Server, roomId: string, game: Game): void {
  if (runtime.games.get(roomId) !== game) return;
  if (game.roundResultHandled) return;
  game.roundResultHandled = true;

  sendPersonalGameState(io, game);
  sendSpectatorGameState(io, game);
  sendPersonalGameOver(io, game);

  if (game.seriesWinner || game.maxWins === 1) {
    const winner: 'host' | 'guest' | 'draw' = game.seriesWinner
      ? game.seriesWinner
      : game.winner === 'draw'
        ? 'draw'
        : game.winner === 'red'
          ? 'host'
          : 'guest';

    saveGameResult({
      roomId,
      gameId: game.gameId,
      winner,
      players: { host: game.hostPlayerId, guest: game.guestPlayerId },
      nicks: { host: game.nickRed, guest: game.nickBlack },
      timestamp: Date.now(),
      maxWins: game.maxWins,
    }).catch(err => logger.error('saveGameResult failed', err));
  }

  // Комнату оставляем в памяти для реванша (одиночная игра) или
  // новой серии (до 3/5 побед). Она очистится при выходе игроков.
  saveGame(roomId, game);
}

export function onTurnExpired(io: Server, roomId: string, game: Game): void {
  if (runtime.games.get(roomId) !== game || game.status !== 'playing') return;
  logger.info(`Timer expired in room ${roomId}`);
  game.skipTurn();
  if (game.winner) {
    handleGameFinished(io, roomId, game);
  } else {
    sendPersonalGameState(io, game);
    sendSpectatorGameState(io, game);
    saveGame(roomId, game);
  }
}

export function scheduleDisconnectTimer(
  io: Server,
  roomId: string,
  socketId: string,
  graceMs: number,
  scheduledGame?: Game,
): void {
  const timerKey = `${roomId}_${socketId}`;
  const existing = runtime.disconnectTimers.get(timerKey);
  if (existing) {
    clearTimeout(existing);
    runtime.disconnectTimers.delete(timerKey);
  }

  const timer = setTimeout(() => {
    runtime.disconnectTimers.delete(timerKey);
    runtime.disconnectDeadlines.delete(timerKey);
    withRoomLock(roomId, () => {
      const currentGame = runtime.games.get(roomId);
      if (!currentGame) return;
      if (scheduledGame && currentGame !== scheduledGame) return;

      const isStillPlayer =
        currentGame.players.red === socketId || currentGame.players.black === socketId;
      if (!isStillPlayer) return;
      // Игрок уже успел переподключиться на этот же сокет — таймер устарел.
      if (isSocketOnline(io, socketId)) return;

      handleDisconnectGraceExpired(io, roomId, currentGame, socketId);
    }).catch(err => logger.error(`Auto-forfeit failed for ${roomId}:`, err));
  }, Math.max(0, graceMs));
  runtime.disconnectDeadlines.set(timerKey, Date.now() + Math.max(0, graceMs));
  runtime.disconnectTimers.set(timerKey, timer);
}
