import { Server, Socket } from 'socket.io';
import { logger } from '../../logger';
import { runtime } from '../state';
import {
  isPlayer,
  isSocketOnline,
  normalizeRoomId,
  sanitize,
} from '../helpers';
import { checkChatRate } from '../rateLimit';
import {
  sendPersonalGameState,
  sendSpectatorGameState,
} from '../gameView';

/** Чат и индикатор набора текста. */
export function registerChatHandlers(io: Server, socket: Socket): void {
  // --------------------------------------------------------
  // TYPING
  // --------------------------------------------------------
  socket.on('typing', (roomIdRaw: string, isTyping: boolean) => {
    const roomId = normalizeRoomId(roomIdRaw);
    if (!roomId) return;
    const game = runtime.games.get(roomId);
    if (!game) return;
    if (!isSocketOnline(io, socket.id) || !isPlayer(game, socket.id)) return;

    const opponentId = game.players.red === socket.id ? game.players.black : game.players.red;
    if (!opponentId) return;
    const oppSocket = io.sockets.sockets.get(opponentId);
    oppSocket?.emit('opponent_typing', !!isTyping);
  });

  // --------------------------------------------------------
  // CHAT MESSAGE
  // --------------------------------------------------------
  socket.on('chat_message', (roomIdRaw: string, text: string) => {
    if (typeof roomIdRaw !== 'string' || typeof text !== 'string') return;
    const roomId = normalizeRoomId(roomIdRaw);
    if (!roomId) return;
    if (!checkChatRate(socket.id)) {
      logger.warn(`Rate limit: chat from ${socket.id}`);
      return;
    }
    const sanitizedText = sanitize(text).slice(0, 200);
    if (!sanitizedText) return;
    const game = runtime.games.get(roomId);
    if (!game) return;
    if (!isSocketOnline(io, socket.id) || !isPlayer(game, socket.id)) return; // зритель не может писать

    let sender = 'Игрок';
    if (socket.id === game.hostSocketId) {
      sender = game.nickRed;
    } else if (socket.id === game.guestSocketId) {
      sender = game.nickBlack;
    }

    const msg = { sender, text: sanitizedText, timestamp: Date.now() };
    if (!runtime.chatMessages.has(roomId)) {
      runtime.chatMessages.set(roomId, []);
    }
    runtime.chatMessages.get(roomId)!.push(msg);
    if (runtime.chatMessages.get(roomId)!.length > 50) {
      runtime.chatMessages.set(roomId, runtime.chatMessages.get(roomId)!.slice(-50));
    }
    sendPersonalGameState(io, game);
    sendSpectatorGameState(io, game);
  });

  // --------------------------------------------------------
  // CLEAR CHAT
  // --------------------------------------------------------
  socket.on('clear_chat', (roomIdRaw: string) => {
    const roomId = normalizeRoomId(roomIdRaw);
    if (!roomId) return;
    const game = runtime.games.get(roomId);
    if (!game) return;
    if (!isSocketOnline(io, socket.id) || !isPlayer(game, socket.id)) return;
    if (runtime.chatMessages.has(roomId)) {
      runtime.chatMessages.set(roomId, []);
      io.to(roomId).emit('chat_cleared');
    }
  });
}
