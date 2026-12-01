// IMDb's own copy of a title's trailer: the studio's trailer as a plain video file, which plays in
// an ordinary <video> with nothing of anyone else's player over it (media/TrailerFrame falls back
// to YouTube when there is none).
//
// IMDb's public GraphQL service (`api.graphql.imdb.com`) lists a title's main videos with their
// files. One POST per title, no key, no cookies; the answer names each video's kind ("trailer",
// "clip"), its name and length, and its files: MP4s at 1080p, 720p, 480p and "SD", and an HLS
// playlist. The file addresses are signed (CloudFront `Expires=` / `Signature=`) and stop working
// a day after the answer; they need no header, cookie or Referer to play, and send
// `Access-Control-Allow-Origin: *`.
//
// The answer for a title is kept for a few hours (and never past half an hour before its files
// expire), and for longer when IMDb has no trailer for it. A request that went wrong is not asked
// again for a couple of minutes, and if IMDb turns ROVE away it is left alone for a quarter of an
// hour.

import { nativeFetch } from '../lib/native';

export const IMDB_GRAPHQL = 'https://api.graphql.imdb.com/';

const QUERY =
  'query TitleTrailers($id: ID!) { title(id: $id) { technicalSpecifications { aspectRatios { items { aspectRatio } } } primaryVideos(first: 8) { edges { node { id contentType { id } name { value } runtime { value } playbackURLs { url videoMimeType videoDefinition } } } } } }';

/** A found answer is kept this long at most. */
const KEEP_MS = 6 * 3600 * 1000;
/** And never past this long before its files stop working. */
const EXPIRY_MARGIN_MS = 30 * 60 * 1000;
/** IMDb answered and has no trailer for the title: not asked again for this long. */
const NONE_MS = 12 * 3600 * 1000;
/** No answer (offline, timed out, unreadable): not asked again for this long. */
const FAILED_MS = 2 * 60 * 1000;
/** IMDb refused (an error status, or errors in the answer): nothing is asked of it for this long. */
const REFUSED_REST_MS = 15 * 60 * 1000;
const TIMEOUT_MS = 6000;
const MAX_KEPT = 400;

/** One file of a video. */
export interface ImdbFile {
  url: string;
  /** Lines of picture: 1080, 720, 480. */
  height: number;
  /** When the address stops working (ms since 1970), when it says. */
  expiresAt?: number;
}

/** A video IMDb lists under a title. */
export interface ImdbVideo {
  id: string;
  /** IMDb calls it a trailer (not a clip, a featurette or an interview). */
  trailer: boolean;
  name: string;
  /** Seconds. */
  runtime?: number;
  /** Its MP4 files, largest first. */
  files: ImdbFile[];
  /** The title's widest picture (2.39 for "2.39 : 1"), as IMDb lists it for the title. */
  filmAspect?: number;
}

/** The trailer chosen for a title, and the one file of it to play. */
export interface ImdbTrailer {
  videoId: string;
  name: string;
  runtime?: number;
  url: string;
  height: number;
  expiresAt?: number;
  /**
   * The title's widest picture. A trailer is nearly always cut in it, inside a 16:9 file with black
   * above and below, so this says how far to draw it larger to leave the black outside.
   */
  filmAspect?: number;
}

/**
 * The widest of a title's aspect ratios as IMDb writes them ("2.39 : 1", "1.85 : 1"); undefined
 * when none can be read or believed.
 */
export function widestAspect(items: readonly { aspectRatio?: unknown }[] | null | undefined): number | undefined {
  let widest: number | undefined;
  for (const item of items ?? []) {
    const m = typeof item?.aspectRatio === 'string' ? /^\s*(\d+(?:\.\d+)?)\s*:\s*1\b/.exec(item.aspectRatio) : null;
    const a = m ? Number(m[1]) : NaN;
    if (a >= 1 && a <= 4 && (widest === undefined || a > widest)) widest = a;
  }
  return widest;
}

/**
 * Where it is shown: a hover preview (`card`, a few hundred pixels wide) or the Home banner
 * (`banner`, the width of the window).
 */
export type TrailerSize = 'card' | 'banner';

/** "DEF_1080p" → 1080, "DEF_SD" → 480, "DEF_AUTO" → 0. */
export function fileHeight(definition: string | undefined): number {
  const d = (definition ?? '').toUpperCase().replace(/^DEF_/, '');
  if (d === 'SD') return 480;
  if (d === 'HD') return 720;
  if (d === 'FHD') return 1080;
  if (d === '4K' || d === 'UHD') return 2160;
  const n = /^(\d{3,4})P?$/.exec(d);
  return n ? Number(n[1]) : 0;
}

/** When a signed address stops working (`Expires=` in seconds, or milliseconds), in ms. */
export function urlExpiry(url: string): number | undefined {
  const m = /[?&]expires=(\d+)/i.exec(url);
  if (!m) return undefined;
  const n = Number(m[1]);
  return n > 1e11 ? n : n * 1000;
}

interface RawVideo {
  id?: unknown;
  contentType?: { id?: unknown } | null;
  name?: { value?: unknown } | null;
  runtime?: { value?: unknown } | null;
  playbackURLs?: { url?: unknown; videoMimeType?: unknown; videoDefinition?: unknown }[] | null;
}

/**
 * IMDb's answer, read: the title's videos in IMDb's order (an empty list when it has none, or
 * does not know the title). Undefined when it is not an answer at all (IMDb said what went wrong
 * instead, or the text is not what it sends).
 */
export function parseImdbVideos(body: string): ImdbVideo[] | undefined {
  let json: {
    data?: {
      title?: {
        technicalSpecifications?: { aspectRatios?: { items?: { aspectRatio?: unknown }[] | null } | null } | null;
        primaryVideos?: { edges?: { node?: RawVideo | null }[] | null } | null;
      } | null;
    } | null;
    errors?: unknown;
  };
  try {
    json = JSON.parse(body) as typeof json;
  } catch {
    return undefined;
  }
  if (!json || typeof json !== 'object' || !json.data || (Array.isArray(json.errors) && json.errors.length > 0)) return undefined;
  const edges = json.data.title?.primaryVideos?.edges;
  if (!Array.isArray(edges)) return [];
  const filmAspect = widestAspect(json.data.title?.technicalSpecifications?.aspectRatios?.items);
  const videos: ImdbVideo[] = [];
  for (const edge of edges) {
    const v = edge?.node;
    if (!v || typeof v.id !== 'string' || !/^vi\d+$/.test(v.id)) continue;
    const files: ImdbFile[] = [];
    for (const p of v.playbackURLs ?? []) {
      if (typeof p?.url !== 'string' || !p.url.startsWith('https://')) continue;
      // HLS needs a player of its own in the page; the MP4s of the same video are always there.
      if (String(p.videoMimeType).toUpperCase() !== 'MP4') continue;
      const height = fileHeight(typeof p.videoDefinition === 'string' ? p.videoDefinition : undefined);
      if (!height || files.some((f) => f.height === height)) continue;
      files.push({ url: p.url, height, expiresAt: urlExpiry(p.url) });
    }
    files.sort((a, b) => b.height - a.height);
    const kind = typeof v.contentType?.id === 'string' ? v.contentType.id : '';
    const runtime = typeof v.runtime?.value === 'number' && v.runtime.value > 0 ? v.runtime.value : undefined;
    videos.push({ id: v.id, trailer: /\.trailer$/i.test(kind), name: typeof v.name?.value === 'string' ? v.name.value : '', runtime, files, filmAspect });
  }
  return videos;
}

/** Trailers that are really an advert for the release (tickets, a date, "watch now"), not the film or the show. */
const PROMO = /\b(tickets?|date announcement|announcement|watch (it )?now|now (playing|streaming)|streaming now|in theaters|tv spot|spot|featurette|sneak peek|recap|behind the scenes)\b/i;

/** The file of a video for a size: the one nearest 720p for a card and 1080p for the banner, larger before smaller, never 4K. */
export function pickFile(files: readonly ImdbFile[], size: TrailerSize): ImdbFile | undefined {
  const want = size === 'card' ? 720 : 1080;
  const cost = (h: number) => (h >= want ? h - want : (want - h) * 4);
  let best: ImdbFile | undefined;
  for (const f of files) {
    if (f.height > 1080 || f.height < 360) continue;
    if (!best || cost(f.height) < cost(best.height)) best = f;
  }
  return best;
}

/**
 * The trailer to play from a title's videos. Only what IMDb calls a trailer counts. Among them,
 * one that is not an advert for the release, then one with an HD file (720p or more), then one of
 * more than half a minute (not a 15-second spot); where that leaves a choice, IMDb's own order
 * stands (its first is the one its title page leads with).
 */
export function pickImdbTrailer(videos: readonly ImdbVideo[] | undefined, size: TrailerSize): ImdbTrailer | undefined {
  const rank = (v: ImdbVideo) => (PROMO.test(v.name) ? 4 : 0) + (v.files.some((f) => f.height >= 720) ? 0 : 2) + (v.runtime !== undefined && v.runtime < 30 ? 1 : 0);
  let best: { video: ImdbVideo; file: ImdbFile } | undefined;
  for (const video of videos ?? []) {
    if (!video.trailer) continue;
    const file = pickFile(video.files, size);
    if (!file) continue;
    if (!best || rank(video) < rank(best.video)) best = { video, file };
  }
  if (!best) return undefined;
  const { video, file } = best;
  return { videoId: video.id, name: video.name, runtime: video.runtime, url: file.url, height: file.height, expiresAt: file.expiresAt, filmAspect: video.filmAspect };
}

// ---------- Asking IMDb, and what it said ----------

interface Kept {
  /** The title's videos; null when IMDb could not be asked (kept only briefly). */
  videos: ImdbVideo[] | null;
  until: number;
}

const kept = new Map<string, Kept>();
const asking = new Map<string, Promise<ImdbVideo[] | null>>();
let restUntil = 0;

const IMDB_ID = /^tt\d{5,}$/;

/** The IMDb id of a title: from its own id when that is one, else the one TMDB lists for it. */
export function imdbIdOf(id: string | undefined, fromTmdb?: string | null): string | undefined {
  const own = id ? /^(tt\d{5,})(?::|$)/.exec(id)?.[1] : undefined;
  if (own) return own;
  return fromTmdb && IMDB_ID.test(fromTmdb) ? fromTmdb : undefined;
}

function keep(imdbId: string, videos: ImdbVideo[] | null, now: number) {
  let until: number;
  if (!videos) until = now + FAILED_MS;
  else if (!videos.some((v) => v.trailer && v.files.length)) until = now + NONE_MS;
  else {
    const expiries = videos.flatMap((v) => v.files.map((f) => f.expiresAt ?? Infinity));
    until = Math.min(now + KEEP_MS, Math.min(...expiries) - EXPIRY_MARGIN_MS);
    // Files that are about to expire are still good for the trailer about to play; asked again soon after.
    until = Math.max(until, now + FAILED_MS);
  }
  kept.delete(imdbId);
  kept.set(imdbId, { videos, until });
  if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value as string);
}

function keptFor(imdbId: string, now = Date.now()): Kept | undefined {
  const k = kept.get(imdbId);
  if (k && k.until > now) return k;
  if (k) kept.delete(imdbId);
  return undefined;
}

async function ask(imdbId: string): Promise<ImdbVideo[] | null> {
  try {
    const res = await nativeFetch({
      url: IMDB_GRAPHQL,
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', 'x-imdb-client-name': 'rove' },
      body: JSON.stringify({ query: QUERY, variables: { id: imdbId } }),
      timeoutMs: TIMEOUT_MS,
    });
    const videos = res.status >= 200 && res.status < 300 ? parseImdbVideos(res.body) : undefined;
    if (videos === undefined) {
      // Turned away, or told what was wrong instead of answered: IMDb is left alone for a while.
      restUntil = Date.now() + REFUSED_REST_MS;
      return null;
    }
    return videos;
  } catch {
    return null;
  }
}

/**
 * What IMDb has for a title, as far as it is known now: the trailer to play, null when there is
 * none (or IMDb could not be asked a moment ago), undefined when it has not been asked yet.
 */
export function peekImdbTrailer(imdbId: string | undefined, size: TrailerSize): ImdbTrailer | null | undefined {
  if (!imdbId || !IMDB_ID.test(imdbId)) return null;
  const k = keptFor(imdbId);
  if (k) return k.videos ? (pickImdbTrailer(k.videos, size) ?? null) : null;
  return Date.now() < restUntil ? null : undefined;
}

/**
 * A title's IMDb trailer, asked for once and then kept (see the top of this file). Null when IMDb
 * has none, or could not be asked; it never throws.
 */
export async function imdbTrailer(imdbId: string | undefined, size: TrailerSize): Promise<ImdbTrailer | null> {
  const known = peekImdbTrailer(imdbId, size);
  if (known !== undefined || !imdbId) return known ?? null;
  let pending = asking.get(imdbId);
  if (!pending) {
    pending = ask(imdbId).then((videos) => {
      keep(imdbId, videos, Date.now());
      return videos;
    });
    pending.finally(() => asking.delete(imdbId)).catch(() => undefined);
    asking.set(imdbId, pending);
  }
  const videos = await pending;
  return videos ? (pickImdbTrailer(videos, size) ?? null) : null;
}

/** Its file would not play: what IMDb said for the title is asked again next time. */
export function forgetImdbTrailer(imdbId: string) {
  kept.delete(imdbId);
}

/** For tests: as when ROVE has just started. */
export function forgetAllImdbTrailers() {
  kept.clear();
  asking.clear();
  restUntil = 0;
}
