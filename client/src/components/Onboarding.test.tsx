// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import Onboarding from './Onboarding';

describe('Onboarding', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
  });

  test('проходит шаги вперёд и назад, сохраняя прогресс', () => {
    const onFinish = vi.fn();
    render(<Onboarding onFinish={onFinish} />);

    expect(screen.getByText('Шаг 1 из 3')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Назад/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Далее →' }));
    expect(screen.getByText('Шаг 2 из 3')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Далее →' }));
    expect(screen.getByText('Шаг 3 из 3')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Начать 🎮' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Назад/ }));
    expect(screen.getByText('Шаг 2 из 3')).toBeTruthy();
    expect(onFinish).not.toHaveBeenCalled();
  });

  test('последний шаг сохраняет флаг и завершает онбординг', () => {
    const onFinish = vi.fn();
    render(<Onboarding onFinish={onFinish} />);
    fireEvent.click(screen.getByRole('button', { name: 'Далее →' }));
    fireEvent.click(screen.getByRole('button', { name: 'Далее →' }));
    fireEvent.click(screen.getByRole('button', { name: 'Начать 🎮' }));
    expect(localStorage.getItem('okiya_onboarded')).toBe('true');
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  test('пропуск сохраняет флаг и закрывает онбординг', () => {
    const onFinish = vi.fn();
    render(<Onboarding onFinish={onFinish} />);
    fireEvent.click(screen.getByRole('button', { name: 'Пропустить' }));
    expect(localStorage.getItem('okiya_onboarded')).toBe('true');
    expect(onFinish).toHaveBeenCalledTimes(1);
  });
});
