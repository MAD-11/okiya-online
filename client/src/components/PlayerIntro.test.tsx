// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import PlayerIntro from './PlayerIntro';

describe('PlayerIntro', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  test('показывает ник соперника и через 2 секунды завершается', () => {
    const onFinish = vi.fn();
    render(<PlayerIntro nick="Сакура" onFinish={onFinish} />);
    expect(screen.getByText('⚔️ Противник найден!')).toBeTruthy();
    expect(screen.getByText('Сакура')).toBeTruthy();
    expect(onFinish).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('⚔️ Противник найден!')).toBeNull();
  });

  test('снимает таймер при размонтировании', () => {
    const onFinish = vi.fn();
    const { unmount } = render(<PlayerIntro nick="Сакура" onFinish={onFinish} />);
    unmount();
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(onFinish).not.toHaveBeenCalled();
  });
});
