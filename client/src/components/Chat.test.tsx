// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import Chat from './Chat';

function makeSocket() {
  return { emit: vi.fn() };
}

describe('Chat', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  test('показывает пустое состояние и сообщения с разделением на свои и чужие', () => {
    const { rerender } = render(<Chat messages={[]} onSend={vi.fn()} myNick="Я" />);
    expect(screen.getByText('Нет сообщений')).toBeTruthy();

    rerender(
      <Chat
        messages={[
          { sender: 'Я', text: 'Привет', timestamp: Date.now() },
          { sender: 'Соперник', text: 'Ходи', timestamp: Date.now() },
        ]}
        onSend={vi.fn()}
        myNick="Я"
      />,
    );
    expect(screen.getByText('Привет')).toBeTruthy();
    expect(screen.getByText('Ходи')).toBeTruthy();
    expect(screen.getAllByText('Я')).toHaveLength(2);
    expect(screen.getAllByText('Соперник')).toHaveLength(1);
    expect(screen.queryByText('Нет сообщений')).toBeNull();
  });

  test('отправляет обрезанный текст по Enter и кнопке, очищает поле', () => {
    const onSend = vi.fn();
    render(<Chat messages={[]} onSend={onSend} myNick="Я" />);
    const input = screen.getByLabelText('Сообщение в чат') as HTMLInputElement;

    fireEvent.change(input, { target: { value: '  привет  ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSend).toHaveBeenCalledWith('привет');
    expect(input.value).toBe('');

    fireEvent.change(input, { target: { value: 'ещё' } });
    fireEvent.click(screen.getByRole('button', { name: 'Отправить сообщение' }));
    expect(onSend).toHaveBeenCalledWith('ещё');
    expect(onSend).toHaveBeenCalledTimes(2);

    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSend).toHaveBeenCalledTimes(2);
  });

  test('отправляет индикатор набора и снимает его по таймауту и при размонтировании', () => {
    vi.useFakeTimers();
    const socket = makeSocket();
    const { unmount } = render(
      <Chat
        messages={[]}
        onSend={vi.fn()}
        socket={socket as any}
        roomId="ABCD"
        myNick="Я"
      />,
    );
    const input = screen.getByLabelText('Сообщение в чат');

    fireEvent.change(input, { target: { value: 'а' } });
    expect(socket.emit).toHaveBeenCalledWith('typing', 'ABCD', true);
    fireEvent.change(input, { target: { value: 'аб' } });
    expect(socket.emit).toHaveBeenCalledTimes(1);

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(socket.emit).toHaveBeenCalledWith('typing', 'ABCD', false);

    fireEvent.change(input, { target: { value: 'абв' } });
    expect(socket.emit).toHaveBeenCalledTimes(3);
    unmount();
    expect(socket.emit).toHaveBeenLastCalledWith('typing', 'ABCD', false);
  });

  test('read-only режим скрывает ввод и индикатор набора', () => {
    render(
      <Chat
        messages={[]}
        onSend={vi.fn()}
        readOnly
        opponentTyping
      />,
    );
    expect(screen.getByText('Вы смотрите как зритель')).toBeTruthy();
    expect(screen.getByText('👁 только просмотр')).toBeTruthy();
    expect(screen.queryByLabelText('Сообщение в чат')).toBeNull();
    expect(screen.queryByText('Соперник печатает...')).toBeNull();
  });

  test('показывает индикатор набора соперника в обычном режиме', () => {
    render(<Chat messages={[]} onSend={vi.fn()} opponentTyping />);
    expect(screen.getByRole('status').textContent).toBe('Соперник печатает...');
  });
});
