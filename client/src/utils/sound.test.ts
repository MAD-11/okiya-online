// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

type FakeOscillator = {
  connect: ReturnType<typeof vi.fn>;
  frequency: { value: number };
  type: string;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
};

function createFakeAudioContext(options: { state?: AudioContextState; failOscillator?: boolean } = {}) {
  const oscillators: FakeOscillator[] = [];
  const gains: Array<{ connect: ReturnType<typeof vi.fn>; gain: Record<string, ReturnType<typeof vi.fn>> }> = [];
  const ctx = {
    state: options.state ?? 'running',
    currentTime: 1,
    destination: {},
    resume: vi.fn(() => Promise.resolve()),
    createOscillator: vi.fn(() => {
      if (options.failOscillator) throw new Error('audio disabled');
      const osc: FakeOscillator = {
        connect: vi.fn(),
        frequency: { value: 0 },
        type: 'sine',
        start: vi.fn(),
        stop: vi.fn(),
      };
      oscillators.push(osc);
      return osc;
    }),
    createGain: vi.fn(() => {
      const gain = {
        connect: vi.fn(),
        gain: {
          setValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
      };
      gains.push(gain);
      return gain;
    }),
  };
  return { ctx, oscillators, gains };
}

async function importSound() {
  vi.resetModules();
  return import('./sound');
}

describe('sound utils', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useRealTimers();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test('настройка звука по умолчанию включена и сохраняется', async () => {
    const sound = await importSound();
    expect(sound.getSoundEnabled()).toBe(true);
    sound.setSoundEnabled(false);
    expect(sound.getSoundEnabled()).toBe(false);
    expect(localStorage.getItem('okiya_soundEnabled')).toBe('false');
  });

  test('при выключенном звуке не создаёт AudioContext', async () => {
    const fake = createFakeAudioContext();
    const AudioContextMock = vi.fn(() => fake.ctx);
    vi.stubGlobal('AudioContext', AudioContextMock);
    const sound = await importSound();
    sound.setSoundEnabled(false);
    sound.initAudio();
    sound.playMoveSound();
    expect(AudioContextMock).not.toHaveBeenCalled();
    expect(fake.oscillators).toHaveLength(0);
  });

  test('initAudio возобновляет приостановленный контекст', async () => {
    const fake = createFakeAudioContext({ state: 'suspended' });
    const AudioContextMock = vi.fn(() => fake.ctx);
    vi.stubGlobal('AudioContext', AudioContextMock);
    const sound = await importSound();
    sound.initAudio();
    expect(AudioContextMock).toHaveBeenCalledTimes(1);
    expect(fake.ctx.resume).toHaveBeenCalledTimes(1);
  });

  test('playMoveSound создаёт осциллятор и gain', async () => {
    const fake = createFakeAudioContext();
    vi.stubGlobal('AudioContext', vi.fn(() => fake.ctx));
    const sound = await importSound();
    sound.playMoveSound();
    expect(fake.oscillators).toHaveLength(1);
    const osc = fake.oscillators[0];
    expect(osc.frequency.value).toBe(800);
    expect(osc.start).toHaveBeenCalledWith(1);
    expect(osc.stop).toHaveBeenCalledWith(1.1);
    expect(fake.gains[0].gain.setValueAtTime).toHaveBeenCalledWith(0.3, 1);
  });

  test('playWinSound проигрывает три тона с задержками', async () => {
    const fake = createFakeAudioContext();
    vi.stubGlobal('AudioContext', vi.fn(() => fake.ctx));
    vi.useFakeTimers();
    const sound = await importSound();
    sound.playWinSound();
    expect(fake.oscillators).toHaveLength(1);
    vi.advanceTimersByTime(150);
    expect(fake.oscillators).toHaveLength(2);
    vi.advanceTimersByTime(150);
    expect(fake.oscillators).toHaveLength(3);
    expect(fake.oscillators.map(o => o.frequency.value)).toEqual([523.25, 659.25, 783.99]);
  });

  test('playLoseSound, playDrawSound и playJoinSound работают без ошибок', async () => {
    const fake = createFakeAudioContext({ state: 'suspended' });
    vi.stubGlobal('AudioContext', vi.fn(() => fake.ctx));
    const sound = await importSound();
    sound.playLoseSound();
    sound.playDrawSound();
    sound.playJoinSound();
    expect(fake.oscillators.map(o => o.frequency.value)).toEqual([300, 440, 880]);
    expect(fake.ctx.resume).toHaveBeenCalled();
  });

  test('ошибки Web Audio не пробрасываются наружу', async () => {
    const fake = createFakeAudioContext({ failOscillator: true });
    vi.stubGlobal('AudioContext', vi.fn(() => fake.ctx));
    const sound = await importSound();
    expect(() => sound.playMoveSound()).not.toThrow();
  });
});
