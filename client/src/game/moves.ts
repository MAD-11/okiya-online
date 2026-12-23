import { GameState, ValidMoves } from '../types/game';

export function createEmptyValidMoves(): ValidMoves {
  return Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => false));
}

/**
 * Возвращает матрицу допустимых ходов для текущего игрока.
 * Для зрителей, завершённых партий и чужого хода — все клетки false.
 */
export function computeValidMoves(state: GameState | null): ValidMoves {
  const moves = createEmptyValidMoves();
  if (!state || state.status !== 'playing' || state.opponentLeft || state.myColor !== state.currentPlayer) {
    return moves;
  }

  const { board, lastPickedTile } = state;
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      const cell = board[r]?.[c];
      if (!cell || typeof cell === 'string') continue;

      if (!lastPickedTile) {
        if (r === 0 || r === 3 || c === 0 || c === 3) moves[r][c] = true;
      } else if (
        cell.plant === lastPickedTile.plant ||
        cell.symbol === lastPickedTile.symbol
      ) {
        moves[r][c] = true;
      }
    }
  }

  return moves;
}
