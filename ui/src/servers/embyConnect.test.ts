import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/native', async () => (await import('./testkit')).nativeMock);

const { calls, callsTo, resetKit, routes } = await import('./testkit');
const { connectServer, connectServers, connectSignIn, reExchange } = await import('./embyConnect');
const { serverAdapter } = await import('./index');
const { useServers } = await import('./store');
type MediaServer = import('./types').MediaServer;

// What Emby Connect and an Emby server answer, in the shapes Emby describes
// (github.com/MediaBrowser/Emby/wiki/Emby-Connect) and its own client reads
// (Emby.ApiClient.Javascript, connectionmanager.js). Values are made up.
const AUTH = { AccessToken: 'connect-token', User: { Id: 'connect-user-1', Name: 'hunter', DisplayName: 'Hunter', Email: 'x@example.com', IsActive: 'true' } };
const SERVERS = [
  { Id: '9001', Url: 'https://emby.example.com:8920', Name: 'Attic', SystemId: 'sys-attic', AccessKey: 'key-attic', LocalAddress: 'http://192.168.1.30:8096', UserType: 'Linked' },
  { Id: '9002', Url: 'https://friend.example.net', Name: 'Friend', SystemId: 'sys-friend', AccessKey: 'key-friend', LocalAddress: '', UserType: 'Guest' },
  // Nothing to reach it at: not offered.
  { Id: '9003', Name: 'Broken', SystemId: 'sys-broken', AccessKey: 'key-broken' },
];
const account = { userId: 'connect-user-1', token: 'connect-token', name: 'Hunter' };
const info = (id: string) => ({ body: { ServerName: 'Attic', Id: id, Version: '4.8.10.0', ProductName: 'Emby Server' } });

beforeEach(() => {
  resetKit();
  useServers.setState({ all: [], servers: [], loaded: true, status: {}, checking: {} });
});

describe('signing in to Emby Connect', () => {
  it('sends the name and password to connect.emby.media as ROVE, and reads the account from the answer', async () => {
    routes.push([/connect\.emby\.media\/service\/user\/authenticate$/, () => ({ body: AUTH })]);
    expect(await connectSignIn('hunter', 'secret pw')).toEqual({ userId: 'connect-user-1', token: 'connect-token', name: 'Hunter' });
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe('POST');
    expect(calls[0].url).toBe('https://connect.emby.media/service/user/authenticate');
    expect(calls[0].body).toEqual({ nameOrEmail: 'hunter', rawpw: 'secret pw' });
    expect(calls[0].headers).toMatchObject({ 'X-Application': 'ROVE/0.1', 'Content-Type': 'application/json' });
  });

  it('reads the answer under the other names Emby gives for the same two things', async () => {
    routes.push([/user\/authenticate$/, () => ({ body: { ConnectAccessToken: 'connect-token', ConnectUserId: 'connect-user-1' } })]);
    expect(await connectSignIn('hunter', 'pw')).toEqual({ userId: 'connect-user-1', token: 'connect-token', name: undefined });
  });

  it('says a wrong password is a wrong password, without trying anything else', async () => {
    routes.push([/user\/authenticate$/, () => ({ status: 401, body: { Message: 'Invalid username or password.' } })]);
    await expect(connectSignIn('hunter', 'nope')).rejects.toThrow('Emby Connect did not accept that name and password.');
    expect(calls).toHaveLength(1);
  });

  it('sends a form, as Emby’s own client does, when the service will not take the first request', async () => {
    routes.push([/user\/authenticate$/, (call) => (typeof call.body === 'string' ? { body: AUTH } : { status: 415, body: {} })]);
    expect((await connectSignIn('me@example.com', 'p&w=1')).userId).toBe('connect-user-1');
    expect(calls).toHaveLength(2);
    expect(calls[1].headers?.['Content-Type']).toContain('application/x-www-form-urlencoded');
    expect(calls[1].body).toBe('nameOrEmail=me%40example.com&rawpw=p%26w%3D1');
  });

  it('passes on that Emby Connect cannot be reached', async () => {
    routes.push([/user\/authenticate$/, () => 'timeout']);
    await expect(connectSignIn('hunter', 'pw')).rejects.toMatchObject({ reason: 'timeout' });
  });
});

describe('the account’s servers', () => {
  it('lists the linked servers with both addresses and the key each one exchanges', async () => {
    routes.push([/connect\.emby\.media\/service\/servers/, () => ({ body: SERVERS })]);
    const list = await connectServers(account);
    expect(calls[0].url).toBe('https://connect.emby.media/service/servers?userId=connect-user-1');
    expect(calls[0].headers).toMatchObject({ 'X-Application': 'ROVE/0.1', 'X-Connect-UserToken': 'connect-token' });
    expect(list).toEqual([
      { name: 'Attic', systemId: 'sys-attic', accessKey: 'key-attic', remoteUrl: 'https://emby.example.com:8920', localUrl: 'http://192.168.1.30:8096' },
      { name: 'Friend', systemId: 'sys-friend', accessKey: 'key-friend', remoteUrl: 'https://friend.example.net', localUrl: undefined },
    ]);
  });
});

describe('exchanging the key for a server sign-in', () => {
  const attic = { name: 'Attic', systemId: 'sys-attic', accessKey: 'key-attic', remoteUrl: 'https://emby.example.com:8920', localUrl: 'http://192.168.1.30:8096' };

  it('asks the server at its local address when that answers, and keeps both addresses and the key', async () => {
    routes.push(
      [/192\.168\.1\.30:8096\/emby\/System\/Info\/Public/, () => info('sys-attic')],
      [/emby\.example\.com:8920\/emby\/System\/Info\/Public/, () => info('sys-attic')],
      [/\/emby\/Connect\/Exchange/, () => ({ body: { LocalUserId: 'local-user-7', AccessToken: 'server-token' } })],
    );
    const server = await connectServer(account, attic);
    const exchange = callsTo(/Connect\/Exchange/)[0];
    expect(exchange.url).toBe('http://192.168.1.30:8096/emby/Connect/Exchange?format=json&ConnectUserId=connect-user-1');
    expect(exchange.method).toBe('GET');
    // The key goes where a token would; the server is told who is asking both ways it may read it.
    expect(exchange.headers).toMatchObject({ 'X-Emby-Token': 'key-attic', 'X-Emby-Client': 'ROVE', 'X-Emby-Device-Id': 'rove-test-device' });
    expect(exchange.headers?.['X-Emby-Authorization']).toContain('Client="ROVE"');
    expect(server).toEqual({
      kind: 'emby',
      name: 'Attic',
      machineId: 'sys-attic',
      localUrl: 'http://192.168.1.30:8096',
      remoteUrl: 'https://emby.example.com:8920',
      url: 'http://192.168.1.30:8096',
      token: 'server-token',
      userId: 'local-user-7',
      userName: 'Hunter',
      connect: { userId: 'connect-user-1', accessKey: 'key-attic' },
    });
  });

  it('goes to the remote address when the local one does not answer from here', async () => {
    routes.push([/192\.168\.1\.30/, () => 'timeout'], [/emby\.example\.com:8920\/emby\/System\/Info\/Public/, () => info('sys-attic')], [/emby\.example\.com:8920\/emby\/Connect\/Exchange/, () => ({ body: { LocalUserId: 'u', AccessToken: 't' } })]);
    const server = await connectServer(account, attic);
    expect(server.url).toBe('https://emby.example.com:8920');
    expect(server.localUrl).toBe('http://192.168.1.30:8096');
  });

  it('says which server it was when none of its addresses answers, or it gives no sign-in', async () => {
    routes.push([/192\.168\.1\.30/, () => 'refused'], [/emby\.example\.com/, () => 'refused']);
    await expect(connectServer(account, attic)).rejects.toThrow('Attic did not answer at either of its addresses.');
    resetKit();
    routes.push([/System\/Info\/Public/, () => info('sys-attic')], [/Connect\/Exchange/, () => ({ status: 401, body: {} })]);
    await expect(connectServer(account, attic)).rejects.toMatchObject({ reason: 'auth' });
    resetKit();
    routes.push([/System\/Info\/Public/, () => info('sys-attic')], [/Connect\/Exchange/, () => ({ body: {} })]);
    await expect(connectServer(account, attic)).rejects.toThrow('Attic did not give ROVE a sign-in for this Emby Connect account.');
  });

  const saved: MediaServer = { id: 'ec1', kind: 'emby', name: 'Attic', url: 'http://192.168.1.30:8096', token: 'stale', userId: 'local-user-7', machineId: 'sys-attic', connect: { userId: 'connect-user-1', accessKey: 'key-attic' }, enabled: true, addedAt: 1 };

  it('exchanges the key again when the server stops taking the token, and carries on with the new one', async () => {
    useServers.setState({ all: [saved], servers: [saved] });
    routes.push(
      [/Connect\/Exchange/, () => ({ body: { LocalUserId: 'local-user-7', AccessToken: 'fresh' } })],
      [/\/emby\/Users\/local-user-7\/Views/, (call) => (call.headers?.['X-Emby-Token'] === 'fresh' ? { body: { Items: [{ Id: 'L', Name: 'Films', CollectionType: 'movies' }] } } : { status: 401, body: {} })],
    );
    expect(await serverAdapter('emby').libraries(saved)).toEqual([{ id: 'L', name: 'Films', type: 'movie' }]);
    expect(useServers.getState().all[0].token).toBe('fresh');
    expect(useServers.getState().status.ec1).toBeUndefined();
  });

  it('does not exchange for a server that was not added through Emby Connect, nor twice in a row', async () => {
    expect(await reExchange({ ...saved, id: 'ec2', connect: undefined })).toBeNull();
    expect(await reExchange({ ...saved, id: 'ec3', kind: 'jellyfin' })).toBeNull();
    routes.push([/Connect\/Exchange/, () => ({ status: 401, body: {} })]);
    expect(await reExchange({ ...saved, id: 'ec4' })).toBeNull();
    expect(await reExchange({ ...saved, id: 'ec4' })).toBeNull();
    expect(callsTo(/Connect\/Exchange/)).toHaveLength(1);
  });
});
