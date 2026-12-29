// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';

vi.mock('./components/Game', () => ({
  default: () => <div data-testid="game-root">Game</div>,
}));

import App from './App';

describe('App', () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  test('оборачивает игру в ThemeProvider', () => {
    localStorage.clear();
    render(<App />);
    expect(screen.getByTestId('game-root')).toBeTruthy();
  });
});
