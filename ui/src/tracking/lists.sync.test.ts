import { beforeEach, describe, expect, it, vi } from 'vitest';

// How lists kept somewhere besides this PC are merged and sent: the watchlist, the favourites
// and the dropped shows, with a tracker, with another place for the watchlist, and with none.

const routes: [RegExp, (req: { url: string; method?: string; body?: string }) => { status?: number; body: unknown }][] = [];
const calls: { url: string; method?: string; body?: unknown }[] = [];

vi.mock('../lib/native', () => ({
  NetworkError: class extends Error {},
  nativeFetch: vi.fn(async (req: { url: string; method?: string; body?: string }) => {
    calls.push({ url: req.url, method: req.method, body: req.body ? JSON.parse(req.body) : undefined });
    const hit = routes.find(([re]) => re.test(req.url));
    const r: { status?: number; body: unknown } = hit ? hit[1](req) : { status: 404, body: {} };
    return { status: r.status ?? 200, url: req.url, headers: {}, body: JSON.stringify(r.body) };
  }),
  docs: { read: vi.fn(async () => null), write: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) },
  secrets: { read: vi.fn(async () => null), write: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) },
  debouncedWriter: () => ({ save: () => undefined, flush: async () => undefined }),
}));
vi.mock('../ui/toast', () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }));
vi.stubEnv('VITE_TRAKT_CLIENT_ID', 'trakt-id');

const { changeListPlace, favouritesPlace, mergedDropped, mergedTitleList, sendListToPlace, syncNow, useTracker, watchlistPlace } = await import('./sync');
const { useHistory } = await import('../state/history');
const { useKeys } = await import('../state/keys');
const { useProfiles } = await import('../state/profiles');
const { DEFAULT_SETTINGS, useSettings } = await import('../state/settings');
type LibraryItem = import('../state/history').LibraryItem;
type DroppedShow = import('../state/history').DroppedShow;

const item = (metaId: string, extra: Partial<LibraryItem> = {}): LibraryItem => ({ metaId, type: 'movie', addedAt: 1000, ...extra });
const byKey = (list: LibraryItem[]) => Object.fromEntries(list.map((i) => [i.metaId, i]));
const dropped = (metaId: string, extra: Partial<DroppedShow> = {}): DroppedShow => ({ metaId, type: 'series', at: 1000, ...extra });
const none = new Map<string, never>();

beforeEach(async () => {
  routes.length = 0;
  calls.length = 0;
  useProfiles.setState({ loaded: true, activeId: 'p1', profiles: [{ id: 'p1', name: 'Me', color: '#fff', createdAt: 1 }] });
  await useHistory.getState().load();
  useSettings.setState({ settings: structuredClone(DEFAULT_SETTINGS), loaded: true });
  useKeys.setState({ mdblistApiKey: null });
  useTracker.setState({ account: null, apiKey: null, state: 'off', message: null, counts: null, lastSyncAt: null, listNote: null });
});

describe('a list a tracker sends, merged into the one kept here', () => {
  it('adds what the tracker has, keeps what is only here, and keeps what is known here about a title', () => {
    const local = byKey([item('tt1', { name: 'Mine', poster: 'p.jpg', addedAt: 5 }), item('tt2')]);
    const next = mergedTitleList(local, [{ metaId: 'tt1', type: 'movie', name: 'Theirs', addedAt: 99 }, { metaId: 'tt3', type: 'movie', name: 'New', addedAt: 7 }], true, none)!;
    expect(Object.keys(next).sort()).toEqual(['tt1', 'tt2', 'tt3']);
    expect(next.tt1).toMatchObject({ name: 'Mine', poster: 'p.jpg', addedAt: 5, synced: true });
    expect(next.tt3).toMatchObject({ name: 'New', addedAt: 7, synced: true });
    // Only here, never sent: it stays, and is still not known to the tracker.
    expect(next.tt2.synced).toBeUndefined();
  });

  it('removes a title the tracker had and no longer lists, but only on the word of a whole list', () => {
    const local = byKey([item('tt1', { synced: true }), item('tt2', { synced: true })]);
    expect(Object.keys(mergedTitleList(local, [{ metaId: 'tt1', type: 'movie' }], true, none)!)).toEqual(['tt1']);
    // A list that may be cut short removes nothing.
    expect(mergedTitleList(local, [{ metaId: 'tt1', type: 'movie' }], false, none)).toBeNull();
  });

  it('leaves alone what is waiting to be sent: an add not there yet, a removal not there yet', () => {
    const local = byKey([item('tt1', { synced: true })]);
    // Removed here, the removal not sent: the tracker still lists it, and it stays removed.
    expect(mergedTitleList({}, [{ metaId: 'tt9', type: 'movie' }], true, new Map([['tt9', 'remove' as const]]))).toBeNull();
    // Taken off and put back here while the tracker dropped it: the add that is waiting wins.
    expect(mergedTitleList(local, [], true, new Map([['tt1', 'add' as const]]))).toBeNull();
  });

  it('does not take a long list suddenly reported empty for a list that was cleared', () => {
    const local = byKey(Array.from({ length: 12 }, (_, i) => item(`tt${i}`, { synced: true })));
    expect(mergedTitleList(local, [], true, none)).toBeNull();
    // A short one can really have been emptied.
    const few = byKey([item('tt1', { synced: true }), item('tt2', { synced: true })]);
    expect(mergedTitleList(few, [], true, none)).toEqual({});
  });

  it('changes nothing when the tracker says what is already known', () => {
    const first = mergedTitleList(byKey([item('tt1', { name: 'A' })]), [{ metaId: 'tt1', type: 'movie', name: 'A' }], true, none)!;
    expect(first.tt1.synced).toBe(true);
    // The same answer again: nothing to write, nothing to draw again.
    expect(mergedTitleList(first, [{ metaId: 'tt1', type: 'movie', name: 'A' }], true, none)).toBeNull();
  });
});

describe('dropped shows a tracker sends', () => {
  it('are added, a show taken up again there comes back, and one dropped only here stays', () => {
    const local = { tt1: dropped('tt1', { synced: true }), tt2: dropped('tt2'), tt3: dropped('tt3', { synced: true, name: 'Kept' }) };
    const next = mergedDropped(local, [{ metaId: 'tt3', type: 'series', at: 5 }, { metaId: 'tt4', type: 'series', name: 'New', at: 77 }], true, new Map())!;
    // tt1 was dropped there and is not any more; tt2 was never sent.
    expect(Object.keys(next).sort()).toEqual(['tt2', 'tt3', 'tt4']);
    expect(next.tt3).toMatchObject({ name: 'Kept', at: 1000, synced: true });
    expect(next.tt4).toMatchObject({ name: 'New', at: 77, synced: true });
    // A list that did not arrive whole takes nothing back up.
    expect(Object.keys(mergedDropped(local, [], false, new Map()) ?? local).sort()).toEqual(['tt1', 'tt2', 'tt3']);
  });

  it('respect what is waiting to be sent', () => {
    // Taken up again here, not sent yet: the tracker still lists it, and it stays taken up.
    expect(mergedDropped({}, [{ metaId: 'tt1', type: 'series' }], true, new Map([['tt1', 'undrop' as const]]))).toBeNull();
    // Dropped here, not sent yet: its absence there says nothing.
    const local = { tt1: dropped('tt1', { synced: true }) };
    expect(mergedDropped(local, [], true, new Map([['tt1', 'drop' as const]]))).toBeNull();
  });
});

describe('where changes to the lists are sent', () => {
  const trakt = { provider: 'trakt' as const, accessToken: 'tok' };
  const emptyTrakt: [RegExp, () => { body: unknown }][] = [
    [/playback/, () => ({ body: [] })],
    [/watched\/(movies|shows)/, () => ({ body: [] })],
    [/sync\/watchlist\/(movies|shows)/, () => ({ body: [] })],
    [/sync\/favorites\/(movies|shows)/, () => ({ body: [] })],
    [/users\/hidden\/dropped\?/, () => ({ body: [] })],
  ];
  const posts = () => calls.filter((c) => c.method === 'POST').map((c) => c.url.replace(/^https:\/\/[^/]+/, '').replace(/\?.*$/, ''));
  const set = (patch: Partial<(typeof DEFAULT_SETTINGS)['tracking']>) => useSettings.setState({ settings: { ...useSettings.getState().settings, tracking: { ...useSettings.getState().settings.tracking, ...patch } } });

  it('sends the watchlist to the tracker, and a favourite nowhere while favourites are kept here', async () => {
    useTracker.setState({ account: trakt, state: 'idle' });
    routes.push(...emptyTrakt, [/sync\/watchlist$/, () => ({ status: 201, body: {} })]);
    useHistory.getState().toggleLibrary({ metaId: 'tt1', type: 'movie', name: 'A' });
    useHistory.getState().toggleFavourite({ metaId: 'tt2', type: 'movie', name: 'B' });
    await syncNow('push');
    expect(posts()).toEqual(['/sync/watchlist']);
    expect(useHistory.getState().outbox).toEqual([]);
    expect(useHistory.getState().library.tt1.synced).toBe(true);
    // The favourite is kept, and is not marked as being on the tracker.
    expect(useHistory.getState().favourites.tt2).toMatchObject({ name: 'B' });
    expect(useHistory.getState().favourites.tt2.synced).toBeUndefined();
  });

  it('sends a favourite to a tracker that has such a list, once that is chosen', async () => {
    useTracker.setState({ account: trakt, state: 'idle' });
    set({ favourites: 'tracker' });
    expect(favouritesPlace()).toEqual({ kind: 'tracker', id: 'trakt' });
    routes.push(...emptyTrakt, [/sync\/favorites$/, () => ({ status: 201, body: {} })]);
    useHistory.getState().toggleFavourite({ metaId: 'tt2', type: 'series', name: 'B' });
    await syncNow('push');
    expect(posts()).toEqual(['/sync/favorites']);
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ shows: [{ ids: { imdb: 'tt2' } }] });
    expect(useHistory.getState().favourites.tt2.synced).toBe(true);
  });

  it('keeps the watchlist here when that is chosen: nothing is sent, and the tracker\'s list is not merged in', async () => {
    useTracker.setState({ account: trakt, state: 'idle' });
    set({ watchlist: 'device' });
    routes.push(...emptyTrakt.filter(([re]) => !re.source.includes('watchlist')), [/sync\/watchlist\/movies/, () => ({ body: [{ listed_at: '2026-01-01T00:00:00Z', movie: { title: 'Theirs', ids: { imdb: 'tt7' } } }] })], [/sync\/watchlist\/shows/, () => ({ body: [] })]);
    useHistory.getState().toggleLibrary({ metaId: 'tt1', type: 'movie', name: 'A' });
    await syncNow('full');
    expect(posts()).toEqual([]);
    expect(Object.keys(useHistory.getState().library)).toEqual(['tt1']);
    expect(useHistory.getState().outbox).toEqual([]);
  });

  it('sends a dropped show to the tracker, and takes it up again there', async () => {
    useTracker.setState({ account: trakt, state: 'idle' });
    routes.push(...emptyTrakt, [/users\/hidden\/dropped(\/remove)?$/, () => ({ body: {} })]);
    useHistory.getState().dropShow({ metaId: 'tt5', name: 'Lost' });
    await syncNow('push');
    expect(posts()).toEqual(['/users/hidden/dropped']);
    expect(useHistory.getState().dropped.tt5.synced).toBe(true);
    calls.length = 0;
    useHistory.getState().resumeShow('tt5');
    await syncNow('push');
    expect(posts()).toEqual(['/users/hidden/dropped/remove']);
    expect(useHistory.getState().dropped).toEqual({});
  });

  it('keeps the watchlist on MDBList with the key saved for lists while Trakt is the tracker', async () => {
    useTracker.setState({ account: trakt, state: 'idle' });
    useKeys.setState({ mdblistApiKey: 'listkey' });
    set({ watchlist: 'mdblist' });
    expect(watchlistPlace()).toEqual({ kind: 'mdblist-key', apiKey: 'listkey' });
    routes.push(
      ...emptyTrakt.filter(([re]) => !re.source.includes('watchlist')),
      // Trakt's own watchlist is there, and is not this profile's list.
      [/sync\/watchlist\/movies/, () => ({ body: [{ listed_at: '2026-01-01T00:00:00Z', movie: { title: 'On Trakt', ids: { imdb: 'tt7' } } }] })],
      [/sync\/watchlist\/shows/, () => ({ body: [] })],
      [/mdblist\.com\/watchlist\/items\/add/, () => ({ body: { added: { movies: 1 } } })],
      // What MDBList holds once the add has arrived: the title just sent, and one that was there before.
      [/mdblist\.com\/watchlist\/items/, () => ({ body: { movies: [{ title: 'A', ids: { imdb: 'tt1' }, mediatype: 'movie' }, { title: 'On MDBList', ids: { imdb: 'tt8' }, mediatype: 'movie' }], shows: [] } })],
      [/mdblist\.com\/sync\/last_activities/, () => ({ body: { watchlisted_at: '2026-01-01T00:00:00Z' } })],
    );
    useHistory.getState().toggleLibrary({ metaId: 'tt1', type: 'movie', name: 'A' });
    await syncNow('full');
    const mdb = calls.filter((c) => c.url.includes('mdblist.com'));
    expect(mdb.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual(['POST /watchlist/items/add', 'GET /sync/last_activities', 'GET /watchlist/items']);
    expect(mdb.every((c) => c.url.includes('apikey=listkey'))).toBe(true);
    expect(posts().some((p) => p.startsWith('/sync/watchlist'))).toBe(false);
    expect(Object.keys(useHistory.getState().library).sort()).toEqual(['tt1', 'tt8']);
    // Nothing changed on MDBList since: the next sync asks its stamp and reads no list.
    calls.length = 0;
    await syncNow('full');
    expect(calls.filter((c) => c.url.includes('mdblist.com')).map((c) => new URL(c.url).pathname)).toEqual(['/sync/last_activities']);
  });

  it('says so beside the setting when MDBList refuses the key, and keeps the change waiting', async () => {
    useKeys.setState({ mdblistApiKey: 'bad' });
    set({ watchlist: 'mdblist' });
    routes.push([/mdblist\.com/, () => ({ status: 401, body: {} })]);
    useHistory.getState().toggleLibrary({ metaId: 'tt1', type: 'movie', name: 'A' });
    await syncNow('full');
    expect(useTracker.getState().listNote).toMatch(/did not accept the key/);
    expect(useHistory.getState().outbox).toHaveLength(1);
    // No tracker is connected: its state does not pretend otherwise.
    expect(useTracker.getState().state).toBe('off');
  });
});

describe('changing where a list is kept', () => {
  const trakt = { provider: 'trakt' as const, accessToken: 'tok' };

  it('moves nothing: the list stays here, what waited for the old place is dropped, and nothing counts as being in the new one', () => {
    useTracker.setState({ account: trakt, state: 'idle' });
    useHistory.setState({ library: { tt1: item('tt1', { synced: true }), tt2: item('tt2') } });
    useHistory.getState().toggleLibrary({ metaId: 'tt3', type: 'movie' });
    useHistory.getState().toggleFavourite({ metaId: 'tt9', type: 'movie' });
    expect(useHistory.getState().outbox.map((o) => o.op)).toEqual(['list-add', 'fav-add']);
    changeListPlace('watchlist', 'device');
    const h = useHistory.getState();
    expect(useSettings.getState().settings.tracking.watchlist).toBe('device');
    expect(Object.keys(h.library).sort()).toEqual(['tt1', 'tt2', 'tt3']);
    expect(Object.values(h.library).some((i) => i.synced)).toBe(false);
    // Only the watchlist's own waiting changes go; the favourite's stays.
    expect(h.outbox.map((o) => o.op)).toEqual(['fav-add']);
  });

  it('changes nothing when the new choice is the same place under another name', () => {
    useTracker.setState({ account: { provider: 'mdblist', apiKey: 'k' }, state: 'idle' });
    useKeys.setState({ mdblistApiKey: 'k2' });
    useHistory.setState({ library: { tt1: item('tt1', { synced: true }) } });
    changeListPlace('watchlist', 'mdblist');
    expect(useHistory.getState().library.tt1.synced).toBe(true);
  });

  it('sends what is only on this PC when asked to, as adds, and never twice', () => {
    useTracker.setState({ account: trakt, state: 'idle' });
    // Asked for by hand: the automatic push is not what is being checked here.
    useSettings.setState({ settings: { ...useSettings.getState().settings, tracking: { ...useSettings.getState().settings.tracking, syncEvery: 'manual' } } });
    useHistory.setState({ library: { tt1: item('tt1', { synced: true }), tt2: item('tt2'), tt3: item('tt3') }, favourites: { tt4: item('tt4') } });
    routes.push([/./, () => ({ status: 500, body: {} })]);
    expect(sendListToPlace('watchlist')).toBe(2);
    expect(useHistory.getState().outbox.map((o) => [o.op, o.key])).toEqual([
      ['list-add', 'list:tt2'],
      ['list-add', 'list:tt3'],
    ]);
    expect(sendListToPlace('watchlist')).toBe(0);
    // Favourites are kept on this PC: there is nowhere to send them.
    expect(sendListToPlace('favourites')).toBe(0);
  });
});
