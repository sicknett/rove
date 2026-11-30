import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { claimPrefetch, PREFETCH_AGAIN_MS, shouldPrefetch, startPrefetch, type PrefetchTarget } from './prefetch';

const FILM: PrefetchTarget = { type: 'movie', videoId: 'tt1160419' };

/** Something to stand in for "ask the addons": records who was asked, and answers when told to. */
function addons() {
  const asked: { target: PrefetchTarget; signal: AbortSignal }[] = [];
  let answer: () => void = () => undefined;
  const fetch = vi.fn(
    (target: PrefetchTarget, signal: AbortSignal) =>
      new Promise<void>((resolve) => {
        asked.push({ target, signal });
        answer = resolve;
      }),
  );
  return { asked, fetch, answer: () => answer() };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('preparing sources when a title opens', () => {
  it('waits a moment, works out the target, then asks once', async () => {
    const a = addons();
    const target = vi.fn(async () => FILM);
    const job = startPrefetch({ delayMs: 700, target, fetch: a.fetch });
    await vi.advanceTimersByTimeAsync(699);
    expect(target).not.toHaveBeenCalled();
    expect(a.asked).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(target).toHaveBeenCalledTimes(1);
    expect(a.asked.map((x) => x.target)).toEqual([FILM]);
    expect(a.asked[0].signal.aborted).toBe(false);
    a.answer();
    expect(await job.done).toBe('fetched');
    expect(a.fetch).toHaveBeenCalledTimes(1);
  });

  it('asks nothing when the page is left before the wait is over', async () => {
    const a = addons();
    const target = vi.fn(async () => FILM);
    const job = startPrefetch({ delayMs: 700, target, fetch: a.fetch });
    await vi.advanceTimersByTimeAsync(300);
    job.cancel();
    expect(await job.done).toBe('cancelled');
    await vi.advanceTimersByTimeAsync(5000);
    expect(target).not.toHaveBeenCalled();
    expect(a.fetch).not.toHaveBeenCalled();
  });

  it('asks nothing when the page is left while the target is still being worked out', async () => {
    const a = addons();
    let found: (t: PrefetchTarget) => void = () => undefined;
    const job = startPrefetch({ delayMs: 0, target: () => new Promise<PrefetchTarget>((resolve) => (found = resolve)), fetch: a.fetch });
    await vi.advanceTimersByTimeAsync(0);
    job.cancel();
    found(FILM);
    await vi.advanceTimersByTimeAsync(0);
    expect(await job.done).toBe('cancelled');
    expect(a.fetch).not.toHaveBeenCalled();
  });

  it('tells the asking to stop when the page is left while addons are answering', async () => {
    const a = addons();
    const job = startPrefetch({ delayMs: 0, target: async () => FILM, fetch: a.fetch });
    await vi.advanceTimersByTimeAsync(0);
    expect(a.asked).toHaveLength(1);
    job.cancel();
    expect(a.asked[0].signal.aborted).toBe(true);
    expect(await job.done).toBe('cancelled');
    // Cancelling twice, or after the end, is harmless.
    job.cancel();
    a.answer();
    expect(await job.done).toBe('cancelled');
  });

  it('skips when there is nothing to prepare, or the target is not wanted', async () => {
    const a = addons();
    const none = startPrefetch({ delayMs: 0, target: async () => null, fetch: a.fetch });
    await vi.advanceTimersByTimeAsync(0);
    expect(await none.done).toBe('skipped');
    const unwanted = startPrefetch({ delayMs: 0, target: async () => FILM, fetch: a.fetch, wanted: () => false });
    await vi.advanceTimersByTimeAsync(0);
    expect(await unwanted.done).toBe('skipped');
    expect(a.fetch).not.toHaveBeenCalled();
  });

  it('never throws: a failure is only a result', async () => {
    const failing = startPrefetch({
      delayMs: 0,
      target: async () => {
        throw new Error('ids did not resolve');
      },
      fetch: async () => undefined,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(await failing.done).toBe('failed');
    const refused = startPrefetch({ delayMs: 0, target: async () => FILM, fetch: async () => Promise.reject(new Error('addon down')) });
    await vi.advanceTimersByTimeAsync(0);
    expect(await refused.done).toBe('failed');
  });
});

describe('when a page prepares sources at all', () => {
  const yes = { enabled: true, onShow: true, playing: false, released: true, hasTarget: true };

  it('needs the setting on, the page on show, nothing playing, a released title and something to start', () => {
    expect(shouldPrefetch(yes)).toBe(true);
    expect(shouldPrefetch({ ...yes, enabled: false })).toBe(false);
    expect(shouldPrefetch({ ...yes, onShow: false })).toBe(false);
    expect(shouldPrefetch({ ...yes, playing: true })).toBe(false);
    // Never for a title that is not out yet.
    expect(shouldPrefetch({ ...yes, released: false })).toBe(false);
    expect(shouldPrefetch({ ...yes, hasTarget: false })).toBe(false);
  });

  it('does not prepare the same video again for a few minutes', () => {
    const log = new Map<string, number>();
    const t0 = 1_000_000;
    expect(claimPrefetch('tt1', t0, log)).toBe(true);
    expect(claimPrefetch('tt1', t0 + 60_000, log)).toBe(false);
    // Another video is its own matter.
    expect(claimPrefetch('tt2', t0 + 60_000, log)).toBe(true);
    expect(claimPrefetch('tt1', t0 + PREFETCH_AGAIN_MS, log)).toBe(true);
    expect(claimPrefetch('tt1', t0 + PREFETCH_AGAIN_MS + 1, log)).toBe(false);
  });
});
