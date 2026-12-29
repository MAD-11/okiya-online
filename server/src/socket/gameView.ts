import { Server } from 'socket.io';
import { Game } from '../game/Game';
import { runtime } from './state';
import { isSocketOnline, socketData } from './helpers';

export function countSpectators(io: Server, roomId: string): number {
  const room = io.sockets.adapter.rooms.get(roomId);
  if (!room) return 0;
  let count = 0;
  for (const socketId of room) {
    const s = io.sockets.sockets.get(socketId);
    const data = s ? socketData(s) : null;
    if (data?.isSpectator && data.spectatingRoom === roomId) count++;
  }
  return count;
}

export function getClientGameState(game: Game, playerSocketId?: string, io?: Server) {
  const isHost = playerSocketId === game.hostSocketId;
  const myScore = isHost ? game.scores.host : game.scores.guest;
  const opponentScore = isHost ? game.scores.guest : game.scores.host;

  const myColor: 'red' | 'black' | null = playerSocketId
    ? game.players.red === playerSocketId
      ? 'red'
      : game.players.black === playerSocketId
        ? 'black'
        : null
    : null;
  const opponentColor: 'red' | 'black' | null = myColor
    ? myColor === 'red' ? 'black' : 'red'
    : null;
  const reservedForOpponent = !!opponentColor && game.reservedSlot === opponentColor;
  const effectiveReservedSlot = myColor
    ? (reservedForOpponent ? game.reservedSlot : null)
    : game.reservedSlot;

  const roomId = game.roomId || '';
  let opponentConnected = false;
  const opponentSocketId = opponentColor === 'red'
    ? game.players.red
    : opponentColor === 'black'
      ? game.players.black
      : undefined;
  if (io && opponentColor && !reservedForOpponent && opponentSocketId) {
    opponentConnected = isSocketOnline(io, opponentSocketId);
  }
  // Если соперник отключился (закрыл вкладку) и ещё не истёк grace-период,
  // сообщаем клиенту дедлайн, чтобы показать обратный отсчёт.
  const opponentGraceEndsAt = io && opponentColor && !reservedForOpponent &&
    opponentSocketId && !opponentConnected
    ? runtime.disconnectDeadlines.get(`${roomId}_${opponentSocketId}`) ?? null
    : null;

  return {
    board: game.board,
    currentPlayer: game.currentPlayer,
    status: game.status,
    winner: game.winner,
    lastPickedTile: game.lastPickedTile,
    myColor,
    myScore,
    opponentScore,
    maxWins: game.maxWins,
    roundFinished: game.roundFinished,
    seriesWinner: game.seriesWinner,
    isHost: playerSocketId === game.hostSocketId,
    turnStartedAt: game.turnStartedAt,
    turnDuration: game.turnDuration,
    turnPaused: game.isTimerPaused(),
    turnRemainingMs: game.getTimerRemainingMs(),
    // Серверное время нужно клиенту, чтобы таймер не зависел от
    // рассинхронизации часов на устройстве игрока.
    serverNow: Date.now(),
    lastMove: game.lastMove,
    opponentConnected,
    opponentGraceEndsAt,
    opponentLeft: !!effectiveReservedSlot,
    opponentLeftGraceEndsAt: effectiveReservedSlot ? game.reservedUntil : null,
    leaveStatus: effectiveReservedSlot ? game.leaveStatus : null,
    nickRed: game.nickRed,
    nickBlack: game.nickBlack,
    myNick: playerSocketId === game.hostSocketId
      ? game.nickRed
      : (playerSocketId === game.guestSocketId ? game.nickBlack : ''),
    messages: runtime.chatMessages.get(roomId) || [],
    hostSkin: game.hostSkin,
    guestSkin: game.guestSkin,
    isPrivate: game.isPrivate,
    isSpectator: false,
  };
}

export function buildSpectatorState(game: Game, io: Server) {
  return {
    ...getClientGameState(game, undefined, io),
    isSpectator: true,
    myColor: null,
    isHost: false,
    myNick: 'Зритель',
  };
}

export function sendSpectatorGameState(io: Server, game: Game): void {
  if (!game.roomId) return;
  const room = io.sockets.adapter.rooms.get(game.roomId);
  if (!room) return;
  const state = buildSpectatorState(game, io);
  for (const socketId of room) {
    const s = io.sockets.sockets.get(socketId);
    if (!s) continue;
    const data = socketData(s);
    if (data.isSpectator && data.spectatingRoom === game.roomId) {
      s.emit('game_state', state);
    }
  }
}

export function notifySpectatorsRoomClosed(io: Server, roomId: string, reason: string): void {
  const room = io.sockets.adapter.rooms.get(roomId);
  if (!room) return;
  for (const socketId of room) {
    const s = io.sockets.sockets.get(socketId);
    if (!s) continue;
    const data = socketData(s);
    if (data.isSpectator && data.spectatingRoom === roomId) {
      s.emit('room_closed', { reason });
      s.leave(roomId);
      data.isSpectator = false;
      data.spectatingRoom = null;
    }
  }
}

export function sendPersonalGameState(io: Server, game: Game): void {
  const redId = game.players.red;
  const blackId = game.players.black;
  if (redId) {
    const redSocket = io.sockets.sockets.get(redId);
    if (redSocket) redSocket.emit('game_state', getClientGameState(game, redId, io));
  }
  if (blackId) {
    const blackSocket = io.sockets.sockets.get(blackId);
    if (blackSocket) blackSocket.emit('game_state', getClientGameState(game, blackId, io));
  }
}

export function buildGameOverData(game: Game, color: 'red' | 'black') {
  const yourResult = game.winner === 'draw'
    ? 'draw'
    : game.winner === color
      ? 'win'
      : 'lose';
  return { winner: game.winner, yourResult, seriesWinner: game.seriesWinner };
}

export function sendPersonalGameOver(io: Server, game: Game): void {
  const redId = game.players.red;
  const blackId = game.players.black;

  if (redId) {
    const redSocket = io.sockets.sockets.get(redId);
    if (redSocket) redSocket.emit('game_over', buildGameOverData(game, 'red'));
  }
  if (blackId) {
    const blackSocket = io.sockets.sockets.get(blackId);
    if (blackSocket) blackSocket.emit('game_over', buildGameOverData(game, 'black'));
  }
}
