// What the rows are made from: the few kinds of TMDB request the recipes use, each as a "source"
// with a name (its cache key), how long its answer stays good, and how to fetch it. A source is
// fetched once however many rows read it: all twelve seeds feed Top picks, and three of the same
// answers feed the "Because you watched" rows.

import { DEFAULT_TMDB_LANGUAGE, tmdb, tmdbLanguage, type TmdbListItem } from '../meta/tmdb';
import type { Person, SeasonInfo, TitleFacts } from './profile';
import type { Candidate } from './rank';
import type { Genre, Kind } from './taste';

const HOUR = 3600 * 1000;
/** A title's recommendations change slowly. */
export const SEED_TTL = 24 * HOUR;
/** "This week" on TMDB is recomputed daily; a few hours keeps a long session current. */
export const TRENDING_TTL = 6 * HOUR;
export const DISCOVER_TTL = 12 * HOUR;
/** A film series gains a film every few years, and a person's credits a title now and then. */
export const COLLECTION_TTL = 48 * HOUR;
export const PERSON_TTL = 48 * HOUR;

/**
 * A source's name with the language its answer is in. Every answer holds TMDB's words (titles at
 * the least), and its name is what it is kept under everywhere (in memory, in the query cache, in
 * the saved cache), so an answer in one language is never shown for another. English, the
 * default, is the bare name: what was saved before there was a choice is still found.
 */
export function sourceName(name: string, language = tmdbLanguage()): string {
  return language === DEFAULT_TMDB_LANGUAGE ? name : `${name}@${language}`;
}

export interface SourceSpec<T = unknown> {
  /** Names the request: two specs with one key are the same request. */
  key: string;
  ttlMs: number;
  fetch: () => Promise<T>;
  /** Whether a saved answer is still in the shape this build reads. One that is not is asked for again. */
  valid?: (saved: unknown) => boolean;
}

/** A list item as the list endpoints send it (meta/tmdb's TmdbListItem names the art and dates). */
interface RawItem extends TmdbListItem {
  vote_count?: number;
  popularity?: number;
  genre_ids?: number[];
  original_language?: string;
  adult?: boolean;
}

/** TMDB's Family and Kids genres: what a Kids profile is shown. */
export const KID_GENRES = [10751, 10762];
export const kidSafe = (c: Candidate) => c.genres.some((g) => KID_GENRES.includes(g));

/** Null for what cannot be a card: people, adult titles, and titles with no name or no poster. */
export function toCandidate(raw: RawItem, fallback: Kind): Candidate | null {
  if (raw.media_type === 'person' || raw.adult) return null;
  const kind: Kind = raw.media_type === 'movie' || raw.media_type === 'tv' ? raw.media_type : fallback;
  const name = kind === 'movie' ? raw.title ?? raw.name : raw.name ?? raw.title;
  if (!name || !raw.poster_path || !(raw.id > 0)) return null;
  return {
    id: raw.id,
    kind,
    name,
    poster: raw.poster_path,
    backdrop: raw.backdrop_path ?? undefined,
    date: (kind === 'movie' ? raw.release_date : raw.first_air_date) || undefined,
    rating: raw.vote_average ?? 0,
    votes: raw.vote_count ?? 0,
    popularity: raw.popularity ?? 0,
    genres: raw.genre_ids ?? [],
    ...(raw.original_language ? { lang: raw.original_language } : {}),
  };
}

const candidates = (items: RawItem[] | undefined, fallback: Kind) => (items ?? []).map((i) => toCandidate(i, fallback)).filter((c): c is Candidate => !!c);

/** What one request about a seed gives: its name and genres, and the titles TMDB recommends after it. */
export interface SeedBundle {
  kind: Kind;
  id: number;
  name?: string;
  genres: Genre[];
  /** The language it was made in (`en`, `ko`), as TMDB has it. */
  language?: string;
  /** TMDB's recommendations, best first: what people who liked the seed also liked. */
  recs: Candidate[];
  /** Titles alike by genre and keyword. Weaker than recommendations: used to fill a short list only. */
  similar: Candidate[];
  /** What the taste profile keeps about the title (profile.ts). */
  facts: TitleFacts;
  /** The title itself as a card, when it has a poster: a show with a new season is shown again. */
  self?: Candidate;
  /** A show's seasons (specials left out), in order. */
  seasons?: SeasonInfo[];
  /** What it is about, as TMDB's keyword numbers (the same numbers for films and shows): what a title of the other type can be matched by. */
  keywords?: number[];
}

/** A title's details as far as the rows read them. */
interface RawDetails extends RawItem {
  genres?: Genre[];
  belongs_to_collection?: { id: number; name: string } | null;
  created_by?: { id: number; name: string }[];
  credits?: { cast?: { id: number; name: string; order?: number }[]; crew?: { id: number; name: string; job?: string }[] };
  seasons?: { season_number: number; air_date?: string | null; episode_count?: number }[];
  recommendations?: { results?: RawItem[] };
  similar?: { results?: RawItem[] };
  /** A film lists its keywords under `keywords`, a show under `results`. */
  keywords?: { keywords?: { id: number }[]; results?: { id: number }[] };
}

/** Keywords kept per seed: enough to match by, few enough for one request's address. */
const KEYWORDS_KEPT = 12;

/** Leads kept per title: the people a title is known by, not everyone in it. */
const LEADS = 4;

/** The facts the taste profile keeps about a title, from its details (with credits appended). */
export function factsOf(kind: Kind, d: RawDetails | null): TitleFacts {
  const people: Person[] = [];
  const add = (p: { id: number; name: string } | undefined, job: Person['job']) => {
    if (p?.id && p.name && !people.some((x) => x.id === p.id && x.job === job)) people.push({ id: p.id, name: p.name, job });
  };
  for (const p of d?.created_by ?? []) add(p, 'creator');
  for (const p of d?.credits?.crew ?? []) if (p.job === 'Director' && kind === 'movie') add(p, 'director');
  for (const p of [...(d?.credits?.cast ?? [])].sort((a, b) => (a.order ?? 99) - (b.order ?? 99)).slice(0, LEADS)) add(p, 'cast');
  const facts: TitleFacts = { genres: (d?.genres ?? []).map((g) => ({ id: g.id, name: g.name })) };
  const name = kind === 'movie' ? d?.title : d?.name;
  if (name) facts.name = name;
  if (d?.original_language) facts.language = d.original_language;
  if (d?.belongs_to_collection?.id) facts.collection = { id: d.belongs_to_collection.id, name: d.belongs_to_collection.name };
  if (people.length) facts.people = people;
  if (d?.vote_count) facts.votes = d.vote_count;
  if (d?.vote_average) facts.rating = d.vote_average;
  return facts;
}

/**
 * One request per seed: its details with credits, recommendations and similar titles appended.
 * The details feed the taste profile (genres, language, film series, people), the lists feed Top
 * picks and "Because you watched", and a show's seasons say when it has a new one.
 */
export function seedSource(kind: Kind, id: number): SourceSpec<SeedBundle> {
  return {
    key: sourceName(`seed:${kind}:${id}`),
    ttlMs: SEED_TTL,
    valid: (saved) => !!saved && typeof saved === 'object' && 'facts' in saved,
    async fetch() {
      const d = await tmdb<RawDetails>(`/${kind}/${id}`, { append_to_response: 'credits,recommendations,similar,keywords' }, SEED_TTL);
      // Null is "TMDB does not know this id": a seed with nothing to say, not a failure.
      const bundle: SeedBundle = {
        kind,
        id,
        name: (kind === 'movie' ? d?.title : d?.name) ?? undefined,
        genres: d?.genres ?? [],
        language: d?.original_language || undefined,
        recs: candidates(d?.recommendations?.results, kind),
        similar: candidates(d?.similar?.results, kind),
        facts: factsOf(kind, d),
      };
      const self = d ? toCandidate({ ...d, id, genre_ids: (d.genres ?? []).map((g) => g.id), media_type: kind }, kind) : null;
      if (self) bundle.self = self;
      if (kind === 'tv' && d?.seasons) bundle.seasons = d.seasons.filter((s) => s.season_number > 0).map((s) => ({ n: s.season_number, ...(s.air_date ? { date: s.air_date } : {}), episodes: s.episode_count ?? 0 }));
      const keywords = (d?.keywords?.keywords ?? d?.keywords?.results ?? []).map((k) => k.id).filter((n) => n > 0);
      if (keywords.length) bundle.keywords = keywords.slice(0, KEYWORDS_KEPT);
      return bundle;
    },
  };
}

/**
 * The facts alone, for a watched title that is not a seed: one small request, made once per
 * title ever (the engine keeps what it learns), so the taste profile can count the whole history
 * and not only its dozen strongest titles.
 */
export async function fetchFacts(kind: Kind, id: number): Promise<TitleFacts> {
  return factsOf(kind, await tmdb<RawDetails>(`/${kind}/${id}`, { append_to_response: 'credits' }, 7 * 24 * HOUR));
}

/**
 * The film series a film belongs to (TMDB's collection number), or 0 when it stands alone: one
 * small request, made once per film ever (the engine keeps the answer), and only for the few
 * films that would lead Top picks. A list of recommendations does not say which of its films are
 * sequels; this does.
 */
export async function fetchSeriesOf(id: number): Promise<number> {
  const d = await tmdb<RawDetails>(`/movie/${id}`, {}, 7 * 24 * HOUR);
  return d?.belongs_to_collection?.id ?? 0;
}

/** The films of a series (TMDB's "collection"), oldest first. Those with no date yet are only announced, and come last. */
export function collectionSource(id: number): SourceSpec<Candidate[]> {
  return {
    key: sourceName(`collection:${id}`),
    ttlMs: COLLECTION_TTL,
    async fetch() {
      const r = await tmdb<{ parts?: RawItem[] }>(`/collection/${id}`, {}, COLLECTION_TTL);
      return candidates(r?.parts, 'movie').sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999') || a.id - b.id);
    },
  };
}

/** What a person is known for, by the two ways they can be behind a title. */
export interface PersonCredits {
  /** Titles they had a real part in. */
  cast: Candidate[];
  /** Films they directed and shows they created. */
  made: Candidate[];
}

interface RawCredit extends RawItem {
  character?: string;
  order?: number;
  episode_count?: number;
  job?: string;
}

/** News, Talk, Reality and Documentary: a guest spot on a talk show is not "more with" anyone. */
const AS_THEMSELVES = new Set([10763, 10767, 10764, 99]);

/**
 * A person's films and shows in one request. Small parts are left out: a film needs them in its
 * first ten billed, a show needs four episodes, and appearing as themselves does not count.
 */
export function personSource(id: number): SourceSpec<PersonCredits> {
  return {
    key: sourceName(`person:${id}`),
    ttlMs: PERSON_TTL,
    async fetch() {
      const r = await tmdb<{ cast?: RawCredit[]; crew?: RawCredit[] }>(`/person/${id}/combined_credits`, {}, PERSON_TTL);
      const real = (c: RawCredit) => {
        if (/\b(self|himself|herself|themselves|uncredited)\b/i.test(c.character ?? '') || (c.genre_ids ?? []).some((g) => AS_THEMSELVES.has(g))) return false;
        return c.media_type === 'tv' ? (c.episode_count ?? 0) >= 4 : (c.order ?? 99) < 10;
      };
      const unique = (list: RawCredit[]) => {
        const seen = new Set<string>();
        return candidates(list, 'movie').filter((c) => (seen.has(`${c.kind}:${c.id}`) ? false : (seen.add(`${c.kind}:${c.id}`), true)));
      };
      return {
        cast: unique((r?.cast ?? []).filter(real)),
        made: unique((r?.crew ?? []).filter((c) => (c.media_type === 'tv' ? c.job === 'Creator' : c.job === 'Director'))),
      };
    },
  };
}

/** What is trending this week: everything, or one type. 20 a page. */
export function trendingSource(scope: 'all' | Kind, page = 1): SourceSpec<Candidate[]> {
  return {
    key: sourceName(`trending:${scope}:${page}`),
    ttlMs: TRENDING_TTL,
    async fetch() {
      const r = await tmdb<{ results?: RawItem[] }>(`/trending/${scope}/week`, { page: String(page) }, TRENDING_TTL);
      return candidates(r?.results, scope === 'tv' ? 'tv' : 'movie');
    },
  };
}

/** One page of /discover. `params` are TMDB's own names; adult titles are always left out. */
export function discoverSource(kind: Kind, params: Record<string, string>, page = 1): SourceSpec<Candidate[]> {
  const all: Record<string, string> = { include_adult: 'false', ...params, page: String(page) };
  const name = Object.keys(all)
    .sort()
    .map((k) => `${k}=${all[k]}`)
    .join('&');
  return {
    key: sourceName(`discover:${kind}:${name}`),
    ttlMs: DISCOVER_TTL,
    async fetch() {
      const r = await tmdb<{ results?: RawItem[] }>(`/discover/${kind}`, all, DISCOVER_TTL);
      return candidates(r?.results, kind);
    },
  };
}
