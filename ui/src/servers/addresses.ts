// A server's addresses: which ones it has, in which order they are preferred, which of them
// answers right now, and how to say what is wrong with one that does not.
//
// A server added by address has a local address and, optionally, a remote one. A Plex server has
// the list plex.tv gave for it. Either way the order is the same: on this network first, then
// direct from outside, then (Plex only) Plex's relay, which is slow and limited.

import { rawAdapter } from './adapters';
import { normalizeUrl, ServerError, type FailureReason } from './http';
import type { MediaServer } from './types';

export type AddressKind = 'local' | 'remote' | 'relay';

export interface ServerAddress {
  url: string;
  kind: AddressKind;
}

const clean = (url: string) => url.trim().replace(/\/+$/, '');

/** Whether an address can only be reached from the network it is on (a home address). */
export function isLocalAddress(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, '');
  } catch {
    return false;
  }
  if (host === 'localhost' || host === '::1' || /\.(local|lan|home|internal|home\.arpa)$/.test(host)) return true;
  const v4 = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  if (v4) {
    const a = Number(v4[1]);
    const b = Number(v4[2]);
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  if (host.includes(':')) return /^(fe80|f[cd][0-9a-f]{2}):/.test(host);
  // A bare name ("nas", "media-pc") only means something on the network that gave it.
  return !host.includes('.');
}

/** Every address the server can be tried at, best first, each once. */
export function addressesOf(s: Pick<MediaServer, 'kind' | 'url' | 'localUrl' | 'remoteUrl' | 'connections'>): ServerAddress[] {
  const out: ServerAddress[] = [];
  const add = (url: string | undefined, kind: AddressKind) => {
    const u = url ? clean(url) : '';
    if (u && !out.some((a) => a.url === u)) out.push({ url: u, kind });
  };
  if (s.kind === 'plex' && s.connections?.length) {
    const kindOf = (c: { local: boolean; relay: boolean }): AddressKind => (c.relay ? 'relay' : c.local ? 'local' : 'remote');
    for (const kind of ['local', 'remote', 'relay'] as AddressKind[]) for (const c of s.connections) if (kindOf(c) === kind) add(c.uri, kind);
    // An address in use that plex.tv no longer lists is still worth a try, after the listed ones.
    add(s.url, isLocalAddress(s.url) ? 'local' : 'remote');
    return out;
  }
  if (s.localUrl || s.remoteUrl) {
    add(s.localUrl, 'local');
    add(s.remoteUrl, 'remote');
    return out;
  }
  // Added before there were two: the one address is whichever kind it looks like.
  add(s.url, isLocalAddress(s.url) ? 'local' : 'remote');
  return out;
}

/** The two addresses of a server added by address, as the form to edit them shows them. */
export function addressFields(s: Pick<MediaServer, 'url' | 'localUrl' | 'remoteUrl'>): { local: string; remote: string } {
  if (s.localUrl || s.remoteUrl) return { local: s.localUrl ?? '', remote: s.remoteUrl ?? '' };
  return isLocalAddress(s.url) ? { local: s.url, remote: '' } : { local: '', remote: s.url };
}

/**
 * What is saved for the addresses typed into that form. A single address is filed by what it
 * looks like, whichever box it was typed into, so its status is worded for what it is.
 */
export function typedAddresses(local: string, remote: string): { localUrl?: string; remoteUrl?: string } {
  const l = local.trim() ? normalizeUrl(local) : undefined;
  const r = remote.trim() ? normalizeUrl(remote) : undefined;
  if (l && r && l !== r) return { localUrl: l, remoteUrl: r };
  const one = l ?? r;
  if (!one) return {};
  return isLocalAddress(one) ? { localUrl: one } : { remoteUrl: one };
}

/**
 * How long an address is given to answer. A local address answers at once or not at all, so a
 * PC away from home does not wait long before the remote address is used.
 */
export const ADDRESS_TIMEOUT_MS: Record<AddressKind, number> = { local: 2500, remote: 8000, relay: 10000 };

export type Ping = (s: Pick<MediaServer, 'kind' | 'name' | 'machineId'>, address: ServerAddress) => Promise<void>;

const ping: Ping = (s, address) => rawAdapter(s.kind).ping(s, address.url, ADDRESS_TIMEOUT_MS[address.kind]);

/**
 * The best address that answers: all are asked at once, and the one earliest in the order wins
 * as soon as every address before it has failed. A remote address that answers faster than the
 * local one therefore still loses to it. Null when none answers.
 */
export function pickAddress(s: Pick<MediaServer, 'kind' | 'name' | 'machineId'>, addresses: ServerAddress[], ask: Ping = ping): Promise<ServerAddress | null> {
  if (!addresses.length) return Promise.resolve(null);
  const answered: (boolean | undefined)[] = addresses.map(() => undefined);
  return new Promise((resolve) => {
    const settle = () => {
      for (let i = 0; i < addresses.length; i++) {
        if (answered[i] === true) return resolve(addresses[i]);
        if (answered[i] === undefined) return;
      }
      resolve(null);
    };
    addresses.forEach((a, i) => {
      ask(s, a)
        .then(
          () => (answered[i] = true),
          () => (answered[i] = false),
        )
        .then(settle);
    });
  });
}

export interface AddressCheck extends ServerAddress {
  ok: boolean;
  /** Why not, when it did not answer as this server. */
  reason?: FailureReason;
  /** The HTTP status, when the answer was an error. */
  status?: number;
  /** How long the answer took. */
  ms?: number;
}

export async function checkAddress(s: Pick<MediaServer, 'kind' | 'name' | 'machineId'>, address: ServerAddress, ask: Ping = ping): Promise<AddressCheck> {
  const started = Date.now();
  try {
    await ask(s, address);
    return { ...address, ok: true, ms: Date.now() - started };
  } catch (e) {
    if (e instanceof ServerError) return { ...address, ok: false, reason: e.reason, status: e.status };
    return { ...address, ok: false, reason: 'unreachable' };
  }
}

/** Every address asked at once; the answers in the order of the addresses. */
export function checkAddresses(s: Pick<MediaServer, 'kind' | 'name' | 'machineId'>, addresses: ServerAddress[], ask: Ping = ping): Promise<AddressCheck[]> {
  return Promise.all(addresses.map((a) => checkAddress(s, a, ask)));
}

export const ADDRESS_LABELS: Record<AddressKind, string> = { local: 'Local', remote: 'Remote', relay: 'Relay' };

/** What is wrong with an address, in plain words, or that it answers. One line per address. */
export function addressLine(check: Pick<AddressCheck, 'kind' | 'ok' | 'reason' | 'status'>, opts: { inUse?: boolean } = {}): string {
  const label = ADDRESS_LABELS[check.kind];
  if (check.ok) return `${label}: answering${opts.inUse ? ', in use' : ''}`;
  switch (check.reason) {
    case 'timeout':
      return `${label}: timed out`;
    case 'dns':
      return `${label}: no server has this name, check the address`;
    case 'tls':
      return `${label}: the server’s certificate was not accepted`;
    case 'not-server':
      return `${label}: something else answers at this address`;
    case 'auth':
      // Asked without a sign-in, so a refusal here comes from something in front of the server.
      return `${label}: the address refused ROVE (HTTP ${check.status ?? 401}), check what sits in front of the server`;
    case 'http':
      return `${label}: the server answered with an error${check.status ? ` (HTTP ${check.status})` : ''}`;
    default:
      if (check.kind === 'local') return 'Local: nothing answered at this address, check this PC is on the same network';
      if (check.kind === 'relay') return 'Relay: Plex’s relay did not answer';
      return 'Remote: nothing answered at this address, check the server can be reached from outside its network';
  }
}

/** The server answered and no longer accepts the saved sign-in. */
export const SIGN_IN_REFUSED = 'Sign-in refused: sign in again';

export type AuthState = 'ok' | 'refused' | 'unknown';

export interface ServerStatus {
  /** When the check finished. */
  checkedAt: number;
  addresses: AddressCheck[];
  /** Whether the server took the saved sign-in at the address in use. */
  auth: AuthState;
  /** The address requests go to after the check, when one answers. */
  inUse?: string;
}

export type StatusTone = 'ok' | 'warn' | 'bad' | 'off' | 'unknown';

/**
 * A server's state in one word and one line: reachable and signed in; reachable, but not at its
 * preferred address; or not usable, and why.
 */
export function statusSummary(server: Pick<MediaServer, 'enabled' | 'token'>, status: ServerStatus | undefined, checking = false): { tone: StatusTone; text: string } {
  // Came with a shared setup, without its sign-in.
  if (!server.token) return { tone: 'bad', text: 'Not signed in: sign in to use it' };
  if (!server.enabled) return { tone: 'off', text: 'Switched off' };
  // Known from any request that was refused, with or without a check of the addresses.
  if (status?.auth === 'refused') return { tone: 'bad', text: SIGN_IN_REFUSED };
  if (!status || !status.addresses.length) return { tone: 'unknown', text: checking ? 'Checking…' : 'Not checked yet' };
  const up = status.addresses.filter((a) => a.ok);
  if (!up.length) return { tone: 'bad', text: status.addresses.length > 1 ? 'Cannot be reached at any of its addresses' : 'Cannot be reached' };
  const used = status.addresses.find((a) => a.url === status.inUse) ?? up[0];
  const best = status.addresses[0];
  const where = used.kind === 'local' ? 'on this network' : used.kind === 'relay' ? 'through Plex’s relay' : 'at its remote address';
  if (used.kind !== best.kind) return { tone: 'warn', text: `Reachable ${where}` };
  return { tone: 'ok', text: `Reachable ${where}` };
}
