import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/native', async () => (await import('./testkit')).nativeMock);

const { calls, callsTo, resetKit, routes } = await import('./testkit');
const { addressesOf, addressFields, addressLine, checkAddress, isLocalAddress, pickAddress, SIGN_IN_REFUSED, statusSummary, typedAddresses } = await import('./addresses');
const { ServerError, isUnreachable } = await import('./http');
const { serverAdapter } = await import('./index');
const { useServers } = await import('./store');
type MediaServer = import('./types').MediaServer;
type ServerAddress = import('./addresses').ServerAddress;

const LOCAL = 'http://192.168.1.20:8096';
const REMOTE = 'https://media.example.com';
const den = (id: string, over: Partial<MediaServer> = {}): MediaServer => ({ id, kind: 'jellyfin', name: 'Den', url: LOCAL, localUrl: LOCAL, remoteUrl: REMOTE, token: 'T', userId: 'U', enabled: true, addedAt: 1, ...over });
const seed = (...servers: MediaServer[]) => useServers.setState({ all: servers, servers, loaded: true, status: {}, checking: {} });
const now = (id: string) => useServers.getState().all.find((s) => s.id === id)!;

const publicInfo = { body: { ServerName: 'Den', Id: 'SYS1', Version: '10.9.0' } };
const views = { body: { Items: [{ Id: 'L1', Name: 'Movies', CollectionType: 'movies' }] } };
/** The Jellyfin server answers at this address. */
const up = (base: string) => {
  const at = base.replace(/[.]/g, '\\.');
  routes.push([new RegExp(`^${at}/System/Info/Public`), () => publicInfo], [new RegExp(`^${at}/UserViews`), () => views]);
};
/** Nothing answers at this address, in one of the ways that can happen. */
const down = (base: string, how: 'refused' | 'timeout' | 'dns' | 'tls' = 'refused') => routes.push([new RegExp(`^${base.replace(/[.]/g, '\\.')}/`), () => how]);

beforeEach(() => {
  resetKit();
  seed();
});

describe('which addresses a server has', () => {
  it('tells a home address from one that works from anywhere', () => {
    for (const u of ['http://192.168.1.20:8096', 'http://10.0.0.5:32400', 'http://172.20.1.1', 'http://localhost:8096', 'http://nas:8096', 'http://media.local', 'http://[fd12:3456::1]:8096']) expect(isLocalAddress(u), u).toBe(true);
    for (const u of ['https://media.example.com', 'http://203.0.113.9:8096', 'http://172.32.0.1', 'not an address']) expect(isLocalAddress(u), u).toBe(false);
  });

  it('lists a server added by address local first, then remote', () => {
    expect(addressesOf(den('a'))).toEqual([
      { url: LOCAL, kind: 'local' },
      { url: REMOTE, kind: 'remote' },
    ]);
    // Saved before there were two addresses: the one it has, as what it looks like.
    expect(addressesOf({ kind: 'jellyfin', url: 'http://nas:8096/' })).toEqual([{ url: 'http://nas:8096', kind: 'local' }]);
    expect(addressesOf({ kind: 'emby', url: REMOTE })).toEqual([{ url: REMOTE, kind: 'remote' }]);
  });

  it('lists a Plex server’s addresses local, then remote, then relay, whatever order Plex gave them in', () => {
    const connections = [
      { uri: 'https://relay.plex.direct:8443', local: false, relay: true },
      { uri: 'https://203-0-113-9.abc.plex.direct:32400', local: false, relay: false },
      { uri: 'https://192-168-1-10.abc.plex.direct:32400', local: true, relay: false },
      { uri: 'http://192.168.1.10:32400', local: true, relay: false },
    ];
    expect(addressesOf({ kind: 'plex', url: 'https://203-0-113-9.abc.plex.direct:32400', connections }).map((a) => [a.kind, a.url])).toEqual([
      ['local', 'https://192-168-1-10.abc.plex.direct:32400'],
      ['local', 'http://192.168.1.10:32400'],
      ['remote', 'https://203-0-113-9.abc.plex.direct:32400'],
      ['relay', 'https://relay.plex.direct:8443'],
    ]);
  });

  it('files a single typed address by what it looks like, and shows the form what was saved', () => {
    expect(typedAddresses(' 192.168.1.20:8096 ', 'https://media.example.com/')).toEqual({ localUrl: LOCAL, remoteUrl: REMOTE });
    // A public address typed into the local box is still a remote address.
    expect(typedAddresses('media.example.com', '')).toEqual({ remoteUrl: 'http://media.example.com' });
    expect(typedAddresses('', 'nas:8096')).toEqual({ localUrl: 'http://nas:8096' });
    expect(typedAddresses('', '')).toEqual({});
    expect(addressFields(den('a'))).toEqual({ local: LOCAL, remote: REMOTE });
    expect(addressFields({ url: REMOTE })).toEqual({ local: '', remote: REMOTE });
  });
});

describe('choosing the address to use', () => {
  const addresses: ServerAddress[] = [
    { url: 'L', kind: 'local' },
    { url: 'R', kind: 'remote' },
    { url: 'X', kind: 'relay' },
  ];
  const server = { kind: 'plex' as const, name: 'Plex', machineId: 'M' };
  const after = (ms: number, ok: boolean) => new Promise<void>((resolve, reject) => setTimeout(ok ? resolve : () => reject(new Error('down')), ms));

  it('prefers the local address even when the remote one answers first', async () => {
    const picked = await pickAddress(server, addresses, (_s, a) => after(a.url === 'L' ? 40 : 1, true));
    expect(picked?.url).toBe('L');
  });

  it('falls to remote when local fails, and to the relay only when both do', async () => {
    expect((await pickAddress(server, addresses, (_s, a) => after(5, a.url !== 'L')))?.url).toBe('R');
    expect((await pickAddress(server, addresses, (_s, a) => after(5, a.url === 'X')))?.url).toBe('X');
    expect(await pickAddress(server, addresses, () => after(1, false))).toBeNull();
    expect(await pickAddress(server, [])).toBeNull();
  });

  it('does not wait for a slow relay once a better address has answered', async () => {
    const started = Date.now();
    const picked = await pickAddress(server, addresses, (_s, a) => after(a.url === 'X' ? 400 : 5, a.url !== 'L'));
    expect(picked?.url).toBe('R');
    expect(Date.now() - started).toBeLessThan(300);
  });
});

describe('the address in use', () => {
  it('starts each session at the local address when it answers, wherever the last session ended', async () => {
    seed(den('start1', { url: REMOTE }));
    up(LOCAL);
    up(REMOTE);
    expect(await useServers.getState().resolve('start1')).toBe(LOCAL);
    expect(now('start1').url).toBe(LOCAL);
  });

  it('starts at the remote address when the local one does not answer', async () => {
    seed(den('start2'));
    down(LOCAL, 'timeout');
    up(REMOTE);
    expect(await useServers.getState().resolve('start2')).toBe(REMOTE);
    expect(now('start2').url).toBe(REMOTE);
  });

  it('keeps the saved address when nothing answers, and asks nothing when there is only one', async () => {
    seed(den('start3'), den('start4', { localUrl: undefined, remoteUrl: undefined }));
    down(LOCAL);
    down(REMOTE);
    expect(await useServers.getState().resolve('start3')).toBeNull();
    expect(now('start3').url).toBe(LOCAL);
    calls.length = 0;
    expect(await useServers.getState().resolve('start4')).toBe(LOCAL);
    expect(calls).toHaveLength(0);
  });

  it('moves to the remote address when the local one stops answering, and stays there while that answers', async () => {
    const server = den('stick1');
    seed(server);
    down(LOCAL);
    up(REMOTE);
    // A caller still holding the server at its old address is served from the new one.
    const libraries = await serverAdapter('jellyfin').libraries(server);
    expect(libraries).toEqual([{ id: 'L1', name: 'Movies', type: 'movie' }]);
    expect(now('stick1').url).toBe(REMOTE);

    // The local address is back. Nothing asks it: the remote one answers, so it stays in use.
    resetKit();
    up(LOCAL);
    up(REMOTE);
    await serverAdapter('jellyfin').libraries(server);
    await serverAdapter('jellyfin').libraries(now('stick1'));
    expect(callsTo(/192\.168/)).toHaveLength(0);
    expect(callsTo(/media\.example\.com/)).toHaveLength(2);
    expect(now('stick1').url).toBe(REMOTE);

    // Until the remote one stops answering: then the local one is found again.
    resetKit();
    up(LOCAL);
    down(REMOTE, 'timeout');
    await serverAdapter('jellyfin').libraries(now('stick1'));
    expect(now('stick1').url).toBe(LOCAL);
  });

  it('treats a gateway that says the server is gone as an address that does not answer', async () => {
    seed(den('stick2'));
    routes.push([/^http:\/\/192\.168\.1\.20:8096\//, () => ({ status: 502, body: {} })]);
    up(REMOTE);
    await serverAdapter('jellyfin').libraries(den('stick2'));
    expect(now('stick2').url).toBe(REMOTE);
    expect(isUnreachable(new ServerError('x', 502))).toBe(true);
    // An answer from the server itself is not a reason to leave the address.
    expect(isUnreachable(new ServerError('x', 500))).toBe(false);
    expect(isUnreachable(new ServerError('x', 401))).toBe(false);
  });

  it('does not leave an address because the server refused the sign-in there', async () => {
    seed(den('stick3'));
    routes.push([/192\.168\.1\.20:8096\/UserViews/, () => ({ status: 401, body: {} })]);
    up(REMOTE);
    await expect(serverAdapter('jellyfin').libraries(den('stick3'))).rejects.toMatchObject({ reason: 'auth' });
    expect(now('stick3').url).toBe(LOCAL);
    expect(callsTo(/media\.example\.com/)).toHaveLength(0);
    // And the server is known to want a new sign-in, without anyone opening Settings.
    expect(useServers.getState().status.stick3.auth).toBe('refused');
    expect(statusSummary(now('stick3'), useServers.getState().status.stick3).text).toBe(SIGN_IN_REFUSED);
  });

  it('gives up for a moment when no address answers, instead of asking them all for every request', async () => {
    seed(den('stick4'));
    down(LOCAL);
    down(REMOTE);
    await expect(serverAdapter('jellyfin').libraries(den('stick4'))).rejects.toMatchObject({ reason: 'unreachable' });
    const asked = calls.length;
    await expect(serverAdapter('jellyfin').libraries(den('stick4'))).rejects.toMatchObject({ reason: 'unreachable' });
    // Only the request itself went out the second time.
    expect(calls.length - asked).toBe(1);
  });
});

describe('a server’s status in words', () => {
  const failing = (reason: ConstructorParameters<typeof ServerError>[2], status?: number) => () => Promise.reject(new ServerError('x', status, reason));
  const line = async (kind: ServerAddress['kind'], ping: () => Promise<void>) => addressLine(await checkAddress({ kind: 'jellyfin', name: 'Den' }, { url: 'http://x', kind }, ping));

  it('says what is wrong with each address', async () => {
    expect(await line('remote', failing('timeout'))).toBe('Remote: timed out');
    expect(await line('local', failing('timeout'))).toBe('Local: timed out');
    expect(await line('local', failing('unreachable'))).toBe('Local: nothing answered at this address, check this PC is on the same network');
    expect(await line('remote', failing('unreachable'))).toBe('Remote: nothing answered at this address, check the server can be reached from outside its network');
    expect(await line('relay', failing('unreachable'))).toBe('Relay: Plex’s relay did not answer');
    expect(await line('remote', failing('dns'))).toBe('Remote: no server has this name, check the address');
    expect(await line('remote', failing('tls'))).toBe('Remote: the server’s certificate was not accepted');
    expect(await line('local', failing('not-server'))).toBe('Local: something else answers at this address');
    expect(await line('remote', failing('http', 500))).toBe('Remote: the server answered with an error (HTTP 500)');
    expect(await line('remote', failing('auth', 403))).toBe('Remote: the address refused ROVE (HTTP 403), check what sits in front of the server');
    // Anything that is not one of ROVE's own errors counts as no answer.
    expect(await line('local', () => Promise.reject(new Error('boom')))).toBe('Local: nothing answered at this address, check this PC is on the same network');
    expect(await line('local', () => Promise.resolve())).toBe('Local: answering');
    expect(addressLine({ kind: 'remote', ok: true }, { inUse: true })).toBe('Remote: answering, in use');
  });

  it('reads the ways a request gets no answer from what the shell says', async () => {
    for (const [how, text] of [
      ['timeout', 'Local: timed out'],
      ['refused', 'Local: nothing answered at this address, check this PC is on the same network'],
      ['dns', 'Local: no server has this name, check the address'],
      ['tls', 'Local: the server’s certificate was not accepted'],
    ] as const) {
      resetKit();
      down(LOCAL, how);
      expect(addressLine(await checkAddress(den('w'), { url: LOCAL, kind: 'local' })), how).toBe(text);
    }
    // Something answers, and it is another server.
    resetKit();
    routes.push([/System\/Info\/Public/, () => ({ body: { ServerName: 'Attic', Id: 'OTHER' } })]);
    expect(addressLine(await checkAddress(den('w', { machineId: 'SYS1' }), { url: LOCAL, kind: 'local' }))).toBe('Local: something else answers at this address');
    // Something answers, and it is no media server at all.
    resetKit();
    routes.push([/System\/Info\/Public/, () => ({ body: '<html>router</html>' })]);
    expect(addressLine(await checkAddress(den('w'), { url: LOCAL, kind: 'local' }))).toBe('Local: something else answers at this address');
  });

  it('sums a server up: reachable where, signed in or not, switched off', () => {
    const ok = (kind: ServerAddress['kind'], url: string) => ({ url, kind, ok: true });
    const bad = (kind: ServerAddress['kind'], url: string) => ({ url, kind, ok: false, reason: 'timeout' as const });
    const server = den('s');
    expect(statusSummary({ ...server, enabled: false }, undefined)).toEqual({ tone: 'off', text: 'Switched off' });
    expect(statusSummary(server, undefined)).toEqual({ tone: 'unknown', text: 'Not checked yet' });
    expect(statusSummary(server, undefined, true)).toEqual({ tone: 'unknown', text: 'Checking…' });
    expect(statusSummary(server, { checkedAt: 1, addresses: [ok('local', LOCAL), ok('remote', REMOTE)], auth: 'ok', inUse: LOCAL })).toEqual({ tone: 'ok', text: 'Reachable on this network' });
    // Usable, but not at the address it would rather use.
    expect(statusSummary(server, { checkedAt: 1, addresses: [bad('local', LOCAL), ok('remote', REMOTE)], auth: 'ok', inUse: REMOTE })).toEqual({ tone: 'warn', text: 'Reachable at its remote address' });
    expect(statusSummary(server, { checkedAt: 1, addresses: [bad('local', LOCAL), bad('remote', REMOTE)], auth: 'unknown' })).toEqual({ tone: 'bad', text: 'Cannot be reached at any of its addresses' });
    expect(statusSummary(server, { checkedAt: 1, addresses: [ok('local', LOCAL)], auth: 'refused', inUse: LOCAL })).toEqual({ tone: 'bad', text: 'Sign-in refused: sign in again' });
    // A server that came with a shared setup, without its sign-in.
    expect(statusSummary({ ...server, token: '' }, undefined).text).toBe('Not signed in: sign in to use it');
  });

  it('checks every address, the sign-in at the one in use, and reads the libraries while it is there', async () => {
    seed(den('check1'));
    down(LOCAL, 'timeout');
    up(REMOTE);
    const status = await useServers.getState().check('check1');
    expect(status.addresses.map((a) => addressLine(a, { inUse: a.url === status.inUse }))).toEqual(['Local: timed out', 'Remote: answering, in use']);
    expect(status.auth).toBe('ok');
    expect(now('check1').url).toBe(REMOTE);
    expect(now('check1').libraries).toEqual([{ id: 'L1', name: 'Movies', type: 'movie' }]);
    expect(useServers.getState().checking).toEqual({});
  });

  it('says the sign-in was refused when the server answers and no longer takes the token', async () => {
    seed(den('check2'));
    routes.push([/System\/Info\/Public/, () => publicInfo], [/UserViews/, () => ({ status: 401, body: {} })]);
    const status = await useServers.getState().check('check2');
    expect(status.addresses.every((a) => a.ok)).toBe(true);
    expect(status.auth).toBe('refused');
    expect(statusSummary(now('check2'), status).text).toBe('Sign-in refused: sign in again');
  });

  it('leaves the address in use alone while it answers, and goes back to the preferred one on Refresh', async () => {
    seed(den('check3', { url: REMOTE }));
    up(LOCAL);
    up(REMOTE);
    expect((await useServers.getState().check('check3')).inUse).toBe(REMOTE);
    expect(now('check3').url).toBe(REMOTE);
    expect((await useServers.getState().check('check3', { repick: true })).inUse).toBe(LOCAL);
    expect(now('check3').url).toBe(LOCAL);
  });
});
