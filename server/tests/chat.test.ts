import { createServer, Server as HttpServer } from 'http';
import { Server } from 'socket.io';
import { io as Client, Socket as ClientSocket } from 'socket.io-client';
import { setupSocket, clearAllDisconnectTimers } from '../src/socket/handler';
import { runtime } from '../src/socket/state';

let httpServer: HttpServer;
let io: Server;
let port: number;
const clients: ClientSocket[] = [];
let seq = 0;

const RUN_ID = `chat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

function connectClient(): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const c = Client(`http://localhost:${port}`, { forceNew: true, reconnection: false });
    clients.push(c);
    c.on('connect', () => resolve(c));
    c.on('connect_error', reject);
  });
}

function emitAck<T = any>(client: ClientSocket, event: string, ...args: any[]): Promise<T> {
  return new Promise((resolve) => {
    client.emit(event, ...args, (res: T) => resolve(res));
  });
}

function waitEvent<T = any>(client: ClientSocket, event: string, timeoutMs = 3000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      client.off(event, onEvent);
      reject(new Error(`Timeout waiting for ${event}`));
    }, timeoutMs);
    const onEvent = (data: T) => {
      clearTimeout(timer);
      resolve(data);
    };
    client.once(event, onEvent);
  });
}

function waitEventWhere<T = any>(
  client: ClientSocket,
  event: string,
  predicate: (data: T) => boolean,
  timeoutMs = 3000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      client.off(event, onEvent);
      reject(new Error(`Timeout waiting for ${event}`));
    }, timeoutMs);
    const onEvent = (data: T) => {
      if (!predicate(data)) return;
      clearTimeout(timer);
      client.off(event, onEvent);
      resolve(data);
    };
    client.on(event, onEvent);
  });
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function createRoom(prefix: string, withSpectator = false) {
  const n = ++seq;
  const host = await connectClient();
  const guest = await connectClient();
  const created = await emitAck(host, 'create_room', {
    maxWins: 1,
    playerId: `${RUN_ID}-${prefix}-${n}-host`,
    nick: 'Host',
  });
  const roomId = created.roomId as string;
  await emitAck(guest, 'join_room', {
    roomId,
    playerId: `${RUN_ID}-${prefix}-${n}-guest`,
    nick: 'Guest',
  });
  let spectator: ClientSocket | undefined;
  if (withSpectator) {
    spectator = await connectClient();
    const res = await emitAck(spectator, 'spectate_room', { roomId });
    expect(res.error).toBeUndefined();
  }
  return { host, guest, spectator, roomId };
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

afterEach(async () => {
  for (const c of clients.splice(0)) c.disconnect();
  await wait(30);
  clearAllDisconnectTimers();
  runtime.games.clear();
  runtime.chatMessages.clear();
  runtime.userRoomCount.clear();
});

afterAll((done) => {
  clearAllDisconnectTimers();
  io.close(() => {
    httpServer.close(() => done());
  });
});

describe('Чат и индикатор набора текста', () => {
  test('typing отправляется сопернику только в существующей комнате', async () => {
    const { host, guest, roomId } = await createRoom('typing');

    const received = waitEvent<boolean>(guest, 'opponent_typing');
    host.emit('typing', `  ${roomId.toLowerCase()} `, true);
    await expect(received).resolves.toBe(true);

    const stopped = waitEvent<boolean>(host, 'opponent_typing');
    guest.emit('typing', roomId, false);
    await expect(stopped).resolves.toBe(false);

    host.emit('typing', 'bad', true);
    host.emit('typing', 'ZZZZ', true);
    await wait(30);
  });

  test('сообщения игроков сохраняются, санитизируются и рассылаются игрокам и зрителю', async () => {
    const { host, guest, spectator, roomId } = await createRoom('messages', true);

    const guestFirst = waitEventWhere<any>(guest, 'game_state', (s) => s.messages.length === 1);
    const specFirst = waitEventWhere<any>(spectator!, 'game_state', (s) => s.messages.length === 1);
    host.emit('chat_message', roomId, '<b>Привет</b>');
    const [guestState, specState] = await Promise.all([guestFirst, specFirst]);
    expect(guestState.messages[0]).toMatchObject({ sender: 'Host', text: 'bПривет/b' });
    expect(specState.messages[0]).toMatchObject({ sender: 'Host', text: 'bПривет/b' });

    const hostSecond = waitEventWhere<any>(host, 'game_state', (s) => s.messages.length === 2);
    guest.emit('chat_message', roomId, 'Ответ');
    const secondState = await hostSecond;
    expect(secondState.messages[1]).toMatchObject({ sender: 'Guest', text: 'Ответ' });

    // Некорректные типы, пустой после санитизации текст и сообщения зрителя игнорируются.
    host.emit('chat_message', roomId, { text: 'bad' });
    host.emit('chat_message', 'bad', 'x');
    host.emit('chat_message', roomId, '<<>>');
    spectator!.emit('chat_message', roomId, 'я зритель');
    await wait(50);
    expect(runtime.chatMessages.get(roomId)).toHaveLength(2);

    const guestThird = waitEventWhere<any>(guest, 'game_state', (s) => s.messages.length === 3);
    host.emit('chat_message', roomId, 'Ещё');
    const third = await guestThird;
    expect(third.messages[2]).toMatchObject({ sender: 'Host', text: 'Ещё' });
  });

  test('история чата ограничена 50 последними сообщениями', async () => {
    const { host, guest, roomId } = await createRoom('cap');
    runtime.chatMessages.set(
      roomId,
      Array.from({ length: 50 }, (_, i) => ({
        sender: 'Seed',
        text: `m${i}`,
        timestamp: i,
      })),
    );

    const updated = waitEventWhere<any>(
      guest,
      'game_state',
      (s) => s.messages.length === 50 && s.messages[49]?.text === 'overflow',
    );
    host.emit('chat_message', roomId, 'overflow');
    const state = await updated;
    expect(state.messages[0].text).toBe('m1');
    expect(state.messages[49].text).toBe('overflow');
  });

  test('rate limit пропускает пять сообщений за 10 секунд', async () => {
    const { host, guest, roomId } = await createRoom('rate');

    const fiveMessages = waitEventWhere<any>(
      guest,
      'game_state',
      (s) => s.messages.length === 5,
    );
    for (let i = 0; i < 5; i++) {
      host.emit('chat_message', roomId, `m${i}`);
    }
    await fiveMessages;

    host.emit('chat_message', roomId, 'm5');
    await wait(50);
    expect(runtime.chatMessages.get(roomId)?.map((m) => m.text)).toEqual([
      'm0', 'm1', 'm2', 'm3', 'm4',
    ]);
  });

  test('clear_chat очищает историю только для игрока и уведомляет комнату', async () => {
    const { host, guest, spectator, roomId } = await createRoom('clear', true);
    runtime.chatMessages.set(roomId, [{ sender: 'Host', text: 'old', timestamp: 1 }]);

    // Зритель не может очистить чат.
    spectator!.emit('clear_chat', roomId);
    await wait(30);
    expect(runtime.chatMessages.get(roomId)).toHaveLength(1);

    const cleared = waitEvent(guest, 'chat_cleared');
    host.emit('clear_chat', ` ${roomId.toLowerCase()} `);
    await cleared;
    expect(runtime.chatMessages.get(roomId)).toEqual([]);

    host.emit('clear_chat', 'bad');
    host.emit('clear_chat', 'ZZZZ');
    await wait(20);
  });
});
