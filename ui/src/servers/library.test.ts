import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/native', async () => (await import('./testkit')).nativeMock);

const { calls, callsTo, resetKit, routes, saved } = await import('./testkit');
const { ensureLibraryIndexes, isOnServer, LIBRARY_MAX_AGE_MS, onServers, packEntry, readLibrary, resetLibraryForTests, serverArt, serverView, setLibraryIndex, startLibraryIndex, unpackEntry, useLibrary } = await import('./library');
const { jellyfinAdapter } = await import('./jellyfin');
const { plexAdapter } = await import('./plex');
const { forgetScan } = await import('./scan');
const { serverStreams } = await import('./index');
const { useServers } = await import('./store');
const { useSettings, DEFAULT_SETTINGS } = await import('../state/settings');
type MediaServer = import('./types').MediaServer;
type LibraryEntry = import('./types').LibraryEntry;

const den: MediaServer = { id: 'den', kind: 'jellyfin', name: 'Den', url: 'http://nas:8096', token: 'JT', userId: 'U', enabled: true, addedAt: 1 };
const lounge: MediaServer = { id: 'lounge', kind: 'plex', name: 'Lounge', url: 'http://nas:32400', token: 'PT', machineId: 'M', enabled: true, addedAt: 2 };
const seed = (...servers: MediaServer[]) => useServers.setState({ all: servers, servers, loaded: true, status: {}, checking: {} });
const switches = (patch: Partial<typeof DEFAULT_SETTINGS.servers>) => useSettings.setState({ settings: { ...DEFAULT_SETTINGS, servers: { ...DEFAULT_SETTINGS.servers, ...patch } } });

// The index is kept by listening to every read of a library; started once, as the app does.
startLibraryIndex();

beforeEach(() => {
  resetKit();
  resetLibraryForTests();
  forgetScan('den');
  forgetScan('lounge');
  switches({});
  seed(den, lounge);
});

/** A Jellyfin item as `/Items` gives it with `Fields=ProviderIds`. */
const jf = (id: string, type: 'Movie' | 'Series', ids: Record<string, string>, art = true) => ({ Id: id, Name: id, ServerId: 'srv', Type: type, ProviderIds: ids, ...(art ? { ImageTags: { Primary: `p-${id}`, Logo: `l-${id}` }, BackdropImageTags: [`b-${id}`] } : {}) });
/** A Plex item as `/library/sections/<id>/all?includeGuids=1` gives it. */
const px = (key: string, type: 'movie' | 'show', guids: string[]) => ({ ratingKey: key, type, title: key, thumb: `/library/metadata/${key}/thumb/170`, art: `/library/metadata/${key}/art/170`, Guid: guids.map((id) => ({ id })) });

const MATRIX = { imdb: 'tt0133093', tmdb: 603, tvdb: 169 };

function bothServers() {
  routes.push(
    [
      /nas:8096\/Items\?/,
      () => ({
        body: {
          Items: [
            jf('jm1', 'Movie', { Imdb: MATRIX.imdb, Tmdb: String(MATRIX.tmdb), Tvdb: String(MATRIX.tvdb) }),
            jf('js1', 'Series', { Imdb: 'tt0944947', Tmdb: '1399', Tvdb: '121361' }),
            // Known to the server by TMDB id only.
            jf('jm2', 'Movie', { Tmdb: '27205' }, false),
            // A home video: on the server, known to nobody else.
            jf('jm3', 'Movie', {}),
            // Not a title.
            { Id: 'box', Name: 'A box set', Type: 'BoxSet' },
          ],
        },
      }),
    ],
    [/nas:32400\/library\/sections$/, () => ({ body: { MediaContainer: { Directory: [{ key: '1', title: 'Films', type: 'movie' }, { key: '2', title: 'Shows', type: 'show' }, { key: '3', title: 'Music', type: 'artist' }] } } })],
    [/nas:32400\/library\/sections\/1\/all/, () => ({ body: { MediaContainer: { totalSize: 2, Metadata: [px('101', 'movie', [`imdb://${MATRIX.imdb}`, `tmdb://${MATRIX.tmdb}`]), px('102', 'movie', ['tvdb://5555'])] } } })],
    [/nas:32400\/library\/sections\/2\/all/, () => ({ body: { MediaContainer: { totalSize: 1, Metadata: [px('201', 'show', ['imdb://tt0903747', 'tmdb://1396', 'tvdb://81189'])] } } })],
  );
}

describe('reading a server’s library', () => {
  it('reads Jellyfin in pages of a thousand until a short page', async () => {
    const page = (from: number, n: number) => Array.from({ length: n }, (_, i) => jf(`m${from + i}`, 'Movie', { Imdb: `tt${1000000 + from + i}` }));
    routes.push([/nas:8096\/Items\?/, (call) => ({ body: { Items: Number(new URL(call.url).searchParams.get('StartIndex')) === 0 ? page(0, 1000) : page(1000, 250) } })]);
    const entries = await jellyfinAdapter.scan(den);
    expect(entries).toHaveLength(1250);
    const asked = callsTo(/\/Items\?/).map((c) => new URL(c.url).searchParams);
    expect(asked.map((p) => [p.get('StartIndex'), p.get('Limit')])).toEqual([['0', '1000'], ['1000', '1000']]);
    // Only what the index needs is asked for: the ids, and one tag per kind of picture.
    expect([asked[0].get('Fields'), asked[0].get('EnableUserData'), asked[0].get('IncludeItemTypes'), asked[0].get('Recursive')]).toEqual(['ProviderIds', 'false', 'Movie,Series', 'true']);
    expect(entries[0]).toEqual({ item: 'm0', type: 'movie', imdb: 'tt1000000', tmdb: undefined, tvdb: undefined, poster: 'p-m0', backdrop: 'b-m0', logo: 'l-m0' });
  });

  it('reads each Plex library in pages, movies and shows only', async () => {
    bothServers();
    const entries = await plexAdapter.scan(lounge);
    expect(entries.map((e) => [e.item, e.type, e.imdb, e.tmdb, e.tvdb])).toEqual([
      ['101', 'movie', MATRIX.imdb, MATRIX.tmdb, undefined],
      ['102', 'movie', undefined, undefined, 5555],
      ['201', 'series', 'tt0903747', 1396, 81189],
    ]);
    const first = callsTo(/sections\/1\/all/)[0];
    expect(first.headers).toMatchObject({ 'X-Plex-Container-Start': '0', 'X-Plex-Container-Size': '500', 'X-Plex-Token': 'PT' });
    expect(new URL(first.url).searchParams.get('includeGuids')).toBe('1');
    // The music library is never asked.
    expect(callsTo(/sections\/3/)).toHaveLength(0);
  });

  it('keeps going past a full Plex page until the library’s count is reached', async () => {
    const page = (from: number, n: number) => Array.from({ length: n }, (_, i) => px(String(from + i), 'movie', [`tmdb://${from + i + 1}`]));
    routes.push(
      [/library\/sections$/, () => ({ body: { MediaContainer: { Directory: [{ key: '1', title: 'Films', type: 'movie' }] } } })],
      [/sections\/1\/all/, (call) => ({ body: { MediaContainer: { totalSize: 620, Metadata: call.headers?.['X-Plex-Container-Start'] === '0' ? page(0, 500) : page(500, 120) } } })],
    );
    expect(await plexAdapter.scan(lounge)).toHaveLength(620);
    expect(callsTo(/sections\/1\/all/).map((c) => c.headers?.['X-Plex-Container-Start'])).toEqual(['0', '500']);
  });
});

describe('the library index', () => {
  it('is built from a read, counted, and saved without anything that signs in', async () => {
    bothServers();
    expect(await readLibrary('den')).toMatchObject({ movies: 3, shows: 1 });
    expect(await readLibrary('lounge')).toMatchObject({ movies: 2, shows: 1 });
    expect(useLibrary.getState().ready).toBe(true);
    expect(useLibrary.getState().reading).toEqual({});
    const file = JSON.stringify([saved.get('doc:server-library-den'), saved.get('doc:server-library-lounge')]);
    expect(file).toContain(MATRIX.imdb);
    expect(file).not.toContain('JT');
    expect(file).not.toContain('PT');
    expect(file).not.toContain('nas:');
  });

  it('finds a title by its IMDb, TMDB or TVDB id, as a title or as one of its episodes', async () => {
    bothServers();
    await readLibrary('den');
    for (const id of [MATRIX.imdb, `tmdb:${MATRIX.tmdb}`, `tvdb:${MATRIX.tvdb}`, `imdb:${MATRIX.imdb}`, `TMDB:${MATRIX.tmdb}`]) expect(isOnServer(id, 'movie'), id).toBe(true);
    for (const id of ['tt0944947', 'tmdb:1399', 'tvdb:121361', 'tt0944947:1:2', 'tmdb:1399:3:9']) expect(isOnServer(id, 'series'), id).toBe(true);
    // The title the server knows by its TMDB id alone.
    expect(isOnServer('tmdb:27205', 'movie')).toBe(true);
    // Not there; and TMDB numbers films and shows separately, so film 1399 is not show 1399.
    for (const [id, type] of [['tt9999999', 'movie'], ['tmdb:1399', 'movie'], ['tmdb:603', 'series'], ['kitsu:1', 'series'], ['', 'movie']]) expect(isOnServer(id, type), `${type} ${id}`).toBe(false);
  });

  it('knows a server’s own items, and nothing of a server that is not in use', async () => {
    bothServers();
    await readLibrary('den');
    expect(onServers('srv:den:jm3', 'movie').map((h) => h.entry.item)).toEqual(['jm3']);
    expect(isOnServer('srv:den:anything', 'movie')).toBe(true);
    expect(isOnServer('srv:gone:1', 'movie')).toBe(false);
    // Switched off: its titles are no longer "on a server", and come back with it.
    useServers.getState().update('den', { enabled: false });
    expect(isOnServer(MATRIX.imdb, 'movie')).toBe(false);
    expect(isOnServer('srv:den:jm3', 'movie')).toBe(false);
    useServers.getState().update('den', { enabled: true });
    expect(isOnServer(MATRIX.imdb, 'movie')).toBe(true);
  });

  it('answers with both servers for a title that is on two, in the servers’ order', async () => {
    bothServers();
    await readLibrary('den');
    await readLibrary('lounge');
    expect(onServers(`tmdb:${MATRIX.tmdb}`, 'movie').map((h) => [h.serverId, h.entry.item])).toEqual([
      ['den', 'jm1'],
      ['lounge', '101'],
    ]);
    // On one of them only.
    expect(onServers('tvdb:5555', 'movie').map((h) => h.serverId)).toEqual(['lounge']);
    expect(onServers('tt0903747', 'series').map((h) => h.serverId)).toEqual(['lounge']);
    // One server off: the other still has it.
    useServers.getState().update('den', { enabled: false });
    expect(onServers(MATRIX.imdb, 'movie').map((h) => h.serverId)).toEqual(['lounge']);
  });

  it('is replaced by the next read: what left the server leaves the index', async () => {
    bothServers();
    await readLibrary('den');
    expect(isOnServer('tt0944947', 'series')).toBe(true);
    routes.unshift([/nas:8096\/Items\?/, () => ({ body: { Items: [jf('jm9', 'Movie', { Imdb: 'tt7777777' })] } })]);
    expect(await readLibrary('den')).toMatchObject({ movies: 1, shows: 0 });
    expect(isOnServer('tt0944947', 'series')).toBe(false);
    expect(isOnServer('tt7777777', 'movie')).toBe(true);
  });

  it('is kept up for free when a library is read to find a source', async () => {
    bothServers();
    routes.push([/nas:8096\/Items\/jm1\?/, () => ({ body: { Id: 'jm1', Name: 'Film', Type: 'Movie', MediaSources: [{ Id: 'ms', Size: 1024 ** 3, MediaStreams: [] }] } })]);
    expect(await serverStreams(den, 'movie', MATRIX.imdb)).toHaveLength(1);
    expect(isOnServer(`tvdb:${MATRIX.tvdb}`, 'movie')).toBe(true);
    expect(saved.has('doc:server-library-den')).toBe(true);
  });

  it('says why a read failed, and keeps what it had', async () => {
    bothServers();
    await readLibrary('den');
    routes.unshift([/nas:8096\/Items\?/, () => 'timeout']);
    expect(await readLibrary('den')).toBeNull();
    expect(useLibrary.getState().failed.den).toBe('Den took too long to answer.');
    expect(isOnServer(MATRIX.imdb, 'movie')).toBe(true);
  });

  it('is void once the server is removed or signed in to as someone else', async () => {
    bothServers();
    await readLibrary('den');
    await readLibrary('lounge');
    useServers.getState().update('den', { token: 'JT2', userId: 'OTHER' });
    expect(isOnServer('tt0944947', 'series')).toBe(false);
    expect(saved.has('doc:server-library-den')).toBe(false);
    useServers.getState().remove('lounge');
    expect(isOnServer('tt0903747', 'series')).toBe(false);
    expect(useLibrary.getState().info).toEqual({});
  });
});

describe('when the index is read', () => {
  /** A start of ROVE: nothing in memory, perhaps an index saved by an earlier run, one server. */
  const start = async (savedAt: number | null, on: Partial<typeof DEFAULT_SETTINGS.servers>) => {
    await ensureLibraryIndexes();
    resetLibraryForTests();
    if (savedAt !== null) saved.set('doc:server-library-den', { version: 1, at: savedAt, entries: [packEntry({ item: 'old', type: 'movie', imdb: 'tt1111111' })] });
    switches(on);
    seed(den);
    await ensureLibraryIndexes();
  };

  it('loads what was saved and asks the server nothing while no switch needs it', async () => {
    await start(Date.now() - 2 * LIBRARY_MAX_AGE_MS, {});
    expect(isOnServer('tt1111111', 'movie')).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('reads again when a switch needs it and the saved index is older than six hours', async () => {
    bothServers();
    await start(Date.now() - LIBRARY_MAX_AGE_MS - 1000, { badge: true });
    expect(callsTo(/\/Items\?/)).toHaveLength(1);
    expect(isOnServer('tt1111111', 'movie')).toBe(false);
    expect(isOnServer(MATRIX.imdb, 'movie')).toBe(true);
  });

  it('leaves an index younger than that alone', async () => {
    await start(Date.now() - LIBRARY_MAX_AGE_MS + 60_000, { onlyMine: true });
    expect(calls).toHaveLength(0);
    expect(isOnServer('tt1111111', 'movie')).toBe(true);
  });

  it('reads a server that has no index yet as soon as a switch needs one', async () => {
    bothServers();
    await start(null, {});
    expect(calls).toHaveLength(0);
    switches({ artwork: true });
    await ensureLibraryIndexes();
    expect(isOnServer(MATRIX.imdb, 'movie')).toBe(true);
  });

  it('goes through the servers once more when a switch is turned on while it is already at it', async () => {
    bothServers();
    await start(null, {});
    const running = ensureLibraryIndexes();
    switches({ badge: true });
    await Promise.all([running, ensureLibraryIndexes()]);
    expect(isOnServer(MATRIX.imdb, 'movie')).toBe(true);
  });
});

describe('only show my servers’ content', () => {
  const titles = [
    { id: MATRIX.imdb, type: 'movie', name: 'On both' },
    { id: 'tmdb:27205', type: 'movie', name: 'On Den by TMDB id' },
    { id: 'tt9999999', type: 'movie', name: 'On neither' },
    { id: 'tmdb:1399', type: 'series', name: 'A show on Den' },
    { id: 'tmdb:1399', type: 'movie', name: 'A film with the same number' },
    { id: 'srv:den:jm3', type: 'movie', name: 'A home video' },
  ];

  beforeEach(async () => {
    bothServers();
    await readLibrary('den');
    await readLibrary('lounge');
  });

  it('hands lists back untouched while the switches are off', () => {
    const view = serverView({ onlyMine: false, artwork: false, ready: true });
    expect(view.filtering).toBe(false);
    expect(view.titles(titles)).toBe(titles);
    expect(view.has('tt9999999', 'movie')).toBe(true);
  });

  it('leaves out what no server has, from titles, cards and anything else with an id', () => {
    const view = serverView({ onlyMine: true, artwork: false, ready: true });
    expect(view.filtering).toBe(true);
    expect(view.titles(titles).map((t) => t.name)).toEqual(['On both', 'On Den by TMDB id', 'A show on Den', 'A home video']);
    expect(view.cards(titles.map((t) => ({ metaId: t.id, type: t.type, name: t.name }))).map((t) => t.name)).toEqual(['On both', 'On Den by TMDB id', 'A show on Den', 'A home video']);
    // Search hits carry a TMDB number and a type.
    const hits = [{ tmdbId: 603, type: 'movie' }, { tmdbId: 604, type: 'movie' }, { tmdbId: 1396, type: 'series' }];
    expect(view.keep(hits, (h) => `tmdb:${h.tmdbId}`, (h) => h.type).map((h) => h.tmdbId)).toEqual([603, 1396]);
    expect(view.has('tt9999999', 'movie')).toBe(false);
  });

  it('gives back the same list when nothing had to go, so nothing redraws for it', () => {
    const view = serverView({ onlyMine: true, artwork: false, ready: true });
    const mine = titles.slice(0, 2);
    expect(view.titles(mine)).toBe(mine);
  });

  it('follows the servers: a title only on a server that is switched off goes', () => {
    const view = () => serverView({ onlyMine: true, artwork: false, ready: true });
    const onLounge = [{ id: 'tt0903747', type: 'series' }];
    expect(view().titles(onLounge)).toHaveLength(1);
    useServers.getState().update('lounge', { enabled: false });
    expect(view().titles(onLounge)).toHaveLength(0);
  });

  it('leaves everything in while no library has been read yet', () => {
    const view = serverView({ onlyMine: true, artwork: true, ready: false });
    expect(view.filtering).toBe(false);
    expect(view.titles(titles)).toBe(titles);
  });
});

describe('the server’s artwork', () => {
  beforeEach(async () => {
    bothServers();
    await readLibrary('den');
    await readLibrary('lounge');
  });

  it('builds a title’s pictures from what the index kept, at the address in use now', () => {
    expect(serverArt('tmdb:1399', 'series')).toEqual({
      poster: 'http://nas:8096/Items/js1/Images/Primary?maxHeight=600&quality=90&tag=p-js1',
      background: 'http://nas:8096/Items/js1/Images/Backdrop/0?maxWidth=1920&quality=90&tag=b-js1',
      logo: 'http://nas:8096/Items/js1/Images/Logo?maxWidth=800&quality=90&tag=l-js1',
    });
    // The server moved to another address: so do its pictures.
    useServers.getState().update('den', { url: 'https://media.example.com' });
    expect(serverArt('tmdb:1399', 'series')?.poster).toBe('https://media.example.com/Items/js1/Images/Primary?maxHeight=600&quality=90&tag=p-js1');
    expect(serverArt('tt0903747', 'series')?.poster).toContain('http://nas:32400/photo/:/transcode?');
    expect(serverArt('tt9999999', 'movie')).toBeUndefined();
  });

  it('goes to the next server when the first one has the title without pictures', () => {
    setLibraryIndex(den, [{ item: 'bare', type: 'movie', imdb: MATRIX.imdb }]);
    expect(serverArt(MATRIX.imdb, 'movie')?.poster).toContain('nas:32400');
  });

  it('changes pictures only where the server has one, and only when switched on', () => {
    const items = [
      { id: 'tmdb:1399', type: 'series', poster: 'https://image.tmdb.org/t/p/w342/got.jpg', background: 'https://image.tmdb.org/t/p/w1280/got.jpg' },
      { id: 'tmdb:27205', type: 'movie', poster: 'https://image.tmdb.org/t/p/w342/inception.jpg' },
      { id: 'tt9999999', type: 'movie', poster: 'https://image.tmdb.org/t/p/w342/other.jpg' },
    ];
    const off = serverView({ onlyMine: false, artwork: false, ready: true });
    expect(off.titles(items)).toBe(items);
    const on = serverView({ onlyMine: false, artwork: true, ready: true });
    const shown = on.titles(items);
    expect(shown).toHaveLength(3);
    expect(shown[0].poster).toContain('/Items/js1/Images/Primary');
    expect(shown[0].background).toContain('/Items/js1/Images/Backdrop/0');
    // On the server, which has no picture for it: TMDB's stays.
    expect(shown[1]).toBe(items[1]);
    expect(shown[2]).toBe(items[2]);
  });

  it('leaves a server’s own titles with that server’s pictures, also when another server has the title first', () => {
    // From Lounge's library, and on Den as well (which comes first among the servers).
    const fromLounge = [{ id: MATRIX.imdb, type: 'movie', poster: 'http://nas:32400/photo/:/transcode?url=x&X-Plex-Token=PT', serverItemId: '101' }];
    const view = serverView({ onlyMine: true, artwork: true, ready: true });
    expect(view.titles(fromLounge)).toBe(fromLounge);
  });
});

describe('what the index costs', () => {
  it('for 5,000 films and 500 shows stays well under a megabyte saved and answers in microseconds', () => {
    const hex = (n: number) => n.toString(16).padStart(32, '0');
    const made = (n: number, type: 'movie' | 'series', plex: boolean): LibraryEntry => ({
      item: plex ? String(10000 + n) : hex(n * 7919),
      type,
      imdb: `tt${String(1000000 + n).padStart(7, '0')}`,
      tmdb: 100000 + n,
      tvdb: 200000 + n,
      poster: plex ? `/library/metadata/${10000 + n}/thumb/1700000000` : hex(n * 104729),
      backdrop: plex ? `/library/metadata/${10000 + n}/art/1700000000` : hex(n * 1299709),
      logo: plex ? undefined : hex(n * 15485863),
    });
    const library = (plex: boolean) => [...Array.from({ length: 5000 }, (_, i) => made(i, 'movie', plex)), ...Array.from({ length: 500 }, (_, i) => made(5000 + i, 'series', plex))];
    const size = (entries: LibraryEntry[]) => JSON.stringify({ version: 1, at: Date.now(), entries: entries.map(packEntry) }).length;
    const jellyfin = library(false);
    const plex = library(true);
    const sizes = { jellyfinKB: Math.round(size(jellyfin) / 1024), plexKB: Math.round(size(plex) / 1024) };
    expect(jellyfin.map(packEntry).map(unpackEntry)).toEqual(jellyfin);

    seed(den);
    const t0 = performance.now();
    setLibraryIndex(den, jellyfin);
    const buildMs = performance.now() - t0;
    const view = serverView({ onlyMine: true, artwork: false, ready: true });
    const page = Array.from({ length: 50 }, (_, i) => ({ id: i % 2 ? `tmdb:${100000 + i * 97}` : `tt${9000000 + i}`, type: 'movie' }));
    const t1 = performance.now();
    for (let i = 0; i < 1000; i++) view.titles(page);
    const pageMs = (performance.now() - t1) / 1000;
    console.info(`library index for 5,000 films and 500 shows: saved ${sizes.jellyfinKB} KB (Jellyfin/Emby), ${sizes.plexKB} KB (Plex); lookups built in ${buildMs.toFixed(1)} ms; a page of 50 filtered in ${(pageMs * 1000).toFixed(0)} µs`);
    expect(view.titles(page)).toHaveLength(25);
    expect(sizes.jellyfinKB).toBeLessThan(1024);
    expect(sizes.plexKB).toBeLessThan(1024);
    expect(buildMs).toBeLessThan(500);
    expect(pageMs).toBeLessThan(5);
  });
});
