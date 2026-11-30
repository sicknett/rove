import { afterEach, describe, expect, it, vi } from 'vitest';

const feed = vi.hoisted(() => ({ answers: [] as (string | Error)[], asked: 0 }));
vi.mock('./native', () => ({
  nativeFetch: async () => {
    feed.asked++;
    const next = feed.answers.shift() ?? new Error('offline');
    if (next instanceof Error) throw next;
    return { status: 200, url: '', headers: {}, body: next };
  },
}));

const { isNewer, parseRelease, QUIET_RETRY_MS, useUpdate } = await import('./update');

describe('updates', () => {
  it('compares versions by number, not by text', () => {
    expect(isNewer('0.10.0', '0.9.9')).toBe(true);
    expect(isNewer('1.0.0', '0.99.99')).toBe(true);
    expect(isNewer('0.2.0', '0.2.0')).toBe(false);
    expect(isNewer('0.1.9', '0.2.0')).toBe(false);
  });

  it('accepts only a complete release description', () => {
    const good = { version: '0.2.0', url: 'https://github.com/sicknett/rove/releases/download/v0.2.0/ROVE-Setup-0.2.0.exe', sha256: 'ab'.repeat(32), signature: 'cd'.repeat(64), notes: 'Fixes' };
    expect(parseRelease(good)?.version).toBe('0.2.0');
    expect(parseRelease({ ...good, version: '0.2' })).toBeNull();
    expect(parseRelease({ ...good, sha256: 'xyz' })).toBeNull();
    expect(parseRelease({ ...good, signature: undefined })).toBeNull();
    expect(parseRelease('nope')).toBeNull();
  });
});

describe('checking for an update', () => {
  const newer = JSON.stringify({ version: '999.0.0', url: 'https://github.com/sicknett/rove/releases/download/v999.0.0/ROVE-Setup.exe', sha256: 'ab'.repeat(32), signature: 'cd'.repeat(64) });
  afterEach(() => {
    vi.useRealTimers();
    feed.answers = [];
    feed.asked = 0;
    useUpdate.setState({ status: 'idle', release: null, error: null });
  });

  it('tries a quiet check again when the feed could not be reached, and stops once it answers', async () => {
    vi.useFakeTimers();
    feed.answers = [new Error('offline'), new Error('offline'), newer];
    await useUpdate.getState().check(true);
    // Quiet: the failure is not shown.
    expect(useUpdate.getState().status).toBe('idle');
    expect(feed.asked).toBe(1);
    await vi.advanceTimersByTimeAsync(QUIET_RETRY_MS[0]);
    expect(feed.asked).toBe(2);
    expect(useUpdate.getState().status).toBe('idle');
    await vi.advanceTimersByTimeAsync(QUIET_RETRY_MS[1]);
    expect(feed.asked).toBe(3);
    expect(useUpdate.getState().status).toBe('available');
    expect(useUpdate.getState().release?.version).toBe('999.0.0');
    // Answered: nothing further is scheduled.
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(feed.asked).toBe(3);
  });

  it('gives up after the last wait, until the next scheduled check', async () => {
    vi.useFakeTimers();
    await useUpdate.getState().check(true);
    await vi.advanceTimersByTimeAsync(QUIET_RETRY_MS.reduce((a, b) => a + b, 0) + 60 * 60_000);
    expect(feed.asked).toBe(1 + QUIET_RETRY_MS.length);
    // The next scheduled check starts over, with its own retries.
    await useUpdate.getState().check(true);
    await vi.advanceTimersByTimeAsync(QUIET_RETRY_MS[0]);
    expect(feed.asked).toBe(3 + QUIET_RETRY_MS.length);
  });

  it('says so when a check the user asked for fails, and drops a retry that was waiting', async () => {
    vi.useFakeTimers();
    await useUpdate.getState().check(true);
    await useUpdate.getState().check();
    expect(useUpdate.getState().status).toBe('error');
    expect(feed.asked).toBe(2);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(feed.asked).toBe(2);
  });
});
