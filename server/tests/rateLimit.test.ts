import {
  checkActionRate,
  checkAnalyzeRate,
  checkChatRate,
  checkMoveRate,
  cleanupRateLimits,
} from '../src/socket/rateLimit';

describe('rateLimit', () => {
  const ids: string[] = [];
  const id = (name: string) => {
    const value = `${name}-${Math.random().toString(36).slice(2)}`;
    ids.push(value);
    return value;
  };

  beforeEach(() => {
    jest.spyOn(Date, 'now');
  });

  afterEach(() => {
    for (const value of ids.splice(0)) cleanupRateLimits(value);
    jest.restoreAllMocks();
  });

  test('move rate: не чаще одного раза в секунду', () => {
    let now = 1_000_000;
    (Date.now as jest.Mock).mockImplementation(() => now);
    const player = id('move');

    expect(checkMoveRate(player)).toBe(true);
    expect(checkMoveRate(player)).toBe(false);

    now += 1_001;
    expect(checkMoveRate(player)).toBe(true);
  });

  test('chat rate: не больше пяти сообщений за 10 секунд', () => {
    let now = 2_000_000;
    (Date.now as jest.Mock).mockImplementation(() => now);
    const player = id('chat');

    for (let i = 0; i < 5; i++) expect(checkChatRate(player)).toBe(true);
    expect(checkChatRate(player)).toBe(false);

    now += 10_001;
    expect(checkChatRate(player)).toBe(true);
  });

  test('analyze rate: не больше трёх запросов в минуту', () => {
    let now = 3_000_000;
    (Date.now as jest.Mock).mockImplementation(() => now);
    const player = id('analyze');

    for (let i = 0; i < 3; i++) expect(checkAnalyzeRate(player)).toBe(true);
    expect(checkAnalyzeRate(player)).toBe(false);

    now += 60_001;
    expect(checkAnalyzeRate(player)).toBe(true);
  });

  test.each([
    ['profile', 30],
    ['puzzleRequest', 20],
    ['puzzleSolved', 30],
    ['leaderboard', 30],
    ['replayGet', 20],
  ] as const)('action rate %s: лимит %d запросов в минуту', (action, max) => {
    let now = 4_000_000;
    (Date.now as jest.Mock).mockImplementation(() => now);
    const player = id(action);

    for (let i = 0; i < max; i++) expect(checkActionRate(player, action)).toBe(true);
    expect(checkActionRate(player, action)).toBe(false);

    now += 60_001;
    expect(checkActionRate(player, action)).toBe(true);
  });

  test('cleanupRateLimits сбрасывает все счётчики игрока', () => {
    const player = id('cleanup');
    for (let i = 0; i < 3; i++) checkAnalyzeRate(player);
    expect(checkAnalyzeRate(player)).toBe(false);

    cleanupRateLimits(player);
    expect(checkAnalyzeRate(player)).toBe(true);
    expect(checkMoveRate(player)).toBe(true);
    expect(checkChatRate(player)).toBe(true);
  });
});
