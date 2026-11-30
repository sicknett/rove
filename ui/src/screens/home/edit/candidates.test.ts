import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../lib/native', () => ({
  NetworkError: class extends Error {},
  nativeFetch: vi.fn(async () => ({ status: 404, url: '', headers: {}, body: '{}' })),
  docs: { read: vi.fn(async () => null), write: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) },
  secrets: { read: vi.fn(async () => null), write: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) },
  debouncedWriter: () => ({ save: () => undefined, flush: async () => undefined }),
  freezeWrites: () => undefined,
}));

const { addCandidates, candidateCount, catalogRowTitle, catalogSource, chartOf, chartSource, parseTmdbLink, searchCandidates, TMDB_CHARTS, tmdbListSource } = await import('./candidates');
const { tmdbChartPath } = await import('../../../meta/tmdbSources');
const { sourceKey } = await import('../../../state/collections');
type CandidateInput = import('./candidates').CandidateInput;
type AddCandidate = import('./candidates').AddCandidate;
type InstalledAddon = import('../../../addons/types').InstalledAddon;
type ManifestCatalog = import('../../../addons/types').ManifestCatalog;

const addon = (id: string, name: string, catalogs: ManifestCatalog[]): InstalledAddon =>
  ({ url: `https://${id}.example/manifest.json`, enabled: true, manifest: { id, version: '1', name, types: ['movie', 'series'], resources: ['catalog'], catalogs } }) as InstalledAddon;

/** Shaped like a common metadata addon: two plain catalogs, two that need a year, one kept off Home, and ones that cannot be rows. */
const meta = addon('meta', 'Metahub', [
  { type: 'movie', id: 'top', name: 'Popular', extra: [{ name: 'genre', options: ['Action', 'Comedy'] }, { name: 'search' }, { name: 'skip' }] },
  { type: 'series', id: 'top', name: 'Popular', extra: [{ name: 'genre', options: ['Drama'] }] },
  { type: 'movie', id: 'year', name: 'New', extra: [{ name: 'genre', isRequired: true, options: ['2026', '2025'] }] },
  { type: 'series', id: 'last', name: 'Last videos', extra: [{ name: 'lastVideosIds', isRequired: true }] },
  { type: 'movie', id: 'search', name: 'Search', extra: [{ name: 'search', isRequired: true }] },
  { type: 'movie', id: 'gems', name: 'Gems', showInHome: false },
  { type: 'tv', id: 'live', name: 'Channels' },
  { type: 'movie', id: 'bare', name: 'Needs a genre it does not list', extraRequired: ['genre'], extraSupported: ['genre'] },
]);

const providers: CandidateInput['providers'] = [
  { id: 'trakt', name: 'Trakt', ready: true, summary: 'Signed in' },
  { id: 'mdblist', name: 'MDBList', ready: false, summary: 'Needs a key', missing: 'Add an MDBList key' },
  { id: 'server', name: 'Media server', ready: false, summary: 'None connected', missing: 'Connect a media server' },
];

const row = (key: string, title: string, enabled = true) => ({ key, title, detail: 'Catalog · Metahub', enabled });

const base: CandidateInput = {
  rows: [row('continue_watching', 'Continue Watching'), row('meta:movie:top', 'Popular · Movies'), row('meta:series:top', 'Popular · Shows')],
  addons: [meta],
  listSources: [],
  smart: { on: true, tmdbKey: true },
  providers,
};

const group = (input: CandidateInput, id: string) => addCandidates(input).find((g) => g.id === id)?.items ?? [];
const catalogs = (input: CandidateInput) => group(input, 'catalogs').filter((c): c is Extract<AddCandidate, { kind: 'catalog' }> => c.kind === 'catalog');

describe('what Add a row offers', () => {
  it('always has lists, a saved search and a new collection, each with a line saying what it is', () => {
    const groups = addCandidates({ ...base, addons: [], rows: [] });
    expect(groups.map((g) => g.id)).toEqual(['tmdb', 'lists', 'search', 'collections']);
    for (const g of groups) for (const c of g.items) expect(c.detail.length, c.id).toBeGreaterThan(20);
    expect(group(base, 'lists').map((c) => (c.kind === 'import' ? [c.provider, c.state, c.ready] : null))).toEqual([
      ['trakt', 'Signed in', true],
      ['mdblist', 'Add an MDBList key', false],
      ['server', 'Connect a media server', false],
    ]);
  });

  it('offers the rows that are switched off, and only those', () => {
    const rows = [...base.rows, row('smart_trending', 'Trending this week', false), row('collection_x', 'Studios', false)];
    expect(group({ ...base, rows }, 'hidden').map((c) => c.title)).toEqual(['Trending this week', 'Studios']);
    expect(addCandidates(base).some((g) => g.id === 'hidden')).toBe(false);
  });

  it('offers the rows made for you only while their switch is off, and says when they cannot be made', () => {
    expect(addCandidates(base).some((g) => g.id === 'made')).toBe(false);
    const off = group({ ...base, smart: { on: false, tmdbKey: true } }, 'made');
    expect(off).toHaveLength(1);
    expect(off[0].kind === 'smart-on' && off[0].blocked).toBeUndefined();
    const noKey = group({ ...base, smart: { on: false, tmdbKey: false } }, 'made');
    expect(noKey[0].kind === 'smart-on' && noKey[0].blocked).toMatch(/TMDB key/);
  });
});

describe('catalogs that can be added', () => {
  it('leaves out what cannot stand as a row: live channels, and catalogs that need a search or ids', () => {
    expect(catalogs(base).map((c) => `${c.type}/${c.catalogId}`)).toEqual(['movie/gems', 'movie/year', 'movie/top', 'series/top']);
  });

  it('offers a catalog the addon keeps off Home as it is', () => {
    const gems = catalogs(base).find((c) => c.catalogId === 'gems')!;
    expect(gems).toMatchObject({ title: 'Gems · Movies', plain: true, genres: [], addonName: 'Metahub' });
    expect(gems.detail).toMatch(/keeps this one off Home/);
  });

  it('offers a catalog that needs a genre with the genres to pick from, and knows years from genres', () => {
    const year = catalogs(base).find((c) => c.catalogId === 'year')!;
    expect(year).toMatchObject({ plain: false, genres: ['2026', '2025'], genreWord: 'year' });
    expect(year.detail).toMatch(/one year at a time/);
  });

  it('offers one genre of a catalog that is a row already, never the whole of it again', () => {
    const top = catalogs(base).find((c) => c.type === 'movie' && c.catalogId === 'top')!;
    expect(top).toMatchObject({ plain: false, genres: ['Action', 'Comedy'], genreWord: 'genre' });
    expect(top.detail).toMatch(/already a row/);
  });

  it('puts what can be added as it is first, and genres of existing rows last', () => {
    expect(catalogs(base).map((c) => c.catalogId)).toEqual(['gems', 'year', 'top', 'top']);
  });

  it('stops offering what has been added', () => {
    const src = (catalogId: string, genre: string | null) => catalogSource({ addonId: 'meta', type: 'movie', catalogId }, genre, '');
    const after = catalogs({ ...base, listSources: [src('gems', null), src('year', '2026'), src('top', 'Action'), src('top', 'Comedy')] });
    expect(after.find((c) => c.catalogId === 'gems')).toBeUndefined();
    expect(after.find((c) => c.catalogId === 'year')?.genres).toEqual(['2025']);
    expect(after.find((c) => c.type === 'movie' && c.catalogId === 'top')).toBeUndefined();
    // The same catalog for shows is another catalog.
    expect(after.find((c) => c.type === 'series' && c.catalogId === 'top')?.genres).toEqual(['Drama']);
  });

  it('offers a hidden catalog row under Hidden rows, and still only its genres here', () => {
    const rows = [row('continue_watching', 'Continue Watching'), row('meta:movie:top', 'Popular · Movies', false)];
    const input = { ...base, rows };
    expect(group(input, 'hidden').map((c) => c.title)).toEqual(['Popular · Movies']);
    expect(catalogs(input).find((c) => c.type === 'movie' && c.catalogId === 'top')?.plain).toBe(false);
  });

  it('lists one catalog once when two addons share an id', () => {
    const twin = addon('meta', 'Metahub again', [{ type: 'movie', id: 'gems', name: 'Gems', showInHome: false }]);
    expect(catalogs({ ...base, addons: [meta, twin] }).filter((c) => c.catalogId === 'gems')).toHaveLength(1);
  });

  it('names the row it would add, and reads from the source it says', () => {
    expect(catalogRowTitle({ name: 'New', type: 'movie' }, '2026')).toBe('New · Movies · 2026');
    expect(catalogRowTitle({ name: 'Popular', type: 'series' })).toBe('Popular · Shows');
    expect(catalogRowTitle({ name: 'Anime', type: 'anime' }, null)).toBe('Anime · Anime');
    const source = catalogSource({ addonId: 'meta', type: 'movie', catalogId: 'year' }, '2026', 'New · Movies · 2026');
    expect(source).toEqual({ provider: 'addon', addonId: 'meta', type: 'movie', catalogId: 'year', genre: '2026', title: 'New · Movies · 2026' });
    // The name is not part of what makes it the same source.
    expect(sourceKey(source)).toBe(sourceKey({ ...source, title: 'Renamed' }));
  });
});

describe('searching what can be added', () => {
  const all = addCandidates({ ...base, rows: [...base.rows, { key: 'collection_x', title: 'Studios', detail: 'Collection · 20 folders', enabled: false }], smart: { on: false, tmdbKey: true } });

  it('is everything while nothing is typed', () => {
    expect(searchCandidates(all, '  ')).toBe(all);
  });

  it('finds by name, by addon, by genre and by service, whatever the case', () => {
    const ids = (q: string) => searchCandidates(all, q).flatMap((g) => g.items.map((c) => c.id));
    expect(ids('gems')).toEqual(['catalog:meta:movie:gems']);
    expect(ids('METAHUB')).toHaveLength(4);
    expect(ids('comedy')).toEqual(['catalog:meta:movie:top']);
    expect(ids('2025')).toEqual(['catalog:meta:movie:year']);
    expect(ids('trakt')).toEqual(['import:trakt']);
    expect(ids('studios')).toEqual(['show:collection_x']);
  });

  it('needs every word, and finds a whole group by its name', () => {
    const ids = (q: string) => searchCandidates(all, q).flatMap((g) => g.items.map((c) => c.id));
    expect(ids('popular drama')).toEqual(['catalog:meta:series:top']);
    expect(ids('popular 2025')).toEqual([]);
    expect(ids('hidden rows')).toEqual(['show:collection_x']);
    expect(ids('your addons')).toHaveLength(4);
  });

  it('drops the groups with nothing left, and counts what is', () => {
    const found = searchCandidates(all, 'collection');
    expect(found.every((g) => g.items.length > 0)).toBe(true);
    expect(candidateCount(found)).toBe(found.reduce((n, g) => n + g.items.length, 0));
    expect(candidateCount(searchCandidates(all, 'zzzz'))).toBe(0);
  });
});

describe('rows from TMDB', () => {
  const tmdbItems = (input: CandidateInput) => group(input, 'tmdb');

  it('offers its ten running lists, then a list or collection by link', () => {
    const items = tmdbItems(base);
    expect(items.map((c) => c.title)).toEqual([
      'Trending movies',
      'Trending shows',
      'Popular movies',
      'Popular shows',
      'Top rated movies',
      'Top rated shows',
      'Now playing',
      'Airing today',
      'Trending movies today',
      'Trending shows today',
      'A TMDB list or film collection',
    ]);
    expect(items.every((c) => !('blocked' in c) || !c.blocked)).toBe(true);
  });

  it('names a chart TMDB really has, for every one it offers', () => {
    for (const c of TMDB_CHARTS) expect(tmdbChartPath(c.chart, c.media), `${c.chart} ${c.media}`).toMatch(/^\/(trending\/)?(movie|tv)\//);
    expect(tmdbChartPath('trending_week', 'tv')).toBe('/trending/tv/week');
    expect(tmdbChartPath('trending_day', 'movie')).toBe('/trending/movie/day');
    expect(tmdbChartPath('top_rated', 'movie')).toBe('/movie/top_rated');
    // Not every chart exists for both kinds, and a made-up one exists for neither.
    expect(tmdbChartPath('now_playing', 'tv')).toBeNull();
    expect(tmdbChartPath('airing_today', 'movie')).toBeNull();
    expect(tmdbChartPath('../account', 'movie')).toBeNull();
  });

  it('stops offering a chart that is a row, and tells the same chart for films and for shows apart', () => {
    const trendingFilms = TMDB_CHARTS[0];
    const after = tmdbItems({ ...base, listSources: [chartSource(trendingFilms, 'Whatever it was renamed to')] });
    expect(after.map((c) => c.title)).not.toContain('Trending movies');
    expect(after.map((c) => c.title)).toContain('Trending shows');
    expect(after).toHaveLength(10);
  });

  it('says why nothing from TMDB can be added without a key', () => {
    const items = tmdbItems({ ...base, smart: { on: true, tmdbKey: false } });
    expect(items).toHaveLength(11);
    for (const c of items) expect('blocked' in c && c.blocked).toMatch(/TMDB needs a key/);
  });

  it('knows a chart source again from what was saved', () => {
    for (const c of TMDB_CHARTS) expect(chartOf(chartSource(c, c.title))).toBe(c);
    expect(chartOf({ provider: 'tmdb', tmdbSourceType: 'chart', mediaType: 'series', filters: { chart: 'popular' } })?.title).toBe('Popular shows');
    expect(chartOf({ provider: 'tmdb', tmdbSourceType: 'LIST', tmdbId: 5 })).toBeUndefined();
    expect(chartOf({ provider: 'trakt', traktListId: 5 })).toBeUndefined();
  });

  it('reads a list or collection out of a themoviedb.org link', () => {
    expect(parseTmdbLink('https://www.themoviedb.org/list/8136-marvel-cinematic-universe')).toEqual({ type: 'LIST', id: 8136 });
    expect(parseTmdbLink('themoviedb.org/collection/10-star-wars-collection?language=en-US')).toEqual({ type: 'COLLECTION', id: 10 });
    expect(parseTmdbLink('  https://themoviedb.org/list/5  ')).toEqual({ type: 'LIST', id: 5 });
    expect(parseTmdbLink('list/77')).toEqual({ type: 'LIST', id: 77 });
    expect(parseTmdbLink('collection 1241')).toEqual({ type: 'COLLECTION', id: 1241 });
  });

  it('takes a bare number and leaves which of the two it is to be asked', () => {
    expect(parseTmdbLink('8136')).toEqual({ type: null, id: 8136 });
    expect(parseTmdbLink(' 10 ')).toEqual({ type: null, id: 10 });
  });

  it('turns down what is not a list or a collection', () => {
    for (const text of ['', 'star wars', 'https://www.themoviedb.org/movie/11-star-wars', 'https://www.themoviedb.org/tv/1399', 'https://trakt.tv/users/x/lists/123', 'https://example.com/list/5', 'list/abc', '12345678901'])
      expect(parseTmdbLink(text), text).toBeNull();
  });

  it('makes the source TMDB is asked with, where the name is not part of what it is', () => {
    const source = tmdbListSource('COLLECTION', 10, 'Star Wars');
    expect(source).toEqual({ provider: 'tmdb', tmdbSourceType: 'COLLECTION', tmdbId: 10, mediaType: 'movie', title: 'Star Wars' });
    expect(sourceKey(source)).toBe(sourceKey(tmdbListSource('COLLECTION', 10, 'Renamed')));
    expect(sourceKey(source)).not.toBe(sourceKey(tmdbListSource('LIST', 10, 'Star Wars')));
  });
});
