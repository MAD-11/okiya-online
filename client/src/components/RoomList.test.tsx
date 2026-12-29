// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import RoomList from './RoomList';

function makeSocket(rooms: any[]) {
  return {
    emit: vi.fn((event: string, cb: (data: any[]) => void) => {
      if (event === 'list_rooms') cb(rooms);
    }),
  };
}

describe('RoomList', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  test('показывает комнаты и доступные действия', () => {
    const room = {
      roomId: 'ABCD',
      players: '1/2',
      status: 'waiting',
      nickRed: 'Акацуки',
      canJoin: true,
      canSpectate: false,
    };
    const active = {
      roomId: 'WXYZ',
      players: '2/2',
      status: 'playing',
      nickRed: 'Ака',
      nickBlack: 'Хару',
      isActive: true,
      canJoin: false,
      canSpectate: true,
    };
    const full = {
      roomId: 'FULL',
      players: '2/2',
      status: 'playing',
      canJoin: false,
      canSpectate: false,
    };
    const socket = makeSocket([room, active, full]);
    render(
      <RoomList
        socket={socket as any}
        onJoin={vi.fn()}
        onSpectate={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText('ABCD')).toBeTruthy();
    expect(screen.getByText('Акацуки vs ??? (1/2)')).toBeTruthy();
    expect(screen.getByText('🟢 В игре')).toBeTruthy();
    expect(screen.getByText('Полная')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Войти' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '👁 Смотреть' })).toBeTruthy();
  });

  test('вызывает onJoin и onClose при входе в комнату', () => {
    const onJoin = vi.fn();
    const onClose = vi.fn();
    const socket = makeSocket([
      { roomId: 'ABCD', players: '1/2', status: 'waiting', canJoin: true },
    ]);
    render(
      <RoomList
        socket={socket as any}
        onJoin={onJoin}
        onSpectate={vi.fn()}
        onClose={onClose}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Войти' }));
    expect(onJoin).toHaveBeenCalledWith('ABCD');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('вызывает onSpectate при просмотре комнаты', () => {
    const onSpectate = vi.fn();
    const onClose = vi.fn();
    const socket = makeSocket([
      { roomId: 'WXYZ', players: '2/2', status: 'playing', canSpectate: true },
    ]);
    render(
      <RoomList
        socket={socket as any}
        onJoin={vi.fn()}
        onSpectate={onSpectate}
        onClose={onClose}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '👁 Смотреть' }));
    expect(onSpectate).toHaveBeenCalledWith('WXYZ');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('показывает пустой список без комнат', () => {
    const socket = makeSocket([]);
    render(
      <RoomList
        socket={socket as any}
        onJoin={vi.fn()}
        onSpectate={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText('Нет доступных комнат')).toBeTruthy();
  });

  test('обновляет список по кнопке и каждые 5 секунд', () => {
    vi.useFakeTimers();
    const room = { roomId: 'ABCD', players: '1/2', status: 'waiting', canJoin: true };
    const emit = vi.fn((event: string, cb: (data: any[]) => void) => {
      if (event === 'list_rooms') cb([room]);
    });
    render(
      <RoomList
        socket={{ emit } as any}
        onJoin={vi.fn()}
        onSpectate={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(emit).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(emit).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole('button', { name: 'Обновить список комнат' }));
    expect(emit).toHaveBeenCalledTimes(3);
  });
});
