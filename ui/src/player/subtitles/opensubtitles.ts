// OpenSubtitles.com, through its REST API. Written from its documentation as read on 2026-11-30:
//
//   https://opensubtitles.stoplight.io/docs/opensubtitles-api  (Getting started, Best practices,
//   Error codes, Login, Search for subtitles, Download, User informations, Languages)
//   Terms of use for integrators, last updated 13 October 2026 (same site)
//
// What those say that shapes this file:
// - Two credentials. `Api-Key` belongs to the application ("one key per application"; an app must
//   not make each person create one), and `Authorization: Bearer <token>` to the person, from
//   POST /login with their own user name and password. A free key is enough when each person
//   signs in; downloads then count against that person's own allowance.
// - Searching is not limited. Downloading is: 5 per IP address per 24 hours without a sign-in,
//   and an account's own allowance with one ("from 20 as simple signed up user, to 1000 for VIP"
//   on the Getting started page; the site's help article says 10, so the number shown to the
//   person is the one the account itself reports). POST /download counts one, and answers what
//   is left. The link it returns is temporary: keep the file, not the link.
// - Every request names the app in `User-Agent` ("AppName v1.2.3"), follows redirects, and sends
//   its parameters sorted, in lowercase, without `tt` or leading zeroes in ids.
// - After a sign-in, requests go to the `base_url` host it returned.
// - A free key must show the credit below where subtitles are searched or picked.
// - 5 requests a second per IP address; /login 1 a second, and a 401 there must not be retried.
//
// Nothing here sends anything: these build requests and read answers, so they can be checked
// against the documented examples without a key.

import { parseLang } from '../prefs';
import { SourceError, type SourceLimits, type SourceRequest, type SubtitleQuery, type SubtitleResult } from './types';

export const OS_HOST = 'api.opensubtitles.com';
/** The credit a free key owes, shown wherever subtitles are searched or picked. */
export const OS_CREDIT = { text: 'Subtitles provided by OpenSubtitles.com', url: 'https://opensubtitles.com' };
/** Downloads a day without a sign-in (per IP address), and with an ordinary account. */
export const OS_ANONYMOUS_DOWNLOADS = 5;

/** ROVE's own key, when this build was given one (`VITE_OPENSUBTITLES_API_KEY`). */
export const BUILT_IN_OS_KEY: string = (import.meta.env.VITE_OPENSUBTITLES_API_KEY as string | undefined)?.trim() || '';

export const osUserAgent = () => `ROVE v${__APP_VERSION__}`;

export interface OsAuth {
  appKey: string;
  /** The signed-in person's token. */
  token?: string;
  /** The host the sign-in said to use. */
  host?: string;
}

/** The host to ask: the one a sign-in returned, if it is one of OpenSubtitles' own. Nothing else is ever sent the key. */
export function osHost(host?: string): string {
  const h = (host ?? '').trim().toLowerCase();
  return /^[a-z0-9-]+\.opensubtitles\.com$/.test(h) ? h : OS_HOST;
}

function headers(auth: OsAuth, json = false): Record<string, string> {
  return {
    Accept: '*/*',
    'Api-Key': auth.appKey,
    'User-Agent': osUserAgent(),
    ...(json ? { 'Content-Type': 'application/json' } : null),
    ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : null),
  };
}

/**
 * The person's languages as OpenSubtitles codes. It has two-letter codes, and for the languages
 * with kinds: `pt-pt` and `pt-br`, `zh-cn` (simplified) and `zh-tw` (traditional). It has one
 * Spanish and one French. A language with kinds is asked for in both, so the other kind is
 * there to fall back on; the order results are shown in is decided afterwards.
 */
export function osLanguages(prefs: string[]): string[] {
  const out = new Set<string>();
  for (const code of prefs) {
    const tag = parseLang(code);
    if (!tag) continue;
    if (tag.base === 'pt') ['pt-pt', 'pt-br'].forEach((c) => out.add(c));
    else if (tag.base === 'zh') ['zh-cn', 'zh-tw'].forEach((c) => out.add(c));
    else out.add(tag.base);
  }
  return [...out].sort();
}

/** An OpenSubtitles language code as the settings write languages. */
export function osLanguageOut(code: unknown): string {
  const c = String(code ?? '').trim().toLowerCase();
  if (!c) return 'und';
  if (c === 'pt-br') return 'pt-BR';
  if (c === 'pt-pt') return 'pt-PT';
  if (c === 'zh-cn') return 'zh-Hans';
  if (c === 'zh-tw') return 'zh-Hant';
  // "Chinese bilingual": Chinese with a second language beside it.
  if (c === 'ze') return 'zh';
  return c;
}

/** `tt0133093` or `133093` as OpenSubtitles wants ids: digits, no leading zeroes. */
const bareId = (id: string | number) => String(id).replace(/^tt/i, '').replace(/^0+(?=\d)/, '');

/** Sorted, lowercase, `+` for a space: any other spelling costs a redirect. */
function queryString(params: Record<string, string | number | undefined>): string {
  return Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== '')
    .sort()
    .map((k) => `${k}=${encodeURIComponent(String(params[k]).toLowerCase()).replace(/%20/g, '+').replace(/%2C/gi, ',')}`)
    .join('&');
}

/** A file name without its extension or folder, as a text search. */
const releaseOf = (filename?: string) => filename?.split(/[\\/]/).pop()?.replace(/\.(mkv|mp4|avi|m4v|mov|ts|webm|wmv)$/i, '').trim() || undefined;

/**
 * GET /subtitles. By id when one is known (IMDb before TMDB; for an episode the show's id with
 * the season and episode numbers), by file name or title otherwise. The file's hash goes along
 * when the stream's source gave it: matches on it come first and are marked. Null when there is
 * nothing to search by.
 */
export function osSearchRequest(q: SubtitleQuery, auth: OsAuth): SourceRequest | null {
  const params: Record<string, string | number | undefined> = {};
  const episode = q.type === 'series';
  if (q.imdbId && /^tt\d+$/i.test(q.imdbId)) params[episode ? 'parent_imdb_id' : 'imdb_id'] = bareId(q.imdbId);
  else if (q.tmdbId) params[episode ? 'parent_tmdb_id' : 'tmdb_id'] = bareId(q.tmdbId);
  else {
    const text = releaseOf(q.filename) ?? q.name?.trim();
    if (!text) return null;
    params.query = text;
  }
  if (episode && q.episode !== undefined) {
    params.season_number = q.season ?? 1;
    params.episode_number = q.episode;
  }
  if (q.videoHash && /^[0-9a-f]{16}$/i.test(q.videoHash)) params.moviehash = q.videoHash;
  const languages = osLanguages(q.languages);
  if (languages.length) params.languages = languages.join(',');
  return { url: `https://${osHost(auth.host)}/api/v1/subtitles?${queryString(params)}`, headers: headers(auth) };
}

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

/** The answer of GET /subtitles as results. Entries split over several files (old two-CD rips) fit no single video and are left out. */
export function parseOsSearch(body: unknown): SubtitleResult[] {
  const data = obj(body).data;
  if (!Array.isArray(data)) return [];
  const out: SubtitleResult[] = [];
  for (const entry of data) {
    const a = obj(obj(entry).attributes);
    const files = Array.isArray(a.files) ? a.files.map(obj) : [];
    const fileId = Number(files[0]?.file_id);
    if (files.length !== 1 || !Number.isFinite(fileId) || fileId <= 0) continue;
    out.push({
      source: 'opensubtitles',
      id: String(fileId),
      language: osLanguageOut(a.language),
      release: text(a.release) || text(files[0].file_name) || 'Untitled',
      hearingImpaired: a.hearing_impaired === true,
      forced: a.foreign_parts_only === true,
      hashMatch: a.moviehash_match === true,
      machine: a.machine_translated === true || a.ai_translated === true,
      downloads: typeof a.download_count === 'number' ? a.download_count : undefined,
      uploader: text(obj(a.uploader).name) || undefined,
      get: { kind: 'opensubtitles', fileId },
    });
  }
  return out;
}

export function osLoginRequest(appKey: string, username: string, password: string): SourceRequest {
  return { url: `https://${OS_HOST}/api/v1/login`, method: 'POST', headers: headers({ appKey }, true), body: JSON.stringify({ username, password }) };
}

export interface OsSession {
  token: string;
  host: string;
  /** Downloads a day this account may make. */
  allowed?: number;
  level?: string;
  vip?: boolean;
}

export function parseOsLogin(status: number, body: unknown): OsSession {
  const b = obj(body);
  const token = text(b.token);
  if (status !== 200 || !token) throw osError(status, body, 'login');
  const user = obj(b.user);
  return { token, host: osHost(text(b.base_url)), allowed: typeof user.allowed_downloads === 'number' ? user.allowed_downloads : undefined, level: text(user.level) || undefined, vip: user.vip === true };
}

/** DELETE /logout: ends the session the token stands for. */
export function osLogoutRequest(auth: OsAuth): SourceRequest {
  return { url: `https://${osHost(auth.host)}/api/v1/logout`, method: 'DELETE', headers: headers(auth) };
}

/** GET /infos/user: what the signed-in person may download today, and has left. */
export function osUserRequest(auth: OsAuth): SourceRequest {
  return { url: `https://${osHost(auth.host)}/api/v1/infos/user`, headers: headers(auth) };
}

export function parseOsUser(status: number, body: unknown, now = Date.now()): SourceLimits & { level?: string; vip?: boolean } {
  const d = obj(obj(body).data);
  if (status !== 200 || typeof d.allowed_downloads !== 'number') throw osError(status, body, 'user');
  return { downloadsPerDay: d.allowed_downloads, downloadsLeft: typeof d.remaining_downloads === 'number' ? d.remaining_downloads : undefined, level: text(d.level) || undefined, vip: d.vip === true, at: now };
}

/** GET /infos/formats: the cheapest request that shows the application key and the app's name are accepted. */
export function osKeyCheckRequest(auth: OsAuth): SourceRequest {
  return { url: `https://${OS_HOST}/api/v1/infos/formats`, headers: headers({ appKey: auth.appKey }) };
}

/** POST /download: asks for a temporary link to one file. This is what counts against the allowance. */
export function osDownloadRequest(fileId: number, auth: OsAuth): SourceRequest {
  return { url: `https://${osHost(auth.host)}/api/v1/download`, method: 'POST', headers: headers(auth, true), body: JSON.stringify({ file_id: fileId }) };
}

export interface OsDownload {
  link: string;
  fileName?: string;
  limits: Partial<SourceLimits>;
}

function limitsOf(b: Record<string, unknown>): Partial<SourceLimits> {
  const resets = Date.parse(text(b.reset_time_utc));
  return { downloadsLeft: typeof b.remaining === 'number' ? Math.max(0, b.remaining) : undefined, resetsAt: Number.isFinite(resets) ? resets : undefined };
}

export function parseOsDownload(status: number, body: unknown): OsDownload {
  const b = obj(body);
  const link = text(b.link);
  // The link is fetched by the shell, so it has to be a web address on OpenSubtitles itself.
  if (status !== 200 || !/^https:\/\/([a-z0-9-]+\.)*opensubtitles\.(com|org)\//i.test(link)) throw osError(status, body, 'download');
  return { link, fileName: text(b.file_name) || undefined, limits: limitsOf(b) };
}

/** The token's own end, from its `exp` claim, as a time. Undefined when it cannot be read. */
export function tokenExpiry(token: string | undefined): number | undefined {
  try {
    const payload = (token ?? '').split('.')[1];
    const exp = (JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: unknown }).exp;
    return typeof exp === 'number' ? exp * 1000 : undefined;
  } catch {
    return undefined;
  }
}

/** Whether an error means the token is no longer good and signing in again may help. */
export const tokenRejected = (e: unknown) => e instanceof SourceError && e.problem === 'refused' && e.message === EXPIRED;
const EXPIRED = 'Your OpenSubtitles sign-in has run out. Sign in again in Settings.';

const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** What a failed answer means, as the documentation's "Error codes" page lists them. */
export function osError(status: number, body: unknown, what: 'search' | 'login' | 'download' | 'user' | 'key'): SourceError {
  const b = obj(body);
  const message = (text(b.message) || (typeof body === 'string' ? body : '')).toLowerCase();
  const limits = limitsOf(b);
  if (status === 401) {
    if (what === 'login') return new SourceError('opensubtitles', 'refused', 'OpenSubtitles did not accept that user name and password.');
    return new SourceError('opensubtitles', 'refused', EXPIRED);
  }
  if (status === 403) {
    if (message.includes('user-agent')) return new SourceError('opensubtitles', 'refused', 'OpenSubtitles did not accept how ROVE names itself.');
    return new SourceError('opensubtitles', 'refused', 'OpenSubtitles refused ROVE’s application key.');
  }
  if (status === 406) {
    if (typeof b.remaining === 'number' || message.includes('quota') || message.includes('allowed')) {
      const when = limits.resetsAt ? ` More from ${clock(limits.resetsAt)}.` : '';
      return new SourceError('opensubtitles', 'limit', `You have used today’s OpenSubtitles downloads.${when}`, { ...limits, downloadsLeft: 0 });
    }
    if (message.includes('token')) return new SourceError('opensubtitles', 'refused', EXPIRED);
    if (message.includes('file_id')) return new SourceError('opensubtitles', 'unavailable', 'OpenSubtitles no longer has that file.');
  }
  if (status === 410) return new SourceError('opensubtitles', 'unavailable', 'That download link ran out. Pick the subtitle again.');
  if (status === 429) return new SourceError('opensubtitles', 'busy', 'OpenSubtitles is asking ROVE to slow down. Try again in a moment.');
  // "look for HTTP response code 500 with message invalid": how a dead token shows on other endpoints.
  if (status >= 500 && message.includes('invalid') && what !== 'login') return new SourceError('opensubtitles', 'refused', EXPIRED);
  if (status >= 500) return new SourceError('opensubtitles', 'unavailable', 'OpenSubtitles is not answering properly right now.');
  return new SourceError('opensubtitles', 'unavailable', `OpenSubtitles answered in a way ROVE does not understand (${status}).`);
}
