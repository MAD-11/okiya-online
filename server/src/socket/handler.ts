import { Server, Socket } from 'socket.io';
import { Game } from '../game/Game';
import { saveGame, deleteGame, chatPublisher, chatSubscriber } from '../redis';
import {
  saveGameResult,
  getPlayerStats,
  recordPuzzleSolved,
  storeActivePuzzle,
  peekActivePuzzle,
  consumeActivePuzzle,
  getLeaderboard,
  recordDailyPuzzleSolved,
  getDailyProgress,
  getUtcDate,
  rememberPlayerNick,
  LeaderboardMode,
} from '../stats';
import { logger } from '../logger';
import crypto from 'crypto';
import { Mutex } from 'async-mutex';
import { z } from 'zod';
import { initBoard, checkWin } from '../game/Board';
import { generatePuzzle } from '../puzzle/generator';
import { getOrCreateDailyPuzzle } from '../puzzle/daily';
import { PuzzleDifficulty } from '../puzzle/types';
import { saveReplayMeta, saveReplayMove, getReplay } from '../replay';
import { analyzeGame } from '../analysis/analyzer';
import { getCachedAnalysis, cacheAnalysis } from '../redis';
import { isValidForColor, canWinNextMove } from '../game/evaluate';

// ============================================================
// CONSTANTS
// ============================================================
const MAX_ROOMS_PER_USER = 3;
const MAX_SPECTATORS_PER_ROOM = 10;
const DEFAULT_DISCONNECT_GRACE_MS = 20_000;
const DEFAULT_LEAVE_GRACE_MS = 20_000;
const DEFAULT_TURN_DURATION_MS = 30_000;
const ROOM_CODE_RE = /^[A-Z0-9]{4}$/;

export interface SocketSetupOptions {
  disconnectGraceMs?: number;
  leaveGraceMs?: number;
  turnDurationMs?: number;
}

// Rate limits
const MOVE_LIMIT_MS = 1000;
const CHAT_LIMIT_COUNT = 5;
const CHAT_LIMIT_WINDOW_MS = 10_000;
// Analyze limits
const ANALYZE_LIMIT_COUNT = 3;
const ANALYZE_LIMIT_WINDOW_MS = 60_000;

// ============================================================
// VALIDATION SCHEMAS
// ============================================================
const MoveSchema = z.object({
  roomId: z.string().length(4).regex(/^[A-Z0-9]+$/),
  row: z.number().int().min(0).max(3),
  col: z.number().int().min(0).max(3),
});

const JoinRoomSchema = z.object({
  roomId: z.string().length(4).regex(/^[A-Z0-9]+$/),
  playerId: z.string().min(1).max(128),
  nick: z.string().max(12),
  skin: z.string().max(32).optional(),
});

// ============================================================
// STATE (in-memory)
// ============================================================
let games: Map<string, Game>;
const disconnectTimers: Map<string, NodeJS.Timeout> = new Map();
// Дедлайны grace-периода отключившихся игроков (для отображения отсчёта клиенту).
const disconnectDeadlines: Map<string, number> = new Map();
const leaveTimers: Map<string, NodeJS.Timeout> = new Map();
const chatMessages: Map<string, { sender: string; text: string; timestamp: number }[]> = new Map();
const roomMutexes = new Map<string, Mutex>();
const userRoomCount = new Map<string, number>();
const moveRateLimits = new Map<string, number[]>();
const chatRateLimits = new Map<string, number[]>();
const analyzeRateLimits = new Map<string, number[]>();

// Дополнительные лимиты на тяжёлые/неигровые запросы к Redis.
type ActionRate = 'profile' | 'puzzleRequest' | 'puzzleSolved' | 'leaderboard' | 'replayGet';
const ACTION_RATE_RULES: Record<ActionRate, { windowMs: number; max: number }> = {
  profile: { windowMs: 60_000, max: 30 },
  puzzleRequest: { windowMs: 60_000, max: 20 },
  puzzleSolved: { windowMs: 60_000, max: 30 },
  leaderboard: { windowMs: 60_000, max: 30 },
  replayGet: { windowMs: 60_000, max: 20 },
};
const actionRateLimits: Record<ActionRate, Map<string, number[]>> = {
  profile: new Map(),
  puzzleRequest: new Map(),
  puzzleSolved: new Map(),
  leaderboard: new Map(),
  replayGet: new Map(),
};

// ============================================================
// EXPORTS FOR INDEX.TS
// ============================================================
export function clearAllDisconnectTimers(): void {
  for (const timer of disconnectTimers.values()) {
    clearTimeout(timer);
  }
  disconnectTimers.clear();
  disconnectDeadlines.clear();
  for (const timer of leaveTimers.values()) {
    clearTimeout(timer);
  }
  leaveTimers.clear();
}

export function getActiveGamesCount(): number {
  return games ? games.size : 0;
}

export function getAllActiveGames(): Map<string, Game> {
  return games || new Map();
}

// ============================================================
// RATE LIMITING
// ============================================================
function checkMoveRate(socketId: string): boolean {
  const now = Date.now();
  const ts = moveRateLimits.get(socketId) || [];
  const recent = ts.filter(t => now - t < MOVE_LIMIT_MS);
  if (recent.length > 0) return false;
  recent.push(now);
  moveRateLimits.set(socketId, recent);
  return true;
}

function checkChatRate(socketId: string): boolean {
  const now = Date.now();
  const ts = chatRateLimits.get(socketId) || [];
  const recent = ts.filter(t => now - t < CHAT_LIMIT_WINDOW_MS);
  if (recent.length >= CHAT_LIMIT_COUNT) return false;
  recent.push(now);
  chatRateLimits.set(socketId, recent);
  return true;
}

function checkAnalyzeRate(socketId: string): boolean {
  const now = Date.now();
  const ts = analyzeRateLimits.get(socketId) || [];
  const recent = ts.filter(t => now - t < ANALYZE_LIMIT_WINDOW_MS);
  if (recent.length >= ANALYZE_LIMIT_COUNT) return false;
  recent.push(now);
  analyzeRateLimits.set(socketId, recent);
  return true;
}

function checkActionRate(socketId: string, action: ActionRate): boolean {
  const { windowMs, max } = ACTION_RATE_RULES[action];
  const store = actionRateLimits[action];
  const now = Date.now();
  const ts = store.get(socketId) || [];
  const recent = ts.filter(t => now - t < windowMs);
  if (recent.length >= max) return false;
  recent.push(now);
  store.set(socketId, recent);
  return true;
}

function cleanupRateLimits(socketId: string): void {
  moveRateLimits.delete(socketId);
  chatRateLimits.delete(socketId);
  analyzeRateLimits.delete(socketId);
  for (const store of Object.values(actionRateLimits)) {
    store.delete(socketId);
  }
}

// ============================================================
// HELPERS
// ============================================================
interface RoomSocketData {
  isSpectator?: boolean;
  spectatingRoom?: string | null;
  disconnected?: boolean;
}

function socketData(socket: Socket): RoomSocketData {
  return socket.data as RoomSocketData;
}

function sanitize(str: unknown): string {
  return String(str ?? '').replace(/[<>]/g, '').slice(0, 200);
}

function hasCallback(callback: unknown): callback is (...args: unknown[]) => void {
  return typeof callback === 'function';
}

function normalizeRoomId(roomId: unknown): string | null {
  if (typeof roomId !== 'string') return null;
  const normalized = roomId.trim().toUpperCase();
  return ROOM_CODE_RE.test(normalized) ? normalized : null;
}

function isSocketOnline(io: Server, socketId: string | null | undefined): boolean {
  if (!socketId) return false;
  const socket = io.sockets.sockets.get(socketId);
  return (
    !!socket &&
    socket.connected !== false &&
    socketData(socket).disconnected !== true
  );
}

function areBothPlayersOnline(io: Server, game: Game): boolean {
  return isSocketOnline(io, game.players.red) && isSocketOnline(io, game.players.black);
}

/**
 * Часы хода идут только когда оба игрока в сети. При отключении/подключении
 * игрока состояние таймера синхронизируется, чтобы ход не сгорел за время
 * grace-периода и не потерял оставшееся время.
 */
function syncRoomTimer(io: Server, game: Game): void {
  if (game.status !== 'playing') return;
  if (areBothPlayersOnline(io, game)) {
    game.resumeTimer();
  } else {
    game.pauseTimer();
  }
}

function getRoomMutex(roomId: string): Mutex {
  if (!roomMutexes.has(roomId)) {
    roomMutexes.set(roomId, new Mutex());
  }
  return roomMutexes.get(roomId)!;
}

async function withRoomLock<T>(roomId: string, fn: () => T | Promise<T>): Promise<T> {
  const mutex = getRoomMutex(roomId);
  const release = await mutex.acquire();
  try {
    return await fn();
  } finally {
    release();
  }
}

function attachRoomTimer(io: Server, roomId: string, game: Game): void {
  game.setOnTimerExpired(() => {
    if (games.get(roomId) !== game) return;
    withRoomLock(roomId, () => {
      if (games.get(roomId) !== game || game.status !== 'playing') return;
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

function incrementUserRoomCount(playerId: string): void {
  if (!playerId) return;
  userRoomCount.set(playerId, (userRoomCount.get(playerId) || 0) + 1);
}

function decrementUserRoomCount(playerId: string): void {
  if (!playerId) return;
  const count = userRoomCount.get(playerId) || 0;
  if (count > 0) userRoomCount.set(playerId, count - 1);
  if (count <= 1) userRoomCount.delete(playerId);
}

function generateRoomCode(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  for (let attempt = 0; attempt < 100; attempt++) {
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += alphabet[crypto.randomInt(alphabet.length)];
    }
    if (!games || !games.has(code)) return code;
  }
  // Практически недостижимо, но гарантируем уникальность
  return crypto.randomBytes(3).toString('hex').toUpperCase().slice(0, 4);
}

function generatePlayerToken(): string {
  return crypto.randomBytes(8).toString('hex');
}

function clearDisconnectTimer(roomId: string, socketId: string | null | undefined): void {
  if (!socketId) return;
  const key = `${roomId}_${socketId}`;
  const timer = disconnectTimers.get(key);
  if (timer) {
    clearTimeout(timer);
    disconnectTimers.delete(key);
  }
  disconnectDeadlines.delete(key);
}

function clearLeaveTimer(roomId: string): void {
  const timer = leaveTimers.get(roomId);
  if (timer) {
    clearTimeout(timer);
    leaveTimers.delete(roomId);
  }
}

function cleanupRoomTimers(roomId: string): void {
  const prefix = roomId + '_';
  for (const [key, timer] of disconnectTimers.entries()) {
    if (key.startsWith(prefix)) {
      clearTimeout(timer);
      disconnectTimers.delete(key);
    }
  }
  for (const key of disconnectDeadlines.keys()) {
    if (key.startsWith(prefix)) disconnectDeadlines.delete(key);
  }
  clearLeaveTimer(roomId);
}

function isPlayer(game: Game, socketId: string): boolean {
  return game.players.red === socketId || game.players.black === socketId;
}

function removePlayerVotes(game: Game, socketId: string | null | undefined): void {
  if (!socketId) return;
  game.restartVotes.delete(socketId);
  game.resetVotes.delete(socketId);
}

function finalizeRoom(roomId: string, game: Game): void {
  game.stopTimer();

  // Если комнату уже заменила новая игра (рестарт после выхода игрока),
  // не трогаем ресурсы актуальной комнаты и не списываем лимит дважды.
  if (games.get(roomId) !== game) return;

  decrementUserRoomCount(game.creatorPlayerId);
  cleanupRoomTimers(roomId);
  chatMessages.delete(roomId);
  games.delete(roomId);
  deleteGame(roomId);
}

/** Идёт ли сейчас партия или незавершённая серия. */
function isActiveMatchForLeave(game: Game): boolean {
  if (game.status === 'playing') return true;
  return game.status === 'finished' && game.maxWins > 1 && !game.seriesWinner;
}

function scheduleLeaveExpiry(io: Server, roomId: string, game: Game, delayMs: number): void {
  clearLeaveTimer(roomId);
  const timer = setTimeout(() => {
    leaveTimers.delete(roomId);
    withRoomLock(roomId, () => {
      const current = games.get(roomId);
      if (current !== game) return;
      if (!game.reservedSlot || game.leaveStatus !== 'grace') return;

      game.leaveStatus = 'choice';
      saveGame(roomId, game);
      sendPersonalGameState(io, game);
      sendSpectatorGameState(io, game);
      logger.info(`Room ${roomId}: leave grace expired, waiting for player's decision`);
    }).catch(err => logger.error(`Leave grace expiry failed for ${roomId}:`, err));
  }, Math.max(0, delayMs));
  leaveTimers.set(roomId, timer);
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

  if (games.get(roomId) !== game) return;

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
function resetRoomForRemaining(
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
  chatMessages.delete(roomId);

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
  games.set(roomId, newGame);
  saveGame(roomId, newGame);

  remainingSocket.emit('game_state', getClientGameState(newGame, remainingSocketId, io));
  return newGame;
}

function handleGameFinished(io: Server, roomId: string, game: Game): void {
  if (games.get(roomId) !== game) return;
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

function onTurnExpired(io: Server, roomId: string, game: Game): void {
  if (games.get(roomId) !== game || game.status !== 'playing') return;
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

function scheduleDisconnectTimer(
  io: Server,
  roomId: string,
  socketId: string,
  graceMs: number,
  scheduledGame?: Game,
): void {
  const timerKey = `${roomId}_${socketId}`;
  const existing = disconnectTimers.get(timerKey);
  if (existing) {
    clearTimeout(existing);
    disconnectTimers.delete(timerKey);
  }

  const timer = setTimeout(() => {
    disconnectTimers.delete(timerKey);
    disconnectDeadlines.delete(timerKey);
    withRoomLock(roomId, () => {
      const currentGame = games.get(roomId);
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
  disconnectDeadlines.set(timerKey, Date.now() + Math.max(0, graceMs));
  disconnectTimers.set(timerKey, timer);
}

function countSpectators(io: Server, roomId: string): number {
  const room = io.sockets.adapter.rooms.get(roomId);
  if (!room) return 0;
  let count = 0;
  for (const socketId of room) {
    const s = io.sockets.sockets.get(socketId);
    const data = s ? socketData(s) : null;
    if (data?.isSpectator && data.spectatingRoom === roomId) count++;
  }
  return count;
}

function getClientGameState(game: Game, playerSocketId?: string, io?: Server) {
  const isHost = playerSocketId === game.hostSocketId;
  const myScore = isHost ? game.scores.host : game.scores.guest;
  const opponentScore = isHost ? game.scores.guest : game.scores.host;

  const myColor: 'red' | 'black' | null = playerSocketId
    ? game.players.red === playerSocketId
      ? 'red'
      : game.players.black === playerSocketId
        ? 'black'
        : null
    : null;
  const opponentColor: 'red' | 'black' | null = myColor
    ? myColor === 'red' ? 'black' : 'red'
    : null;
  const reservedForOpponent = !!opponentColor && game.reservedSlot === opponentColor;
  const effectiveReservedSlot = myColor
    ? (reservedForOpponent ? game.reservedSlot : null)
    : game.reservedSlot;

  const roomId = game.roomId || '';
  let opponentConnected = false;
  const opponentSocketId = opponentColor === 'red'
    ? game.players.red
    : opponentColor === 'black'
      ? game.players.black
      : undefined;
  if (io && opponentColor && !reservedForOpponent && opponentSocketId) {
    opponentConnected = isSocketOnline(io, opponentSocketId);
  }
  // Если соперник отключился (закрыл вкладку) и ещё не истёк grace-период,
  // сообщаем клиенту дедлайн, чтобы показать обратный отсчёт.
  const opponentGraceEndsAt = io && opponentColor && !reservedForOpponent &&
    opponentSocketId && !opponentConnected
    ? disconnectDeadlines.get(`${roomId}_${opponentSocketId}`) ?? null
    : null;

  return {
    board: game.board,
    currentPlayer: game.currentPlayer,
    status: game.status,
    winner: game.winner,
    lastPickedTile: game.lastPickedTile,
    myColor,
    myScore,
    opponentScore,
    maxWins: game.maxWins,
    roundFinished: game.roundFinished,
    seriesWinner: game.seriesWinner,
    isHost: playerSocketId === game.hostSocketId,
    turnStartedAt: game.turnStartedAt,
    turnDuration: game.turnDuration,
    turnPaused: game.isTimerPaused(),
    turnRemainingMs: game.getTimerRemainingMs(),
    // Серверное время нужно клиенту, чтобы таймер не зависел от
    // рассинхронизации часов на устройстве игрока.
    serverNow: Date.now(),
    lastMove: game.lastMove,
    opponentConnected,
    opponentGraceEndsAt,
    opponentLeft: !!effectiveReservedSlot,
    opponentLeftGraceEndsAt: effectiveReservedSlot ? game.reservedUntil : null,
    leaveStatus: effectiveReservedSlot ? game.leaveStatus : null,
    nickRed: game.nickRed,
    nickBlack: game.nickBlack,
    myNick: playerSocketId === game.hostSocketId
      ? game.nickRed
      : (playerSocketId === game.guestSocketId ? game.nickBlack : ''),
    messages: chatMessages.get(roomId) || [],
    hostSkin: game.hostSkin,
    guestSkin: game.guestSkin,
    isPrivate: game.isPrivate,
    isSpectator: false,
  };
}

// ============================================================
// SPECTATOR HELPERS
// ============================================================
function buildSpectatorState(game: Game, io: Server) {
  return {
    ...getClientGameState(game, undefined, io),
    isSpectator: true,
    myColor: null,
    isHost: false,
    myNick: 'Зритель',
  };
}

function sendSpectatorGameState(io: Server, game: Game): void {
  if (!game.roomId) return;
  const room = io.sockets.adapter.rooms.get(game.roomId);
  if (!room) return;
  const state = buildSpectatorState(game, io);
  for (const socketId of room) {
    const s = io.sockets.sockets.get(socketId);
    if (!s) continue;
    const data = socketData(s);
    if (data.isSpectator && data.spectatingRoom === game.roomId) {
      s.emit('game_state', state);
    }
  }
}

function notifySpectatorsRoomClosed(io: Server, roomId: string, reason: string): void {
  const room = io.sockets.adapter.rooms.get(roomId);
  if (!room) return;
  for (const socketId of room) {
    const s = io.sockets.sockets.get(socketId);
    if (!s) continue;
    const data = socketData(s);
    if (data.isSpectator && data.spectatingRoom === roomId) {
      s.emit('room_closed', { reason });
      s.leave(roomId);
      data.isSpectator = false;
      data.spectatingRoom = null;
    }
  }
}

// ============================================================
// SOCKET SETUP
// ============================================================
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
  games = loadedGames;

  for (const [roomId, game] of games.entries()) {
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

      const currentCount = userRoomCount.get(creatorPlayerId) || 0;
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

      games.set(roomId, game);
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

      const game = games.get(roomId);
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
        const game = games.get(roomId);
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
        const game = games.get(roomId);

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
        const game = games.get(roomId);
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
        const game = games.get(roomId);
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
        const game = games.get(roomId);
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
        const game = games.get(roomId);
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
        const game = games.get(roomId);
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
        const game = games.get(roomId);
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
        const game = games.get(roomId);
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

      for (const [roomId, game] of games.entries()) {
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

    // --------------------------------------------------------
    // CHAT MESSAGE
    // --------------------------------------------------------
    socket.on('typing', (roomIdRaw: string, isTyping: boolean) => {
      const roomId = normalizeRoomId(roomIdRaw);
      if (!roomId) return;
      const game = games.get(roomId);
      if (!game) return;
      if (!isSocketOnline(io, socket.id) || !isPlayer(game, socket.id)) return;

      const opponentId = game.players.red === socket.id ? game.players.black : game.players.red;
      if (!opponentId) return;
      const oppSocket = io.sockets.sockets.get(opponentId);
      oppSocket?.emit('opponent_typing', !!isTyping);
    });

    socket.on('chat_message', (roomIdRaw: string, text: string) => {
      if (typeof roomIdRaw !== 'string' || typeof text !== 'string') return;
      const roomId = normalizeRoomId(roomIdRaw);
      if (!roomId) return;
      if (!checkChatRate(socket.id)) {
        logger.warn(`Rate limit: chat from ${socket.id}`);
        return;
      }
      const sanitizedText = sanitize(text).slice(0, 200);
      if (!sanitizedText) return;
      const game = games.get(roomId);
      if (!game) return;
      if (!isSocketOnline(io, socket.id) || !isPlayer(game, socket.id)) return; // зритель не может писать

      let sender = 'Игрок';
      if (socket.id === game.hostSocketId) {
        sender = game.nickRed;
      } else if (socket.id === game.guestSocketId) {
        sender = game.nickBlack;
      }

      const msg = { sender, text: sanitizedText, timestamp: Date.now() };
      if (!chatMessages.has(roomId)) {
        chatMessages.set(roomId, []);
      }
      chatMessages.get(roomId)!.push(msg);
      if (chatMessages.get(roomId)!.length > 50) {
        chatMessages.set(roomId, chatMessages.get(roomId)!.slice(-50));
      }
      sendPersonalGameState(io, game);
      sendSpectatorGameState(io, game);
    });

    // --------------------------------------------------------
    // CLEAR CHAT
    // --------------------------------------------------------
    socket.on('clear_chat', (roomIdRaw: string) => {
      const roomId = normalizeRoomId(roomIdRaw);
      if (!roomId) return;
      const game = games.get(roomId);
      if (!game) return;
      if (!isSocketOnline(io, socket.id) || !isPlayer(game, socket.id)) return;
      if (chatMessages.has(roomId)) {
        chatMessages.set(roomId, []);
        io.to(roomId).emit('chat_cleared');
      }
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
      for (const [roomId, game] of games.entries()) {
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
  });
}

// ============================================================
// SEND HELPERS
// ============================================================
function sendPersonalGameState(io: Server, game: Game): void {
  const redId = game.players.red;
  const blackId = game.players.black;
  if (redId) {
    const redSocket = io.sockets.sockets.get(redId);
    if (redSocket) redSocket.emit('game_state', getClientGameState(game, redId, io));
  }
  if (blackId) {
    const blackSocket = io.sockets.sockets.get(blackId);
    if (blackSocket) blackSocket.emit('game_state', getClientGameState(game, blackId, io));
  }
}

function buildGameOverData(game: Game, color: 'red' | 'black') {
  const yourResult = game.winner === 'draw'
    ? 'draw'
    : game.winner === color
      ? 'win'
      : 'lose';
  return { winner: game.winner, yourResult, seriesWinner: game.seriesWinner };
}

function sendPersonalGameOver(io: Server, game: Game): void {
  const redId = game.players.red;
  const blackId = game.players.black;

  if (redId) {
    const redSocket = io.sockets.sockets.get(redId);
    if (redSocket) redSocket.emit('game_over', buildGameOverData(game, 'red'));
  }
  if (blackId) {
    const blackSocket = io.sockets.sockets.get(blackId);
    if (blackSocket) blackSocket.emit('game_over', buildGameOverData(game, 'black'));
  }
}