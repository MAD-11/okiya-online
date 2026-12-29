// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import Settings from './Settings';
import { ThemeProvider } from '../contexts/ThemeContext';

const soundMocks = vi.hoisted(() => ({
  getSoundEnabled: vi.fn(() => true),
  setSoundEnabled: vi.fn(),
}));

vi.mock('../utils/sound', () => soundMocks);

function renderSettings(props: Partial<React.ComponentProps<typeof Settings>> = {}) {
  const onClose = props.onClose ?? vi.fn();
  render(
    <ThemeProvider>
      <Settings {...props} onClose={onClose} />
    </ThemeProvider>,
  );
  return { onClose };
}

describe('Settings', () => {
  beforeEach(() => {
    localStorage.clear();
    soundMocks.getSoundEnabled.mockReturnValue(true);
    soundMocks.setSoundEnabled.mockClear();
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    cleanup();
  });

  test('переключает тему и скин через контекст', () => {
    renderSettings();
    expect(screen.getByRole('button', { name: /Тёмная/ }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: /Светлая/ }));
    expect(localStorage.getItem('okiya_themeMode')).toBe('light');
    expect(screen.getByRole('button', { name: /Светлая/ }).getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: /Авто/ }));
    expect(localStorage.getItem('okiya_themeMode')).toBe('auto');

    fireEvent.click(screen.getByRole('button', { name: '🗻 Фудзи' }));
    expect(localStorage.getItem('okiya_skin')).toBe('fuji');
    expect(screen.getByRole('button', { name: '🗻 Фудзи' }).getAttribute('aria-pressed')).toBe('true');
  });

  test('переключает звук и сохраняет настройку', () => {
    renderSettings();
    const checkbox = screen.getByRole('checkbox') as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(false);
    expect(soundMocks.setSoundEnabled).toHaveBeenCalledWith(false);

    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(true);
    expect(soundMocks.setSoundEnabled).toHaveBeenLastCalledWith(true);
  });

  test('сбрасывает онбординг и закрывает настройки', () => {
    localStorage.setItem('okiya_onboarded', 'true');
    const onRestartOnboarding = vi.fn();
    const { onClose } = renderSettings({ onRestartOnboarding });
    fireEvent.click(screen.getByRole('button', { name: /Показать онбординг снова/ }));
    expect(localStorage.getItem('okiya_onboarded')).toBeNull();
    expect(onRestartOnboarding).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('без обработчика перезапуска не показывает кнопку онбординга', () => {
    renderSettings();
    expect(screen.queryByRole('button', { name: /Показать онбординг снова/ })).toBeNull();
  });
});
