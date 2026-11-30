// HTTP for media servers (through the shell, so LAN servers and self-signed setups behave like
// any other request), plus ROVE's per-install device id that servers list sessions under.

import { docs, nativeFetch, NetworkError } from '../lib/native';

/**
 * Why a request to a server failed, as far as it can be told apart:
 * - `timeout`: nothing came back in time
 * - `unreachable`: nothing answered at the address (refused, no route, the PC is offline)
 * - `dns`: the name in the address does not exist
 * - `tls`: the server's certificate was not accepted
 * - `auth`: the server answered and refused the sign-in (401 or 403)
 * - `http`: the server answered with another error
 * - `not-server`: something answered, and it is not the server that was asked for
 */
export type FailureReason = 'timeout' | 'unreachable' | 'dns' | 'tls' | 'auth' | 'http' | 'not-server';

export class ServerError extends Error {
  readonly reason: FailureReason;
  constructor(
    message: string,
    readonly status?: number,
    reason?: FailureReason,
  ) {
    super(message);
    this.name = 'ServerError';
    this.reason = reason ?? (status === 401 || status === 403 ? 'auth' : status ? 'http' : 'unreachable');
  }
}

/** What a proxy or tunnel in front of a server answers when the server behind it is not there. */
const GATEWAY_DOWN = new Set([502, 503, 504, 521, 522, 523, 524]);

/**
 * The server could not be talked to at this address: nothing answered, or what sits in front of
 * it says the server is not there. Another of its addresses may still answer.
 */
export function isUnreachable(e: unknown): boolean {
  if (!(e instanceof ServerError)) return false;
  return e.reason === 'timeout' || e.reason === 'unreachable' || e.reason === 'dns' || e.reason === 'tls' || (e.status !== undefined && GATEWAY_DOWN.has(e.status));
}

/** The server answered and refused the sign-in. */
export function isAuthFailure(e: unknown): boolean {
  return e instanceof ServerError && e.reason === 'auth';
}

/** Why a request never got an answer, from what the shell (or the browser) said about it. */
export function transportReason(e: unknown): FailureReason {
  const text = e instanceof Error ? `${e.name} ${e.message}` : String(e);
  if (/abort|timed? ?out|deadline/i.test(text)) return 'timeout';
  if (/dns|resolve|no such host|name or service not known|not known/i.test(text)) return 'dns';
  if (/certificate|tls|ssl|handshake/i.test(text)) return 'tls';
  return 'unreachable';
}

export interface ServerRequest {
  url: string;
  method?: 'GET' | 'POST' | 'DELETE' | 'PUT';
  headers?: Record<string, string>;
  json?: unknown;
  /** A body sent as it is (a form), with the `Content-Type` given in `headers`. */
  body?: string;
  timeoutMs?: number;
  /** Name used in error messages. */
  service?: string;
}

/** The shell's own limit ends a request first; this one is for the browser, which has none. */
const TIMEOUT_GRACE_MS = 750;

export async function serverFetch<T = unknown>(req: ServerRequest): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', ...req.headers };
  let body: string | undefined = req.body;
  if (req.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(req.json);
  }
  const name = req.service ?? 'The server';
  const timeoutMs = req.timeoutMs ?? 20000;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs + TIMEOUT_GRACE_MS);
  let res;
  try {
    res = await nativeFetch({ url: req.url, method: req.method ?? 'GET', headers, body, timeoutMs }, abort.signal);
  } catch (e) {
    const reason = e instanceof NetworkError || e instanceof Error ? transportReason(e) : 'unreachable';
    throw new ServerError(reason === 'timeout' ? `${name} took too long to answer.` : `${name} could not be reached.`, undefined, reason);
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 401 || res.status === 403) throw new ServerError(`${name} did not accept the sign-in.`, res.status);
  if (res.status >= 400) throw new ServerError(`${name} answered HTTP ${res.status}.`, res.status);
  const text = res.body.trim();
  if (!text) return null as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return text as T;
  }
}

/** Without a trailing slash; http:// added when no scheme was typed. */
export function normalizeUrl(input: string): string {
  let u = input.trim();
  if (!/^https?:\/\//i.test(u)) u = `http://${u}`;
  return u.replace(/\/+$/, '');
}

/**
 * Where an account service lives (plex.tv, Emby Connect). In a development build the address can
 * be pointed at a stand-in by setting `rove.dev.<name>` in the page's storage, which is how the
 * sign-in flows are tried without an account; a release build always uses the real address.
 */
export function serviceBase(name: string, real: string): string {
  if (!import.meta.env.DEV || typeof localStorage === 'undefined') return real;
  try {
    return localStorage.getItem(`rove.dev.${name}`) || real;
  } catch {
    return real;
  }
}

let deviceId: string | null = null;

export async function roveDeviceId(): Promise<string> {
  if (deviceId) return deviceId;
  const saved = await docs.read<{ id: string }>('device').catch(() => null);
  if (saved?.id) return (deviceId = saved.id);
  const id = `rove-${crypto.randomUUID()}`;
  await docs.write('device', { id }).catch(() => undefined);
  return (deviceId = id);
}

/** Memoised per key for `ttlMs`; failures are not cached. */
export function cached<T>(ttlMs: number) {
  const store = new Map<string, { at: number; value: Promise<T> }>();
  return (key: string, load: () => Promise<T>): Promise<T> => {
    const hit = store.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.value;
    const value = load();
    store.set(key, { at: Date.now(), value });
    value.catch(() => store.delete(key));
    return value;
  };
}

export const sizeLabel = (bytes?: number) => {
  if (!bytes) return '';
  const gb = bytes / 1024 ** 3;
  return gb >= 1 ? `${gb.toFixed(gb >= 10 ? 0 : 1)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`;
};

export function resolutionLabel(width?: number, height?: number): string {
  const w = width ?? 0;
  const h = height ?? 0;
  if (w >= 3200 || h >= 2000) return '4K';
  if (w >= 1800 || h >= 1000) return '1080p';
  if (w >= 1200 || h >= 700) return '720p';
  if (h > 0) return `${h}p`;
  return '';
}
