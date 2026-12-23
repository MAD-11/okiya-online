import { createServer, Server as HttpServer } from 'http';
import { Server } from 'socket.io';
import { io as Client, Socket as ClientSocket } from 'socket.io-client';
import { setupSocket } from '../src/socket/handler';

let httpServer: HttpServer;
let io: Server;
let port: number;

const DISCONNECT_GRACE_MS = 1200;
const TURN_DURATION_MS = 300;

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

function waitEvent<T = any>(
  client: ClientSocket,
  event: string,
  timeoutMs = 3000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const onEvent = (data: T) => {
      clearTimeout(timer);
      resolve(data);
    };
    const timer = setTimeout(() => {
      client.off(event, onEvent);
      reject(new Error(`Timeout waiting for ${event}`));
    }, timeoutMs);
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
    const onEvent = (data: T) => {
      if (!predicate(data)) return;
      clearTimeout(timer);
      client.off(event, onEvent);
      resolve(data);
    };
    const timer = setTimeout(() => {
      client.off(event, onEvent);
      reject(new Error(`Timeout waiting for ${event}`));
    }, timeoutMs);
    client.on(event, onEvent);
  });
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function createPlayingRoom(prefix: string) {
  const host = await connectClient();
  const guest = await connectClient();
  const created = await emitAck(host, 'create_room', {
    maxWins: 1,
    playerId: `${prefix}-host`,
    nick: 'Host',
  });
  const roomId = created.roomId as string;
  const hostToken = created.playerToken as string;
  const joined = await emitAck(guest, 'join_room', {
    roomId,
    playerId: `${prefix}-guest`,
    nick: 'Guest',
  });
  return { host, guest, roomId, hostToken, guestToken: joined.playerToken as string };
}

beforeAll((done) => {
  httpServer = createServer();
  io = new Server(httpServer);
  setupSocket(io, new Map(), {
    disconnectGraceMs: DISCONNECT_GRACE_MS,
    turnDurationMs: TURN_DURATION_MS,
  });
  httpServer.listen(0, () => {
    port = (httpServer.address() as any).port;
    done();
  });
});

afterAll((done) => {
  io.close();
  httpServer.close(() => done());
});

describe('Надёжность мультиплеера', () => {
  test('после grace-периода отключившийся игрок получает авто-поражение', async () => {
    const { host, guest, roomId } = await createPlayingRoom('auto-forfeit');

    const overPromise = waitEvent(guest, 'game_over', 3000);
    const waitingPromise = waitEventWhere<any>(
      guest,
      'game_state',
      (s) => s.status === 'waiting',
      3000,
    );
    host.disconnect();
    const over = await overPromise;

    expect(over.winner).toBe('black');
    expect(over.yourResult).toBe('win');

    // После авто-поражения соперника оставшийся игрок ждёт нового противника.
    const waiting = await waitingPromise;
    expect(waiting.status).toBe('waiting');
    expect(waiting.myColor).toBe('black');

    guest.emit('leave_room', roomId);
    await wait(30);
    guest.disconnect();
  });

  test('часы хода встают на паузу при дисконнекте и возобновляются после реконнекта', async () => {
    const { host, guest, roomId, guestToken } = await createPlayingRoom('pause');

    const pausedPromise = waitEventWhere<any>(
      host,
      'game_state',
      (s) => s.opponentConnected === false && s.turnPaused === true,
    );
    guest.disconnect();
    const pausedState = await pausedPromise;

    expect(pausedState.status).toBe('playing');
    expect(pausedState.opponentConnected).toBe(false);
    expect(pausedState.turnPaused).toBe(true);
    expect(pausedState.turnRemainingMs).toBeLessThanOrEqual(TURN_DURATION_MS);

    // Дольше длительности хода, но меньше grace-периода: ход не должен сгореть.
    await wait(TURN_DURATION_MS + 200);

    const guest2 = await connectClient();
    const resumedPromise = waitEventWhere<any>(
      guest2,
      'game_state',
      (s) => s.opponentConnected === true && s.turnPaused === false,
    );
    const reconnect = await emitAck(guest2, 'reconnect_room', roomId, guestToken);
    expect(reconnect.success).toBe(true);

    const resumedState = await resumedPromise;
    expect(resumedState.status).toBe('playing');
    expect(resumedState.opponentConnected).toBe(true);
    expect(resumedState.turnPaused).toBe(false);

    host.emit('leave_room', roomId);
    guest2.emit('leave_room', roomId);
    await wait(30);
    host.disconnect();
    guest2.disconnect();
  });

  test('новый сокет заменяет старую вкладку и переносит голос за рестарт', async () => {
    const { host, guest, roomId, hostToken } = await createPlayingRoom('replace');

    const firstOver = waitEvent(host, 'game_over');
    await emitAck(guest, 'forfeit', roomId);
    await firstOver;

    const vote = await emitAck(host, 'restart_round', roomId);
    expect(vote.error).toBeUndefined();

    const replacedPromise = waitEvent(host, 'session_replaced');
    const host2 = await connectClient();
    const reconnect = await emitAck(host2, 'reconnect_room', roomId, hostToken);
    expect(reconnect.success).toBe(true);
    await replacedPromise;

    const newRoundPromise = waitEvent(host2, 'game_state');
    const guestVote = await emitAck(guest, 'restart_round', roomId);
    expect(guestVote.error).toBeUndefined();

    const newRoundState = await newRoundPromise;
    expect(newRoundState.status).toBe('playing');
    // После смены цветов бывший хост играет чёрными, его очко серии сохранено.
    expect(newRoundState.myColor).toBe('black');
    expect(newRoundState.myScore).toBe(1);

    guest.emit('leave_room', roomId);
    host2.emit('leave_room', roomId);
    await wait(30);
    host.disconnect();
    host2.disconnect();
    guest.disconnect();
  });

  test('реконнект на завершённую партию повторно присылает итог game_over', async () => {
    const { host, guest, roomId, hostToken } = await createPlayingRoom('finished-reconnect');

    const firstOver = waitEvent(guest, 'game_over');
    await emitAck(host, 'forfeit', roomId);
    await firstOver;

    host.disconnect();
    const host2 = await connectClient();
    const statePromise = waitEvent(host2, 'game_state');
    const overPromise = waitEvent(host2, 'game_over');
    const reconnect = await emitAck(host2, 'reconnect_room', roomId, hostToken);
    expect(reconnect.success).toBe(true);

    const [state, over] = await Promise.all([statePromise, overPromise]);
    expect(state.status).toBe('finished');
    expect(state.winner).toBe('black');
    expect(over.winner).toBe('black');
    expect(over.yourResult).toBe('lose');

    guest.emit('leave_room', roomId);
    host2.emit('leave_room', roomId);
    await wait(30);
    guest.disconnect();
    host2.disconnect();
  });

  test('нельзя занять второй слот тем же сокетом или профилем', async () => {
    const host = await connectClient();
    const sameProfile = await connectClient();
    const guest = await connectClient();
    const guestDuplicate = await connectClient();

    const created = await emitAck(host, 'create_room', {
      maxWins: 1,
      playerId: 'dup-host',
      nick: 'Host',
    });
    const roomId = created.roomId;

    const selfJoin = await emitAck(host, 'join_room', {
      roomId,
      playerId: 'another-id',
      nick: 'Host2',
    });
    expect(selfJoin.error).toMatch(/уже в этой комнате/i);

    const duplicateHost = await emitAck(sameProfile, 'join_room', {
      roomId,
      playerId: 'dup-host',
      nick: 'HostClone',
    });
    expect(duplicateHost.error).toMatch(/профил/i);

    const joined = await emitAck(guest, 'join_room', {
      roomId,
      playerId: 'dup-guest',
      nick: 'Guest',
    });
    expect(joined.error).toBeUndefined();

    const duplicateGuest = await emitAck(guestDuplicate, 'join_room', {
      roomId,
      playerId: 'dup-guest',
      nick: 'GuestClone',
    });
    expect(duplicateGuest.error).toMatch(/профил|началась/i);

    host.emit('leave_room', roomId);
    guest.emit('leave_room', roomId);
    await wait(30);
    host.disconnect();
    guest.disconnect();
    sameProfile.disconnect();
    guestDuplicate.disconnect();
  });

  test('слот отключившегося хоста в ожидающей комнате не перехватывается и ждёт реконнекта', async () => {
    const host = await connectClient();
    const guest = await connectClient();

    const created = await emitAck(host, 'create_room', {
      maxWins: 1,
      playerId: 'waiting-slot-host',
      nick: 'Host',
    });
    const roomId = created.roomId;
    const hostToken = created.playerToken;

    host.disconnect();
    await wait(80);

    const joined = await emitAck(guest, 'join_room', {
      roomId,
      playerId: 'waiting-slot-guest',
      nick: 'Guest',
    });
    expect(joined.error).toBeUndefined();
    expect(joined.state.myColor).toBe('black');
    expect(joined.state.status).toBe('playing');
    expect(joined.state.opponentConnected).toBe(false);
    expect(joined.state.turnPaused).toBe(true);

    const host2 = await connectClient();
    const hostStatePromise = waitEvent(host2, 'game_state');
    const reconnect = await emitAck(host2, 'reconnect_room', roomId, hostToken);
    expect(reconnect.success).toBe(true);
    const hostState = await hostStatePromise;
    expect(hostState.myColor).toBe('red');
    expect(hostState.status).toBe('playing');
    expect(hostState.opponentConnected).toBe(true);
    expect(hostState.turnPaused).toBe(false);

    guest.emit('leave_room', roomId);
    host2.emit('leave_room', roomId);
    await wait(30);
    guest.disconnect();
    host2.disconnect();
  });

  test('спектакль: повторный вход не тратит лимит, лимит работает, последний уход закрывает комнату', async () => {
    const { host, guest, roomId } = await createPlayingRoom('spectate');
    const spectators: ClientSocket[] = [];

    for (let i = 0; i < 10; i++) {
      const spec = await connectClient();
      spectators.push(spec);
      const res = await emitAck(spec, 'spectate_room', { roomId });
      expect(res.error).toBeUndefined();
      expect(res.state.isSpectator).toBe(true);
    }

    const extra = await connectClient();
    const extraRes = await emitAck(extra, 'spectate_room', { roomId });
    expect(extraRes.error).toMatch(/много зрителей/i);

    const repeatRes = await emitAck(spectators[0], 'spectate_room', { roomId });
    expect(repeatRes.error).toBeUndefined();
    expect(repeatRes.state.isSpectator).toBe(true);
    extra.disconnect();

    // Партия завершается, затем оба игрока уходят из сети — зритель получает room_closed.
    const overPromise = waitEvent(spectators[0], 'game_state');
    const guestForfeit = await emitAck(guest, 'forfeit', roomId);
    expect(guestForfeit.error).toBeUndefined();
    await overPromise;

    const closedPromise = waitEvent(spectators[0], 'room_closed', 3000);
    guest.disconnect();
    await wait(50);
    host.disconnect();
    const closed = await closedPromise;
    expect(closed.reason).toMatch(/покинули комнату/i);

    for (const spec of spectators) spec.disconnect();
  });

  test('roomId нормализуется в join/spectate/move, мусорные значения отклоняются', async () => {
    const host = await connectClient();
    const guest = await connectClient();
    const spec = await connectClient();

    const created = await emitAck(host, 'create_room', {
      maxWins: 1,
      playerId: 'normalize-host',
      nick: 'Host',
    });
    const roomId = created.roomId as string;
    const paddedLower = `  ${roomId.toLowerCase()} `;

    const joined = await emitAck(guest, 'join_room', {
      roomId: paddedLower,
      playerId: 'normalize-guest',
      nick: 'Guest',
    });
    expect(joined.error).toBeUndefined();

    const spectated = await emitAck(spec, 'spectate_room', { roomId: paddedLower });
    expect(spectated.error).toBeUndefined();

    const move = await emitAck(host, 'move', paddedLower, 0, 0);
    expect(move.success).toBe(true);

    const badReconnect = await emitAck(host, 'reconnect_room', 'bad', created.playerToken);
    expect(badReconnect.error).toBe('Некорректные данные');

    host.emit('leave_room', roomId);
    guest.emit('leave_room', roomId);
    await wait(30);
    host.disconnect();
    guest.disconnect();
    spec.disconnect();
  });
});
