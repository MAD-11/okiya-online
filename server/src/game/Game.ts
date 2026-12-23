import { Board, GameStatus, Tile, Winner } from './types';
import { initBoard, isValidMove, checkWin } from './Board';
import crypto from 'crypto';

export class Game {
  public roomId: string | null = null;
  public gameId: string;
  public board: Board;
  public currentPlayer: 'red' | 'black';
  public status: GameStatus;
  public winner: Winner;
  public lastPickedTile: Tile | null;
  public players: { red?: string; black?: string };
  public hostSocketId: string | null = null;
  public guestSocketId: string | null = null;

  public hostToken: string | null = null;
  public guestToken: string | null = null;

  public nickRed: string = 'Красные';
  public nickBlack: string = 'Чёрные';

  public hostPlayerId: string = '';
  public guestPlayerId: string = '';
  public creatorPlayerId: string = '';
  public roundResultHandled: boolean = false;

  public hostSkin: string = 'sakura';
  public guestSkin: string = 'sakura';

  public maxWins: number;
  public scores: { host: number; guest: number };
  public roundFinished: boolean;
  public seriesWinner: 'host' | 'guest' | null;
  public restartVotes: Set<string> = new Set();
  public isPrivate: boolean = false;
  public resetVotes: Set<string> = new Set();

  public turnStartedAt: number = Date.now();
  public turnDuration: number = 30_000;
  private turnTimer: NodeJS.Timeout | null = null;
  private pausedRemainingMs: number | null = null;
  private onTimerExpired: (() => void) | null = null;

  public lastMove: { row: number; col: number } | null = null;

  // Слот игрока, который вышел из активной партии/серии. Слот и токен
  // сохраняются, чтобы игрок мог вернуться в течение grace-периода.
  public reservedSlot: 'red' | 'black' | null = null;
  public reservedUntil: number | null = null;
  public leaveStatus: 'grace' | 'choice' | 'waiting' | null = null;

  constructor(maxWins = 1, turnDuration = 30_000) {
    this.gameId = crypto.randomBytes(6).toString('hex');
    this.board = initBoard();
    this.currentPlayer = 'red';
    this.status = 'waiting';
    this.winner = null;
    this.lastPickedTile = null;
    this.players = {};
    this.maxWins = maxWins;
    this.scores = { host: 0, guest: 0 };
    this.roundFinished = false;
    this.seriesWinner = null;
    this.restartVotes = new Set();
    this.turnDuration = turnDuration;
  }

  setOnTimerExpired(callback: () => void) {
    this.onTimerExpired = callback;
  }

  private clearTurnTimer() {
    if (this.turnTimer) {
      clearTimeout(this.turnTimer);
      this.turnTimer = null;
    }
    this.pausedRemainingMs = null;
  }

  private startTurnTimer() {
    this.clearTurnTimer();
    this.turnStartedAt = Date.now();
    this.turnTimer = setTimeout(() => {
      if (this.status === 'playing' && this.onTimerExpired) {
        this.onTimerExpired();
      }
    }, this.turnDuration);
  }

  /**
   * Замораживает часы хода (например, пока один из игроков не в сети).
   * Оставшееся время сохраняется до resumeTimer().
   */
  public pauseTimer(): void {
    if (this.status !== 'playing' || this.pausedRemainingMs !== null) return;
    const remaining = Math.max(0, this.turnDuration - (Date.now() - this.turnStartedAt));
    this.clearTurnTimer();
    this.pausedRemainingMs = remaining;
  }

  public resumeTimer(): void {
    if (this.status !== 'playing') return;
    const remaining = this.pausedRemainingMs !== null
      ? this.pausedRemainingMs
      : Math.max(0, this.turnDuration - (Date.now() - this.turnStartedAt));
    this.clearTurnTimer();
    let delay = remaining;
    if (delay < 1000) {
      // Сервер/игрок отсутствовали дольше таймера — даём полный новый ход,
      // иначе игра «сгорит» сразу после переподключения/рестарта.
      this.turnStartedAt = Date.now();
      delay = this.turnDuration;
    } else {
      // Сдвигаем старт так, чтобы клиентский таймер показывал остаток паузы.
      this.turnStartedAt = Date.now() - (this.turnDuration - delay);
    }
    this.turnTimer = setTimeout(() => {
      if (this.status === 'playing' && this.onTimerExpired) {
        this.onTimerExpired();
      }
    }, delay);
  }

  public isTimerPaused(): boolean {
    return this.status === 'playing' && this.pausedRemainingMs !== null;
  }

  /** Резервирует слот вышедшего игрока и ставит часы партии на паузу. */
  public reservePlayer(color: 'red' | 'black', graceMs: number): void {
    this.reservedSlot = color;
    this.reservedUntil = Date.now() + Math.max(0, graceMs);
    this.leaveStatus = 'grace';
    if (this.status === 'playing') {
      this.pauseTimer();
    }
  }

  public clearReservation(): void {
    this.reservedSlot = null;
    this.reservedUntil = null;
    this.leaveStatus = null;
  }

  public getTimerRemainingMs(): number {
    if (this.pausedRemainingMs !== null) return Math.max(0, this.pausedRemainingMs);
    return Math.max(0, this.turnDuration - (Date.now() - this.turnStartedAt));
  }

  /** Останавливает таймер и отвязывает callback (для удалённых/заброшенных игр). */
  public stopTimer(): void {
    this.clearTurnTimer();
    this.onTimerExpired = null;
  }

  addPlayer(socketId: string): boolean {
    if (this.players.red && this.players.black) return false;
    if (!this.players.red) {
      this.players.red = socketId;
      this.hostSocketId = socketId;
      return true;
    }
    this.players.black = socketId;
    this.guestSocketId = socketId;
    this.status = 'playing';
    this.startTurnTimer();
    return true;
  }

  public consecutiveSkips: number = 0;

  skipTurn() {
    if (this.status !== 'playing') return;
    const opponent = this.currentPlayer === 'red' ? 'black' : 'red';

    if (this.isBoardFull()) {
      this.winner = 'draw';
      this.handleGameOver();
      return;
    }

    if (!this.hasValidMove()) {
      this.winner = opponent;
      this.handleGameOver();
      return;
    }

    this.consecutiveSkips += 1;
    // Если оба подряд AFK — ничья, чтобы не крутить бесконечно
    if (this.consecutiveSkips >= 2) {
      this.winner = 'draw';
      this.handleGameOver();
      return;
    }

    this.currentPlayer = opponent;
    this.startTurnTimer();
  }

  makeMove(row: number, col: number, playerSocketId: string): boolean {
    if (this.status !== 'playing') return false;
    const playerColor = this.players.red === playerSocketId ? 'red' : 'black';
    if (playerColor !== this.currentPlayer) return false;

    if (!this.lastPickedTile) {
      if (!(row === 0 || row === 3 || col === 0 || col === 3)) return false;
      if (!this.board[row][col] || typeof this.board[row][col] === 'string') return false;
    } else {
      if (!isValidMove(this.board, row, col, this.lastPickedTile)) return false;
    }

    const picked = this.board[row][col] as Tile;
    this.board[row][col] = playerColor;
    this.lastPickedTile = picked;
    this.lastMove = { row, col };
    this.consecutiveSkips = 0;
    this.clearTurnTimer();

    if (checkWin(this.board, playerColor)) {
      this.winner = playerColor;
      this.handleGameOver();
      return true;
    }

    if (this.isBoardFull()) {
      this.winner = 'draw';
      this.handleGameOver();
      return true;
    }

    const opponent = playerColor === 'red' ? 'black' : 'red';
    if (!this.hasValidMove()) {
      this.winner = playerColor;
      this.handleGameOver();
      return true;
    }

    this.currentPlayer = opponent;
    this.startTurnTimer();
    return true;
  }

  public handleGameOver() {
    this.clearTurnTimer();
    this.status = 'finished';
    if (this.winner === 'red' || this.winner === 'black') {
      const winnerColor = this.winner;
      const winnerSocket = winnerColor === 'red' ? this.players.red! : this.players.black!;
      if (winnerSocket === this.hostSocketId) {
        this.scores.host++;
      } else if (winnerSocket === this.guestSocketId) {
        this.scores.guest++;
      }
    }

    // Для одиночной игры (maxWins === 1) предлагаем реванш со сменой цветов
    if (this.maxWins === 1) {
      this.roundFinished = true;
      this.seriesWinner = null;
      this.restartVotes.clear();
      return;
    }

    // Серия идёт до maxWins побед (3 или 5), как и заявлено в интерфейсе.
    if (this.scores.host >= this.maxWins) {
      this.seriesWinner = 'host';
    } else if (this.scores.guest >= this.maxWins) {
      this.seriesWinner = 'guest';
    }

    if (this.seriesWinner) {
      this.roundFinished = false;
    } else {
      this.roundFinished = true;
      this.restartVotes.clear();
    }
  }

  voteRestart(socketId: string): boolean {
    if (!this.roundFinished || this.seriesWinner) return false;
    if (socketId !== this.players.red && socketId !== this.players.black) return false;
    this.restartVotes.add(socketId);
    if (this.restartVotes.size === 2) {
      this.startNewRound();
      return true;
    }
    return false;
  }

  voteReset(socketId: string): boolean {
    if (this.status !== 'finished' && !this.roundFinished && !this.seriesWinner) return false;
    if (socketId !== this.hostSocketId && socketId !== this.guestSocketId) return false;
    this.resetVotes.add(socketId);
    if (this.resetVotes.size === 2) {
      this.fullReset();
      return true;
    }
    return false;
  }

  private fullReset() {
    this.gameId = crypto.randomBytes(6).toString('hex');
    const maxWins = this.maxWins;
    const turnDuration = this.turnDuration;
    const hostSocket = this.hostSocketId;
    const guestSocket = this.guestSocketId;
    const hostToken = this.hostToken;
    const guestToken = this.guestToken;
    const nickRed = this.nickRed;
    const nickBlack = this.nickBlack;
    const hostSkin = this.hostSkin;
    const guestSkin = this.guestSkin;

    this.board = initBoard();
    this.currentPlayer = 'red';
    this.status = 'playing';
    this.winner = null;
    this.lastPickedTile = null;
    this.players.red = hostSocket ?? undefined;
    this.players.black = guestSocket ?? undefined;
    this.hostSocketId = hostSocket;
    this.guestSocketId = guestSocket;
    this.hostToken = hostToken;
    this.guestToken = guestToken;
    this.nickRed = nickRed;
    this.nickBlack = nickBlack;
    this.hostSkin = hostSkin;
    this.guestSkin = guestSkin;
    this.maxWins = maxWins;
    this.turnDuration = turnDuration;
    this.scores = { host: 0, guest: 0 };
    this.roundFinished = false;
    this.seriesWinner = null;
    this.restartVotes.clear();
    this.resetVotes.clear();
    this.clearReservation();
    this.consecutiveSkips = 0;
    this.lastMove = null;
    this.roundResultHandled = false;
    this.clearTurnTimer();
    this.startTurnTimer();
  }

  startNewRound() {
    this.gameId = crypto.randomBytes(6).toString('hex');
    this.clearTurnTimer();
    this.swapColors();
    this.board = initBoard();
    this.currentPlayer = 'red';
    this.winner = null;
    this.lastPickedTile = null;
    this.status = 'playing';
    this.roundFinished = false;
    this.restartVotes.clear();
    this.resetVotes.clear();
    this.clearReservation();
    this.consecutiveSkips = 0;
    this.lastMove = null;
    this.roundResultHandled = false;
    this.startTurnTimer();
  }

  private swapColors() {
    if (this.players.red && this.players.black) {
      // Обмен сокетами
      const tempSocket = this.players.red;
      this.players.red = this.players.black;
      this.players.black = tempSocket;

      // Обмен socketId хоста и гостя
      const tempHostSocket = this.hostSocketId;
      this.hostSocketId = this.guestSocketId;
      this.guestSocketId = tempHostSocket;

      // Обмен никами
      const tempNickRed = this.nickRed;
      this.nickRed = this.nickBlack;
      this.nickBlack = tempNickRed;

      // Обмен скинами
      const tempHostSkin = this.hostSkin;
      this.hostSkin = this.guestSkin;
      this.guestSkin = tempHostSkin;

      // Обмен playerId
      const tempHostId = this.hostPlayerId;
      this.hostPlayerId = this.guestPlayerId;
      this.guestPlayerId = tempHostId;

      // Обмен токенами (для переподключения)
      const tempHostToken = this.hostToken;
      this.hostToken = this.guestToken;
      this.guestToken = tempHostToken;

      // ===== ОБМЕН СЧЁТА =====
      const tempScoreHost = this.scores.host;
      this.scores.host = this.scores.guest;
      this.scores.guest = tempScoreHost;
      // ========================
    }
  }

  private hasValidMove(): boolean {
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        const cell = this.board[r][c];
        if (cell && typeof cell !== 'string') {
          if (isValidMove(this.board, r, c, this.lastPickedTile)) return true;
        }
      }
    }
    return false;
  }

  private isBoardFull(): boolean {
    return this.board.every(row => row.every(cell => typeof cell === 'string'));
  }
}