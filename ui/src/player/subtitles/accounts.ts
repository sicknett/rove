// The keys and the sign-in the subtitle sources need, and what is left of each one's allowance.
// Kept with the other secrets (encrypted for this Windows user), one set for every profile on
// this PC. Nothing here is ever logged, shown in full, or put in an address.

import { create } from 'zustand';
import { nativeFetch, secrets } from '../../lib/native';
import type { SubtitleSourceId } from '../../state/settings';
import {
  BUILT_IN_OS_KEY,
  OS_ANONYMOUS_DOWNLOADS,
  osError,
  osKeyCheckRequest,
  osLoginRequest,
  osLogoutRequest,
  osUserRequest,
  parseOsLogin,
  parseOsUser,
  tokenExpiry,
  type OsAuth,
} from './opensubtitles';
import { parseSubdlAccount, subdlAccountRequest } from './subdl';
import { SOURCE_NAMES, SourceError, type SourceLimits, type SourceRequest } from './types';

const DOC = 'subtitle-sources';

interface Saved {
  opensubtitles?: {
    /** ROVE's application key, when the build has none of its own. */
    appKey?: string;
    username?: string;
    /** Kept so the day-long token can be renewed without asking again. */
    password?: string;
    token?: string;
    host?: string;
    allowed?: number;
    level?: string;
    vip?: boolean;
  };
  subdl?: { key?: string };
}

interface AccountsState {
  loaded: boolean;
  saved: Saved;
  limits: Partial<Record<SubtitleSourceId, SourceLimits>>;
}

export const useSubtitleAccounts = create<AccountsState>(() => ({ loaded: false, saved: {}, limits: {} }));

let loading: Promise<void> | null = null;

/** Reads the saved keys once; safe to call from anywhere that needs them. */
export function loadSubtitleAccounts(): Promise<void> {
  loading ??= secrets
    .read<Saved>(DOC)
    .catch(() => null)
    .then((saved) => useSubtitleAccounts.setState({ loaded: true, saved: saved && typeof saved === 'object' ? saved : {} }));
  return loading;
}

function save(saved: Saved) {
  useSubtitleAccounts.setState({ saved });
  return secrets.write(DOC, saved).catch((e) => console.error('could not save the subtitle sources', e instanceof Error ? e.name : 'error'));
}

/** Adds what a source just said about its allowance to what is known. */
export function noteLimits(source: SubtitleSourceId, limits: Partial<SourceLimits> | undefined) {
  if (!limits || !Object.values(limits).some((v) => v !== undefined)) return;
  const known = useSubtitleAccounts.getState().limits;
  const merged = { ...known[source], ...Object.fromEntries(Object.entries(limits).filter(([, v]) => v !== undefined)), at: Date.now() } as SourceLimits;
  useSubtitleAccounts.setState({ limits: { ...known, [source]: merged } });
}

/**
 * Sends a request through the shell and reads the answer as JSON where it is JSON. A failure to
 * connect becomes a plain sentence: the shell's own message can hold the address, which for some
 * requests would give a key away.
 */
export async function sendTo(source: SubtitleSourceId, req: SourceRequest, signal?: AbortSignal): Promise<{ status: number; body: unknown; headers: Record<string, string> }> {
  let res;
  try {
    res = await nativeFetch({ url: req.url, method: req.method ?? 'GET', headers: req.headers, body: req.body, timeoutMs: 20000 }, signal);
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    throw new SourceError(source, 'network', `${SOURCE_NAMES[source]} could not be reached. Check the connection and try again.`);
  }
  let body: unknown = res.body;
  try {
    body = JSON.parse(res.body);
  } catch {
    /* not JSON: an error page or plain text, kept as text */
  }
  return { status: res.status, body, headers: res.headers ?? {} };
}

// ---------- OpenSubtitles ----------

/** ROVE's application key: the build's own, or the one entered by whoever built it. */
export function osAppKey(): string {
  return BUILT_IN_OS_KEY || useSubtitleAccounts.getState().saved.opensubtitles?.appKey?.trim() || '';
}

export const osSignedIn = () => !!useSubtitleAccounts.getState().saved.opensubtitles?.token;

export async function setOsAppKey(key: string) {
  const saved = useSubtitleAccounts.getState().saved;
  const appKey = key.trim();
  const res = await sendTo('opensubtitles', osKeyCheckRequest({ appKey }));
  if (res.status !== 200) throw osError(res.status, res.body, 'key');
  await save({ ...saved, opensubtitles: { ...saved.opensubtitles, appKey } });
}

export async function removeOsAppKey() {
  const saved = useSubtitleAccounts.getState().saved;
  await save({ ...saved, opensubtitles: undefined });
  useSubtitleAccounts.setState({ limits: { ...useSubtitleAccounts.getState().limits, opensubtitles: undefined } });
}

let signingIn: Promise<OsAuth> | null = null;
let lastLogin = 0;

async function login(username: string, password: string): Promise<OsAuth> {
  const appKey = osAppKey();
  if (!appKey) throw new SourceError('opensubtitles', 'not-set-up', 'OpenSubtitles needs ROVE’s application key first.');
  // The sign-in endpoint allows one request a second.
  const wait = lastLogin + 1100 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastLogin = Date.now();
  const res = await sendTo('opensubtitles', osLoginRequest(appKey, username, password));
  const session = parseOsLogin(res.status, res.body);
  const saved = useSubtitleAccounts.getState().saved;
  await save({ ...saved, opensubtitles: { ...saved.opensubtitles, username, password, token: session.token, host: session.host, allowed: session.allowed, level: session.level, vip: session.vip } });
  if (session.allowed !== undefined) noteLimits('opensubtitles', { downloadsPerDay: session.allowed });
  return { appKey, token: session.token, host: session.host };
}

/** Signs the person in with their own OpenSubtitles account. Throws a `SourceError` with a sentence when it is refused. */
export function signInOs(username: string, password: string): Promise<OsAuth> {
  return login(username.trim(), password);
}

export async function signOutOs() {
  const saved = useSubtitleAccounts.getState().saved;
  const os = saved.opensubtitles;
  if (os?.token) await sendTo('opensubtitles', osLogoutRequest({ appKey: osAppKey(), token: os.token, host: os.host })).catch(() => undefined);
  await save({ ...saved, opensubtitles: os?.appKey ? { appKey: os.appKey } : undefined });
  useSubtitleAccounts.setState({ limits: { ...useSubtitleAccounts.getState().limits, opensubtitles: undefined } });
}

/**
 * What to send OpenSubtitles requests with. A token that has run out (they last a day) is
 * renewed with the saved sign-in, once; if that is refused the sign-in is dropped, because
 * the same user name and password must not be sent again.
 */
export async function osAuth(renew = false): Promise<OsAuth> {
  await loadSubtitleAccounts();
  const appKey = osAppKey();
  if (!appKey) throw new SourceError('opensubtitles', 'not-set-up', 'OpenSubtitles is not set up in this build of ROVE.');
  const os = useSubtitleAccounts.getState().saved.opensubtitles;
  if (!os?.token) return { appKey };
  const expires = tokenExpiry(os.token);
  const stale = renew || (expires !== undefined && expires - Date.now() < 5 * 60 * 1000);
  if (!stale) return { appKey, token: os.token, host: os.host };
  if (!os.username || !os.password) return { appKey };
  signingIn ??= login(os.username, os.password)
    .catch(async (e) => {
      if (e instanceof SourceError && e.problem === 'refused') {
        const saved = useSubtitleAccounts.getState().saved;
        await save({ ...saved, opensubtitles: os.appKey ? { appKey: os.appKey } : undefined });
      }
      throw e;
    })
    .finally(() => (signingIn = null));
  return signingIn;
}

// ---------- SubDL ----------

export const subdlKey = () => useSubtitleAccounts.getState().saved.subdl?.key?.trim() || '';

/** Saves the person's SubDL key once SubDL has accepted it. */
export async function setSubdlKey(key: string) {
  const k = key.trim();
  const res = await sendTo('subdl', subdlAccountRequest(k));
  noteLimits('subdl', parseSubdlAccount(res.status, res.body));
  await save({ ...useSubtitleAccounts.getState().saved, subdl: { key: k } });
}

export async function removeSubdlKey() {
  await save({ ...useSubtitleAccounts.getState().saved, subdl: undefined });
  useSubtitleAccounts.setState({ limits: { ...useSubtitleAccounts.getState().limits, subdl: undefined } });
}

// ---------- Both ----------

/** Whether a source has what it needs to be asked at all. */
export function sourceReady(source: SubtitleSourceId): boolean {
  return source === 'opensubtitles' ? !!osAppKey() : !!subdlKey();
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** What is left today, in words, from what the source last said. Null when it has said nothing yet. */
export function limitsText(source: SubtitleSourceId, limits: SourceLimits | undefined, signedIn: boolean): string | null {
  if (source === 'opensubtitles') {
    if (limits?.downloadsLeft !== undefined) return `${plural(limits.downloadsLeft, 'download')} left today${limits.downloadsPerDay ? ` of ${limits.downloadsPerDay.toLocaleString('en-US')}` : ''}`;
    if (limits?.downloadsPerDay !== undefined) return `${plural(limits.downloadsPerDay, 'download')} a day`;
    return signedIn ? null : `${plural(OS_ANONYMOUS_DOWNLOADS, 'download')} a day without a sign-in`;
  }
  const parts: string[] = [];
  if (limits?.searchesLeft !== undefined) parts.push(plural(limits.searchesLeft, 'search', 'searches'));
  if (limits?.downloadsLeft !== undefined) parts.push(plural(limits.downloadsLeft, 'download'));
  return parts.length ? `${parts.join(' and ')} left today` : null;
}

/** Asks a source whether it accepts what is saved, and says what it answered in a sentence. */
export async function testSource(source: SubtitleSourceId): Promise<string> {
  await loadSubtitleAccounts();
  if (source === 'subdl') {
    const key = subdlKey();
    if (!key) throw new SourceError('subdl', 'not-set-up', 'Enter your SubDL API key first.');
    const res = await sendTo('subdl', subdlAccountRequest(key));
    const account = parseSubdlAccount(res.status, res.body);
    noteLimits('subdl', account);
    const left = limitsText('subdl', account, true);
    return `SubDL accepts the key${account.plan ? ` (${account.plan} plan)` : ''}.${left ? ` ${left[0].toUpperCase()}${left.slice(1)}.` : ''}`;
  }
  const appKey = osAppKey();
  if (!appKey) throw new SourceError('opensubtitles', 'not-set-up', 'OpenSubtitles needs ROVE’s application key first.');
  const check = await sendTo('opensubtitles', osKeyCheckRequest({ appKey }));
  if (check.status !== 200) throw osError(check.status, check.body, 'key');
  if (!osSignedIn()) return `OpenSubtitles accepts ROVE’s key. Without a sign-in it allows ${OS_ANONYMOUS_DOWNLOADS} downloads a day from this address.`;
  let auth = await osAuth();
  let res = await sendTo('opensubtitles', osUserRequest(auth));
  if (res.status !== 200 && auth.token) {
    // A token that died early: sign in again once, then ask again.
    auth = await osAuth(true);
    res = await sendTo('opensubtitles', osUserRequest(auth));
  }
  const user = parseOsUser(res.status, res.body);
  noteLimits('opensubtitles', user);
  const name = useSubtitleAccounts.getState().saved.opensubtitles?.username;
  return `Signed in to OpenSubtitles${name ? ` as ${name}` : ''}${user.vip ? ' (VIP)' : ''}. ${limitsText('opensubtitles', user, true) ?? ''}.`.replace(' .', '.');
}
