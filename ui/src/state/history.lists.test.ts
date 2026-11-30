import { beforeEach, describe, expect, it, vi } from 'vitest';

// Favourites and dropped shows as the history store keeps them: with no tracker at all (the
// outbox just fills), and the parts a tracker sync relies on.

const stored = new Map<string, unknown>();
const saves: unknown[] = [];

vi.mock('../lib/native', () => ({
  NetworkError: class extends Error {},
  nativeFetch: vi.fn(async () => {
    throw new Error('no network in tests');
  }),
  docs: { read: vi.fn(async (name: string) => stored.get(name) ?? null), write: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) },
  secrets: { read: vi.fn(async () => null), write: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) },
  debouncedWriter: () => ({ save: (v: unknown) => void saves.push(v), flush: async () => undefined }),
}));
vi.mock('../ui/toast', () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }));

const { isDropOp, isFavouriteOp, isHistoryOp, isListOp, rekeyHistory, unmappedTitles, useHistory } = await import('./history');
const { deriveContinue } = await import('../library/continue');
const { rememberMapping } = await import('../tracking/idmap');
type HistoryDoc = import('./history').HistoryDoc;
type WatchedEntry = import('./history').WatchedEntry;

const h = () => useHistory.getState();
const mark = (metaId: string, season: number, episode: number, at: number): WatchedEntry => ({ key: `${metaId}:${season}:${episode}`, metaId, type: 'series', season, episode, at });
const ep = (season: number, episode: number, released = '2020-01-01') => ({ id: `x:${season}:${episode}`, season, episode, released });
const continuing = (episodes: [string, ReturnType<typeof ep>[]][]) => deriveContinue({ progress: h().progress, watched: h().watched, dismissed: h().dismissed, episodes: new Map(episodes) }).items.map((i) => i.metaId);

beforeEach(async () => {
  stored.clear();
  await h().load();
  saves.length = 0;
});

describe('favourites', () => {
  it('are a second list beside the watchlist: a title can be on either, both or neither', () => {
    expect(h().toggleFavourite({ metaId: 'tt1', type: 'movie', name: 'Heat', poster: 'p.jpg' })).toBe(true);
    expect(h().toggleLibrary({ metaId: 'tt2', type: 'movie', name: 'Ronin' })).toBe(true);
    expect(h().toggleFavourite({ metaId: 'tt2', type: 'movie', name: 'Ronin' })).toBe(true);
    expect(Object.keys(h().favourites).sort()).toEqual(['tt1', 'tt2']);
    expect(Object.keys(h().library)).toEqual(['tt2']);
    expect(h().favourites.tt1).toMatchObject({ metaId: 'tt1', type: 'movie', name: 'Heat', poster: 'p.jpg' });
    expect(h().favourites.tt1.addedAt).toBeGreaterThan(0);
    // Off again.
    expect(h().toggleFavourite({ metaId: 'tt1', type: 'movie' })).toBe(false);
    expect(Object.keys(h().favourites)).toEqual(['tt2']);
  });

  it('queue a change for the tracker under a key of their own, so a watchlist change to the same title is not replaced', () => {
    h().toggleLibrary({ metaId: 'tt2', type: 'movie' });
    h().toggleFavourite({ metaId: 'tt2', type: 'movie' });
    expect(h().outbox.map((o) => [o.op, o.key])).toEqual([
      ['list-add', 'list:tt2'],
      ['fav-add', 'fav:tt2'],
    ]);
    // On and off again before anything was sent: one change, the latest.
    h().toggleFavourite({ metaId: 'tt2', type: 'movie' });
    expect(h().outbox.filter(isFavouriteOp).map((o) => o.op)).toEqual(['fav-remove']);
    expect(h().outbox.filter(isListOp)).toHaveLength(1);
    expect(h().outbox.some(isHistoryOp)).toBe(false);
  });

  it('are written to the profile\'s history document, and read back from it', async () => {
    h().toggleFavourite({ metaId: 'tt1', type: 'movie', name: 'Heat' });
    const saved = saves.at(-1) as HistoryDoc;
    expect(Object.keys(saved.favourites)).toEqual(['tt1']);
    stored.set('history-none', saved);
    await h().load();
    expect(h().favourites.tt1).toMatchObject({ name: 'Heat' });
    // A file from before there were favourites reads as none, not as a fault.
    stored.set('history-none', { version: 1, progress: {}, watched: {}, library: {}, dismissed: {}, cards: {}, outbox: [] });
    await h().load();
    expect(h().favourites).toEqual({});
    expect(h().dropped).toEqual({});
    expect(h().readOnly).toBe(false);
  });

  it('stay when the watch history is cleared', () => {
    h().toggleFavourite({ metaId: 'tt1', type: 'movie' });
    h().toggleLibrary({ metaId: 'tt2', type: 'movie' });
    h().markWatched([{ metaId: 'tt3', type: 'movie' }]);
    h().clearAll();
    expect(Object.keys(h().favourites)).toEqual(['tt1']);
    expect([h().library, h().watched, h().dropped, h().outbox]).toEqual([{}, {}, {}, []]);
  });

  it('move to the IMDb id once it is known, like everything else kept by title', () => {
    const doc: HistoryDoc = {
      version: 1,
      progress: {},
      watched: {},
      library: {},
      favourites: { 'tmdb:603@movie': { metaId: 'tmdb:603', type: 'movie', addedAt: 5, name: 'The Matrix' } },
      dropped: { 'tmdb:1396@series': { metaId: 'tmdb:1396', type: 'series', at: 9 } },
      dismissed: {},
      cards: {},
      outbox: [
        { op: 'fav-add', key: 'fav:tmdb:603@movie', metaId: 'tmdb:603', type: 'movie', at: 5 },
        { op: 'drop', key: 'drop:tmdb:1396@series', metaId: 'tmdb:1396', type: 'series', at: 9 },
      ],
    };
    expect(unmappedTitles(doc).map((t) => t.metaId).sort()).toEqual(['tmdb:1396', 'tmdb:603']);
    const moved = rekeyHistory(doc, (id) => (id === 'tmdb:603' ? 'tt0133093' : id === 'tmdb:1396' ? 'tt0903747' : id))!.doc;
    expect(moved.favourites).toEqual({ tt0133093: expect.objectContaining({ metaId: 'tt0133093', tmdbId: 603, name: 'The Matrix' }) });
    expect(moved.dropped).toEqual({ tt0903747: expect.objectContaining({ metaId: 'tt0903747', tmdbId: 1396, at: 9 }) });
    expect(moved.outbox.map((o) => o.key)).toEqual(['fav:tt0133093', 'drop:tt0903747']);
  });

  it('are kept under the id history uses, whichever id the card carried', () => {
    rememberMapping('tt0111161', { id: 278, kind: 'movie' });
    h().toggleFavourite({ metaId: 'tmdb:278', type: 'movie', name: 'Shawshank' });
    expect(Object.keys(h().favourites)).toEqual(['tt0111161']);
    expect(h().favourites.tt0111161.tmdbId).toBe(278);
    // The same title from an IMDb card takes it off again: one entry, not two.
    expect(h().toggleFavourite({ metaId: 'tt0111161', type: 'movie' })).toBe(false);
  });
});

describe('a list kept somewhere else', () => {
  it('forgets what the old place held and what was waiting to go there, and nothing else', () => {
    useHistory.setState({ library: { tt1: { metaId: 'tt1', type: 'movie', addedAt: 1, synced: true } }, favourites: { tt2: { metaId: 'tt2', type: 'movie', addedAt: 1, synced: true } } });
    h().toggleLibrary({ metaId: 'tt3', type: 'movie' });
    h().toggleFavourite({ metaId: 'tt4', type: 'movie' });
    h().markWatched([{ metaId: 'tt5', type: 'movie' }]);
    h().forgetListSync('library');
    expect(h().library.tt1.synced).toBeUndefined();
    expect(Object.keys(h().library).sort()).toEqual(['tt1', 'tt3']);
    expect(h().favourites.tt2.synced).toBe(true);
    expect(h().outbox.map((o) => o.op).sort()).toEqual(['fav-add', 'watched']);
  });

  it('queues an add for each title that is only here', () => {
    useHistory.setState({ favourites: { tt1: { metaId: 'tt1', type: 'movie', addedAt: 1, synced: true }, tt2: { metaId: 'tt2', type: 'series', addedAt: 2, name: 'Dark', tmdbId: 70523 } } });
    expect(h().sendUnsynced('favourites')).toBe(1);
    expect(h().outbox).toEqual([expect.objectContaining({ op: 'fav-add', key: 'fav:tt2', metaId: 'tt2', type: 'series', tmdbId: 70523, name: 'Dark' })]);
    expect(h().sendUnsynced('favourites')).toBe(0);
  });
});

describe('dropping a show', () => {
  const episodes: [string, ReturnType<typeof ep>[]][] = [['tt1', [ep(1, 1), ep(1, 2), ep(1, 3)]]];

  it('takes it out of Continue Watching and remembers it, with its name and art', () => {
    useHistory.setState({ watched: { 'tt1:1:1': mark('tt1', 1, 1, 100) }, cards: { tt1: { type: 'series', name: 'Lost', poster: 'lost.jpg' } } });
    expect(continuing(episodes)).toEqual(['tt1']);
    h().dropShow({ metaId: 'tt1' });
    expect(continuing(episodes)).toEqual([]);
    expect(h().dropped.tt1).toMatchObject({ metaId: 'tt1', type: 'series', name: 'Lost', poster: 'lost.jpg' });
    expect(h().outbox.filter(isDropOp)).toEqual([expect.objectContaining({ op: 'drop', key: 'drop:tt1', metaId: 'tt1', name: 'Lost' })]);
    // Nothing of its history is touched.
    expect(Object.keys(h().watched)).toEqual(['tt1:1:1']);
    // Dropping it twice changes nothing.
    const before = h().dropped;
    h().dropShow({ metaId: 'tt1' });
    expect(h().dropped).toBe(before);
  });

  it('keeps it out when a new episode airs: nothing but watching it again brings it back', () => {
    useHistory.setState({ watched: { 'tt1:1:1': mark('tt1', 1, 1, 100), 'tt1:1:2': mark('tt1', 1, 2, 200), 'tt1:1:3': mark('tt1', 1, 3, 300) } });
    h().dropShow({ metaId: 'tt1' });
    // Season 2 arrives.
    const later: [string, ReturnType<typeof ep>[]][] = [['tt1', [ep(1, 1), ep(1, 2), ep(1, 3), ep(2, 1)]]];
    expect(continuing(later)).toEqual([]);
    expect(Object.keys(h().dropped)).toEqual(['tt1']);
  });

  it('is undone by "Resume watching": the show is back in Continue Watching and the tracker is told', () => {
    useHistory.setState({ watched: { 'tt1:1:1': mark('tt1', 1, 1, 100) } });
    h().dropShow({ metaId: 'tt1', name: 'Lost' });
    expect(h().resumeShow('tt1')).toBe(true);
    expect(h().dropped).toEqual({});
    expect(continuing(episodes)).toEqual(['tt1']);
    // Dropped and taken up again before anything was sent: only the last of the two goes out.
    expect(h().outbox.filter(isDropOp).map((o) => o.op)).toEqual(['undrop']);
    expect(h().resumeShow('tt1')).toBe(false);
  });

  it('is undone by playing it again', () => {
    useHistory.setState({ watched: { 'tt1:1:1': mark('tt1', 1, 1, 100) } });
    h().dropShow({ metaId: 'tt1' });
    expect(h().recordProgress({ metaId: 'tt1', type: 'series', season: 1, episode: 2, positionS: 600, durationS: 2700 })).toBe('saved');
    expect(h().dropped).toEqual({});
    expect(continuing(episodes)).toEqual(['tt1']);
    expect(h().outbox.filter(isDropOp).map((o) => o.op)).toEqual(['undrop']);
  });

  it('is undone by finishing an episode, in the player or by marking it watched', () => {
    useHistory.setState({ watched: { 'tt1:1:1': mark('tt1', 1, 1, 100) } });
    h().dropShow({ metaId: 'tt1' });
    expect(h().recordProgress({ metaId: 'tt1', type: 'series', season: 1, episode: 2, positionS: 2690, durationS: 2700 })).toBe('watched');
    expect(h().dropped).toEqual({});
    h().dropShow({ metaId: 'tt1' });
    h().markWatched([{ metaId: 'tt1', type: 'series', season: 1, episode: 3 }], Date.now() + 1000);
    expect(h().dropped).toEqual({});
  });

  it('differs from "Remove from Continue Watching", which only clears the card and its position', () => {
    useHistory.setState({ watched: { 'tt1:1:1': mark('tt1', 1, 1, 100) } });
    h().dismiss('tt1', 'series');
    expect(continuing(episodes)).toEqual([]);
    // Removed, not dropped: it is still a show being followed, and nothing is told to the tracker.
    expect(h().dropped).toEqual({});
    expect(h().outbox.filter(isDropOp)).toEqual([]);
  });

  it('follows a tracker: a show dropped elsewhere leaves Continue Watching, one taken up again elsewhere returns', () => {
    useHistory.setState({ watched: { 'tt1:1:1': mark('tt1', 1, 1, 100) } });
    h().setDropped({ tt1: { metaId: 'tt1', type: 'series', at: 500, synced: true } });
    expect(continuing(episodes)).toEqual([]);
    h().setDropped({});
    expect(continuing(episodes)).toEqual(['tt1']);
  });

  it('is taken up again when the tracker reports something watched since, on another device', () => {
    useHistory.setState({ watched: { 'tt1:1:1': mark('tt1', 1, 1, 100) } });
    h().dropShow({ metaId: 'tt1' });
    const droppedAt = h().dropped.tt1.at;
    // An old play synced again changes nothing.
    h().applyRemote({ progress: [], watched: [mark('tt1', 1, 1, 100)] }, Date.now());
    expect(Object.keys(h().dropped)).toEqual(['tt1']);
    h().applyRemote({ progress: [], watched: [mark('tt1', 1, 1, 100), mark('tt1', 1, 2, droppedAt + 60000)] }, Date.now());
    expect(h().dropped).toEqual({});
    expect(h().outbox.filter(isDropOp).map((o) => o.op)).toEqual(['undrop']);
  });
});

describe('clearing resume points only', () => {
  it('removes every position and what waited to be sent of them, and leaves the watched marks', () => {
    h().recordProgress({ metaId: 'tt1', type: 'movie', positionS: 600, durationS: 6000 });
    h().recordProgress({ metaId: 'tt2', type: 'series', season: 1, episode: 1, positionS: 600, durationS: 2700 });
    h().markWatched([{ metaId: 'tt3', type: 'movie' }]);
    expect(h().clearResumePoints()).toBe(2);
    expect(h().progress).toEqual({});
    expect(Object.keys(h().watched)).toEqual(['tt3']);
    expect(h().outbox.map((o) => o.op)).toEqual(['watched']);
    expect(h().clearResumePoints()).toBe(0);
  });
});
