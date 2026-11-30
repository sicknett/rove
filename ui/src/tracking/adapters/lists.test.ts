import { beforeEach, describe, expect, it, vi } from 'vitest';

// Favourites and dropped shows, tracker by tracker. Requests and answers follow each tracker's
// published API reference as read on 2026-11-30 (see tracking/destinations.ts); none of this has
// been run against a real account.

const routes: [RegExp, (req: { url: string; method?: string; body?: string }) => { status?: number; body: unknown; headers?: Record<string, string> }][] = [];
const calls: { url: string; method?: string; body?: unknown }[] = [];

vi.mock('../../lib/native', () => ({
  NetworkError: class extends Error {},
  docs: { read: vi.fn(async () => null), write: vi.fn(async () => undefined) },
  debouncedWriter: () => ({ save: () => undefined, flush: async () => undefined }),
  nativeFetch: vi.fn(async (req: { url: string; method?: string; body?: string }) => {
    calls.push({ url: req.url, method: req.method, body: req.body ? JSON.parse(req.body) : undefined });
    const hit = routes.find(([re]) => re.test(req.url));
    const r: { status?: number; body: unknown; headers?: Record<string, string> } = hit ? hit[1](req) : { status: 404, body: {} };
    return { status: r.status ?? 200, url: req.url, headers: r.headers ?? {}, body: JSON.stringify(r.body) };
  }),
}));

vi.stubEnv('VITE_TRAKT_CLIENT_ID', 'trakt-id');
vi.stubEnv('VITE_SIMKL_CLIENT_ID', 'simkl-id');

const { traktAdapter } = await import('./trakt');
const { simklAdapter } = await import('./simkl');
const { mdblistAdapter, mdblistWatchlist, mdblistWatchlistStamp } = await import('./mdblist');
const { pmdbAdapter } = await import('./pmdb');
const { TRACKER_LISTS } = await import('../destinations');

beforeEach(() => {
  routes.length = 0;
  calls.length = 0;
  for (const a of [traktAdapter, simklAdapter, mdblistAdapter, pmdbAdapter]) a.reset?.();
});

const path = (url: string) => url.replace(/^https:\/\/[^/]+/, '').replace(/[?&](apikey|client_id|app-name|app-version)=[^&]*/g, '').replace(/\?$/, '');
const sent = () => calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${path(c.url)}`);

describe('what each tracker can hold', () => {
  it('has favourites on Trakt only, and dropped shows on all four', () => {
    expect(Object.entries(TRACKER_LISTS).filter(([, l]) => l.favourites).map(([id]) => id)).toEqual(['trakt']);
    expect(Object.values(TRACKER_LISTS).every((l) => l.dropped)).toBe(true);
    // Only an adapter that says it has favourites has the calls for them.
    for (const a of [traktAdapter, simklAdapter, mdblistAdapter, pmdbAdapter]) {
      expect(!!a.favouriteAdd && !!a.favouriteRemove, a.id).toBe(TRACKER_LISTS[a.id].favourites);
      expect(!!a.dropShow && !!a.resumeShow, a.id).toBe(true);
    }
    // Where there is none, Settings says why in a whole sentence.
    for (const l of Object.values(TRACKER_LISTS)) expect(/[.]$/.test(l.favouritesNote)).toBe(true);
  });
});

describe('Trakt', () => {
  const account = { provider: 'trakt' as const, accessToken: 'tok' };
  const empty: [RegExp, () => { body: unknown }][] = [
    [/playback\/movies/, () => ({ body: [] })],
    [/playback\/episodes/, () => ({ body: [] })],
    [/watched\/(movies|shows)/, () => ({ body: [] })],
    [/watchlist\/(movies|shows)/, () => ({ body: [] })],
  ];

  it('reads the favourites and the dropped shows with the rest', async () => {
    routes.push(
      ...empty,
      [/sync\/favorites\/movies/, () => ({ body: [{ rank: 1, id: 10, listed_at: '2026-02-01T00:00:00Z', type: 'movie', movie: { title: 'Heat', year: 1995, ids: { imdb: 'tt0113277', tmdb: 949 } } }] })],
      [/sync\/favorites\/shows/, () => ({ body: [{ rank: 1, id: 11, listed_at: '2026-02-02T00:00:00Z', type: 'show', show: { title: 'Dark', year: 2017, ids: { imdb: 'tt5753856' } } }] })],
      [/users\/hidden\/dropped/, (req) => ({ body: /page=1\b/.test(req.url) ? [{ hidden_at: '2026-03-01T00:00:00Z', type: 'show', show: { title: 'Lost', ids: { imdb: 'tt0411008', tmdb: 4607 } } }] : [], headers: { 'x-pagination-page-count': '1' } })],
    );
    const r = await traktAdapter.pull(account);
    expect(r.favourites).toEqual([
      expect.objectContaining({ metaId: 'tt0113277', type: 'movie', name: 'Heat', year: '1995', tmdbId: 949, addedAt: Date.parse('2026-02-01T00:00:00Z') }),
      expect.objectContaining({ metaId: 'tt5753856', type: 'series', name: 'Dark' }),
    ]);
    expect(r.dropped).toEqual([{ metaId: 'tt0411008', type: 'series', name: 'Lost', tmdbId: 4607, at: Date.parse('2026-03-01T00:00:00Z') }]);
    expect(r.incomplete).toEqual([]);
    // The dropped list is asked for a page at a time, shows only.
    const hidden = calls.find((c) => c.url.includes('/users/hidden/dropped'))!.url;
    expect(hidden).toMatch(/type=show/);
    expect(hidden).toMatch(/page=1/);
    expect(hidden).toMatch(/limit=100/);
  });

  it('follows the dropped list over its pages', async () => {
    const row = (n: number) => ({ hidden_at: '2026-03-01T00:00:00Z', type: 'show', show: { ids: { imdb: `tt${n}` } } });
    routes.push(...empty, [/favorites/, () => ({ body: [] })], [/users\/hidden\/dropped/, (req) => ({ body: [row(Number(/page=(\d+)/.exec(req.url)![1]))], headers: { 'x-pagination-page-count': '3' } })]);
    const r = await traktAdapter.pull(account);
    expect(r.dropped?.map((d) => d.metaId)).toEqual(['tt1', 'tt2', 'tt3']);
    expect(r.incomplete).toEqual([]);
  });

  it('syncs history when the favourites or the dropped shows cannot be read, removes nothing on their word, and still skips the next unchanged pull', async () => {
    routes.push([/last_activities/, () => ({ body: { all: 'same' } })], ...empty);
    const r = await traktAdapter.pull(account);
    expect(r.favourites).toBeUndefined();
    expect(r.dropped).toBeUndefined();
    expect(r.incomplete).toEqual(['favourites', 'dropped']);
    // History and watchlist were whole: the next pull with nothing changed is the one cheap call.
    calls.length = 0;
    await traktAdapter.pull(account);
    expect(calls.map((c) => path(c.url))).toEqual(['/sync/last_activities']);
  });

  it('adds and removes a favourite by the ids it has', async () => {
    routes.push([/sync\/favorites/, () => ({ status: 201, body: { added: { movies: 1, shows: 0 } } })]);
    await expect(traktAdapter.favouriteAdd!(account, { metaId: 'tt0113277', type: 'movie', tmdbId: 949 })).resolves.toBeUndefined();
    await traktAdapter.favouriteRemove!(account, { metaId: 'tmdb:1396', type: 'series' });
    expect(sent()).toEqual(['POST /sync/favorites', 'POST /sync/favorites/remove']);
    expect(calls[0].body).toEqual({ movies: [{ ids: { imdb: 'tt0113277', tmdb: 949 } }] });
    expect(calls[1].body).toEqual({ shows: [{ ids: { tmdb: 1396 } }] });
    // A title with no id Trakt knows is not sent at all.
    calls.length = 0;
    await expect(traktAdapter.favouriteAdd!(account, { metaId: 'srv:a:b', type: 'movie' })).resolves.toBe('skip');
    expect(calls).toHaveLength(0);
  });

  it('is refused when the favourites list is full, so the title stays a favourite here only', async () => {
    routes.push([/sync\/favorites/, () => ({ status: 420, body: {} })]);
    await expect(traktAdapter.favouriteAdd!(account, { metaId: 'tt1', type: 'movie' })).rejects.toMatchObject({ kind: 'rejected', status: 420 });
  });

  it('drops a show as a hidden item, with the time it was dropped, and takes it back', async () => {
    routes.push([/users\/hidden\/dropped/, () => ({ body: { added: { shows: 1 } } })]);
    await traktAdapter.dropShow!(account, { metaId: 'tt0411008', type: 'series', tmdbId: 4607, at: Date.parse('2026-03-01T10:00:00Z') });
    await traktAdapter.resumeShow!(account, { metaId: 'tt0411008', type: 'series' });
    expect(sent()).toEqual(['POST /users/hidden/dropped', 'POST /users/hidden/dropped/remove']);
    expect(calls[0].body).toEqual({ shows: [{ ids: { imdb: 'tt0411008', tmdb: 4607 }, hidden_at: '2026-03-01T10:00:00.000Z' }] });
    expect(calls[1].body).toEqual({ shows: [{ ids: { imdb: 'tt0411008' } }] });
    // A film cannot be dropped.
    await expect(traktAdapter.dropShow!(account, { metaId: 'tt1', type: 'movie' })).resolves.toBe('skip');
  });
});

describe('Simkl', () => {
  const account = { provider: 'simkl' as const, accessToken: 'tok' };

  it('reads shows on its Dropped list, and leaves films there alone', async () => {
    routes.push(
      [
        /all-items/,
        () => ({
          body: {
            movies: [{ status: 'dropped', movie: { title: 'Not for me', ids: { imdb: 'tt7' } } }],
            shows: [{ status: 'dropped', show: { title: 'Lost', ids: { imdb: 'tt0411008', tmdb: 4607 } }, seasons: [{ number: 1, episodes: [{ number: 1, watched_at: '2025-02-01T00:00:00Z' }] }] }],
            anime: [{ status: 'watching', show: { title: 'Mushishi', ids: { imdb: 'tt8' } } }],
          },
        }),
      ],
      [/sync\/playback/, () => ({ body: [] })],
    );
    const r = await simklAdapter.pull(account);
    expect(r.dropped).toEqual([{ metaId: 'tt0411008', type: 'series', name: 'Lost', tmdbId: 4607 }]);
    // What was watched of a dropped show is still its history.
    expect(r.watched.map((w) => w.key)).toEqual(['tt0411008:1:1']);
    expect(r.favourites).toBeUndefined();
  });

  it('drops a show by moving it to Dropped, and takes it up again by moving it to Watching', async () => {
    routes.push([/add-to-list/, () => ({ status: 201, body: { added: { shows: [{}] } } })]);
    await simklAdapter.dropShow!(account, { metaId: 'tt0411008', type: 'series', tmdbId: 4607 });
    await simklAdapter.resumeShow!(account, { metaId: 'tt0411008', type: 'series' });
    expect(sent()).toEqual(['POST /sync/add-to-list', 'POST /sync/add-to-list']);
    // The list is named on each item (Simkl refuses it named once at the top).
    expect(calls[0].body).toEqual({ shows: [{ to: 'dropped', ids: { imdb: 'tt0411008', tmdb: 4607 } }] });
    expect(calls[1].body).toEqual({ shows: [{ to: 'watching', ids: { imdb: 'tt0411008' } }] });
    await expect(simklAdapter.dropShow!(account, { metaId: 'tt1', type: 'movie' })).resolves.toBe('skip');
  });
});

describe('MDBList', () => {
  const account = { provider: 'mdblist' as const, apiKey: 'k' };
  const empty: [RegExp, () => { body: unknown }][] = [
    [/sync\/watched\?/, () => ({ body: { movies: [], episodes: [] } })],
    [/sync\/playback/, () => ({ body: [] })],
    [/watchlist\/items/, () => ({ body: { movies: [], shows: [] } })],
  ];

  it('reads the dropped shows, without the ones taken up again', async () => {
    routes.push(...empty, [
      /sync\/dropped/,
      () => ({
        body: {
          shows: [
            { dropped_at: '2025-10-15T20:00:00Z', show: { title: 'Lost', ids: { imdb: 'tt0411008', tmdb: 4607 } } },
            { dropped_at: null, show: { ids: { imdb: 'tt9' } } },
          ],
          pagination: { offset: 0, limit: 1000, total_shows: 2, has_more: false },
        },
      }),
    ]);
    const r = await mdblistAdapter.pull(account);
    expect(r.dropped).toEqual([{ metaId: 'tt0411008', type: 'series', name: 'Lost', tmdbId: 4607, at: Date.parse('2025-10-15T20:00:00Z') }]);
    expect(r.incomplete).toEqual([]);
  });

  it('syncs the rest when the dropped shows cannot be read, and says they are not whole', async () => {
    routes.push(...empty);
    const r = await mdblistAdapter.pull(account);
    expect(r.dropped).toBeUndefined();
    expect(r.incomplete).toEqual(['dropped']);
  });

  it('drops a show it has history for, and says so when it has none', async () => {
    let known = true;
    routes.push([/sync\/dropped\/remove/, () => ({ body: { removed: { shows: 1 }, not_found: { shows: 0 } } })], [/sync\/dropped/, () => ({ body: known ? { updated: { shows: 1 }, existing: { shows: 0 }, not_found: { shows: 0 } } : { updated: { shows: 0 }, existing: { shows: 0 }, not_found: { shows: 1 } } })]);
    await expect(mdblistAdapter.dropShow!(account, { metaId: 'tt0411008', type: 'series', at: Date.parse('2025-10-15T20:00:00Z') })).resolves.toBe('synced');
    expect(calls[0].body).toEqual({ shows: [{ ids: { imdb: 'tt0411008' }, dropped_at: '2025-10-15T20:00:00.000Z' }] });
    // Nothing watched of it on MDBList: it cannot be dropped there, and stays dropped here.
    known = false;
    await expect(mdblistAdapter.dropShow!(account, { metaId: 'tt5', type: 'series' })).resolves.toBe('skip');
    await mdblistAdapter.resumeShow!(account, { metaId: 'tt0411008', type: 'series' });
    expect(sent()).toEqual(['POST /sync/dropped', 'POST /sync/dropped', 'POST /sync/dropped/remove']);
    expect(calls[2].body).toEqual({ shows: [{ ids: { imdb: 'tt0411008' } }] });
  });

  it('reads the watchlist on its own, for a list kept there with the key saved for lists', async () => {
    routes.push([/watchlist\/items/, () => ({ body: { movies: [{ title: 'X', ids: { imdb: 'tt9' }, mediatype: 'movie', release_year: 2020 }], shows: [{ title: 'Y', imdb_id: 'tt8', mediatype: 'show' }] } })], [/last_activities/, () => ({ body: { watchlisted_at: '2026-01-01T00:00:00Z', watched_at: '2026-02-01T00:00:00Z' } })]);
    const list = await mdblistWatchlist(account);
    expect(list).toEqual({ complete: true, items: [expect.objectContaining({ metaId: 'tt9', type: 'movie', name: 'X', year: '2020' }), expect.objectContaining({ metaId: 'tt8', type: 'series', name: 'Y' })] });
    // Only the watchlist's own stamp says whether it needs reading again.
    await expect(mdblistWatchlistStamp(account)).resolves.toBe('2026-01-01T00:00:00Z');
    // Nothing else of the account is asked for.
    expect(calls.map((c) => path(c.url).split('?')[0])).toEqual(['/watchlist/items', '/sync/last_activities']);
  });

  it('tells a watchlist that was not read from an empty one, and a refused key from both', async () => {
    await expect(mdblistWatchlist(account)).resolves.toBeNull();
    routes.push([/watchlist\/items/, () => ({ status: 401, body: {} })]);
    await expect(mdblistWatchlist(account)).rejects.toMatchObject({ kind: 'unauthorized' });
  });
});

describe('PublicMetaDB', () => {
  const account = { provider: 'pmdb' as const, apiKey: 'pm-key' };
  const mappings: [RegExp, () => { status?: number; body: unknown }][] = [
    [/mappings\/lookup.*tt0411008/, () => ({ body: { tmdb_id: 4607, media_type: 'tv' } })],
    [/mappings\?tmdb_id=4607/, () => ({ body: { imdb_id: 'tt0411008' } })],
    [/mappings/, () => ({ status: 404, body: {} })],
  ];
  const empty: [RegExp, () => { body: unknown }][] = [
    [/\/resume\?/, () => ({ body: { items: [], total: 0, totalPages: 1 } })],
    [/\/watched\?/, () => ({ body: { items: [], total: 0, totalPages: 1 } })],
    [/\/lists\?/, () => ({ body: { items: [{ id: 'L', type: 'watchlist' }] } })],
  ];

  it('reads the dropped shows, under their IMDb ids where they map', async () => {
    routes.push(...mappings, ...empty, [/\/lists\/L\/items/, () => ({ body: { items: [] } })], [/\/dropped\?/, () => ({ body: { items: [{ id: 'abc', tmdb_id: 4607, media_type: 'tv', created: '2026-09-16T10:00:00Z' }], total: 1, page: 1, perPage: 100, totalPages: 1 } })]);
    const r = await pmdbAdapter.pull(account);
    expect(r.dropped).toEqual([{ metaId: 'tt0411008', type: 'series', tmdbId: 4607, at: Date.parse('2026-09-16T10:00:00Z') }]);
    expect(r.incomplete).toEqual([]);
    expect(r.favourites).toBeUndefined();
  });

  it('drops a show by its TMDB number and takes it up again', async () => {
    routes.push([/\/dropped/, () => ({ body: { success: true } })]);
    await expect(pmdbAdapter.dropShow!(account, { metaId: 'tmdb:4607', type: 'series' })).resolves.toBe('synced');
    await expect(pmdbAdapter.resumeShow!(account, { metaId: 'tmdb:4607', type: 'series' })).resolves.toBe('synced');
    expect(calls.map((c) => `${c.method} ${path(c.url)}`)).toEqual(['POST /api/external/dropped', 'DELETE /api/external/dropped/4607/tv']);
    expect(calls[0].body).toEqual({ tmdb_id: 4607, media_type: 'tv' });
    await expect(pmdbAdapter.dropShow!(account, { metaId: 'tmdb:1', type: 'movie' })).resolves.toBe('skip');
  });

  it('takes a title off the watchlist by the id of its item on the list, not by its TMDB number', async () => {
    routes.push(...empty, [/\/dropped\?/, () => ({ body: { items: [] } })], [/\/lists\/L\/items\/li_9/, () => ({ body: { success: true } })], [/\/lists\/L\/items/, () => ({ body: { items: [{ id: 'li_9', tmdb_id: 550, media_type: 'movie' }] } })], [/mappings/, () => ({ status: 404, body: {} })]);
    await pmdbAdapter.pull(account);
    calls.length = 0;
    await expect(pmdbAdapter.watchlistRemove!(account, { metaId: 'tmdb:550', type: 'movie' })).resolves.toBe('synced');
    expect(calls.map((c) => `${c.method} ${path(c.url)}`)).toEqual(['DELETE /api/external/lists/L/items/li_9']);
    // A title added in this run has no item id here yet: the list is asked once, then the item removed.
    pmdbAdapter.reset?.();
    calls.length = 0;
    await expect(pmdbAdapter.watchlistRemove!(account, { metaId: 'tmdb:550', type: 'movie' })).resolves.toBe('synced');
    expect(calls.map((c) => `${c.method} ${path(c.url).split('?')[0]}`)).toEqual(['GET /api/external/lists', 'GET /api/external/lists/L/items', 'DELETE /api/external/lists/L/items/li_9']);
    // Not on the list there: nothing to take off, and nothing is deleted.
    calls.length = 0;
    await expect(pmdbAdapter.watchlistRemove!(account, { metaId: 'tmdb:551', type: 'movie' })).resolves.toBe('skip');
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
  });
});
