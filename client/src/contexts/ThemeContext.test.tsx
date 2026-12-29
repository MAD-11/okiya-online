// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ThemeProvider, useTheme } from './ThemeContext';

function Consumer() {
  const { darkMode, themeMode, setThemeMode, toggleDarkMode, skin, setSkin } = useTheme();
  return (
    <div>
      <span data-testid="mode">{themeMode}</span>
      <span data-testid="dark">{String(darkMode)}</span>
      <span data-testid="skin">{skin}</span>
      <button onClick={toggleDarkMode}>toggle</button>
      <button onClick={() => setThemeMode('auto')}>auto</button>
      <button onClick={() => setThemeMode('light')}>light</button>
      <button onClick={() => setSkin('fuji')}>fuji</button>
    </div>
  );
}

function mockMatchMedia(matches = false) {
  let listener: ((event: MediaQueryListEvent) => void) | null = null;
  const mq = {
    matches,
    addEventListener: vi.fn((_event: string, cb: (event: MediaQueryListEvent) => void) => {
      listener = cb;
    }),
    removeEventListener: vi.fn(),
  };
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn(() => mq),
  });
  return {
    mq,
    setMatches: (value: boolean) => {
      listener?.({ matches: value } as MediaQueryListEvent);
    },
  };
}

describe('ThemeProvider', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.classList.remove('dark');
    const meta = document.createElement('meta');
    meta.setAttribute('name', 'theme-color');
    meta.setAttribute('content', '');
    document.head.appendChild(meta);
  });

  afterEach(() => {
    cleanup();
    document.querySelector('meta[name="theme-color"]')?.remove();
    vi.restoreAllMocks();
  });

  test('по умолчанию тёмная тема и скин sakura', () => {
    mockMatchMedia(false);
    render(
      <ThemeProvider>
        <Consumer />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('mode').textContent).toBe('dark');
    expect(screen.getByTestId('dark').textContent).toBe('true');
    expect(screen.getByTestId('skin').textContent).toBe('sakura');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(localStorage.getItem('okiya_themeMode')).toBe('dark');
    expect(
      document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
    ).toBe('#0f0f14');
  });

  test('переключение темы и выбор скина сохраняются', () => {
    mockMatchMedia(false);
    render(
      <ThemeProvider>
        <Consumer />
      </ThemeProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'toggle' }));
    expect(screen.getByTestId('mode').textContent).toBe('light');
    expect(screen.getByTestId('dark').textContent).toBe('false');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(localStorage.getItem('okiya_themeMode')).toBe('light');
    expect(
      document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
    ).toBe('#f5f0ea');

    fireEvent.click(screen.getByRole('button', { name: 'fuji' }));
    expect(screen.getByTestId('skin').textContent).toBe('fuji');
    expect(localStorage.getItem('okiya_skin')).toBe('fuji');
  });

  test('auto-режим следует системной теме и реагирует на её изменение', () => {
    const media = mockMatchMedia(false);
    render(
      <ThemeProvider>
        <Consumer />
      </ThemeProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'auto' }));
    expect(screen.getByTestId('dark').textContent).toBe('false');

    act(() => media.setMatches(true));
    expect(screen.getByTestId('dark').textContent).toBe('true');
    expect(media.mq.addEventListener).toHaveBeenCalled();
  });

  test('читает сохранённые тему, скин и старое значение okiya_darkMode', () => {
    mockMatchMedia(false);
    localStorage.setItem('okiya_themeMode', 'light');
    localStorage.setItem('okiya_skin', 'torii');
    const { unmount } = render(
      <ThemeProvider>
        <Consumer />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('mode').textContent).toBe('light');
    expect(screen.getByTestId('skin').textContent).toBe('torii');
    unmount();

    localStorage.removeItem('okiya_themeMode');
    localStorage.setItem('okiya_darkMode', 'false');
    localStorage.setItem('okiya_skin', 'invalid-skin');
    render(
      <ThemeProvider>
        <Consumer />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('mode').textContent).toBe('light');
    expect(screen.getByTestId('skin').textContent).toBe('sakura');
  });
});
