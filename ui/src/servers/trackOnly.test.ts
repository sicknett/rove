import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/native', async () => (await import('./testkit')).nativeMock);

const { calls, callsTo, resetKit, routes } = await import('./testkit');
const { reportToServer, serverAdapter, serverAsAddon, serverCatalog, serverSyncsWatchState, tracksOnly } = await import('./index');
const { useServers } = await import('./store');
type MediaServer = import('./types').MediaServer;
type SourcedStream = import('../addons/types').SourcedStream;

const den: MediaServer = { id: 'den', kind: 'jellyfin', name: 'Den', url: 'http://nas:8096', token: 'JT', userId: 'U', enabled: true, addedAt: 1, libraries: [{ id: 'L', name: 'Movies', type: 'movie' }] };
const lounge: MediaServer = { id: 'lounge', kind: 'plex', name: 'Lounge', url: 'http://nas:32400', token: 'PT', machineId: 'M', enabled: true, addedAt: 2 };
const seed = (...servers: MediaServer[]) => useServers.setState({ all: servers, servers, loaded: true, status: {}, checking: {} });
const stream = (server: MediaServer, item: string): SourcedStream => ({ url: 'http://x', addonId: `server:${server.id}`, addonName: server.name, rank: 0, behaviorHints: { serverId: server.id, serverItemId: item } });

/** Both servers answer everything a session of watching asks them. */
function answering() {
  routes.push(
    [/nas:8096\/Sessions\//, () => ({ status: 204, body: '' })],
    [/nas:8096\/UserPlayedItems\//, () => ({ body: {} })],
    [/nas:8096\/UserItems\/Resume/, () => ({ body: { Items: [{ Id: 'r1', Name: 'Half watched', Type: 'Movie', ProviderIds: { Imdb: 'tt1' }, UserData: { PlayedPercentage: 40 } }] } })],
    [/nas:8096\/Items\?/, () => ({ body: { Items: [{ Id: 'm1', Name: 'Started', Type: 'Movie', ProviderIds: { Imdb: 'tt2' }, UserData: { PlayedPercentage: 25 } }] } })],
    [/nas:32400\/:\/timeline/, () => ({ body: '' })],
    [/nas:32400\/:\/(un)?scrobble/, () => ({ body: '' })],
    [/nas:32400\/hubs\/continueWatching/, () => ({ body: { MediaContainer: { Hub: [{ type: 'movie', Metadata: [{ ratingKey: '9', type: 'movie', title: 'Half', viewOffset: 500, duration: 1000, Guid: [{ id: 'imdb://tt3' }] }] }] } } })],
    [/nas:32400\/library\/sections\/1\/all/, () => ({ body: { MediaContainer: { Metadata: [{ ratingKey: '10', type: 'movie', title: 'Started', viewOffset: 100, duration: 1000, Guid: [{ id: 'imdb://tt4' }] }] } } })],
  );
}

beforeEach(() => {
  resetKit();
  answering();
});

describe('with the server’s own tracking in use (as before)', () => {
  beforeEach(() => seed(den, lounge));

  it('tells the server what is played', async () => {
    await reportToServer(stream(den, 'm1'), 'start', 0, 100);
    await reportToServer(stream(den, 'm1'), 'progress', 30, 100);
    await reportToServer(stream(lounge, '10'), 'stop', 60, 100);
    expect(callsTo(/Sessions\/Playing/).map((c) => new URL(c.url).pathname)).toEqual(['/Sessions/Playing', '/Sessions/Playing/Progress']);
    expect(callsTo(/:\/timeline/)).toHaveLength(1);
    await serverAdapter('jellyfin').setWatched(den, 'm1', true);
    expect(callsTo(/UserPlayedItems/)).toHaveLength(1);
  });

  it('shows the server’s resume points: its Continue row, and progress on its titles', async () => {
    expect(serverAsAddon(den, { search: true }).manifest.catalogs.map((c) => c.id)).toEqual(['resume', 'recent', 'lib_L', 'search']);
    const resume = await serverCatalog(serverAsAddon(den, { search: true }), 'resume', {});
    expect(resume.map((m) => [m.id, (m as { progress?: number }).progress])).toEqual([['tt1', 0.4]]);
    const items = await serverAdapter('jellyfin').items(den, 'L', 0, 50);
    expect(items[0].progress).toBe(0.25);
    expect(serverSyncsWatchState('den')).toBe(true);
    expect(tracksOnly(den)).toBe(false);
  });
});

describe('track only with my tracking service', () => {
  beforeEach(() => seed({ ...den, trackOnly: true }, { ...lounge, trackOnly: true }));

  it('reports nothing to the server: no start, progress, pause or stop, and no watched mark', async () => {
    for (const what of ['start', 'progress', 'pause', 'stop'] as const) {
      await reportToServer(stream(den, 'm1'), what, 30, 100);
      await reportToServer(stream(lounge, '10'), what, 30, 100);
      await serverAdapter('jellyfin').report(den, 'm1', what, 30, 100);
      await serverAdapter('plex').report(lounge, '10', what, 30, 100);
    }
    await serverAdapter('jellyfin').setWatched(den, 'm1', true);
    await serverAdapter('plex').setWatched(lounge, '10', true);
    await serverAdapter('plex').setWatched(lounge, '10', false);
    expect(calls).toHaveLength(0);
  });

  it('takes nothing of the server’s watch state: no Continue row, no resume points, no progress on its titles', async () => {
    expect(serverAsAddon({ ...den, trackOnly: true }, { search: true }).manifest.catalogs.map((c) => c.id)).toEqual(['recent', 'lib_L', 'search']);
    // Asked for all the same (a row saved before the switch was turned): nothing, and no request.
    expect(await serverCatalog(serverAsAddon(den, { search: true }), 'resume', {})).toEqual([]);
    expect(await serverAdapter('jellyfin').resume(den, 40)).toEqual([]);
    expect(await serverAdapter('plex').resume(lounge, 40)).toEqual([]);
    expect(calls).toHaveLength(0);
    // Its titles are still there, without the server's progress on them.
    const items = await serverAdapter('jellyfin').items(den, 'L', 0, 50);
    expect(items.map((i) => i.id)).toEqual(['tt2']);
    expect('progress' in items[0]).toBe(false);
    const plexItems = await serverAdapter('plex').items(lounge, '1', 0, 50);
    expect(plexItems.map((i) => i.id)).toEqual(['tt4']);
    expect('progress' in plexItems[0]).toBe(false);
    expect(serverSyncsWatchState('den')).toBe(false);
  });

  it('goes by the switch as it is now, not as it was when the caller got hold of the server', async () => {
    // The caller's copy says "report"; the saved server says "track only".
    await serverAdapter('jellyfin').report(den, 'm1', 'progress', 30, 100);
    expect(calls).toHaveLength(0);
    // Switched back: reports go out again, both ways restored.
    useServers.getState().update('den', { trackOnly: false });
    await reportToServer(stream(den, 'm1'), 'progress', 30, 100);
    expect(callsTo(/Sessions\/Playing\/Progress/)).toHaveLength(1);
    expect((await serverAdapter('jellyfin').resume(den, 40)).map((i) => i.id)).toEqual(['tt1']);
  });

  it('is one server’s choice: another server keeps its own tracking', async () => {
    seed({ ...den, trackOnly: true }, lounge);
    await reportToServer(stream(den, 'm1'), 'progress', 30, 100);
    await reportToServer(stream(lounge, '10'), 'progress', 30, 100);
    expect(callsTo(/nas:8096/)).toHaveLength(0);
    expect(callsTo(/:\/timeline/)).toHaveLength(1);
    expect((await serverAdapter('plex').resume(lounge, 40)).map((i) => [i.id, i.progress])).toEqual([['tt3', 0.5]]);
  });

  it('says a server that is gone does not sync either', () => {
    expect(serverSyncsWatchState('nobody')).toBe(false);
  });
});
