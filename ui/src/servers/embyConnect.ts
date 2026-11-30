// Emby Connect: one Emby account that knows which servers a person has been invited to. Sign in
// to it, pick from its servers, and each server gives a token of its own in exchange for the key
// Emby Connect holds for it. The Emby Connect password is sent to connect.emby.media only and is
// never kept.
//
// The calls are the ones Emby describes (github.com/MediaBrowser/Emby/wiki/Emby-Connect) and its
// own web client makes (Emby.ApiClient.Javascript, connectionmanager.js):
//   POST connect.emby.media/service/user/authenticate   { nameOrEmail, rawpw }, X-Application
//   GET  connect.emby.media/service/servers?userId=…    X-Application, X-Connect-UserToken
//   GET  <server>/emby/Connect/Exchange?format=json&ConnectUserId=…   X-Emby-Token: the key
// The two disagree on two points, and both readings are accepted here: the sign-in body (the
// description says JSON, the client sends a form) and the names in its answer (`ConnectUserId`
// and `ConnectAccessToken`, or `User.Id` and `AccessToken`).

import { addressesOf, pickAddress, type ServerAddress } from './addresses';
import { ServerError, serverFetch, serviceBase } from './http';
import { embyClientHeaders, probeServer } from './jellyfin';
import type { MediaServer, NewServer } from './types';

const connect = () => serviceBase('embyConnect', 'https://connect.emby.media/service');
const APPLICATION = { 'X-Application': 'ROVE/0.1' };

export interface ConnectAccount {
  userId: string;
  /** Good for listing servers. Not kept after the servers were chosen. */
  token: string;
  name?: string;
}

interface AuthAnswer {
  AccessToken?: string;
  ConnectAccessToken?: string;
  ConnectUserId?: string;
  User?: { Id?: string; Name?: string; DisplayName?: string };
}

function accountFrom(r: AuthAnswer | null): ConnectAccount | null {
  const token = r?.AccessToken ?? r?.ConnectAccessToken;
  const userId = r?.User?.Id ?? r?.ConnectUserId;
  return token && userId ? { token, userId: String(userId), name: r?.User?.DisplayName || r?.User?.Name || undefined } : null;
}

export async function connectSignIn(nameOrEmail: string, password: string): Promise<ConnectAccount> {
  const url = `${connect()}/user/authenticate`;
  const refused = 'Emby Connect did not accept that name and password.';
  let answer: AuthAnswer | null;
  try {
    answer = await serverFetch<AuthAnswer>({ url, method: 'POST', headers: APPLICATION, json: { nameOrEmail, rawpw: password }, service: 'Emby Connect' });
  } catch (e) {
    if (!(e instanceof ServerError) || !e.status) throw e;
    if (e.status === 401 || e.status === 403) throw new ServerError(refused, e.status);
    // Not a refusal: the service may want the form its own client sends.
    const form = new URLSearchParams({ nameOrEmail, rawpw: password }).toString();
    answer = await serverFetch<AuthAnswer>({ url, method: 'POST', headers: { ...APPLICATION, 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }, body: form, service: 'Emby Connect' }).catch((again) => {
      throw again instanceof ServerError && (again.status === 400 || again.status === 401 || again.status === 403) ? new ServerError(refused, again.status, 'auth') : again;
    });
  }
  const account = accountFrom(answer);
  if (!account) throw new ServerError(refused, undefined, 'auth');
  return account;
}

interface ConnectServer {
  Id?: string | number;
  SystemId?: string;
  Name?: string;
  AccessKey?: string;
  Url?: string;
  LocalAddress?: string;
}

export interface ConnectServerChoice {
  name: string;
  /** The server's own id. */
  systemId: string;
  /** What the server exchanges for a token. */
  accessKey: string;
  /** From outside the server's network. */
  remoteUrl?: string;
  /** On the server's network. */
  localUrl?: string;
}

const address = (u: string | undefined) => (u && /^https?:\/\//i.test(u.trim()) ? u.trim().replace(/\/+$/, '') : undefined);

export async function connectServers(account: ConnectAccount): Promise<ConnectServerChoice[]> {
  const list = await serverFetch<ConnectServer[]>({ url: `${connect()}/servers?userId=${encodeURIComponent(account.userId)}`, headers: { ...APPLICATION, 'X-Connect-UserToken': account.token }, service: 'Emby Connect' });
  return (Array.isArray(list) ? list : [])
    .filter((s) => s && s.AccessKey && s.SystemId && (address(s.Url) || address(s.LocalAddress)))
    .map((s) => ({ name: s.Name || 'Emby', systemId: s.SystemId!, accessKey: s.AccessKey!, remoteUrl: address(s.Url), localUrl: address(s.LocalAddress) }));
}

interface ExchangeAnswer {
  LocalUserId?: string;
  AccessToken?: string;
}

/** Asks the server at `url` for a token of its own in exchange for the Emby Connect key. */
async function exchange(url: string, name: string, key: { userId: string; accessKey: string }): Promise<{ token: string; userId: string }> {
  const r = await serverFetch<ExchangeAnswer>({
    url: `${url}/emby/Connect/Exchange?format=json&ConnectUserId=${encodeURIComponent(key.userId)}`,
    headers: await embyClientHeaders(key.accessKey),
    service: name,
  });
  if (!r?.AccessToken || !r.LocalUserId) throw new ServerError(`${name} did not give ROVE a sign-in for this Emby Connect account.`, undefined, 'auth');
  return { token: r.AccessToken, userId: r.LocalUserId };
}

/**
 * One of the account's servers as a server to save: the address that answers here (local first),
 * and the token and user the server gave in exchange for the key.
 */
export async function connectServer(account: Pick<ConnectAccount, 'userId' | 'name'>, choice: ConnectServerChoice): Promise<NewServer> {
  const base = { kind: 'emby' as const, name: choice.name, localUrl: choice.localUrl, remoteUrl: choice.remoteUrl };
  const addresses: ServerAddress[] = addressesOf({ ...base, url: '' });
  const reachable = await pickAddress(base, addresses);
  if (!reachable) throw new ServerError(`${choice.name} did not answer at ${addresses.length > 1 ? 'either of its addresses' : 'its address'}. Is it running, and can it be reached from here?`);
  const key = { userId: account.userId, accessKey: choice.accessKey };
  const got = await exchange(reachable.url, choice.name, key);
  // The id the server itself gives is the one its addresses are checked against later.
  const own = await probeServer(reachable.url, 'emby').catch(() => null);
  return { ...base, machineId: own?.id ?? choice.systemId, url: reachable.url, token: got.token, userId: got.userId, userName: account.name, connect: key };
}

/** Exchanging again for the same server more often than this cannot help. */
const AGAIN_AFTER_MS = 5 * 60 * 1000;
const lastTry = new Map<string, number>();

/**
 * A server added through Emby Connect stopped taking its token: the key the token came from is
 * exchanged once more. Resolves with the new token, or null when the server was not added that
 * way, was asked a moment ago, or refuses the key too.
 */
export async function reExchange(s: MediaServer): Promise<Pick<MediaServer, 'token' | 'userId'> | null> {
  if (s.kind !== 'emby' || !s.connect?.accessKey || !s.connect.userId) return null;
  if (Date.now() - (lastTry.get(s.id) ?? 0) < AGAIN_AFTER_MS) return null;
  lastTry.set(s.id, Date.now());
  try {
    return await exchange(s.url, s.name, s.connect);
  } catch {
    return null;
  }
}
