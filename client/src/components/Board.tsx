import React, { useState, useCallback, useId } from 'react';
import { Board as BoardType, ValidMoves } from '../types/game';
import { initAudio } from '../utils/sound';

interface BoardProps {
  board: BoardType;
  validMoves: ValidMoves;
  onClick: (row: number, col: number) => void;
  currentPlayer: string;
  myColor: string | null;
  lastMove: { row: number; col: number } | null;
  hostSkin: string;
  guestSkin: string;
  shake?: boolean;
  clickableCells?: ValidMoves;
  highlightCell?: { row: number; col: number; color: string } | null;
}

const skinEmoji: Record<string, { red: string; black: string }> = {
  sakura: { red: '🌸', black: '🌺' },
  bird:   { red: '🐦', black: '🐦‍⬛' },
  maple:  { red: '🍁', black: '🍂' },
  moon:   { red: '🌙', black: '🌑' },
  bamboo: { red: '🎋', black: '🎍' },
  fox:    { red: '🦊', black: '🐺' },
  fuji:   { red: '🗻', black: '🏔️' },
  torii:  { red: '⛩️', black: '🏯' },
};

const tileName: Record<string, string> = {
  sakura: 'сакура',
  iris: 'ирис',
  pine: 'сосна',
  maple: 'клён',
  sun: 'солнце',
  bird: 'птица',
  rain: 'дождь',
  tanzaku: 'тайдзаку',
};

function describeCell(
  row: number,
  col: number,
  cell: BoardType[number][number],
  isValid: boolean,
  isLastMove: boolean,
): string {
  let content = 'пусто';
  if (cell === 'red') content = 'красный камень';
  else if (cell === 'black') content = 'чёрный камень';
  else if (cell && typeof cell !== 'string') {
    content = `фишка: ${tileName[cell.plant] || cell.plant}, ${tileName[cell.symbol] || cell.symbol}`;
  }

  const parts = [`Строка ${row + 1}, столбец ${col + 1}`, content];
  if (isValid) parts.push('доступный ход');
  if (isLastMove) parts.push('последний ход');
  return parts.join(', ');
}

const Board: React.FC<BoardProps> = ({ board, validMoves, onClick, lastMove, hostSkin, guestSkin, shake = false, clickableCells, highlightCell = null}) => {
  const [invalidCell, setInvalidCell] = useState<{ row: number; col: number } | null>(null);
  const [cursor, setCursor] = useState<{ row: number; col: number } | null>(null);
  const [focused, setFocused] = useState(false);
  const instructionsId = useId();

  const canInteract = (row: number, col: number) => {
    const clickable = clickableCells ?? validMoves;
    return !!clickable[row]?.[col];
  };

  const findFirstValid = () => {
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        if (canInteract(r, c)) return { row: r, col: c };
      }
    }
    return { row: 1, col: 1 };
  };

  const handleCellClick = (row: number, col: number) => {
    setCursor({ row, col });
    if (canInteract(row, col)) {
      initAudio();
      onClick(row, col);
    } else {
      setInvalidCell({ row, col });
      setTimeout(() => setInvalidCell(null), 200);
    }
  };

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!cursor) {
      const start = findFirstValid();
      setCursor(start);
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', ' '].includes(e.key)) {
        e.preventDefault();
      }
      if (e.key === 'Enter' || e.key === ' ') {
        if (canInteract(start.row, start.col)) {
          initAudio();
          onClick(start.row, start.col);
        }
      }
      return;
    }
    let { row, col } = cursor;
    let handled = true;
    switch (e.key) {
      case 'ArrowUp':    row = (row + 3) % 4; break;
      case 'ArrowDown':  row = (row + 1) % 4; break;
      case 'ArrowLeft':  col = (col + 3) % 4; break;
      case 'ArrowRight': col = (col + 1) % 4; break;
      case 'Enter':
      case ' ':
        if (canInteract(row, col)) {
          initAudio();
          onClick(row, col);
        } else {
          setInvalidCell({ row, col });
          setTimeout(() => setInvalidCell(null), 200);
        }
        break;
      case 'Escape':
        setCursor(null);
        handled = false;
        break;
      default:
        handled = false;
    }
    if (handled) {
      e.preventDefault();
      setCursor({ row, col });
    }
  }, [cursor, clickableCells, validMoves, onClick]);

  const getStoneEmoji = (color: 'red' | 'black') => {
    if (color === 'red') return skinEmoji[hostSkin]?.red || skinEmoji.sakura.red;
    return skinEmoji[guestSkin]?.black || skinEmoji.sakura.black;
  };

  const cursorDescription = cursor
    ? describeCell(
        cursor.row,
        cursor.col,
        board[cursor.row]?.[cursor.col] ?? null,
        canInteract(cursor.row, cursor.col),
        lastMove?.row === cursor.row && lastMove?.col === cursor.col,
      )
    : '';

  return (
    <div
      className={`board-container${shake ? ' board-shake' : ''}`}
      style={styles.boardContainer}
    >
      <span id={instructionsId} className="sr-only">
        Используйте стрелки для выбора клетки, Enter или пробел для хода.
      </span>
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {cursorDescription}
      </span>
      <div
        className="board-grid"
        style={styles.grid}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        role="grid"
        aria-rowcount={4}
        aria-colcount={4}
        aria-label="Игровое поле 4 на 4"
        aria-describedby={instructionsId}
      >
        {board.map((row, r) => (
          <div key={r} role="row" aria-rowindex={r + 1} style={styles.row}>
            {row.map((cell, c) => {
              const isValid = canInteract(r, c);
              const isPlayerCell = cell === 'red' || cell === 'black';
              const isLastMove = lastMove?.row === r && lastMove?.col === c;
              const isInvalid = invalidCell?.row === r && invalidCell?.col === c;
              const isCursor = focused && cursor?.row === r && cursor?.col === c;
              const stoneEmoji = cell === 'red' ? getStoneEmoji('red')
                               : cell === 'black' ? getStoneEmoji('black')
                               : null;
              const isHighlighted = !!highlightCell && highlightCell.row === r && highlightCell.col === c;
              const label = describeCell(r, c, cell, isValid, isLastMove);
              return (
                <div
                  key={`${r}-${c}`}
                  role="gridcell"
                  aria-colindex={c + 1}
                  aria-label={label}
                  onClick={() => handleCellClick(r, c)}
                  style={{
                    ...styles.cell,
                    cursor: isValid ? 'pointer' : 'default',
                    backgroundColor: isPlayerCell
                      ? cell === 'red' ? 'var(--stone-red-bg)' : 'var(--stone-black-bg)'
                      : isInvalid ? '#ffcccc' : 'var(--cell-bg)',
                    border: isValid ? '2px solid var(--valid-move-border)' : '1px solid var(--border)',
                    outline: isCursor ? '3px solid var(--accent)' : undefined,
                    outlineOffset: isCursor ? '-3px' : undefined,
                    zIndex: isCursor ? 1 : undefined,
                    boxShadow: isHighlighted
                      ? `0 0 0 3px ${highlightCell!.color}, 0 0 20px ${highlightCell!.color}80`
                      : undefined,
                    animation: isLastMove ? 'placeStone 0.6s cubic-bezier(0.34, 1.56, 0.64, 1)' : 'none',
                  }}
                >
                  {cell && typeof cell !== 'string' && (
                    <span style={styles.tileEmoji} aria-hidden="true">{getTileEmoji(cell.plant, cell.symbol)}</span>
                  )}
                  {stoneEmoji && (
                    <span
                      key={isLastMove ? `anim-${r}-${c}` : `stone-${r}-${c}`}
                      aria-hidden="true"
                      style={{
                        ...styles.stone,
                        animation: isLastMove ? 'placeStone 0.6s cubic-bezier(0.34, 1.56, 0.64, 1)' : 'none',
                      }}
                    >
                      {stoneEmoji}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
};

function getTileEmoji(plant: string, symbol: string): string {
  const map: Record<string, string> = {
    sakura: '🌸', iris: '🌺', pine: '🌲', maple: '🍁',
    sun: '☀️', bird: '🐦', rain: '🌧️', tanzaku: '📜',
  };
  return `${map[plant] || '❓'}${map[symbol] || '❓'}`;
}

const styles: Record<string, React.CSSProperties> = {
  boardContainer: {
    display: 'flex',
    justifyContent: 'center',
    width: '100%',
    maxWidth: '408px',
  },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
    gap: 'clamp(4px, 1.5vw, 8px)',
    padding: 'clamp(6px, 2vw, 16px)',
    width: '100%',
    boxSizing: 'border-box',
    borderRadius: '16px',
    boxShadow: '0 8px 30px rgba(0,0,0,0.06)',
  },
  row: {
    display: 'contents',
  },
  cell: {
    width: '100%',
    aspectRatio: '1 / 1',
    fontSize: 'clamp(20px, 7vw, 32px)',
    lineHeight: 1,
    borderRadius: '12px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    transition: 'background-color 0.2s',
    boxSizing: 'border-box',
    touchAction: 'manipulation',
    WebkitTapHighlightColor: 'transparent',
    // УБРАН perspective — он конфликтовал с анимацией
  },
  tileEmoji: { filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.1))' },
  stone: {
    fontSize: 'clamp(24px, 9vw, 38px)',
    lineHeight: 1,
    filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.3))',
    display: 'inline-block',
    // УБРАН transformStyle — не нужен без 3D
  },
};

export default Board;
