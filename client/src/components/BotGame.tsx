import React, { useState, useEffect, useCallback, useRef, useId } from 'react';
import Board from './Board';
import Timer from './Timer';
import LastPickedTile from './LastPickedTile';
import { initBoard, checkWin, isValidMove } from '../game/gameLogic';
import { chooseBotMove, getValidMoves, isBoardFull } from '../game/botLogic';
import { Tile, Board as BoardType, GameStatus } from '../types/game';
import { playMoveSound, playWinSound, playLoseSound, playDrawSound, initAudio } from '../utils/sound';
import { useTheme } from '../contexts/ThemeContext';
import ConfirmDialog from './ConfirmDialog';
import { useModalA11y } from '../hooks/useModalA11y';

interface BotGameProps {
  onClose: () => void;
  difficulty: 'easy' | 'medium' | 'hard';
}

const TURN_DURATION = 30_000;

const difficultyLabel: Record<'easy' | 'medium' | 'hard', string> = {
  easy: '🟢 Лёгкий',
  medium: '🟡 Средний',
  hard: '🔴 Сложный',
};

const BotGame: React.FC<BotGameProps> = ({ onClose, difficulty }) => {
  const { skin } = useTheme();

  const [board, setBoard] = useState<BoardType>(() => initBoard());
  const [lastPickedTile, setLastPickedTile] = useState<Tile | null>(null);
  const [lastMove, setLastMove] = useState<{ row: number; col: number } | null>(null);
  const [currentPlayer, setCurrentPlayer] = useState<'red' | 'black'>('red');
  const [status, setStatus] = useState<GameStatus>('playing');
  const [message, setMessage] = useState('');
  const [waitingBot, setWaitingBot] = useState(false);
  const [gameOver, setGameOver] = useState(false);
  const [confirmExitOpen, setConfirmExitOpen] = useState(false);
  const [turnStartedAt, setTurnStartedAt] = useState(Date.now());
  const containerRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  const playerColor: 'red' | 'black' = 'red';
  const botColor: 'red' | 'black' = 'black';

  const boardRef = useRef(board);
  const lastPickedTileRef = useRef(lastPickedTile);
  useEffect(() => { boardRef.current = board; }, [board]);
  useEffect(() => { lastPickedTileRef.current = lastPickedTile; }, [lastPickedTile]);

  useEffect(() => {
    if (currentPlayer !== botColor || status !== 'playing' || gameOver) return;
    setWaitingBot(true);
    const timer = setTimeout(() => {
      const cb = boardRef.current;
      const cl = lastPickedTileRef.current;
      const chosenMove = chooseBotMove(cb, difficulty, botColor, playerColor, cl);
      if (!chosenMove) {
        setStatus('finished'); setGameOver(true);
        if (isBoardFull(cb)) {
          setMessage('Ничья!');
          playDrawSound();
        } else {
          setMessage('🎉 Вы победили (бот заблокирован)!');
          playWinSound();
        }
        setWaitingBot(false); return;
      }
      const { row, col, tile } = chosenMove;
      const nb = cb.map(r => [...r]);
      nb[row][col] = botColor;
      setBoard(nb);
      setLastPickedTile(tile);
      setLastMove({ row, col });
      setMessage('');
      playMoveSound();
      if (checkWin(nb, botColor)) {
        setStatus('finished'); setGameOver(true);
        setMessage('🤖 Бот победил!');
        playLoseSound(); setWaitingBot(false); return;
      }
      const isFull = isBoardFull(nb);
      if (isFull) {
        setStatus('finished'); setGameOver(true);
        setMessage('Ничья!'); playDrawSound(); setWaitingBot(false); return;
      }
      let hasPlayerMove = false;
      for (let r = 0; r < 4 && !hasPlayerMove; r++) for (let c = 0; c < 4 && !hasPlayerMove; c++) {
        if (isValidMove(nb, r, c, tile)) hasPlayerMove = true;
      }
      if (!hasPlayerMove) {
        setStatus('finished'); setGameOver(true);
        setMessage('🤖 Бот победил (вы заблокированы)!');
        playLoseSound(); setWaitingBot(false); return;
      }
      setCurrentPlayer(playerColor);
      setTurnStartedAt(Date.now());
      setWaitingBot(false);
    }, 400);
    return () => { clearTimeout(timer); setWaitingBot(false); };
  }, [currentPlayer, status, gameOver, botColor, playerColor, difficulty]);

  const handlePlayerMove = useCallback((row: number, col: number) => {
    if (status !== 'playing' || currentPlayer !== playerColor || gameOver) return;
    initAudio();
    const cell = board[row][col];
    if (!cell || typeof cell === 'string') return;
    if (!isValidMove(board, row, col, lastPickedTile)) {
      setMessage('❌ Неправильный ход');
      setTimeout(() => setMessage(''), 1000);
      return;
    }
    setMessage('');
    const nb = board.map(r => [...r]);
    nb[row][col] = playerColor;
    setBoard(nb);
    setLastPickedTile(cell as Tile);
    setLastMove({ row, col });
    playMoveSound();
    if (checkWin(nb, playerColor)) {
      setStatus('finished'); setGameOver(true);
      setMessage('🎉 Вы победили!'); playWinSound(); return;
    }
    const isFull = isBoardFull(nb);
    if (isFull) {
      setStatus('finished'); setGameOver(true);
      setMessage('Ничья!'); playDrawSound(); return;
    }
    setCurrentPlayer(botColor);
    setTurnStartedAt(Date.now());
  }, [board, currentPlayer, lastPickedTile, status, gameOver, playerColor, botColor]);

  // Ограничение времени хода игрока: по истечении 30 секунд ход переходит боту.
  useEffect(() => {
    if (currentPlayer !== playerColor || status !== 'playing' || gameOver) return;
    const elapsed = Date.now() - turnStartedAt;
    const remaining = Math.max(0, TURN_DURATION - elapsed);
    const timeout = setTimeout(() => {
      setMessage('⏰ Время вышло — ход переходит боту');
      setCurrentPlayer(botColor);
      setTurnStartedAt(Date.now());
    }, remaining);
    return () => clearTimeout(timeout);
  }, [currentPlayer, status, gameOver, turnStartedAt, playerColor, botColor]);

  const resetGame = () => {
    initAudio();
    setBoard(initBoard());
    setLastPickedTile(null);
    setLastMove(null);
    setCurrentPlayer('red');
    setStatus('playing');
    setMessage('');
    setGameOver(false);
    setTurnStartedAt(Date.now());
    setWaitingBot(false);
  };

  const handleExit = () => setConfirmExitOpen(true);
  const confirmExit = () => { setConfirmExitOpen(false); onClose(); };

  useModalA11y(containerRef, handleExit);

  const validMovesForDisplay = (() => {
    if (currentPlayer !== playerColor || status !== 'playing' || gameOver) {
      return Array(4).fill(null).map(() => Array(4).fill(false));
    }
    const moves = getValidMoves(board, lastPickedTile);
    const display = Array(4).fill(null).map(() => Array(4).fill(false));
    moves.forEach(m => { display[m.row][m.col] = true; });
    return display;
  })();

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
        <h2 id={titleId} style={styles.title}>🤖 Игра с ботом — {difficultyLabel[difficulty]}</h2>
        <button onClick={handleExit} style={styles.closeBtn} aria-label="Закрыть игру с ботом">✕</button>
      </header>
      <div style={styles.statusBar}>
        <span style={{ fontSize: 14 }}>Вы — 🔴 красные, Бот — ⚫ чёрные</span>
      </div>
      <div style={styles.gameArea}>
        <div style={styles.boardWrapper}>
          <Board
            board={board}
            validMoves={validMovesForDisplay}
            onClick={handlePlayerMove}
            currentPlayer={currentPlayer}
            myColor={playerColor}
            lastMove={lastMove}
            hostSkin={skin}
            guestSkin={skin}
            shake={false}
          />
          <LastPickedTile tile={lastPickedTile} />
        </div>
        <div style={styles.infoPanel}>
          {status === 'playing' && (
            <div style={styles.turnInfo}>
              <p role="status" aria-live="polite">
                {currentPlayer === playerColor ? '☀️ Ваш ход' : '🌙 Ход бота...'}
              </p>
              {currentPlayer === playerColor && <Timer turnStartedAt={turnStartedAt} turnDuration={TURN_DURATION} />}
              {waitingBot && <p style={{ fontSize: 13 }}>Бот думает...</p>}
              {message && (
                <p style={styles.statusMessage} role="status" aria-live="polite">{message}</p>
              )}
            </div>
          )}
          {gameOver && (
            <div style={styles.gameOverPanel}>
              <p style={styles.message} role="status" aria-live="polite">{message}</p>
              <button onClick={resetGame} style={styles.playAgainBtn}>Сыграть ещё</button>
            </div>
          )}
          <div style={styles.buttons}>
            <button onClick={resetGame} style={styles.resetBtn}>Начать заново</button>
            <button onClick={handleExit} style={styles.exitBtn}>Выйти в меню</button>
          </div>
        </div>
      </div>
      <ConfirmDialog
        open={confirmExitOpen}
        title="Выйти из игры с ботом?"
        message="Текущая игра будет потеряна. Вы уверены?"
        onConfirm={confirmExit}
        onCancel={() => setConfirmExitOpen(false)}
      />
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
    zIndex: 2000,
    color: 'var(--text)',
    fontFamily: '"Inter", "Segoe UI", sans-serif',
    backgroundColor: 'var(--bg)',
    backgroundImage: 'var(--bg-decor-1), var(--bg-decor-2)',
    backgroundAttachment: 'fixed',
    backgroundSize: 'cover',
  },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '20px 24px',
    background: 'var(--card-bg)',
    borderBottom: '1px solid var(--border)',
    backdropFilter: 'blur(20px)',
    WebkitBackdropFilter: 'blur(20px)',
  },
  title: {
    margin: 0,
    fontSize: 'clamp(17px, 4.5vw, 22px)',
    fontWeight: 600,
    color: 'var(--text)',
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
    transition: 'all 0.2s',
    flexShrink: 0,
  },
  statusBar: {
    textAlign: 'center',
    padding: '10px 16px',
    background: 'var(--card-bg)',
    borderBottom: '1px solid var(--border)',
    fontSize: '12px',
    color: 'var(--secondary-text)',
    letterSpacing: '1px',
    backdropFilter: 'blur(20px)',
    WebkitBackdropFilter: 'blur(20px)',
  },
  gameArea: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 'clamp(14px, 4vw, 24px) clamp(10px, 4vw, 20px)',
    gap: 'clamp(14px, 4vw, 24px)',
    boxSizing: 'border-box',
    width: '100%',
  },
  boardWrapper: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    width: '100%',
    maxWidth: '408px',
  },
  infoPanel: {
    textAlign: 'center',
    minWidth: 'min(260px, 100%)',
    maxWidth: '420px',
  },
  turnInfo: {
    marginBottom: '16px',
    color: 'var(--text)',
    fontSize: '14px',
    letterSpacing: '1px',
  },
  statusMessage: {
    margin: '8px 0 0',
    fontSize: '13px',
    fontWeight: 600,
    color: 'var(--accent)',
  },
  gameOverPanel: {
    marginBottom: '16px',
    padding: '16px 20px',
    background: 'var(--card-bg)',
    borderRadius: '16px',
    border: '1px solid var(--border)',
    backdropFilter: 'blur(20px)',
    WebkitBackdropFilter: 'blur(20px)',
  },
  message: {
    fontSize: '16px',
    fontWeight: 600,
    marginBottom: '14px',
    color: 'var(--text)',
  },
  playAgainBtn: {
    padding: '12px 28px',
    minHeight: '44px',
    borderRadius: '12px',
    border: 'none',
    background: 'var(--btn-bg)',
    color: 'var(--btn-text)',
    fontWeight: 600,
    fontSize: '14px',
    cursor: 'pointer',
    boxShadow: '0 4px 20px rgba(232,165,192,0.3)',
    transition: 'all 0.2s',
  },
  buttons: {
    display: 'flex',
    gap: '10px',
    justifyContent: 'center',
    flexWrap: 'wrap',
  },
  resetBtn: {
    padding: '11px 22px',
    minHeight: '44px',
    borderRadius: '12px',
    border: '1px solid var(--border)',
    background: 'rgba(255,255,255,0.03)',
    color: 'var(--text)',
    cursor: 'pointer',
    fontSize: '13px',
    fontWeight: 500,
    transition: 'all 0.2s',
  },
  exitBtn: {
    padding: '11px 22px',
    minHeight: '44px',
    borderRadius: '12px',
    border: 'none',
    background: 'var(--btn-bg)',
    color: 'var(--btn-text)',
    cursor: 'pointer',
    fontSize: '13px',
    fontWeight: 600,
    boxShadow: '0 4px 16px rgba(232,165,192,0.3)',
    transition: 'all 0.2s',
  },
};

export default BotGame;