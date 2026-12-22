// @vitest-environment jsdom
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import ModalTrap from './ModalTrap';

const Harness = () => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Открыть</button>
      {open && (
        <ModalTrap ariaLabel="Тестовое окно" onClose={() => setOpen(false)}>
          <button>Первая</button>
          <button>Вторая</button>
        </ModalTrap>
      )}
    </>
  );
};

describe('ModalTrap: focus trap и Escape', () => {
  beforeEach(() => {
    // jsdom не вычисляет layout, поэтому getClientRects() всегда пустой.
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([
      {} as DOMRect,
    ] as unknown as DOMRectList);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  test('фокусирует первый элемент, замыкает Tab и возвращает фокус после Escape', () => {
    render(<Harness />);
    const opener = screen.getByRole('button', { name: 'Открыть' });
    opener.focus();
    fireEvent.click(opener);

    expect(screen.getByRole('dialog', { name: 'Тестовое окно' })).toBeTruthy();
    const first = screen.getByRole('button', { name: 'Первая' });
    const second = screen.getByRole('button', { name: 'Вторая' });
    expect(document.activeElement).toBe(first);

    // Shift+Tab с первого элемента замыкается на последний.
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(second);

    // Tab с последнего элемента замыкается на первый.
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(first);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  test('клик по контенту модалки не всплывает к overlay', () => {
    let overlayClicks = 0;
    render(
      <div onClick={() => { overlayClicks++; }}>
        <ModalTrap ariaLabel="Окно" onClose={() => undefined}>
          <button>Внутри</button>
        </ModalTrap>
      </div>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Внутри' }));
    expect(overlayClicks).toBe(0);
  });
});
