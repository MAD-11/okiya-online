// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import RulesModal from './RulesModal';

describe('RulesModal', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    cleanup();
  });

  test('переключает вкладки правил и показывает иллюстрации', () => {
    render(<RulesModal onClose={vi.fn()} />);
    expect(screen.getByRole('tab', { name: /Правила/ }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText(/Цель:/)).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: /Ходы/ }));
    expect(screen.getByRole('tab', { name: /Ходы/ }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText(/Пример допустимого хода/)).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: /Победа/ }));
    expect(screen.getByText(/Выигрышные комбинации/)).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: /Блокировка/ }));
    expect(screen.getByText(/Как блокировать соперника/)).toBeTruthy();
  });

  test('закрывает по кнопке, оверлею и запускает обучение', () => {
    const onClose = vi.fn();
    const onStartTutorial = vi.fn();
    render(<RulesModal onClose={onClose} onStartTutorial={onStartTutorial} />);

    fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Пройти обучающий курс/ }));
    expect(onStartTutorial).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('dialog').parentElement!);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  test('без обработчика обучения не показывает кнопку курса', () => {
    render(<RulesModal onClose={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /Пройти обучающий курс/ })).toBeNull();
  });
});
