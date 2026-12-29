// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import LobbyScreen from './LobbyScreen';

function renderLobby(overrides: Partial<React.ComponentProps<typeof LobbyScreen>> = {}) {
  const props: React.ComponentProps<typeof LobbyScreen> = {
    nick: 'Игрок',
    isPrivate: false,
    onPrivateChange: vi.fn(),
    onCreateRoom: vi.fn(),
    onOpenJoin: vi.fn(),
    onOpenRooms: vi.fn(),
    onOpenProfile: vi.fn(),
    onOpenLeaderboard: vi.fn(),
    onOpenSettings: vi.fn(),
    onOpenRules: vi.fn(),
    onOpenPuzzles: vi.fn(),
    onOpenBot: vi.fn(),
    ...overrides,
  };
  render(<LobbyScreen {...props} />);
  return props;
}

describe('LobbyScreen', () => {
  afterEach(() => {
    cleanup();
  });

  test('показывает ник и создаёт комнату с выбранным форматом серии', () => {
    const props = renderLobby({ nick: 'Сакура' });
    expect(screen.getByText('Сакура')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Одна игра' }));
    fireEvent.click(screen.getByRole('button', { name: 'До 3 побед' }));
    fireEvent.click(screen.getByRole('button', { name: 'До 5 побед' }));
    expect(props.onCreateRoom).toHaveBeenNthCalledWith(1, 1);
    expect(props.onCreateRoom).toHaveBeenNthCalledWith(2, 3);
    expect(props.onCreateRoom).toHaveBeenNthCalledWith(3, 5);
  });

  test('переключает приватность и открывает вход/список комнат', () => {
    const props = renderLobby();
    const checkbox = screen.getByRole('checkbox') as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    fireEvent.click(checkbox);
    expect(props.onPrivateChange).toHaveBeenCalledWith(true);

    fireEvent.click(screen.getByRole('button', { name: /Войти по коду/ }));
    fireEvent.click(screen.getByRole('button', { name: /Открытые комнаты/ }));
    expect(props.onOpenJoin).toHaveBeenCalledTimes(1);
    expect(props.onOpenRooms).toHaveBeenCalledTimes(1);
  });

  test('показывает приватную комнату и не рендерит ник, если он пуст', () => {
    renderLobby({ nick: '', isPrivate: true });
    expect(screen.queryByText(/Вы:/)).toBeNull();
    const checkbox = screen.getByRole('checkbox') as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    expect(screen.getByText('🔒')).toBeTruthy();
  });

  test('открывает пазлы, бота выбранной сложности и разделы меню', () => {
    const props = renderLobby();
    fireEvent.click(screen.getByRole('button', { name: 'Открыть' }));
    expect(props.onOpenPuzzles).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByLabelText('Игра с ботом: лёгкая сложность'));
    fireEvent.click(screen.getByLabelText('Игра с ботом: средняя сложность'));
    fireEvent.click(screen.getByLabelText('Игра с ботом: сложная сложность'));
    expect(props.onOpenBot).toHaveBeenNthCalledWith(1, 'easy');
    expect(props.onOpenBot).toHaveBeenNthCalledWith(2, 'medium');
    expect(props.onOpenBot).toHaveBeenNthCalledWith(3, 'hard');

    fireEvent.click(screen.getByTitle('Просмотр статистики'));
    fireEvent.click(screen.getByTitle('Таблица лидеров'));
    fireEvent.click(screen.getByTitle('Настройки игры'));
    fireEvent.click(screen.getByTitle('Правила игры'));
    expect(props.onOpenProfile).toHaveBeenCalledTimes(1);
    expect(props.onOpenLeaderboard).toHaveBeenCalledTimes(1);
    expect(props.onOpenSettings).toHaveBeenCalledTimes(1);
    expect(props.onOpenRules).toHaveBeenCalledTimes(1);
  });
});
