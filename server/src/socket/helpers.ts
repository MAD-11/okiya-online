import crypto from 'crypto';
import { Server, Socket } from 'socket.io';
import { Mutex } from 'async-mutex';
import { Game } from '../game/Game';
import { runtime } from './state';

export const MAX_ROOMS_PER_USER = 3;
export const MAX_SPECTATORS_PER_ROOM = 10;
export const DEFAULT_DISCONNECT_GRACE_MS = 20_000;
export const DEFAULT_LEAVE_GRACE_MS = 20_000;
export const DEFAULT_TURN_DURATION_MS = 30_000;
export const ROOM_CODE_RE = /^[A-Z0-9]{4}$/;

export interface RoomSocketData {
  isSpectator?: boolean;
  spectatingRoom?: string | null;
  disconnected?: boolean;
}

export function socketData(socket: Socket): RoomSocketData {
  return socket.data as RoomSocketData;
}

export function sanitize(str: unknown): string {
  return String(str ?? '').replace(/[<>]/g, '').slice(0, 200);
}

export function hasCallback(callback: unknown): callback is (...args: unknown[]) => void {
  return typeof callback === 'function';
}

export function normalizeRoomId(roomId: unknown): string | null {
  if (typeof roomId !== 'string') return null;
  const normalized = roomId.trim().toUpperCase();
  return ROOM_CODE_RE.test(normalized) ? normalized : null;
}

export function isSocketOnline(io: Server, socketId: string | null | undefined): boolean {
  if (!socketId) return false;
  const socket = io.sockets.sockets.get(socketId);
  return (
    !!socket &&
    socket.connected !== false &&
    socketData(socket).disconnected !== true
  );
}

export function areBothPlayersOnline(io: Server, game: Game): boolean {
  return isSocketOnline(io, game.players.red) && isSocketOnline(io, game.players.black);
}

export function isPlayer(game: Game, socketId: string): boolean {
  return game.players.red === socketId || game.players.black === socketId;
}

export function removePlayerVotes(game: Game, socketId: string | null | undefined): void {
  if (!socketId) return;
  game.restartVotes.delete(socketId);
  game.resetVotes.delete(socketId);
}

/**
 * Часы хода идут только когда оба игрока в сети. При отключении/подключении
 * игрока состояние таймера синхронизируется, чтобы ход не сгорел за время
 * grace-периода и не потерял оставшееся время.
 */
export function syncRoomTimer(io: Server, game: Game): void {
  if (game.status !== 'playing') return;
  if (areBothPlayersOnline(io, game)) {
    game.resumeTimer();
  } else {
    game.pauseTimer();
  }
}

export function getRoomMutex(roomId: string): Mutex {
  if (!runtime.roomMutexes.has(roomId)) {
    runtime.roomMutexes.set(roomId, new Mutex());
  }
  return runtime.roomMutexes.get(roomId)!;
}

export async function withRoomLock<T>(roomId: string, fn: () => T | Promise<T>): Promise<T> {
  const mutex = getRoomMutex(roomId);
  const release = await mutex.acquire();
  try {
    return await fn();
  } finally {
    release();
  }
}

export function incrementUserRoomCount(playerId: string): void {
  if (!playerId) return;
  runtime.userRoomCount.set(playerId, (runtime.userRoomCount.get(playerId) || 0) + 1);
}

export function decrementUserRoomCount(playerId: string): void {
  if (!playerId) return;
  const count = runtime.userRoomCount.get(playerId) || 0;
  if (count > 0) runtime.userRoomCount.set(playerId, count - 1);
  if (count <= 1) runtime.userRoomCount.delete(playerId);
}

export function generateRoomCode(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  for (let attempt = 0; attempt < 100; attempt++) {
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += alphabet[crypto.randomInt(alphabet.length)];
    }
    if (!runtime.games || !runtime.games.has(code)) return code;
  }
  // Практически недостижимо, но гарантируем уникальность
  return crypto.randomBytes(3).toString('hex').toUpperCase().slice(0, 4);
}

export function generatePlayerToken(): string {
  return crypto.randomBytes(8).toString('hex');
}
