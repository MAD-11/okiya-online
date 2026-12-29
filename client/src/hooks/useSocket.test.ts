// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { useSocket } from './useSocket';

type Handler = (...args: any[]) => void;

interface FakeSocket {
  on: ReturnType<typeof vi.fn>;
  emit: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  trigger: (event: string, ...args: any[]) => void;
}

const socketMocks = vi.hoisted(() => {
  const sockets: FakeSocket[] = [];
  const io = vi.fn(() => {
    const handlers = new Map<string, Set<Handler>>();
    const socket: FakeSocket = {
      on: vi.fn((event: string, handler: Handler) => {
        if (!handlers.has(event)) handlers.set(event, new Set());
        handlers.get(event)!.add(handler);
      }),
      emit: vi.fn(),
      disconnect: vi.fn(),
      trigger: (event: string, ...args: any[]) => {
        for (const handler of handlers.get(event) ?? []) handler(...args);
      },
    };
    sockets.push(socket);
    return socket;
  });
  return { sockets, io };
});

vi.mock('socket.io-client', () => ({
  io: socketMocks.io,
}));

describe('useSocket', () => {
  beforeEach(() => {
    socketMocks.sockets.length = 0;
    socketMocks.io.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('подключается к серверу и отслеживает статус соединения', () => {
    const { result } = renderHook(() => useSocket('http://localhost:4000'));
    expect(socketMocks.io).toHaveBeenCalledWith('http://localhost:4000', {
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      reconnectionAttempts: Infinity,
    });
    const socket = socketMocks.sockets[0];
    expect(result.current.socket).toBe(socket);
    expect(result.current.connected).toBe(false);
    expect(result.current.isOnline).toBe(true);

    act(() => socket.trigger('connect'));
    expect(result.current.connected).toBe(true);

    act(() => socket.trigger('disconnect'));
    expect(result.current.connected).toBe(false);
  });

  test('реагирует на события online/offline браузера', () => {
    const { result } = renderHook(() => useSocket('http://localhost:4000'));
    expect(result.current.isOnline).toBe(true);

    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(result.current.isOnline).toBe(false);

    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(result.current.isOnline).toBe(true);
  });

  test('при размонтировании отключает сокет, а смена URL пересоздаёт соединение', () => {
    const { rerender, unmount } = renderHook(({ url }) => useSocket(url), {
      initialProps: { url: 'http://localhost:4000' },
    });
    const first = socketMocks.sockets[0];
    rerender({ url: 'http://localhost:5000' });
    expect(first.disconnect).toHaveBeenCalledTimes(1);
    expect(socketMocks.io).toHaveBeenCalledTimes(2);
    expect(socketMocks.io).toHaveBeenLastCalledWith(
      'http://localhost:5000',
      expect.any(Object),
    );

    const second = socketMocks.sockets[1];
    unmount();
    expect(second.disconnect).toHaveBeenCalledTimes(1);
  });
});
