const MOVE_LIMIT_MS = 1000;
const CHAT_LIMIT_COUNT = 5;
const CHAT_LIMIT_WINDOW_MS = 10_000;
const ANALYZE_LIMIT_COUNT = 3;
const ANALYZE_LIMIT_WINDOW_MS = 60_000;

const moveRateLimits = new Map<string, number[]>();
const chatRateLimits = new Map<string, number[]>();
const analyzeRateLimits = new Map<string, number[]>();

export type ActionRate = 'profile' | 'puzzleRequest' | 'puzzleSolved' | 'leaderboard' | 'replayGet';
const ACTION_RATE_RULES: Record<ActionRate, { windowMs: number; max: number }> = {
  profile: { windowMs: 60_000, max: 30 },
  puzzleRequest: { windowMs: 60_000, max: 20 },
  puzzleSolved: { windowMs: 60_000, max: 30 },
  leaderboard: { windowMs: 60_000, max: 30 },
  replayGet: { windowMs: 60_000, max: 20 },
};
const actionRateLimits: Record<ActionRate, Map<string, number[]>> = {
  profile: new Map(),
  puzzleRequest: new Map(),
  puzzleSolved: new Map(),
  leaderboard: new Map(),
  replayGet: new Map(),
};

export function checkMoveRate(socketId: string): boolean {
  const now = Date.now();
  const ts = moveRateLimits.get(socketId) || [];
  const recent = ts.filter(t => now - t < MOVE_LIMIT_MS);
  if (recent.length > 0) return false;
  recent.push(now);
  moveRateLimits.set(socketId, recent);
  return true;
}

export function checkChatRate(socketId: string): boolean {
  const now = Date.now();
  const ts = chatRateLimits.get(socketId) || [];
  const recent = ts.filter(t => now - t < CHAT_LIMIT_WINDOW_MS);
  if (recent.length >= CHAT_LIMIT_COUNT) return false;
  recent.push(now);
  chatRateLimits.set(socketId, recent);
  return true;
}

export function checkAnalyzeRate(socketId: string): boolean {
  const now = Date.now();
  const ts = analyzeRateLimits.get(socketId) || [];
  const recent = ts.filter(t => now - t < ANALYZE_LIMIT_WINDOW_MS);
  if (recent.length >= ANALYZE_LIMIT_COUNT) return false;
  recent.push(now);
  analyzeRateLimits.set(socketId, recent);
  return true;
}

export function checkActionRate(socketId: string, action: ActionRate): boolean {
  const { windowMs, max } = ACTION_RATE_RULES[action];
  const store = actionRateLimits[action];
  const now = Date.now();
  const ts = store.get(socketId) || [];
  const recent = ts.filter(t => now - t < windowMs);
  if (recent.length >= max) return false;
  recent.push(now);
  store.set(socketId, recent);
  return true;
}

export function cleanupRateLimits(socketId: string): void {
  moveRateLimits.delete(socketId);
  chatRateLimits.delete(socketId);
  analyzeRateLimits.delete(socketId);
  for (const store of Object.values(actionRateLimits)) {
    store.delete(socketId);
  }
}
