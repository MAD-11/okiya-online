import React, { useState, useEffect, useCallback, useRef, useId } from 'react';
import { Socket } from 'socket.io-client';
import Board from './Board';
import LastPickedTile from './LastPickedTile';
import { isValidMove } from '../game/gameLogic';
import { Board as BoardType, Puzzle, PuzzleDifficulty, PuzzleMode, Tile } from '../types/game';
import { playMoveSound, playWinSound, initAudio } from '../utils/sound';
import { useTheme } from '../contexts/ThemeContext';
import { useModalA11y } from '../hooks/useModalA11y';

interface PuzzleGameProps {
  mode: PuzzleMode;
  playerId: string;
  socket: Socket | null;
  onChangeDifficulty: () => void;
  onClose: () => void;
}

const difficultyLabel: Record<PuzzleDifficulty, string> = {
  1: '🟢 Выиграй за 1 ход',
  2: '🔴 Заблокируй соперника',
};

interface DailyState {
  streak: number;
  bestStreak: number;
  solvedToday: boolean;
}

const PuzzleGame: React.FC<PuzzleGameProps> = ({
  mode,
  playerId,
  socket,
  onChangeDifficulty,
  onClose,
}) => {
  const { skin } = useTheme();
  const isDaily = mode.kind === 'daily';
  const practiceDifficulty = mode.kind === 'practice' ? mode.difficulty : null;
  const [puzzle, setPuzzle] = useState<Puzzle | null>(null);
  const [board, setBoard] = useState<BoardType | null>(null);
  const [lastPickedTile, setLastPickedTile] = useState<Tile | null>(null);
  const [solved, setSolved] = useState(false);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [totalSolved, setTotalSolved] = useState<number | null>(null);
  const [daily, setDaily] = useState<DailyState | null>(null);
  const [showHint, setShowHint] = useState(false);
  const requestSeqRef = useRef(0);
  const solvingRef = useRef(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useModalA11y(containerRef, onClose);

  const requestPuzzle = useCallback(() => {
    const seq = ++requestSeqRef.current;
    solvingRef.current = false;
    if (!socket) {
      setLoading(false);
      setError('Нет соединения с сервером');
      return;
    }
    setLoading(true);
    setError(null);
    setSolved(false);
    setMessage('');
    setShowHint(false);
    setTotalSolved(null);
    setDaily(null);

    const onResponse = (res: any) => {
      if (seq !== requestSeqRef.current) return;
      setLoading(false);
      if (res?.error) {
        setError(res.error);
        return;
      }
      const p: Puzzle = res?.puzzle;
      if (!p?.board) {
        setError('Не удалось получить пазл');
        return;
      }
      setPuzzle(p);
      setBoard(p.board.map(row => [...row]));
      setLastPickedTile(p.lastPickedTile);

      if (isDaily) {
        const solvedToday = !!res.solvedToday;
        setDaily({
          streak: typeof res.streak === 'number' ? res.streak : 0,
          bestStreak: typeof res.bestStreak === 'number' ? res.bestStreak : 0,
          solvedToday,
        });
        if (solvedToday) {
          setSolved(true);
          setMessage('✅ Сегодняшний пазл уже решён');
        }
      }
    };

    if (isDaily) {
      socket.emit('puzzle:daily:request', { playerId }, onResponse);
    } else {
      socket.emit('puzzle:request', { difficulty: practiceDifficulty, playerId }, onResponse);
    }
  }, [socket, isDaily, practiceDifficulty, playerId]);

  useEffect(() => {
    requestPuzzle();
    return () => { requestSeqRef.current += 1; };
  }, [requestPuzzle]);

  const handleCellClick = useCallback((row: number, col: number) => {
    initAudio();
    if (!puzzle || !board || solved || !socket || solvingRef.current) return;

    const cell = board[row][col];
    if (!cell || typeof cell === 'string') {
      setMessage('❌ Это клетка без фишки');
      return;
    }

    // Быстрая локальная проверка «фишка вообще подходит» — только для UX
    if (!isValidMove(board, row, col, lastPickedTile)) {
      setMessage('❌ Эта фишка не совпадает с предыдущей');
      return;
    }

    // Решение проверяет сервер — он источник правды
    const seq = requestSeqRef.current;
    solvingRef.current = true;
    const event = isDaily ? 'puzzle:daily:solved' : 'puzzle:solved';
    socket.emit(
      event,
      { puzzleId: puzzle.id, playerId, row, col },
      (res: any) => {
        if (seq !== requestSeqRef.current) return;
        solvingRef.current = false;
        if (res?.error) {
          if (isDaily && res.alreadySolved) {
            setSolved(true);
            setMessage('✅ Сегодняшний пазл уже решён');
            setDaily(prev => prev
              ? {
                  streak: typeof res.dailyStreak === 'number' ? res.dailyStreak : prev.streak,
                  bestStreak: typeof res.bestDailyStreak === 'number' ? res.bestDailyStreak : prev.bestStreak,
                  solvedToday: true,
                }
              : prev);
            return;
          }
          setMessage(`❌ ${res.error}`);
          return;
        }
        if (!res?.success) return;

        const newBoard = board.map(r => [...r]);
        newBoard[row][col] = 'red';
        setBoard(newBoard);
        setLastPickedTile(cell as Tile);
        setSolved(true);
        playMoveSound();
        playWinSound();
        if (isDaily) {
          setDaily(prev => ({
            streak: typeof res.dailyStreak === 'number' ? res.dailyStreak : (prev?.streak ?? 0),
            bestStreak: typeof res.bestDailyStreak === 'number' ? res.bestDailyStreak : (prev?.bestStreak ?? 0),
            solvedToday: true,
          }));
          setMessage(`🎉 Ежедневный пазл решён! Серия: ${res.dailyStreak ?? 0}`);
        } else {
          setMessage(
            puzzle.type === 'block'
              ? '🎉 Вы заблокировали соперника!'
              : '🎉 Пазл решён!',
          );
        }
        if (typeof res.puzzlesSolved === 'number') {
          setTotalSolved(res.puzzlesSolved);
        }
      },
    );
  }, [puzzle, board, lastPickedTile, solved, socket, playerId, isDaily]);

  const handleReset = () => {
    if (!puzzle) return;
    solvingRef.current = false;
    setBoard(puzzle.board.map(row => [...row]));
    setLastPickedTile(puzzle.lastPickedTile);
    setSolved(false);
    setMessage('');
    setShowHint(false);
  };

  const handleNextPuzzle = () => {
    requestPuzzle();
  };

  const validMovesForDisplay = Array(4).fill(null).map(() => Array(4).fill(false));

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
      style={{ ...styles.container, outline: 'none' }}
    >
      <header style={styles.header}>
        <h2 id={titleId} style={styles.title}>
          {isDaily ? '📅 Ежедневный пазл' : `🎯 ${difficultyLabel[mode.difficulty]}`}
        </h2>
        <button onClick={onClose} style={styles.closeBtn} aria-label="Закрыть пазл">✕</button>
      </header>

      <div style={styles.content}>
        {loading && <p style={styles.loading} role="status" aria-live="polite">Генерация пазла...</p>}

        {error && (
          <div style={styles.errorBox} role="alert">
            <p style={styles.errorText}>⚠️ {error}</p>
            <button onClick={requestPuzzle} style={styles.primaryBtn}>Попробовать снова</button>
          </div>
        )}

        {!loading && !error && puzzle && board && (
          <>
            {isDaily && daily && (
              <div style={styles.dailyStats} role="status" aria-live="polite">
                <span>🔥 Серия: {daily.streak}</span>
                <span>🏆 Рекорд: {daily.bestStreak}</span>
                {daily.solvedToday && <span>✅ Решён сегодня</span>}
              </div>
            )}

            <div style={styles.boardWrapper}>
              <Board
                board={board}
                validMoves={validMovesForDisplay}
                onClick={handleCellClick}
                currentPlayer="red"
                myColor="red"
                lastMove={null}
                hostSkin={skin}
                guestSkin={skin}
                shake={false}
                clickableCells={solved
                  ? validMovesForDisplay
                  : board.map(row =>
                      row.map(cell => !!cell && typeof cell !== 'string')
                    )}
              />
              <LastPickedTile tile={lastPickedTile} />
            </div>

            {message && (
              <p
                role="status"
                aria-live="polite"
                style={{
                  ...styles.message,
                  color: solved ? 'var(--accent-2)' : message.startsWith('❌') ? 'var(--timer-low)' : 'var(--accent)',
                }}
              >
                {message}
              </p>
            )}

            <div style={styles.hintRow}>
              <button onClick={() => setShowHint(!showHint)} style={styles.hintBtn}>
                💡 Подсказка
              </button>
            </div>
            {showHint && <p style={styles.hintText}>{puzzle.hint}</p>}

            {totalSolved !== null && solved && (
              <p style={styles.totalSolved} role="status" aria-live="polite">Всего решено: {totalSolved}</p>
            )}

            <div style={styles.buttonRow}>
              {!solved && (
                <button onClick={handleReset} style={styles.secondaryBtn}>
                  🔄 Сброс
                </button>
              )}
              {solved && !isDaily && (
                <button onClick={handleNextPuzzle} style={styles.primaryBtn}>
                  ➡️ Следующий пазл
                </button>
              )}
              <button onClick={onChangeDifficulty} style={styles.secondaryBtn}>
                ← Сменить режим
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  container: {
    position: 'fixed',
    inset: 0,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'auto',
    background: 'var(--bg)',
    backgroundImage: 'var(--bg-decor-1), var(--bg-decor-2)',
    backgroundAttachment: 'fixed',
    backgroundSize: 'cover',
    zIndex: 2000,
    color: 'var(--text)',
    fontFamily: '"Inter", "Segoe UI", sans-serif',
  },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '8px',
    padding: 'clamp(12px, 3vw, 20px) clamp(12px, 4vw, 24px)',
    background: 'var(--card-bg)',
    borderBottom: '1px solid var(--border)',
    backdropFilter: 'blur(20px)',
    WebkitBackdropFilter: 'blur(20px)',
  },
  title: {
    margin: 0,
    fontSize: 'clamp(16px, 4.5vw, 20px)',
    fontWeight: 600,
    letterSpacing: '0.5px',
  },
  closeBtn: {
    background: 'none',
    border: 'none',
    fontSize: '22px',
    cursor: 'pointer',
    color: 'var(--secondary-text)',
    padding: '4px 8px',
    minWidth: '44px',
    minHeight: '44px',
    borderRadius: '8px',
    flexShrink: 0,
  },
  content: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 'clamp(14px, 4vw, 24px) clamp(10px, 4vw, 20px)',
    gap: 'clamp(10px, 3vw, 16px)',
    boxSizing: 'border-box',
    width: '100%',
  },
  loading: { fontSize: '16px', color: 'var(--secondary-text)', fontStyle: 'italic' },
  dailyStats: {
    display: 'flex',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: '10px 18px',
    padding: '10px 16px',
    borderRadius: '12px',
    background: 'rgba(232, 165, 192, 0.08)',
    border: '1px solid rgba(232, 165, 192, 0.3)',
    fontSize: '13px',
    fontWeight: 600,
    color: 'var(--text)',
  },
  errorBox: {
    padding: '20px',
    background: 'rgba(231, 76, 60, 0.1)',
    border: '1px solid rgba(231, 76, 60, 0.3)',
    borderRadius: '16px',
    textAlign: 'center',
  },
  errorText: { color: 'var(--timer-low)', marginBottom: '16px', fontSize: '14px' },
  boardWrapper: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    width: '100%',
    maxWidth: '408px',
  },
  message: {
    fontSize: '14px',
    fontWeight: 500,
    textAlign: 'center',
    minHeight: '20px',
    letterSpacing: '0.3px',
  },
  hintRow: { display: 'flex', justifyContent: 'center', marginTop: '4px' },
  hintBtn: {
    padding: '8px 16px',
    minHeight: '44px',
    borderRadius: '12px',
    border: '1px solid var(--border)',
    background: 'rgba(255,255,255,0.03)',
    color: 'var(--text)',
    cursor: 'pointer',
    fontSize: '12px',
    fontWeight: 500,
  },
  hintText: {
    maxWidth: '500px',
    padding: '14px 18px',
    background: 'rgba(232, 165, 192, 0.1)',
    border: '1px solid rgba(232, 165, 192, 0.3)',
    borderRadius: '12px',
    fontSize: '13px',
    lineHeight: 1.5,
    color: 'var(--text)',
    fontStyle: 'italic',
    textAlign: 'center',
  },
  totalSolved: {
    fontSize: '13px',
    color: 'var(--accent)',
    fontWeight: 600,
    letterSpacing: '0.5px',
  },
  buttonRow: {
    display: 'flex',
    gap: '10px',
    flexWrap: 'wrap',
    justifyContent: 'center',
    marginTop: '8px',
  },
  primaryBtn: {
    padding: '11px 24px',
    minHeight: '44px',
    borderRadius: '12px',
    border: 'none',
    background: 'var(--btn-bg)',
    color: 'var(--btn-text)',
    cursor: 'pointer',
    fontSize: '13px',
    fontWeight: 600,
    boxShadow: '0 4px 20px rgba(232,165,192,0.3)',
  },
  secondaryBtn: {
    padding: '11px 24px',
    minHeight: '44px',
    borderRadius: '12px',
    border: '1px solid var(--border)',
    background: 'rgba(255,255,255,0.03)',
    color: 'var(--text)',
    cursor: 'pointer',
    fontSize: '13px',
    fontWeight: 500,
  },
};

export default PuzzleGame;