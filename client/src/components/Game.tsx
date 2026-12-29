import React, { lazy, Suspense, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useSocket } from '../hooks/useSocket';
import { useIsMobile } from '../hooks/useIsMobile';
import { GameState } from '../types/game';
import {
  playMoveSound,
  playWinSound,
  playLoseSound,
  playDrawSound,
  initAudio,
  playJoinSound,
} from '../utils/sound';
import ConfirmDialog from './ConfirmDialog';
import { useTheme } from '../contexts/ThemeContext';
import ModalTrap from './ModalTrap';
import LobbyScreen, { BotDifficulty } from './LobbyScreen';
import GameScreen from './GameScreen';

// Вторичные экраны и модалки грузим по требованию, чтобы не утяжелять стартовый бандл.
const Profile = lazy(() => import('./Profile'));
const RoomList = lazy(() => import('./RoomList'));
const Settings = lazy(() => import('./Settings'));
const RulesModal = lazy(() => import('./RulesModal'));
const TutorialGame = lazy(() => import('./TutorialGame'));
const BotGame = lazy(() => import('./BotGame'));
const PuzzleGame = lazy(() => import('./PuzzleGame'));
const PuzzleList = lazy(() => import('./PuzzleList'));
const Leaderboard = lazy(() => import('./Leaderboard'));
const Onboarding = lazy(() => import('./Onboarding'));
import { PuzzleMode } from '../types/game';
import { computeValidMoves } from '../game/moves';
import {
  STORAGE_KEYS,
  buildGameOverMessage,
  clearSavedRoomSession,
  getNewSocketIdForReconnect,
  readSavedRoomSession,
  saveRoomSession,
} from '../game/session';
import { styles } from './gameStyles';

const SERVER_URL = import.meta.env.VITE_SERVER_URL || 'http://localhost:4000';

function getOrCreatePlayerId(): string {
  let id = localStorage.getItem(STORAGE_KEYS.playerId);
  if (!id) {
    id = crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 15);
    localStorage.setItem(STORAGE_KEYS.playerId, id);
  }
  return id;
}

function getSavedNick(): string | null {
  return localStorage.getItem(STORAGE_KEYS.nick);
}

const LoadingScreen = () => (
  <div style={styles.loadingOverlay} role="status" aria-live="polite">
    <div className="spinner" aria-hidden="true"></div>
    <span>Загрузка…</span>
  </div>
);

const Game: React.FC = () => {
  const { socket, connected, isOnline } = useSocket(SERVER_URL);
  const [gameState, setGameState] = useState<GameState | null>(null);
  const [roomId, setRoomId] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [personalGameOver, setPersonalGameOver] = useState<string | null>(null);
  const [waitingRestart, setWaitingRestart] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showLeaderboard, setShowLeaderboard] = useState(false);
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
  const [leftGame, setLeftGame] = useState<{ roomId: string; deadline: number } | null>(null);
  const [leftGameSeconds, setLeftGameSeconds] = useState(0);
  const joinInputRef = useRef<HTMLInputElement>(null);
  const messageTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [showRules, setShowRules] = useState(false);
  const playerId = useMemo(() => getOrCreatePlayerId(), []);
  const [nick, setNick] = useState(() => getSavedNick() || '');
  const { skin: localSkin } = useTheme();
  const isMobile = useIsMobile();
  const [showTutorial, setShowTutorial] = useState(false);
  const [showBotGame, setShowBotGame] = useState(false);
  const [showPuzzles, setShowPuzzles] = useState(false);
  const [puzzleMode, setPuzzleMode] = useState<PuzzleMode | null>(null);
  const [botDifficulty, setBotDifficulty] = useState<BotDifficulty>('medium');
  const [showOnboarding, setShowOnboarding] = useState<boolean>(
    () => !localStorage.getItem(STORAGE_KEYS.onboarded),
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
    return () => {
      if (messageTimerRef.current) clearTimeout(messageTimerRef.current);
    };
  }, []);

  // Пока слот игрока зарезервирован после выхода, даём вернуться в партию
  // в течение grace-периода. По истечении срока очищаем сохранённую сессию.
  useEffect(() => {
    if (!leftGame) {
      setLeftGameSeconds(0);
      return;
    }
    let id: ReturnType<typeof setInterval> | null = null;
    const tick = () => {
      const remaining = leftGame.deadline - Date.now();
      if (remaining <= 0) {
        setLeftGameSeconds(0);
        if (id) {
          clearInterval(id);
          id = null;
        }
        return;
      }
      setLeftGameSeconds(Math.ceil(remaining / 1000));
    };
    tick();
    // Сохранённую сессию не удаляем: даже после grace-периода соперник может
    // выбрать «Ждать», и тогда вернуться в партию по токену всё ещё возможно.
    if (leftGame.deadline > Date.now()) {
      id = setInterval(tick, 250);
    }
    return () => {
      if (id) clearInterval(id);
    };
  }, [leftGame]);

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
    localStorage.setItem(STORAGE_KEYS.nick, trimmed);
    setNick(trimmed);
    return trimmed;
  };

  const clearSavedRoom = () => {
    clearSavedRoomSession(localStorage);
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
    const exitingRoomId = roomId;
    const activeGame = !!gameState && gameState.status !== 'waiting';

    if (socket && exitingRoomId) {
      if (activeGame) {
        socket.emit('leave_room', exitingRoomId, (res: any) => {
          if (res?.reserved) {
            const saved = readSavedRoomSession(localStorage);
            if (saved?.roomId === exitingRoomId) {
              const graceMs = typeof res.graceMs === 'number'
                ? res.graceMs
                : Math.max(0, (res.graceEndsAt ?? 0) - (res.serverNow ?? Date.now()));
              setLeftGame({
                roomId: exitingRoomId,
                deadline: Date.now() + Math.max(0, graceMs),
              });
            } else {
              clearSavedRoom();
            }
          } else {
            clearSavedRoom();
            setLeftGame(null);
            if (res?.error) setMessage(res.error);
          }
        });
      } else {
        socket.emit('leave_room', exitingRoomId);
        clearSavedRoom();
        setLeftGame(null);
      }
    } else {
      clearSavedRoom();
      setLeftGame(null);
    }

    setGameState(null);
    setRoomId(null);
    setMessage('');
    setPersonalGameOver(null);
    setWaitingRestart(false);
    setReconnecting(false);
    setOpponentTyping(false);
  };

  const handleReturnToGame = () => {
    const saved = readSavedRoomSession(localStorage);
    if (!saved || !socket) {
      setLeftGame(null);
      return;
    }
    socket.emit('reconnect_room', saved.roomId, saved.playerToken, (res: any) => {
      if (res?.error) {
        clearSavedRoom();
        setLeftGame(null);
        setMessage(res.error);
        return;
      }
      setLeftGame(null);
      setRoomId(saved.roomId);
      setMessage('');
      setPersonalGameOver(null);
      setWaitingRestart(false);
      setOpponentTyping(false);
    });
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
  const suppressReconnectRef = useRef(false);
  useEffect(() => {
    if (!socket || !connected) return;
    if (suppressReconnectRef.current) return;
    const newSocketId = getNewSocketIdForReconnect(
      connected,
      socket.id,
      lastSocketIdRef.current,
    );
    if (!newSocketId) return;
    lastSocketIdRef.current = newSocketId;

    const savedSession = readSavedRoomSession(localStorage);
    if (!savedSession) return;

    socket.emit(
      'reconnect_room',
      savedSession.roomId,
      savedSession.playerToken,
      (res: any) => {
        if (res?.error) {
          clearSavedRoom();
          setMessage(res.error);
          setGameState(null);
          setRoomId(null);
        } else {
          setRoomId(savedSession.roomId);
          setMessage('');
        }
      },
    );
  }, [socket, connected]);

  const createRoom = (maxWins: number) => {
    initAudio();
    const n = ensureNick();
    suppressReconnectRef.current = false;
    socket?.emit('create_room', { maxWins, playerId, nick: n, skin: localSkin, isPrivate }, (res: any) => {
      if (res.roomId) {
        saveRoomSession(localStorage, res.roomId, res.playerToken);
        setLeftGame(null);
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
    suppressReconnectRef.current = false;
    socket.emit('join_room', { roomId: id, playerId, nick: n, skin: localSkin }, (res: any) => {
      if (res.error) {
        setMessage(res.error);
      } else {
        saveRoomSession(localStorage, id, res.playerToken);
        setLeftGame(null);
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
    suppressReconnectRef.current = false;
    socket.emit('spectate_room', { roomId: roomIdToSpectate, playerId }, (res: any) => {
      if (res?.error) {
        setMessage(res.error);
        return;
      }
      // Зритель не сохраняет token — при F5 не переподключится
      localStorage.setItem(STORAGE_KEYS.roomId, roomIdToSpectate);
      localStorage.removeItem(STORAGE_KEYS.playerToken);
      setLeftGame(null);
      setRoomId(roomIdToSpectate);
      setGameState(res.state);
      setMessage('');
      setPersonalGameOver(null);
      setWaitingRestart(false);
      setOpponentTyping(false);
    });
  };

  const validMoves = useMemo(() => computeValidMoves(gameState), [gameState]);

  const handleCellClick = useCallback((row: number, col: number) => {
    initAudio();
    if (!socket || !roomId || !gameState || gameState.status !== 'playing') return;
    if (gameState.opponentLeft) {
      setMessage('Соперник вышел из игры — дождитесь возвращения или присудите победу');
      return;
    }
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

  const handleWaitForOpponent = () => {
    if (!socket || !roomId) return;
    socket.emit('wait_for_opponent', roomId, (res: any) => {
      if (res?.error) setMessage(res.error);
    });
  };

  const handleClaimVictory = () => {
    if (!socket || !roomId) return;
    socket.emit('claim_victory', roomId, (res: any) => {
      if (res?.error) setMessage(res.error);
    });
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

    let vsTimer: ReturnType<typeof setTimeout> | undefined;
    let shakeTimer: ReturnType<typeof setTimeout> | undefined;

    const onGameState = (state: GameState) => {
      const prev = gameStateRef.current;
      // Очищаем прошлый итог только когда реально стартовала новая партия,
      // а не при переходе в ожидание нового соперника после присуждения победы.
      if (state.status === 'playing' && prev?.status !== 'playing') {
        setPersonalGameOver(null);
        setWaitingRestart(false);
        setMessage('');
        setOpponentTyping(false);
      } else if (state.status === 'waiting' || state.opponentLeft) {
        // Игрок вышел/отключился — голос за рестарт больше не ждём.
        setWaitingRestart(false);
      }
      gameStateRef.current = state;
      setGameState(state);
    };

    const onGameOver = (data: { winner: string; yourResult: string; seriesWinner: string | null }) => {
      if (data.yourResult === 'win') playWinSound();
      else if (data.yourResult === 'lose') playLoseSound();
      else if (data.yourResult === 'draw') playDrawSound();

      setShakeBoard(true);
      if (shakeTimer) clearTimeout(shakeTimer);
      shakeTimer = setTimeout(() => setShakeBoard(false), 500);

      const text = buildGameOverMessage(data, !!gameStateRef.current?.isHost);
      // Комнату не закрываем: после партии доступны следующая партия,
      // реванш или новая серия, а сохранённые roomId/token нужны для F5.
      setPersonalGameOver(text);
    };

    const onOpponentJoined = (data: { nick1: string; nick2: string }) => {
      playJoinSound();
      const rid = roomIdRef.current;
      if (rid) socket.emit('clear_chat', rid);
      setVsAnimation(data);
      if (vsTimer) clearTimeout(vsTimer);
      vsTimer = setTimeout(() => setVsAnimation(null), 2500);
    };

    const onChatCleared = () => {
      setGameState(prev => (prev ? { ...prev, messages: [] } : null));
    };

    const onOpponentTyping = (isTyping: boolean) => setOpponentTyping(isTyping);

    const onRoomClosed = (data: { reason: string }) => {
      setMessage(`Комната закрыта: ${data.reason}`);
      clearSavedRoom();
      setLeftGame(null);
      setGameState(null);
      setRoomId(null);
      setPersonalGameOver(null);
      setWaitingRestart(false);
      setOpponentTyping(false);
    };

    const onSessionReplaced = () => {
      // Новое соединение с тем же токеном перехватило игрока. Не трогаем
      // localStorage (там токен новой вкладки) и не пытаемся реконнектиться
      // автоматически из устаревшей вкладки.
      suppressReconnectRef.current = true;
      setMessage('Игра открыта в другом окне');
      setLeftGame(null);
      setGameState(null);
      setRoomId(null);
      setPersonalGameOver(null);
      setWaitingRestart(false);
      setReconnecting(false);
      setOpponentTyping(false);
    };

    socket.on('game_state', onGameState);
    socket.on('game_over', onGameOver);
    socket.on('opponent_joined', onOpponentJoined);
    socket.on('chat_cleared', onChatCleared);
    socket.on('opponent_typing', onOpponentTyping);
    socket.on('room_closed', onRoomClosed);
    socket.on('session_replaced', onSessionReplaced);

    return () => {
      socket.off('game_state', onGameState);
      socket.off('game_over', onGameOver);
      socket.off('opponent_joined', onOpponentJoined);
      socket.off('chat_cleared', onChatCleared);
      socket.off('opponent_typing', onOpponentTyping);
      socket.off('room_closed', onRoomClosed);
      socket.off('session_replaced', onSessionReplaced);
      if (vsTimer) clearTimeout(vsTimer);
      if (shakeTimer) clearTimeout(shakeTimer);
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
      <LobbyScreen
        nick={nick}
        isPrivate={isPrivate}
        onPrivateChange={setIsPrivate}
        onCreateRoom={createRoom}
        onOpenJoin={() => setShowJoinModal(true)}
        onOpenRooms={() => setShowRoomList(true)}
        onOpenProfile={() => setShowProfile(true)}
        onOpenLeaderboard={() => setShowLeaderboard(true)}
        onOpenSettings={() => setShowSettings(true)}
        onOpenRules={() => setShowRules(true)}
        onOpenPuzzles={() => setShowPuzzles(true)}
        onOpenBot={(difficulty) => {
          setBotDifficulty(difficulty);
          setShowBotGame(true);
        }}
      />
    );
  } else {
    content = (
      <GameScreen
        socket={socket}
        gameState={gameState}
        roomId={roomId}
        isMobile={isMobile}
        validMoves={validMoves}
        reconnecting={reconnecting}
        vsAnimation={vsAnimation}
        personalGameOver={personalGameOver}
        waitingRestart={waitingRestart}
        opponentTyping={opponentTyping}
        shakeBoard={shakeBoard}
        onCellClick={handleCellClick}
        onCopyRoomCode={copyRoomCode}
        onChatSend={handleChatSend}
        onBackToMenu={backToMenu}
        onForfeit={handleForfeit}
        onRestartRound={handleRestartRound}
        onStartNewSeries={handleStartNewSeries}
        onWaitForOpponent={handleWaitForOpponent}
        onClaimVictory={handleClaimVictory}
        onOpenSettings={() => setShowSettings(true)}
      />
    );
  }

  return (
    <>
      {!isOnline && (
        <div style={styles.offlineBanner}>
          <span style={{ fontSize: '16px', marginRight: '8px' }}>📡</span>
          Нет подключения — игра приостановлена
        </div>
      )}
      {!gameState && leftGame && (
        <div style={styles.returnBanner} role="status" aria-live="polite">
          <span>
            {leftGameSeconds > 0
              ? `Вы вышли из партии. Можно вернуться: ${leftGameSeconds}с`
              : 'Вы вышли из партии.'}
          </span>
          <button onClick={handleReturnToGame} style={styles.actionBtn}>
            Вернуться в игру
          </button>
        </div>
      )}
      {showOnboarding && (
        <Suspense fallback={<LoadingScreen />}>
          <Onboarding onFinish={() => setShowOnboarding(false)} />
        </Suspense>
      )}
      {content}
      {message && (
        <div style={styles.toast} role="status" aria-live="polite">
          {message}
        </div>
      )}
      {!gameState && showProfile && (
        <Suspense fallback={null}>
          <div style={styles.modalOverlay} onClick={() => setShowProfile(false)}>
            <ModalTrap style={styles.modal} onClose={() => setShowProfile(false)} ariaLabel="Профиль игрока">
              <Profile onClose={() => setShowProfile(false)} socket={socket} playerId={playerId} />
            </ModalTrap>
          </div>
        </Suspense>
      )}
      {!gameState && showLeaderboard && (
        <Suspense fallback={null}>
          <div style={styles.modalOverlay} onClick={() => setShowLeaderboard(false)}>
            <ModalTrap style={styles.modal} onClose={() => setShowLeaderboard(false)} ariaLabel="Таблица лидеров">
              <Leaderboard onClose={() => setShowLeaderboard(false)} socket={socket} playerId={playerId} />
            </ModalTrap>
          </div>
        </Suspense>
      )}
      {!gameState && showRoomList && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}
      {showSettings && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}
      {!gameState && showJoinModal && (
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
      {!gameState && showRules && (
        <Suspense fallback={null}>
          <RulesModal
            onClose={() => setShowRules(false)}
            onStartTutorial={() => {
              setShowRules(false);
              setShowTutorial(true);
            }}
          />
        </Suspense>
      )}
      <ConfirmDialog
        open={confirmExitOpen}
        title="Выйти из игры?"
        message="Текущая игра будет потеряна. Вы уверены?"
        onConfirm={handleConfirmExit}
        onCancel={() => setConfirmExitOpen(false)}
      />
      {showTutorial && (
        <Suspense fallback={<LoadingScreen />}>
          <TutorialGame onClose={() => setShowTutorial(false)} />
        </Suspense>
      )}
      {showBotGame && (
        <Suspense fallback={<LoadingScreen />}>
          <BotGame difficulty={botDifficulty} onClose={() => setShowBotGame(false)} />
        </Suspense>
      )}
      {showPuzzles && puzzleMode === null && (
        <Suspense fallback={<LoadingScreen />}>
          <PuzzleList
            onSelect={(d) => setPuzzleMode({ kind: 'practice', difficulty: d })}
            onSelectDaily={() => setPuzzleMode({ kind: 'daily' })}
            onClose={() => setShowPuzzles(false)}
            socket={socket}
            playerId={playerId}
          />
        </Suspense>
      )}
      {showPuzzles && puzzleMode !== null && (
        <Suspense fallback={<LoadingScreen />}>
          <PuzzleGame
            mode={puzzleMode}
            playerId={playerId}
            socket={socket}
            onChangeDifficulty={() => setPuzzleMode(null)}
            onClose={() => {
              setShowPuzzles(false);
              setPuzzleMode(null);
            }}
          />
        </Suspense>
      )}
    </>
  );
};

export default Game;
