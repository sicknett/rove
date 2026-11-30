import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/native', async () => (await import('./testkit')).nativeMock);

const { resetKit, routes, saved } = await import('./testkit');
const { hasServerRow, reconcileServerRows, removeServerRow, serverRow, serverRowId, serverRowKey, setServerRow, tokenless, writeServerRow } = await import('./homeRow');
const { useServers } = await import('./store');
const { canReadSource, useCollections } = await import('../state/collections');
const { useProfiles } = await import('../state/profiles');
type MediaServer = import('./types').MediaServer;
type ServerList = import('./types').ServerList;

const den: MediaServer = {
  id: 'den',
  kind: 'jellyfin',
  name: 'Den',
  url: 'http://nas:8096',
  token: 'JT',
  userId: 'U',
  enabled: true,
  addedAt: 1,
  libraries: [
    { id: 'L2', name: 'Shows', type: 'series', image: 'http://nas:8096/Items/L2/Images/Primary?maxWidth=640&quality=90&tag=t2' },
    { id: 'L1', name: 'Movies', type: 'movie' },
    { id: 'L3', name: 'Home videos', type: 'mixed' },
  ],
};
const lounge: MediaServer = { id: 'lounge', kind: 'plex', name: 'Lounge', url: 'http://nas:32400', token: 'PLEXTOKEN', machineId: 'M', enabled: true, addedAt: 2, libraries: [{ id: '1', name: 'Films', type: 'movie' }] };
const lists: ServerList[] = [
  { id: 'bs1', kind: 'collection', name: 'Alien Collection', itemCount: 6, poster: 'http://nas:8096/Items/bs1/Images/Primary?maxHeight=600&quality=90&tag=p' },
  { id: 'pl1', kind: 'playlist', name: 'Friday night' },
];

const seed = (...servers: MediaServer[]) => useServers.setState({ all: servers, servers, loaded: true, status: {}, checking: {} });
const profile = (id: string) => {
  useProfiles.setState({ loaded: true, activeId: id, profiles: [{ id: 'p1', name: 'Me', color: '#fff', createdAt: 1 }, { id: 'p2', name: 'Kid', color: '#000', createdAt: 2 }] });
  // The profile's collections as App leaves them after loading and seeding.
  saved.set(`doc:collections-seeded-${id}`, true);
  useCollections.setState({ loaded: true, saved: [], collections: [], lists: [] });
};
const row = (id: string) => useCollections.getState().saved.find((c) => c.id === serverRowId(id));

beforeEach(() => {
  resetKit();
  profile('p1');
  seed(den, lounge);
  routes.push(
    [/nas:8096\/Items\?/, () => ({ body: { Items: [{ Id: 'pl1', Name: 'Friday night', Type: 'Playlist', MediaType: 'Video' }, { Id: 'bs1', Name: 'Alien Collection', Type: 'BoxSet', ChildCount: 6, ImageTags: { Primary: 'p' } }] } })],
    [/nas:32400\/playlists/, () => ({ body: { MediaContainer: { Metadata: [] } } })],
    [/nas:32400\/library\/sections\/1\/collections/, () => ({ body: { MediaContainer: { Metadata: [{ ratingKey: '900', type: 'collection', subtype: 'movie', title: 'Pixar', thumb: '/library/collections/900/composite/1' }] } } })],
  );
});

describe('a server’s row on Home', () => {
  it('has a tile per library in the server’s order, then its collections and playlists', () => {
    const c = serverRow(den, lists);
    expect(c.id).toBe('server_den');
    expect(serverRowKey('den')).toBe('collection_server_den');
    expect(c.title).toBe('Den');
    expect(c.folders.map((f) => [f.id, f.title])).toEqual([
      ['lib_L2', 'Shows'],
      ['lib_L1', 'Movies'],
      ['lib_L3', 'Home videos'],
      ['collection_bs1', 'Alien Collection'],
      ['playlist_pl1', 'Friday night'],
    ]);
  });

  it('opens a library through the server’s own catalog and a list through the list reader, both of which ROVE can read', () => {
    const c = serverRow(den, lists);
    expect(c.folders[0].sources).toEqual([{ provider: 'addon', addonId: 'server:den', type: 'series', catalogId: 'lib_L2', title: 'Shows' }]);
    // A mixed library is read as the server's films-and-shows catalog, as its own row on Home is.
    expect(c.folders[2].sources![0]).toMatchObject({ addonId: 'server:den', type: 'movie', catalogId: 'lib_L3' });
    expect(c.folders[3].sources).toEqual([{ provider: 'server', serverId: 'den', serverListId: 'bs1', serverListKind: 'collection', title: 'Alien Collection' }]);
    expect(c.folders[4].sources![0]).toMatchObject({ provider: 'server', serverListId: 'pl1', serverListKind: 'playlist' });
    for (const f of c.folders) expect(canReadSource(f.sources![0]), f.id).toBe(true);
  });

  it('never puts a picture address with a sign-in in it into the row', () => {
    expect(tokenless('http://nas:8096/Items/1/Images/Primary?tag=x', den)).toBe('http://nas:8096/Items/1/Images/Primary?tag=x');
    expect(tokenless('http://nas:32400/photo/:/transcode?url=%2Fa&X-Plex-Token=PLEXTOKEN', lounge)).toBeUndefined();
    expect(tokenless('http://nas:8096/Items/1/Images/Primary?api_key=abc', den)).toBeUndefined();
    expect(tokenless('http://nas/pic?sig=PLEXTOKEN', lounge)).toBeUndefined();
    expect(tokenless(undefined, den)).toBeUndefined();
    const plexLists: ServerList[] = [{ id: '900', kind: 'collection', name: 'Pixar', poster: 'http://nas:32400/photo/:/transcode?width=342&url=%2Flibrary&X-Plex-Token=PLEXTOKEN' }];
    const c = serverRow(lounge, plexLists);
    expect(c.folders.map((f) => f.coverImageUrl)).toEqual([null, null]);
    expect(JSON.stringify(c)).not.toContain('PLEXTOKEN');
    // Jellyfin pictures need no sign-in, so they are the tiles' covers.
    expect(serverRow(den, lists).folders.map((f) => f.coverImageUrl)).toEqual([den.libraries![0].image, null, null, lists[0].poster, null]);
  });

  it('follows the server when rewritten, keeping the name and tile shapes the person chose', () => {
    const before = serverRow(den, lists);
    const edited = { ...before, title: 'My NAS', pinToTop: false, folders: before.folders.map((f) => (f.id === 'lib_L1' ? { ...f, tileShape: 'poster', hideTitle: true } : f)) };
    const after = serverRow({ ...den, name: 'Den (renamed)', libraries: [den.libraries![1], { id: 'L9', name: 'Anime', type: 'series' }] }, [lists[1]], edited);
    expect(after.title).toBe('My NAS');
    expect(after.pinToTop).toBe(false);
    expect(after.folders.map((f) => f.id)).toEqual(['lib_L1', 'lib_L9', 'playlist_pl1']);
    expect(after.folders[0]).toMatchObject({ tileShape: 'poster', hideTitle: true });
    expect(after.folders[1].tileShape).toBe('landscape');
  });
});

describe('putting the row into a profile', () => {
  it('is written with the server’s lists when the switch is turned on, and taken out when it is turned off', async () => {
    expect(await setServerRow('den', true)).toBe(true);
    expect(useServers.getState().all[0]).toMatchObject({ homeRow: true, homeRowIn: ['p1'] });
    expect(row('den')!.folders.map((f) => f.id)).toEqual(['lib_L2', 'lib_L1', 'lib_L3', 'collection_bs1', 'playlist_pl1']);
    // Saved with the profile's collections, with no token in it.
    expect(JSON.stringify(saved.get('doc:collections-p1'))).toContain('server_den');
    expect(JSON.stringify(saved.get('doc:collections-p1'))).not.toContain('JT');
    await setServerRow('den', false);
    expect(hasServerRow('den')).toBe(false);
    expect(useServers.getState().all[0].homeRow).toBe(false);
  });

  it('makes the row from the libraries alone when the server’s lists cannot be read', async () => {
    routes.unshift([/nas:8096\/Items\?/, () => 'timeout']);
    expect(await writeServerRow('den')).toBe(true);
    expect(row('den')!.folders.map((f) => f.id)).toEqual(['lib_L2', 'lib_L1', 'lib_L3']);
  });

  it('gives a profile the row once: one that deleted it does not get it back', async () => {
    seed({ ...den, homeRow: true, homeRowIn: [] }, lounge);
    await reconcileServerRows();
    expect(hasServerRow('den')).toBe(true);
    expect(useServers.getState().all[0].homeRowIn).toEqual(['p1']);
    // Deleted by the person, in the collection editor.
    useCollections.getState().remove(serverRowId('den'));
    await reconcileServerRows();
    expect(hasServerRow('den')).toBe(false);
    // Another profile that uses the server gets it when it is opened.
    profile('p2');
    await reconcileServerRows();
    expect(hasServerRow('den')).toBe(true);
    expect(useServers.getState().all[0].homeRowIn).toEqual(['p1', 'p2']);
  });

  it('takes the row out while the server is switched off or not this profile’s, and puts it back after', async () => {
    seed({ ...den, homeRow: true, homeRowIn: [] });
    await reconcileServerRows();
    expect(hasServerRow('den')).toBe(true);
    useServers.getState().update('den', { enabled: false });
    await reconcileServerRows();
    expect(hasServerRow('den')).toBe(false);
    useServers.getState().update('den', { enabled: true });
    await reconcileServerRows();
    expect(hasServerRow('den')).toBe(true);
    // Limited to the other profile: this one loses the row.
    useServers.getState().update('den', { profiles: ['p2'] });
    await reconcileServerRows();
    expect(hasServerRow('den')).toBe(false);
  });

  it('removes the row of a server that is gone, and tells what it removed', async () => {
    await setServerRow('den', true);
    expect(removeServerRow('den')?.id).toBe('server_den');
    await setServerRow('den', true);
    useServers.getState().remove('den');
    await reconcileServerRows();
    expect(hasServerRow('den')).toBe(false);
  });

  it('waits for a new profile’s own collections before adding to them', async () => {
    // A profile on its very first start: its own collections are not in yet.
    profile('p3');
    saved.delete('doc:collections-seeded-p3');
    seed({ ...den, homeRow: true, homeRowIn: [] });
    vi.useFakeTimers();
    try {
      const done = reconcileServerRows();
      await vi.advanceTimersByTimeAsync(4100);
      // Still empty, so the first start can fill it with what ROVE ships.
      expect(useCollections.getState().saved).toEqual([]);
      saved.set('doc:collections-seeded-p3', true);
      await vi.advanceTimersByTimeAsync(2100);
      await done;
      expect(hasServerRow('den')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
