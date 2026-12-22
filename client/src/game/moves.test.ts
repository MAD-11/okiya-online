import { describe, expect, test } from 'vitest';
import { Board, GameState } from '../types/game';
import { computeValidMoves, createEmptyValidMoves } from './moves';

const tile = (plant: any, symbol: any) => ({ plant, symbol });

const boardWithTiles = (): Board => [
  [tile('sakura', 'sun'), tile('iris', 'bird'), tile('pine', 'rain'), tile('maple', 'tanzaku')],
  [tile('sakura', 'bird'), tile('iris', 'sun'), tile('pine', 'tanzaku'), tile('maple', 'rain')],
  [tile('sakura', 'rain'), tile('iris', 'tanzaku'), tile('pine', 'sun'), tile('maple', 'bird')],
  [tile('sakura', 'tanzaku'), tile('iris', 'rain'), tile('pine', 'bird'), tile('maple', 'sun')],
];

const makeState = (overrides: Partial<GameState> = {}): GameState => ({
  board: boardWithTiles(),
  currentPlayer: 'red',
  status: 'playing',
  winner: null,
  lastPickedTile: null,
  myColor: 'red',
  myScore: 0,
  opponentScore: 0,
  maxWins: 1,
  roundFinished: false,
  seriesWinner: null,
  isHost: true,
  turnStartedAt: 0,
  turnDuration: 30000,
  lastMove: null,
  opponentConnected: true,
  nickRed: 'Red',
  nickBlack: 'Black',
  myNick: 'Red',
  messages: [],
  hostSkin: 'sakura',
  guestSkin: 'sakura',
  ...overrides,
});

describe('computeValidMoves', () => {
  test('без состояния и в неактивной партии ходов нет', () => {
    expect(computeValidMoves(null)).toEqual(createEmptyValidMoves());
    expect(computeValidMoves(makeState({ status: 'waiting' }))).toEqual(createEmptyValidMoves());
    expect(computeValidMoves(makeState({ status: 'finished' }))).toEqual(createEmptyValidMoves());
  });

  test('ходы не предлагаются, если сейчас ход соперника или игрок — зритель', () => {
    expect(computeValidMoves(makeState({ currentPlayer: 'black' }))).toEqual(createEmptyValidMoves());
    expect(computeValidMoves(makeState({ myColor: null }))).toEqual(createEmptyValidMoves());
  });

  test('первый ход доступен только с края доски и только по фишкам', () => {
    const board = boardWithTiles();
    board[0][0] = 'red';
    board[0][1] = null;
    const moves = computeValidMoves(makeState({ board }));

    expect(moves[0][0]).toBe(false);
    expect(moves[0][1]).toBe(false);
    expect(moves[0][2]).toBe(true);
    expect(moves[0][3]).toBe(true);
    expect(moves[1][0]).toBe(true);
    expect(moves[3][3]).toBe(true);
    expect(moves[1][1]).toBe(false);
    expect(moves[2][2]).toBe(false);
  });

  test('следующий ход разрешён только по совпадению растения или символа', () => {
    const parsed = boardWithTiles();
    parsed[1][1] = tile('sakura', 'rain');
    parsed[1][2] = tile('pine', 'bird');
    parsed[2][2] = tile('iris', 'tanzaku');
    parsed[2][3] = 'black';

    const moves = computeValidMoves(
      makeState({ board: parsed, lastPickedTile: tile('sakura', 'bird') }),
    );

    expect(moves[1][1]).toBe(true); // совпало растение
    expect(moves[1][2]).toBe(true); // совпал символ
    expect(moves[2][2]).toBe(false);
    expect(moves[2][3]).toBe(false); // занято камнем
  });
});
