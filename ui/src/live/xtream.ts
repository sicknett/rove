// Xtream Codes panels: the addresses of `player_api.php` and of the streams, and reading what the
// panel answers. Panels are loose about types (numbers arrive as text, flags as 0/1, "1" or
// true, lists as objects keyed by number), so everything read here goes through a few forgiving
// converters.

import type { Programme, StoredChannel, XtreamAccount } from './types';

export interface XtreamLogin {
  /** `http://host:port`, no path and no trailing slash. */
  server: string;
  username: string;
  password: string;
}

/** A sign-in pulled out of an Xtream address someone pasted (a `get.php` or `player_api.php` link). */
export function loginFromUrl(text: string): XtreamLogin | null {
  let u: URL;
  try {
    u = new URL(text.trim());
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol)) return null;
  const username = u.searchParams.get('username');
  const password = u.searchParams.get('password');
  if (!username || !password || !/\/(get|player_api|xmltv|panel_api)\.php$/i.test(u.pathname)) return null;
  return { server: `${u.protocol}//${u.host}`, username, password };
}

/** What someone typed as the server, as `http://host:port`. */
export function normalizeServer(text: string): string {
  let s = text.trim();
  if (!s) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `http://${s}`;
  try {
    const u = new URL(s);
    if (!/^https?:$/.test(u.protocol)) return '';
    return `${u.protocol}//${u.host}`;
  } catch {
    return '';
  }
}

const enc = encodeURIComponent;

/** `player_api.php` for an action. No action is the sign-in check. */
export function apiUrl(l: XtreamLogin, action?: string, params: Record<string, string | number> = {}): string {
  let url = `${l.server}/player_api.php?username=${enc(l.username)}&password=${enc(l.password)}`;
  if (action) url += `&action=${action}`;
  for (const [k, v] of Object.entries(params)) url += `&${k}=${enc(String(v))}`;
  return url;
}

/** The whole guide as XMLTV. */
export function xmltvUrl(l: XtreamLogin): string {
  return `${l.server}/xmltv.php?username=${enc(l.username)}&password=${enc(l.password)}`;
}

export function liveUrl(l: XtreamLogin, streamId: number, ext: 'ts' | 'm3u8'): string {
  return `${l.server}/live/${enc(l.username)}/${enc(l.password)}/${streamId}.${ext}`;
}

export function movieUrl(l: XtreamLogin, streamId: number, ext: string): string {
  return `${l.server}/movie/${enc(l.username)}/${enc(l.password)}/${streamId}.${ext || 'mp4'}`;
}

export function episodeUrl(l: XtreamLogin, episodeId: number | string, ext: string): string {
  return `${l.server}/series/${enc(l.username)}/${enc(l.password)}/${episodeId}.${ext || 'mp4'}`;
}

// ---------- Forgiving converters ----------

export function toNumber(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

export function toFlag(v: unknown): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') return /^(1|true|yes)$/i.test(v.trim());
  return false;
}

const toText = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');

/** A list, whether the panel sent an array or an object keyed by position. */
export function toList(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  if (v && typeof v === 'object') return Object.values(v as Record<string, unknown>);
  return [];
}

const utf8 = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8', { fatal: true }) : null;

/**
 * Guide text from a panel. It is normally base64 of UTF-8; a few panels send it plain. Text that
 * is not base64, or that does not come out as readable UTF-8, is returned as it was.
 */
export function fromBase64(v: unknown): string {
  const s = toText(v);
  if (!s) return '';
  const compact = s.replace(/\s+/g, '');
  if (compact.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) return s;
  try {
    const bin = atob(compact);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const out = utf8 ? utf8.decode(bytes) : bin;
    // Control characters mean it was not text: the plain value was the text all along.
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(out)) return s;
    return out.trim();
  } catch {
    return s;
  }
}

// ---------- Sign-in ----------

export class XtreamError extends Error {}

/**
 * The account from the sign-in answer. Throws with a sentence for the user when the panel says
 * the sign-in is wrong or the account cannot be used.
 */
export function readAccount(json: unknown): XtreamAccount {
  const root = (json ?? {}) as { user_info?: Record<string, unknown>; server_info?: Record<string, unknown> };
  const user = root.user_info;
  if (!user || typeof user !== 'object') throw new XtreamError('That server did not answer like an Xtream panel. Check the address.');
  if (!toFlag(user.auth)) throw new XtreamError('The server did not accept that username and password.');
  const status = toText(user.status);
  const account: XtreamAccount = {};
  if (status) account.status = status;
  const expires = toNumber(user.exp_date);
  if (expires && expires > 0) account.expires = expires;
  const max = toNumber(user.max_connections);
  if (max !== undefined) account.maxConnections = max;
  const formats = toList(user.allowed_output_formats).map(toText).filter(Boolean);
  if (formats.length) account.formats = formats;
  const server = root.server_info;
  if (server && typeof server === 'object') {
    const zone = toText(server.timezone);
    if (zone) account.timezone = zone;
    const now = toNumber(server.timestamp_now);
    const local = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(toText(server.time_now));
    if (now && local) {
      const asUtc = Date.UTC(+local[1], +local[2] - 1, +local[3], +local[4], +local[5], +local[6]) / 1000;
      // Zones sit on quarter hours; the two clocks were read a moment apart.
      account.tzOffsetSec = Math.round((asUtc - now) / 900) * 900;
    }
  }
  if (status && !/^active$/i.test(status)) {
    const why = /expired/i.test(status) ? 'This account has run out.' : /banned|disabled/i.test(status) ? `This account is ${status.toLowerCase()}.` : `The server says this account is “${status}”.`;
    throw Object.assign(new XtreamError(why), { account });
  }
  return account;
}

/** The container to ask for: the one chosen if the account allows it, else `ts`, else `m3u8`. */
export function outputFor(account: XtreamAccount | undefined, wanted?: 'ts' | 'm3u8'): 'ts' | 'm3u8' {
  const allowed = account?.formats?.filter((f): f is 'ts' | 'm3u8' => f === 'ts' || f === 'm3u8') ?? [];
  if (wanted && (!allowed.length || allowed.includes(wanted))) return wanted;
  if (!allowed.length || allowed.includes('ts')) return 'ts';
  return 'm3u8';
}

// ---------- Channels ----------

export interface XtreamCategory {
  id: string;
  name: string;
}

export function readCategories(json: unknown): XtreamCategory[] {
  const out: XtreamCategory[] = [];
  for (const raw of toList(json)) {
    const c = raw as Record<string, unknown>;
    const id = toText(c?.category_id);
    const name = toText(c?.category_name);
    if (id && name) out.push({ id, name });
  }
  return out;
}

/** Live channels from `get_live_streams`, in the panel's order, with category names filled in. */
export function readLiveStreams(json: unknown, categories: XtreamCategory[]): StoredChannel[] {
  const names = new Map(categories.map((c) => [c.id, c.name]));
  const out: StoredChannel[] = [];
  const seen = new Set<number>();
  for (const raw of toList(json)) {
    const s = raw as Record<string, unknown>;
    if (!s || typeof s !== 'object') continue;
    const sid = toNumber(s.stream_id);
    if (sid === undefined || seen.has(sid)) continue;
    seen.add(sid);
    const type = toText(s.stream_type);
    const groups: string[] = [];
    const ids = [toText(s.category_id), ...toList(s.category_ids).map(toText)];
    for (const id of ids) {
      const g = id ? names.get(id) : undefined;
      if (g && !groups.includes(g)) groups.push(g);
    }
    const c: StoredChannel = { id: `x${sid}`, sid, name: toText(s.name) || `Channel ${sid}`, groups };
    const logo = toText(s.stream_icon);
    if (/^https?:\/\//i.test(logo)) c.logo = logo;
    const n = toNumber(s.num);
    if (n !== undefined) c.num = n;
    const epg = toText(s.epg_channel_id);
    if (epg) c.tvgId = epg;
    const direct = toText(s.direct_source);
    if (/^https?:\/\//i.test(direct)) c.direct = direct;
    if (toFlag(s.tv_archive)) {
      const days = toNumber(s.tv_archive_duration) ?? 0;
      if (days > 0) c.catchup = { mode: 'xc', days };
    }
    if (/radio/i.test(type)) c.radio = true;
    if (toFlag(s.is_adult)) c.adult = true;
    out.push(c);
  }
  return out;
}

// ---------- Guide ----------

/** Programmes from `get_short_epg` or `get_simple_data_table`, in order. */
export function readEpg(json: unknown, account?: XtreamAccount): Programme[] {
  const listings = toList((json as { epg_listings?: unknown } | null)?.epg_listings);
  const out: Programme[] = [];
  for (const raw of listings) {
    const e = raw as Record<string, unknown>;
    if (!e || typeof e !== 'object') continue;
    let start = toNumber(e.start_timestamp);
    let stop = toNumber(e.stop_timestamp);
    // Older panels give only local times.
    if (!start) start = localTime(toText(e.start), account);
    if (!stop) stop = localTime(toText(e.end) || toText(e.stop), account);
    if (!start || !stop || stop <= start) continue;
    const title = fromBase64(e.title);
    if (!title) continue;
    const p: Programme = { start, stop, title };
    const desc = fromBase64(e.description);
    if (desc) p.desc = desc.length > 600 ? `${desc.slice(0, 599).trimEnd()}…` : desc;
    if (toFlag(e.has_archive)) p.archived = true;
    out.push(p);
  }
  out.sort((a, b) => a.start - b.start);
  return out.filter((p, i) => i === 0 || p.start !== out[i - 1].start);
}

/** `2024-05-01 20:00:00` in the server's own time, as Unix seconds. */
function localTime(text: string, account?: XtreamAccount): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(text);
  if (!m) return undefined;
  const asUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0)) / 1000;
  return asUtc - zoneOffsetSec(account, asUtc);
}

/** Seconds the server's clock is ahead of UTC at a moment: from its zone's name, else from what the sign-in showed. */
export function zoneOffsetSec(account: XtreamAccount | undefined, atSec: number): number {
  const zone = account?.timezone;
  if (zone) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(atSec * 1000));
      const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
      const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')) / 1000;
      if (Number.isFinite(asUtc)) return asUtc - atSec;
    } catch {
      /* a zone name this PC does not know */
    }
  }
  return account?.tzOffsetSec ?? 0;
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * The address of a programme the panel still has (`tv_archive`): the start in the server's own
 * time and the length in minutes.
 */
export function timeshiftUrl(l: XtreamLogin, streamId: number, startSec: number, durationSec: number, account: XtreamAccount | undefined, ext: 'ts' | 'm3u8'): string {
  const local = new Date((startSec + zoneOffsetSec(account, startSec)) * 1000);
  const stamp = `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}:${pad(local.getUTCHours())}-${pad(local.getUTCMinutes())}`;
  const minutes = Math.max(1, Math.ceil(durationSec / 60));
  return `${l.server}/timeshift/${enc(l.username)}/${enc(l.password)}/${minutes}/${stamp}/${streamId}.${ext}`;
}

// ---------- Films and series ----------

export interface XtreamMovie {
  id: number;
  name: string;
  poster?: string;
  rating?: number;
  year?: number;
  added?: number;
  category?: string;
  ext: string;
  tmdbId?: number;
  direct?: string;
}

export interface XtreamShow {
  id: number;
  name: string;
  poster?: string;
  backdrop?: string;
  plot?: string;
  genre?: string;
  rating?: number;
  year?: number;
  category?: string;
  tmdbId?: number;
}

export interface XtreamEpisode {
  id: string;
  season: number;
  episode: number;
  title: string;
  ext: string;
  plot?: string;
  still?: string;
  durationSec?: number;
  direct?: string;
}

/**
 * A year set off at the end of a title (`Heat (1995)`, `Heat [1995]`, `Heat - 1995`), and the
 * title without it. A bare number stays part of the title (`Blade Runner 2049`).
 */
export function splitYear(name: string): { title: string; year?: number } {
  const m = /^(.+?)\s*(?:[([]\s*((?:19|20)\d{2})\s*[)\]]|\s[-–]\s*((?:19|20)\d{2}))\s*$/.exec(name.trim());
  if (m) return { title: m[1].trim(), year: Number(m[2] ?? m[3]) };
  return { title: name.trim() };
}

export function readMovies(json: unknown, categories: XtreamCategory[]): XtreamMovie[] {
  const names = new Map(categories.map((c) => [c.id, c.name]));
  const out: XtreamMovie[] = [];
  for (const raw of toList(json)) {
    const s = raw as Record<string, unknown>;
    const id = toNumber(s?.stream_id);
    const name = toText(s?.name);
    if (id === undefined || !name) continue;
    const m: XtreamMovie = { id, name, ext: toText(s.container_extension) || 'mp4' };
    const poster = toText(s.stream_icon);
    if (/^https?:\/\//i.test(poster)) m.poster = poster;
    const rating = toNumber(s.rating);
    if (rating) m.rating = rating;
    const added = toNumber(s.added);
    if (added) m.added = added;
    const cat = names.get(toText(s.category_id));
    if (cat) m.category = cat;
    const tmdb = toNumber(s.tmdb) ?? toNumber(s.tmdb_id);
    if (tmdb) m.tmdbId = tmdb;
    const year = toNumber(s.year) ?? splitYear(name).year;
    if (year && year > 1880 && year < 2200) m.year = year;
    const direct = toText(s.direct_source);
    if (/^https?:\/\//i.test(direct)) m.direct = direct;
    out.push(m);
  }
  return out;
}

export function readShows(json: unknown, categories: XtreamCategory[]): XtreamShow[] {
  const names = new Map(categories.map((c) => [c.id, c.name]));
  const out: XtreamShow[] = [];
  for (const raw of toList(json)) {
    const s = raw as Record<string, unknown>;
    const id = toNumber(s?.series_id);
    const name = toText(s?.name);
    if (id === undefined || !name) continue;
    const show: XtreamShow = { id, name };
    const poster = toText(s.cover);
    if (/^https?:\/\//i.test(poster)) show.poster = poster;
    const backdrop = toList(s.backdrop_path).map(toText).find((b) => /^https?:\/\//i.test(b)) ?? (/^https?:\/\//i.test(toText(s.backdrop_path)) ? toText(s.backdrop_path) : undefined);
    if (backdrop) show.backdrop = backdrop;
    const plot = toText(s.plot);
    if (plot) show.plot = plot;
    const genre = toText(s.genre);
    if (genre) show.genre = genre;
    const rating = toNumber(s.rating);
    if (rating) show.rating = rating;
    const year = toNumber(toText(s.releaseDate ?? s.release_date ?? s.year).slice(0, 4));
    if (year && year > 1880 && year < 2200) show.year = year;
    const cat = names.get(toText(s.category_id));
    if (cat) show.category = cat;
    const tmdb = toNumber(s.tmdb) ?? toNumber(s.tmdb_id);
    if (tmdb) show.tmdbId = tmdb;
    out.push(show);
  }
  return out;
}

/** Episodes from `get_series_info`: its `episodes` are lists keyed by season, or one list. */
export function readEpisodes(json: unknown): XtreamEpisode[] {
  const episodes = (json as { episodes?: unknown } | null)?.episodes;
  const out: XtreamEpisode[] = [];
  const seasons: [string, unknown][] = Array.isArray(episodes) ? episodes.map((list, i) => [String(i), list]) : episodes && typeof episodes === 'object' ? Object.entries(episodes as Record<string, unknown>) : [];
  for (const [seasonKey, list] of seasons) {
    for (const raw of toList(list)) {
      const e = raw as Record<string, unknown>;
      const id = toText(e?.id);
      if (!id) continue;
      const info = (e.info && typeof e.info === 'object' && !Array.isArray(e.info) ? e.info : {}) as Record<string, unknown>;
      const ep: XtreamEpisode = {
        id,
        season: toNumber(e.season) ?? toNumber(seasonKey) ?? 1,
        episode: toNumber(e.episode_num) ?? out.length + 1,
        title: toText(e.title),
        ext: toText(e.container_extension) || 'mp4',
      };
      const plot = toText(info.plot);
      if (plot) ep.plot = plot;
      const still = toText(info.movie_image);
      if (/^https?:\/\//i.test(still)) ep.still = still;
      const dur = toNumber(info.duration_secs);
      if (dur) ep.durationSec = dur;
      const direct = toText(e.direct_source);
      if (/^https?:\/\//i.test(direct)) ep.direct = direct;
      out.push(ep);
    }
  }
  out.sort((a, b) => a.season - b.season || a.episode - b.episode);
  return out;
}
