export const STORAGE_KEYS = {
  roomId: 'okiya_roomId',
  playerToken: 'okiya_playerToken',
  playerId: 'okiya_playerId',
  nick: 'okiya_nick',
  onboarded: 'okiya_onboarded',
} as const;

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface SavedRoomSession {
  roomId: string;
  playerToken: string;
}

export function readSavedRoomSession(storage: StorageLike): SavedRoomSession | null {
  const roomId = storage.getItem(STORAGE_KEYS.roomId);
  const playerToken = storage.getItem(STORAGE_KEYS.playerToken);
  if (!roomId || !playerToken) return null;
  return { roomId, playerToken };
}

export function saveRoomSession(
  storage: StorageLike,
  roomId: string,
  playerToken: string,
): void {
  storage.setItem(STORAGE_KEYS.roomId, roomId);
  storage.setItem(STORAGE_KEYS.playerToken, playerToken);
}

export function clearSavedRoomSession(storage: StorageLike): void {
  storage.removeItem(STORAGE_KEYS.roomId);
  storage.removeItem(STORAGE_KEYS.playerToken);
}

/**
 * Возвращает socket.id, если соединение новое и для него ещё не выполнялся
 * reconnect_room. Иначе null — это защищает от повторного emit на ре-рендерах.
 */
export function getNewSocketIdForReconnect(
  connected: boolean,
  currentSocketId: string | null | undefined,
  lastSocketId: string | null,
): string | null {
  if (!connected || !currentSocketId) return null;
  if (lastSocketId === currentSocketId) return null;
  return currentSocketId;
}

export interface GameOverPayload {
  winner: string;
  yourResult: string;
  seriesWinner: string | null;
}

export function buildGameOverMessage(data: GameOverPayload, isHost: boolean): string {
  let text = '';
  if (data.yourResult === 'win') text = '🎉 Вы выиграли!';
  else if (data.yourResult === 'lose') text = 'Поражение. Победил соперник';
  else if (data.yourResult === 'draw') text = 'Ничья';

  if (data.seriesWinner) {
    const iWonSeries =
      (data.seriesWinner === 'host' && isHost) ||
      (data.seriesWinner === 'guest' && !isHost);
    text += iWonSeries
      ? ' 🏆 Вы выиграли серию!'
      : `${text.endsWith('.') ? '' : '.'} Серия проиграна.`;
  }

  return text;
}
