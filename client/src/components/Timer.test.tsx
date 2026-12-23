// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import Timer from './Timer';

describe('Timer', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  test('на паузе показывает замороженный остаток и не тикает', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const now = Date.now();

    render(
      <Timer
        turnStartedAt={now - 3000}
        turnDuration={10_000}
        serverNow={now}
        paused
        pausedRemainingMs={7000}
      />,
    );
    expect(screen.getByText('7s')).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByText('7s')).toBeTruthy();
  });

  test('без паузы отсчитывает время хода', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const now = Date.now();

    render(
      <Timer
        turnStartedAt={now - 3000}
        turnDuration={10_000}
        serverNow={now}
        paused={false}
      />,
    );
    expect(screen.getByText('7s')).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByText('5s')).toBeTruthy();
  });
});
