import { Game } from '../game/Game';
import { Mutex } from 'async-mutex';

export interface ChatMessage {
  sender: string;
  text: string;
  timestamp: number;
}

/**
 * Общее изменяемое состояние сокет-слоя. Один экземпляр на процесс:
 * setupSocket заменяет только карту комнат, остальные структуры живут
 * столько же, сколько соединения/таймеры.
 */
export const runtime = {
  games: new Map<string, Game>(),
  disconnectTimers: new Map<string, NodeJS.Timeout>(),
  disconnectDeadlines: new Map<string, number>(),
  leaveTimers: new Map<string, NodeJS.Timeout>(),
  chatMessages: new Map<string, ChatMessage[]>(),
  roomMutexes: new Map<string, Mutex>(),
  userRoomCount: new Map<string, number>(),
};
