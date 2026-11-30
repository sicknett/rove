import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/native', () => ({
  NetworkError: class extends Error {},
  nativeFetch: vi.fn(async () => {
    throw new Error('no network in tests');
  }),
  docs: { read: vi.fn(async () => null), write: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) },
  secrets: { read: vi.fn(async () => null), write: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) },
  debouncedWriter: () => ({ save: () => undefined, flush: async () => undefined }),
}));
vi.mock('../ui/toast', () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }));

const { watchedLooksCutShort } = await import('./sync');
const { rememberMapping } = await import('./idmap');
type WatchedEntry = import('../state/history').WatchedEntry;

const mark = (metaId: string, episode: number, synced = true): WatchedEntry => ({ key: `${metaId}:1:${episode}`, metaId, type: 'series', season: 1, episode, at: 1000 + episode, synced });
const marks = (metaId: string, count: number, synced = true) => Array.from({ length: count }, (_, i) => mark(metaId, i + 1, synced));
const byKey = (list: WatchedEntry[]) => Object.fromEntries(list.map((w) => [w.key, w]));

describe('a watched list that suddenly lacks most of what the tracker held', () => {
  it('is taken as cut short: a tracker that starts paging, or stops sending episodes', () => {
    const local = byKey([...marks('tt1', 60), ...marks('tt2', 40)]);
    // The first page only, and one show with no episodes at all.
    expect(watchedLooksCutShort({ watched: marks('tt1', 20) }, local)).toBe(true);
    // Everything there, and more: nothing odd.
    expect(watchedLooksCutShort({ watched: [...marks('tt1', 60), ...marks('tt2', 40), ...marks('tt3', 5)] }, local)).toBe(false);
  });

  it('lets an ordinary removal through: a show unwatched on the tracker', () => {
    const local = byKey([...marks('tt1', 60), ...marks('tt2', 40)]);
    expect(watchedLooksCutShort({ watched: marks('tt1', 60) }, local)).toBe(false);
  });

  it('only counts what the tracker was known to hold, and needs enough of it to judge', () => {
    // Marks made here and not sent yet are not expected in the answer.
    expect(watchedLooksCutShort({ watched: [] }, byKey(marks('tt1', 80, false)))).toBe(false);
    // A small history can really lose most of itself.
    expect(watchedLooksCutShort({ watched: marks('tt1', 2) }, byKey(marks('tt1', 12)))).toBe(false);
  });

  it('compares under the id history uses, whichever id the tracker sent', () => {
    rememberMapping('tt0903747', { id: 1396, kind: 'tv' });
    const local = byKey(marks('tt0903747', 40));
    expect(watchedLooksCutShort({ watched: marks('tmdb:1396', 40) }, local)).toBe(false);
  });
});
