// The rows end to end, against a made-up TMDB: a history goes in, the board comes out, and
// every request is counted.

import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const stored = new Map<string, unknown>();

vi.mock('../lib/native', () => ({
  NetworkError: class extends Error {},
  nativeFetch: vi.fn(async () => {
    throw new Error('no network in tests');
  }),
  docs: {
    read: vi.fn(async (name: string) => structuredClone(stored.get(name) ?? null)),
    write: vi.fn(async (name: string, value: unknown) => void stored.set(name, structuredClone(value))),
    remove: vi.fn(async (name: string) => void stored.delete(name)),
  },
  secrets: { read: vi.fn(async () => null), write: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) },
  debouncedWriter: () => ({ save: () => undefined, flush: async () => undefined }),
}));
vi.mock('../ui/toast', () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }));
// The language titles are asked for in (meta/tmdb): English unless a test sets another.
const language = vi.hoisted(() => ({ now: 'en-US' }));
vi.mock('../meta/tmdb', () => ({ tmdb: vi.fn(), hasTmdb: () => true, findByImdb: vi.fn(), externalIds: vi.fn(), DEFAULT_TMDB_LANGUAGE: 'en-US', tmdbLanguage: () => language.now }));
vi.mock('../tracking/idmap', () => ({
  canonicalNow: (id: string) => id,
  onIdMapChange: () => () => undefined,
  rememberMapping: vi.fn(),
  // The id map knows nothing here, so every lookup goes to TMDB's /find (findByImdb).
  tmdbFor: vi.fn(async () => null),
  loadIdMap: async () => undefined,
}));

const { tmdb, findByImdb } = await import('../meta/tmdb');
const { useHistory } = await import('../state/history');
const { useHomeLayout } = await import('../state/homeLayout');
const { useProfiles } = await import('../state/profiles');
const { flushCache } = await import('./cache');
const { useSettings, DEFAULT_SETTINGS } = await import('../state/settings');
const { FACTS_FIRST, FACTS_PER_VISIT, LEAD_FILMS, resetRecs, ROW_LIMIT_MAX, SERIES_LOOKUPS_PER_VISIT, TASTE_TTL, useRecs } = await import('./engine');
const { candidateKey } = await import('./rank');
const { recipeFor, SMART, SMART_KEYS } = await import('./recipes');
type WatchedEntry = import('../state/history').WatchedEntry;
type LibraryItem = import('../state/history').LibraryItem;
type BoardRow = import('./engine').BoardRow;

const ask = vi.mocked(tmdb);
const find = vi.mocked(findByImdb);

const DAY = 24 * 3600 * 1000;
const NOW = new Date(2026, 10, 25, 12).getTime();
/** The rows the engine works out (the watchlist row and Worth a rewatch read the history themselves). */
const ROWS = SMART_KEYS.filter((k) => recipeFor(k));
/**
 * The rows that have nothing to show for the history these tests use: no streaming service is
 * chosen, and the made-up TMDB gives its titles no keywords to match a title of the other type by.
 */
const ABSENT: string[] = [SMART.servicesNew, SMART.servicesPopular, SMART.crossMovies, SMART.crossShows];

// ---------- A made-up TMDB ----------

type Raw = Record<string, unknown>;
const raw = (id: number, kind: 'movie' | 'tv'): Raw => ({ id, media_type: kind, [kind === 'movie' ? 'title' : 'name']: `${kind} ${id}`, poster_path: `/${id}.jpg`, backdrop_path: `/${id}-wide.jpg`, vote_average: 7.5, vote_count: 800, popularity: 40, genre_ids: [18] });
const list = (kind: 'movie' | 'tv', from: number, count = 20) => Array.from({ length: count }, (_, i) => raw(from + i, kind));
const SEED_GENRES: Record<string, { id: number; name: string }[]> = { movie: [{ id: 878, name: 'Science Fiction' }], tv: [{ id: 80, name: 'Crime' }] };
/** Films 13, 1101 and 1102 are horror comedies: with the science fiction films and the crime shows, three kinds of title. */
const HORROR_COMEDY = [{ id: 27, name: 'Horror' }, { id: 35, name: 'Comedy' }];
const HORROR_COMEDIES = new Set([13, 1101, 1102]);
/** Film 12 is the first of a series of three; its sequels are also what it recommends first. */
const SERIES = { id: 500, name: 'Night Collection', parts: [12, 1201, 1202] };
/** Films 31–35 are one series, for the history that watched four of them in a week. */
const SAGA = { id: 600, name: 'Saga Collection', parts: [31, 32, 33, 34, 35] };
/** Ada Vale directed films 11 and 12, and ten more. */
const DIRECTOR = { id: 700, name: 'Ada Vale', films: new Set([11, 12]) };
/** Show 21 began its second season three weeks ago; show 22 has one season. */
const SEASONS: Record<number, { season_number: number; air_date: string; episode_count: number }[]> = {
  21: [{ season_number: 1, air_date: '2025-03-01', episode_count: 8 }, { season_number: 2, air_date: '2026-11-04', episode_count: 8 }],
  22: [{ season_number: 1, air_date: '2026-06-01', episode_count: 10 }],
};

/** Requests that get no answer, and discover queries that find next to nothing. */
let fails: (path: string) => boolean = () => false;
let thin: (params: Record<string, string>) => boolean = () => false;
/** Every discover query has titles of its own, so rows only overlap where the test makes them. */
const discoverBase = new Map<string, number>();

async function answer(path: string, params: Record<string, string> = {}): Promise<unknown> {
  if (fails(path)) throw new Error('HTTP 503');
  let m: RegExpExecArray | null;
  if ((m = /^\/(movie|tv)\/(\d+)$/.exec(path))) {
    const kind = m[1] as 'movie' | 'tv';
    const id = Number(m[2]);
    const series = kind === 'movie' ? [SERIES, SAGA].find((s) => s.parts.includes(id)) : undefined;
    // Seed 11 recommends titles 1100–1119 and is similar to 1150–1169.
    return {
      ...raw(id, kind),
      [kind === 'movie' ? 'title' : 'name']: `Seed ${id}`,
      original_language: 'en',
      genres: kind === 'movie' && HORROR_COMEDIES.has(id) ? HORROR_COMEDY : SEED_GENRES[kind],
      ...(series ? { belongs_to_collection: { id: series.id, name: series.name } } : {}),
      credits: { cast: [{ id: 8000 + id, name: `Lead of ${id}`, order: 0 }], crew: kind === 'movie' && DIRECTOR.films.has(id) ? [{ id: DIRECTOR.id, name: DIRECTOR.name, job: 'Director' }] : [] },
      ...(kind === 'tv' && SEASONS[id] ? { seasons: SEASONS[id] } : {}),
      recommendations: { results: list(kind, id * 100) },
      similar: { results: list(kind, id * 100 + 50) },
    };
  }
  if ((m = /^\/collection\/(\d+)$/.exec(path))) {
    const series = [SERIES, SAGA].find((s) => s.id === Number(m![1]))!;
    return { parts: series.parts.map((id, i) => ({ ...raw(id, 'movie'), release_date: `20${10 + i}-05-01` })) };
  }
  if ((m = /^\/person\/(\d+)\/combined_credits$/.exec(path))) {
    return { cast: [], crew: list('movie', 7000, 10).map((r) => ({ ...r, job: 'Director' })) };
  }
  if ((m = /^\/trending\/(all|movie|tv)\/week$/.exec(path))) {
    const page = Number(params.page ?? 1);
    // The week's films are 9000…, its shows 9500…; "all" has ten of each a page.
    if (m[1] === 'all') return { results: [...list('movie', 9000 + (page - 1) * 10, 10), ...list('tv', 9500 + (page - 1) * 10, 10)] };
    return { results: list(m[1] as 'movie' | 'tv', (m[1] === 'movie' ? 9000 : 9500) + (page - 1) * 20) };
  }
  if ((m = /^\/discover\/(movie|tv)$/.exec(path))) {
    const { page, ...rest } = params;
    const name = m[1] + JSON.stringify(Object.entries(rest).sort());
    if (!discoverBase.has(name)) discoverBase.set(name, 20000 + discoverBase.size * 1000);
    return { results: list(m[1] as 'movie' | 'tv', discoverBase.get(name)! + (Number(page ?? 1) - 1) * 20, thin(params) ? 3 : 20) };
  }
  throw new Error(`unexpected request ${path}`);
}

const asked = () => ask.mock.calls.map((c) => c[0] as string);
const askedFor = (prefix: string) => asked().filter((p) => p.startsWith(prefix)).length;
/** The small requests that ask which film series a film belongs to: a film by its number, nothing appended. */
const seriesLookups = () => ask.mock.calls.filter((c) => /^\/movie\/\d+$/.test(c[0] as string) && !(c[1] as Record<string, string> | undefined)?.append_to_response).map((c) => c[0] as string);

// ---------- A history ----------

const film = (id: string, daysAgo: number, tmdbId?: number): WatchedEntry => ({ key: id, metaId: id, type: 'movie', at: NOW - daysAgo * DAY, tmdbId });
const episodes = (id: string, count: number, daysAgo: number, tmdbId?: number): WatchedEntry[] =>
  Array.from({ length: count }, (_, i) => ({ key: `${id}:1:${i + 1}`, metaId: id, type: 'series' as const, season: 1, episode: i + 1, at: NOW - daysAgo * DAY, tmdbId }));

function setHistory(watched: WatchedEntry[], library: LibraryItem[] = []) {
  useHistory.setState({ loaded: true, progress: {}, watched: Object.fromEntries(watched.map((w) => [w.key, w])), library: Object.fromEntries(library.map((l) => [l.metaId, l])), cards: {} });
}

/**
 * Three films and two shows watched lately (the seeds); a film watched long ago that the first
 * seed recommends (movie 1101); another one, known to history by its IMDb id only (movie 1102);
 * and a show on the watchlist that a seed recommends (tv 2101).
 */
const REGULAR: WatchedEntry[] = [film('tt11', 1, 11), film('tt12', 3, 12), film('tt13', 5), ...episodes('tt21', 8, 2, 21), ...episodes('tt22', 5, 10, 22), film('tt91', 400, 1101), film('tt92', 500)];
const WATCHLIST: LibraryItem[] = [{ metaId: 'tmdb:2101', type: 'series', addedAt: NOW - 900 * DAY }];

const board = () => useRecs.getState().board;
const shown = (key: string) => board()[key]?.items.map(candidateKey) ?? [];
const statusOf = (key: string) => board()[key]?.status;
const settled = (rows = ROWS) => vi.waitFor(() => expect(rows.filter((k) => !board()[k] || board()[k].status === 'pending')).toEqual([]));

/** Opens Home: the profile's saved recommendations are read, every row comes near the screen. */
async function openHome() {
  useRecs.getState().bind(new QueryClient());
  await useRecs.getState().load('p1');
  for (const key of ROWS) useRecs.getState().setNear(key, true);
  useRecs.getState().visit();
  await settled();
}

/** ROVE is closed and started again: what is in memory is gone, what was saved is not. */
function restart() {
  flushCache();
  resetRecs();
  ask.mockClear();
  find.mockClear();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  stored.clear();
  discoverBase.clear();
  fails = () => false;
  thin = () => false;
  resetRecs();
  ask.mockReset();
  ask.mockImplementation(answer as typeof tmdb);
  find.mockReset();
  find.mockImplementation(async (imdb: string) => (imdb === 'tt13' ? { id: 13, kind: 'movie' as const } : imdb === 'tt92' ? { id: 1102, kind: 'movie' as const } : null));
  useProfiles.setState({ loaded: true, activeId: 'p1', profiles: [{ id: 'p1', name: 'Me', color: '#fff', createdAt: 0 }] });
  useHomeLayout.setState({ loaded: true, items: SMART_KEYS.map((key, order) => ({ key, enabled: true, order })) });
  setHistory(REGULAR, WATCHLIST);
});

afterEach(() => {
  flushCache();
  vi.useRealTimers();
});

describe('a Home visit', () => {
  it('fills every row, with no title in two rows and nothing the profile has seen', async () => {
    await openHome();
    expect(ROWS.map((k) => `${k}: ${statusOf(k)}`)).toEqual(ROWS.map((k) => `${k}: ${ABSENT.includes(k) ? 'none' : 'ready'}`));

    const all = ROWS.flatMap(shown);
    expect(new Set(all).size).toBe(all.length);

    // Watched (by TMDB number, and by the IMDb id that was looked up), on the watchlist, or a seed itself.
    const recommended = ROWS.filter((k) => k !== SMART.newSeasons).flatMap(shown);
    for (const seen of ['movie:1101', 'movie:1102', 'tv:2101', 'movie:11', 'movie:13', 'tv:21']) expect(recommended).not.toContain(seen);
    // Those titles were there to recommend: their neighbours are shown.
    expect(all).toContain('movie:1100');
    expect(all).toContain('movie:1103');

    // The one row about a title the profile has: its show's new season. Only the show that has one.
    expect(shown(SMART.newSeasons)).toEqual(['tv:21']);
    expect(board()[SMART.newSeasons].items[0].why).toBe('Season 2 is out · since 4 November');
    // The films of a series it started have their own row, and are in no other, though the
    // series' first film recommends them first.
    expect(shown(SMART.franchise)).toEqual(['movie:1201', 'movie:1202']);
    expect(board()[SMART.franchise].items[0].why).toBe('You watched 1 of the 3 Night films');
    // One pick stands alone, with its reason; Top picks shows its next best instead.
    expect(shown(SMART.spotlight)).toHaveLength(1);
    expect(board()[SMART.spotlight].items[0].why).toMatch(/^Because you watched Seed \d+/);
    expect(shown(SMART.topPicks)).toHaveLength(20);
    // A director behind two films it watched has a row of the rest of her films.
    expect(shown(SMART.person)).toEqual(Array.from({ length: 10 }, (_, i) => `movie:${7000 + i}`));
    expect(board()[SMART.person].items[0].why).toBe('Ada Vale directed Seed 11 and Night');
    // Every title on Home says why it is there.
    expect(ROWS.flatMap((k) => board()[k].items).every((c) => !!c.why)).toBe(true);

    // The charts are the charts; Trending has what they do not show.
    expect(shown(SMART.top10Movies)).toEqual(Array.from({ length: 10 }, (_, i) => `movie:${9000 + i}`));
    expect(shown(SMART.top10Shows)).toEqual(Array.from({ length: 10 }, (_, i) => `tv:${9500 + i}`));
    expect(shown(SMART.trending)).toHaveLength(20);
    expect(shown(SMART.trending).every((k) => Number(k.split(':')[1]) % 500 >= 10)).toBe(true);

    for (const key of ROWS) expect(shown(key).length).toBeLessThanOrEqual(recipeFor(key)!.limit);
  });

  it('builds the taste profile from the strongest titles and saves it', async () => {
    await openHome();
    const { taste, because, tmdbOf, facts } = useRecs.getState().doc;
    // Films and shows apart, strongest first; the long-ago films are not seeds.
    expect(taste!.seeds.map((s) => `${s.kind}:${s.id}`)).toEqual(['movie:11', 'movie:12', 'movie:13', 'tv:21', 'tv:22']);
    expect(taste!.seeds.map((s) => s.name)).toEqual(['Seed 11', 'Seed 12', 'Seed 13', 'Seed 21', 'Seed 22']);
    expect(taste!.seeds.find((s) => s.id === 21)!.season).toBe(1);
    // The genres count every watched title that was asked about, not only the seeds.
    expect(taste!.genres.map((g) => `${g.kind}:${g.name}`).sort()).toEqual(['movie:Comedy', 'movie:Horror', 'movie:Science Fiction', 'tv:Crime']);
    expect(taste!.languages).toEqual(['en']);
    // The long-ago films are not seeds, and were asked about all the same (once): with the
    // third seed they make horror comedies a kind of title this profile watches.
    expect(Object.keys(facts).sort()).toEqual(['movie:11', 'movie:1101', 'movie:1102', 'movie:12', 'movie:13', 'tv:21', 'tv:22']);
    expect(taste!.lanes!.map((l) => `${l.kind}:${l.genres.map((g) => g.name).join('+')}`)).toEqual(['movie:Horror+Comedy', 'movie:Science Fiction', 'tv:Crime']);
    expect(taste!.people).toMatchObject([{ id: 700, name: 'Ada Vale', job: 'director', works: ['Seed 11', 'Night'] }]);
    expect(taste!.franchises).toMatchObject([{ id: 500, name: 'Night', watched: [12] }]);
    expect(taste!.norms).toEqual({ movie: { votes: 800, rating: 7.5 } });
    expect(taste!.known).toBe(7);
    // The newest title first, and a show beside the film.
    expect(because!.picks[0]).toMatchObject({ kind: 'movie', id: 11 });
    expect(because!.picks[1].kind).toBe('tv');
    expect(because!.picks).toHaveLength(3);
    // History titles without a TMDB number were looked up once, for good.
    expect(tmdbOf).toEqual({ tt13: 'movie:13', tt92: 'movie:1102' });
    expect(stored.get('recs-p1')).toMatchObject({ taste: { fingerprint: taste!.fingerprint }, because: { picks: because!.picks } });
  });

  it('asks TMDB a bounded number of times cold, and not at all when it comes back', async () => {
    await openHome();
    // One request per seed (five here, fourteen at most) and one, once ever, for each other
    // watched title (two here); four for Trending and the two charts; two for New releases, two
    // pages for each of the three genre rows, one for the acclaimed row, two for Hidden gems; one
    // for the film series, one for the director. And once ever for each film that leads Top picks,
    // which film series it is part of (the first few films of the row, a bounded number a visit).
    const lookups = seriesLookups();
    expect(lookups.length).toBeGreaterThan(0);
    expect(lookups.length).toBeLessThanOrEqual(SERIES_LOOKUPS_PER_VISIT);
    expect(new Set(lookups).size).toBe(lookups.length);
    expect(askedFor('/movie/') + askedFor('/tv/') - lookups.length).toBe(7);
    expect(askedFor('/trending/')).toBe(4);
    expect(askedFor('/discover/')).toBe(11);
    expect(askedFor('/collection/')).toBe(1);
    expect(askedFor('/person/')).toBe(1);
    expect(ask).toHaveBeenCalledTimes(24 + lookups.length);
    const before = ROWS.map(shown);

    // Looking at Home again later in the same session.
    ask.mockClear();
    vi.setSystemTime(NOW + 10 * 60 * 1000);
    for (const key of ROWS) useRecs.getState().setNear(key, false);
    for (const key of ROWS) useRecs.getState().setNear(key, true);
    useRecs.getState().visit();
    await settled();
    expect(ask).not.toHaveBeenCalled();
    expect(ROWS.map(shown)).toEqual(before);

    // Starting ROVE again an hour later: the saved profile and the saved answers are still good.
    restart();
    vi.setSystemTime(NOW + 3600 * 1000);
    await openHome();
    expect(ask).not.toHaveBeenCalled();
    expect(find).not.toHaveBeenCalled();
    expect(ROWS.map(shown)).toEqual(before);
  });

  it('asks again only for what has gone stale', async () => {
    await openHome();
    restart();
    vi.setSystemTime(NOW + TASTE_TTL + 3600 * 1000);
    await openHome();
    // Seven hours on: trending is asked for again; seeds (a day) and discover (half a day) are not.
    expect(asked().every((p) => p.startsWith('/trending/'))).toBe(true);
    expect(ask).toHaveBeenCalledTimes(4);
  });

  it('loads only the rows near the screen, and the rows above them', async () => {
    useRecs.getState().bind(new QueryClient());
    await useRecs.getState().load('p1');
    useRecs.getState().setNear(SMART.topPicks, true);
    useRecs.getState().visit();
    await settled([SMART.topPicks]);
    expect(askedFor('/discover/')).toBe(0);
    // The charts are asked for with the first row: what they show is kept out of it. So are the
    // rows that claim their titles (the film series; the others read the seeds).
    expect(askedFor('/trending/')).toBe(2);
    expect(askedFor('/collection/')).toBe(1);
    expect(askedFor('/person/')).toBe(0);
    expect(statusOf(SMART.hiddenGems)).toBe('pending');
    expect(statusOf(SMART.spotlight)).toBe('ready');

    // New releases comes near: the first genre row and the "Because" rows above it choose first, so they load too.
    useRecs.getState().setNear(SMART.newReleases, true);
    await settled([SMART.genre1, SMART.because2, SMART.newReleases]);
    expect(askedFor('/discover/')).toBe(4);
    // What is further down is not asked for yet.
    expect(askedFor('/trending/')).toBe(2);
    expect(askedFor('/person/')).toBe(0);
    expect(statusOf(SMART.genre2)).toBe('pending');
    expect(statusOf(SMART.trending)).toBe('pending');
  });

  it('publishes the rows once the answers are in, not once per answer, and keeps a row’s titles while its new ones load', async () => {
    const published: string[][] = [];
    const stop = useRecs.subscribe((s, prev) => {
      if (s.board !== prev.board && s.board[SMART.topPicks]?.status === 'ready') published.push(s.board[SMART.topPicks].items.map(candidateKey));
    });
    await openHome();
    // Top picks reads five seeds: it was drawn once, with all five counted, not five times over.
    const lists = () => new Set(published.map((p) => p.join(','))).size;
    expect(lists()).toBe(1);

    // The next day every answer is stale and is asked for again; the seeds answer one by one.
    restart();
    published.length = 0;
    vi.setSystemTime(NOW + DAY + 3600 * 1000);
    const waiting: (() => void)[] = [];
    ask.mockImplementation((async (path: string, params?: Record<string, string>) => {
      if (/^\/(movie|tv)\/\d+$/.test(path)) await new Promise<void>((go) => waiting.push(go));
      return answer(path, params);
    }) as typeof tmdb);
    useRecs.getState().bind(new QueryClient());
    await useRecs.getState().load('p1');
    for (const key of ROWS) useRecs.getState().setNear(key, true);
    useRecs.getState().visit();
    await vi.waitFor(() => expect(waiting.length).toBeGreaterThan(0));
    // Nothing is drawn from yesterday's answers mixed with today's first ones.
    for (const go of waiting.splice(0, 2)) go();
    await new Promise((r) => setTimeout(r, 20));
    expect(lists()).toBe(0);
    while (useRecs.getState().board[SMART.topPicks]?.status !== 'ready') {
      for (const go of waiting.splice(0)) go();
      await new Promise((r) => setTimeout(r, 5));
    }
    await settled();
    expect(lists()).toBe(1);
    stop();
  });

  it('holds as many titles per row as the row length set for Home, within what the lists are good for', async () => {
    await openHome();
    expect(shown(SMART.because1)).toHaveLength(20);
    // Thirty or fifty: a row of posters holds up to thirty; the chart, the pick and the wide rows keep their own number.
    useHomeLayout.setState({ rowLength: 50 });
    expect(shown(SMART.because1)).toHaveLength(ROW_LIMIT_MAX);
    expect(shown(SMART.topPicks)).toHaveLength(ROW_LIMIT_MAX);
    expect(shown(SMART.top10Movies)).toHaveLength(10);
    expect(shown(SMART.spotlight)).toHaveLength(1);
    expect(shown(SMART.acclaimed).length).toBeLessThanOrEqual(recipeFor(SMART.acclaimed)!.limit);
    const all = ROWS.flatMap(shown);
    expect(new Set(all).size).toBe(all.length);
    // Ten: the row draws ten at first and the rest as it is scrolled, so twenty are still held.
    useHomeLayout.setState({ rowLength: 10 });
    expect(shown(SMART.because1)).toHaveLength(20);
  });

  it('gives a film series one seed, and the places it frees to other films', async () => {
    // Four films of one series in four days, then the usual films.
    setHistory([film('tt31', 0, 31), film('tt32', 1, 32), film('tt33', 2, 33), film('tt34', 3, 34), ...REGULAR], WATCHLIST);
    await openHome();
    const { taste } = useRecs.getState().doc;
    // One of the series; then the horror comedy before a third science fiction film (a sort of
    // title gets two seeds before any other sort has had its say).
    expect(taste!.seeds.filter((s) => s.kind === 'movie').map((s) => s.id)).toEqual([31, 11, 13, 12]);
    expect(taste!.franchises!.map((f) => `${f.name}: ${f.watched.length}`)).toEqual(['Saga: 4', 'Night: 1']);
    // One "Because you watched" row for the series at most, not three.
    expect(useRecs.getState().doc.because!.picks.filter((p) => [31, 32, 33, 34].includes(p.id))).toHaveLength(1);
    // The film it has not seen leads the series row.
    expect(shown(SMART.franchise)[0]).toBe('movie:35');
    expect(board()[SMART.franchise].items[0].why).toBe('You watched 4 of the 5 Saga films');
    // Each of the series' films was asked about once, and the three that are not seeds only for their facts.
    expect(asked().filter((p) => /^\/movie\/3[1-4]$/.test(p))).toHaveLength(4);

    // Next time the seeds are known to be right at once: nothing is asked.
    restart();
    vi.setSystemTime(NOW + 3600 * 1000);
    await openHome();
    expect(ask).not.toHaveBeenCalled();
  });

  it('learns about the rest of a long history a few titles per visit, each once', async () => {
    // Forty-five films watched long ago: too old to be seeds, all part of what the profile likes.
    const old = Array.from({ length: 45 }, (_, i) => film(`tt4${String(i).padStart(2, '0')}`, 300 + i, 4000 + i));
    setHistory([...REGULAR, ...old], WATCHLIST);
    await openHome();
    const known = () => Object.keys(useRecs.getState().doc.facts).length;
    // The first profile is made from the seeds and the twenty strongest other titles.
    expect(known()).toBe(5 + FACTS_FIRST);
    expect(useRecs.getState().doc.taste!.known).toBe(5 + FACTS_FIRST);

    // Later visits ask about ten more each, until the history is covered. The rows on screen stay as they are.
    const before = ROWS.map(shown);
    ask.mockClear();
    vi.setSystemTime(NOW + 10 * 60 * 1000);
    useRecs.getState().visit();
    await vi.waitFor(() => expect(known()).toBe(5 + FACTS_FIRST + FACTS_PER_VISIT));
    expect(ask).toHaveBeenCalledTimes(FACTS_PER_VISIT);
    expect(ROWS.map(shown)).toEqual(before);
    // Forty-seven titles besides the seeds: two more visits cover them.
    for (const minutes of [20, 30]) {
      vi.setSystemTime(NOW + minutes * 60 * 1000);
      useRecs.getState().visit();
      await vi.waitFor(() => expect(known()).toBe(Math.min(52, 5 + FACTS_FIRST + FACTS_PER_VISIT * (minutes / 10))));
    }
    expect(known()).toBe(52);
    ask.mockClear();
    vi.setSystemTime(NOW + 40 * 60 * 1000);
    useRecs.getState().visit();
    await new Promise((r) => setTimeout(r, 20));
    expect(ask).not.toHaveBeenCalled();

    // What was learned joins the profile at the next start, with nothing to ask for.
    restart();
    vi.setSystemTime(NOW + 3600 * 1000);
    await openHome();
    expect(useRecs.getState().doc.taste!.known).toBe(52);
    // No title is asked about again. (The fuller profile orders Top picks a little differently:
    // a film new to its head is asked, once, which film series it is part of.)
    const about = ask.mock.calls.filter((c) => /^\/(movie|tv)\/\d+$/.test(c[0] as string) && !!(c[1] as Record<string, string> | undefined)?.append_to_response);
    expect(about).toEqual([]);
    expect(seriesLookups().length).toBeLessThanOrEqual(LEAD_FILMS);
  });
});

describe('the banner', () => {
  const hero = () => useRecs.getState().hero;

  it('is made for the profile once a day: its show’s new season first, then picks, new releases and what is trending, each with a reason', async () => {
    useRecs.getState().bind(new QueryClient());
    await useRecs.getState().load('p1');
    useRecs.getState().wantHero(true);
    useRecs.getState().visit();
    await vi.waitFor(() => expect(hero().length).toBeGreaterThan(0));
    expect(hero()).toHaveLength(7);
    expect(hero()[0]).toMatchObject({ kind: 'tv', id: 21, why: 'Season 2 is out · since 4 November' });
    expect(hero().every((c) => !!c.why && !!c.backdrop)).toBe(true);
    expect(hero().map((c) => c.why).some((w) => w!.startsWith('Because you watched'))).toBe(true);
    // Nothing the profile has seen, but for the show with the new season.
    expect(hero().slice(1).map(candidateKey)).not.toContain('movie:11');
    // It read what the rows read: the seeds, trending and new releases, and nothing else.
    expect(askedFor('/trending/')).toBeLessThanOrEqual(4);
    expect(askedFor('/discover/')).toBe(2);

    // The same titles on every look that day, and after a restart, with nothing asked for them.
    const today = hero().map(candidateKey);
    restart();
    vi.setSystemTime(NOW + 3600 * 1000);
    await useRecs.getState().load('p1');
    useRecs.getState().wantHero(true);
    expect(hero().map(candidateKey)).toEqual(today);
    expect(ask).not.toHaveBeenCalled();

    // A title dismissed leaves it at once.
    const gone = hero()[2];
    useRecs.getState().hide(gone);
    expect(hero().map(candidateKey)).toEqual(today.filter((k) => k !== candidateKey(gone)));

    // Tomorrow it is chosen again; until it has been, yesterday's stays on show.
    restart();
    vi.setSystemTime(NOW + DAY + 3600 * 1000);
    useRecs.getState().bind(new QueryClient());
    await useRecs.getState().load('p1');
    useRecs.getState().wantHero(true);
    expect(hero().length).toBeGreaterThanOrEqual(3);
    useRecs.getState().visit();
    await vi.waitFor(() => expect(useRecs.getState().doc.hero!.items.map(candidateKey)).not.toEqual(today.filter((k) => k !== candidateKey(gone))));
    expect(hero()[0]).toMatchObject({ kind: 'tv', id: 21 });
  });

  it('can be asked for in two places (the banner’s first source and its second), and is given up only when both let go', async () => {
    useRecs.getState().bind(new QueryClient());
    await useRecs.getState().load('p1');
    useRecs.getState().wantHero(true);
    useRecs.getState().wantHero(true);
    useRecs.getState().visit();
    await vi.waitFor(() => expect(hero().length).toBeGreaterThan(0));
    useRecs.getState().wantHero(false);
    expect(hero().length).toBeGreaterThan(0);
    useRecs.getState().wantHero(false);
    expect(hero()).toEqual([]);
    // One let-go too many does not leave it owing one.
    useRecs.getState().wantHero(false);
    useRecs.getState().wantHero(true);
    expect(hero().length).toBeGreaterThan(0);
  });

  it('is left to the rows when it is not wanted', async () => {
    await openHome();
    expect(hero()).toEqual([]);
    expect(useRecs.getState().doc.hero).toBeNull();
  });

  it('is left to the rows when the profile has no history to go on', async () => {
    setHistory([]);
    useRecs.getState().bind(new QueryClient());
    await useRecs.getState().load('p1');
    useRecs.getState().wantHero(true);
    useRecs.getState().visit();
    await vi.waitFor(() => expect(askedFor('/discover/')).toBe(2));
    await new Promise((r) => setTimeout(r, 20));
    expect(hero()).toEqual([]);
  });
});

describe('a new profile', () => {
  it('has the general rows and none of the personal ones', async () => {
    setHistory([]);
    await openHome();
    const by = (status: BoardRow['status']) => ROWS.filter((k) => statusOf(k) === status);
    const general: string[] = [SMART.top10Movies, SMART.newReleases, SMART.top10Shows, SMART.trending];
    expect(by('ready')).toEqual(general);
    expect(by('none')).toEqual(ROWS.filter((k) => !general.includes(k)));
    expect(ask).toHaveBeenCalledTimes(6);
    const discover = ask.mock.calls.filter((c) => (c[0] as string).startsWith('/discover/')).map((c) => c[1] as Record<string, string>);
    expect(discover.some((p) => 'with_genres' in p || 'with_original_language' in p)).toBe(false);
    expect(useRecs.getState().doc.taste).toBeNull();
  });
});

describe('rows that come up short or fail', () => {
  it('shows no row for a recipe that finds fewer than eight titles', async () => {
    thin = (params) => params.sort_by === 'vote_count.desc';
    await openHome();
    // Three films and three shows: six gems are not a row.
    expect(statusOf(SMART.hiddenGems)).toBe('none');
    expect(statusOf(SMART.genre1)).toBe('ready');
  });

  it('says so when TMDB does not answer, holds nothing else up, and loads on "Try again"', async () => {
    fails = (path) => path === '/trending/all/week';
    await openHome();
    expect(statusOf(SMART.trending)).toBe('error');
    expect(statusOf(SMART.newReleases)).toBe('ready');
    expect(statusOf(SMART.top10Movies)).toBe('ready');

    fails = () => false;
    useRecs.getState().retry(SMART.trending);
    await vi.waitFor(() => expect(statusOf(SMART.trending)).toBe('ready'));
    expect(shown(SMART.trending)).toHaveLength(20);
  });

  it('keeps the personal rows away, without a spinner that never ends, when no seed can be read', async () => {
    fails = (path) => /^\/(movie|tv)\//.test(path);
    await openHome();
    expect(useRecs.getState().tasteStatus).toBe('failed');
    expect(statusOf(SMART.topPicks)).toBe('none');
    expect(statusOf(SMART.trending)).toBe('ready');
    expect(useRecs.getState().doc.taste).toBeNull();
  });
});

describe('Not interested', () => {
  it('takes a title out of every row for good, and Undo puts it back', async () => {
    await openHome();
    const row = SMART.because1;
    const before = shown(row);
    const gone = board()[row].items[0];
    useRecs.getState().hide(gone);
    expect(ROWS.flatMap(shown)).not.toContain(candidateKey(gone));
    // The row is still full: its next best moved up.
    expect(shown(row)).toHaveLength(20);
    expect(shown(row).slice(0, 19)).toEqual(before.slice(1));

    // Still out after a restart.
    restart();
    await openHome();
    expect(ROWS.flatMap(shown)).not.toContain(candidateKey(gone));
    expect(useRecs.getState().doc.hidden[candidateKey(gone)]).toMatchObject({ name: gone.name });

    useRecs.getState().unhide(candidateKey(gone));
    expect(shown(row)).toEqual(before);
    expect((stored.get('recs-p1') as { hidden: object }).hidden).toEqual({});
  });
});

describe('"Because you watched"', () => {
  const picks = () => useRecs.getState().doc.because!.picks.map((p) => `${p.kind}:${p.id}`);

  it('keeps its titles all day, and chooses again the next', async () => {
    await openHome();
    const today = picks();
    expect(today[0]).toBe('movie:11');

    // A film is finished in the afternoon: the profile is worked out again, the rows stay.
    setHistory([...REGULAR, film('tt14', 0, 14)], WATCHLIST);
    vi.setSystemTime(NOW + 4 * 3600 * 1000);
    useRecs.getState().visit();
    await vi.waitFor(() => expect(useRecs.getState().doc.taste!.seeds.some((s) => s.id === 14)).toBe(true));
    expect(picks()).toEqual(today);

    // Tomorrow it has the first row.
    vi.setSystemTime(NOW + DAY);
    useRecs.getState().visit();
    await vi.waitFor(() => expect(picks()[0]).toBe('movie:14'));
    expect(picks()).toHaveLength(3);
  });
});

/** Settings as they are saved, with a few changed: what the engine listens to. */
function settings(patch: { language?: string; services?: { id: number; name: string }[] }) {
  const now = useSettings.getState().settings;
  if (patch.language !== undefined) language.now = patch.language;
  useSettings.setState({
    settings: {
      ...now,
      metadata: { ...now.metadata, ...(patch.language !== undefined ? { language: patch.language } : {}) },
      homeRows: { ...now.homeRows, ...(patch.services !== undefined ? { services: patch.services } : {}) },
    },
  });
}

describe('the language titles are asked for in', () => {
  afterEach(() => {
    language.now = 'en-US';
    useSettings.setState({ settings: structuredClone(DEFAULT_SETTINGS) });
  });

  it('is changed: everything is asked for again under the new language, and nothing of the old one stays on show', async () => {
    await openHome();
    const english = ROWS.map(shown);
    const gone = board()[SMART.because1].items[0];
    useRecs.getState().hide(gone);
    expect(useRecs.getState().doc.lang).toBe('en-US');
    const savedBefore = Object.keys((stored.get('recs-p1') as { facts: object }).facts).length;
    expect(savedBefore).toBeGreaterThan(0);

    ask.mockClear();
    settings({ language: 'de-DE' });
    // At once: the profile learned in English is put aside, and its rows wait for the new one.
    expect(useRecs.getState().doc.taste).toBeNull();
    expect(useRecs.getState().doc.hero).toBeNull();
    expect(useRecs.getState().doc.facts).toEqual({});
    expect(statusOf(SMART.topPicks)).toBe('pending');
    await vi.waitFor(() => expect(useRecs.getState().doc.taste?.lang).toBe('de-DE'));
    await settled();
    expect(useRecs.getState().doc.lang).toBe('de-DE');
    expect(ROWS.map((k) => `${k}: ${statusOf(k)}`)).toEqual(ROWS.map((k) => `${k}: ${ABSENT.includes(k) ? 'none' : 'ready'}`));
    // The lists were asked for again (the made-up TMDB answers the same in every language, so the rows are the same titles).
    expect(askedFor('/trending/')).toBe(4);
    expect(askedFor('/discover/')).toBe(11);
    // What holds no words stays: the title marked Not interested is still out.
    expect(useRecs.getState().doc.hidden[candidateKey(gone)]).toBeTruthy();
    expect(ROWS.flatMap(shown)).not.toContain(candidateKey(gone));

    // Every answer is kept under a name that says its language: German beside English, never in its place.
    flushCache();
    const kept = Object.keys((stored.get('recs-cache-p1') as { entries: object }).entries);
    const german = kept.filter((k) => k.endsWith('@de-DE'));
    expect(german.length).toBeGreaterThan(20);
    for (const k of german) expect(kept, k).toContain(k.replace(/@de-DE$/, ''));
    expect(english.flat().length).toBeGreaterThan(0);
  });

  it('is changed back: the lists still fresh in the first language are not asked for a third time', async () => {
    await openHome();
    settings({ language: 'de-DE' });
    await vi.waitFor(() => expect(useRecs.getState().doc.taste?.lang).toBe('de-DE'));
    await settled();
    ask.mockClear();
    settings({ language: 'en-US' });
    await vi.waitFor(() => expect(useRecs.getState().doc.taste?.lang).toBe('en-US'));
    await settled();
    expect(askedFor('/trending/')).toBe(0);
    expect(askedFor('/discover/')).toBe(0);
    expect(askedFor('/collection/')).toBe(0);
    expect(askedFor('/person/')).toBe(0);
  });

  it('differs from the one a saved profile was learned in: put aside when Home is next looked at', async () => {
    await openHome();
    restart();
    // Changed while ROVE was closed (or by a restored backup): nothing told the engine.
    language.now = 'fr-FR';
    await openHome();
    await vi.waitFor(() => expect(useRecs.getState().doc.taste?.lang).toBe('fr-FR'));
    expect(useRecs.getState().doc.lang).toBe('fr-FR');
    expect(asked().length).toBeGreaterThan(20);
  });
});

describe('a film series at the head of Top picks', () => {
  /** The first seed recommends the third and the second film of a series the profile has seen nothing of, before anything else. */
  const sequelsFirst = async (path: string, params: Record<string, string> = {}) => {
    const a = (await answer(path, params)) as Raw;
    if (path === '/movie/11' && params.append_to_response?.includes('recommendations')) return { ...a, recommendations: { results: [raw(33, 'movie'), raw(32, 'movie'), ...list('movie', 1100, 18)] } };
    return a;
  };

  it('gives its place to the first film: the row does not open on a sequel to something unseen', async () => {
    ask.mockImplementation(sequelsFirst as typeof tmdb);
    await openHome();
    await vi.waitFor(() => expect(shown(SMART.topPicks)).toContain('movie:31'));
    const row = [...shown(SMART.topPicks), ...shown(SMART.spotlight)];
    expect(row).toContain('movie:31');
    expect(row).not.toContain('movie:33');
    expect(row).not.toContain('movie:32');
    // The first film says why it is there the way the film it stands in for would have.
    const first = [...board()[SMART.topPicks].items, ...board()[SMART.spotlight].items].find((c) => c.id === 31)!;
    expect(first.why).toMatch(/^Because you watched Seed 11/);
    // It cost one small request per leading film, and one for the series.
    expect(seriesLookups()).toContain('/movie/33');
    expect(seriesLookups().length).toBeLessThanOrEqual(SERIES_LOOKUPS_PER_VISIT);
    expect(asked().filter((p) => p === '/collection/600')).toHaveLength(1);
    expect(useRecs.getState().doc.partOf['movie:33']).toBe(600);
  });

  it('is remembered: the films are not asked about again, at the next look or the next start', async () => {
    ask.mockImplementation(sequelsFirst as typeof tmdb);
    await openHome();
    await vi.waitFor(() => expect(shown(SMART.topPicks)).toContain('movie:31'));
    const before = shown(SMART.topPicks);
    restart();
    ask.mockImplementation(sequelsFirst as typeof tmdb);
    vi.setSystemTime(NOW + 3600 * 1000);
    await openHome();
    expect(seriesLookups()).toEqual([]);
    expect(ask).not.toHaveBeenCalled();
    expect(shown(SMART.topPicks)).toEqual(before);
  });

  it('offers the next film to someone who has seen the first', async () => {
    ask.mockImplementation(sequelsFirst as typeof tmdb);
    setHistory([...REGULAR, film('tt31', 200, 31)], WATCHLIST);
    await openHome();
    // The series is one the profile started, so its films have the row for that: the next one leads it, and Top picks leaves it to that row.
    await vi.waitFor(() => expect(shown(SMART.franchise)).toContain('movie:32'));
    expect(shown(SMART.topPicks)).not.toContain('movie:33');
  });

  it('is not held up when TMDB does not say: the row stands as the seeds gave it', async () => {
    ask.mockImplementation((async (path: string, params: Record<string, string> = {}) => {
      if (/^\/movie\/\d+$/.test(path) && !params.append_to_response) throw new Error('HTTP 503');
      return sequelsFirst(path, params);
    }) as typeof tmdb);
    await openHome();
    expect(statusOf(SMART.topPicks)).toBe('ready');
    expect([...shown(SMART.topPicks), ...shown(SMART.spotlight)]).toContain('movie:33');
    // Not asked again and again within the visit.
    expect(seriesLookups().length).toBeLessThanOrEqual(LEAD_FILMS);
  });
});

describe('the rows about streaming services', () => {
  afterEach(() => useSettings.setState({ settings: structuredClone(DEFAULT_SETTINGS) }));

  it('are not there, and ask for nothing, while no service is chosen', async () => {
    await openHome();
    expect(statusOf(SMART.servicesNew)).toBe('none');
    expect(statusOf(SMART.servicesPopular)).toBe('none');
    expect(ask.mock.calls.filter((c) => (c[1] as Record<string, string> | undefined)?.with_watch_providers)).toEqual([]);
  });

  it('appear when services are chosen, each title with the service it is on, for a bounded number of requests', async () => {
    await openHome();
    ask.mockClear();
    settings({ services: [{ id: 8, name: 'Netflix' }, { id: 15, name: 'Hulu' }] });
    await vi.waitFor(() => expect(statusOf(SMART.servicesPopular)).toBe('ready'));
    await settled();
    expect(statusOf(SMART.servicesNew)).toBe('ready');
    // Two requests for what is new on today's service, two for each service's most watched: six, and nothing else.
    const about = ask.mock.calls.filter((c) => (c[1] as Record<string, string> | undefined)?.with_watch_providers);
    expect(about).toHaveLength(6);
    expect(ask).toHaveBeenCalledTimes(6);
    for (const c of board()[SMART.servicesNew].items) expect(c.why).toMatch(/^On (Netflix|Hulu)$/);
    for (const c of board()[SMART.servicesPopular].items) expect(c.why).toMatch(/^On (Netflix|Hulu)$/);
    // No title of these rows is in another row.
    const all = ROWS.flatMap(shown);
    expect(new Set(all).size).toBe(all.length);

    // Coming back to Home asks for nothing; taking the services away takes the rows away.
    ask.mockClear();
    vi.setSystemTime(NOW + 10 * 60 * 1000);
    useRecs.getState().visit();
    await settled();
    expect(ask).not.toHaveBeenCalled();
    settings({ services: [] });
    expect(statusOf(SMART.servicesNew)).toBe('none');
    expect(statusOf(SMART.servicesPopular)).toBe('none');
  });
});
