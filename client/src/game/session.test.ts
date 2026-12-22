import { describe, expect, test } from 'vitest';
import {
  STORAGE_KEYS,
  buildGameOverMessage,
  clearSavedRoomSession,
  getNewSocketIdForReconnect,
  readSavedRoomSession,
  saveRoomSession,
} from './session';

function makeStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
}

describe('room session storage', () => {
  test('сохраняет, читает и очищает roomId вместе с токеном', () => {
    const storage = makeStorage();
    expect(readSavedRoomSession(storage)).toBeNull();

    saveRoomSession(storage, 'ABCD', 'token-1');
    expect(storage.getItem(STORAGE_KEYS.roomId)).toBe('ABCD');
    expect(storage.getItem(STORAGE_KEYS.playerToken)).toBe('token-1');
    expect(readSavedRoomSession(storage)).toEqual({
      roomId: 'ABCD',
      playerToken: 'token-1',
    });

    clearSavedRoomSession(storage);
    expect(readSavedRoomSession(storage)).toBeNull();
  });

  test('неполная сессия не считается сохранённой', () => {
    const storage = makeStorage();
    storage.setItem(STORAGE_KEYS.roomId, 'ABCD');
    expect(readSavedRoomSession(storage)).toBeNull();

    storage.setItem(STORAGE_KEYS.playerToken, 'token');
    expect(readSavedRoomSession(storage)).toEqual({
      roomId: 'ABCD',
      playerToken: 'token',
    });
  });
});

describe('reconnect dedupe', () => {
  test('новый socket.id после переподключения запускает reconnect один раз', () => {
    expect(getNewSocketIdForReconnect(false, 'sock-1', null)).toBeNull();
    expect(getNewSocketIdForReconnect(true, null, null)).toBeNull();

    expect(getNewSocketIdForReconnect(true, 'sock-1', null)).toBe('sock-1');
    expect(getNewSocketIdForReconnect(true, 'sock-1', 'sock-1')).toBeNull();

    // Socket.IO сохраняет объект socket, но выдаёт новый id после реконнекта.
    expect(getNewSocketIdForReconnect(true, 'sock-2', 'sock-1')).toBe('sock-2');
  });
});

describe('buildGameOverMessage', () => {
  test('сообщает результат партии без серии', () => {
    expect(
      buildGameOverMessage({ winner: 'red', yourResult: 'win', seriesWinner: null }, true),
    ).toBe('🎉 Вы выиграли!');
    expect(
      buildGameOverMessage({ winner: 'red', yourResult: 'lose', seriesWinner: null }, false),
    ).toBe('Поражение. Победил соперник');
    expect(
      buildGameOverMessage({ winner: 'draw', yourResult: 'draw', seriesWinner: null }, true),
    ).toBe('Ничья');
  });

  test('добавляет итог серии для победителя и проигравшего', () => {
    expect(
      buildGameOverMessage({ winner: 'red', yourResult: 'win', seriesWinner: 'host' }, true),
    ).toBe('🎉 Вы выиграли! 🏆 Вы выиграли серию!');
    expect(
      buildGameOverMessage({ winner: 'black', yourResult: 'lose', seriesWinner: 'host' }, false),
    ).toBe('Поражение. Победил соперник. Серия проиграна.');
    expect(
      buildGameOverMessage({ winner: 'black', yourResult: 'win', seriesWinner: 'guest' }, false),
    ).toBe('🎉 Вы выиграли! 🏆 Вы выиграли серию!');
    expect(
      buildGameOverMessage({ winner: 'red', yourResult: 'lose', seriesWinner: 'guest' }, true),
    ).toBe('Поражение. Победил соперник. Серия проиграна.');
  });
});
