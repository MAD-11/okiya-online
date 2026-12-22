import { createServer, Server as HttpServer } from 'http';
import { Server } from 'socket.io';
import { io as Client, Socket as ClientSocket } from 'socket.io-client';
import { setupSocket } from '../src/socket/handler';

let httpServer: HttpServer;
let io: Server;
let port: number;

function connectClient(): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const c = Client(`http://localhost:${port}`, { forceNew: true, reconnection: false });
    c.on('connect', () => resolve(c));
    c.on('connect_error', reject);
  });
}

function emitAck<T = any>(client: ClientSocket, event: string, ...args: any[]): Promise<T> {
  return new Promise((resolve) => {
    client.emit(event, ...args, (res: T) => resolve(res));
  });
}

function waitEvent<T = any>(client: ClientSocket, event: string): Promise<T> {
  return new Promise((resolve) => {
    client.once(event, (data: T) => resolve(data));
  });
}

beforeAll((done) => {
  httpServer = createServer();
  io = new Server(httpServer);
  setupSocket(io, new Map());
  httpServer.listen(0, () => {
    port = (httpServer.address() as any).port;
    done();
  });
});

afterAll((done) => {
  io.close();
  httpServer.close(() => done());
});

describe('Критические исправления жизненного цикла комнаты', () => {
  test('после одиночной игры работает реванш', async () => {
    const host = await connectClient();
    const guest = await connectClient();

    const created = await emitAck(host, 'create_room', {
      maxWins: 1, playerId: 'rematch-host', nick: 'Host',
    });
    const roomId = created.roomId;
    await emitAck(guest, 'join_room', { roomId, playerId: 'rematch-guest', nick: 'Guest' });

    const gameOver = waitEvent(host, 'game_over');
    await emitAck(guest, 'forfeit', roomId);
    await gameOver;

    // Комната не удалена, оба игрока могут запросить новый раунд.
    const hostRestart = await emitAck(host, 'restart_round', roomId);
    expect(hostRestart.error).toBeUndefined();
    const guestRestart = await emitAck(guest, 'restart_round', roomId);
    expect(guestRestart.error).toBeUndefined();

    // После смены цветов первый ход делает гость (красные).
    const move = await emitAck(guest, 'move', roomId, 0, 0);
    expect(move.success).toBe(true);

    host.emit('leave_room', roomId);
    guest.emit('leave_room', roomId);
    host.disconnect();
    guest.disconnect();
  });

  test('после выхода соперника сохраняются приватность и токен оставшегося игрока', async () => {
    const host = await connectClient();
    const guest = await connectClient();
    const spec = await connectClient();

    const created = await emitAck(host, 'create_room', {
      maxWins: 1, playerId: 'private-host', nick: 'Host', isPrivate: true,
    });
    const roomId = created.roomId;
    const guestJoined = await emitAck(guest, 'join_room', {
      roomId, playerId: 'private-guest', nick: 'Guest',
    });
    const guestToken = guestJoined.playerToken;
    expect(guestToken).toBeTruthy();

    // Выходит хост (красные), остаётся гость (чёрные).
    host.emit('leave_room', roomId);
    await new Promise((r) => setTimeout(r, 50));

    // Комната осталась приватной.
    const spectate = await emitAck(spec, 'spectate_room', { roomId });
    expect(spectate.error).toMatch(/приватн/i);

    // Токен оставшегося игрока не потерян — переподключение работает.
    guest.disconnect();
    const reconnected = await connectClient();
    const res = await emitAck(reconnected, 'reconnect_room', roomId, guestToken);
    expect(res.error).toBeUndefined();
    expect(res.success).toBe(true);

    reconnected.emit('leave_room', roomId);
    reconnected.disconnect();
    spec.disconnect();
  });

  test('серия до 3 побед: следующая партия и новая серия в той же комнате', async () => {
    const host = await connectClient();
    const guest = await connectClient();

    const created = await emitAck(host, 'create_room', {
      maxWins: 3, playerId: 'series-host', nick: 'Host',
    });
    const roomId = created.roomId;
    await emitAck(guest, 'join_room', { roomId, playerId: 'series-guest', nick: 'Guest' });

    for (let round = 1; round <= 3; round++) {
      const hostOver = waitEvent(host, 'game_over');
      await emitAck(guest, 'forfeit', roomId);
      const over = await hostOver;

      if (round < 3) {
        expect(over.seriesWinner).toBeNull();
        await emitAck(host, 'restart_round', roomId);
        await emitAck(guest, 'restart_round', roomId);
      } else {
        expect(over.seriesWinner).toBe('host');
      }
    }

    // После завершения серии комната остаётся доступной для новой серии.
    const resetState = waitEvent(host, 'game_state');
    const firstReset = await emitAck(host, 'reset_room', roomId);
    expect(firstReset.error).toBeUndefined();
    const secondReset = await emitAck(guest, 'reset_room', roomId);
    expect(secondReset.error).toBeUndefined();

    const state = await resetState;
    expect(state.status).toBe('playing');
    expect(state.seriesWinner).toBeNull();
    expect(state.maxWins).toBe(3);
    expect(state.myScore).toBe(0);
    expect(state.opponentScore).toBe(0);

    host.emit('leave_room', roomId);
    guest.emit('leave_room', roomId);
    host.disconnect();
    guest.disconnect();
  });

  test('после смены цветов реконнект возвращает игроков в их слоты и сохраняет счёт серии', async () => {
    const host = await connectClient();
    const guest = await connectClient();

    const created = await emitAck(host, 'create_room', {
      maxWins: 3, playerId: 'swap-host', nick: 'Host',
    });
    const roomId = created.roomId;
    const hostToken = created.playerToken;
    const joined = await emitAck(guest, 'join_room', {
      roomId, playerId: 'swap-guest', nick: 'Guest',
    });
    const guestToken = joined.playerToken;

    // Хост (красные) выигрывает первую партию и получает очко в серии.
    const firstOver = waitEvent(host, 'game_over');
    await emitAck(guest, 'forfeit', roomId);
    await firstOver;

    // Оба голосуют за следующую партию — цвета и слоты меняются.
    await emitAck(host, 'restart_round', roomId);
    await emitAck(guest, 'restart_round', roomId);

    await new Promise((r) => setTimeout(r, 30));
    host.disconnect();
    guest.disconnect();

    const reconnectedHost = await connectClient();
    const reconnectedGuest = await connectClient();
    const hostStatePromise = waitEvent(reconnectedHost, 'game_state');
    const guestStatePromise = waitEvent(reconnectedGuest, 'game_state');

    const hostRes = await emitAck(reconnectedHost, 'reconnect_room', roomId, hostToken);
    const guestRes = await emitAck(reconnectedGuest, 'reconnect_room', roomId, guestToken);
    expect(hostRes.error).toBeUndefined();
    expect(guestRes.error).toBeUndefined();

    const [hostState, guestState] = await Promise.all([hostStatePromise, guestStatePromise]);
    // После смены цветов хост играет чёрными, но его очко в серии сохраняется.
    expect(hostState.myColor).toBe('black');
    expect(hostState.isHost).toBe(false);
    expect(hostState.myScore).toBe(1);
    expect(hostState.opponentScore).toBe(0);

    // Гость теперь красные (хост-слот) и делает первый ход новой партии.
    expect(guestState.myColor).toBe('red');
    expect(guestState.isHost).toBe(true);
    expect(guestState.myScore).toBe(0);
    expect(guestState.opponentScore).toBe(1);

    const move = await emitAck(reconnectedGuest, 'move', roomId, 0, 0);
    expect(move.success).toBe(true);

    reconnectedHost.emit('leave_room', roomId);
    reconnectedGuest.emit('leave_room', roomId);
    reconnectedHost.disconnect();
    reconnectedGuest.disconnect();
  });

  test('reconnect_room с неверным токеном отклоняется и не ломает комнату', async () => {
    const host = await connectClient();
    const intruder = await connectClient();
    const guest = await connectClient();

    const created = await emitAck(host, 'create_room', {
      maxWins: 1, playerId: 'token-host', nick: 'Host',
    });
    const roomId = created.roomId;

    const bad = await emitAck(intruder, 'reconnect_room', roomId, 'wrong-token');
    expect(bad.error).toBe('Неверный токен');

    // Оригинальный хост сохраняет слот: гость может войти, а хост — сделать ход.
    const joined = await emitAck(guest, 'join_room', {
      roomId, playerId: 'token-guest', nick: 'Guest',
    });
    expect(joined.error).toBeUndefined();
    const move = await emitAck(host, 'move', roomId, 0, 0);
    expect(move.success).toBe(true);

    host.emit('leave_room', roomId);
    guest.emit('leave_room', roomId);
    host.disconnect();
    guest.disconnect();
    intruder.disconnect();
  });

  test('некорректные типы и отсутствие callback не роняют сервер', async () => {
    const host = await connectClient();
    const probe = await connectClient();

    const created = await emitAck(host, 'create_room', {
      maxWins: 1, playerId: { bad: true }, nick: { bad: true }, skin: 123,
    });
    expect(created.roomId).toBeDefined();

    host.emit('chat_message', created.roomId, { text: 'bad' });
    host.emit('list_rooms');
    host.emit('get_profile');
    host.emit('restart_round', created.roomId);
    host.emit('reset_room', created.roomId);
    await new Promise((r) => setTimeout(r, 100));

    // Соединение и сервер продолжают работать.
    const rooms = await emitAck(probe, 'list_rooms');
    expect(Array.isArray(rooms)).toBe(true);

    host.emit('leave_room', created.roomId);
    host.disconnect();
    probe.disconnect();
  });
});
