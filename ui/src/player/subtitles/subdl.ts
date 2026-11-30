// SubDL, through its API. Written from its documentation as read on 2026-11-30:
//
//   https://subdl.com/developers   (API v2: subtitle search, download, account and usage, errors)
//   https://subdl.com/api-doc      (the classic v1 page: response fields, dl.subdl.com links)
//   https://subdl.com/terms        (Terms of Service, last updated September 6, 2026)
//
// What those say that shapes this file:
// - The terms let an app have "each user bring their own API key", each key used only for that
//   person. So the key is the person's, entered in Settings and kept with the other secrets.
// - The key goes in an `Authorization: Bearer` header (v2), never in an address.
// - GET /api/v2/subtitles/search takes one of imdb_id, tmdb_id (with `type`), film_name or
//   file_name, plus languages and, for TV, season and episode. Each subtitle has a `url` for its
//   zip and, unless switched off, `unpack_files[]`: every file inside with its own direct url.
// - Files come from dl.subdl.com: the address in the answer appended to that host. Without a key
//   that host allows 300 downloads a day per IP address.
// - A free key has 2,000 searches and 50 key-counted downloads a day; GET /api/v2/me says what is
//   left, and every answer carries X-RateLimit-Limit, -Remaining and -Reset.
// - Errors are `{error: {code, message}}` (v2) or `{status: false, error: "..."}` (v1).
//
// The v2 page shows no example answer for the subtitle search, so the reader below accepts the
// field names of both pages (`language` or `lang`, `release_name` or `name`, with or without
// `unpack_files`). Nothing here sends anything.

import { parseLang } from '../prefs';
import { SourceError, type SourceLimits, type SourceRequest, type SubtitleQuery, type SubtitleResult } from './types';

export const SUBDL_API = 'https://api.subdl.com';
export const SUBDL_FILES = 'https://dl.subdl.com';

const SUBTITLE_EXT = /\.(srt|ass|ssa|vtt|sub|smi)$/i;

/**
 * The person's languages as SubDL codes: upper-case two-letter codes, with `BR_PT` for Brazilian
 * Portuguese and `ZH_BG` for traditional Chinese beside plain `PT` and `ZH`. A language with
 * kinds is asked for in both, so the other kind is there to fall back on.
 */
export function subdlLanguages(prefs: string[]): string[] {
  const out = new Set<string>();
  for (const code of prefs) {
    const tag = parseLang(code);
    if (!tag) continue;
    if (tag.base === 'pt') ['PT', 'BR_PT'].forEach((c) => out.add(c));
    else if (tag.base === 'zh') ['ZH', 'ZH_BG'].forEach((c) => out.add(c));
    else out.add(tag.base.toUpperCase());
  }
  return [...out];
}

/** Language names SubDL writes out where another answer has the code. */
const NAMED: Record<string, string> = {
  'brazillian portuguese': 'pt-BR',
  'brazilian portuguese': 'pt-BR',
  'big 5 code': 'zh-Hant',
  'chinese bg code': 'zh',
  farsi_persian: 'fa',
  'farsi/persian': 'fa',
};

/** A SubDL language (`EN`, `BR_PT`, `ZH_BG`, or a name like `english`) as the settings write languages. */
export function subdlLanguageOut(value: unknown): string {
  const raw = String(value ?? '').trim();
  if (!raw) return 'und';
  const upper = raw.toUpperCase();
  if (upper === 'BR_PT') return 'pt-BR';
  if (upper === 'ZH_BG' || upper === 'BIG_5') return 'zh-Hant';
  const named = NAMED[raw.toLowerCase()];
  if (named) return named;
  const tag = parseLang(raw.replace(/_/g, '-'), raw);
  if (!tag) return 'und';
  if (tag.variant === 'br') return 'pt-BR';
  if (tag.variant === 'hant') return 'zh-Hant';
  if (tag.variant === 'hans') return 'zh-Hans';
  return tag.base;
}

const authHeaders = (key: string): Record<string, string> => ({ Accept: 'application/json', Authorization: `Bearer ${key}` });

/** GET /api/v2/subtitles/search. Null when there is nothing to search by. */
export function subdlSearchRequest(q: SubtitleQuery, key: string): SourceRequest | null {
  const params: [string, string][] = [];
  if (q.imdbId && /^tt\d+$/i.test(q.imdbId)) params.push(['imdb_id', q.imdbId.toLowerCase()]);
  else if (q.tmdbId) params.push(['tmdb_id', String(q.tmdbId)]);
  else if (q.filename?.trim()) params.push(['file_name', q.filename.trim()]);
  else if (q.name?.trim()) params.push(['film_name', q.name.trim()]);
  else return null;
  // A TMDB id is only one title together with its type; the type narrows the others too.
  params.push(['type', q.type === 'series' ? 'tv' : 'movie']);
  if (q.type === 'series' && q.episode !== undefined) {
    params.push(['season', String(q.season ?? 1)]);
    params.push(['episode', String(q.episode)]);
  }
  const languages = subdlLanguages(q.languages);
  if (languages.length) params.push(['languages', languages.join(',')]);
  params.push(['subs_per_page', '30']);
  const query = params.map(([k, v]) => `${k}=${encodeURIComponent(v).replace(/%2C/gi, ',')}`).join('&');
  return { url: `${SUBDL_API}/api/v2/subtitles/search?${query}`, headers: authHeaders(key) };
}

/** GET /api/v2/me: the plan and what is left of today's searches and downloads. */
export function subdlAccountRequest(key: string): SourceRequest {
  return { url: `${SUBDL_API}/api/v2/me`, headers: authHeaders(key) };
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined);

/**
 * A file address from an answer as one the shell may fetch: on SubDL's own file host, or a path
 * to append to it. Anything else (another host, another scheme) is refused.
 */
export function subdlFileUrl(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  if (raw.startsWith('/')) return raw.startsWith('//') ? null : `${SUBDL_FILES}${raw}`;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && (u.hostname === 'dl.subdl.com' || u.hostname === 'api.subdl.com') ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Whether a file name says it is this episode: S02E05, 2x05, or " - 05 " in a pack of one season. */
export function namesEpisode(name: string, season: number | undefined, episode: number): boolean {
  const n = name.toLowerCase();
  const s = season ?? 1;
  const se = new RegExp(`s0*${s}[ ._-]*e0*${episode}(?!\\d)`).test(n) || new RegExp(`(?<!\\d)0*${s}x0*${episode}(?!\\d)`).test(n);
  if (se) return true;
  // Another season or episode written out in full rules it out.
  if (/s\d+[ ._-]*e\d+/.test(n) || /(?<!\d)\d+x\d+(?!\d)/.test(n)) return false;
  // A bare number set apart from the rest ("Show - 05 [1080p]"), but not half of "5.1" or "2.0".
  return new RegExp(`(?:^|[ _\\-\\[(#]|(?<!\\d)\\.|\\bep?|episode[ ._]?)0*${episode}(?!\\.\\d)(?=$|[ ._\\-\\])v])`).test(n.replace(SUBTITLE_EXT, ''));
}

const forcedName = (name: string) => /\bforced\b|foreign[ ._-]?parts/i.test(name);
const hiFlag = (v: unknown) => v === true || v === 1 || v === '1';

/**
 * The answer of the subtitle search as results. An archive that lists its files gives one result
 * per file that fits (the episode asked for, out of a season pack); one that does not is a single
 * result whose zip is opened when it is picked.
 */
export function parseSubdlSearch(body: unknown, q: Pick<SubtitleQuery, 'type' | 'season' | 'episode'>): SubtitleResult[] {
  const list = obj(body).subtitles;
  if (!Array.isArray(list)) return [];
  const wantEpisode = q.type === 'series' && q.episode !== undefined ? q.episode : undefined;
  const out: SubtitleResult[] = [];
  const seen = new Set<string>();
  const add = (r: SubtitleResult) => {
    if (seen.has(r.id)) return;
    seen.add(r.id);
    out.push(r);
  };
  for (const entry of list) {
    const s = obj(entry);
    const language = subdlLanguageOut(s.language ?? s.lang);
    const release = text(s.release_name) || (Array.isArray(s.releases) ? text(s.releases[0]) : '') || text(s.name) || 'Untitled';
    const season = num(s.season);
    const episode = num(s.episode);
    const from = num(s.episode_from);
    const to = num(s.episode_end);
    const pack = s.full_season === true || (from !== undefined && to !== undefined && to > from);
    if (wantEpisode !== undefined) {
      // Another season's subtitles, or one for another single episode, are not for this video.
      if (season !== undefined && season !== 0 && q.season !== undefined && season !== q.season) continue;
      if (!pack && episode !== undefined && episode !== 0 && episode !== wantEpisode) continue;
      if (pack && from !== undefined && to !== undefined && (wantEpisode < from || wantEpisode > to)) continue;
    }
    const nId = text(s.n_id) || undefined;
    const files = (Array.isArray(s.unpack_files) ? s.unpack_files : []).map(obj);
    const usable = files.filter((f) => {
      const name = text(f.name);
      const format = text(f.format).toLowerCase();
      if (format ? !SUBTITLE_EXT.test(`.${format}`) : !SUBTITLE_EXT.test(name)) return false;
      if (wantEpisode === undefined) return true;
      const fe = num(f.episode);
      if (fe !== undefined && fe !== 0) return fe === wantEpisode && (num(f.season) ?? q.season ?? 1) === (q.season ?? 1);
      return pack ? namesEpisode(name, q.season, wantEpisode) : true;
    });
    for (const f of usable) {
      const url = subdlFileUrl(f.url);
      if (!url) continue;
      const name = text(f.release_name) || text(f.name) || release;
      add({
        source: 'subdl',
        id: text(f.file_n_id) || url,
        language: f.language !== undefined ? subdlLanguageOut(f.language) : language,
        release: name.replace(SUBTITLE_EXT, ''),
        hearingImpaired: f.hi !== undefined ? hiFlag(f.hi) : hiFlag(s.hi),
        forced: forcedName(name) || forcedName(release),
        hashMatch: false,
        machine: s.ai_translated === true,
        uploader: text(s.author) || undefined,
        get: { kind: 'subdl', url, nId },
      });
    }
    if (usable.length || files.length) continue;
    const url = subdlFileUrl(s.url);
    if (!url) continue;
    add({
      source: 'subdl',
      id: nId || url,
      language,
      release: release.replace(/\.zip$/i, ''),
      hearingImpaired: hiFlag(s.hi),
      forced: forcedName(release),
      hashMatch: false,
      machine: s.ai_translated === true,
      uploader: text(s.author) || undefined,
      pack: pack || undefined,
      get: { kind: 'subdl', url, nId },
    });
  }
  return out;
}

export function parseSubdlAccount(status: number, body: unknown, now = Date.now()): SourceLimits & { plan?: string } {
  if (status !== 200) throw subdlError(status, body);
  const b = obj(body);
  const usage = obj(b.usage);
  const search = obj(usage.search);
  const downloads = obj(usage.downloads);
  if (!Object.keys(usage).length && !Object.keys(obj(b.plan)).length) throw new SourceError('subdl', 'unavailable', 'SubDL answered in a way ROVE does not understand.');
  return { plan: text(obj(b.plan).name) || undefined, searchesLeft: num(search.remaining), searchesPerDay: num(search.limit), downloadsLeft: num(downloads.remaining), downloadsPerDay: num(downloads.limit), at: now };
}

/** What the rate-limit headers on any answer say is left of today's searches. */
export function subdlHeaderLimits(headers: Record<string, string>, now = Date.now()): Partial<SourceLimits> {
  const left = num(headers['x-ratelimit-remaining']);
  const limit = num(headers['x-ratelimit-limit']);
  const reset = num(headers['x-ratelimit-reset']);
  // The reset is a time in seconds, or seconds from now, depending on its size.
  const resetsAt = reset === undefined ? undefined : reset > 1e9 ? reset * 1000 : now + reset * 1000;
  return left === undefined && limit === undefined ? {} : { searchesLeft: left, searchesPerDay: limit, resetsAt, at: now };
}

/** A failed answer as a problem with a sentence. "Nothing found" is not one: see `subdlNothingFound`. */
export function subdlError(status: number, body: unknown): SourceError {
  const b = obj(body);
  const v2 = obj(b.error);
  const code = text(v2.code).toLowerCase();
  const message = (text(v2.message) || text(b.error) || text(b.message)).toLowerCase();
  if (status === 401 || (status === 403 && /key|auth|forbidden|token/.test(`${code} ${message}`)) || /invalid.*(api.?key|token)|unauthori[sz]ed/.test(`${code} ${message}`)) {
    return new SourceError('subdl', 'refused', 'SubDL did not accept that API key.');
  }
  if (status === 402) return new SourceError('subdl', 'refused', 'SubDL says this needs one of its paid plans.');
  if (status === 429 || /quota|limit/.test(code)) {
    if (/quota|daily|download_limit/.test(`${code} ${message}`)) return new SourceError('subdl', 'limit', 'You have used today’s SubDL allowance. It starts again tomorrow.', { searchesLeft: 0 });
    return new SourceError('subdl', 'busy', 'SubDL is asking ROVE to slow down. Try again in a moment.');
  }
  if (status === 403) return new SourceError('subdl', 'busy', 'SubDL turned the request away. Try again in a moment.');
  if (status >= 500) return new SourceError('subdl', 'unavailable', 'SubDL is not answering properly right now.');
  return new SourceError('subdl', 'unavailable', `SubDL answered in a way ROVE does not understand (${status}).`);
}

/** The classic API answers a search with no match as a failure whose message says it found nothing. */
export function subdlNothingFound(status: number, body: unknown): boolean {
  const b = obj(body);
  const message = (text(obj(b.error).message) || text(b.error)).toLowerCase();
  const code = text(obj(b.error).code).toLowerCase();
  return (status === 404 && !message) || /can.?t find|not found|no (subtitle|result)/.test(message) || code === 'not_found';
}
