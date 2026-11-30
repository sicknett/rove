// What a title page shows beyond the title itself, read from TMDB: where it can be watched in
// one country, a few reviews, its trailers and clips, and the other films of its series. Each is
// one request of its own (the videos none: they come with the title's details), asked for only
// when its part of the page is about to be seen. The parts that choose and order are plain
// functions, tested without a network.

import { tmdbAsk, tmdbImage, type TmdbDetails, type TmdbKind } from './tmdb';

const DAY = 24 * 3600 * 1000;

// ---------- Where to watch ----------

interface RawProvider {
  provider_id?: number;
  provider_name?: string;
  logo_path?: string | null;
  display_priority?: number;
}

/** One country's entry in TMDB's watch-provider answer (the data is JustWatch's). */
export interface RawCountryProviders {
  link?: string;
  flatrate?: RawProvider[];
  free?: RawProvider[];
  ads?: RawProvider[];
  rent?: RawProvider[];
  buy?: RawProvider[];
}

export type WatchWay = 'stream' | 'free' | 'ads' | 'rent' | 'buy';

export const WATCH_WAY_LABEL: Record<WatchWay, string> = { stream: 'Stream', free: 'Free', ads: 'Free with ads', rent: 'Rent', buy: 'Buy' };

export interface WatchService {
  id: number;
  name: string;
  logo?: string;
}

export interface WatchOptions {
  /** The country these are for (`US`). */
  region: string;
  /** Ways to watch that have at least one service, in the order they are shown. */
  ways: { way: WatchWay; services: WatchService[] }[];
  /** TMDB's page for the title's watch options in that country. */
  link?: string;
}

const SOLD_INSIDE = / (Amazon|Apple TV|Roku Premium) Channel\s*$/i;

const WAYS: [WatchWay, keyof RawCountryProviders][] = [
  ['stream', 'flatrate'],
  ['free', 'free'],
  ['ads', 'ads'],
  ['rent', 'rent'],
  ['buy', 'buy'],
];

/**
 * The services a title is on in one country, out of TMDB's answer for every country. A service
 * listed twice in one way is one entry; services are in TMDB's own order for that country (the
 * bigger ones first), without the channels sold inside another service when the service itself
 * is listed. No ways at all when the country has nothing, or is not in the answer.
 */
export function selectProviders(results: Record<string, RawCountryProviders> | null | undefined, region: string): WatchOptions {
  const country = results?.[region.toUpperCase()];
  const ways: WatchOptions['ways'] = [];
  for (const [way, field] of WAYS) {
    const seen = new Set<number>();
    const listed = [...((country?.[field] as RawProvider[] | undefined) ?? [])]
      .filter((p): p is RawProvider & { provider_id: number; provider_name: string } => typeof p?.provider_id === 'number' && typeof p.provider_name === 'string' && !!p.provider_name.trim())
      .sort((a, b) => (a.display_priority ?? 9999) - (b.display_priority ?? 9999))
      .filter((p) => (seen.has(p.provider_id) ? false : (seen.add(p.provider_id), true)))
      .map((p) => ({ id: p.provider_id, name: p.provider_name.trim(), logo: tmdbImage(p.logo_path, 'w92') }));
    // A service sold as a channel inside another one ("HBO Max Amazon Channel") is left out when
    // the list has services of their own: it is the same catalogue under a second name. Discover's
    // filter leaves them out the same way.
    const own = listed.filter((x) => !SOLD_INSIDE.test(x.name));
    const services = own.length ? own : listed;
    if (services.length) ways.push({ way, services });
  }
  const link = typeof country?.link === 'string' && /^https:\/\/www\.themoviedb\.org\//.test(country.link) ? country.link : undefined;
  return { region: region.toUpperCase(), ways, link };
}

/** Whether renting and buying name exactly the same services (then one line says both). */
export function sameServices(a: WatchService[], b: WatchService[]): boolean {
  return a.length === b.length && a.every((s) => b.some((x) => x.id === s.id));
}

/** Every country's watch options for a title: one request, whichever country is then shown. */
export async function titleProviders(kind: TmdbKind, id: number, signal?: AbortSignal): Promise<Record<string, RawCountryProviders>> {
  const r = await tmdbAsk<{ results?: Record<string, RawCountryProviders> }>(`/${kind}/${id}/watch/providers`, {}, { signal, ttlMs: DAY });
  return r?.results ?? {};
}

// ---------- Reviews ----------

interface RawReview {
  id?: string;
  author?: string;
  content?: string;
  created_at?: string;
  url?: string;
  author_details?: { username?: string; rating?: number | null };
}

export interface Review {
  id: string;
  author: string;
  /** Milliseconds, or NaN when TMDB gave no date. */
  at: number;
  /** Out of 10, when the reviewer gave one. */
  rating?: number;
  /** Plain text: paragraphs separated by one empty line. */
  text: string;
}

/** A review's text as plain words: the few marks reviewers type for bold and italics taken out, tags dropped, blank runs closed up. */
export function reviewText(content: string): string {
  return content
    .replace(/\r\n?/g, '\n')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])[*_](\S(?:.*?\S)?)[*_](?=[\s).,;:!?]|$)/gm, '$1$2')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** The reviews worth showing, at most `limit`: ones with something to read, as TMDB ordered them. */
export function pickReviews(raw: readonly RawReview[] | null | undefined, limit = 4): Review[] {
  const out: Review[] = [];
  for (const r of raw ?? []) {
    const text = typeof r?.content === 'string' ? reviewText(r.content) : '';
    if (text.length < 40) continue;
    const rating = r.author_details?.rating;
    out.push({
      id: r.id ?? `${r.author}:${r.created_at}`,
      author: (r.author || r.author_details?.username || 'A TMDB member').trim(),
      at: r.created_at ? Date.parse(r.created_at) : NaN,
      rating: typeof rating === 'number' && rating > 0 && rating <= 10 ? rating : undefined,
      text,
    });
    if (out.length >= limit) break;
  }
  return out;
}

export async function titleReviews(kind: TmdbKind, id: number, signal?: AbortSignal): Promise<Review[]> {
  const r = await tmdbAsk<{ results?: RawReview[] }>(`/${kind}/${id}/reviews`, { page: '1' }, { signal, ttlMs: DAY });
  return pickReviews(r?.results);
}

// ---------- Videos ----------

export type VideoKind = 'Trailer' | 'Teaser' | 'Clip' | 'Featurette';

export interface TitleVideo {
  /** The YouTube video. */
  key: string;
  name: string;
  kind: VideoKind;
  /** A still of the video, from YouTube. */
  thumbnail: string;
}

const VIDEO_ORDER: VideoKind[] = ['Trailer', 'Teaser', 'Clip', 'Featurette'];

/**
 * A title's trailers, teasers, clips and featurettes that play on YouTube: trailers first, then
 * the rest kind by kind; within a kind the official ones and the English ones lead, otherwise in
 * TMDB's order. A video listed twice is one. At most `limit`.
 */
export function pickVideos(d: TmdbDetails | null | undefined, limit = 14): TitleVideo[] {
  const seen = new Set<string>();
  const list = (d?.videos?.results ?? [])
    .map((v, i) => ({ v, i }))
    .filter(({ v }) => v && v.site === 'YouTube' && typeof v.key === 'string' && /^[\w-]{6,20}$/.test(v.key) && (VIDEO_ORDER as string[]).includes(v.type))
    .filter(({ v }) => (seen.has(v.key) ? false : (seen.add(v.key), true)));
  const rank = (v: { type: string; official?: boolean; iso_639_1?: string }) => VIDEO_ORDER.indexOf(v.type as VideoKind) * 4 + (v.official === false ? 2 : 0) + (v.iso_639_1 && v.iso_639_1 !== 'en' ? 1 : 0);
  return list
    .sort((a, b) => rank(a.v) - rank(b.v) || a.i - b.i)
    .slice(0, limit)
    .map(({ v }) => ({ key: v.key, name: v.name?.trim() || v.type, kind: v.type as VideoKind, thumbnail: `https://i.ytimg.com/vi/${v.key}/mqdefault.jpg` }));
}

// ---------- The rest of a film series ----------

/** The series a film belongs to, as its details name it. */
export interface CollectionRef {
  id: number;
  name: string;
}

export function collectionOf(d: TmdbDetails | null | undefined): CollectionRef | null {
  const c = (d as { belongs_to_collection?: { id?: unknown; name?: unknown } | null } | null | undefined)?.belongs_to_collection;
  return c && typeof c.id === 'number' && typeof c.name === 'string' && c.name.trim() ? { id: c.id, name: c.name.trim() } : null;
}

export interface RawPart {
  id?: number;
  title?: string;
  name?: string;
  release_date?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  vote_average?: number;
}

export interface SeriesPart {
  tmdbId: number;
  name: string;
  /** `2021-10-22`, or undefined while the film has no date. */
  released?: string;
  year?: string;
  poster?: string;
  background?: string;
  rating?: number;
  watched: boolean;
}

/**
 * The other films of a series, in the order they came out: by release date, the undated ones
 * (announced, no date yet) last in the order TMDB lists them. The film whose page this is is
 * left out. `isWatched` says whether the person has watched a part, by its TMDB number.
 */
export function otherParts(parts: readonly RawPart[] | null | undefined, currentTmdbId: number | undefined, isWatched: (tmdbId: number) => boolean): SeriesPart[] {
  const seen = new Set<number>();
  return (parts ?? [])
    .map((p, i) => ({ p, i, at: p?.release_date ? Date.parse(p.release_date) : NaN }))
    .filter(({ p }) => typeof p?.id === 'number' && p.id !== currentTmdbId && !!(p.title ?? p.name) && (seen.has(p.id) ? false : (seen.add(p.id), true)))
    .sort((a, b) => {
      const da = Number.isFinite(a.at);
      const db = Number.isFinite(b.at);
      if (da && db) return a.at - b.at || a.i - b.i;
      return da ? -1 : db ? 1 : a.i - b.i;
    })
    .map(({ p, at }) => ({
      tmdbId: p.id!,
      name: (p.title ?? p.name)!,
      released: Number.isFinite(at) ? p.release_date : undefined,
      year: Number.isFinite(at) ? p.release_date!.slice(0, 4) : undefined,
      poster: tmdbImage(p.poster_path, 'w342'),
      background: tmdbImage(p.backdrop_path, 'w1280'),
      rating: p.vote_average && p.vote_average > 0 ? p.vote_average : undefined,
      watched: isWatched(p.id!),
    }));
}

/** A film series' parts, as TMDB lists them. */
export async function collectionParts(id: number, signal?: AbortSignal): Promise<RawPart[]> {
  const r = await tmdbAsk<{ parts?: RawPart[] }>(`/collection/${id}`, {}, { signal, ttlMs: 7 * DAY });
  return r?.parts ?? [];
}
