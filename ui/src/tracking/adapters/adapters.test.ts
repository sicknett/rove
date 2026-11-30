import { beforeEach, describe, expect, it, vi } from 'vitest';

// Each test sets the answers by URL; requests are recorded for checking bodies.
const routes: [RegExp, (req: { url: string; method?: string; body?: string }) => { status?: number; body: unknown; headers?: Record<string, string> }][] = [];
const calls: { url: string; method?: string; body?: unknown }[] = [];

vi.mock('../../lib/native', () => ({
  NetworkError: class extends Error {},
  // The id map (used by the PublicMetaDB adapter) keeps its document here.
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
const { mdblistAdapter } = await import('./mdblist');
const { pmdbAdapter } = await import('./pmdb');

beforeEach(() => {
  routes.length = 0;
  calls.length = 0;
  // What an adapter kept from the pull before belongs to that test.
  for (const a of [traktAdapter, simklAdapter, mdblistAdapter, pmdbAdapter]) a.reset?.();
});

const history = { progress: {}, watched: {} };

describe('Trakt', () => {
  const account = { provider: 'trakt' as const, accessToken: 'tok' };

  it('maps progress, watched and watchlist, and drops plays from before a rewatch', async () => {
    routes.push(
      [/playback\/movies/, () => ({ body: [{ id: 7, progress: 50, paused_at: '2026-01-02T00:00:00Z', type: 'movie', movie: { title: 'M', runtime: 100, ids: { imdb: 'tt1', tmdb: 11 } } }] })],
      [/playback\/episodes/, () => ({ body: [{ id: 8, progress: 25, paused_at: '2026-01-03T00:00:00Z', type: 'episode', episode: { season: 1, number: 2, ids: {} }, show: { title: 'S', ids: { imdb: 'tt2' } } }] })],
      [/watched\/movies/, () => ({ body: [{ last_watched_at: '2025-05-01T00:00:00Z', movie: { ids: { imdb: 'tt3' } } }] })],
      [
        /watched\/shows/,
        () => ({
          body: [
            {
              reset_at: '2025-06-01T00:00:00Z',
              show: { ids: { imdb: 'tt2' } },
              seasons: [{ number: 1, episodes: [{ number: 1, last_watched_at: '2025-07-01T00:00:00Z' }, { number: 2, last_watched_at: '2025-01-01T00:00:00Z' }] }],
            },
          ],
        }),
      ],
      [/watchlist\/movies/, () => ({ body: [{ listed_at: '2025-01-01T00:00:00Z', movie: { title: 'W', year: 2020, ids: { tmdb: 99 } } }] })],
      [/watchlist\/shows/, () => ({ body: [] })],
    );
    const r = await traktAdapter.pull(account);
    const movie = r.progress.find((p) => p.metaId === 'tt1')!;
    expect(movie.durationS).toBe(6000);
    expect(movie.positionS).toBe(3000);
    expect(movie.estimated).toBe(false);
    const ep = r.progress.find((p) => p.metaId === 'tt2')!;
    expect(ep.key).toBe('tt2:1:2');
    expect(ep.estimated).toBe(true);
    expect(r.watched.map((w) => w.key).sort()).toEqual(['tt2:1:1', 'tt3']);
    expect(r.watchlist).toEqual([expect.objectContaining({ metaId: 'tmdb:99', type: 'movie', name: 'W', year: '2020' })]);
  });

  it('sends a resume point as a stop under 80 %, which Trakt keeps as a pause and never marks watched', async () => {
    routes.push([/scrobble\/stop/, () => ({ status: 201, body: { action: 'pause' } })]);
    const h = { progress: { 'tt1:1:2': { key: 'tt1:1:2', metaId: 'tt1', type: 'series' as const, season: 1, episode: 2, positionS: 2650, durationS: 2700, updatedAt: 1 } }, watched: {} };
    await expect(traktAdapter.push(account, { op: 'resume', key: 'tt1:1:2' } as never, h)).resolves.toBe('synced');
    const body = calls.find((c) => c.url.includes('scrobble'))!.body as { progress: number; show: unknown; episode: unknown };
    expect(body.progress).toBe(79);
    expect(body.show).toEqual({ ids: { imdb: 'tt1' } });
    expect(body.episode).toEqual({ season: 1, number: 2 });
  });

  it('skips titles it cannot identify', async () => {
    const h = { progress: { 'srv:a:b': { key: 'srv:a:b', metaId: 'srv:a:b', type: 'movie' as const, positionS: 10, durationS: 100, updatedAt: 1 } }, watched: {} };
    await expect(traktAdapter.push(account, { op: 'resume', key: 'srv:a:b' } as never, h)).resolves.toBe('skip');
    expect(calls).toHaveLength(0);
  });

  // Trakt answers the watched lists a page at a time, and a show's episodes only when asked.
  const rest = (): [RegExp, () => { body: unknown }][] => [
    [/playback\/movies/, () => ({ body: [] })],
    [/playback\/episodes/, () => ({ body: [] })],
    [/watchlist\/movies/, () => ({ body: [] })],
    [/watchlist\/shows/, () => ({ body: [] })],
    [/favorites\/(movies|shows)/, () => ({ body: [] })],
    [/hidden\/dropped/, () => ({ body: [] })],
  ];
  const show = (n: number, episodes = 1) => ({
    show: { ids: { imdb: `tt${n}`, trakt: n } },
    seasons: [{ number: 1, episodes: Array.from({ length: episodes }, (_, i) => ({ number: i + 1, last_watched_at: '2026-03-01T00:00:00Z' })) }],
  });
  const film = (n: number) => ({ last_watched_at: '2026-03-01T00:00:00Z', movie: { ids: { imdb: `tt9${n}`, trakt: 9000 + n } } });
  const pageOf = (url: string) => Number(/[?&]page=(\d+)/.exec(url)?.[1]);

  it('reads every page of the watched lists, and asks for the episodes of shows', async () => {
    routes.push(
      // Three pages of shows, two of movies; a page past the last gives the last one again.
      [/watched\/shows/, (req) => ({ body: [show(Math.min(pageOf(req.url), 3), 2)], headers: { 'x-pagination-page-count': '3', 'x-pagination-limit': '1' } })],
      [/watched\/movies/, (req) => ({ body: pageOf(req.url) <= 2 ? [film(pageOf(req.url))] : [], headers: { 'x-pagination-limit': '1' } })],
      ...rest(),
    );
    const r = await traktAdapter.pull(account);
    expect(r.watched.map((w) => w.key).sort()).toEqual(['tt1:1:1', 'tt1:1:2', 'tt2:1:1', 'tt2:1:2', 'tt3:1:1', 'tt3:1:2', 'tt91', 'tt92']);
    expect(r.incomplete).toEqual([]);
    const shows = calls.filter((c) => c.url.includes('watched/shows')).map((c) => c.url);
    expect(shows).toHaveLength(3);
    expect(shows.every((u) => u.includes('extended=progress') && /[?&]limit=\d+/.test(u))).toBe(true);
    // Movies carry no page count here: the list ends with the page that brings nothing.
    expect(calls.filter((c) => c.url.includes('watched/movies'))).toHaveLength(3);
  });

  it('removes nothing on the word of shows that came without their episodes', async () => {
    routes.push([/watched\/shows/, () => ({ body: [{ show: { ids: { imdb: 'tt1', trakt: 1 } } }] })], [/watched\/movies/, () => ({ body: [film(1)] })], ...rest());
    const r = await traktAdapter.pull(account);
    expect(r.watched.map((w) => w.key)).toEqual(['tt91']);
    expect(r.incomplete).toContain('watched');
  });

  it('reads nothing again while Trakt says nothing has changed, and everything once it has', async () => {
    let stamp = '2026-03-01T00:00:00.000Z';
    routes.push([/last_activities/, () => ({ body: { all: stamp } })], [/watched\/shows/, () => ({ body: [show(1)] })], [/watched\/movies/, () => ({ body: [film(1)] })], ...rest());
    const first = await traktAdapter.pull(account);
    expect(first.watched).toHaveLength(2);
    calls.length = 0;
    const second = await traktAdapter.pull(account);
    // Only the one cheap question; and an answer that can remove nothing.
    expect(calls.map((c) => c.url.replace(/^https:\/\/[^/]+/, ''))).toEqual(['/sync/last_activities']);
    expect(second).toMatchObject({ progress: [], watched: [], counts: first.counts, incomplete: ['progress', 'watched', 'watchlist', 'favourites', 'dropped'] });
    expect(second.watchlist).toBeUndefined();
    stamp = '2026-03-02T00:00:00.000Z';
    expect((await traktAdapter.pull(account)).watched).toHaveLength(2);
    // Another account (or profile) starts from nothing.
    calls.length = 0;
    traktAdapter.reset?.();
    expect((await traktAdapter.pull(account)).watched).toHaveLength(2);
    expect(calls.length).toBeGreaterThan(1);
  });

  it('finds the id of a position sent in this run before clearing it', async () => {
    routes.push(
      [/sync\/playback\/episodes/, () => ({ body: [{ id: 8, progress: 25, paused_at: '2026-01-03T00:00:00Z', type: 'episode', episode: { season: 1, number: 2 }, show: { ids: { imdb: 'tt2' } } }] })],
      [/sync\/playback\/8/, () => ({ status: 204, body: {} })],
    );
    const op = { op: 'clear-resume' as const, key: 'tt2:1:2', metaId: 'tt2', type: 'series' as const, season: 1, episode: 2, at: 1 };
    await expect(traktAdapter.push(account, op, history)).resolves.toBe('synced');
    expect(calls.map((c) => `${c.method} ${c.url.replace(/^https:\/\/[^/]+/, '')}`)).toEqual(['GET /sync/playback/episodes', 'DELETE /sync/playback/8']);
    // Nothing paused for it on Trakt: nothing to clear.
    calls.length = 0;
    await expect(traktAdapter.push(account, { ...op, key: 'tt2:1:9', episode: 9 }, history)).resolves.toBe('skip');
  });

  it('does not take a pull that was missing a part for a whole one', async () => {
    routes.push([/last_activities/, () => ({ body: { all: 'same' } })], [/watchlist\/shows/, () => ({ status: 404, body: {} })], [/watched\/shows/, () => ({ body: [show(1)] })], [/watched\/movies/, () => ({ body: [] })], ...rest());
    expect((await traktAdapter.pull(account)).incomplete).toEqual(['watchlist']);
    expect((await traktAdapter.pull(account)).watched).toHaveLength(1);
  });
});

describe('a bad answer is not an empty history', () => {
  const account = { provider: 'trakt' as const, accessToken: 'tok' };
  const ok = (): [RegExp, () => { body: unknown }][] => [
    [/playback\/movies/, () => ({ body: [] })],
    [/playback\/episodes/, () => ({ body: [] })],
    [/watched\/movies/, () => ({ body: [] })],
    [/watched\/shows/, () => ({ body: [] })],
    [/watchlist\/movies/, () => ({ body: [] })],
    [/watchlist\/shows/, () => ({ body: [] })],
    [/favorites\/(movies|shows)/, () => ({ body: [] })],
    [/hidden\/dropped/, () => ({ body: [] })],
  ];

  it('fails the pull when a list comes back as something else', async () => {
    // A gateway's HTML page with a 200, and an error object where a list belongs.
    routes.push([/watched\/shows/, () => ({ body: '<html>Service unavailable</html>' })], ...ok());
    await expect(traktAdapter.pull(account)).rejects.toMatchObject({ kind: 'retry' });
    routes.length = 0;
    routes.push([/watched\/movies/, () => ({ body: { error: 'try later' } })], ...ok());
    await expect(traktAdapter.pull(account)).rejects.toMatchObject({ kind: 'retry' });
  });

  it('syncs history without the watchlist when only that fails, and says so', async () => {
    routes.push([/watchlist\/shows/, () => ({ status: 404, body: {} })], ...ok());
    const r = await traktAdapter.pull(account);
    expect(r.watchlist).toBeUndefined();
    expect(r.incomplete).toEqual(['watchlist']);
    routes.length = 0;
    routes.push(...ok());
    const whole = await traktAdapter.pull(account);
    expect(whole.watchlist).toEqual([]);
    expect(whole.incomplete).toEqual([]);
  });
});

describe('PublicMetaDB', () => {
  const account = { provider: 'pmdb' as const, apiKey: 'pm-key' };
  const resume = { id: 'r1', tmdb_id: 693, media_type: 'tv', season: 3, episode: 15, position_ms: 600000, runtime_ms: 3000000, updated: '2026-01-01T00:00:00Z' };
  const seen = (season: number, episode: number) => ({ tmdb_id: 693, media_type: 'tv', season, episode, watched_at: '2025-12-01T00:00:00Z' });
  const mappings: [RegExp, () => { status?: number; body: unknown }][] = [
    [/mappings\?tmdb_id=693/, () => ({ body: { imdb_id: 'tt0903747' } })],
    [/mappings/, () => ({ status: 404, body: {} })],
  ];

  it('reads every page, under IMDb ids where they map, and keeps the TMDB id', async () => {
    routes.push(
      ...mappings,
      [/\/resume\?/, () => ({ body: { items: [resume], total: 1, totalPages: 1 } })],
      [/\/watched\?page=1/, () => ({ body: { items: [seen(3, 13), seen(3, 14)], total: 3, perPage: 2 } })],
      [/\/watched\?page=2/, () => ({ body: { items: [seen(3, 12)], total: 3, perPage: 2 } })],
      [/\/lists\/L\/items/, () => ({ body: { items: [{ tmdb_id: 5, media_type: 'movie', title: 'Film' }] } })],
      [/\/lists\?/, () => ({ body: { lists: [{ id: 'L', type: 'watchlist' }] } })],
      [/\/dropped\?/, () => ({ body: { items: [], total: 0, totalPages: 1 } })],
    );
    const r = await pmdbAdapter.pull(account);
    expect(r.progress).toEqual([expect.objectContaining({ key: 'tt0903747:3:15', metaId: 'tt0903747', tmdbId: 693, positionS: 600, durationS: 3000 })]);
    expect(r.watched.map((w) => w.key).sort()).toEqual(['tt0903747:3:12', 'tt0903747:3:13', 'tt0903747:3:14']);
    // No IMDb id for this one (yet): it stays under its TMDB id, with the type it has there.
    expect(r.watchlist).toEqual([expect.objectContaining({ metaId: 'tmdb:5', type: 'movie', tmdbId: 5 })]);
    expect(r.incomplete).toEqual([]);
  });

  it('fails the pull on a body that is not a page, instead of reading it as empty', async () => {
    routes.push(...mappings, [/\/resume\?/, () => ({ body: { items: [resume] } })], [/\/watched\?/, () => ({ body: '<html>Bad gateway</html>' })]);
    await expect(pmdbAdapter.pull(account)).rejects.toMatchObject({ kind: 'retry' });
  });

  it('marks a list incomplete when fewer items arrive than it counts, or the watchlist cannot be read', async () => {
    routes.push(
      ...mappings,
      [/\/resume\?/, () => ({ body: { items: [resume], total: 1 } })],
      [/\/watched\?page=1/, () => ({ body: { items: [seen(3, 13)], total: 40, totalPages: 1 } })],
      [/\/lists\?/, () => ({ status: 404, body: {} })],
      [/\/dropped\?/, () => ({ body: { items: [], total: 0, totalPages: 1 } })],
    );
    const r = await pmdbAdapter.pull(account);
    expect(r.incomplete).toEqual(['watched', 'watchlist']);
    expect(r.watchlist).toBeUndefined();
  });

  it('keeps a change whose title has no TMDB id yet, and skips what can never have one', async () => {
    routes.push([/mappings/, () => ({ status: 404, body: {} })]);
    const entry = (metaId: string) => ({ key: metaId, metaId, type: 'movie' as const, positionS: 10, durationS: 100, updatedAt: 1 });
    const h = { progress: { tt0000001: entry('tt0000001'), 'srv:a:b': entry('srv:a:b') }, watched: {} };
    await expect(pmdbAdapter.push(account, { op: 'resume', key: 'tt0000001', at: 1 }, h)).resolves.toBe('unmapped');
    await expect(pmdbAdapter.push(account, { op: 'resume', key: 'srv:a:b', at: 1 }, h)).resolves.toBe('skip');
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });
});

describe('Simkl', () => {
  const account = { provider: 'simkl' as const, accessToken: 'tok' };

  it('reads completed titles, watched episodes and plan-to-watch', async () => {
    routes.push(
      [
        /all-items/,
        () => ({
          body: {
            movies: [
              { status: 'completed', last_watched_at: '2025-01-01T00:00:00Z', movie: { ids: { imdb: 'tt5' } } },
              { status: 'plantowatch', movie: { title: 'Later', ids: { tmdb: 42 } } },
            ],
            shows: [{ status: 'watching', show: { ids: { imdb: 'tt6' } }, seasons: [{ number: 2, episodes: [{ number: 3, watched_at: '2025-02-01T00:00:00Z' }] }] }],
          },
        }),
      ],
      [/sync\/playback/, () => ({ body: [] })],
    );
    const r = await simklAdapter.pull(account);
    expect(r.watched.map((w) => w.key).sort()).toEqual(['tt5', 'tt6:2:3']);
    expect(r.watchlist).toEqual([expect.objectContaining({ metaId: 'tmdb:42', type: 'movie' })]);
    // The app id rides on every request.
    expect(calls[0].url).toContain('client_id=simkl-id');
  });

  it('asks for the episodes of finished shows too, which Simkl leaves out unless told', async () => {
    routes.push(
      [
        /all-items/,
        (req) => ({
          // Without the parameter a completed show comes with a count and no episodes.
          body: {
            shows: [
              {
                status: 'completed',
                last_watched_at: '2025-03-01T00:00:00Z',
                show: { ids: { imdb: 'tt7' } },
                ...(req.url.includes('include_all_episodes=yes') ? { seasons: [{ number: 1, episodes: [{ number: 1, watched_at: '2025-02-01T00:00:00Z' }, { number: 2, watched_at: null }] }] } : {}),
              },
            ],
          },
        }),
      ],
      [/sync\/playback/, () => ({ body: [] })],
    );
    const r = await simklAdapter.pull(account);
    expect(r.watched.map((w) => w.key).sort()).toEqual(['tt7:1:1', 'tt7:1:2']);
    // An episode marked without a date of its own takes the show's.
    expect(r.watched.find((w) => w.key === 'tt7:1:2')!.at).toBe(Date.parse('2025-03-01T00:00:00Z'));
    expect(r.incomplete).toEqual([]);
  });

  it('falls back to the recorded episodes when the account is too large, and then removes nothing', async () => {
    routes.push(
      [/all-items.*include_all_episodes=yes/, () => ({ status: 400, body: { error: 'max_items' } })],
      [/all-items/, () => ({ body: { shows: [{ status: 'watching', show: { ids: { imdb: 'tt6' } }, seasons: [{ number: 1, episodes: [{ number: 1, watched_at: '2025-02-01T00:00:00Z' }] }] }] } })],
      [/sync\/playback/, () => ({ body: [] })],
    );
    const r = await simklAdapter.pull(account);
    expect(r.watched.map((w) => w.key)).toEqual(['tt6:1:1']);
    expect(r.incomplete).toEqual(['watched']);
    expect(calls.filter((c) => c.url.includes('all-items')).map((c) => /include_all_episodes=(\w+)/.exec(c.url)?.[1])).toEqual(['yes', 'original']);
  });

  it('reads the library again only when Simkl says something changed', async () => {
    let stamp = '2026-03-01T00:00:00Z';
    routes.push([/sync\/activities/, () => ({ body: { all: stamp } })], [/all-items/, () => ({ body: { movies: [{ status: 'completed', last_watched_at: '2025-01-01T00:00:00Z', movie: { ids: { imdb: 'tt5' } } }] } })], [/sync\/playback/, () => ({ body: [] })]);
    const first = await simklAdapter.pull(account);
    expect(first.watched).toHaveLength(1);
    calls.length = 0;
    const second = await simklAdapter.pull(account);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('/sync/activities');
    expect(second).toMatchObject({ progress: [], watched: [], incomplete: ['progress', 'watched', 'watchlist', 'dropped'] });
    stamp = '2026-03-02T00:00:00Z';
    expect((await simklAdapter.pull(account)).watched).toHaveLength(1);
  });

  it('names the list on the item when adding to Plan to Watch', async () => {
    routes.push([/add-to-list/, () => ({ status: 201, body: {} })]);
    await simklAdapter.watchlistAdd!(account, { metaId: 'tt9', type: 'series' });
    expect(calls[0].body).toEqual({ shows: [{ to: 'plantowatch', ids: { imdb: 'tt9' } }] });
  });

  it('does not take a watched title off the list, since Simkl would delete its history with it', async () => {
    routes.push([/history\/remove/, () => ({ body: {} })]);
    const mark = { key: 'tt9:1:1', metaId: 'tt9', type: 'series' as const, season: 1, episode: 1, at: 1 };
    await expect(simklAdapter.watchlistRemove!(account, { metaId: 'tt9', type: 'series' }, { progress: {}, watched: { 'tt9:1:1': mark } })).resolves.toBe('skip');
    expect(calls).toHaveLength(0);
    // Nothing watched: the title is only on Plan to Watch, and removing it there is all that happens.
    await simklAdapter.watchlistRemove!(account, { metaId: 'tt8', type: 'movie' }, { progress: {}, watched: { 'tt9:1:1': mark } });
    expect(calls.map((c) => c.body)).toEqual([{ movies: [{ ids: { imdb: 'tt8' } }] }]);
  });
});

describe('MDBList', () => {
  const account = { provider: 'mdblist' as const, apiKey: 'k' };

  it('pages through watched history and nests episodes in the show', async () => {
    let page = 0;
    routes.push(
      [
        /sync\/watched\?/,
        () =>
          page++ === 0
            ? { body: { movies: [{ last_watched_at: '2025-01-01T00:00:00Z', movie: { ids: { imdb: 'tt7' } } }], episodes: [], pagination: { has_more: true } } }
            : { body: { movies: [], episodes: [{ watched_at: '2025-01-02T00:00:00Z', episode: { season: 1, number: 4 }, show: { ids: { imdb: 'tt8' } } }], pagination: { has_more: false } } },
      ],
      [/sync\/playback/, () => ({ body: [] })],
      [/watchlist\/items/, () => ({ body: { movies: [{ title: 'X', ids: { imdb: 'tt9' }, mediatype: 'movie' }], shows: [] } })],
      [/scrobble\/pause/, () => ({ body: {} })],
    );
    const r = await mdblistAdapter.pull(account);
    expect(r.watched.map((w) => w.key).sort()).toEqual(['tt7', 'tt8:1:4']);
    expect(r.watchlist?.[0]).toEqual(expect.objectContaining({ metaId: 'tt9', type: 'movie' }));
    expect(calls.every((c) => c.url.includes('apikey=k'))).toBe(true);

    const h = { ...history, progress: { 'tt8:1:5': { key: 'tt8:1:5', metaId: 'tt8', type: 'series' as const, season: 1, episode: 5, positionS: 300, durationS: 1200, updatedAt: 1 } } };
    await mdblistAdapter.push(account, { op: 'resume', key: 'tt8:1:5' } as never, h);
    const body = calls.find((c) => c.url.includes('scrobble/pause'))!.body;
    expect(body).toEqual({ show: { ids: { imdb: 'tt8' }, season: { number: 1, episode: { number: 5 } } }, progress: 25 });
  });

  it('goes on a whole page at a time, and does not take an unwatched record for a watched one', async () => {
    const offsets: number[] = [];
    routes.push(
      [
        /sync\/watched\?/,
        (req) => {
          const offset = Number(/offset=(\d+)/.exec(req.url)![1]);
          offsets.push(offset);
          // Movies run out on the first page; the episodes go on to a second.
          return offset === 0
            ? { body: { movies: [{ last_watched_at: '2025-01-01T00:00:00Z', movie: { ids: { imdb: 'tt7' } } }, { last_watched_at: null, movie: { ids: { imdb: 'tt70' } } }], episodes: [{ last_watched_at: '2025-01-02T00:00:00Z', episode: { season: 1, number: 1 }, show: { ids: { imdb: 'tt8' } } }], pagination: { offset: 0, limit: 5000, has_more: true } } }
            : { body: { movies: [], episodes: [{ last_watched_at: '2025-01-03T00:00:00Z', episode: { season: 1, number: 2 }, show: { ids: { imdb: 'tt8' } } }, { last_watched_at: null, episode: { season: 1, number: 3 }, show: { ids: { imdb: 'tt8' } } }], pagination: { offset, limit: 5000, has_more: false } } };
        },
      ],
      [/sync\/playback/, () => ({ body: [] })],
      [/watchlist\/items/, () => ({ body: { movies: [], shows: [] } })],
    );
    const r = await mdblistAdapter.pull(account);
    expect(offsets).toEqual([0, 5000]);
    expect(r.watched.map((w) => w.key).sort()).toEqual(['tt7', 'tt8:1:1', 'tt8:1:2']);
  });

  it('removes nothing from the watchlist when MDBList says the list goes on', async () => {
    routes.push([/sync\/watched\?/, () => ({ body: { movies: [], episodes: [] } })], [/sync\/playback/, () => ({ body: [] })], [/watchlist\/items/, () => ({ body: { movies: [{ title: 'X', imdb_id: 'tt9', mediatype: 'movie' }], shows: [], pagination: { has_more: true } } })], [/sync\/dropped/, () => ({ body: { shows: [] } })]);
    const r = await mdblistAdapter.pull(account);
    expect(r.watchlist).toHaveLength(1);
    expect(r.incomplete).toEqual(['watchlist']);
  });

  it('clears a paused position by naming the title when it has no id for it yet', async () => {
    routes.push([/scrobble\/clear/, () => ({ body: {} })]);
    const op = { op: 'clear-resume' as const, key: 'tt8:1:5', metaId: 'tt8', type: 'series' as const, season: 1, episode: 5, at: 1 };
    await expect(mdblistAdapter.push(account, op, history)).resolves.toBe('synced');
    expect(calls[0].body).toEqual({ show: { ids: { imdb: 'tt8' }, season: { number: 1, episode: { number: 5 } } } });
    // Nothing paused there any more is as good as cleared; a request that did not get through is not.
    routes.length = 0;
    routes.push([/scrobble\/clear/, () => ({ status: 404, body: {} })]);
    await expect(mdblistAdapter.push(account, op, history)).resolves.toBe('synced');
  });

  it('reports a refused key as a sign-in problem', async () => {
    routes.push([/./, () => ({ status: 401, body: {} })]);
    await expect(mdblistAdapter.pull(account)).rejects.toMatchObject({ kind: 'unauthorized' });
  });
});
