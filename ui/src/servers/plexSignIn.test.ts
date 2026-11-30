import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/native', async () => (await import('./testkit')).nativeMock);

const { calls, callsTo, resetKit, routes } = await import('./testkit');
const { currentPlexConnections, plexAccount, plexPinStep, plexServers, startPlexSignIn } = await import('./plex');
type PlexPinState = import('./plex').PlexPinState;

const PENDING: PlexPinState = { status: 'pending' };

// What plex.tv answers, in the shape its description gives and the fields clients read from it
// (developer.plex.tv/pms "Authenticating with Plex"; python-plexapi's MyPlexResource for the
// names in a resource). Values are made up.
const PIN = { id: 564964751, code: '8lzjqnq8lye02n52jq3fqxf8e', product: 'ROVE', trusted: false, clientIdentifier: 'rove-test-device', expiresIn: 1800, authToken: null };
const RESOURCES = [
  {
    name: 'Den',
    product: 'Plex Media Server',
    clientIdentifier: 'machine-den',
    provides: 'server',
    owned: true,
    accessToken: 'server-token-den',
    sourceTitle: null,
    connections: [
      { protocol: 'https', address: '192.168.1.10', port: 32400, uri: 'https://192-168-1-10.abc.plex.direct:32400', local: true, relay: false, IPv6: false },
      { protocol: 'https', address: '203.0.113.9', port: 32400, uri: 'https://203-0-113-9.abc.plex.direct:32400/', local: false, relay: false, IPv6: false },
      { protocol: 'https', address: '198.51.100.7', port: 8443, uri: 'https://198-51-100-7.abc.plex.direct:8443', local: false, relay: true, IPv6: false },
    ],
  },
  { name: 'A friend’s', product: 'Plex Media Server', clientIdentifier: 'machine-friend', provides: 'server', owned: false, accessToken: 'server-token-friend', sourceTitle: 'sam', connections: [{ protocol: 'https', uri: 'https://203-0-113-50.def.plex.direct:32400', local: false, relay: false }] },
  // A player on the account is not a server.
  { name: 'Living room TV', product: 'Plex for LG', clientIdentifier: 'tv', provides: 'client,player', owned: true, accessToken: 'tv-token', connections: [] },
];

beforeEach(() => resetKit());
afterEach(() => vi.useRealTimers());

describe('where a Plex sign-in stands', () => {
  it('stays pending until plex.tv hands over a token', () => {
    expect(plexPinStep(PENDING, { type: 'read', authToken: null })).toEqual(PENDING);
    expect(plexPinStep(PENDING, { type: 'read' })).toEqual(PENDING);
    expect(plexPinStep(PENDING, { type: 'clock', now: 10, expiresAt: 20 })).toEqual(PENDING);
  });

  it('is approved by a token, expired by the clock or by plex.tv forgetting it, cancelled by the person', () => {
    expect(plexPinStep(PENDING, { type: 'read', authToken: 'account-token' })).toEqual({ status: 'approved', token: 'account-token' });
    expect(plexPinStep(PENDING, { type: 'clock', now: 20, expiresAt: 20 })).toEqual({ status: 'expired' });
    expect(plexPinStep(PENDING, { type: 'gone' })).toEqual({ status: 'expired' });
    expect(plexPinStep(PENDING, { type: 'cancel' })).toEqual({ status: 'cancelled' });
  });

  it('stays as it ended, whatever comes after', () => {
    const ended: PlexPinState[] = [{ status: 'approved', token: 't' }, { status: 'expired' }, { status: 'cancelled' }];
    for (const state of ended) {
      expect(plexPinStep(state, { type: 'read', authToken: 'late' })).toBe(state);
      expect(plexPinStep(state, { type: 'cancel' })).toBe(state);
      expect(plexPinStep(state, { type: 'gone' })).toBe(state);
      expect(plexPinStep(state, { type: 'clock', now: 99, expiresAt: 1 })).toBe(state);
    }
  });
});

describe('signing in with a Plex account', () => {
  it('asks plex.tv for a strong PIN as ROVE, and sends the person to approve that PIN', async () => {
    vi.useFakeTimers();
    routes.push([/plex\.tv\/api\/v2\/pins\?strong=true$/, () => ({ status: 201, body: PIN })]);
    const pin = await startPlexSignIn();
    expect(calls[0].method).toBe('POST');
    expect(calls[0].url).toBe('https://plex.tv/api/v2/pins?strong=true');
    expect(calls[0].headers).toMatchObject({ 'X-Plex-Product': 'ROVE', 'X-Plex-Client-Identifier': 'rove-test-device', Accept: 'application/json' });
    // The approval page takes its parameters after `#?`: who is asking, for which PIN, under what name.
    const [page, query] = pin.authUrl.split('#?');
    expect(page).toBe('https://app.plex.tv/auth');
    const params = new URLSearchParams(query);
    expect([params.get('clientID'), params.get('code'), params.get('context[device][product]')]).toEqual(['rove-test-device', PIN.code, 'ROVE']);
    expect(pin.state()).toEqual({ status: 'pending' });
    pin.cancel();
    await pin.done;
  });

  it('reads the PIN about once a second and is approved when it carries a token', async () => {
    vi.useFakeTimers();
    let reads = 0;
    routes.push([/\/pins\?strong=true$/, () => ({ body: PIN })], [/\/pins\/564964751$/, () => ({ body: { ...PIN, authToken: ++reads >= 3 ? 'account-token' : null } })]);
    const pin = await startPlexSignIn();
    await vi.advanceTimersByTimeAsync(2100);
    expect(pin.state().status).toBe('pending');
    expect(reads).toBe(2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pin.done).toEqual({ status: 'approved', token: 'account-token' });
    const read = callsTo(/\/pins\/564964751$/)[0];
    expect(read.method).toBe('GET');
    expect(read.headers?.['X-Plex-Client-Identifier']).toBe('rove-test-device');
    // Nothing more is asked once it has ended.
    await vi.advanceTimersByTimeAsync(5000);
    expect(reads).toBe(3);
  });

  it('expires when its time is up, having survived plex.tv not answering for a while', async () => {
    vi.useFakeTimers();
    let reads = 0;
    routes.push([/\/pins\?strong=true$/, () => ({ body: { ...PIN, expiresIn: 5 } })], [/\/pins\/564964751$/, () => (++reads < 3 ? 'refused' : { body: PIN })]);
    const pin = await startPlexSignIn();
    await vi.advanceTimersByTimeAsync(4200);
    expect(pin.state().status).toBe('pending');
    await vi.advanceTimersByTimeAsync(2000);
    expect(await pin.done).toEqual({ status: 'expired' });
    expect(reads).toBe(4);
  });

  it('expires at once when plex.tv no longer knows the PIN', async () => {
    vi.useFakeTimers();
    routes.push([/\/pins\?strong=true$/, () => ({ body: PIN })], [/\/pins\/564964751$/, () => ({ status: 404, body: { errors: [{ code: 1020, message: 'Code not found or expired' }] } })]);
    const pin = await startPlexSignIn();
    await vi.advanceTimersByTimeAsync(1100);
    expect(await pin.done).toEqual({ status: 'expired' });
  });

  it('is cancelled the moment the person calls it off, and asks plex.tv nothing more', async () => {
    vi.useFakeTimers();
    routes.push([/\/pins\?strong=true$/, () => ({ body: PIN })], [/\/pins\/564964751$/, () => ({ body: PIN })]);
    const pin = await startPlexSignIn();
    await vi.advanceTimersByTimeAsync(1100);
    const asked = calls.length;
    pin.cancel();
    expect(await pin.done).toEqual({ status: 'cancelled' });
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls.length).toBe(asked);
    // A token that turns up afterwards changes nothing.
    expect(pin.state()).toEqual({ status: 'cancelled' });
  });

  it('says so when plex.tv does not start a sign-in', async () => {
    routes.push([/\/pins\?strong=true$/, () => 'refused']);
    await expect(startPlexSignIn()).rejects.toMatchObject({ reason: 'unreachable' });
  });
});

describe('the account’s servers', () => {
  it('lists the servers with their own token and every address, and leaves out what is not a server', async () => {
    routes.push([/clients\.plex\.tv\/api\/v2\/resources/, () => ({ body: RESOURCES })]);
    const list = await plexServers('account-token');
    expect(calls[0].url).toBe('https://clients.plex.tv/api/v2/resources?includeHttps=1&includeRelay=1&includeIPv6=1');
    expect(calls[0].headers).toMatchObject({ 'X-Plex-Token': 'account-token', 'X-Plex-Client-Identifier': 'rove-test-device', 'X-Plex-Product': 'ROVE' });
    expect(list.map((s) => [s.name, s.machineId, s.owned, s.owner, s.token])).toEqual([
      ['Den', 'machine-den', true, undefined, 'server-token-den'],
      ['A friend’s', 'machine-friend', false, 'sam', 'server-token-friend'],
    ]);
    expect(list[0].connections).toEqual([
      { uri: 'https://192-168-1-10.abc.plex.direct:32400', local: true, relay: false },
      { uri: 'https://203-0-113-9.abc.plex.direct:32400', local: false, relay: false },
      { uri: 'https://198-51-100-7.abc.plex.direct:8443', local: false, relay: true },
    ]);
  });

  it('asks plex.tv itself when the first address for the list does not answer, but not after a refusal', async () => {
    routes.push([/clients\.plex\.tv/, () => 'refused'], [/^https:\/\/plex\.tv\/api\/v2\/resources/, () => ({ body: RESOURCES })]);
    expect((await plexServers('account-token')).map((s) => s.name)).toEqual(['Den', 'A friend’s']);
    resetKit();
    routes.push([/clients\.plex\.tv/, () => ({ status: 401, body: {} })]);
    await expect(plexServers('old-token')).rejects.toMatchObject({ reason: 'auth' });
    expect(calls).toHaveLength(1);
  });

  it('finds a saved server’s addresses of today, and says nothing when plex.tv will not tell', async () => {
    routes.push([/clients\.plex\.tv/, () => ({ body: RESOURCES })]);
    expect(await currentPlexConnections({ token: 'account-token', machineId: 'machine-friend' })).toEqual([{ uri: 'https://203-0-113-50.def.plex.direct:32400', local: false, relay: false }]);
    expect(await currentPlexConnections({ token: 'account-token', machineId: 'machine-unknown' })).toBeNull();
    resetKit();
    routes.push([/plex\.tv/, () => ({ status: 401, body: {} })]);
    expect(await currentPlexConnections({ token: 'a-shared-servers-own-token', machineId: 'machine-den' })).toBeNull();
  });

  it('reads who the account is, for telling two people’s sign-ins apart', async () => {
    routes.push([/plex\.tv\/api\/v2\/user$/, () => ({ body: { id: 4711, uuid: 'abc', username: 'hunter', title: 'hunter', friendlyName: 'Hunter', email: 'x@example.com' } })]);
    expect(await plexAccount('account-token')).toEqual({ id: '4711', name: 'Hunter' });
    expect(calls[0].headers?.['X-Plex-Token']).toBe('account-token');
  });
});
