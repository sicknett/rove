// A title's scores from several places, read through MDBList with the person's own key.
//
// One request per title:
//   GET https://api.mdblist.com/{imdb|tmdb}/{movie|show}/{id}?apikey=…
// (MDBList API reference, "Get Media Info": api.mdblist.com/docs, schema at /schema/). The answer
// carries `ratings`, a list of `{ source, value, score, votes, url }`: `value` in the source's own
// scale, `score` the same out of 100, either of them possibly missing, a number or its text.
// MDBList counts requests per account: 1,000 a day on a free key and 1,000 reads in any five
// minutes, answering 429 with `Retry-After` past either. So an answer is kept for days (in the
// `ratings` document, for every profile), a title page asks once, and nothing else asks at all.

import { docs, nativeFetch } from '../lib/native';

export type RatingSourceId = 'imdb' | 'tomatoes' | 'audience' | 'metacritic' | 'tmdb' | 'letterboxd' | 'trakt' | 'mal';

export interface RatingSource {
  id: RatingSourceId;
  /** Its name in full, for Settings and for screen readers. */
  name: string;
  /** The short plain-text mark beside a score. The two Rotten Tomatoes scores get a drawn mark instead. */
  mark: string;
  /** The top of the source's own scale. */
  scale: 5 | 10 | 100;
  /** How its scores are written: 7.8, 8.52, 93%, 81. */
  form: 'decimal' | 'decimal2' | 'percent' | 'whole';
  /** What a score of this kind is, for a tooltip. */
  about: string;
}

export const RATING_SOURCES: Record<RatingSourceId, RatingSource> = {
  imdb: { id: 'imdb', name: 'IMDb', mark: 'IMDb', scale: 10, form: 'decimal', about: 'out of 10' },
  tomatoes: { id: 'tomatoes', name: 'Rotten Tomatoes critics', mark: 'RT critics', scale: 100, form: 'percent', about: 'of critics liked it' },
  audience: { id: 'audience', name: 'Rotten Tomatoes audience', mark: 'RT audience', scale: 100, form: 'percent', about: 'of the audience liked it' },
  metacritic: { id: 'metacritic', name: 'Metacritic', mark: 'Metacritic', scale: 100, form: 'whole', about: 'out of 100' },
  tmdb: { id: 'tmdb', name: 'TMDB', mark: 'TMDB', scale: 100, form: 'percent', about: 'user score' },
  letterboxd: { id: 'letterboxd', name: 'Letterboxd', mark: 'Letterboxd', scale: 5, form: 'decimal', about: 'out of 5' },
  trakt: { id: 'trakt', name: 'Trakt', mark: 'Trakt', scale: 100, form: 'percent', about: 'user score' },
  mal: { id: 'mal', name: 'MyAnimeList', mark: 'MAL', scale: 10, form: 'decimal2', about: 'out of 10' },
};

/** The order sources are shown in until the person sets their own. */
export const DEFAULT_RATING_ORDER: RatingSourceId[] = ['imdb', 'tomatoes', 'audience', 'metacritic', 'tmdb', 'letterboxd', 'trakt', 'mal'];

/** What MDBList calls each source. The audience score has gone by more than one name. */
const SOURCE_NAMES: Record<string, RatingSourceId> = {
  imdb: 'imdb',
  tomatoes: 'tomatoes',
  popcorn: 'audience',
  audience: 'audience',
  tomatoesaudience: 'audience',
  metacritic: 'metacritic',
  tmdb: 'tmdb',
  letterboxd: 'letterboxd',
  trakt: 'trakt',
  myanimelist: 'mal',
  mal: 'mal',
};

export interface Rating {
  source: RatingSourceId;
  /** In the source's own scale (7.8 of 10, 93 of 100, 3.9 of 5). */
  value: number;
  votes?: number;
  /** The address MDBList gave for the title on that site, when it gave a whole one. */
  url?: string;
}

/** The ids MDBList knows the title by, as far as its answer says. */
export interface RatingIds {
  imdb?: string;
  tmdb?: number;
  mal?: number;
}

export interface TitleRatings {
  ratings: Rating[];
  ids: RatingIds;
}

/** A number from a field that may hold a number, its text, nothing, or "N/A". */
function num(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v)) return Number(v);
  return null;
}

/**
 * A score in the source's own scale, from MDBList's `value` (meant to be in that scale) and
 * `score` (the same out of 100). Read defensively: when both are there, `value` is taken in
 * whichever scale agrees with `score`, so an 84 sent for a source that counts to 10 is still 8.4.
 * Null when the source has no score for the title.
 */
export function nativeValue(scale: 5 | 10 | 100, value: number | null, score: number | null, votes: number | null = null): number | null {
  const outOf100 = score !== null && score > 0 && score <= 100 ? score : null;
  if (value === null || value < 0) return outOf100 === null ? null : (outOf100 * scale) / 100;
  // Nought is a real score only where somebody voted; otherwise it is how "none" is written.
  if (value === 0) return votes !== null && votes > 0 && scale === 100 ? 0 : null;
  // The same number read as being out of the source's own scale, then out of 10 and out of 100.
  // Without a `score` to settle it, the first reading that fits stands.
  const readings = [...new Set([(value * 100) / scale, ...(scale === 5 ? [value * 10] : []), value, value * 10])].filter((p) => p <= 100);
  if (!readings.length) return null;
  const percent = outOf100 === null ? readings[0] : readings.reduce((best, p) => (Math.abs(p - outOf100) < Math.abs(best - outOf100) ? p : best));
  return (percent * scale) / 100;
}

const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** What an MDBList "media info" answer says, kept to what a title page shows. Never throws. */
export function parseMdblistRatings(raw: unknown): TitleRatings {
  const out: TitleRatings = { ratings: [], ids: {} };
  if (!raw || typeof raw !== 'object') return out;
  const doc = raw as { ratings?: unknown; ids?: Record<string, unknown>; imdb_id?: unknown };
  const imdb = text(doc.ids?.imdb) ?? text(doc.imdb_id);
  if (imdb && /^tt\d+$/.test(imdb)) out.ids.imdb = imdb;
  const tmdb = num(doc.ids?.tmdb);
  if (tmdb !== null && tmdb > 0) out.ids.tmdb = tmdb;
  const mal = num(doc.ids?.mal);
  if (mal !== null && mal > 0) out.ids.mal = mal;
  if (!Array.isArray(doc.ratings)) return out;
  const seen = new Set<RatingSourceId>();
  for (const item of doc.ratings as unknown[]) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const source = typeof r.source === 'string' ? SOURCE_NAMES[r.source.trim().toLowerCase()] : undefined;
    // The first listing of a source stands (the audience score may come under two names).
    if (!source || seen.has(source)) continue;
    const votes = num(r.votes);
    const value = nativeValue(RATING_SOURCES[source].scale, num(r.value), num(r.score), votes);
    if (value === null) continue;
    seen.add(source);
    const url = text(r.url);
    out.ratings.push({ source, value, ...(votes !== null && votes > 0 ? { votes } : null), ...(url && /^https?:\/\//i.test(url) ? { url } : null) });
  }
  return out;
}

/** A score as its own site writes it: 7.8, 93%, 81, 3.9, 8.52. */
export function formatRating(source: RatingSourceId, value: number): string {
  const s = RATING_SOURCES[source];
  if (s.form === 'percent') return `${Math.round(value)}%`;
  if (s.form === 'whole') return String(Math.round(value));
  if (s.form === 'decimal2') {
    // Two places where the site gives them, never fewer than one: 8.52, 8.5, 8.0.
    const two = value.toFixed(2);
    return two.endsWith('0') ? two.slice(0, -1) : two;
  }
  return value.toFixed(1);
}

/** 1,234,567 → "1.2M", 45,300 → "45K", 812 → "812". */
export function formatVotes(votes: number): string {
  if (votes >= 1e6) return `${(votes / 1e6).toFixed(votes >= 1e7 ? 0 : 1).replace(/\.0$/, '')}M`;
  if (votes >= 1e3) return `${Math.round(votes / 1e3)}K`;
  return String(Math.round(votes));
}

/**
 * Every source once, in the saved order: what the person arranged first (names that are no
 * source dropped, repeats too), then any source they have never placed, in the default order.
 */
export function ratingOrder(saved: readonly unknown[] | null | undefined): RatingSourceId[] {
  const out: RatingSourceId[] = [];
  for (const id of saved ?? []) if (typeof id === 'string' && id in RATING_SOURCES && !out.includes(id as RatingSourceId)) out.push(id as RatingSourceId);
  for (const id of DEFAULT_RATING_ORDER) if (!out.includes(id)) out.push(id);
  return out;
}

export interface ShownRating extends Rating {
  /** The score as written on the page. */
  text: string;
}

/**
 * The scores a title page shows: the sources that are switched on and have a score for this
 * title, in the person's order. A source with no score is simply not there.
 */
export function shownRatings(found: TitleRatings | null | undefined, order: readonly unknown[] | null | undefined, off: readonly unknown[] | null | undefined): ShownRating[] {
  if (!found) return [];
  const hidden = new Set(off ?? []);
  const bySource = new Map(found.ratings.map((r) => [r.source, r]));
  return ratingOrder(order).flatMap((id) => {
    const r = bySource.get(id);
    return r && !hidden.has(id) ? [{ ...r, text: formatRating(id, r.value) }] : [];
  });
}

// ---------- Links ----------

/** What a link to a title's page on a rating site can be made from. */
export interface LinkIds extends RatingIds {
  kind: 'movie' | 'tv';
}

/** `url` when it is a secure address on `host` (or under it); nothing else is ever opened. */
function onSite(url: string | undefined, host: string): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && (u.hostname === host || u.hostname.endsWith(`.${host}`)) ? u.href : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The title's page on a rating's own site, made only from ids that are known: its IMDb or TMDB
 * id, its MyAnimeList number, or the whole address MDBList sent for that site. Undefined when
 * there is nothing sure to make it from (Rotten Tomatoes and Metacritic have no address by id).
 */
export function ratingLink(source: RatingSourceId, ids: LinkIds, url?: string): string | undefined {
  const imdb = ids.imdb && /^tt\d+$/.test(ids.imdb) ? ids.imdb : undefined;
  const tmdb = ids.tmdb && Number.isInteger(ids.tmdb) && ids.tmdb > 0 ? ids.tmdb : undefined;
  switch (source) {
    case 'imdb':
      return imdb ? `https://www.imdb.com/title/${imdb}/` : undefined;
    case 'tmdb':
      return tmdb ? `https://www.themoviedb.org/${ids.kind}/${tmdb}` : undefined;
    case 'trakt':
      // Trakt's own lookup by IMDb id, which lands on the title.
      return onSite(url, 'trakt.tv') ?? (imdb ? `https://trakt.tv/search/imdb/${imdb}` : undefined);
    case 'letterboxd':
      // Letterboxd finds a film by its TMDB or IMDb id; it has no such address for a show.
      return onSite(url, 'letterboxd.com') ?? (ids.kind !== 'movie' ? undefined : tmdb ? `https://letterboxd.com/tmdb/${tmdb}` : imdb ? `https://letterboxd.com/imdb/${imdb}` : undefined);
    case 'mal':
      return onSite(url, 'myanimelist.net') ?? (ids.mal && Number.isInteger(ids.mal) && ids.mal > 0 ? `https://myanimelist.net/anime/${ids.mal}` : undefined);
    case 'tomatoes':
    case 'audience':
      return onSite(url, 'rottentomatoes.com');
    case 'metacritic':
      return onSite(url, 'metacritic.com');
  }
}

// ---------- Asking MDBList ----------

const API = 'https://api.mdblist.com';
const DAY = 24 * 3600 * 1000;
/** Scores move slowly: an answer is good for this long. */
export const RATINGS_FRESH_MS = 4 * DAY;
/** A title MDBList did not know is asked about again sooner: new titles get added. */
export const RATINGS_UNKNOWN_MS = DAY;
/** The most titles the saved document holds; the ones looked at longest ago go first. */
const KEPT_TITLES = 600;
const CACHE_DOC = 'ratings';

/** The title to ask about: by IMDb id when there is one (it cannot be mistaken for another title), else by TMDB id. */
export interface RatingsRef {
  kind: 'movie' | 'tv';
  imdb?: string;
  tmdb?: number;
}

/** Where a title's ratings are asked for, and the name its answer is kept under. Null when it has no id MDBList takes. */
export function ratingsRequest(ref: RatingsRef): { path: string; cacheKey: string } | null {
  const type = ref.kind === 'movie' ? 'movie' : 'show';
  if (ref.imdb && /^tt\d+$/.test(ref.imdb)) return { path: `/imdb/${type}/${ref.imdb}`, cacheKey: `${type}:${ref.imdb}` };
  if (ref.tmdb && Number.isInteger(ref.tmdb) && ref.tmdb > 0) return { path: `/tmdb/${type}/${ref.tmdb}`, cacheKey: `${type}:tmdb:${ref.tmdb}` };
  return null;
}

/** Why ratings could not be read, in words Settings can show. The key is never part of it. */
export class RatingsError extends Error {
  constructor(
    readonly kind: 'key' | 'limit' | 'unreachable',
    message: string,
    /** For `limit`: when MDBList will answer again. */
    readonly retryAt?: number,
  ) {
    super(message);
    this.name = 'RatingsError';
  }
}

interface Kept {
  at: number;
  /** Null: MDBList did not know the title. */
  data: TitleRatings | null;
}

interface CacheDoc {
  version: 1;
  titles: Record<string, Kept>;
}

let kept: Map<string, Kept> | null = null;
let loading: Promise<Map<string, Kept>> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
const asking = new Map<string, Promise<TitleRatings | null>>();
/** MDBList said to wait until then (a rate limit): nothing is asked before. */
let waitUntil = 0;
/** How many requests really went out since the app started. For tests and for checking the "one per title" rule by hand. */
let sent = 0;

function load(): Promise<Map<string, Kept>> {
  if (kept) return Promise.resolve(kept);
  loading ??= docs
    .read<CacheDoc>(CACHE_DOC)
    .catch(() => null)
    .then((doc) => {
      const map = new Map<string, Kept>();
      for (const [k, v] of Object.entries(doc?.titles ?? {})) if (v && typeof v.at === 'number') map.set(k, v);
      return (kept = map);
    });
  return loading;
}

function save() {
  if (saveTimer !== undefined || !kept) return;
  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    if (!kept) return;
    // The newest answers stay when there are too many.
    const entries = [...kept.entries()].sort((a, b) => b[1].at - a[1].at).slice(0, KEPT_TITLES);
    kept = new Map(entries);
    void docs.write(CACHE_DOC, { version: 1, titles: Object.fromEntries(entries) } satisfies CacheDoc).catch((e) => console.error('ratings: not saved', e));
  }, 1500);
}

const fresh = (k: Kept | undefined, now: number) => !!k && now - k.at < (k.data ? RATINGS_FRESH_MS : RATINGS_UNKNOWN_MS) && k.at <= now;

/** The answer already kept for a title, while it is fresh. Undefined when MDBList has to be asked. */
export async function keptRatings(ref: RatingsRef, now = Date.now()): Promise<TitleRatings | null | undefined> {
  const req = ratingsRequest(ref);
  if (!req) return null;
  const hit = (await load()).get(req.cacheKey);
  return fresh(hit, now) ? hit!.data : undefined;
}

/**
 * A title's ratings: from the kept answer while it is fresh, else one request to MDBList. Null
 * when MDBList does not know the title (or it has no id to ask by). Throws a RatingsError when
 * the key is refused, the limit is reached or MDBList cannot be reached; a kept answer that has
 * gone stale is given back in place of the error, since an old score beats none.
 */
export async function fetchRatings(apiKey: string, ref: RatingsRef, signal?: AbortSignal): Promise<TitleRatings | null> {
  const req = ratingsRequest(ref);
  const key = apiKey.trim();
  if (!req || !key) return null;
  const cache = await load();
  const hit = cache.get(req.cacheKey);
  if (fresh(hit, Date.now())) return hit!.data;
  const stale = hit?.data ?? undefined;
  if (Date.now() < waitUntil) {
    if (stale) return stale;
    throw new RatingsError('limit', 'MDBList has had enough requests for now.', waitUntil);
  }
  // Two parts of the page asking about one title share the request.
  let shared = asking.get(req.cacheKey);
  if (!shared) {
    shared = ask(req.path, key)
      .then((data) => {
        cache.set(req.cacheKey, { at: Date.now(), data });
        save();
        return data;
      })
      .finally(() => asking.delete(req.cacheKey));
    asking.set(req.cacheKey, shared);
  }
  try {
    return await (signal ? abortable(shared, signal) : shared);
  } catch (e) {
    if (stale && !(e instanceof DOMException && e.name === 'AbortError')) return stale;
    throw e;
  }
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (v) => (signal.removeEventListener('abort', onAbort), resolve(v)),
      (e) => (signal.removeEventListener('abort', onAbort), reject(e)),
    );
  });
}

async function ask(path: string, key: string): Promise<TitleRatings | null> {
  sent++;
  let res;
  try {
    res = await nativeFetch({ url: `${API}${path}?apikey=${encodeURIComponent(key)}`, timeoutMs: 15000 });
  } catch {
    // Not the error itself: its text may carry the address, and the address carries the key.
    throw new RatingsError('unreachable', 'MDBList could not be reached.');
  }
  if (res.status === 404) return null;
  if (res.status === 401 || res.status === 403) throw new RatingsError('key', 'MDBList did not accept the key.');
  if (res.status === 429) {
    const secs = Number(res.headers['retry-after']);
    waitUntil = Date.now() + (Number.isFinite(secs) && secs > 0 ? Math.min(secs, 24 * 3600) : 300) * 1000;
    throw new RatingsError('limit', 'MDBList has had enough requests for now.', waitUntil);
  }
  if (res.status < 200 || res.status >= 300) throw new RatingsError('unreachable', `MDBList answered ${res.status}.`);
  let body: unknown;
  try {
    body = JSON.parse(res.body);
  } catch {
    throw new RatingsError('unreachable', 'MDBList sent an answer that could not be read.');
  }
  // A title it does not have can also come back as an error in a 200.
  if (!body || typeof body !== 'object' || (typeof (body as { error?: unknown }).error === 'string' && !Array.isArray((body as { ratings?: unknown }).ratings))) return null;
  return parseMdblistRatings(body);
}

/** Forgets every kept answer (Settings → Data → Clear cache could call this). */
export async function clearRatingsCache(): Promise<void> {
  kept = new Map();
  loading = null;
  waitUntil = 0;
  await docs.write(CACHE_DOC, { version: 1, titles: {} } satisfies CacheDoc).catch(() => undefined);
}

/** Requests sent to MDBList since the app started. */
export function ratingsRequestCount(): number {
  return sent;
}

/** For tests: start from nothing kept and nothing counted. */
export function resetRatingsForTests() {
  kept = null;
  loading = null;
  waitUntil = 0;
  sent = 0;
  asking.clear();
  if (saveTimer !== undefined) clearTimeout(saveTimer);
  saveTimer = undefined;
}
