// The trailer frame's rules that do not need a player: when its picture may show, where a
// preview's trailer stops, and the trailers that failed this run.

import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/native', () => ({
  docs: { read: async () => null, write: async () => undefined, remove: async () => undefined },
  secrets: { read: async () => null, write: async () => undefined, remove: async () => undefined },
  debouncedWriter: () => ({ save: () => undefined, flush: async () => undefined }),
}));

const { CLEAR_AFTER_PLAYING_MS, forgetFailedTrailers, rememberTrailerFailed, revealDelay, trailerCutoff, trailerFailedBefore } = await import('./TrailerFrame');

describe('when the picture shows', () => {
  it('not before the player says it is playing', () => {
    expect(revealDelay(undefined, false, CLEAR_AFTER_PLAYING_MS, 1000)).toBeUndefined();
  });

  it('the wait after "playing", counted from when it started, not from now', () => {
    expect(revealDelay(1000, false, 4000, 1000)).toBe(4000);
    expect(revealDelay(1000, false, 4000, 3500)).toBe(1500);
    // Let go long after it started (it played hidden while the card was getting ready): at once.
    expect(revealDelay(1000, false, 4000, 9000)).toBe(0);
  });

  it('never while it is held (a preview made ready but not open)', () => {
    expect(revealDelay(1000, true, 4000, 9000)).toBeUndefined();
  });

  it('a preview waits until YouTube\'s own buttons have gone (they go 3.75 to 4 seconds in)', () => {
    expect(CLEAR_AFTER_PLAYING_MS).toBeGreaterThanOrEqual(4000);
  });
});

describe('where a preview\'s trailer stops', () => {
  it('before the end screen: the last 20 seconds of a long one', () => {
    expect(trailerCutoff(151)).toBe(131);
    expect(trailerCutoff(80)).toBe(60);
  });

  it('the last quarter of a short one', () => {
    expect(trailerCutoff(40)).toBe(30);
    expect(trailerCutoff(12)).toBe(9);
  });

  it('nowhere while the length is not known', () => {
    expect(trailerCutoff(undefined)).toBe(Infinity);
    expect(trailerCutoff(0)).toBe(Infinity);
    expect(trailerCutoff(Number.NaN)).toBe(Infinity);
  });
});

describe('trailers that failed', () => {
  it('are remembered for the rest of the run, each by its own video, and forgotten on a restart', () => {
    forgetFailedTrailers();
    expect(trailerFailedBefore('abc')).toBe(false);
    rememberTrailerFailed('abc');
    expect(trailerFailedBefore('abc')).toBe(true);
    expect(trailerFailedBefore('xyz')).toBe(false);
    forgetFailedTrailers();
    expect(trailerFailedBefore('abc')).toBe(false);
  });
});
