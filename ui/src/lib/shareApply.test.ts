import { beforeEach, describe, expect, it, vi } from 'vitest';

// The documents of one PC. A name in `broken` is a document that is there but cannot be read.
const store = new Map<string, unknown>();
const broken = new Set<string>();
let frozen = false;

vi.mock('./native', () => {
  const kind = (k: string) => ({
    read: async (n: string) => {
      if (broken.has(`${k}:${n}`)) throw new Error(`could not read ${n} (500)`);
      return store.has(`${k}:${n}`) ? structuredClone(store.get(`${k}:${n}`)) : null;
    },
    write: async (n: string, v: unknown) => void (frozen || store.set(`${k}:${n}`, structuredClone(v))),
    remove: async (n: string) => void store.delete(`${k}:${n}`),
  });
  return { docs: kind('doc'), secrets: kind('secret'), nativeFetch: async () => ({ status: 500, url: '', headers: {}, body: '' }), freezeWrites: () => void (frozen = true), debouncedWriter: () => ({ save() {}, flush: async () => undefined }) };
});
const flushed = { times: 0 };
vi.mock('../state/flushAll', () => ({ flushAll: async () => void flushed.times++ }));

import { readSharedSetup, ShareError, type SettingsGroup, type SharedSetup } from './share';
import { applyShare, mergeAddons, mergeCollections, mergeHomeLayout, mergeServers, noteText, planShare, readLayout, readThisPc, replaceServers, sameCollection, settingsWith, type TakeChoice } from './shareApply';
import { MAX_PROFILES, useProfiles } from '../state/profiles';

const addon = (id: string, link = `https://${id}.example/manifest.json`, more: object = {}) => ({ url: link, enabled: true, manifest: { id, name: id.toUpperCase(), version: '1', types: [], resources: [], catalogs: [] }, addedAt: 1, ...more });
const catalog = (addonId: string, catalogId = 'top') => ({ provider: 'addon', addonId, type: 'movie', catalogId });
const tmdb = (tmdbId: number) => ({ provider: 'tmdb', tmdbSourceType: 'LIST', tmdbId });
const collection = (id: string, title: string, sources: object[] = []) => ({ id, title, folders: sources.length ? [{ id: 'f1', title: 'All', sources }] : [] });
const list = (id: string, title: string, source: object) => ({ id, title, source, addedAt: 7 });
const row = (key: string, order: number, more: object = {}) => ({ key, enabled: true, order, ...more });

describe('adding addons', () => {
  it('adds what is new at the end, in their order, and nothing twice', () => {
    const mine = [addon('a'), addon('b', 'https://b.example/MY-CONFIG/manifest.json')];
    const theirs = [
      addon('c', 'https://c.example/manifest.json', { enabled: false, disabledResources: ['catalog'], planted: 'extra' }),
      // The same link, written with a slash at the end.
      addon('a', 'https://a.example/manifest.json/'),
      // The same addon set up their way: the one here stays.
      addon('b', 'https://b.example/THEIR-CONFIG/manifest.json'),
      addon('d'),
      // Twice in the same setup.
      addon('d', 'https://d.example/other/manifest.json'),
    ];
    const before = structuredClone(mine);
    const m = mergeAddons(mine, theirs, 1000);
    expect(m.addons.map((a) => a.manifest.id)).toEqual(['a', 'b', 'c', 'd']);
    // What was here is the same objects, untouched and in place.
    expect(m.addons.slice(0, 2)).toEqual(before);
    expect(m.addons[0]).toBe(mine[0]);
    expect(m.addons[1].url).toBe('https://b.example/MY-CONFIG/manifest.json');
    expect(m.added).toEqual([
      { url: 'https://c.example/manifest.json', enabled: false, disabledResources: ['catalog'], manifest: theirs[0].manifest, addedAt: 1000 },
      { url: 'https://d.example/manifest.json', enabled: true, manifest: theirs[3].manifest, addedAt: 1001 },
    ]);
    expect(m.already).toEqual([{ name: 'A', ownLink: false }, { name: 'B', ownLink: true }]);
    // Taking the same setup again adds nothing.
    expect(mergeAddons(m.addons, theirs).added).toEqual([]);
  });
});

describe('adding collections and lists', () => {
  it('tells a collection that is here already from one that only shares its id', () => {
    const here = collection('c1', 'Westerns', [tmdb(1), tmdb(2)]);
    // The same id: one of the two was renamed or edited since. It is still that collection.
    expect(sameCollection(here, collection('c1', ' westerns ', [tmdb(9)]))).toBe(true);
    expect(sameCollection(here, collection('c1', 'Cowboys', [tmdb(2), tmdb(1)]))).toBe(true);
    // The same id and nothing else in common: another collection.
    expect(sameCollection(here, collection('c1', 'Cowboys', [tmdb(9)]))).toBe(false);
    // Another id: the same only when it has the same name and shows the same things.
    expect(sameCollection(here, collection('c7', 'Westerns', [tmdb(2), tmdb(1)]))).toBe(true);
    expect(sameCollection(here, collection('c7', 'Westerns', [tmdb(1)]))).toBe(false);
    expect(sameCollection(here, collection('c7', 'Cowboys', [tmdb(1), tmdb(2)]))).toBe(false);
  });

  it('adds what is new, leaves what is here as it is, and never overwrites', () => {
    const mine = {
      collections: [collection('c1', 'Westerns', [tmdb(1)]), collection('c2', 'Musicals', [tmdb(2)]), collection('c3', 'Mine Only', [tmdb(3)])],
      lists: [list('l1', 'Watchlist', { provider: 'trakt', traktKind: 'watchlist' }), list('l2', 'Top 250', { provider: 'mdblist', mdblistId: 5 })],
      defaultsRestored: true,
      somethingALaterBuildSaves: { kept: true },
    };
    const theirs = {
      collections: [
        // Here already, edited there: not added, and the one here is not changed.
        collection('c1', 'Westerns', [tmdb(1), tmdb(11)]),
        // The id is taken here by something else: added under a new id.
        collection('c2', 'Anime', [tmdb(20)]),
        // Here under another id, same name and contents: not added.
        collection('x9', 'Mine Only', [tmdb(3)]),
        // New.
        collection('c8', 'Heists', [tmdb(8)]),
        // A source ROVE has no reader for is dropped, as when a collection file is imported.
        collection('c9', 'Odd', [{ provider: 'floppy-disk' }]),
        { title: 'no id' },
      ],
      lists: [
        // The same list has a row here, under another id and name: not added.
        list('zz', 'My watchlist', { provider: 'trakt', traktKind: 'watchlist' }),
        // The id is taken here by another list: added under a new id.
        list('l2', 'Oscar winners', { provider: 'mdblist', mdblistId: 77 }),
        list('l5', 'Liked', { provider: 'trakt', traktListId: 40 }),
        { id: 'bad' },
      ],
    };
    const before = structuredClone(mine);
    const m = mergeCollections(mine, theirs);
    expect(mine).toEqual(before);
    // What was here is first, exactly as it was.
    expect(m.doc.collections.slice(0, 3)).toEqual(before.collections);
    expect(m.doc.lists!.slice(0, 2)).toEqual(before.lists);
    expect(m.doc).toMatchObject({ defaultsRestored: true, somethingALaterBuildSaves: { kept: true } });
    // Then what is new, in their order.
    expect(m.doc.collections.slice(3).map((c) => c.title)).toEqual(['Anime', 'Heists']);
    expect(m.doc.lists!.slice(2).map((l) => l.title)).toEqual(['Oscar winners', 'Liked']);
    expect(m).toMatchObject({ already: 2, alreadyLists: 1 });
    expect(m.added.map((c) => c.title)).toEqual(['Anime', 'Heists']);
    // A clashing id became a new one that nothing here has; an id that was free is kept.
    const [anime, heists] = m.added;
    expect(['c1', 'c2', 'c3', 'c8']).not.toContain(anime.id);
    expect(heists.id).toBe('c8');
    const [oscars, liked] = m.addedLists;
    expect(['l1', 'l2', 'l5']).not.toContain(oscars.id);
    expect(liked.id).toBe('l5');
    expect(new Set(m.doc.collections.map((c) => c.id)).size).toBe(5);
    expect(new Set(m.doc.lists!.map((l) => l.id)).size).toBe(4);
    // Their Home rows for what was added, and the rows those are here.
    expect(m.rows).toEqual([
      ['collection_c2', `collection_${anime.id}`],
      ['collection_c8', 'collection_c8'],
      ['list_l2', `list_${oscars.id}`],
      ['list_l5', 'list_l5'],
    ]);
    // The same setup taken again: everything is here now, the two with new ids included.
    const again = mergeCollections(m.doc, theirs);
    expect(again.added).toEqual([]);
    expect(again.addedLists).toEqual([]);
    expect(again.doc).toEqual(m.doc);
  });

  it('starts a profile that has none', () => {
    const m = mergeCollections(null, { collections: [collection('c1', 'Westerns')], lists: [] });
    expect(m.doc).toEqual({ collections: [collection('c1', 'Westerns')], lists: [] });
    // Not collections at all.
    expect(mergeCollections(null, 'nonsense').added).toEqual([]);
    expect(mergeCollections(null, null).doc).toEqual({ collections: [], lists: [] });
  });
});

describe('placing added rows on Home', () => {
  const mine = {
    heroEnabled: false,
    items: [row('continue_watching', 0), row('a:movie:top', 1, { hero: true, somethingNew: 1 }), row('collection_mine', 2, { customTitle: 'My own' }), row('a:series:top', 3, { enabled: false })],
  };
  const theirs = readLayout({
    heroEnabled: true,
    items: [
      row('collection_c8', 0, { customTitle: 'Their name for it', hero: true }),
      row('continue_watching', 1),
      row('list_l2', 2, { shape: 'wide' }),
      row('a:movie:top', 3, { customTitle: 'Not taken: the row is here already' }),
      row('c:movie:new', 4, { enabled: false }),
      row('smart_top', 5),
    ],
  })!;

  it('puts them under Continue Watching in their order, and moves nothing that was here', () => {
    const before = structuredClone(mine);
    const { doc, placed } = mergeHomeLayout(mine, theirs, [
      ['collection_c2', 'collection_new1'],
      ['collection_c8', 'collection_c8'],
      ['list_l2', 'list_new2'],
      ['c:movie:new', 'c:movie:new'],
      ['a:movie:top', 'a:movie:top'],
    ]);
    expect(mine).toEqual(before);
    expect(placed).toBe(4);
    expect(doc.items.map((i) => i.key)).toEqual(['continue_watching', 'collection_c8', 'list_new2', 'c:movie:new', 'collection_new1', 'a:movie:top', 'collection_mine', 'a:series:top']);
    expect(doc.items.map((i) => i.order)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    // The rows that were here: same order among themselves, same switches, same everything.
    const kept = doc.items.filter((i) => before.items.some((b) => b.key === i.key));
    expect(kept.map(({ order: _order, ...rest }) => rest)).toEqual(before.items.map(({ order: _order, ...rest }) => rest));
    expect(doc.heroEnabled).toBe(false);
    // The added ones: named, shaped and shown or hidden as in their layout, and not feeding this Home's banner.
    expect(doc.items.slice(1, 5)).toEqual([
      { key: 'collection_c8', enabled: true, order: 1, customTitle: 'Their name for it', hero: false },
      { key: 'list_new2', enabled: true, order: 2, shape: 'wide', hero: false },
      { key: 'c:movie:new', enabled: false, order: 3, hero: false },
      // Not in their layout: after the others, switched on.
      { key: 'collection_new1', enabled: true, order: 4, hero: false },
    ]);
    // Nothing of their layout that was not added came along.
    expect(doc.items.some((i) => i.key === 'smart_top')).toBe(false);
  });

  it('goes to the top of a Home without Continue Watching, and lays out a Home that had no rows', () => {
    const without = { heroEnabled: true, items: [row('a:movie:top', 0), row('a:series:top', 1)] };
    expect(mergeHomeLayout(without, theirs, [['collection_c8', 'collection_c8']]).doc.items.map((i) => i.key)).toEqual(['collection_c8', 'a:movie:top', 'a:series:top']);
    // A Home with no rows yet has no banner to protect: the added rows feed it as they did there.
    const empty = mergeHomeLayout(null, theirs, [['collection_c8', 'collection_c8'], ['list_l2', 'list_l2']]);
    expect(empty.doc).toEqual({ heroEnabled: true, items: [{ key: 'collection_c8', enabled: true, order: 0, customTitle: 'Their name for it', hero: true }, { key: 'list_l2', enabled: true, order: 1, shape: 'wide', hero: false }] });
    // Nothing to place: the layout is as it was.
    expect(mergeHomeLayout(mine, theirs, [['a:movie:top', 'a:movie:top']])).toEqual({ doc: mine, placed: 0 });
    expect(mergeHomeLayout(mine, null, []).placed).toBe(0);
  });

  it('reads a layout from a code as a layout and nothing more', () => {
    const read = readLayout({ heroEnabled: 'yes', items: [row('b', 5), { key: 7 }, 'x', row('a', 1, { customTitle: 'x'.repeat(500), shape: 'cube', hero: 'true', planted: 1 }), row('b', 0)], planted: 1 })!;
    expect(read).toEqual({ heroEnabled: true, items: [{ key: 'a', enabled: true, order: 0, customTitle: 'x'.repeat(120) }, { key: 'b', enabled: true, order: 1 }] });
    expect(readLayout({ items: 'none' })).toBeNull();
    expect(readLayout(null)).toBeNull();
  });
});

describe('adding media servers', () => {
  it('keeps the servers that are here, and gives a new one an id of its own', () => {
    const server = (id: string, url: string, more: object = {}) => ({ id, kind: 'jellyfin', name: id, url, token: `token-${id}`, userId: 'u1', enabled: true, ...more });
    const mine = [server('s1', 'https://one.example'), server('s2', 'https://two.example'), server('s3', 'https://plex.local', { kind: 'plex', machineId: 'M' })];
    const theirs = [
      // The same server and user: the one here stays, with its own token.
      server('other', 'https://one.example'),
      // A different server that happens to have an id from here.
      server('s2', 'https://three.example'),
      // The same Plex server at another address.
      server('p9', 'https://plex.remote', { kind: 'plex', machineId: 'M' }),
      server('s8', 'https://eight.example'),
    ];
    const m = mergeServers(mine, theirs);
    expect(m.servers.slice(0, 3)).toEqual(mine);
    expect(m.added.map((s) => s.url)).toEqual(['https://three.example', 'https://eight.example']);
    expect(m.already.map((s) => s.id)).toEqual(['s1', 's3']);
    expect(['s1', 's2', 's3']).not.toContain(m.added[0].id);
    expect(m.added[1].id).toBe('s8');
    expect(Object.fromEntries(m.ids)).toEqual({ other: 's1', s2: m.added[0].id, p9: 's3' });
  });
});

// ---------- From a setup to this PC ----------

const SAM = { id: 'p1', name: 'Sam', color: '#9eb7a4', createdAt: 1, image: 'data:image/jpeg;base64,AAAA' };
const KIDS = { id: 'pkids', name: 'Kids', color: '#cbb48f', kids: true, createdAt: 2 };

/** A whole setup with keys, as it arrives: two profiles, three addons, a server. */
function theirSetup(): SharedSetup {
  return readSharedSetup(
    JSON.stringify({
      format: 'rove-backup',
      version: 1,
      createdAt: '2026-11-28T10:00:00.000Z',
      sharedBy: 'Sam',
      addons: [addon('meta'), addon('streams', 'https://streams.example/SAM-CONFIG/manifest.json'), addon('anime')],
      profiles: { profiles: [SAM, KIDS], autoOpenLast: false },
      perProfile: {
        p1: {
          settings: { audio: { delayMs: 150 }, sources: { autoPlay: 'first' }, subtitleStyle: { font: 'Verdana' } },
          home: {
            heroEnabled: true,
            items: [row('continue_watching', 0), row('collection_c2', 1, { customTitle: 'Sam’s anime' }), row('anime:series:airing', 2), row('meta:movie:top', 3, { hero: true }), row('anime:movie:top', 4, { enabled: false }), row('list_l1', 5), row('server:sj:movie:lib_1', 6), row('collection_c1', 7)],
          },
          collections: {
            collections: [collection('c1', 'Westerns', [tmdb(1)]), collection('c2', 'Anime', [catalog('anime'), catalog('server:sj', 'lib_1')]), collection('c5', 'From the server', [{ provider: 'server', serverId: 'sj', serverListId: 'box1' }])],
            lists: [list('l1', 'Sam’s watchlist', { provider: 'trakt', traktKind: 'watchlist' }), list('l2', 'Oscars', { provider: 'mdblist', mdblistId: 77 })],
          },
          tracker: { provider: 'trakt', accessToken: 'SAM-TRAKT' },
        },
        pkids: { settings: { audio: { delayMs: 0 } }, collections: { collections: [collection('k1', 'Cartoons', [tmdb(5)])] }, pmdbKey: 'KIDS-PMDB' },
      },
      keys: { tmdbApiKey: 'SAM-TMDB', mdblistApiKey: 'SAM-MDBLIST', ai: { provider: 'gemini', apiKey: 'SAM-AI', model: 'm' } },
      servers: { version: 1, servers: [{ id: 'sj', kind: 'jellyfin', name: 'Sam’s Jellyfin', url: 'https://jelly.example', token: 'SAM-SERVER', userId: 'u1', enabled: true, addedAt: 1 }] },
    }),
  );
}

/** This PC: Robin's setup, with Robin's profile open. */
function fillThisPc() {
  store.clear();
  broken.clear();
  frozen = false;
  store.set('secret:addons', { version: 1, addons: [addon('meta', 'https://meta.example/manifest.json'), addon('streams', 'https://streams.example/ROBIN-CONFIG/manifest.json'), addon('local')] });
  const profiles = [
    { id: 'p1', name: 'Robin', color: '#fff', createdAt: 1, pin: '1234' },
    { id: 'p2', name: 'Guest', color: '#fff', createdAt: 2 },
  ];
  store.set('doc:profiles', { profiles, lastActiveId: 'p1', autoOpenLast: true });
  store.set('doc:settings-p1', { audio: { delayMs: 40 }, sources: { autoPlay: 'binge', externalPlayer: 'C:\\Tools\\player.exe' }, appearance: { accent: 'sky' } });
  store.set('doc:settings-p2', { audio: { delayMs: 5 }, languages: { audio: ['fr'] } });
  store.set('doc:home-p1', { heroEnabled: false, items: [row('continue_watching', 0), row('meta:movie:top', 1, { hero: true }), row('collection_c1', 2), row('collection_c2', 3, { enabled: false }), row('local:movie:all', 4)] });
  store.set('doc:collections-p1', { collections: [collection('c1', 'Westerns', [tmdb(1)]), collection('c2', 'Robin’s own', [tmdb(42)])], lists: [list('l2', 'Robin’s list', { provider: 'trakt', traktListId: 3 })], defaultsRestored: true });
  store.set('doc:collections-p2', { collections: [collection('g1', 'Guest things')] });
  store.set('doc:history-p1', { items: ['what Robin watched'] });
  store.set('doc:searches-p1', ['what Robin searched']);
  store.set('secret:keys', { tmdbApiKey: 'ROBIN-TMDB', mdblistApiKey: null, ai: null });
  useProfiles.setState({ profiles: profiles as never[], activeId: 'p1' });
}

const take = (over: Partial<TakeChoice> = {}): TakeChoice => ({ mode: 'add', addons: false, collections: false, home: false, settings: [], profiles: [], from: null, keys: false, servers: false, ...over });
const EVERY_GROUP: SettingsGroup[] = ['playback', 'subtitles', 'sources', 'appearance'];
const snapshot = () => new Map([...store].map(([k, v]) => [k, structuredClone(v)]));
/** The documents that are not as they were, by name. */
const changedSince = (before: Map<string, unknown>) => [...new Set([...before.keys(), ...store.keys()])].filter((k) => JSON.stringify(before.get(k)) !== JSON.stringify(store.get(k))).sort();
const doc = <T>(name: string) => store.get(name) as T;

beforeEach(() => {
  fillThisPc();
  flushed.times = 0;
});

describe('adding a setup to what is here', () => {
  it('adds their addons, collections and Home rows, and removes or changes nothing of this PC’s', async () => {
    const before = snapshot();
    const report = await applyShare(theirSetup(), take({ addons: true, collections: true, home: true }));
    // Only these three documents changed (and setup is marked as done).
    expect(changedSince(before)).toEqual(['doc:collections-p1', 'doc:home-p1', 'doc:onboarded', 'secret:addons']);
    expect(flushed.times).toBe(1);
    expect(frozen).toBe(true);

    // Addons: the one that is new, after the ones here. Robin's own configuration of Streams stays.
    const addons = doc<{ version: number; addons: { url: string; manifest: { id: string } }[] }>('secret:addons').addons;
    expect(addons.slice(0, 3)).toEqual((before.get('secret:addons') as { addons: unknown[] }).addons);
    expect(addons.map((a) => a.manifest.id)).toEqual(['meta', 'streams', 'local', 'anime']);
    expect(report.addons).toEqual({ added: ['ANIME'], already: [{ name: 'META', ownLink: false }, { name: 'STREAMS', ownLink: true }], going: [], relinked: [] });

    // Collections: Robin's three things first and untouched, then Sam's that Robin did not have.
    const had = before.get('doc:collections-p1') as { collections: { id: string }[]; lists: unknown[] };
    const now = doc<{ collections: { id: string; title: string }[]; lists: { id: string; title: string }[]; defaultsRestored: boolean }>('doc:collections-p1');
    expect(now.collections.slice(0, 2)).toEqual(had.collections);
    expect(now.lists.slice(0, 1)).toEqual(had.lists);
    expect(now.defaultsRestored).toBe(true);
    expect(now.collections.map((c) => c.title)).toEqual(['Westerns', 'Robin’s own', 'Anime', 'From the server']);
    expect(now.lists.map((l) => l.title)).toEqual(['Robin’s list', 'Sam’s watchlist', 'Oscars']);
    // "Anime" had the id of "Robin's own", and "Oscars" the id of Robin's list: both got new ones.
    const anime = now.collections[2];
    const oscars = now.lists[2];
    expect(anime.id).not.toBe('c2');
    expect(oscars.id).not.toBe('l2');
    expect(report.collections).toEqual({ added: 2, addedLists: 2, already: 1, alreadyLists: 0, going: 0, goingLists: 0 });

    // Home: the new rows under Continue Watching in Sam's order; Robin's rows after, in Robin's order.
    const home = doc<{ heroEnabled: boolean; items: { key: string; enabled: boolean; customTitle?: string; hero?: boolean }[] }>('doc:home-p1');
    expect(home.items.map((i) => i.key)).toEqual([
      'continue_watching',
      `collection_${anime.id}`,
      'anime:series:airing',
      'anime:movie:top',
      'list_l1',
      'collection_c5',
      `list_${oscars.id}`,
      'meta:movie:top',
      'collection_c1',
      'collection_c2',
      'local:movie:all',
    ]);
    expect(home.items[1]).toMatchObject({ customTitle: 'Sam’s anime', enabled: true, hero: false });
    expect(home.items[3]).toMatchObject({ enabled: false });
    // Robin's hidden collection is still hidden, the banner still fed by the same row, the switch as it was.
    expect(home.items.filter((i) => i.hero).map((i) => i.key)).toEqual(['meta:movie:top']);
    expect(home.items.find((i) => i.key === 'collection_c2')).toMatchObject({ enabled: false });
    expect(home.heroEnabled).toBe(false);
    expect(report.home).toEqual({ rows: 6 });
    // Sam's rows for things that were not added (a server Robin did not take) are not there.
    expect(home.items.some((i) => i.key.startsWith('server:'))).toBe(false);

    // Profiles, settings, history, keys, the other profile: as they were.
    for (const name of ['doc:profiles', 'doc:settings-p1', 'doc:history-p1', 'doc:searches-p1', 'doc:collections-p2', 'secret:keys']) expect(store.get(name), name).toEqual(before.get(name));
    expect(report.profiles).toBeUndefined();
    expect(report.settings).toBeUndefined();
  });

  it('adds nothing the second time the same code is used', async () => {
    const setup = theirSetup();
    const all = take({ addons: true, collections: true, home: true, keys: true, servers: true });
    await applyShare(setup, all);
    frozen = false;
    const after = snapshot();
    const plan = planShare(setup, all, await readThisPc());
    expect(plan.writes).toEqual([]);
    expect(plan.report).toMatchObject({ addons: { added: [] }, collections: { added: 0, addedLists: 0, already: 3, alreadyLists: 2 }, home: { rows: 0 }, servers: { added: [], already: ['Sam’s Jellyfin'] } });
    await applyShare(setup, all);
    expect(changedSince(after)).toEqual([]);
  });

  it('writes only what is ticked', async () => {
    const setup = theirSetup();
    const pc = await readThisPc();
    const names = (over: Partial<TakeChoice>) => planShare(setup, take(over), pc).writes.map((w) => w.name).sort();
    expect(names({})).toEqual([]);
    expect(names({ addons: true })).toEqual(['addons']);
    expect(names({ collections: true })).toEqual(['collections-p1']);
    // A layout only arranges rows that are added: with nothing added there is nothing to place.
    expect(names({ home: true })).toEqual([]);
    expect(names({ collections: true, home: true })).toEqual(['collections-p1', 'home-p1']);
    expect(names({ servers: true })).toEqual(['servers']);
    expect(names({ keys: true })).toEqual(['keys', 'tracker-p1']);
    // Adding never touches the open profile's settings.
    expect(names({ settings: EVERY_GROUP })).toEqual([]);
    expect(planShare(setup, take({ settings: EVERY_GROUP }), pc).report.settings).toBeUndefined();
  });

  it('places the catalogs of a new addon on Home even when no collection is taken', async () => {
    await applyShare(theirSetup(), take({ addons: true, home: true }));
    expect(doc<{ items: { key: string }[] }>('doc:home-p1').items.map((i) => i.key)).toEqual(['continue_watching', 'anime:series:airing', 'anime:movie:top', 'meta:movie:top', 'collection_c1', 'collection_c2', 'local:movie:all']);
  });

  it('takes a key or a sign-in only where this PC has none', async () => {
    const report = await applyShare(theirSetup(), take({ keys: true }));
    expect(store.get('secret:keys')).toEqual({ tmdbApiKey: 'ROBIN-TMDB', mdblistApiKey: 'SAM-MDBLIST', ai: { provider: 'gemini', apiKey: 'SAM-AI', model: 'm' } });
    expect(store.get('secret:tracker-p1')).toEqual({ provider: 'trakt', accessToken: 'SAM-TRAKT' });
    expect(report.keys).toEqual({ taken: ['MDBList key', 'AI assistant key', 'Trakt sign-in'], kept: ['TMDB key'] });
    // Signed in already: that sign-in stays.
    fillThisPc();
    store.set('secret:tracker-p1', { provider: 'simkl', accessToken: 'ROBIN-SIMKL' });
    const kept = await applyShare(theirSetup(), take({ keys: true }));
    expect(store.get('secret:tracker-p1')).toEqual({ provider: 'simkl', accessToken: 'ROBIN-SIMKL' });
    expect(kept.keys?.kept).toEqual(['TMDB key', 'Trakt sign-in']);
    // The other profile's sign-in in the setup goes nowhere: no profile was taken.
    expect([...store.keys()].filter((k) => /pmdb|tracker-p2|tracker-pkids/.test(k))).toEqual([]);
  });

  it('adds a media server and points what came with it at the server’s id here', async () => {
    store.set('secret:servers', { version: 1, servers: [{ id: 'sj', kind: 'emby', name: 'Robin’s Emby', url: 'https://emby.example', token: 'ROBIN-SERVER', userId: 'r', enabled: true, addedAt: 1 }] });
    const report = await applyShare(theirSetup(), take({ servers: true, collections: true, home: true }));
    const servers = doc<{ version: number; servers: { id: string; name: string; token: string }[] }>('secret:servers').servers;
    expect(servers.map((s) => s.name)).toEqual(['Robin’s Emby', 'Sam’s Jellyfin']);
    expect(servers[0]).toMatchObject({ id: 'sj', token: 'ROBIN-SERVER' });
    const id = servers[1].id;
    expect(id).not.toBe('sj');
    expect(report.servers).toEqual({ added: ['Sam’s Jellyfin'], already: [], going: [], signIn: [] });
    // Sam's collections that read from that server ask the server under its id here, and so does its Home row.
    const written = JSON.stringify(store.get('doc:collections-p1'));
    expect(written).toContain(`"serverId":"${id}"`);
    expect(written).toContain(`"addonId":"server:${id}"`);
    expect(written).not.toContain('"serverId":"sj"');
    expect(doc<{ items: { key: string }[] }>('doc:home-p1').items.map((i) => i.key)).toContain(`server:${id}:movie:lib_1`);
    expect(report.notes.filter((n) => n.kind === 'server')).toEqual([]);
  });

  it('adds profiles beside the ones here, under ids of their own, with their own things', async () => {
    const before = snapshot();
    const report = await applyShare(theirSetup(), take({ profiles: ['p1', 'pkids'], collections: true, home: true, settings: EVERY_GROUP, keys: true }));
    const profiles = doc<{ profiles: { id: string; name: string; pin?: string; image?: string; kids?: boolean }[]; lastActiveId: string; autoOpenLast: boolean }>('doc:profiles');
    expect(profiles.profiles.map((p) => p.name)).toEqual(['Robin', 'Guest', 'Sam', 'Kids']);
    expect(profiles.profiles.slice(0, 2)).toEqual((before.get('doc:profiles') as { profiles: unknown[] }).profiles);
    expect(profiles).toMatchObject({ lastActiveId: 'p1', autoOpenLast: true });
    const [sam, kids] = profiles.profiles.slice(2);
    // Sam's profile had Robin's id: it is a new profile here, not Robin's.
    expect(new Set(profiles.profiles.map((p) => p.id)).size).toBe(4);
    expect(['p1', 'p2', 'pkids']).not.toContain(sam.id);
    expect(sam).toMatchObject({ image: 'data:image/jpeg;base64,AAAA' });
    expect(kids).toMatchObject({ kids: true });
    expect(report.profiles).toEqual({ taken: ['Sam', 'Kids'], noRoom: [], going: [], sameName: [] });
    // Their things are theirs: under the new ids, as shared.
    expect(doc<{ collections: { title: string }[] }>(`doc:collections-${sam.id}`).collections.map((c) => c.title)).toEqual(['Westerns', 'Anime', 'From the server']);
    expect(doc<{ items: unknown[] }>(`doc:home-${sam.id}`).items).toHaveLength(8);
    expect(store.get(`doc:settings-${sam.id}`)).toEqual({ audio: { delayMs: 150 }, sources: { autoPlay: 'first' }, subtitleStyle: { font: 'Verdana' } });
    expect(report.settings).toEqual(['playback', 'subtitles', 'sources']);
    expect(store.get(`secret:tracker-${sam.id}`)).toEqual({ provider: 'trakt', accessToken: 'SAM-TRAKT' });
    expect(doc<{ collections: { title: string }[] }>(`doc:collections-${kids.id}`).collections.map((c) => c.title)).toEqual(['Cartoons']);
    expect(store.get(`secret:pmdb-${kids.id}`)).toEqual({ apiKey: 'KIDS-PMDB' });
    // Robin's own profile got nothing of it and lost nothing.
    for (const name of ['doc:settings-p1', 'doc:home-p1', 'doc:collections-p1', 'doc:collections-p2', 'doc:history-p1', 'secret:addons']) expect(store.get(name), name).toEqual(before.get(name));
    expect(store.has('secret:tracker-p1')).toBe(false);
  });

  it('adds only as many profiles as there is room for, and says which are left out', async () => {
    const full = Array.from({ length: MAX_PROFILES - 1 }, (_, i) => ({ id: `q${i}`, name: i ? `Person ${i}` : 'kids', color: '#fff', createdAt: i }));
    store.set('doc:profiles', { profiles: full, lastActiveId: 'q0' });
    useProfiles.setState({ profiles: full as never[], activeId: 'q0' });
    const plan = planShare(theirSetup(), take({ profiles: ['p1', 'pkids'] }), await readThisPc());
    expect(plan.report.profiles).toEqual({ taken: ['Sam'], noRoom: ['Kids'], going: [], sameName: [] });
    expect((plan.writes.find((w) => w.name === 'profiles')!.value as { profiles: unknown[] }).profiles).toHaveLength(MAX_PROFILES);
    // A name that is here already is said, not refused.
    expect(planShare(theirSetup(), take({ profiles: ['pkids'] }), await readThisPc()).report.profiles).toMatchObject({ taken: ['Kids'], sameName: ['Kids'] });
  });

  it('takes another profile’s things into the open one when asked', async () => {
    const report = await applyShare(theirSetup(), take({ collections: true, from: 'pkids' }));
    expect(report.from).toBe('Kids');
    expect(doc<{ collections: { title: string }[] }>('doc:collections-p1').collections.map((c) => c.title)).toEqual(['Westerns', 'Robin’s own', 'Cartoons']);
  });

  it('changes nothing when something saved here cannot be read', async () => {
    for (const name of ['secret:addons', 'doc:collections-p1', 'doc:home-p1', 'secret:keys', 'secret:servers', 'doc:profiles']) {
      fillThisPc();
      broken.add(name);
      const before = snapshot();
      const failed = await applyShare(theirSetup(), take({ addons: true, collections: true, home: true, keys: true, servers: true })).catch((e: unknown) => e);
      expect(failed, name).toBeInstanceOf(ShareError);
      expect((failed as ShareError).problem, name).toBe('unreadable');
      expect(changedSince(before), name).toEqual([]);
      expect(frozen, name).toBe(false);
    }
  });
});

describe('what may not show', () => {
  it('says which collections will be missing something, when the addons are not taken', async () => {
    const setup = theirSetup();
    const pc = await readThisPc();
    // Collections without the addons, the server or the keys: Robin has a TMDB key, and nothing else Sam's lists need.
    const alone = planShare(setup, take({ collections: true }), pc, { builtInTmdbKey: false }).report.notes;
    expect(alone).toEqual([
      { kind: 'addon', count: 1, names: ['ANIME'] },
      { kind: 'mdblist-key', count: 1 },
      { kind: 'sign-in', count: 1 },
      { kind: 'server', count: 2 },
    ]);
    expect(noteText(alone[0], 'Sam')).toBe('1 collection or list uses catalogs from ANIME, which will not be on this PC. It shows nothing from that addon until it is added in Settings → Addons.');
    expect(noteText(alone[2], 'Sam')).toContain('not Sam’s');
    // With everything they need taken as well, there is nothing to say.
    expect(planShare(setup, take({ collections: true, addons: true, keys: true, servers: true }), pc, { builtInTmdbKey: false }).report.notes).toEqual([]);
    // Signed in to Trakt here: the watchlist shows, but it is this account's.
    store.set('secret:tracker-p1', { provider: 'trakt', accessToken: 'ROBIN-TRAKT' });
    const own = planShare(setup, take({ collections: true, addons: true, servers: true }), await readThisPc(), { builtInTmdbKey: false }).report.notes;
    expect(own).toEqual([{ kind: 'mdblist-key', count: 1 }, { kind: 'own', count: 1 }]);
    expect(noteText(own[1], null)).toBe('1 collection or list is an account’s own watchlist or lists. Here it shows your titles, not the sender’s.');
  });

  it('counts TMDB only where there is no key at all, and an addon that is switched off as missing', async () => {
    store.set('secret:keys', {});
    const setup = theirSetup();
    const kids = (builtIn: boolean) => planShare(setup, take({ collections: true, from: 'pkids' }), pcNow, { builtInTmdbKey: builtIn }).report.notes;
    const pcNow = await readThisPc();
    expect(kids(false)).toEqual([{ kind: 'tmdb-key', count: 1 }]);
    expect(kids(true)).toEqual([]);
    // Names come with a setup that left its addons behind.
    const part = readSharedSetup(JSON.stringify({ format: 'rove-share', version: 1, parts: ['collections'], createdAt: '', addons: [], profiles: { profiles: [SAM] }, perProfile: { p1: { collections: { collections: [collection('n1', 'New', [catalog('far', 'x')]), collection('n2', 'Newer', [catalog('local', 'x'), catalog('gone', 'y')])] } } }, needs: { addons: [{ id: 'far', name: 'Far Away' }] } }));
    const pc = await readThisPc();
    pc.addons[2] = { ...pc.addons[2], enabled: false };
    expect(planShare(part, take({ collections: true }), pc).report.notes).toEqual([{ kind: 'addon', count: 2, names: ['Far Away', 'LOCAL', 'gone'] }]);
  });
});

describe('replacing with a setup', () => {
  it('replaces only the parts that are ticked', async () => {
    const before = snapshot();
    const report = await applyShare(theirSetup(), take({ mode: 'replace', addons: true }));
    expect(changedSince(before)).toEqual(['doc:onboarded', 'secret:addons']);
    expect(doc<{ addons: { manifest: { id: string } }[] }>('secret:addons').addons.map((a) => a.manifest.id)).toEqual(['meta', 'streams', 'anime']);
    // Said before it happens: what goes, and which addon stays under their link instead of this PC's.
    expect(report.addons).toEqual({ added: ['META', 'STREAMS', 'ANIME'], already: [], going: ['LOCAL'], relinked: ['STREAMS'] });
  });

  it('puts one profile’s things in place of the open profile’s when no profiles are taken', async () => {
    const before = snapshot();
    const setup = theirSetup();
    const report = await applyShare(setup, take({ mode: 'replace', collections: true, home: true, settings: EVERY_GROUP }));
    expect(changedSince(before)).toEqual(['doc:collections-p1', 'doc:home-p1', 'doc:onboarded', 'doc:settings-p1']);
    expect(store.get('doc:collections-p1')).toEqual(setup.perProfile.p1.collections);
    expect(store.get('doc:home-p1')).toEqual(setup.perProfile.p1.home);
    // Sam's settings for the groups Sam shared, Robin's own for the group that is not in the setup, and
    // the external player this PC has: a setup cannot set one, and does not unset one.
    expect(store.get('doc:settings-p1')).toEqual({ audio: { delayMs: 150 }, sources: { autoPlay: 'first', externalPlayer: 'C:\\Tools\\player.exe' }, subtitleStyle: { font: 'Verdana' }, appearance: { accent: 'sky' } });
    expect(report).toMatchObject({ into: 'Robin', from: 'Sam', collections: { added: 3, addedLists: 2, going: 2, goingLists: 1 }, home: { rows: 8 }, settings: ['playback', 'subtitles', 'sources'] });
    expect(report.profiles).toBeUndefined();
    // Robin is still Robin, PIN and all.
    expect(store.get('doc:profiles')).toEqual(before.get('doc:profiles'));
  });

  it('replaces the profiles when they are taken, and says who goes', async () => {
    const setup = theirSetup();
    const plan = planShare(setup, take({ mode: 'replace', profiles: ['pkids'], collections: true }), await readThisPc());
    expect(plan.report.profiles).toEqual({ taken: ['Kids'], noRoom: [], going: ['Robin', 'Guest'], sameName: [] });
    expect(plan.writes.map((w) => w.name)).toEqual(['collections-pkids', 'profiles']);
    expect(plan.writes[1].value).toEqual({ profiles: [KIDS], lastActiveId: 'pkids', autoOpenLast: false });
    // A part that is not ticked is not written for them either.
    expect(planShare(setup, take({ mode: 'replace', profiles: ['p1', 'pkids'] }), await readThisPc()).writes.map((w) => w.name)).toEqual(['profiles']);
  });

  it('replaces keys, sign-ins and servers with the ones in the code', async () => {
    store.set('secret:tracker-p1', { provider: 'simkl', accessToken: 'ROBIN-SIMKL' });
    store.set('secret:servers', { version: 1, servers: [{ id: 'mine', kind: 'emby', name: 'Robin’s Emby', url: 'https://emby.example', token: 't', enabled: true }] });
    const report = await applyShare(theirSetup(), take({ mode: 'replace', keys: true, servers: true }));
    expect(store.get('secret:keys')).toEqual({ tmdbApiKey: 'SAM-TMDB', mdblistApiKey: 'SAM-MDBLIST', ai: { provider: 'gemini', apiKey: 'SAM-AI', model: 'm' } });
    expect(store.get('secret:tracker-p1')).toEqual({ provider: 'trakt', accessToken: 'SAM-TRAKT' });
    expect(doc<{ servers: { name: string }[] }>('secret:servers').servers.map((s) => s.name)).toEqual(['Sam’s Jellyfin']);
    expect(report.keys).toEqual({ taken: ['TMDB key', 'MDBList key', 'AI assistant key', 'Trakt sign-in'], kept: [] });
    expect(report.servers).toEqual({ added: ['Sam’s Jellyfin'], already: [], going: ['Robin’s Emby'], signIn: [] });
  });

  it('takes one group of settings and leaves the others as they are', async () => {
    const before = snapshot();
    const report = await applyShare(theirSetup(), take({ mode: 'replace', settings: ['subtitles'] }));
    expect(changedSince(before)).toEqual(['doc:onboarded', 'doc:settings-p1']);
    // The subtitle look is Sam's; the audio delay, the auto-play rule, the player and the accent are still Robin's.
    expect(store.get('doc:settings-p1')).toEqual({ audio: { delayMs: 40 }, sources: { autoPlay: 'binge', externalPlayer: 'C:\\Tools\\player.exe' }, appearance: { accent: 'sky' }, subtitleStyle: { font: 'Verdana' } });
    expect(report.settings).toEqual(['subtitles']);
    // A group the setup does not have is not taken, however it is ticked.
    expect(planShare(theirSetup(), take({ mode: 'replace', settings: ['appearance'] }), await readThisPc()).writes).toEqual([]);
    // In the place of a profile that is here but not open, it is that profile's other settings that stay.
    const setup = theirSetup();
    setup.profiles.profiles[1] = { ...setup.profiles.profiles[1], id: 'p2' };
    setup.perProfile.p2 = { settings: { audio: { delayMs: 0 }, subtitleStyle: { size: 60 } } };
    frozen = false;
    await applyShare(setup, take({ mode: 'replace', profiles: ['p2'], settings: ['subtitles'] }));
    expect(store.get('doc:settings-p2')).toEqual({ audio: { delayMs: 5 }, languages: { audio: ['fr'] }, subtitleStyle: { size: 60 } });
  });
});

describe('settings in groups', () => {
  const theirs = { playback: { autoPlayNext: false }, audio: { delayMs: 150 }, languages: { audio: ['ja'] }, subtitleStyle: { size: 60 }, sources: { autoPlay: 'first', externalPlayer: 'C:\\planted.exe' }, appearance: { accent: 'rose' } };
  const mine = { playback: { autoPlayNext: true }, audio: { delayMs: 0 }, sources: { autoPlay: 'binge', regex: '2160p', externalPlayer: 'C:\\mine.exe' }, appearance: { accent: 'sky' }, somethingALaterBuildSaves: 1 };

  it('takes whole groups and nothing between them', () => {
    expect(settingsWith(theirs, ['subtitles'], mine)).toEqual({ taken: ['subtitles'], settings: { ...mine, languages: { audio: ['ja'] }, subtitleStyle: { size: 60 } } });
    expect(settingsWith(theirs, ['playback', 'appearance'], mine)?.settings).toEqual({ ...mine, playback: { autoPlayNext: false }, audio: { delayMs: 150 }, appearance: { accent: 'rose' } });
    // The auto-play rule is theirs as a whole (no regex of mine left in it), and the player is still this PC's.
    expect(settingsWith(theirs, ['sources'], mine)?.settings).toEqual({ ...mine, sources: { autoPlay: 'first', externalPlayer: 'C:\\mine.exe' } });
    // With no player set here, theirs does not set one.
    expect(settingsWith(theirs, ['sources'], null)).toEqual({ taken: ['sources'], settings: { sources: { autoPlay: 'first' } } });
  });

  it('with every group taken, is their settings as shared, and still this PC’s player', () => {
    const all = settingsWith(theirs, ['playback', 'subtitles', 'sources', 'appearance'], mine);
    expect(all).toEqual({ taken: ['playback', 'subtitles', 'sources', 'appearance'], settings: { ...theirs, sources: { autoPlay: 'first', externalPlayer: 'C:\\mine.exe' } } });
    expect(settingsWith(theirs, [], mine)).toBeNull();
    expect(settingsWith({ subtitleStyle: { size: 60 } }, ['playback'], mine)).toBeNull();
    expect(settingsWith('nonsense', ['playback'], mine)).toBeNull();
  });
});

describe('a media server that comes without its sign-in', () => {
  const server = (id: string, url: string, more: object = {}) => ({ id, kind: 'jellyfin', name: id, url, token: `token-${id}`, userId: `user-${id}`, enabled: true, ...more });
  const bare = (id: string, url: string, more: object = {}) => ({ id, kind: 'jellyfin', name: id, url, token: '', enabled: false, ...more });

  it('is this PC’s own sign-in to that address when there is one, and a switched-off entry when there is not', () => {
    const mine = [server('mine', 'https://jelly.example'), server('plexHere', 'https://plex.local', { kind: 'plex', machineId: 'M' })];
    const m = mergeServers(mine, [bare('theirs', 'https://jelly.example'), bare('plexThere', 'https://plex.remote', { kind: 'plex', machineId: 'M' }), bare('new', 'https://new.example')]);
    // Both servers that are here stay exactly as they are, signed in as whoever this PC is.
    expect(m.servers.slice(0, 2)).toEqual(mine);
    expect(m.already.map((s) => s.id)).toEqual(['mine', 'plexHere']);
    // What came with the setup and reads from them is pointed at them.
    expect(Object.fromEntries(m.ids)).toEqual({ theirs: 'mine', plexThere: 'plexHere' });
    // The one that is not here arrives switched off, with no sign-in, to be signed in to.
    expect(m.added).toEqual([expect.objectContaining({ id: 'new', token: '', enabled: false, addedAt: expect.any(Number) })]);
  });

  it('gets a sign-in that comes later, in its place and under its id', () => {
    const waiting = [bare('kept-id', 'https://jelly.example'), server('other', 'https://other.example')];
    const m = mergeServers(waiting, [server('theirs', 'https://jelly.example')]);
    expect(m.servers).toEqual([{ ...server('theirs', 'https://jelly.example'), id: 'kept-id' }, waiting[1]]);
    expect(m.added.map((s) => s.id)).toEqual(['kept-id']);
    expect(Object.fromEntries(m.ids)).toEqual({ theirs: 'kept-id' });
  });

  it('does not throw a sign-in away when servers are replaced', () => {
    const mine = [server('mine', 'https://jelly.example'), server('goes', 'https://old.example')];
    const r = replaceServers(mine, [bare('theirs', 'https://jelly.example'), bare('new', 'https://new.example'), server('signed', 'https://third.example')]);
    expect(r.servers).toEqual([mine[0], expect.objectContaining({ id: 'new', token: '', enabled: false }), server('signed', 'https://third.example')]);
    expect(r.going).toEqual([mine[1]]);
    expect(Object.fromEntries(r.ids)).toEqual({ theirs: 'mine' });
  });

  it('arrives switched off, and what reads from it says it needs a sign-in', async () => {
    const setup = theirSetup();
    setup.servers!.servers[0] = { id: 'sj', kind: 'jellyfin', name: 'Sam’s Jellyfin', url: 'https://jelly.example', token: '', enabled: false };
    const report = await applyShare(setup, take({ servers: true, collections: true }));
    expect(doc<{ servers: unknown[] }>('secret:servers').servers).toEqual([expect.objectContaining({ id: 'sj', token: '', enabled: false })]);
    expect(report.servers).toEqual({ added: ['Sam’s Jellyfin'], already: [], going: [], signIn: ['Sam’s Jellyfin'] });
    const note = report.notes.find((n) => n.kind === 'server')!;
    expect(note.count).toBe(2);
    expect(noteText(note, 'Sam')).toBe('2 collections or lists come from a media server this PC will not be signed in to. They show once you sign in to it in Settings → Media servers.');
    // Signed in to that server here already, with an account of this PC's own: nothing is added, and Sam's collections read from it.
    fillThisPc();
    store.set('secret:servers', { version: 1, servers: [{ id: 'own', kind: 'jellyfin', name: 'Jelly', url: 'https://jelly.example', token: 'ROBIN-SERVER', userId: 'robin', enabled: true, addedAt: 1 }] });
    const before = snapshot();
    const own = await applyShare(setup, take({ servers: true, collections: true }));
    expect(store.get('secret:servers')).toEqual(before.get('secret:servers'));
    expect(own.servers).toEqual({ added: [], already: ['Jelly'], going: [], signIn: [] });
    expect(own.notes.filter((n) => n.kind === 'server')).toEqual([]);
    expect(JSON.stringify(store.get('doc:collections-p1'))).toContain('"serverId":"own"');
  });
});

describe('a first start', () => {
  it('uses what is ticked, into the profile every install starts with', async () => {
    store.clear();
    const me = [{ id: 'p1', name: 'Me', color: '#9eb7a4', createdAt: 5 }];
    store.set('doc:profiles', { profiles: me });
    useProfiles.setState({ profiles: me as never[], activeId: 'p1' });
    const setup = theirSetup();
    await applyShare(setup, take({ mode: 'replace', addons: true, collections: true, home: true }));
    expect([...store.keys()].sort()).toEqual(['doc:collections-p1', 'doc:home-p1', 'doc:onboarded', 'doc:profiles', 'secret:addons']);
    expect(store.get('doc:profiles')).toEqual({ profiles: me });
    expect(store.get('doc:collections-p1')).toEqual(setup.perProfile.p1.collections);
    expect(store.get('doc:onboarded')).toBe(true);
  });
});
