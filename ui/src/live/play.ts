// What to hand the player for a channel: its address (built from the sign-in for an Xtream
// provider), the catch-up address of a programme the provider still keeps, and the headers a
// provider or a single channel asks for.

import { catchupUrl, withinCatchup } from './catchup';
import type { Channel, Programme, Provider, ProviderSecret } from './types';
import { liveUrl, outputFor, timeshiftUrl } from './xtream';

/** mpv's own identity unless a provider or channel asks for another; an empty one gets refused by some hosts. */
export const DEFAULT_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) ROVE/0.1 libmpv';

const login = (s: ProviderSecret) => (s.server && s.username && s.password ? { server: s.server, username: s.username, password: s.password } : null);

/** The address a channel plays from, or null when what it needs is missing. Only ever a web address. */
export function streamUrl(c: Channel, p: Provider | undefined, s: ProviderSecret): string | null {
  let url: string | null = null;
  if (p?.kind === 'xtream') {
    const l = login(s);
    if (c.direct) url = c.direct;
    else if (l && c.sid !== undefined) url = liveUrl(l, c.sid, outputFor(p.account, p.output));
  } else url = c.url ?? null;
  return url && /^https?:\/\//i.test(url) ? url : null;
}

/** Whether a programme of this channel can be played from its start. */
export function canCatchUp(c: Channel, programme: Pick<Programme, 'start'>, now: number): boolean {
  return withinCatchup(c.catchup, programme.start, now);
}

/** The address of a programme the provider still keeps, or null. */
export function catchupStreamUrl(c: Channel, p: Provider | undefined, s: ProviderSecret, programme: Programme, now: number): string | null {
  if (!c.catchup || !canCatchUp(c, programme, now)) return null;
  if (p?.kind === 'xtream') {
    const l = login(s);
    if (!l || c.sid === undefined) return null;
    return timeshiftUrl(l, c.sid, programme.start, programme.stop - programme.start, p.account, outputFor(p.account, p.output));
  }
  const live = c.url;
  return live ? catchupUrl(live, c.catchup, programme, now) : null;
}

export interface StreamHeaders {
  userAgent: string;
  referrer: string;
  /** mpv's `http-header-fields`: `Name: value` pairs joined by commas, commas in values escaped. */
  fields: string;
}

/** The headers to play a channel with: the channel's own, else its provider's user agent, else ROVE's. */
export function streamHeaders(c: Channel, p: Provider | undefined): StreamHeaders {
  const fields = Object.entries(c.headers ?? {})
    .filter(([k, v]) => /^[A-Za-z0-9-]+$/.test(k) && !/^(user-agent|referer|referrer|host|content-length|connection)$/i.test(k) && !/[\r\n]/.test(v))
    .map(([k, v]) => `${k}: ${v.replace(/,/g, '\\,')}`)
    .join(',');
  const clean = (v: string | undefined) => (v && !/[\r\n]/.test(v) ? v : '');
  return { userAgent: clean(c.userAgent) || clean(p?.userAgent) || DEFAULT_USER_AGENT, referrer: clean(c.referrer), fields };
}

/** How long to wait before each try at getting a channel back, in milliseconds. */
export const RETRY_DELAYS_MS = [600, 1500, 3000, 6000, 12000, 20000];

/** The wait before try number `attempt` (0 for the first), or null when it is time to give up. */
export function retryDelay(attempt: number): number | null {
  return attempt >= 0 && attempt < RETRY_DELAYS_MS.length ? RETRY_DELAYS_MS[attempt] : null;
}

/** The channel a typed number means: the one the provider numbers so, else that place in the list. */
export function channelByNumber(list: Channel[], n: number): Channel | null {
  if (!(n > 0) || !Number.isInteger(n)) return null;
  return list.find((c) => c.num === n) ?? list[n - 1] ?? null;
}

/** The channel `delta` places on from `current` in a list, going round at the ends. */
export function neighbour(list: Channel[], current: Channel, delta: number): Channel | null {
  if (list.length < 2) return null;
  const at = list.findIndex((c) => c.pid === current.pid && c.id === current.id);
  // A channel that is no longer in the list (it was hidden meanwhile): start from the top.
  if (at < 0) return list[delta > 0 ? 0 : list.length - 1];
  return list[(((at + delta) % list.length) + list.length) % list.length];
}
