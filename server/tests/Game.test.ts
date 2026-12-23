import { Game } from '../src/game/Game';

describe('Game', () => {
  let game: Game;

  beforeEach(() => {
    game = new Game(1);
    game.addPlayer('host-socket');
  });

  test('addPlayer: host заходит первым', () => {
    expect(game.players.red).toBe('host-socket');
    expect(game.hostSocketId).toBe('host-socket');
  });

  test('addPlayer: guest заходит вторым, статус playing', () => {
    game.addPlayer('guest-socket');
    expect(game.players.black).toBe('guest-socket');
    expect(game.status).toBe('playing');
  });

  test('addPlayer: третий игрок не может зайти', () => {
    game.addPlayer('guest-socket');
    expect(game.addPlayer('third-socket')).toBe(false);
  });

  test('makeMove: первый ход только с края', () => {
    game.addPlayer('guest-socket');
    expect(game.makeMove(1, 1, 'host-socket')).toBe(false);
    expect(game.makeMove(0, 0, 'host-socket')).toBe(true);
  });

  test('makeMove: не свой ход — отклоняется', () => {
    game.addPlayer('guest-socket');
    expect(game.makeMove(0, 0, 'guest-socket')).toBe(false);
  });

  test('makeMove: после победы статус finished', () => {
    game.addPlayer('guest-socket');
    game.board[0][0] = 'red';
    game.board[0][1] = 'red';
    game.board[0][2] = 'red';
    game.board[0][3] = { plant: 'sakura', symbol: 'sun' };
    game.currentPlayer = 'red';
    game.makeMove(0, 3, 'host-socket');
    expect(game.status).toBe('finished');
    expect(game.winner).toBe('red');
  });

  test('handleGameOver: победа увеличивает счёт', () => {
    game.addPlayer('guest-socket');
    game.winner = 'red';
    game.handleGameOver();
    expect(game.scores.host).toBe(1);
    expect(game.status).toBe('finished');
  });

  test('swapColors: счёт следует за игроком', () => {
    game.addPlayer('guest-socket');
    game.scores.host = 2;
    game.scores.guest = 1;
    // @ts-expect-error — приватный метод
    game.swapColors();
    expect(game.scores.host).toBe(1);
    expect(game.scores.guest).toBe(2);
    expect(game.players.red).toBe('guest-socket');
  });

  test('startNewRound: сбрасывает доску и меняет цвета', () => {
    game.addPlayer('guest-socket');
    game.status = 'finished';
    game.roundFinished = true;
    game.startNewRound();
    expect(game.status).toBe('playing');
    expect(game.currentPlayer).toBe('red');
    expect(game.roundFinished).toBe(false);
  });

  test('серия до 3 побед не завершается при счёте 2:0', () => {
    const series = new Game(3);
    series.addPlayer('host-socket');
    series.addPlayer('guest-socket');
    series.scores.host = 1;
    series.winner = 'red';
    series.handleGameOver();
    expect(series.scores.host).toBe(2);
    expect(series.seriesWinner).toBeNull();
    expect(series.roundFinished).toBe(true);
  });

  test('серия до 3 побед завершается при счёте 3:0', () => {
    const series = new Game(3);
    series.addPlayer('host-socket');
    series.addPlayer('guest-socket');
    series.scores.host = 2;
    series.winner = 'red';
    series.handleGameOver();
    expect(series.scores.host).toBe(3);
    expect(series.seriesWinner).toBe('host');
    expect(series.roundFinished).toBe(false);
  });

  test('серия до 5 побед завершается при счёте 5:4', () => {
    const series = new Game(5);
    series.addPlayer('host-socket');
    series.addPlayer('guest-socket');
    series.scores.host = 4;
    series.scores.guest = 4;
    series.winner = 'black';
    series.handleGameOver();
    expect(series.scores.guest).toBe(5);
    expect(series.seriesWinner).toBe('guest');
    expect(series.roundFinished).toBe(false);
    series.stopTimer();
  });

  test('следующая партия серии начинается после голосов обоих игроков', () => {
    const series = new Game(3);
    series.addPlayer('host-socket');
    series.addPlayer('guest-socket');
    series.scores.host = 1;
    series.winner = 'red';
    series.handleGameOver();
    expect(series.roundFinished).toBe(true);

    expect(series.voteRestart('host-socket')).toBe(false);
    expect(series.status).toBe('finished');
    expect(series.voteRestart('guest-socket')).toBe(true);
    expect(series.status).toBe('playing');
    expect(series.roundFinished).toBe(false);
    // После смены цветов host-сокет стал чёрным, а его победа ушла в счёт гостя.
    expect(series.scores).toEqual({ host: 0, guest: 2 });
  });

  test('новая партия и новая серия недоступны до завершения текущей', () => {
    const game = new Game(3);
    game.addPlayer('host-socket');
    game.addPlayer('guest-socket');

    expect(game.voteRestart('host-socket')).toBe(false);
    expect(game.voteReset('host-socket')).toBe(false);
    expect(game.status).toBe('playing');
    expect(game.restartVotes.size).toBe(0);
    expect(game.resetVotes.size).toBe(0);
  });

  test('голоса посторонних и одного игрока недостаточно для рестарта', () => {
    const game = new Game(3);
    game.addPlayer('host-socket');
    game.addPlayer('guest-socket');
    game.winner = 'red';
    game.handleGameOver();
    expect(game.roundFinished).toBe(true);

    expect(game.voteRestart('third-socket')).toBe(false);
    expect(game.voteRestart('host-socket')).toBe(false);
    expect(game.status).toBe('finished');
    expect(game.restartVotes.size).toBe(1);
  });

  test('reset_room требует голоса обоих игроков после завершения партии', () => {
    const game = new Game(3);
    game.addPlayer('host-socket');
    game.addPlayer('guest-socket');
    game.winner = 'red';
    game.handleGameOver();

    expect(game.voteReset('third-socket')).toBe(false);
    expect(game.voteReset('host-socket')).toBe(false);
    expect(game.status).toBe('finished');
    expect(game.resetVotes.size).toBe(1);

    expect(game.voteReset('guest-socket')).toBe(true);
    expect(game.status).toBe('playing');
    expect(game.roundFinished).toBe(false);
    expect(game.scores).toEqual({ host: 0, guest: 0 });
    game.stopTimer();
  });

  test('после завершения серии reset_room запускает новую серию с тем же лимитом', () => {
    const series = new Game(5);
    series.addPlayer('host-socket');
    series.addPlayer('guest-socket');
    series.scores.host = 4;
    series.scores.guest = 3;
    series.winner = 'red';
    series.handleGameOver();
    expect(series.seriesWinner).toBe('host');

    expect(series.voteReset('third-socket')).toBe(false);
    expect(series.voteReset('host-socket')).toBe(false);
    expect(series.status).toBe('finished');
    expect(series.voteReset('guest-socket')).toBe(true);
    expect(series.status).toBe('playing');
    expect(series.seriesWinner).toBeNull();
    expect(series.scores).toEqual({ host: 0, guest: 0 });
    expect(series.maxWins).toBe(5);
    series.stopTimer();
  });

  test('pauseTimer замораживает часы хода, resumeTimer продолжает с остатком', () => {
    jest.useFakeTimers();
    try {
      const timedGame = new Game(1, 10_000);
      timedGame.addPlayer('host-socket');
      timedGame.addPlayer('guest-socket');
      const expired = jest.fn();
      timedGame.setOnTimerExpired(expired);

      jest.advanceTimersByTime(4_000);
      timedGame.pauseTimer();
      expect(timedGame.isTimerPaused()).toBe(true);
      expect(timedGame.getTimerRemainingMs()).toBe(6_000);

      // Пока игра на паузе, ход не должен сгорать.
      jest.advanceTimersByTime(30_000);
      expect(expired).not.toHaveBeenCalled();

      timedGame.resumeTimer();
      expect(timedGame.isTimerPaused()).toBe(false);
      expect(timedGame.getTimerRemainingMs()).toBe(6_000);
      jest.advanceTimersByTime(5_999);
      expect(expired).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      expect(expired).toHaveBeenCalledTimes(1);
      timedGame.stopTimer();
    } finally {
      jest.useRealTimers();
    }
  });

  test('resumeTimer после долгой паузы даёт полный ход вместо мгновенного сгорания', () => {
    jest.useFakeTimers();
    try {
      const timedGame = new Game(1, 10_000);
      timedGame.addPlayer('host-socket');
      timedGame.addPlayer('guest-socket');
      const expired = jest.fn();
      timedGame.setOnTimerExpired(expired);

      jest.advanceTimersByTime(9_500);
      timedGame.pauseTimer();
      jest.advanceTimersByTime(60_000);
      timedGame.resumeTimer();
      expect(timedGame.getTimerRemainingMs()).toBe(10_000);
      jest.advanceTimersByTime(9_999);
      expect(expired).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      expect(expired).toHaveBeenCalledTimes(1);
      timedGame.stopTimer();
    } finally {
      jest.useRealTimers();
    }
  });
});