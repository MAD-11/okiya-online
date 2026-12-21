import { describe, expect, test } from 'vitest';
import { getRoundActionLabel, getSeriesStatusText } from './seriesUi';

describe('series UI', () => {
  test('для одиночной игры счёт серии не показывается', () => {
    expect(
      getSeriesStatusText({
        maxWins: 1,
        myScore: 0,
        opponentScore: 0,
        seriesWinner: null,
      }),
    ).toBeNull();
  });

  test('во время серии показывает цель и текущий счёт', () => {
    expect(
      getSeriesStatusText({
        maxWins: 3,
        myScore: 1,
        opponentScore: 2,
        seriesWinner: null,
      }),
    ).toBe('Серия до 3 побед · 1:2');
  });

  test('после завершения серии показывает финальный счёт', () => {
    expect(
      getSeriesStatusText({
        maxWins: 5,
        myScore: 5,
        opponentScore: 4,
        seriesWinner: 'host',
      }),
    ).toBe('Серия завершена · 5:4');
  });

  test('подпись кнопки зависит от режима и состояния серии', () => {
    expect(getRoundActionLabel(1, null)).toBe('Ещё одна игра');
    expect(getRoundActionLabel(3, null)).toBe('Следующая партия');
    expect(getRoundActionLabel(5, null)).toBe('Следующая партия');
    expect(getRoundActionLabel(3, 'host')).toBe('Новая серия');
    expect(getRoundActionLabel(5, 'guest')).toBe('Новая серия');
  });
});
