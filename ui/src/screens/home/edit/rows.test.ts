import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../lib/native', () => ({
  NetworkError: class extends Error {},
  nativeFetch: vi.fn(async () => ({ status: 404, url: '', headers: {}, body: '{}' })),
  docs: { read: vi.fn(async () => null), write: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) },
  secrets: { read: vi.fn(async () => null), write: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) },
  debouncedWriter: () => ({ save: () => undefined, flush: async () => undefined }),
  freezeWrites: () => undefined,
}));

const { describeRow, listKind, pinnedKeys, placed, rowAbilities, rowLine, rowShapes, shapeOf } = await import('./rows');
const { chartSource, TMDB_CHARTS } = await import('./candidates');
type RowDef = import('./rows').RowDef;
type CollectionSource = import('../../../state/collections').CollectionSource;
type InstalledAddon = import('../../../addons/types').InstalledAddon;

const addon = { url: 'https://meta.example/manifest.json', enabled: true, manifest: { id: 'meta', version: '1', name: 'Metahub', types: ['movie'], resources: ['catalog'], catalogs: [] } } as unknown as InstalledAddon;
const server = { ...addon, url: 'server:den', manifest: { ...addon.manifest, id: 'server:den', name: 'Den' } } as InstalledAddon;

const cw: RowDef = { kind: 'continue', key: 'continue_watching', title: 'Continue Watching' };
const forYou: RowDef = { kind: 'for-you', key: 'for_you', title: 'For you', assistant: 'the assistant' };
const smart: RowDef = { kind: 'smart', key: 'smart_trending', title: 'Trending this week', detail: 'Popular on TMDB this week' };
const catalog: RowDef = { kind: 'catalog', key: 'meta:movie:top', title: 'Popular · Movies', addon, catalog: { type: 'movie', id: 'top', name: 'Popular' } };
const library: RowDef = { kind: 'catalog', key: 'server:den:movie:films', title: 'Films', addon: server, catalog: { type: 'movie', id: 'films', name: 'Films' } };
const collection = (folders: number, pinToTop = false): RowDef => ({
  kind: 'collection',
  key: 'collection_c1',
  title: 'Studios',
  collection: { id: 'c1', title: 'Studios', pinToTop, folders: Array.from({ length: folders }, (_, i) => ({ id: `f${i}`, title: `F${i}` })) },
});
const list = (source: CollectionSource): RowDef => ({ kind: 'list', key: 'list_l1', title: 'A list', list: { id: 'l1', title: 'A list', source, addedAt: 1 } });

describe('the line under a row\'s name', () => {
  it('says what kind of row it is and where it comes from', () => {
    expect(rowLine(cw)).toBe('From your history · resume points and next episodes');
    expect(rowLine(catalog)).toBe('Catalog · Metahub');
    expect(rowLine(library)).toBe('Media server · Den');
    expect(rowLine(collection(12))).toBe('Collection · 12 folders');
    expect(rowLine(collection(1))).toBe('Collection · 1 folder');
    expect(rowLine(forYou)).toMatch(/^Assistant · recommendations from the assistant/);
  });

  it('uses the words of whoever makes a row from history, whatever rows there come to be', () => {
    expect(describeRow(smart)).toEqual({ kind: '', origin: 'Popular on TMDB this week' });
    expect(rowLine({ ...smart, key: 'smart_not_invented_yet', detail: 'Something new' })).toBe('Something new');
  });

  it('tells the things that are lists in the layout apart', () => {
    expect(rowLine(list({ provider: 'trakt', traktKind: 'watchlist' }))).toBe('Trakt list · your watchlist');
    expect(rowLine(list({ provider: 'mdblist', mdblistUser: 'ann', mdblistSlug: 'noir' }))).toBe('MDBList list · ann/noir');
    expect(rowLine(list({ provider: 'tmdb', tmdbSourceType: 'DISCOVER', mediaType: 'movie', filters: { withGenres: '27' } }))).toBe('Saved search · Discover');
    expect(rowLine(list(chartSource(TMDB_CHARTS[0], 'Mine')))).toBe('TMDB catalogue · Trending movies');
    expect(rowLine(list({ provider: 'tmdb', tmdbSourceType: 'LIST', tmdbId: 8136 }))).toBe('TMDB list · number 8136');
    expect(rowLine(list({ provider: 'tmdb', tmdbSourceType: 'COLLECTION', tmdbId: 10 }))).toBe('TMDB film collection · number 10');
    // An addon that is not installed here: its id stands in for its name.
    expect(rowLine(list({ provider: 'addon', addonId: 'meta', type: 'movie', catalogId: 'year', genre: '2026' }))).toBe('Catalog · meta · 2026');
  });

  it('knows which kind of list a source is', () => {
    expect(listKind({ provider: 'tmdb', tmdbSourceType: 'discover' })).toBe('search');
    expect(listKind({ provider: 'tmdb', tmdbSourceType: 'CHART' })).toBe('chart');
    expect(listKind({ provider: 'tmdb', tmdbSourceType: 'LIST' })).toBe('list');
    expect(listKind({ addonId: 'meta', type: 'movie', catalogId: 'top' })).toBe('catalog');
    expect(listKind({ provider: 'server', serverId: 's', serverListId: 'x' })).toBe('list');
  });
});

describe('what can be done to a row', () => {
  it('lets only catalog rows feed the banner, only collections open folders, and only added rows be removed', () => {
    expect(rowAbilities(catalog)).toEqual({ banner: true, folders: false, remove: false });
    expect(rowAbilities(collection(3))).toEqual({ banner: false, folders: true, remove: false });
    expect(rowAbilities(list({ provider: 'trakt', traktListId: 1 }))).toEqual({ banner: false, folders: false, remove: true });
    for (const row of [cw, forYou, smart]) expect(rowAbilities(row)).toEqual({ banner: false, folders: false, remove: false });
  });

  it('offers posters, wide cards or numbers for rows of titles, and tile shapes for a collection', () => {
    expect(rowShapes(catalog).map((c) => c.value)).toEqual(['auto', 'wide', 'numbered']);
    expect(rowShapes(list({ provider: 'trakt', traktListId: 1 })).map((c) => c.value)).toEqual(['auto', 'wide', 'numbered']);
    expect(rowShapes(collection(3)).map((c) => c.value)).toEqual(['auto', 'poster', 'wide']);
    // Rows drawn by their own screens have one look.
    for (const row of [cw, forYou, smart]) expect(rowShapes(row)).toEqual([]);
  });

  it('draws a row in its chosen style only where that style exists for it', () => {
    expect(shapeOf(catalog, { shape: 'numbered' })).toBe('numbered');
    expect(shapeOf(catalog, { shape: 'wide' })).toBe('wide');
    expect(shapeOf(catalog, {})).toBeUndefined();
    // Posters are a catalog row's usual look, not a style of its own.
    expect(shapeOf(catalog, { shape: 'poster' })).toBeUndefined();
    expect(shapeOf(collection(3), { shape: 'poster' })).toBe('poster');
    expect(shapeOf(collection(3), { shape: 'numbered' })).toBeUndefined();
    expect(shapeOf(smart, { shape: 'wide' })).toBeUndefined();
  });
});

describe('rows and their places', () => {
  it('lists the rows that have a place, in the layout\'s order, hidden ones included', () => {
    const rows = [cw, smart, catalog];
    const out = placed(rows, [
      { key: 'meta:movie:top', enabled: false, order: 0 },
      { key: 'continue_watching', enabled: true, order: 1 },
      { key: 'gone:movie:x', enabled: true, order: 2 },
    ]);
    expect(out.map((r) => [r.def.key, r.pref.enabled])).toEqual([
      ['meta:movie:top', false],
      ['continue_watching', true],
    ]);
    // The definitions themselves are handed on, not copies: a line is drawn again only when its row changed.
    expect(out[0].def).toBe(catalog);
  });

  it('pins the assistant\'s row, every row made from history and collections set to the top', () => {
    expect(pinnedKeys([cw, forYou, smart, { ...smart, key: 'smart_new_kind' }, catalog, collection(2), { ...collection(2, true), key: 'collection_c2' }])).toEqual(['for_you', 'smart_trending', 'smart_new_kind', 'collection_c2']);
  });
});
