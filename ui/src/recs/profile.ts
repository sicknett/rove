// What the watched titles have in common, beyond single genres: the pairs of genres the profile
// keeps coming back to ("horror thrillers", "crime dramas", anime), the people it returns to, the
// film series it has started, and what its titles are like (how well known, how rated). All of it
// is worked out from a few facts kept per watched title, and all of it is pure.

import type { Candidate, Norms } from './rank';
import { refKey, type Genre, type GenreAffinity, type Kind } from './taste';

/** Someone a title is known by: one of its leads, its director, or the show's creator. */
export interface Person {
  id: number;
  name: string;
  job: 'cast' | 'director' | 'creator';
}

/** What is kept about a watched title, once, from the one request that asked TMDB about it. */
export interface TitleFacts {
  name?: string;
  genres: Genre[];
  /** The language it was made in (`en`, `ja`). */
  language?: string;
  /** The film series it is part of. */
  collection?: { id: number; name: string };
  people?: Person[];
  votes?: number;
  rating?: number;
}

/** A watched title with its facts and how much it counts (taste.ts: depth × recency). */
export interface FactEntry {
  kind: Kind;
  id: number;
  name?: string;
  weight: number;
  at: number;
  facts: TitleFacts;
  /** How much of it was watched (taste.ts), where the caller knows: what `typicality` counts with. */
  depth?: number;
}

const ANIMATION = 16;
const DRAMA = 18;
const COMEDY = 35;
/** TMDB's "TV Movie", and the formats that are not a taste in stories. */
const NOT_A_LANE = new Set([10770, 10763, 10767]);

/**
 * One work per film series: five films of one series are one thing the profile likes, not five.
 * The series counts as its strongest film, and a quarter of each other one.
 */
interface Work {
  key: string;
  kind: Kind;
  name?: string;
  weight: number;
  at: number;
  facts: TitleFacts;
}

function works(entries: FactEntry[]): Work[] {
  const byKey = new Map<string, FactEntry[]>();
  for (const e of entries) {
    if (!(e.weight > 0)) continue;
    const key = e.facts.collection ? `collection:${e.facts.collection.id}` : `${e.kind}:${e.id}`;
    byKey.set(key, [...(byKey.get(key) ?? []), e]);
  }
  return [...byKey.entries()].map(([key, list]) => {
    const sorted = [...list].sort((a, b) => b.weight - a.weight || a.id - b.id);
    const lead = sorted[0];
    const weight = lead.weight + 0.25 * sorted.slice(1).reduce((sum, e) => sum + e.weight, 0);
    return { key, kind: lead.kind, name: lead.facts.collection ? seriesName(lead.facts.collection.name) : lead.name ?? lead.facts.name, weight, at: Math.max(...list.map((e) => e.at)), facts: lead.facts };
  });
}

/** "The Purge Collection" -> "The Purge". */
export function seriesName(collection: string): string {
  return collection.replace(/\s*\((collection|series)\)\s*$/i, '').replace(/\s+(collection|series|anthology|saga)\s*$/i, '').trim() || collection;
}

/**
 * "the 3 The Purge films", for a sentence about a film series. TMDB names a series in the language
 * it is asked in ("The Purge - Filmreihe"), and only the English names end in a word that can be
 * taken off: any other name is used whole, after "films in".
 */
export function filmsOfSeries(count: number, collection: string): string {
  const name = seriesName(collection);
  return name !== collection.trim() ? `the ${count} ${name} films` : `the ${count} films in ${name}`;
}

// ---------- TMDB's genres, in ROVE's own words ----------

/**
 * TMDB's genres by number, in English. The rows' headings and reasons are ROVE's own sentences
 * ("Horror thriller movies"), so they are worded from these and not from the names TMDB sends,
 * which come in whatever language titles are asked for in. A number not listed (TMDB adds one
 * once in a decade) falls back to the name that came with it.
 */
const GENRE_NAMES: Record<number, string> = {
  28: 'Action', 12: 'Adventure', 16: 'Animation', 35: 'Comedy', 80: 'Crime', 99: 'Documentary', 18: 'Drama', 10751: 'Family', 14: 'Fantasy', 36: 'History',
  27: 'Horror', 10402: 'Music', 9648: 'Mystery', 10749: 'Romance', 878: 'Science Fiction', 10770: 'TV Movie', 53: 'Thriller', 10752: 'War', 37: 'Western',
  10759: 'Action & Adventure', 10762: 'Kids', 10763: 'News', 10764: 'Reality', 10765: 'Sci-Fi & Fantasy', 10766: 'Soap', 10767: 'Talk', 10768: 'War & Politics',
};

export const genreName = (g: Genre): string => GENRE_NAMES[g.id] ?? g.name;

// ---------- Lanes: the kinds of thing the profile watches ----------

/**
 * A kind of title the profile keeps watching: two genres together ("horror thrillers"), one
 * genre, or anime. Each can have a row of its own.
 */
export interface Lane {
  kind: Kind;
  /** One or two genres, both of which a title in the lane has. */
  genres: Genre[];
  /** Japanese animation: told apart from other animation by its language. */
  anime?: boolean;
  /** The language most of the lane's titles were made in, when one dominates. */
  language?: string;
  score: number;
  /** The strongest watched titles in it, by name: what the row can point to. */
  examples: string[];
}

export const laneKey = (l: Pick<Lane, 'kind' | 'genres' | 'anime'>) => `${l.kind}:${l.anime ? 'anime' : l.genres.map((g) => g.id).join('+')}`;

/** Drama and Comedy are on nearly everything: a pair with one of them says less than a pair without. */
const breadth = (id: number) => (id === DRAMA ? 0.7 : id === COMEDY ? 0.85 : 1);
/** TV's joined genres ("Sci-Fi & Fantasy"): two of those together read badly and say little. */
const joined = (id: number) => id >= 10000;

/**
 * The lanes the profile watches, strongest first, no two of one type sharing a genre (a row of
 * horror thrillers next to a row of horror mysteries is the same row twice). A lane needs two
 * different works: one film does not make a habit.
 */
export function tasteLanes(entries: FactEntry[], count = 6): Lane[] {
  const lanes = new Map<string, { lane: Lane; members: Work[] }>();
  const add = (lane: Omit<Lane, 'score' | 'examples'>, w: Work, share: number) => {
    const key = laneKey(lane);
    const e = lanes.get(key) ?? { lane: { ...lane, score: 0, examples: [] }, members: [] };
    e.lane.score += w.weight * share;
    e.members.push(w);
    lanes.set(key, e);
  };
  for (const w of works(entries)) {
    const genres = w.facts.genres.filter((g) => !NOT_A_LANE.has(g.id)).slice(0, 4);
    if (!genres.length) continue;
    if (genres.some((g) => g.id === ANIMATION) && w.facts.language === 'ja') {
      // Anime is its own lane, and only that: every one of them is also "Animation, Action & Adventure".
      add({ kind: w.kind, genres: [{ id: ANIMATION, name: 'Animation' }], anime: true }, w, 1);
      continue;
    }
    const pairs: [Genre, Genre][] = [];
    for (let i = 0; i < genres.length; i++) for (let j = i + 1; j < genres.length; j++) if (!(joined(genres[i].id) && joined(genres[j].id))) pairs.push([genres[i], genres[j]]);
    for (const [a, b] of pairs) add({ kind: w.kind, genres: a.id < b.id ? [a, b] : [b, a] }, w, (breadth(a.id) * breadth(b.id)) / Math.sqrt(pairs.length));
    // A genre alone counts for less than a pair: it is the fallback when no pair repeats.
    for (const g of genres) add({ kind: w.kind, genres: [g] }, w, (0.45 * breadth(g.id)) / Math.sqrt(genres.length));
  }
  const ranked = [...lanes.values()]
    .filter((e) => e.members.length >= 2)
    .sort((a, b) => b.lane.score - a.lane.score || laneKey(a.lane).localeCompare(laneKey(b.lane)));
  const picked: Lane[] = [];
  const overlaps = (a: Lane, b: Lane) => a.kind === b.kind && !!a.anime === !!b.anime && a.genres.some((g) => b.genres.some((x) => x.id === g.id));
  for (const { lane, members } of ranked) {
    if (picked.length >= count) break;
    if (picked.some((p) => overlaps(p, lane))) continue;
    const byWeight = [...members].sort((a, b) => b.weight - a.weight || a.key.localeCompare(b.key));
    const languages = new Map<string, number>();
    for (const m of members) if (m.facts.language) languages.set(m.facts.language, (languages.get(m.facts.language) ?? 0) + m.weight);
    const total = [...languages.values()].reduce((a, b) => a + b, 0);
    const main = [...languages.entries()].sort((a, b) => b[1] - a[1])[0];
    picked.push({
      ...lane,
      score: Math.round(lane.score * 1000) / 1000,
      language: lane.anime ? 'ja' : main && main[1] / total >= 0.6 ? main[0] : undefined,
      examples: byWeight.map((m) => m.name).filter((n): n is string => !!n).slice(0, 2),
    });
  }
  return picked;
}

/** A genre as the first word of a pair ("Horror thriller"), where its own name does not read well there. */
const LEAD: Record<number, string> = { 18: 'Dramatic', 10749: 'Romantic', 16: 'Animated', 36: 'Historical', 10402: 'Musical', 878: 'Sci-fi', 10765: 'Sci-fi & fantasy', 10759: 'Action & adventure', 10768: 'War & politics', 99: 'Documentary' };
/** Which genre of a pair comes last, earliest here first: a "crime thriller", a "comedy drama", an "action comedy". */
const LAST = [53, 18, 35, 27, 9648, 10749, 37, 99];

const lower = (name: string) => name.toLowerCase();

/** "horror thriller", "crime drama", "sci-fi & fantasy", "anime": the lane in words, without its type. */
export function laneWords(lane: Pick<Lane, 'genres' | 'anime'>): string {
  if (lane.anime) return 'anime';
  if (lane.genres.length < 2) return lane.genres[0]?.id === 878 ? 'sci-fi' : lower(lane.genres[0] ? genreName(lane.genres[0]) : '');
  const rank = (g: Genre) => (LAST.indexOf(g.id) < 0 ? LAST.length : LAST.indexOf(g.id));
  const word = (g: Genre) => (g.id === 878 ? 'sci-fi' : lower(genreName(g)));
  // Neither is a kind of story the other describes ("action", "adventure"): side by side, in ABC order.
  if (lane.genres.every((g) => rank(g) === LAST.length)) return lane.genres.map(word).sort().join(' & ');
  const [first, last] = [...lane.genres].sort((a, b) => rank(b) - rank(a) || a.id - b.id);
  return `${lower(LEAD[first.id] ?? genreName(first))} ${word(last)}`;
}

/** "Horror thriller movies", "Crime drama shows", "Anime series", "Documentaries". */
export function laneTitle(lane: Pick<Lane, 'kind' | 'genres' | 'anime'>): string {
  if (lane.anime) return lane.kind === 'movie' ? 'Anime movies' : 'Anime series';
  if (lane.genres.length === 1 && lane.genres[0].id === 99) return lane.kind === 'movie' ? 'Documentaries' : 'Documentary shows';
  const words = laneWords(lane);
  return `${words[0].toUpperCase()}${words.slice(1)} ${lane.kind === 'movie' ? 'movies' : 'shows'}`;
}

// ---------- People ----------

export interface PersonAffinity extends Person {
  score: number;
  /** The watched works they were part of, strongest first, by name. */
  works: string[];
}

/** A director or a creator shapes a title more than one of its leads. */
const JOB_WEIGHT: Record<Person['job'], number> = { creator: 1.3, director: 1.3, cast: 1 };

/**
 * The people the profile returns to: in (or behind) two or more different works it watched.
 * Sequels do not count twice: the cast of a film series is in all of it.
 */
export function peopleAffinity(entries: FactEntry[], count = 3): PersonAffinity[] {
  const byPerson = new Map<number, { person: Person; works: Work[]; score: number }>();
  for (const w of works(entries)) {
    const seen = new Set<number>();
    for (const p of w.facts.people ?? []) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      const e = byPerson.get(p.id) ?? { person: p, works: [], score: 0 };
      // Known for the job they did most; a maker's job wins a tie.
      if (JOB_WEIGHT[p.job] > JOB_WEIGHT[e.person.job]) e.person = p;
      e.works.push(w);
      e.score += w.weight * JOB_WEIGHT[p.job];
      byPerson.set(p.id, e);
    }
  }
  return [...byPerson.values()]
    .filter((e) => e.works.length >= 2)
    .sort((a, b) => b.score - a.score || a.person.id - b.person.id)
    .slice(0, count)
    .map((e) => ({
      ...e.person,
      score: Math.round(e.score * 1000) / 1000,
      works: [...e.works].sort((a, b) => b.weight - a.weight || a.key.localeCompare(b.key)).map((w) => w.name).filter((n): n is string => !!n).slice(0, 3),
    }));
}

// ---------- Film series ----------

export interface Franchise {
  /** TMDB's collection. */
  id: number;
  name: string;
  /** The collection's name as TMDB gave it ("The Purge Collection"; in another language, whatever it is called there). */
  full?: string;
  /** The films of it the profile watched, as TMDB movie numbers. */
  watched: number[];
  score: number;
  at: number;
}

/** The film series the profile has watched something of, the most recently and most watched first. */
export function franchisesOf(entries: FactEntry[], count = 4): Franchise[] {
  const byId = new Map<number, Franchise>();
  for (const e of entries) {
    const c = e.facts.collection;
    if (e.kind !== 'movie' || !c || !(e.weight > 0)) continue;
    const f = byId.get(c.id) ?? { id: c.id, name: seriesName(c.name), full: c.name, watched: [], score: 0, at: 0 };
    if (!f.watched.includes(e.id)) f.watched.push(e.id);
    f.score = Math.round((f.score + e.weight) * 1000) / 1000;
    f.at = Math.max(f.at, e.at);
    byId.set(c.id, f);
  }
  return [...byId.values()].sort((a, b) => b.score - a.score || b.at - a.at || a.id - b.id).slice(0, count);
}

// ---------- One-offs ----------

/** However alone a title stands in the history, it keeps this share of its weight. */
export const ONE_OFF_FLOOR = 0.2;
/** Two titles are company for each other from this much likeness in genre (two of three genres in common, or one of one against one of three). */
const ALIKE = 0.5;
/** A film seen again, or a show followed for thirty episodes, has this much depth beyond a plain watch. */
const LONG_RUN = 0.3;

/** A title's genres as one comparable set: the genres shows number differently are read as the films' (taste.ts has the same pairs). */
function sortOf(e: FactEntry): Set<number> {
  const out = new Set<number>();
  for (const g of e.facts.genres) {
    if (NOT_A_LANE.has(g.id)) continue;
    for (const id of e.kind === 'tv' ? TV_TO_MOVIE[g.id] ?? [g.id] : [g.id]) out.add(id);
  }
  return out;
}

/**
 * How much each watched title counts as taste, from 1 (it is what the profile watches) down to
 * ONE_OFF_FLOOR (it stands alone), by `kind:id`.
 *
 * A title is taste in proportion to the company it has: the other titles of its sort in the
 * history (the same film series, or alike in genre; animation is company only for animation, and
 * anime only for anime). Company is measured against the profile's own middle title: a title
 * with as much company as that one counts in full, one with half of it counts for about half.
 * Two Christmas specials among seventy thrillers were watched, but they are not what the profile
 * watches, and what TMDB recommends after them should not lead its rows; the same two specials in
 * a history full of family films count in full. Someone who watches a little of everything has a
 * middle title with little company, so nothing of theirs is marked down for it, and a history too
 * small to have a middle is left alone.
 *
 * A title also speaks for itself: a film seen again or a show followed for a long run counts in
 * full however alone it stands.
 */
export function typicality(entries: FactEntry[]): Map<string, number> {
  const out = new Map<string, number>();
  const known = entries.filter((e) => e.facts.genres.length > 0);
  const sorts = known.map(sortOf);
  const animated = known.map((e) => e.facts.genres.some((g) => g.id === ANIMATION));
  const anime = known.map((e, i) => animated[i] && e.facts.language === 'ja');
  const alike = (i: number, j: number): number => {
    const a = known[i];
    const b = known[j];
    if (a.facts.collection && a.facts.collection.id === b.facts.collection?.id) return 1;
    if (animated[i] !== animated[j] || anime[i] !== anime[j]) return 0;
    let common = 0;
    for (const g of sorts[i]) if (sorts[j].has(g)) common++;
    // The genres in common against how many each has: a title with one genre is like a title with three that has it.
    const share = common / Math.sqrt(sorts[i].size * sorts[j].size || 1);
    return share >= ALIKE ? share : 0;
  };
  const company = known.map((_, i) => {
    let sum = 0;
    for (let j = 0; j < known.length; j++) if (j !== i) sum += Math.min(1, known[j].depth ?? 1) * alike(i, j);
    return sum;
  });
  const sorted = [...company].sort((a, b) => a - b);
  const usual = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
  known.forEach((e, i) => {
    const own = Math.min(1, Math.max(0, ((e.depth ?? 1) - 1) / LONG_RUN));
    const typical = Math.max(own, usual > 0 ? Math.min(1, company[i] / usual) : 1);
    out.set(refKey(e.kind, e.id), Math.round((ONE_OFF_FLOOR + (1 - ONE_OFF_FLOOR) * typical) * 1000) / 1000);
  });
  return out;
}

// ---------- What the profile's titles are like ----------

/**
 * How well known and how well rated the watched titles of one type are: the middle vote count
 * and the lower-quarter rating. Undefined with fewer than three to go on.
 */
export function tasteNorms(entries: FactEntry[], kind: Kind): Norms | undefined {
  const mine = entries.filter((e) => e.kind === kind && (e.facts.votes ?? 0) > 0 && (e.facts.rating ?? 0) > 0);
  if (mine.length < 3) return undefined;
  const votes = mine.map((e) => e.facts.votes!).sort((a, b) => a - b);
  const ratings = mine.map((e) => e.facts.rating!).sort((a, b) => a - b);
  return { votes: votes[Math.floor(votes.length / 2)], rating: ratings[Math.floor(ratings.length / 4)] };
}

/** Whether the profile watches Family or Kids titles enough that they belong in its rows. */
export function watchesFamily(genres: GenreAffinity[]): boolean {
  const total = genres.reduce((sum, g) => sum + g.score, 0);
  const family = genres.filter((g) => g.id === 10751 || g.id === 10762).reduce((sum, g) => sum + g.score, 0);
  return total > 0 && family / total >= 0.08;
}

/** The genres TMDB numbers differently for shows and for movies (as in taste.ts). */
const TV_TO_MOVIE: Record<number, number[]> = { 10759: [28, 12], 10765: [878, 14], 10768: [10752], 10762: [10751] };
const MOVIE_TO_TV: Record<number, number[]> = { 28: [10759], 12: [10759], 878: [10765], 14: [10765], 10752: [10768] };

/**
 * How well a title fits the genres the profile watches, 0..1: the average of its two best
 * fitting genres, each measured against the profile's strongest genre of that type. A genre
 * watched only on the other type counts at half. 0.5 for a title with no genres, or a profile
 * with none: neither for nor against.
 */
export function genreLean(affinities: GenreAffinity[]): (c: Pick<Candidate, 'kind' | 'genres'>) => number {
  const score = new Map<string, number>();
  const add = (kind: Kind, id: number, s: number) => score.set(`${kind}:${id}`, (score.get(`${kind}:${id}`) ?? 0) + s);
  for (const a of affinities) {
    add(a.kind, a.id, a.score);
    const other: Kind = a.kind === 'movie' ? 'tv' : 'movie';
    for (const id of (a.kind === 'movie' ? MOVIE_TO_TV : TV_TO_MOVIE)[a.id] ?? [a.id]) add(other, id, a.score * 0.5);
  }
  const top: Record<Kind, number> = { movie: 0, tv: 0 };
  for (const [key, s] of score) {
    const kind = key.startsWith('movie') ? 'movie' : 'tv';
    top[kind] = Math.max(top[kind], s);
  }
  return (c) => {
    if (!c.genres.length || !(top[c.kind] > 0)) return 0.5;
    const fits = c.genres.map((g) => (score.get(`${c.kind}:${g}`) ?? 0) / top[c.kind]).sort((a, b) => b - a);
    return fits.length > 1 ? (fits[0] + fits[1]) / 2 : fits[0];
  };
}

// ---------- New seasons ----------

/** A season of a show as TMDB lists it. */
export interface SeasonInfo {
  n: number;
  /** When it began, `YYYY-MM-DD`. */
  date?: string;
  episodes: number;
}

const dayOf = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86400000;

/** A season that began this long ago is no longer news. */
export const NEW_SEASON_DAYS = 120;

/**
 * The season of a show that is new to someone who watched up to `watchedSeason`: the next one,
 * out already and begun within the last few months. Null when there is none, when the person is
 * further behind than that (Continue Watching has their place), or when it has not begun yet
 * (it cannot be played).
 */
export function newSeason(seasons: SeasonInfo[], watchedSeason: number | undefined, today: string): SeasonInfo | null {
  if (!watchedSeason || watchedSeason < 1) return null;
  const next = seasons.find((s) => s.n === watchedSeason + 1);
  if (!next?.date || next.episodes < 1 || next.date > today) return null;
  return dayOf(today) - dayOf(next.date) <= NEW_SEASON_DAYS ? next : null;
}

/** "12 October", for a line that says when something came out. */
export function niceDate(iso: string): string {
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const m = months[Number(iso.slice(5, 7)) - 1];
  return m ? `${Number(iso.slice(8, 10))} ${m}` : iso;
}
