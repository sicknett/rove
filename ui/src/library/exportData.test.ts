import { describe, expect, it } from 'vitest';
import type { DroppedShow, LibraryItem, ProgressEntry, WatchedEntry } from '../state/history';
import { buildExport, EXPORT_ABOUT, EXPORT_FORMAT, exportFileName, type ExportInput } from './exportData';

const T = Date.UTC(2026, 10, 30, 12);
const watched = (key: string, at: number, extra: Partial<WatchedEntry> = {}): WatchedEntry => {
  const [metaId, s, e] = key.split(':');
  return { key, metaId, type: s === undefined ? 'movie' : 'series', season: s === undefined ? undefined : Number(s), episode: e === undefined ? undefined : Number(e), at, ...extra };
};
const input = (): ExportInput => ({
  watched: {
    'tt1:1:1': watched('tt1:1:1', T - 3000, { tmdbId: 1396 }),
    'tt1:1:2': watched('tt1:1:2', T - 1000, { tmdbId: 1396, plays: 3, synced: true }),
    tt2: watched('tt2', T - 2000),
    tt3: watched('tt3', 0),
  },
  progress: {
    'tt1:1:3': { key: 'tt1:1:3', metaId: 'tt1', type: 'series', season: 1, episode: 3, positionS: 601.4, durationS: 2700, updatedAt: T - 500, episodeTitle: 'Three', videoId: 'tt1:1:3', still: 'https://img.example/still.jpg', poster: 'https://img.example/p.jpg', synced: true } as ProgressEntry,
    tt4: { key: 'tt4', metaId: 'tt4', type: 'movie', positionS: 3300, durationS: 6600, updatedAt: T - 900, estimated: true, name: 'Guessed' },
    broken: { key: 'broken', metaId: 'tt5', type: 'movie', positionS: 10, durationS: 0, updatedAt: T },
  },
  library: {
    tt6: { metaId: 'tt6', type: 'movie', addedAt: T - 100, name: 'Later', year: '2027', poster: 'https://img.example/x.jpg', synced: true } as LibraryItem,
    'tmdb:9@series': { metaId: 'tmdb:9', type: 'series', addedAt: T - 50, tmdbId: 9 },
  },
  favourites: { tt2: { metaId: 'tt2', type: 'movie', addedAt: T - 10 } },
  dropped: { tt7: { metaId: 'tt7', type: 'series', at: T - 5, name: 'Lost', synced: true } as DroppedShow },
  cards: { tt1: { type: 'series', name: 'Breaking Bad', year: '2008', poster: 'https://img.example/bb.jpg' }, tt2: { type: 'movie', name: 'Heat', year: '1995' }, 'tmdb:9@series': { type: 'series', name: 'By number' } },
});

describe('the tracking export', () => {
  const out = buildExport(input(), { now: T, app: 'ROVE 0.3.1', profile: 'Me' });

  it('opens with what the file is and what each part holds', () => {
    expect(Object.keys(out).slice(0, 3)).toEqual(['format', 'version', 'about']);
    expect(out.format).toBe(EXPORT_FORMAT);
    expect(out.version).toBe(1);
    expect(out.about).toBe(EXPORT_ABOUT);
    // Every part of the data has its sentence.
    for (const part of ['watched', 'resume', 'watchlist', 'favourites', 'dropped', 'rewatches']) {
      expect(out.about[part], part).toMatch(/[.]$/);
      expect(Array.isArray(out[part as 'watched']), part).toBe(true);
    }
    expect(out.about.file).toMatch(/no API keys, sign-ins or addon links/);
    expect([out.exportedAt, out.app, out.profile]).toEqual(['2026-11-30T12:00:00.000Z', 'ROVE 0.3.1', 'Me']);
  });

  it('counts each part', () => {
    expect(out.counts).toEqual({ watched: 4, resume: 2, watchlist: 2, favourites: 1, dropped: 1, rewatches: 1 });
  });

  it('lists what was watched, newest first, with names from the remembered cards', () => {
    expect(out.watched.map((w) => [w.id, w.season, w.episode])).toEqual([
      ['tt1', 1, 2],
      ['tt2', undefined, undefined],
      ['tt1', 1, 1],
      ['tt3', undefined, undefined],
    ]);
    expect(out.watched[0]).toEqual({ id: 'tt1', type: 'series', tmdb: 1396, name: 'Breaking Bad', year: '2008', season: 1, episode: 2, watchedAt: new Date(T - 1000).toISOString(), plays: 3 });
    expect(out.watched[1]).toEqual({ id: 'tt2', type: 'movie', name: 'Heat', year: '1995', watchedAt: new Date(T - 2000).toISOString() });
    // A mark with no date says so, rather than claiming 1970.
    expect(out.watched[3]).toEqual({ id: 'tt3', type: 'movie', watchedAt: null });
  });

  it('lists resume points in seconds, and leaves out one with no length', () => {
    expect(out.resume).toEqual([
      { id: 'tt1', type: 'series', name: 'Breaking Bad', year: '2008', season: 1, episode: 3, episodeTitle: 'Three', positionSeconds: 601, durationSeconds: 2700, percent: 22.3, updatedAt: new Date(T - 500).toISOString() },
      { id: 'tt4', type: 'movie', name: 'Guessed', positionSeconds: 3300, durationSeconds: 6600, percent: 50, estimated: true, updatedAt: new Date(T - 900).toISOString() },
    ]);
  });

  it('lists the watchlist, the favourites and the dropped shows, newest first', () => {
    expect(out.watchlist).toEqual([
      { id: 'tmdb:9', type: 'series', tmdb: 9, name: 'By number', addedAt: new Date(T - 50).toISOString() },
      { id: 'tt6', type: 'movie', name: 'Later', year: '2027', addedAt: new Date(T - 100).toISOString() },
    ]);
    expect(out.favourites).toEqual([{ id: 'tt2', type: 'movie', name: 'Heat', year: '1995', addedAt: new Date(T - 10).toISOString() }]);
    expect(out.dropped).toEqual([{ id: 'tt7', type: 'series', name: 'Lost', droppedAt: new Date(T - 5).toISOString() }]);
  });

  it('gathers what was watched more than once', () => {
    expect(out.rewatches).toEqual([{ id: 'tt1', type: 'series', tmdb: 1396, name: 'Breaking Bad', year: '2008', season: 1, episode: 2, plays: 3, lastWatchedAt: new Date(T - 1000).toISOString() }]);
  });

  it('holds nothing but what it lists: no picture links, no sync state, no stream ids, no outbox', () => {
    const text = JSON.stringify(out);
    expect(text).not.toMatch(/https?:\/\//);
    expect(text).not.toMatch(/"(synced|videoId|still|poster|background|logo|outbox|key|apiKey|accessToken|refreshToken)"/);
    // Something that is not history, handed in by mistake, does not get through either.
    const leaky = { ...input(), outbox: [{ op: 'watched' }], account: { accessToken: 'SECRET' }, apiKey: 'pm-SECRET' } as unknown as ExportInput;
    expect(JSON.stringify(buildExport(leaky, { now: T }))).not.toMatch(/SECRET|outbox|account/);
  });

  it('is an empty but whole file for a profile with no history', () => {
    const none = buildExport({ watched: {}, progress: {}, library: {}, favourites: {}, dropped: {}, cards: {} }, { now: T });
    expect(none.counts).toEqual({ watched: 0, resume: 0, watchlist: 0, favourites: 0, dropped: 0, rewatches: 0 });
    expect(none.profile).toBeUndefined();
    expect(JSON.parse(JSON.stringify(none)).about.watched).toBeTruthy();
  });

  it('is saved under a name with its day, and the profile when there is one to tell apart', () => {
    expect(exportFileName(T)).toBe('ROVE tracking data 2026-11-30.json');
    expect(exportFileName(T, 'Kids: A/B')).toBe('ROVE tracking data Kids A B 2026-11-30.json');
  });
});
