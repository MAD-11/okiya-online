import { createServer, Server as HttpServer } from 'http';
import { Server } from 'socket.io';
import { io as Client, Socket as ClientSocket } from 'socket.io-client';
import { pubClient } from '../src/redis';
import { setupSocket } from '../src/socket/handler';
import { getPlayerStats } from '../src/stats';

const RUN_ID = `leave-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const LEAVE_GRACE_MS = 250;
const DISCONNECT_GRACE_MS = 250;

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

async function waitFor(check: () => Promise<boolean>, timeoutMs = 1500): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await check()) return;
    await wait(25);
  }
  throw new Error('waitFor timeout');
}

async function cleanupPlayer(playerId: string): Promise<void> {
  const keys = await pubClient.keys(`okiya:*${playerId}*`);
  if (keys.length) await pubClient.del(...keys);
  await pubClient.hdel('okiya:player:nicks', playerId);
  await pubClient.zrem('okiya:leaderboard:rating', playerId);
  await pubClient.zrem('okiya:leaderboard:puzzles', playerId);
}

beforeAll((done) => {
  httpServer = createServer();
  io = new Server(httpServer);
  setupSocket(io, new Map(), {
    leaveGraceMs: LEAVE_GRACE_MS,
    disconnectGraceMs: DISCONNECT_GRACE_MS,
    turnDurationMs: 10_000,
  });
  httpServer.listen(0, () => {
    port = (httpServer.address() as any).port;
    done();
  });
});

afterAll(async () => {
  await new Promise<void>((resolve) => {
    io.close(() => {
      httpServer.close(() => resolve());
    });
  });
  await cleanupPlayer(`${RUN_ID}-host`);
  await cleanupPlayer(`${RUN_ID}-guest`);
  await cleanupPlayer(`${RUN_ID}-guest2`);
  await cleanupPlayer(`${RUN_ID}-host-reconnect`);
  await cleanupPlayer(`${RUN_ID}-guest-reconnect`);
  await cleanupPlayer(`${RUN_ID}-dc-host`);
  await cleanupPlayer(`${RUN_ID}-dc-guest`);
  await cleanupPlayer(`${RUN_ID}-dc-newcomer`);
  await cleanupPlayer(`${RUN_ID}-round-host`);
  await cleanupPlayer(`${RUN_ID}-round-guest`);
  await cleanupPlayer(`${RUN_ID}-list-host`);
  await cleanupPlayer(`${RUN_ID}-list-guest`);
  await cleanupPlayer(`${RUN_ID}-refresh-host`);
  await cleanupPlayer(`${RUN_ID}-refresh-guest`);
  await cleanupPlayer(`${RUN_ID}-both-host`);
  await cleanupPlayer(`${RUN_ID}-both-guest`);
  await cleanupPlayer(`${RUN_ID}-best5-host`);
  await cleanupPlayer(`${RUN_ID}-best5-guest`);
  await cleanupPlayer(`${RUN_ID}-vote-host`);
  await cleanupPlayer(`${RUN_ID}-vote-guest`);
});

describe('Выход игрока из серии до 5 побед', () => {
  test('серия 2:0 сохраняется, после grace можно ждать или присудить победу и ждать нового соперника', async () => {
    const host = await connectClient();
    const guest = await connectClient();
    const hostId = `${RUN_ID}-host`;
    const guestId = `${RUN_ID}-guest`;

    const created = await emitAck(host, 'create_room', {
      maxWins: 5,
      playerId: hostId,
      nick: 'Host',
    });
    const roomId = created.roomId as string;
    const hostToken = created.playerToken as string;
    const joined = await emitAck(guest, 'join_room', {
      roomId,
      playerId: guestId,
      nick: 'Guest',
    });
    const guestToken = joined.playerToken as string;

    // Гость сдаёт первую партию — хост ведёт 1:0.
    let overPromise = waitEventWhere(host, 'game_over', () => true);
    await emitAck(guest, 'forfeit', roomId);
    await overPromise;

    // Вторая партия (цвета меняются): гость снова сдаёт — у хоста 2:0.
    let startedPromise = waitEventWhere(host, 'game_state', (s: any) => s.status === 'playing');
    await emitAck(host, 'restart_round', roomId);
    await emitAck(guest, 'restart_round', roomId);
    await startedPromise;
    overPromise = waitEventWhere(host, 'game_over', () => true);
    await emitAck(guest, 'forfeit', roomId);
    await overPromise;

    // Третья партия: цвета возвращаются, хост ведёт 2:0.
    startedPromise = waitEventWhere(host, 'game_state', (s: any) => s.status === 'playing');
    await emitAck(host, 'restart_round', roomId);
    await emitAck(guest, 'restart_round', roomId);
    const playingState = await startedPromise;
    expect(playingState.myScore).toBe(2);
    expect(playingState.opponentScore).toBe(0);

    // Соперник выходит — слот и счёт серии сохраняются на grace-период.
    const graceStatePromise = waitEventWhere(host, 'game_state', (s: any) => s.opponentLeft === true);
    const leaveResult = await emitAck(guest, 'leave_room', roomId);
    expect(leaveResult.reserved).toBe(true);
    expect(leaveResult.graceMs).toBe(LEAVE_GRACE_MS);
    const graceState = await graceStatePromise;
    expect(graceState.status).toBe('playing');
    expect(graceState.leaveStatus).toBe('grace');
    expect(graceState.myScore).toBe(2);
    expect(graceState.opponentScore).toBe(0);
    expect(graceState.opponentConnected).toBe(false);

    // До истечения grace победу присудить нельзя.
    const earlyClaim = await emitAck(host, 'claim_victory', roomId);
    expect(earlyClaim.error).toMatch(/Подождите/i);

    const choiceState = await waitEventWhere(host, 'game_state', (s: any) => s.leaveStatus === 'choice');
    expect(choiceState.myScore).toBe(2);
    expect(choiceState.leaveStatus).toBe('choice');

    // Выбор «Ждать» сохраняет комнату и оставляет возможность присудить победу.
    const waitingStatePromise = waitEventWhere(host, 'game_state', (s: any) => s.leaveStatus === 'waiting');
    const waitResult = await emitAck(host, 'wait_for_opponent', roomId);
    expect(waitResult.success).toBe(true);
    const waitingState = await waitingStatePromise;
    expect(waitingState.myScore).toBe(2);
    expect(waitingState.opponentLeft).toBe(true);

    const claimGameOverPromise = waitEventWhere(host, 'game_over', () => true);
    const newWaitingStatePromise = waitEventWhere(
      host,
      'game_state',
      (s: any) => s.status === 'waiting',
    );
    const claimResult = await emitAck(host, 'claim_victory', roomId);
    expect(claimResult.success).toBe(true);
    expect(claimResult.awarded).toBe(true);
    expect(claimResult.seriesWinner).toBe('host');

    const [claimGameOver, newWaitingState] = await Promise.all([
      claimGameOverPromise,
      newWaitingStatePromise,
    ]);
    expect(claimGameOver.yourResult).toBe('win');
    expect(claimGameOver.seriesWinner).toBe('host');
    expect(newWaitingState.status).toBe('waiting');
    expect(newWaitingState.maxWins).toBe(5);
    expect(newWaitingState.myScore).toBe(0);
    expect(newWaitingState.opponentScore).toBe(0);
    expect(newWaitingState.opponentLeft).toBe(false);

    // Результат серии с победой 5:0 сохраняется в истории и ELO.
    await waitFor(async () => {
      const stats = await getPlayerStats(hostId);
      return stats.games >= 1 && stats.history.some((g) => g.winner === 'host' && g.maxWins === 5);
    });
    const hostStats = await getPlayerStats(hostId);
    expect(hostStats.wins).toBe(1);
    expect(hostStats.rating).toBeGreaterThan(1000);

    // В комнату может войти новый соперник, настройки серии сохранились.
    const newcomer = await connectClient();
    const newGuestId = `${RUN_ID}-guest2`;
    const newJoined = await emitAck(newcomer, 'join_room', {
      roomId,
      playerId: newGuestId,
      nick: 'NewGuest',
    });
    expect(newJoined.error).toBeUndefined();
    expect(newJoined.state.status).toBe('playing');
    expect(newJoined.state.maxWins).toBe(5);

    // Токен вышедшего игрока больше не действует.
    const oldGuestReconnect = await connectClient();
    const oldReconnect = await emitAck(oldGuestReconnect, 'reconnect_room', roomId, guestToken);
    expect(oldReconnect.error).toBeTruthy();

    host.emit('leave_room', roomId);
    newcomer.emit('leave_room', roomId);
    await wait(40);
    host.disconnect();
    guest.disconnect();
    newcomer.disconnect();
    oldGuestReconnect.disconnect();
    expect(hostToken).toBeTruthy();
  });

  test('игрок может вернуться в партию во время grace-периода без потери счёта серии', async () => {
    const host = await connectClient();
    const guest = await connectClient();
    const created = await emitAck(host, 'create_room', {
      maxWins: 3,
      playerId: `${RUN_ID}-host-reconnect`,
      nick: 'Host',
    });
    const roomId = created.roomId as string;
    const hostToken = created.playerToken as string;
    await emitAck(guest, 'join_room', {
      roomId,
      playerId: `${RUN_ID}-guest-reconnect`,
      nick: 'Guest',
    });

    // Хост выигрывает первую партию.
    let overPromise = waitEventWhere(host, 'game_over', () => true);
    await emitAck(guest, 'forfeit', roomId);
    await overPromise;

    // Переходим ко второй партии: цвета меняются, счёт серии сохраняется.
    let startedPromise = waitEventWhere(host, 'game_state', (s: any) => s.status === 'playing');
    await emitAck(host, 'restart_round', roomId);
    await emitAck(guest, 'restart_round', roomId);
    const started = await startedPromise;
    expect(started.myColor).toBe('black');
    expect(started.myScore).toBe(1);

    // Хост выходит во время партии.
    const guestGracePromise = waitEventWhere(guest, 'game_state', (s: any) => s.opponentLeft === true);
    const leaveResult = await emitAck(host, 'leave_room', roomId);
    expect(leaveResult.reserved).toBe(true);
    await guestGracePromise;

    // Хост возвращается по токену в пределах grace-периода.
    const guestResumedPromise = waitEventWhere(
      guest,
      'game_state',
      (s: any) => s.opponentLeft === false && s.status === 'playing',
    );
    const hostResumedPromise = waitEventWhere(
      host,
      'game_state',
      (s: any) => s.opponentLeft === false && s.status === 'playing',
    );
    const reconnect = await emitAck(host, 'reconnect_room', roomId, hostToken);
    expect(reconnect.success).toBe(true);
    const hostResumed = await hostResumedPromise;
    const guestResumed = await guestResumedPromise;
    expect(hostResumed.myScore).toBe(1);
    expect(hostResumed.opponentScore).toBe(0);
    expect(hostResumed.myColor).toBe('black');
    expect(guestResumed.opponentConnected).toBe(true);
    expect(guestResumed.status).toBe('playing');

    host.emit('leave_room', roomId);
    guest.emit('leave_room', roomId);
    await wait(40);
    host.disconnect();
    guest.disconnect();
  });

  test('дисконнект в активной партии серии сохраняет счёт и даёт выбор после grace', async () => {
    const host = await connectClient();
    const guest = await connectClient();
    const hostId = `${RUN_ID}-dc-host`;
    const guestId = `${RUN_ID}-dc-guest`;
    const created = await emitAck(host, 'create_room', {
      maxWins: 3,
      playerId: hostId,
      nick: 'Host',
    });
    const roomId = created.roomId as string;
    await emitAck(guest, 'join_room', {
      roomId,
      playerId: guestId,
      nick: 'Guest',
    });

    // Гость сдаёт первую партию — хост ведёт 1:0.
    let overPromise = waitEventWhere(host, 'game_over', () => true);
    await emitAck(guest, 'forfeit', roomId);
    await overPromise;

    // Вторая партия: цвета сменились, гость (красные) отключается.
    const startedPromise = waitEventWhere(host, 'game_state', (s: any) => s.status === 'playing');
    await emitAck(host, 'restart_round', roomId);
    await emitAck(guest, 'restart_round', roomId);
    await startedPromise;

    const autoForfeitPromise = waitEventWhere(host, 'game_over', () => true);
    const disconnectedPromise = waitEventWhere(
      host,
      'game_state',
      (s: any) =>
        s.status === 'playing' &&
        s.opponentConnected === false &&
        s.turnPaused === true,
    );
    const choicePromise = waitEventWhere(host, 'game_state', (s: any) => s.leaveStatus === 'choice');
    guest.disconnect();

    // Пока соперник не вернулся, клиент видит паузу таймера и дедлайн grace.
    const disconnected = await disconnectedPromise;
    expect(disconnected.opponentLeft).toBe(false);
    expect(typeof disconnected.opponentGraceEndsAt).toBe('number');
    expect(disconnected.opponentGraceEndsAt).toBeGreaterThan(Date.now());

    const autoForfeit = await autoForfeitPromise;
    expect(autoForfeit.yourResult).toBe('win');
    expect(autoForfeit.seriesWinner).toBeNull();

    const choice = await choicePromise;
    expect(choice.status).toBe('finished');
    expect(choice.opponentLeft).toBe(true);
    expect(choice.leaveStatus).toBe('choice');
    expect(choice.myScore).toBe(2);
    expect(choice.opponentScore).toBe(0);

    // Присуждение победы завершает серию, сохраняет результат и готовит комнату.
    const claimOverPromise = waitEventWhere(host, 'game_over', () => true);
    const waitingStatePromise = waitEventWhere(host, 'game_state', (s: any) => s.status === 'waiting');
    const claim = await emitAck(host, 'claim_victory', roomId);
    expect(claim.success).toBe(true);
    expect(claim.seriesWinner).toBe('guest');

    const [claimOver, waitingState] = await Promise.all([claimOverPromise, waitingStatePromise]);
    expect(claimOver.seriesWinner).toBe('guest');
    expect(claimOver.yourResult).toBe('win');
    expect(waitingState.status).toBe('waiting');
    expect(waitingState.maxWins).toBe(3);
    expect(waitingState.myScore).toBe(0);
    expect(waitingState.opponentScore).toBe(0);

    await waitFor(async () => {
      const stats = await getPlayerStats(hostId);
      return stats.games >= 1 && stats.history.some((g) => g.maxWins === 3);
    });
    const stats = await getPlayerStats(hostId);
    expect(stats.wins).toBe(1);

    const newcomer = await connectClient();
    const joined = await emitAck(newcomer, 'join_room', {
      roomId,
      playerId: `${RUN_ID}-dc-newcomer`,
      nick: 'Newcomer',
    });
    expect(joined.error).toBeUndefined();
    expect(joined.state.status).toBe('playing');
    expect(joined.state.maxWins).toBe(3);

    host.emit('leave_room', roomId);
    newcomer.emit('leave_room', roomId);
    await wait(40);
    host.disconnect();
    newcomer.disconnect();
  });

  test('дисконнект после завершённой партии серии даёт выбор ждать или присудить победу', async () => {
    const host = await connectClient();
    const guest = await connectClient();
    const hostId = `${RUN_ID}-round-host`;
    const created = await emitAck(host, 'create_room', {
      maxWins: 3,
      playerId: hostId,
      nick: 'Host',
    });
    const roomId = created.roomId as string;
    await emitAck(guest, 'join_room', {
      roomId,
      playerId: `${RUN_ID}-round-guest`,
      nick: 'Guest',
    });

    // Первая партия завершена: 1:0, серия продолжается.
    const overPromise = waitEventWhere(host, 'game_over', () => true);
    await emitAck(guest, 'forfeit', roomId);
    await overPromise;

    const choicePromise = waitEventWhere(host, 'game_state', (s: any) => s.leaveStatus === 'choice');
    guest.disconnect();

    const choice = await choicePromise;
    expect(choice.status).toBe('finished');
    expect(choice.roundFinished).toBe(true);
    expect(choice.opponentLeft).toBe(true);
    expect(choice.myScore).toBe(1);
    expect(choice.opponentScore).toBe(0);
    // Пока соперник отсутствует, кнопки рестарта недоступны, но есть выбор.
    expect(choice.leaveStatus).toBe('choice');

    const waitingChoicePromise = waitEventWhere(host, 'game_state', (s: any) => s.leaveStatus === 'waiting');
    const waitChoice = await emitAck(host, 'wait_for_opponent', roomId);
    expect(waitChoice.success).toBe(true);
    const waitingChoice = await waitingChoicePromise;
    expect(waitingChoice.leaveStatus).toBe('waiting');
    expect(waitingChoice.myScore).toBe(1);

    const claimOverPromise = waitEventWhere(host, 'game_over', () => true);
    const newRoomPromise = waitEventWhere(host, 'game_state', (s: any) => s.status === 'waiting');
    const claim = await emitAck(host, 'claim_victory', roomId);
    expect(claim.success).toBe(true);
    expect(claim.seriesWinner).toBe('host');

    const [claimOver, newRoom] = await Promise.all([claimOverPromise, newRoomPromise]);
    expect(claimOver.seriesWinner).toBe('host');
    expect(claimOver.yourResult).toBe('win');
    expect(newRoom.status).toBe('waiting');
    expect(newRoom.maxWins).toBe(3);
    expect(newRoom.myScore).toBe(0);

    await waitFor(async () => {
      const stats = await getPlayerStats(hostId);
      return stats.games >= 1 && stats.wins === 1;
    });

    host.emit('leave_room', roomId);
    await wait(40);
    host.disconnect();
  });

  test('list_rooms скрывает активную комнату, из которой один игрок отключился', async () => {
    const host = await connectClient();
    const guest = await connectClient();
    const probe = await connectClient();

    const created = await emitAck(host, 'create_room', {
      maxWins: 3,
      playerId: `${RUN_ID}-list-host`,
      nick: 'Host',
    });
    const roomId = created.roomId as string;

    const openRooms = await emitAck(probe, 'list_rooms');
    const listed = openRooms.find((r: any) => r.roomId === roomId);
    expect(listed).toBeDefined();
    expect(listed.canJoin).toBe(true);
    expect(listed.players).toBe('1/2');

    await emitAck(guest, 'join_room', {
      roomId,
      playerId: `${RUN_ID}-list-guest`,
      nick: 'Guest',
    });

    const activeRooms = await emitAck(probe, 'list_rooms');
    const active = activeRooms.find((r: any) => r.roomId === roomId);
    expect(active).toBeDefined();
    expect(active.canSpectate).toBe(true);
    expect(active.isActive).toBe(true);

    host.disconnect();
    await wait(30);

    // Комната с одним онлайн-игроком в активной партии не должна
    // отображаться как «Полная» без возможности войти или наблюдать.
    const afterDisconnect = await emitAck(probe, 'list_rooms');
    expect(afterDisconnect.find((r: any) => r.roomId === roomId)).toBeUndefined();

    guest.emit('leave_room', roomId);
    await wait(40);
    guest.disconnect();
    probe.disconnect();
  });

  test('реконнект оставшегося игрока во время leave-grace не отменяет таймер выбора', async () => {
    const host = await connectClient();
    const guest = await connectClient();
    const created = await emitAck(host, 'create_room', {
      maxWins: 3,
      playerId: `${RUN_ID}-refresh-host`,
      nick: 'Host',
    });
    const roomId = created.roomId as string;
    const hostToken = created.playerToken as string;
    await emitAck(guest, 'join_room', {
      roomId,
      playerId: `${RUN_ID}-refresh-guest`,
      nick: 'Guest',
    });

    // Гость выходит из активной партии — слот зарезервирован на grace.
    const gracePromise = waitEventWhere(host, 'game_state', (s: any) => s.leaveStatus === 'grace');
    const leaveResult = await emitAck(guest, 'leave_room', roomId);
    expect(leaveResult.reserved).toBe(true);
    await gracePromise;

    // Оставшийся игрок обновляет вкладку и переподключается по токену.
    host.disconnect();
    const host2 = await connectClient();
    const reconnect = await emitAck(host2, 'reconnect_room', roomId, hostToken);
    expect(reconnect.success).toBe(true);

    // Leave-таймер всё ещё должен сработать и перевести комнату в выбор.
    const choice = await waitEventWhere(
      host2,
      'game_state',
      (s: any) => s.leaveStatus === 'choice',
      2000,
    );
    expect(choice.opponentLeft).toBe(true);
    expect(choice.leaveStatus).toBe('choice');

    host2.emit('leave_room', roomId);
    await wait(40);
    host2.disconnect();
    guest.disconnect();
  });

  test('если вкладку закрыли оба игрока, комната закрывается без присуждения победы', async () => {
    const host = await connectClient();
    const guest = await connectClient();
    const hostId = `${RUN_ID}-both-host`;
    const created = await emitAck(host, 'create_room', {
      maxWins: 3,
      playerId: hostId,
      nick: 'Host',
    });
    const roomId = created.roomId as string;
    const hostToken = created.playerToken as string;
    await emitAck(guest, 'join_room', {
      roomId,
      playerId: `${RUN_ID}-both-guest`,
      nick: 'Guest',
    });

    host.disconnect();
    guest.disconnect();
    await wait(DISCONNECT_GRACE_MS * 2 + 100);

    const probe = await connectClient();
    const retry = await emitAck(probe, 'reconnect_room', roomId, hostToken);
    expect(retry.error).toMatch(/не найдена/i);
    const stats = await getPlayerStats(hostId);
    expect(stats.games).toBe(0);
    probe.disconnect();
  });

  test('закрытие вкладки в серии до 5 побед: пауза, авто-поражение раунда и присуждение серии', async () => {
    const host = await connectClient();
    const guest = await connectClient();
    const hostId = `${RUN_ID}-best5-host`;
    const created = await emitAck(host, 'create_room', {
      maxWins: 5,
      playerId: hostId,
      nick: 'Host',
    });
    const roomId = created.roomId as string;
    await emitAck(guest, 'join_room', {
      roomId,
      playerId: `${RUN_ID}-best5-guest`,
      nick: 'Guest',
    });

    // Первая партия за хостом: 1:0.
    let overPromise = waitEventWhere(host, 'game_over', () => true);
    await emitAck(guest, 'forfeit', roomId);
    await overPromise;

    // Вторая партия: цвета сменились, соперник закрывает вкладку.
    const startedPromise = waitEventWhere(host, 'game_state', (s: any) => s.status === 'playing');
    await emitAck(host, 'restart_round', roomId);
    await emitAck(guest, 'restart_round', roomId);
    const playing = await startedPromise;
    expect(playing.myScore).toBe(1);
    expect(playing.opponentScore).toBe(0);

    const disconnectedPromise = waitEventWhere(
      host,
      'game_state',
      (s: any) => s.status === 'playing' && s.opponentConnected === false && s.turnPaused === true,
    );
    const autoForfeitPromise = waitEventWhere(host, 'game_over', () => true);
    const choicePromise = waitEventWhere(host, 'game_state', (s: any) => s.leaveStatus === 'choice');
    guest.disconnect();

    const disconnected = await disconnectedPromise;
    expect(typeof disconnected.opponentGraceEndsAt).toBe('number');
    expect(disconnected.turnPaused).toBe(true);

    const autoForfeit = await autoForfeitPromise;
    expect(autoForfeit.yourResult).toBe('win');
    expect(autoForfeit.seriesWinner).toBeNull();

    const choice = await choicePromise;
    expect(choice.status).toBe('finished');
    expect(choice.leaveStatus).toBe('choice');
    expect(choice.myScore).toBe(2);
    expect(choice.opponentScore).toBe(0);
    expect(choice.maxWins).toBe(5);

    const claimOverPromise = waitEventWhere(host, 'game_over', () => true);
    const waitingStatePromise = waitEventWhere(host, 'game_state', (s: any) => s.status === 'waiting');
    const claim = await emitAck(host, 'claim_victory', roomId);
    expect(claim.success).toBe(true);
    expect(claim.awarded).toBe(true);
    const [claimOver, waitingState] = await Promise.all([claimOverPromise, waitingStatePromise]);
    expect(claimOver.yourResult).toBe('win');
    expect(waitingState.status).toBe('waiting');
    expect(waitingState.maxWins).toBe(5);
    expect(waitingState.myScore).toBe(0);

    await waitFor(async () => {
      const stats = await getPlayerStats(hostId);
      return stats.games >= 1 && stats.history.some((g) => g.maxWins === 5);
    });
    const stats = await getPlayerStats(hostId);
    expect(stats.wins).toBe(1);

    host.emit('leave_room', roomId);
    await wait(40);
    host.disconnect();
  });

  test('голос вышедшего игрока не засчитывается повторно после реконнекта с новым сокетом', async () => {
    const host = await connectClient();
    const guest = await connectClient();
    const created = await emitAck(host, 'create_room', {
      maxWins: 3,
      playerId: `${RUN_ID}-vote-host`,
      nick: 'Host',
    });
    const roomId = created.roomId as string;
    const hostToken = created.playerToken as string;
    await emitAck(guest, 'join_room', {
      roomId,
      playerId: `${RUN_ID}-vote-guest`,
      nick: 'Guest',
    });

    // Партия завершена 1:0, серия продолжается.
    const overPromise = waitEventWhere(host, 'game_over', () => true);
    await emitAck(guest, 'forfeit', roomId);
    await overPromise;

    // Хост голосует за следующую партию, затем выходит из серии.
    const hostVote = await emitAck(host, 'restart_round', roomId);
    expect(hostVote.error).toBeUndefined();
    const leaveResult = await emitAck(host, 'leave_room', roomId);
    expect(leaveResult.reserved).toBe(true);

    // Хост возвращается с новым socket.id по токену.
    const host2 = await connectClient();
    const reconnect = await emitAck(host2, 'reconnect_room', roomId, hostToken);
    expect(reconnect.success).toBe(true);

    let started = false;
    const onState = (s: any) => {
      if (s.status === 'playing') started = true;
    };
    host2.on('game_state', onState);
    guest.on('game_state', onState);

    // Его новый голос не должен складываться с устаревшим голосом старого сокета.
    const newVote = await emitAck(host2, 'restart_round', roomId);
    expect(newVote.error).toBeUndefined();
    await wait(80);
    expect(started).toBe(false);

    // Новая партия стартует только после голоса гостя.
    const startedPromise = waitEventWhere(host2, 'game_state', (s: any) => s.status === 'playing');
    const guestVote = await emitAck(guest, 'restart_round', roomId);
    expect(guestVote.error).toBeUndefined();
    const nextRound = await startedPromise;
    expect(nextRound.status).toBe('playing');

    host2.off('game_state', onState);
    guest.off('game_state', onState);
    host2.emit('leave_room', roomId);
    guest.emit('leave_room', roomId);
    await wait(40);
    host2.disconnect();
    guest.disconnect();
  });
});
