import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useSocket } from '../hooks/useSocket';
import { GameState, ValidMoves, Tile } from '../types/game';
import Board from './Board';
import Timer from './Timer';
import LastPickedTile from './LastPickedTile';
import { playMoveSound, playWinSound, playLoseSound, playDrawSound, initAudio, playJoinSound } from '../utils/sound';
import Chat from './Chat';
import Profile from './Profile';
import RoomList from './RoomList';
import Settings from './Settings';
import ConfirmDialog from './ConfirmDialog';
import { useTheme } from '../contexts/ThemeContext';
import RulesModal from './RulesModal';
import TutorialGame from './TutorialGame';
import BotGame from './BotGame';
import PuzzleGame from './PuzzleGame';
import PuzzleList from './PuzzleList';
import Onboarding from './Onboarding';
import ModalTrap from './ModalTrap';
import { PuzzleDifficulty } from '../types/game';
import { getRoundActionLabel, getSeriesStatusText } from '../game/seriesUi';

const SERVER_URL = import.meta.env.VITE_SERVER_URL || 'http://localhost:4000';
const MOBILE_BREAKPOINT = 1024;

function getOrCreatePlayerId(): string {
  let id = localStorage.getItem('okiya_playerId');
  if (!id) {
    id = crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 15);
    localStorage.setItem('okiya_playerId', id);
  }
  return id;
}

function getSavedNick(): string | null {
  return localStorage.getItem('okiya_nick');
}

const Game: React.FC = () => {
  const { socket, connected, isOnline } = useSocket(SERVER_URL);
  const [gameState, setGameState] = useState<GameState | null>(null);
  const [roomId, setRoomId] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [personalGameOver, setPersonalGameOver] = useState<string | null>(null);
  const [waitingRestart, setWaitingRestart] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showRoomList, setShowRoomList] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [vsAnimation, setVsAnimation] = useState<{ nick1: string; nick2: string } | null>(null);
  const [isPrivate, setIsPrivate] = useState(false);
  const [confirmExitOpen, setConfirmExitOpen] = useState(false);
  const [opponentTyping, setOpponentTyping] = useState(false);
  const [shakeBoard, setShakeBoard] = useState(false);
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const joinInputRef = useRef<HTMLInputElement>(null);
  const messageTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [showRules, setShowRules] = useState(false);
  const playerId = useMemo(() => getOrCreatePlayerId(), []);
  const [nick, setNick] = useState(() => getSavedNick() || '');
  const { skin: localSkin } = useTheme();
  const [isMobile, setIsMobile] = useState(window.innerWidth <= MOBILE_BREAKPOINT);
  const [showTutorial, setShowTutorial] = useState(false);
  const [showBotGame, setShowBotGame] = useState(false);
  const [showPuzzles, setShowPuzzles] = useState(false);
  const [puzzleDifficulty, setPuzzleDifficulty] = useState<PuzzleDifficulty | null>(null);
  const [botDifficulty, setBotDifficulty] = useState<'easy' | 'medium' | 'hard'>('medium');
  const [showOnboarding, setShowOnboarding] = useState<boolean>(
    () => !localStorage.getItem('okiya_onboarded')
  );

  useEffect(() => {
    if (gameState?.isSpectator && gameState.status === 'playing') {
      document.title = `👁 ${gameState.nickRed} vs ${gameState.nickBlack} — Окийя`;
    } else if (gameState && gameState.status === 'playing' && gameState.myColor) {
      document.title = gameState.currentPlayer === gameState.myColor
        ? '☀️ Ваш ход — Окийя'
        : '🌙 Ход соперника — Окийя';
    } else {
      document.title = 'Окийя — онлайн';
    }
    return () => { document.title = 'Окийя — онлайн'; };
  }, [gameState?.currentPlayer, gameState?.myColor, gameState?.status, gameState?.isSpectator, gameState?.nickRed, gameState?.nickBlack]);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth <= MOBILE_BREAKPOINT);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    return () => {
      if (messageTimerRef.current) clearTimeout(messageTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const roomFromUrl = params.get('room');
    if (roomFromUrl && roomFromUrl.length === 4) {
      setJoinCode(roomFromUrl.toUpperCase());
      setShowJoinModal(true);
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);


  useEffect(() => {
    if (showJoinModal && joinInputRef.current) {
      joinInputRef.current.focus();
    }
  }, [showJoinModal]);

  const ensureNick = (): string => {
    if (nick) return nick;
    const newNick = prompt('Придумайте себе постоянный никнейм (не более 12 символов)') || 'Игрок';
    const trimmed = newNick.slice(0, 12);
    localStorage.setItem('okiya_nick', trimmed);
    setNick(trimmed);
    return trimmed;
  };

  const clearSavedRoom = () => {
    localStorage.removeItem('okiya_roomId');
    localStorage.removeItem('okiya_playerToken');
  };

  const backToMenu = () => {
    if (gameState?.isSpectator) {
      if (socket && roomId) socket.emit('leave_room', roomId);
      clearSavedRoom();
      setGameState(null);
      setRoomId(null);
      setMessage('');
      return;
    }
    setConfirmExitOpen(true);
  };

  const handleConfirmExit = () => {
    setConfirmExitOpen(false);
    if (socket && roomId) {
      socket.emit('leave_room', roomId);
    }
    clearSavedRoom();
    setGameState(null);
    setRoomId(null);
    setMessage('');
    setPersonalGameOver(null);
    setWaitingRestart(false);
    setReconnecting(false);
    setOpponentTyping(false);
  };

  const copyRoomCode = () => {
    if (!roomId) return;
    const url = `${window.location.origin}?room=${roomId}`;
    const showCopyResult = (text: string) => {
      if (messageTimerRef.current) clearTimeout(messageTimerRef.current);
      setMessage(text);
      messageTimerRef.current = setTimeout(() => {
        setMessage(prev => (prev === text ? '' : prev));
        messageTimerRef.current = null;
      }, 2000);
    };
    if (!navigator.clipboard?.writeText) {
      showCopyResult('Не удалось скопировать ссылку');
      return;
    }
    navigator.clipboard.writeText(url)
      .then(() => showCopyResult('Ссылка на комнату скопирована!'))
      .catch(() => showCopyResult('Не удалось скопировать ссылку'));
  };

  // 1) Баннер «переподключение» — только UX, никаких emit.
  // Не кладём reconnecting в зависимости, иначе таймаут 5с запускает эффект
  // заново и баннер «Переподключение...» висит бесконечно.
  useEffect(() => {
    if (!connected && roomId) {
      setReconnecting(true);
      setMessage('Потеряно соединение с сервером. Переподключение...');
      const timeout = setTimeout(() => {
        if (!connected) {
          setMessage('Не удалось переподключиться. Обновите страницу.');
          setReconnecting(false);
        }
      }, 5000);
      return () => clearTimeout(timeout);
    }
    if (connected) {
      setReconnecting(false);
      setMessage(prev => (
        prev === 'Потеряно соединение с сервером. Переподключение...' ||
        prev === 'Не удалось переподключиться. Обновите страницу.'
          ? ''
          : prev
      ));
    }
  }, [connected, roomId]);

  // 2) Ровно один reconnect_room на каждое новое соединение (по socket.id).
  // Это закрывает и «F5», и «временная потеря сети», без двойного emit.
  const lastSocketIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!socket || !connected) return;
    const currentId = socket.id;
    if (!currentId) return;
    if (lastSocketIdRef.current === currentId) return;
    lastSocketIdRef.current = currentId;

    const savedRoomId = localStorage.getItem('okiya_roomId');
    const savedToken = localStorage.getItem('okiya_playerToken');
    if (!savedRoomId || !savedToken) return;

    socket.emit('reconnect_room', savedRoomId, savedToken, (res: any) => {
      if (res?.error) {
        clearSavedRoom();
        setMessage(res.error);
        setGameState(null);
        setRoomId(null);
      } else {
        setRoomId(savedRoomId);
        setMessage('');
      }
    });
  }, [socket, connected]);

  const createRoom = (maxWins: number) => {
    initAudio();
    const n = ensureNick();
    socket?.emit('create_room', { maxWins, playerId, nick: n, skin: localSkin, isPrivate }, (res: any) => {
      if (res.roomId) {
        localStorage.setItem('okiya_roomId', res.roomId);
        localStorage.setItem('okiya_playerToken', res.playerToken);
        setRoomId(res.roomId);
        setGameState(res.state);
        setMessage('');
        setPersonalGameOver(null);
        setWaitingRestart(false);
        setOpponentTyping(false);
      }
    });
  };

  const joinRoom = (code?: string) => {
    const id = code || joinCode;
    if (!id) return;
    initAudio();
    const n = ensureNick();
    if (!socket) {
      setMessage('Нет соединения с сервером');
      return;
    }
    socket.emit('join_room', { roomId: id, playerId, nick: n, skin: localSkin }, (res: any) => {
      if (res.error) {
        setMessage(res.error);
      } else {
        localStorage.setItem('okiya_roomId', id);
        localStorage.setItem('okiya_playerToken', res.playerToken);
        setRoomId(id);
        setGameState(res.state);
        setMessage('');
        setPersonalGameOver(null);
        setWaitingRestart(false);
        setOpponentTyping(false);
      }
    });
  };

  const spectateRoom = (roomIdToSpectate: string) => {
    if (!socket) {
      setMessage('Нет соединения с сервером');
      return;
    }
    initAudio();
    socket.emit('spectate_room', { roomId: roomIdToSpectate, playerId }, (res: any) => {
      if (res?.error) {
        setMessage(res.error);
        return;
      }
      // Зритель не сохраняет token — при F5 не переподключится
      localStorage.setItem('okiya_roomId', roomIdToSpectate);
      localStorage.removeItem('okiya_playerToken');
      setRoomId(roomIdToSpectate);
      setGameState(res.state);
      setMessage('');
      setPersonalGameOver(null);
      setWaitingRestart(false);
      setOpponentTyping(false);
    });
  };

  const validMoves: ValidMoves = useMemo(() => {
    if (!gameState || gameState.status !== 'playing' || gameState.myColor !== gameState.currentPlayer) {
      return Array(4).fill(null).map(() => Array(4).fill(false));
    }
    const { board, lastPickedTile } = gameState;
    const moves: boolean[][] = Array(4).fill(null).map(() => Array(4).fill(false));
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        const cell = board[r][c];
        if (!cell || typeof cell === 'string') continue;
        if (!lastPickedTile) {
          if (r === 0 || r === 3 || c === 0 || c === 3) moves[r][c] = true;
        } else {
          const tile = cell as Tile;
          if (tile.plant === lastPickedTile.plant || tile.symbol === lastPickedTile.symbol) {
            moves[r][c] = true;
          }
        }
      }
    }
    return moves;
  }, [gameState]);

  const handleCellClick = useCallback((row: number, col: number) => {
    initAudio();
    if (!socket || !roomId || !gameState || gameState.status !== 'playing') return;
    if (gameState.myColor !== gameState.currentPlayer) {
      setMessage('Сейчас не ваш ход');
      return;
    }
    socket.emit('move', roomId, row, col, (res: any) => {
      if (res?.error) {
        setMessage(res.error);
      } else {
        setMessage('');
        playMoveSound();
      }
    });
  }, [socket, roomId, gameState]);

  const handleRestartRound = () => {
    if (!socket || !roomId) return;
    setWaitingRestart(true);
    socket.emit('restart_round', roomId, (res: any) => {
      if (res?.error) setWaitingRestart(false);
    });
  };

  const handleStartNewSeries = () => {
    if (!socket || !roomId) return;
    setWaitingRestart(true);
    socket.emit('reset_room', roomId, (res: any) => {
      if (res?.error) setWaitingRestart(false);
    });
  };

  const handleForfeit = () => {
    if (!socket || !roomId || !gameState || gameState.status !== 'playing') return;
    if (window.confirm('Вы уверены, что хотите сдаться? Вам будет засчитано поражение.')) {
      socket.emit('forfeit', roomId, (res: any) => {
        if (res?.error) setMessage(res.error);
      });
    }
  };

  const handleChatSend = (text: string) => {
    if (socket && roomId) {
      socket.emit('chat_message', roomId, text);
    }
  };

  // Стабильный ref с актуальным gameState — чтобы обработчики не пересоздавались
  const gameStateRef = useRef<GameState | null>(gameState);
  useEffect(() => { gameStateRef.current = gameState; }, [gameState]);
  const roomIdRef = useRef<string | null>(roomId);
  useEffect(() => { roomIdRef.current = roomId; }, [roomId]);

  useEffect(() => {
    if (!socket) return;

    const onGameState = (state: GameState) => {
      const prev = gameStateRef.current;
      if (state.status === 'playing' && prev?.status === 'finished') {
        setPersonalGameOver(null);
        setWaitingRestart(false);
        setMessage('');
        setOpponentTyping(false);
      }
      gameStateRef.current = state;
      setGameState(state);
    };

    const onGameOver = (data: { winner: string; yourResult: string; seriesWinner: string | null }) => {
      if (data.yourResult === 'win') playWinSound();
      else if (data.yourResult === 'lose') playLoseSound();
      else if (data.yourResult === 'draw') playDrawSound();

      setShakeBoard(true);
      setTimeout(() => setShakeBoard(false), 500);

      let text = '';
      if (data.yourResult === 'win') text = '🎉 Вы выиграли!';
      else if (data.yourResult === 'lose') text = 'Поражение. Победил соперник';
      else if (data.yourResult === 'draw') text = 'Ничья';

      const gs = gameStateRef.current;
      if (data.seriesWinner) {
        const iAmHost = gs?.isHost;
        if ((data.seriesWinner === 'host' && iAmHost) || (data.seriesWinner === 'guest' && !iAmHost)) {
          text += ' 🏆 Вы выиграли серию!';
        } else {
          text += ' Серия проиграна.';
        }
      }
      // Комнату не закрываем: после партии доступны следующая партия,
      // реванш или новая серия, а сохранённые roomId/token нужны для F5.
      setPersonalGameOver(text);
    };

    const onOpponentJoined = (data: { nick1: string; nick2: string }) => {
      playJoinSound();
      const rid = roomIdRef.current;
      if (rid) socket.emit('clear_chat', rid);
      setVsAnimation(data);
      setTimeout(() => setVsAnimation(null), 2500);
    };

    const onChatCleared = () => {
      setGameState(prev => (prev ? { ...prev, messages: [] } : null));
    };

    const onOpponentTyping = (isTyping: boolean) => setOpponentTyping(isTyping);

    const onRoomClosed = (data: { reason: string }) => {
      setMessage(`Комната закрыта: ${data.reason}`);
      clearSavedRoom();
      setGameState(null);
      setRoomId(null);
      setPersonalGameOver(null);
      setWaitingRestart(false);
      setOpponentTyping(false);
    };

    socket.on('game_state', onGameState);
    socket.on('game_over', onGameOver);
    socket.on('opponent_joined', onOpponentJoined);
    socket.on('chat_cleared', onChatCleared);
    socket.on('opponent_typing', onOpponentTyping);
    socket.on('room_closed', onRoomClosed);

    return () => {
      socket.off('game_state', onGameState);
      socket.off('game_over', onGameOver);
      socket.off('opponent_joined', onOpponentJoined);
      socket.off('chat_cleared', onChatCleared);
      socket.off('opponent_typing', onOpponentTyping);
      socket.off('room_closed', onRoomClosed);
    };
  }, [socket]);

  let content = null;

  if (!isOnline) {
    content = (
      <div style={styles.centered}>
        <span style={{ fontSize: '64px', marginBottom: '20px' }}>🌙</span>
        <h2 style={{ fontSize: '24px', fontWeight: 300, letterSpacing: '4px', marginBottom: '12px' }}>
          НЕТ СЕТИ
        </h2>
        <p style={{ color: 'var(--secondary-text)', fontSize: '14px', maxWidth: '340px', textAlign: 'center' }}>
          Проверьте подключение к интернету. Мы переподключимся автоматически.
        </p>
      </div>
    );
  } else if (!connected) {
    content = (
      <div style={styles.centered}>
        <div className="spinner"></div>
        <p>Подключение к серверу...</p>
      </div>
    );
  } else if (!gameState) {
  content = (
    <div style={styles.lobbyContainer}>
      <div style={styles.lobbyCard}>
        <h1 style={styles.title}>Окийя</h1>
        <p style={styles.subtitle}>изящная дуэльная игра</p>
        {nick && (
          <p style={styles.playerName}>
            Вы: <strong style={styles.playerNameStrong}>{nick}</strong>
          </p>
        )}

        {/* ═══════════════════════════════════════════════ */}
        {/* 🎮 СЕКЦИЯ: ИГРАТЬ С ДРУГОМ                    */}
        {/* ═══════════════════════════════════════════════ */}
        <div style={styles.lobbySection}>
          <div style={styles.sectionHeader}>
            <span style={styles.sectionIcon}>🎮</span>
            <span style={styles.sectionTitle}>Играть с другом</span>
          </div>

          <div style={styles.buttonGroup}>
            <button onClick={() => createRoom(1)} style={styles.primaryBtn}>Одна игра</button>
            <button onClick={() => createRoom(3)} style={styles.primaryBtn}>До 3 побед</button>
            <button onClick={() => createRoom(5)} style={styles.primaryBtn}>До 5 побед</button>
          </div>

          <label style={{
            ...styles.privateCard,
            borderColor: isPrivate ? 'rgba(232,165,192,0.6)' : 'var(--border)',
            background: isPrivate ? 'rgba(232,165,192,0.08)' : 'rgba(255,255,255,0.03)',
          }}>
            <input
              type="checkbox"
              checked={isPrivate}
              onChange={(e) => setIsPrivate(e.target.checked)}
              style={styles.hiddenCheckbox}
            />
            <span style={styles.privateCardIcon}>{isPrivate ? '🔒' : '🔓'}</span>
            <div style={styles.privateCardText}>
              <span style={styles.privateCardTitle}>Приватная комната</span>
              <span style={styles.privateCardHint}>Только по коду — не видна в списке</span>
            </div>
            <span style={{
              ...styles.privateToggleDot,
              background: isPrivate ? 'var(--accent)' : 'transparent',
              borderColor: isPrivate ? 'var(--accent)' : 'var(--border)',
            }}>
              {isPrivate && <span style={styles.privateToggleDotInner} />}
            </span>
          </label>

          <div style={styles.joinRow}>
            <button onClick={() => setShowJoinModal(true)} style={styles.joinBtn}>
              🚪 Войти по коду
            </button>
            <button onClick={() => setShowRoomList(true)} style={styles.joinBtn}>
              📋 Открытые комнаты
            </button>
          </div>
        </div>

        <div style={styles.sectionDivider} />

        {/* ═══════════════════════════════════════════════ */}
        {/* 🎯 СЕКЦИЯ: ТРЕНИРОВАТЬСЯ                      */}
        {/* ═══════════════════════════════════════════════ */}
        <div style={styles.lobbySection}>
          <div style={styles.sectionHeader}>
            <span style={styles.sectionIcon}>🎯</span>
            <span style={styles.sectionTitle}>Тренироваться</span>
          </div>

          <div style={styles.trainingCard}>
            <div style={styles.trainingCardMain}>
              <span style={styles.trainingEmoji}>🎯</span>
              <div style={styles.trainingCardText}>
                <span style={styles.trainingCardTitle}>Пазлы</span>
                <span style={styles.trainingCardDesc}>Тренируй тактику</span>
              </div>
            </div>
            <button onClick={() => setShowPuzzles(true)} style={styles.trainingActionBtn}>
              Открыть
            </button>
          </div>

          <div style={styles.trainingCard}>
            <div style={styles.trainingCardMain}>
              <span style={styles.trainingEmoji}>🤖</span>
              <div style={styles.trainingCardText}>
                <span style={styles.trainingCardTitle}>Игра с ботом</span>
                <span style={styles.trainingCardDesc}>Выбери сложность</span>
              </div>
            </div>
            <div style={styles.botRow}>
              <button
                onClick={() => { setBotDifficulty('easy'); setShowBotGame(true); }}
                style={{ ...styles.botDiffBtn, color: '#2ecc71', borderColor: 'rgba(46,204,113,0.4)' }}
                title="Лёгкий"
                aria-label="Игра с ботом: лёгкая сложность"
              >
                🟢
              </button>
              <button
                onClick={() => { setBotDifficulty('medium'); setShowBotGame(true); }}
                style={{ ...styles.botDiffBtn, color: 'var(--accent)', borderColor: 'rgba(232,165,192,0.4)' }}
                title="Средний"
                aria-label="Игра с ботом: средняя сложность"
              >
                🟡
              </button>
              <button
                onClick={() => { setBotDifficulty('hard'); setShowBotGame(true); }}
                style={{ ...styles.botDiffBtn, color: '#e74c3c', borderColor: 'rgba(231,76,60,0.4)' }}
                title="Сложный"
                aria-label="Игра с ботом: сложная сложность"
              >
                🔴
              </button>
            </div>
          </div>
        </div>

        <div style={styles.sectionDivider} />

        {/* ═══════════════════════════════════════════════ */}
        {/* FOOTER                                         */}
        {/* ═══════════════════════════════════════════════ */}
        <div style={styles.lobbyFooter}>
          <button onClick={() => setShowProfile(true)} className="flat-btn" style={styles.textBtn} title="Просмотр статистики">👤 Профиль</button>
          <button onClick={() => setShowSettings(true)} className="flat-btn" style={styles.textBtn} title="Настройки игры">⚙️ Настройки</button>
          <button onClick={() => setShowRules(true)} className="flat-btn" style={styles.textBtn} title="Правила игры">📖 Правила</button>
        </div>
      </div>

      {/* ═══════════════════════════════════════════════ */}
      {/* МОДАЛКИ (без изменений)                        */}
      {/* ═══════════════════════════════════════════════ */}
      {showProfile && (
        <div style={styles.modalOverlay} onClick={() => setShowProfile(false)}>
          <ModalTrap style={styles.modal} onClose={() => setShowProfile(false)} ariaLabel="Профиль игрока">
            <Profile onClose={() => setShowProfile(false)} socket={socket} playerId={playerId} />
          </ModalTrap>
        </div>
      )}
      {showRoomList && (
        <div style={styles.modalOverlay} onClick={() => setShowRoomList(false)}>
          <ModalTrap style={styles.modal} onClose={() => setShowRoomList(false)} ariaLabel="Открытые комнаты">
            <RoomList
              onJoin={(roomId) => { joinRoom(roomId); setShowRoomList(false); }}
              onSpectate={(roomId) => { spectateRoom(roomId); setShowRoomList(false); }}
              socket={socket}
              onClose={() => setShowRoomList(false)}
            />
          </ModalTrap>
        </div>
      )}
      {showSettings && (
        <div style={styles.modalOverlay} onClick={() => setShowSettings(false)}>
          <ModalTrap style={styles.modal} onClose={() => setShowSettings(false)} ariaLabel="Настройки">
            <Settings
              onClose={() => setShowSettings(false)}
              onRestartOnboarding={() => {
                setShowSettings(false);
                setShowOnboarding(true);
              }}
            />
          </ModalTrap>
        </div>
      )}
      {showJoinModal && (
        <div style={styles.modalOverlay} onClick={() => setShowJoinModal(false)}>
          <ModalTrap
            style={styles.joinModal}
            onClose={() => setShowJoinModal(false)}
            ariaLabelledBy="join-room-title"
          >
            <h3 id="join-room-title" style={styles.joinModalTitle}>Введите код комнаты</h3>
            <input
              ref={joinInputRef}
              value={joinCode}
              onChange={e => setJoinCode(e.target.value.toUpperCase())}
              onKeyDown={e => e.key === 'Enter' && joinRoom(joinCode)}
              style={styles.joinModalInput}
              placeholder="Например: A1B2"
              aria-label="Код комнаты"
              maxLength={4}
            />
            <div style={styles.joinModalButtons}>
              <button onClick={() => setShowJoinModal(false)} style={styles.joinModalBtnCancel}>Отмена</button>
              <button onClick={() => { joinRoom(joinCode); setShowJoinModal(false); setJoinCode(''); }} style={styles.joinModalBtnConfirm}>Войти</button>
            </div>
          </ModalTrap>
        </div>
      )}
      {showRules && (
        <RulesModal
          onClose={() => setShowRules(false)}
          onStartTutorial={() => {
            setShowRules(false);
            setShowTutorial(true);
          }}
        />
      )}
      <ConfirmDialog
        open={confirmExitOpen}
        title="Выйти из игры?"
        message="Текущая игра будет потеряна. Вы уверены?"
        onConfirm={handleConfirmExit}
        onCancel={() => setConfirmExitOpen(false)}
      />
    </div>
  );
} else {
    const isSpectator = !gameState.myColor;
    const canRestart = gameState.roundFinished && !waitingRestart;
    const canStartNewSeries = !!gameState.seriesWinner && !waitingRestart;
    const roundActionLabel = getRoundActionLabel(gameState.maxWins, null);
    const newSeriesLabel = getRoundActionLabel(gameState.maxWins, gameState.seriesWinner);
    const seriesStatusText = getSeriesStatusText(gameState);
    const showGameOverBlock = !!personalGameOver || !!gameState.seriesWinner;

    if (isMobile) {
      content = (
        <div style={styles.mobileGameContainer}>
          {reconnecting && <div style={styles.reconnectBanner}>Переподключение...</div>}
          {vsAnimation && (
            <div style={styles.vsOverlayMobile}>
              <div style={styles.vsContentMobile}>
                <span style={{ fontSize: '20px', wordBreak: 'break-word' }}>{vsAnimation.nick1}</span>
                <span style={{ fontSize: '24px', color: '#c9a96e' }}>VS</span>
                <span style={{ fontSize: '20px', wordBreak: 'break-word' }}>{vsAnimation.nick2}</span>
              </div>
            </div>
          )}
          <header style={styles.gameHeader}>
            <h2 style={styles.titleSmall}>Окийя</h2>
            {gameState.isSpectator && (
              <span style={styles.spectatorBadge}>👁 Зритель</span>
            )}
            {roomId && (
              <div style={styles.roomBadge}>
                <strong style={styles.roomBadgeCode}>{roomId}</strong>
                {gameState?.isPrivate && <span style={styles.lockIcon}>🔒</span>}
                <button onClick={copyRoomCode} style={styles.copyBtn} title="Скопировать ссылку на комнату" aria-label="Скопировать ссылку на комнату">📋</button>
              </div>
            )}
          </header>
          <div style={styles.statusBar}>
            <span style={{
              width: 8, height: 8, borderRadius: '50%', display: 'inline-block',
              backgroundColor: gameState.opponentConnected ? 'var(--opponent-online)' : 'var(--opponent-offline)'
            }} />
            <span style={{ marginLeft: 6, fontSize: 13 }}>{gameState.opponentConnected ? 'Соперник в сети' : 'Соперник не в сети'}</span>
            <span style={{ marginLeft: 16, fontSize: 13 }}>
              {gameState.isSpectator
                ? `${gameState.nickRed} vs ${gameState.nickBlack}`
                : `${gameState.myNick} vs ${gameState.myColor === 'red' ? gameState.nickBlack : gameState.nickRed}`}
            </span>
          </div>
          {seriesStatusText && <div style={styles.score} role="status" aria-live="polite">{seriesStatusText}</div>}
          <div style={styles.mobileGameLayout}>
            {!isSpectator && (
              <details style={styles.mobileChatCollapsed}>
                <summary style={styles.mobileChatSummary}>💬 Чат</summary>
                <div style={styles.mobileChatContent}>
                  <Chat
                    messages={gameState.messages ?? []}
                    onSend={handleChatSend}
                    myNick={gameState.myNick}
                    socket={socket}
                    roomId={roomId}
                    opponentTyping={opponentTyping}
                    readOnly={!!gameState.isSpectator}
                  />
                </div>
              </details>
            )}
            <div style={styles.mobileBoardArea}>
              <div style={styles.mobileBoardScale}>
                <Board
                  board={gameState.board}
                  validMoves={validMoves}
                  onClick={handleCellClick}
                  currentPlayer={gameState.currentPlayer}
                  myColor={gameState.myColor}
                  lastMove={gameState.lastMove}
                  hostSkin={gameState.hostSkin || 'sakura'}
                  guestSkin={gameState.guestSkin || 'sakura'}
                  shake={shakeBoard}
                />
              </div>
              <LastPickedTile tile={gameState.lastPickedTile} />
            </div>
            {gameState.status === 'playing' && !isSpectator && (
              <div style={{ textAlign: 'center' }}>
                <p style={styles.turnIndicator} role="status" aria-live="polite">{gameState.currentPlayer === gameState.myColor ? '☀️ Ваш ход' : '🌙 Ход противника'}</p>
                <Timer turnStartedAt={gameState.turnStartedAt} turnDuration={gameState.turnDuration} serverNow={gameState.serverNow} />
              </div>
            )}
            {showGameOverBlock && (
              <div style={styles.gameOverBlock}>
                <p style={styles.message} role="status" aria-live="polite">{personalGameOver ?? 'Серия завершена.'}</p>
                {canRestart && (
                  <button onClick={handleRestartRound} style={styles.actionBtn}>
                    {roundActionLabel}
                  </button>
                )}
                {canStartNewSeries && (
                  <button onClick={handleStartNewSeries} style={styles.actionBtn}>
                    {newSeriesLabel}
                  </button>
                )}
                {waitingRestart && <p style={{ fontSize: 13, color: 'var(--secondary-text)' }} role="status" aria-live="polite">Ожидание соперника…</p>}
              </div>
            )}
            <div style={styles.mobileButtonRow}>
              <button onClick={backToMenu} style={styles.actionBtn}>Меню</button>
              {gameState.status === 'playing' && !isSpectator && (
                <button onClick={handleForfeit} style={{ ...styles.actionBtn, backgroundColor: '#b5651d' }}>Сдаться</button>
              )}
              <button onClick={() => setShowSettings(true)} style={{ ...styles.actionBtn, backgroundColor: 'var(--game-btn-bg)' }}>Настройки</button>
            </div>
          </div>
          {showSettings && (
            <div style={styles.modalOverlay} onClick={() => setShowSettings(false)}>
              <ModalTrap style={styles.modal} onClose={() => setShowSettings(false)} ariaLabel="Настройки">
                <Settings
                  onClose={() => setShowSettings(false)}
                  onRestartOnboarding={() => {
                    setShowSettings(false);
                    setShowOnboarding(true);
                  }}
                />
              </ModalTrap>
            </div>
          )}
          <ConfirmDialog
            open={confirmExitOpen}
            title="Выйти из игры?"
            message="Текущая игра будет потеряна. Вы уверены?"
            onConfirm={handleConfirmExit}
            onCancel={() => setConfirmExitOpen(false)}
          />
        </div>
      );
    } else {
      content = (
        <div style={styles.gameContainer}>
          {reconnecting && <div style={styles.reconnectBanner}>Переподключение...</div>}
          {vsAnimation && (
            <div style={styles.vsOverlay}>
              <div style={styles.vsContent}>
                <span>{vsAnimation.nick1}</span>
                <span style={styles.vsText}>VS</span>
                <span>{vsAnimation.nick2}</span>
              </div>
            </div>
          )}
          <header style={styles.gameHeader}>
            <h2 style={styles.titleSmall}>Окийя</h2>
            {gameState.isSpectator && (
              <span style={styles.spectatorBadge}>👁 Зритель</span>
            )}
            {roomId && (
              <div style={styles.roomBadge}>
                <span style={styles.roomBadgeLabel}>Комната</span>
                <strong style={styles.roomBadgeCode}>{roomId}</strong>
                {gameState?.isPrivate && <span style={styles.lockIcon}>🔒</span>}
                <button onClick={copyRoomCode} style={styles.copyBtn} title="Скопировать ссылку на комнату" aria-label="Скопировать ссылку на комнату">📋</button>
              </div>
            )}
          </header>
          <div style={styles.statusBar}>
            <span style={{
              width: 8, height: 8, borderRadius: '50%', display: 'inline-block',
              backgroundColor: gameState.opponentConnected ? 'var(--opponent-online)' : 'var(--opponent-offline)'
            }} />
            <span style={{ marginLeft: 6, fontSize: 13 }}>{gameState.opponentConnected ? 'Соперник в сети' : 'Соперник не в сети'}</span>
            <span style={{ marginLeft: 16, fontSize: 13 }}>
              {gameState.isSpectator
                ? `${gameState.nickRed} vs ${gameState.nickBlack}`
                : `${gameState.myNick} vs ${gameState.myColor === 'red' ? gameState.nickBlack : gameState.nickRed}`}
            </span>
          </div>
          {seriesStatusText && <div style={styles.score} role="status" aria-live="polite">{seriesStatusText}</div>}
          {gameState.status === 'playing' && !isSpectator && (
            <div style={{ marginBottom: 4, textAlign: 'center' }}>
              <p style={styles.turnIndicator} role="status" aria-live="polite">{gameState.currentPlayer === gameState.myColor ? '☀️ Ваш ход' : '🌙 Ход противника'}</p>
              <Timer turnStartedAt={gameState.turnStartedAt} turnDuration={gameState.turnDuration} serverNow={gameState.serverNow} />
            </div>
          )}
          <div style={styles.gameLayoutDesktop}>
            {!isSpectator && (
              <div style={styles.chatColumn}>
                <Chat
                  messages={gameState.messages ?? []}
                  onSend={handleChatSend}
                  myNick={gameState.myNick}
                  socket={socket}
                  roomId={roomId}
                  opponentTyping={opponentTyping}
                  readOnly={!!gameState.isSpectator}
                />
              </div>
            )}
            <div style={styles.centerColumnDesktop}>
              <div style={styles.boardArea}>
                <Board
                  board={gameState.board}
                  validMoves={validMoves}
                  onClick={handleCellClick}
                  currentPlayer={gameState.currentPlayer}
                  myColor={gameState.myColor}
                  lastMove={gameState.lastMove}
                  hostSkin={gameState.hostSkin || 'sakura'}
                  guestSkin={gameState.guestSkin || 'sakura'}
                  shake={shakeBoard}
                />
                <LastPickedTile tile={gameState.lastPickedTile} />
              </div>
              {showGameOverBlock && (
                <div style={styles.gameOverBlock}>
                  <p style={styles.message} role="status" aria-live="polite">{personalGameOver ?? 'Серия завершена.'}</p>
                  {canRestart && (
                    <button onClick={handleRestartRound} style={styles.actionBtn}>
                      {roundActionLabel}
                    </button>
                  )}
                  {canStartNewSeries && (
                    <button onClick={handleStartNewSeries} style={styles.actionBtn}>
                      {newSeriesLabel}
                    </button>
                  )}
                  {waitingRestart && <p style={{ fontSize: 13, color: 'var(--secondary-text)' }} role="status" aria-live="polite">Ожидание соперника…</p>}
                </div>
              )}
              <div style={styles.buttonRow}>
                <button onClick={backToMenu} style={styles.actionBtn} title="Выйти в главное меню">Выйти в меню</button>
                {gameState.status === 'playing' && !isSpectator && (
                  <button onClick={handleForfeit} style={{ ...styles.actionBtn, backgroundColor: '#b5651d' }} title="Сдаться">Сдаться</button>
                )}
                <button onClick={() => setShowSettings(true)} style={{ ...styles.actionBtn, backgroundColor: 'var(--game-btn-bg)' }} title="Настройки">Настройки</button>
              </div>
            </div>
          </div>
          {showSettings && (
            <div style={styles.modalOverlay} onClick={() => setShowSettings(false)}>
              <ModalTrap style={styles.modal} onClose={() => setShowSettings(false)} ariaLabel="Настройки">
                <Settings
                  onClose={() => setShowSettings(false)}
                  onRestartOnboarding={() => {
                    setShowSettings(false);
                    setShowOnboarding(true);
                  }}
                />
              </ModalTrap>
            </div>
          )}
          <ConfirmDialog
            open={confirmExitOpen}
            title="Выйти из игры?"
            message="Текущая игра будет потеряна. Вы уверены?"
            onConfirm={handleConfirmExit}
            onCancel={() => setConfirmExitOpen(false)}
          />
        </div>
      );
    }
  }

  return (
    <>
      {!isOnline && (
        <div style={styles.offlineBanner}>
          <span style={{ fontSize: '16px', marginRight: '8px' }}>📡</span>
          Нет подключения — игра приостановлена
        </div>
      )}
      {showOnboarding && (
        <Onboarding onFinish={() => setShowOnboarding(false)} />
      )}
      {content}
      {message && (
        <div style={styles.toast} role="status" aria-live="polite">
          {message}
        </div>
      )}
      {showTutorial && <TutorialGame onClose={() => setShowTutorial(false)} />}
      {showBotGame && <BotGame difficulty={botDifficulty} onClose={() => setShowBotGame(false)} />}
      {showPuzzles && puzzleDifficulty === null && (
        <PuzzleList
          onSelect={(d) => setPuzzleDifficulty(d)}
          onClose={() => setShowPuzzles(false)}
        />
      )}
      {showPuzzles && puzzleDifficulty !== null && (
        <PuzzleGame
          difficulty={puzzleDifficulty}
          playerId={playerId}
          socket={socket}
          onChangeDifficulty={() => setPuzzleDifficulty(null)}
          onClose={() => {
            setShowPuzzles(false);
            setPuzzleDifficulty(null);
          }}
        />
      )}
    </>
  );
};

const styles: Record<string, React.CSSProperties> = {
  lobbyContainer: {
    display: 'flex',
    justifyContent: 'center',
    minHeight: '100dvh',
    boxSizing: 'border-box',
    padding: 'clamp(10px, 3vw, 20px)',
    overflow: 'auto',
    fontFamily: '"Inter", sans-serif',
  },
  lobbyCard: {
    margin: 'auto',
    background: 'var(--card-bg)',
    borderRadius: '28px',
    border: '1px solid var(--border)',
    backdropFilter: 'blur(24px)',
    WebkitBackdropFilter: 'blur(24px)',
    boxShadow: '0 20px 60px rgba(0,0,0,0.4)',
    padding: 'clamp(22px, 5vw, 40px) clamp(14px, 4vw, 32px)',
    maxWidth: '520px',
    width: '100%',
    boxSizing: 'border-box',
    textAlign: 'center',
  },
  lobbySection: {
    marginBottom: '4px',
    textAlign: 'center',
  },
  sectionHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '8px',
    marginBottom: '12px',
    marginTop: '8px',
  },
  sectionIcon: {
    fontSize: '14px',
  },
  sectionTitle: {
    fontSize: '12px',
    fontWeight: 600,
    color: 'var(--secondary-text)',
    textTransform: 'uppercase' as const,
    letterSpacing: '2px',
  },
  sectionDivider: {
    height: '1px',
    background: 'linear-gradient(90deg, transparent, var(--border), transparent)',
    margin: '20px 0',
  },
  joinRow: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(150px, 100%), 1fr))',
    gap: '8px',
    marginTop: '4px',
  },
  joinBtn: {
    padding: '12px 14px',
    minHeight: '44px',
    fontSize: '13px',
    fontWeight: 500,
    border: '1px solid var(--border)',
    borderRadius: '12px',
    backgroundColor: 'rgba(255,255,255,0.03)',
    color: 'var(--text)',
    cursor: 'pointer',
    fontFamily: '"Inter", sans-serif',
    transition: 'all 0.2s',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  trainingCard: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    padding: '12px 14px',
    marginBottom: '10px',
    background: 'rgba(255,255,255,0.03)',
    border: '1px solid var(--border)',
    borderRadius: '14px',
    backdropFilter: 'blur(10px)',
    WebkitBackdropFilter: 'blur(10px)',
    transition: 'all 0.2s',
  },
  trainingCardMain: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    flex: 1,
    minWidth: 0,
    textAlign: 'left' as const,
  },
  trainingEmoji: {
    fontSize: '24px',
    lineHeight: 1,
    flexShrink: 0,
  },
  trainingCardText: {
    display: 'flex',
    flexDirection: 'column' as const,
    gap: '2px',
    minWidth: 0,
  },
  trainingCardTitle: {
    fontSize: '14px',
    fontWeight: 600,
    color: 'var(--text)',
  },
  trainingCardDesc: {
    fontSize: '11px',
    color: 'var(--secondary-text)',
  },
  trainingActionBtn: {
    padding: '10px 16px',
    minHeight: '44px',
    fontSize: '12px',
    fontWeight: 600,
    border: 'none',
    borderRadius: '10px',
    background: 'var(--btn-bg)',
    color: 'var(--btn-text)',
    cursor: 'pointer',
    flexShrink: 0,
    boxShadow: '0 4px 12px rgba(232,165,192,0.25)',
    transition: 'all 0.2s',
  },
  botRow: {
    display: 'flex',
    gap: '6px',
    flexShrink: 0,
  },
  botDiffBtn: {
    width: '44px',
    height: '44px',
    borderRadius: '10px',
    border: '1px solid var(--border)',
    background: 'rgba(255,255,255,0.03)',
    cursor: 'pointer',
    fontSize: '18px',
    transition: 'all 0.2s',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lobbyFooter: {
    display: 'flex',
    justifyContent: 'center',
    gap: '20px',
    flexWrap: 'wrap' as const,
  },
  title: {
    fontSize: 'clamp(38px, 11vw, 56px)',
    margin: '0 0 8px',
    fontWeight: 200,
    letterSpacing: 'clamp(3px, 1.2vw, 6px)',
    background: 'linear-gradient(135deg, #e8a5c0, #7ee8c7)',
    WebkitBackgroundClip: 'text',
    WebkitTextFillColor: 'transparent',
    backgroundClip: 'text',
  },
  subtitle: {
    fontSize: '12px',
    color: 'var(--secondary-text)',
    marginBottom: 'clamp(20px, 5vw, 36px)',
    letterSpacing: 'clamp(2px, 0.8vw, 4px)',
    textTransform: 'uppercase',
    fontWeight: 400,
  },
  playerName: {
    color: 'var(--secondary-text)',
    marginBottom: '28px',
    fontSize: '14px',
    letterSpacing: '0.5px',
  },
  playerNameStrong: {
    color: 'var(--text)',
    fontSize: '18px',
    fontWeight: 600,
    marginLeft: '4px',
    letterSpacing: '0.3px',
  },
  buttonGroup: {
    display: 'flex',
    gap: '10px',
    justifyContent: 'center',
    flexWrap: 'wrap',
    marginBottom: '20px',
  },
  primaryBtn: {
    padding: '16px 26px',
    fontSize: '15px',
    fontWeight: 600,
    border: 'none',
    borderRadius: '14px',
    background: 'var(--btn-bg)',
    color: 'var(--btn-text)',
    cursor: 'pointer',
    fontFamily: '"Inter", sans-serif',
    boxShadow: '0 4px 20px rgba(232,165,192,0.3)',
    minWidth: '130px',
    transition: 'transform 0.2s, box-shadow 0.2s',
  },
  secondaryBtn: {
    padding: '14px 28px',
    minHeight: '44px',
    fontSize: '14px',
    fontWeight: 500,
    border: '1px solid var(--border)',
    borderRadius: '14px',
    background: 'rgba(255,255,255,0.03)',
    color: 'var(--text)',
    cursor: 'pointer',
    fontFamily: '"Inter", sans-serif',
    width: '100%',
    boxSizing: 'border-box',
    marginTop: '10px',
    transition: 'all 0.2s',
  },
  privateCard: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    gap: '14px',
    padding: '14px 16px',
    margin: '8px 0 12px',
    borderRadius: '14px',
    border: '1px solid var(--border)',
    cursor: 'pointer',
    transition: 'all 0.2s',
    backdropFilter: 'blur(10px)',
    WebkitBackdropFilter: 'blur(10px)',
  },
  privateCardIcon: {
    fontSize: '22px',
    lineHeight: 1,
  },
  privateCardText: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: '2px',
    flex: 1,
  },
  privateCardTitle: {
    fontSize: '14px',
    fontWeight: 600,
    color: 'var(--text)',
  },
  privateCardHint: {
    fontSize: '11px',
    color: 'var(--secondary-text)',
    letterSpacing: '0.3px',
  },
  privateToggleDot: {
    width: '22px',
    height: '22px',
    borderRadius: '50%',
    border: '2px solid',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    transition: 'all 0.2s',
    flexShrink: 0,
  },
  privateToggleDotInner: {
    width: '10px',
    height: '10px',
    borderRadius: '50%',
    background: '#fff',
    display: 'block',
  },
  hiddenCheckbox: {
    position: 'absolute',
    width: 1,
    height: 1,
    padding: 0,
    margin: -1,
    overflow: 'hidden',
    clip: 'rect(0, 0, 0, 0)',
    whiteSpace: 'nowrap',
    border: 0,
    opacity: 0,
  },
  textBtn: {
    background: 'none',
    border: 'none',
    fontSize: '13px',
    color: 'var(--secondary-text)',
    cursor: 'pointer',
    fontFamily: '"Inter", sans-serif',
    transition: 'color 0.2s',
    padding: '10px 8px',
    minHeight: '44px',
    display: 'inline-flex',
    alignItems: 'center',
  },
  centered: {
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
    alignItems: 'center',
    height: '100vh',
    fontSize: '16px',
    color: 'var(--text)',
    fontFamily: '"Inter", sans-serif',
  },
  gameContainer: {
    display: 'flex',
    flexDirection: 'column',
    height: '100dvh',
    overflow: 'hidden',
    color: 'var(--text)',
    fontFamily: '"Inter", "Segoe UI", sans-serif',
  },
  gameHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: 'clamp(10px, 2.5vw, 16px) clamp(10px, 3vw, 20px)',
    borderBottom: '1px solid var(--border)',
    marginBottom: '6px',
  },
  titleSmall: {
    fontSize: '28px',
    fontWeight: 200,
    margin: 0,
    letterSpacing: '4px',
    background: 'linear-gradient(135deg, #e8a5c0, #7ee8c7)',
    WebkitBackgroundClip: 'text',
    WebkitTextFillColor: 'transparent',
    backgroundClip: 'text',
  },
  roomBadge: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    padding: '6px 10px',
    background: 'rgba(255,255,255,0.04)',
    border: '1px solid var(--border)',
    borderRadius: '12px',
    backdropFilter: 'blur(10px)',
    WebkitBackdropFilter: 'blur(10px)',
  },
  roomBadgeLabel: {
    fontSize: '11px',
    color: 'var(--secondary-text)',
    textTransform: 'uppercase',
    letterSpacing: '1px',
  },
  roomBadgeCode: {
    fontSize: '16px',
    fontWeight: 700,
    letterSpacing: '2px',
    color: 'var(--accent)',
  },
  copyBtn: {
    background: 'none',
    border: 'none',
    fontSize: '18px',
    cursor: 'pointer',
    padding: 0,
    minWidth: '44px',
    minHeight: '44px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: 'var(--secondary-text)',
    transition: 'transform 0.15s, color 0.15s',
  },
  lockIcon: {
    marginLeft: '4px',
    fontSize: '13px',
    backgroundColor: 'rgba(232,165,192,0.15)',
    borderRadius: '20px',
    padding: '2px 8px',
    color: 'var(--accent)',
    fontWeight: 600,
  },
  statusBar: {
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'center',
    flexWrap: 'wrap',
    marginBottom: '10px',
    padding: '0 8px',
    fontSize: '12px',
    color: 'var(--secondary-text)',
    gap: '4px',
    textAlign: 'center',
  },
  score: {
    fontSize: '15px',
    fontWeight: 600,
    marginBottom: '4px',
    textAlign: 'center',
    color: 'var(--text)',
    letterSpacing: '1px',
  },
  turnIndicator: {
    fontSize: '14px',
    margin: '0 0 6px',
    fontWeight: 600,
    color: 'var(--turn-indicator)',
    textShadow: '0 0 12px rgba(232,165,192,0.5)',
    letterSpacing: '2px',
    textTransform: 'uppercase',
  },
  gameLayoutDesktop: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) minmax(408px, auto) minmax(0, 1fr)',
    alignItems: 'start',
    gap: '0',
    flex: 1,
    padding: '0 clamp(12px, 2vw, 24px) clamp(12px, 2vw, 24px)',
    overflow: 'hidden',
    width: '100%',
    boxSizing: 'border-box',
  },
  chatColumn: {
    width: '100%',
    maxWidth: '360px',
    height: '70vh',
    justifySelf: 'end',
    paddingRight: '24px',
    boxSizing: 'border-box',
  },
  centerColumnDesktop: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '14px',
    gridColumn: '2 / 3',
    justifySelf: 'center',
    minWidth: 0,
  },
  centerColumn: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '12px',
    justifySelf: 'center',
    gridColumn: '2 / 3',
  },
  gameOverBlock: {
    background: 'var(--card-bg)',
    borderRadius: '16px',
    padding: '16px 20px',
    border: '1px solid var(--border)',
    backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)',
    textAlign: 'center',
    color: 'var(--text)',
  },
  message: {
    fontWeight: 600,
    color: 'var(--text)',
    fontSize: '15px',
    margin: '0 0 12px',
  },
  buttonRow: {
    display: 'flex',
    gap: '10px',
    flexWrap: 'wrap',
    justifyContent: 'center',
  },
  actionBtn: {
    padding: '10px 20px',
    minHeight: '44px',
    fontSize: '13px',
    fontWeight: 600,
    //border: 'none',
    borderRadius: '12px',
    background: 'var(--game-btn-bg)',
    color: 'var(--game-btn-text)',
    cursor: 'pointer',
    border: '1px solid var(--border)',
    transition: 'all 0.2s',
  },
  modalOverlay: {
    position: 'fixed',
    inset: 0,
    background: 'var(--overlay)',
    backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)',
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 1000,
    padding: '20px',
  },
  boardArea: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    margin: '0 auto',
    width: '100%',
    maxWidth: '408px',
  },
  modal: {
    background: 'var(--modal-bg)',
    borderRadius: '24px',
    maxWidth: '480px',
    width: 'min(480px, calc(100% - 20px))',
    boxSizing: 'border-box',
    border: '1px solid var(--border)',
    boxShadow: '0 20px 60px rgba(0,0,0,0.5)',
    overflow: 'hidden',
    padding: 'clamp(16px, 4vw, 24px)',
    backdropFilter: 'blur(24px)', WebkitBackdropFilter: 'blur(24px)',
  },
  mobileChatToggle: {
    width: '100%',
    marginBottom: '12px',
    background: 'var(--card-bg)',
    borderRadius: '16px',
    border: '1px solid var(--border)',
    overflow: 'hidden',
  },
  mobileChatSummary: {
    padding: '12px 16px',
    cursor: 'pointer',
    fontWeight: 600,
    color: 'var(--text)',
    userSelect: 'none',
    listStyle: 'none',
    fontSize: '13px',
  },
  mobileChatContent: {
    padding: '12px',
    borderTop: '1px solid var(--border)',
    height: '300px',
    overflow: 'auto',
  },
  mobileGameContainer: {
    display: 'flex',
    flexDirection: 'column',
    height: '100dvh',
    overflow: 'hidden',
    color: 'var(--text)',
    fontFamily: '"Inter", "Segoe UI", sans-serif',
  },
  mobileGameLayout: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: '12px',
    flex: 1,
    minWidth: 0,
    padding: '0 8px calc(12px + env(safe-area-inset-bottom))',
    overflow: 'auto',
  },
  mobileBoardArea: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    width: '100%',
    maxWidth: '408px',
    overflow: 'hidden',
    justifyContent: 'center',
  },
  mobileBoardScale: {
    width: '100%',
    display: 'flex',
    justifyContent: 'center',
  },
  mobileButtonRow: {
    display: 'flex',
    gap: '8px',
    flexWrap: 'wrap',
    justifyContent: 'center',
    marginTop: '8px',
    width: '100%',
  },
  mobileChatCollapsed: {
    width: '100%',
    marginBottom: '8px',
  },
  vsOverlay: {
    position: 'fixed',
    inset: 0,
    backgroundColor: 'rgba(0,0,0,0.85)',
    backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)',
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 2000,
    animation: 'vsFadeIn 2.5s ease-out forwards',
  },
  vsContent: {
    display: 'flex',
    gap: '20px',
    fontSize: '32px',
    fontWeight: 700,
    color: 'var(--text)',
    textAlign: 'center',
    flexWrap: 'wrap',
    justifyContent: 'center',
    padding: '20px',
  },
  vsText: {
    background: 'var(--btn-bg)',
    WebkitBackgroundClip: 'text',
    WebkitTextFillColor: 'transparent',
    backgroundClip: 'text',
    fontSize: '32px',
  },
  vsOverlayMobile: {
    position: 'fixed',
    inset: 0,
    backgroundColor: 'rgba(0,0,0,0.85)',
    backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)',
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 2000,
    animation: 'vsFadeIn 2.5s ease-out forwards',
    padding: '20px',
  },
  vsContentMobile: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    alignItems: 'center',
    justifyContent: 'center',
    textAlign: 'center',
    color: 'var(--text)',
    maxWidth: '90vw',
  },
  reconnectBanner: {
    position: 'fixed',
    top: 0, left: 0, right: 0,
    background: 'var(--timer-low)',
    color: '#fff',
    textAlign: 'center',
    padding: '10px',
    zIndex: 2000,
    fontWeight: 600,
    fontSize: '13px',
    letterSpacing: '1px',
  },
  joinModal: {
    background: 'var(--modal-bg)',
    borderRadius: '24px',
    maxWidth: '380px',
    width: 'min(380px, calc(100% - 20px))',
    boxSizing: 'border-box',
    padding: 'clamp(18px, 5vw, 28px)',
    border: '1px solid var(--border)',
    boxShadow: '0 20px 60px rgba(0,0,0,0.5)',
    backdropFilter: 'blur(24px)', WebkitBackdropFilter: 'blur(24px)',
  },
  joinModalTitle: {
    margin: '0 0 20px',
    fontSize: '20px',
    fontWeight: 600,
    color: 'var(--text)',
    textAlign: 'center',
  },
  joinModalInput: {
    width: '100%',
    padding: '14px',
    fontSize: '20px',
    borderRadius: '12px',
    border: '1px solid var(--border)',
    background: 'rgba(255,255,255,0.04)',
    color: 'var(--text)',
    marginBottom: '20px',
    boxSizing: 'border-box',
    textTransform: 'uppercase',
    textAlign: 'center',
    letterSpacing: '6px',
    fontWeight: 600,
    outline: 'none',
    fontFamily: '"Inter", sans-serif',
  },
  joinModalButtons: {
    display: 'flex',
    gap: '10px',
    justifyContent: 'center',
  },
  joinModalBtnCancel: {
    padding: '12px 24px',
    minHeight: '44px',
    borderRadius: '12px',
    border: '1px solid var(--border)',
    background: 'transparent',
    color: 'var(--text)',
    cursor: 'pointer',
    fontSize: '14px',
    fontWeight: 500,
    flex: 1,
  },
  joinModalBtnConfirm: {
    padding: '12px 24px',
    minHeight: '44px',
    borderRadius: '12px',
    border: 'none',
    background: 'var(--btn-bg)',
    color: 'var(--btn-text)',
    cursor: 'pointer',
    fontSize: '14px',
    fontWeight: 600,
    boxShadow: '0 4px 20px rgba(232,165,192,0.3)',
    flex: 1,
  },
  offlineBanner: {
    position: 'fixed',
    top: 0,
    left: 0,
    right: 0,
    padding: '10px 16px',
    background: 'linear-gradient(90deg, rgba(231,76,60,0.9), rgba(232,165,192,0.9))',
    color: '#fff',
    textAlign: 'center',
    fontSize: '13px',
    fontWeight: 600,
    letterSpacing: '1px',
    zIndex: 5000,
    backdropFilter: 'blur(10px)',
    WebkitBackdropFilter: 'blur(10px)',
  },
  toast: {
    position: 'fixed',
    left: '50%',
    bottom: 'calc(16px + env(safe-area-inset-bottom))',
    transform: 'translateX(-50%)',
    zIndex: 4000,
    maxWidth: 'min(90vw, 420px)',
    padding: '12px 18px',
    borderRadius: '14px',
    background: 'var(--modal-bg)',
    color: 'var(--text)',
    border: '1px solid var(--border)',
    boxShadow: '0 12px 36px rgba(0,0,0,0.35)',
    fontSize: '13px',
    fontWeight: 600,
    textAlign: 'center',
    pointerEvents: 'none',
    backdropFilter: 'blur(16px)',
    WebkitBackdropFilter: 'blur(16px)',
  },
  spectatorBadge: {
    padding: '4px 10px',
    borderRadius: '12px',
    background: 'rgba(232,165,192,0.15)',
    border: '1px solid rgba(232,165,192,0.4)',
    color: 'var(--accent)',
    fontSize: '11px',
    fontWeight: 600,
    letterSpacing: '0.5px',
  },
};

export default Game;