import { GameState } from '../types/game';

type SeriesState = Pick<
  GameState,
  'maxWins' | 'myScore' | 'opponentScore' | 'seriesWinner'
>;

/** Строка со счётом серии. Для одиночной игры возвращает null. */
export function getSeriesStatusText(state: SeriesState): string | null {
  if (state.maxWins <= 1) return null;

  const score = `${state.myScore}:${state.opponentScore}`;
  return state.seriesWinner
    ? `Серия завершена · ${score}`
    : `Серия до ${state.maxWins} побед · ${score}`;
}

/** Подпись кнопки после завершения партии. */
export function getRoundActionLabel(
  maxWins: number,
  seriesWinner: GameState['seriesWinner'],
): string {
  if (seriesWinner) return 'Новая серия';
  return maxWins > 1 ? 'Следующая партия' : 'Ещё одна игра';
}
