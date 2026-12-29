import React, { useEffect, useState } from 'react';
import { Socket } from 'socket.io-client';
import Board from './Board';
import Timer from './Timer';
import LastPickedTile from './LastPickedTile';
import Chat from './Chat';
import { GameState, ValidMoves } from '../types/game';
import { getRoundActionLabel, getSeriesStatusText } from '../game/seriesUi';
import { styles } from './gameStyles';

interface GameScreenProps {
  socket: Socket | null;
  gameState: GameState;
  roomId: string | null;
  isMobile: boolean;
  validMoves: ValidMoves;
  reconnecting: boolean;
  vsAnimation: { nick1: string; nick2: string } | null;
  personalGameOver: string | null;
  waitingRestart: boolean;
  opponentTyping: boolean;
  shakeBoard: boolean;
  onCellClick: (row: number, col: number) => void;
  onCopyRoomCode: () => void;
  onChatSend: (text: string) => void;
  onBackToMenu: () => void;
  onForfeit: () => void;
  onRestartRound: () => void;
  onStartNewSeries: () => void;
  onWaitForOpponent: () => void;
  onClaimVictory: () => void;
  onOpenSettings: () => void;
}

const GameScreen: React.FC<GameScreenProps> = ({
  socket,
  gameState,
  roomId,
  isMobile,
  validMoves,
  reconnecting,
  vsAnimation,
  personalGameOver,
  waitingRestart,
  opponentTyping,
  shakeBoard,
  onCellClick,
  onCopyRoomCode,
  onChatSend,
  onBackToMenu,
  onForfeit,
  onRestartRound,
  onStartNewSeries,
  onWaitForOpponent,
  onClaimVictory,
  onOpenSettings,
}) => {
  const isSpectator = !gameState.myColor;
  const opponentLeft = !!gameState.opponentLeft && !isSpectator;
  const opponentDisconnected =
    !isSpectator &&
    !opponentLeft &&
    !gameState.opponentConnected &&
    typeof gameState.opponentGraceEndsAt === 'number';
  const leaveStatus = gameState.leaveStatus ?? null;
  const countdownEndsAt = opponentLeft && leaveStatus === 'grace'
    ? gameState.opponentLeftGraceEndsAt
    : opponentDisconnected
      ? gameState.opponentGraceEndsAt
      : null;
  const [graceLeftSec, setGraceLeftSec] = useState(0);

  useEffect(() => {
    if (typeof countdownEndsAt !== 'number') {
      setGraceLeftSec(0);
      return;
    }
    const remainingMs = Math.max(
      0,
      countdownEndsAt - (gameState.serverNow ?? Date.now()),
    );
    const deadline = Date.now() + remainingMs;
    const tick = () => {
      setGraceLeftSec(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    };
    tick();
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, [
    countdownEndsAt,
    gameState.serverNow,
  ]);

  const canRestart = gameState.roundFinished && !waitingRestart && !opponentLeft;
  const canStartNewSeries = !!gameState.seriesWinner && !waitingRestart && !opponentLeft;
  const roundActionLabel = getRoundActionLabel(gameState.maxWins, null);
  const newSeriesLabel = getRoundActionLabel(gameState.maxWins, gameState.seriesWinner);
  const seriesStatusText = getSeriesStatusText(gameState);
  const showWaitingForOpponent =
    gameState.status === 'waiting' && !isSpectator && !opponentLeft;
  const showGameOverBlock =
    !!personalGameOver ||
    !!gameState.seriesWinner ||
    opponentLeft ||
    opponentDisconnected ||
    showWaitingForOpponent;

  const leaveNotice = opponentLeft ? (
    <div style={styles.leaveNotice}>
      {leaveStatus === 'grace' && (
        <>
          <p style={{ margin: '0 0 6px' }} role="status" aria-live="polite">
            Соперник вышел из игры.
          </p>
          <p style={{ ...styles.leaveNoticeHint, margin: 0 }}>
            Ожидание возвращения: {graceLeftSec}с
          </p>
        </>
      )}
      {leaveStatus === 'choice' && (
        <>
          <p style={{ margin: '0 0 10px' }} role="status" aria-live="polite">
            Соперник не вернулся. Что сделать?
          </p>
          <div style={styles.buttonRow}>
            <button onClick={onWaitForOpponent} style={styles.actionBtn}>
              Ждать
            </button>
            <button onClick={onClaimVictory} style={styles.actionBtn}>
              Присудить победу и ждать нового противника
            </button>
          </div>
        </>
      )}
      {leaveStatus === 'waiting' && (
        <>
          <p style={{ margin: '0 0 10px' }} role="status" aria-live="polite">
            Ожидание возвращения соперника…
          </p>
          <div style={styles.buttonRow}>
            <button onClick={onClaimVictory} style={styles.actionBtn}>
              Присудить победу
            </button>
          </div>
        </>
      )}
    </div>
  ) : opponentDisconnected ? (
    <div style={styles.leaveNotice}>
      <p style={{ margin: '0 0 6px' }} role="status" aria-live="polite">
        Соперник не в сети.
      </p>
      <p style={{ ...styles.leaveNoticeHint, margin: 0 }}>
        Ожидание возвращения: {graceLeftSec}с
      </p>
    </div>
  ) : null;

  if (isMobile) {
    return (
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
              <button onClick={onCopyRoomCode} style={styles.copyBtn} title="Скопировать ссылку на комнату" aria-label="Скопировать ссылку на комнату">📋</button>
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
                  onSend={onChatSend}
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
                onClick={onCellClick}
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
              <Timer
                turnStartedAt={gameState.turnStartedAt}
                turnDuration={gameState.turnDuration}
                serverNow={gameState.serverNow}
                paused={!!gameState.turnPaused}
                pausedRemainingMs={gameState.turnRemainingMs}
              />
            </div>
          )}
          {showGameOverBlock && (
            <div style={styles.gameOverBlock}>
              {(personalGameOver || gameState.seriesWinner) && (
                <p style={styles.message} role="status" aria-live="polite">
                  {personalGameOver ?? 'Серия завершена.'}
                </p>
              )}
              {leaveNotice}
              {showWaitingForOpponent && (
                <p
                  style={{
                    fontSize: 13,
                    color: 'var(--secondary-text)',
                    margin: personalGameOver ? '6px 0 0' : 0,
                  }}
                  role="status"
                  aria-live="polite"
                >
                  {personalGameOver ? 'Ожидание нового соперника…' : 'Ожидание соперника…'}
                </p>
              )}
              {canRestart && (
                <button onClick={onRestartRound} style={styles.actionBtn}>
                  {roundActionLabel}
                </button>
              )}
              {canStartNewSeries && (
                <button onClick={onStartNewSeries} style={styles.actionBtn}>
                  {newSeriesLabel}
                </button>
              )}
              {waitingRestart && <p style={{ fontSize: 13, color: 'var(--secondary-text)' }} role="status" aria-live="polite">Ожидание соперника…</p>}
            </div>
          )}
          <div style={styles.mobileButtonRow}>
            <button onClick={onBackToMenu} style={styles.actionBtn}>Меню</button>
            {gameState.status === 'playing' && !isSpectator && !opponentLeft && (
              <button onClick={onForfeit} style={{ ...styles.actionBtn, backgroundColor: '#b5651d' }}>Сдаться</button>
            )}
            <button onClick={onOpenSettings} style={{ ...styles.actionBtn, backgroundColor: 'var(--game-btn-bg)' }}>Настройки</button>
          </div>
        </div>
      </div>
    );
  }

  return (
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
            <button onClick={onCopyRoomCode} style={styles.copyBtn} title="Скопировать ссылку на комнату" aria-label="Скопировать ссылку на комнату">📋</button>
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
          <Timer
            turnStartedAt={gameState.turnStartedAt}
            turnDuration={gameState.turnDuration}
            serverNow={gameState.serverNow}
            paused={!!gameState.turnPaused}
            pausedRemainingMs={gameState.turnRemainingMs}
          />
        </div>
      )}
      <div style={styles.gameLayoutDesktop}>
        {!isSpectator && (
          <div style={styles.chatColumn}>
            <Chat
              messages={gameState.messages ?? []}
              onSend={onChatSend}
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
              onClick={onCellClick}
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
              {(personalGameOver || gameState.seriesWinner) && (
                <p style={styles.message} role="status" aria-live="polite">
                  {personalGameOver ?? 'Серия завершена.'}
                </p>
              )}
              {leaveNotice}
              {showWaitingForOpponent && (
                <p
                  style={{
                    fontSize: 13,
                    color: 'var(--secondary-text)',
                    margin: personalGameOver ? '6px 0 0' : 0,
                  }}
                  role="status"
                  aria-live="polite"
                >
                  {personalGameOver ? 'Ожидание нового соперника…' : 'Ожидание соперника…'}
                </p>
              )}
              {canRestart && (
                <button onClick={onRestartRound} style={styles.actionBtn}>
                  {roundActionLabel}
                </button>
              )}
              {canStartNewSeries && (
                <button onClick={onStartNewSeries} style={styles.actionBtn}>
                  {newSeriesLabel}
                </button>
              )}
              {waitingRestart && <p style={{ fontSize: 13, color: 'var(--secondary-text)' }} role="status" aria-live="polite">Ожидание соперника…</p>}
            </div>
          )}
          <div style={styles.buttonRow}>
            <button onClick={onBackToMenu} style={styles.actionBtn} title="Выйти в главное меню">Выйти в меню</button>
            {gameState.status === 'playing' && !isSpectator && !opponentLeft && (
              <button onClick={onForfeit} style={{ ...styles.actionBtn, backgroundColor: '#b5651d' }} title="Сдаться">Сдаться</button>
            )}
            <button onClick={onOpenSettings} style={{ ...styles.actionBtn, backgroundColor: 'var(--game-btn-bg)' }} title="Настройки">Настройки</button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default GameScreen;
