// The rows: for each, which sources it reads and how it turns their answers into one ordered
// list, with the reason each title is there. A recipe only ranks. Leaving out what the profile
// has seen, and keeping a title out of several rows, happens after it (engine.ts, rank.ts
// assignRows), the same way for every row.

import { filmsOfSeries, genreLean, laneKey, laneTitle, laneWords, newSeason, niceDate, watchesFamily, type Franchise, type Lane, type PersonAffinity } from './profile';
import { blendPicks, candidateKey, clears, dayOrder, firstPartsFirst, floorFor, hash01, interleave, MIN_ROW, rankByRating, rankForProfile, rankRecs, released, ROW_LIMIT, spread, steadyRating, TOP_TEN, uniqueCandidates, withWhy, type Blended, type Candidate, type Floor, type Norms, type SeedRef } from './rank';
import { servicesToday, type Service } from './services';
import { collectionSource, discoverSource, personSource, seedSource, trendingSource, type PersonCredits, type SeedBundle, type SourceSpec } from './sources';
import { genreRowPicks, genresAcross, sameSort, topGenres, type GenreAffinity, type Kind } from './taste';

/** Every key starts with this (state/homeLayout SMART_PREFIX is the same text). */
const PREFIX = 'smart_';

export const SMART = {
  topPicks: `${PREFIX}top_picks`,
  newSeasons: `${PREFIX}new_seasons`,
  because1: `${PREFIX}because_1`,
  because2: `${PREFIX}because_2`,
  because3: `${PREFIX}because_3`,
  trending: `${PREFIX}trending`,
  top10Movies: `${PREFIX}top10_movies`,
  top10Shows: `${PREFIX}top10_shows`,
  spotlight: `${PREFIX}spotlight`,
  franchise: `${PREFIX}franchise`,
  newReleases: `${PREFIX}new_releases`,
  genre1: `${PREFIX}genre_1`,
  genre2: `${PREFIX}genre_2`,
  genre3: `${PREFIX}genre_3`,
  person: `${PREFIX}person`,
  acclaimed: `${PREFIX}acclaimed`,
  hiddenGems: `${PREFIX}hidden_gems`,
  watchlist: `${PREFIX}watchlist`,
  servicesNew: `${PREFIX}services_new`,
  servicesPopular: `${PREFIX}services_popular`,
  crossMovies: `${PREFIX}cross_movies`,
  crossShows: `${PREFIX}cross_shows`,
  rewatch: `${PREFIX}rewatch`,
} as const;

/**
 * The rows in the order they first appear on Home, laid out the way an editor would: the most
 * personal row first, then personal and general rows in turn, no two of one sort next to each
 * other, and a change of shape every few rows (wide cards, a numbered chart, one spotlighted
 * title) so the page is not eighteen identical strips of posters.
 *
 * A row added in a later version joins a Home that is already laid out after the nearest row
 * before it in this list that the layout has (state/homeLayout `ensure`), so each new one stands
 * here after the row it should follow: what is new on a service after the first genre row, films
 * like a show after a "Because you watched", and so on. The rules of the first paragraph hold
 * with them in (layout.test.ts): what is new on a service and what is worth a rewatch are rows of
 * wide cards, each with its reason under it.
 */
export const SMART_KEYS: string[] = [
  SMART.topPicks,
  SMART.newSeasons,
  SMART.because1,
  SMART.top10Movies,
  SMART.genre1,
  SMART.servicesNew,
  SMART.spotlight,
  SMART.because2,
  SMART.crossMovies,
  SMART.newReleases,
  SMART.franchise,
  SMART.genre2,
  SMART.top10Shows,
  SMART.person,
  SMART.servicesPopular,
  SMART.because3,
  SMART.rewatch,
  SMART.crossShows,
  SMART.trending,
  SMART.acclaimed,
  SMART.genre3,
  SMART.hiddenGems,
  SMART.watchlist,
];

/** A seed as the saved taste profile keeps it: a TMDB title and how much it counts. */
export interface SavedSeed extends SeedRef {
  /** Its history key. */
  key: string;
  weight: number;
  depth: number;
  at: number;
  watched: boolean;
  /** A show: the latest season any of it was watched in. */
  season?: number;
  /**
   * How much it counts as taste, 1 down to profile.ts ONE_OFF_FLOOR: a title that stands alone
   * in the history (a one-off) speaks more quietly when the seeds are blended.
   */
  fit?: number;
  /** Its TMDB genre numbers and keyword numbers: what a row about titles like it asks by. */
  genres?: number[];
  keywords?: number[];
}

/** What a saved taste profile has to carry to be read by this build. One that carries less is worked out again. */
export const TASTE_REV = 2;

export interface SavedTaste {
  /** Which build's profile this is (TASTE_REV). */
  rev?: number;
  /** The language its names are in (meta/tmdb `tmdbLanguage`). */
  lang?: string;
  /** When it was worked out. */
  at: number;
  /** taste.ts buildTaste's fingerprint of the seeds it was worked out from. */
  fingerprint: string;
  seeds: SavedSeed[];
  genres: GenreAffinity[];
  /** The original languages the profile watches in (taste.ts topLanguages). */
  languages: string[];
  /** The kinds of title it keeps watching (profile.ts tasteLanes), strongest first. */
  lanes?: Lane[];
  /** The people it returns to. */
  people?: PersonAffinity[];
  /** The film series it has watched something of. */
  franchises?: Franchise[];
  /** What its own titles are like, by type: the floors for recommendations follow them. */
  norms?: Partial<Record<Kind, Norms>>;
  /** How many watched titles' facts it was worked out from. */
  known?: number;
}

export interface RecipeContext {
  /** Null with no history to go on (or before the first profile has been worked out). */
  taste: SavedTaste | null;
  /** Today's "Because you watched" titles, by row. */
  because: SeedRef[];
  /** A Kids profile: family titles only. */
  kids: boolean;
  /** Local date, `YYYY-MM-DD`: "new" is counted back from it, and the day's order comes from it. */
  today: string;
  /** The profile's id: two profiles with one history still get their own order of the day. */
  profile?: string;
  /** Whether a film (by TMDB number) is marked watched, where the history is at hand. */
  watchedFilm?: (id: number) => boolean;
  /** The streaming services the person says they have (Settings), and the country they are looked up in. */
  services?: Service[];
  region?: string;
  /** The film series a film is part of (TMDB's collection number; 0 for none), where the engine has looked it up. */
  seriesOf?: (movieId: number) => number | undefined;
  /** The film series Top picks reads the parts of: those its leading films belong to. */
  leadSeries?: number[];
}

/** How a row is drawn: posters (the default), wide cards with a line saying why, or one title on its own. */
export type RowShape = 'poster' | 'wide' | 'spotlight';

export interface Recipe {
  key: string;
  /** Built from the profile's history. Without one the row does not exist. */
  personal: boolean;
  /**
   * Exists without a history, but asks differently with one (New releases, in the profile's
   * genres). While the first taste profile is being worked out it waits for it, rather than
   * ask once without and once more with.
   */
  usesTaste?: boolean;
  /** A numbered Top 10 (see rank.ts RowFeed.chart). */
  chart?: boolean;
  /** Chooses its titles before the ordinary rows (see rank.ts RowFeed.claims). */
  claims?: boolean;
  /** Shows titles the profile already has (a watched show with a new season). */
  keepsKnown?: boolean;
  /**
   * Often has nothing to show (no new season this month, no film series left unfinished): it
   * draws nothing while it loads, so it never shows a heading that then goes away.
   */
  quiet?: boolean;
  shape?: RowShape;
  limit: number;
  min: number;
  /** The row's heading. Also its name in Settings, where it stands in for a row that has nothing to show yet. */
  title: (ctx: RecipeContext) => string;
  /** The line under its name in Settings → Home layout. */
  detail: string;
  /**
   * The sources the row needs, or null when it cannot exist for this profile right now (no
   * history, no genre to name, nothing to say "because" about). `wide` is "See all": some rows
   * read a further page for it.
   */
  plan: (ctx: RecipeContext, wide: boolean) => SourceSpec[] | null;
  /** The row's titles, best first, from the answers to `plan` (in its order; undefined for one that failed). */
  build: (ctx: RecipeContext, data: unknown[], wide: boolean) => Candidate[];
}

const PERSONAL = 'Made for you from what you watch';
const GENERAL = 'Popular on TMDB this week';

const lists = (data: unknown[]) => data.map((d) => (Array.isArray(d) ? (d as Candidate[]) : []));
const bundles = (data: unknown[]) => data.map((d) => d as SeedBundle | undefined);

export function isoDay(now: number): string {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** `days` before a `YYYY-MM-DD` date, as another. */
function daysBefore(day: string, days: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return isoDay(new Date(y, m - 1, d - days).getTime());
}

/** A number that goes up by one each day: what takes turns does so by it. */
export function dayIndex(day: string): number {
  const [y, m, d] = day.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
}

/** What the day's order is drawn from: the profile, the date, and which row is asking. */
const seedOf = (ctx: RecipeContext, row: string) => `${ctx.profile ?? ''}:${ctx.today}:${row}`;

const ANIMATION = 16;
const DOCUMENTARY = 99;
const FAMILY_MOVIES = 10751;
const KIDS_SHOWS = 10762;
/** News, Talk and Soap: daily programmes that crowd a list of new shows. */
const DAILY_TV = '10763,10767,10766';
/** Under the charts, "trending" is a long tail: a title needs this many votes to be in the row. */
const TRENDING_MIN_VOTES = 40;
/** A similar title needs this many votes to fill out a "Because you watched" row: under it, TMDB's "similar" is mostly noise. */
const SIMILAR_MIN_VOTES = 50;

const floorOf = (ctx: RecipeContext, kind: Kind): Floor => floorFor(kind, ctx.taste?.norms?.[kind]);

const leans = new WeakMap<object, (c: Pick<Candidate, 'kind' | 'genres'>) => number>();
/** How well a title fits the profile's genres (profile.ts genreLean), worked out once per taste profile. */
function leanOf(ctx: RecipeContext): ((c: Pick<Candidate, 'kind' | 'genres'>) => number) | undefined {
  if (!ctx.taste?.genres.length) return undefined;
  let lean = leans.get(ctx.taste);
  if (!lean) leans.set(ctx.taste, (lean = genreLean(ctx.taste.genres)));
  return lean;
}

/**
 * A discover query for a Kids profile: the Family (movies) or Kids (shows) genre whatever else
 * was asked for, and nothing rated above PG for films. `genres` are the genres the row is about
 * (all of them at once), kept alongside.
 */
function forKids(kind: Kind, params: Record<string, string>, genres: number[] = []): Record<string, string> {
  const family = kind === 'movie' ? FAMILY_MOVIES : KIDS_SHOWS;
  const out: Record<string, string> = { ...params, with_genres: [...genres.filter((g) => g !== family), family].join(',') };
  delete out.without_genres;
  if (kind === 'movie') Object.assign(out, { certification_country: 'US', 'certification.lte': 'PG' });
  return out;
}

/** What is popular now, for one type. For a Kids profile, from discover: /trending cannot be filtered. */
function popular(kind: Kind, ctx: RecipeContext, page: number): SourceSpec {
  return ctx.kids ? discoverSource(kind, forKids(kind, { sort_by: 'popularity.desc', 'vote_count.gte': '50' }), page) : trendingSource(kind, page);
}

/** "Because you watched A", "Because you watched A and B". */
export function becauseOf(names: (string | undefined)[]): string | undefined {
  const known = [...new Set(names.filter((n): n is string => !!n))].slice(0, 2);
  return known.length ? `Because you watched ${known.join(' and ')}` : undefined;
}

/** The languages the profile watches in as a discover filter (any of them), or nothing to filter by. */
const tasteLanguages = (ctx: RecipeContext): Record<string, string> => (ctx.taste?.languages.length ? { with_original_language: ctx.taste.languages.join('|') } : {});

/** Whether a listed title is in a language the profile watches. One whose language is not known passes. */
function inLanguage(ctx: RecipeContext, c: Candidate): boolean {
  const mine = ctx.taste?.languages;
  return !mine?.length || !c.lang || mine.includes(c.lang);
}

/** The profile's genres for one type as a discover filter (any of them), or nothing to filter by. */
function tasteGenres(ctx: RecipeContext, kind: Kind): Record<string, string> {
  const top = ctx.taste ? topGenres(kind, ctx.taste.genres) : [];
  return top.length ? { with_genres: top.join('|') } : {};
}

// ---------- Top picks, and the day's one pick ----------

/**
 * Every seed's recommendations as one list: what several watched titles point to first. Titles
 * under the profile's floor are not counted, so a seed's weakest suggestions cannot lead.
 */
function topPickBlend(ctx: RecipeContext, data: unknown[]): Blended[] {
  const seeds = ctx.taste?.seeds ?? [];
  const answers = bundles(data.slice(0, seeds.length));
  const sorts = seedSorts(seeds);
  const blended = blendPicks(
    // A one-off among the seeds (its `fit`) speaks more quietly than a title that is what the
    // profile watches, and two seeds of one sort are one voice where they agree (rank.ts blendPicks).
    seeds.map((s, i) => ({ weight: s.weight * (s.fit ?? 1), group: sorts[i], items: (answers[i]?.recs ?? []).filter((c) => clears(c, floorOf(ctx, c.kind)) && inLanguage(ctx, c)) })),
    60,
    ROW_LIMIT,
    leanOf(ctx),
  );
  // A film series in its order: not its third film while the first has not been seen.
  const series = leadSeries(ctx);
  if (!series.length || !ctx.seriesOf) return blended;
  const parts = new Map(series.map((id, i) => [id, lists([data[seeds.length + i]])[0]]));
  return firstPartsFirst(blended, (c) => (c.kind === 'movie' ? parts.get(ctx.seriesOf!(c.id) ?? -1) : undefined), (c) => !!ctx.watchedFilm?.(c.id), ctx.today);
}

/**
 * Which seeds are of one sort: each seed's place in the list, or the place of the first seed of
 * its type whose genres are nearly the same (taste.ts sameSort, the test the seeds were chosen
 * by). A seed whose genres are not known is a sort of its own.
 */
export function seedSorts(seeds: Pick<SavedSeed, 'kind' | 'genres'>[]): number[] {
  return seeds.map((s, i) => {
    if (!s.genres?.length) return i;
    const first = seeds.findIndex((x, j) => j < i && x.kind === s.kind && !!x.genres?.length && sameSort(x.genres, s.genres!));
    return first < 0 ? i : first;
  });
}

const pickWhy = (ctx: RecipeContext, e: Blended) => becauseOf(e.seeds.map((n) => ctx.taste?.seeds[n]?.name));

/** Film series read for Top picks at most. Each is one request every two days, shared with the film series row. */
export const LEAD_SERIES = 8;
const leadSeries = (ctx: RecipeContext) => (ctx.leadSeries ?? []).slice(0, LEAD_SERIES);

/**
 * A blend needs two titles to blend. With one, its recommendations are the "Because you watched"
 * row. After the seeds come the film series its leading films belong to, where the engine has
 * found any (see `topPickBlend`).
 */
const seedPlan = (ctx: RecipeContext) => ((ctx.taste?.seeds.length ?? 0) >= 2 ? [...ctx.taste!.seeds.map((s) => seedSource(s.kind, s.id)), ...leadSeries(ctx).map((id) => collectionSource(id))] : null);

/** The day's one pick is drawn from this many of the best. */
const SPOTLIGHT_POOL = 8;

// ---------- Because you watched ----------

function because(n: 1 | 2 | 3): Recipe {
  return {
    key: `${PREFIX}because_${n}`,
    personal: true,
    limit: ROW_LIMIT,
    min: MIN_ROW,
    // Without a title to name (Settings lists the row all the same), the rows are told apart by their place.
    title: (ctx) => (ctx.because[n - 1]?.name ? `Because you watched ${ctx.because[n - 1].name}` : `Because you watched… (${['first', 'second', 'third'][n - 1]} title)`),
    detail: `${PERSONAL} · a title you watched lately, another one each day`,
    plan: (ctx) => {
      const pick = ctx.because[n - 1];
      return pick?.name ? [seedSource(pick.kind, pick.id)] : null;
    },
    build: (ctx, data) => {
      const b = bundles(data)[0];
      if (!b) return [];
      const why = becauseOf([ctx.because[n - 1]?.name]);
      // Recommendations first, best of them leading; similar titles only fill what is left of the row.
      const recs = rankRecs(b.recs, floorOf(ctx, b.kind));
      const fill = b.similar.filter((c) => c.votes >= Math.max(SIMILAR_MIN_VOTES, floorOf(ctx, c.kind).votes) && c.rating >= floorOf(ctx, c.kind).rating - 0.3);
      return uniqueCandidates([...recs, ...fill]).map((c) => withWhy(c, why));
    },
  };
}

// ---------- The charts ----------

function topTen(kind: Kind): Recipe {
  const what = kind === 'movie' ? 'movies' : 'shows';
  return {
    key: kind === 'movie' ? SMART.top10Movies : SMART.top10Shows,
    personal: false,
    chart: true,
    limit: TOP_TEN,
    // Ten or nothing: seven numbered posters are not a Top 10.
    min: TOP_TEN,
    title: () => `Top 10 ${what} this week`,
    detail: `${GENERAL} · numbered`,
    plan: (ctx, wide) => (wide ? [popular(kind, ctx, 1), popular(kind, ctx, 2)] : [popular(kind, ctx, 1)]),
    // Out already, and seen by someone: a film a year away tops "trending" on its trailer alone,
    // and cannot be watched.
    build: (ctx, data) =>
      uniqueCandidates(lists(data).flat())
        .filter((c) => released(c, ctx.today) && c.votes > 0)
        .map((c) => withWhy(c, `In this week’s top ${what}`)),
  };
}

// ---------- The kinds of title the profile watches ----------

/** A genre the profile watches as a lane of its own, for a profile with no pair of genres that repeats. */
const asLane = (g: GenreAffinity): Lane => ({ kind: g.kind, genres: [{ id: g.id, name: g.name }], score: g.score, examples: [] });

/**
 * The lanes that have a row today, by row. The strongest always has the first; the others take
 * turns at the second and third, so tomorrow's Home has another pair.
 */
export function lanesToday(ctx: RecipeContext): Lane[] {
  if (!ctx.taste) return [];
  const all = ctx.taste.lanes?.length ? ctx.taste.lanes : genreRowPicks(ctx.taste.genres, 3).map(asLane);
  if (all.length <= 2) return all;
  const [first, ...rest] = all;
  const turn = dayIndex(ctx.today) % rest.length;
  return [first, ...rest.slice(turn), ...rest.slice(0, turn)].slice(0, 3);
}

/** Family and Kids titles are kept out of an adult profile's genre rows unless it watches them. */
function withoutFamily(ctx: RecipeContext, kind: Kind): number[] {
  return ctx.kids || (ctx.taste && watchesFamily(ctx.taste.genres)) ? [] : [kind === 'movie' ? FAMILY_MOVIES : KIDS_SHOWS];
}

/**
 * What a lane's discover queries share: its genres (all at once), its language, and what is kept
 * out. Animation outranks everything on TMDB's rated lists, and is its own kind of title: it is
 * kept out of every lane that is not about it.
 */
function laneFilter(ctx: RecipeContext, lane: Lane): Record<string, string> {
  const ids = lane.genres.map((g) => g.id);
  const without = [...(ids.includes(ANIMATION) ? [] : [ANIMATION]), ...withoutFamily(ctx, lane.kind).filter((g) => !ids.includes(g))];
  return {
    with_genres: ids.join(','),
    ...(lane.language ? { with_original_language: lane.language } : tasteLanguages(ctx)),
    ...(without.length ? { without_genres: without.join(',') } : {}),
  };
}

/** "Because you watch horror thriller movies like Pearl". */
export function laneWhy(lane: Pick<Lane, 'kind' | 'genres' | 'anime' | 'examples'>): string {
  const title = laneTitle(lane);
  return `Because you watch ${title[0].toLowerCase()}${title.slice(1)}${lane.examples[0] ? ` like ${lane.examples[0]}` : ''}`;
}

/** A lane of one genre alone ("Comedy shows"): on TMDB that is a list of everything, the same for everyone. */
const oneGenre = (lane: Lane) => !lane.anime && lane.genres.length === 1;
/** Seeds a one-genre lane draws on at most. Their answers are the ones Top picks reads: nothing more is asked for. */
const LANE_SEEDS = 6;

/** The watched titles of a one-genre lane's own type and genre: what the profile itself has to say about it. */
function laneSeeds(ctx: RecipeContext, lane: Lane): SavedSeed[] {
  if (!oneGenre(lane)) return [];
  const g = lane.genres[0].id;
  return (ctx.taste?.seeds ?? []).filter((s) => s.kind === lane.kind && s.watched && !!s.genres?.includes(g)).slice(0, LANE_SEEDS);
}

/**
 * What those titles point to within the lane: their recommendations (and the better known of the
 * titles like them) that are of the lane's genre, held to the floors every other row keeps and to
 * what the lane leaves out.
 */
function laneOwn(ctx: RecipeContext, lane: Lane, answers: (SeedBundle | undefined)[]): Candidate[] {
  const g = lane.genres[0].id;
  const out = [...(g === ANIMATION ? [] : [ANIMATION]), ...withoutFamily(ctx, lane.kind).filter((x) => x !== g)];
  const fits = (c: Candidate) => c.kind === lane.kind && c.genres.includes(g) && !c.genres.some((x) => out.includes(x)) && inLanguage(ctx, c);
  const floor = floorOf(ctx, lane.kind);
  const recs = answers.flatMap((b) => (b?.recs ?? []).filter((c) => fits(c) && clears(c, floor)));
  const alike = answers.flatMap((b) => (b?.similar ?? []).filter((c) => fits(c) && c.votes >= Math.max(SIMILAR_MIN_VOTES, floor.votes) && c.rating >= floor.rating));
  return uniqueCandidates([...recs, ...alike]);
}

function genre(n: 1 | 2 | 3): Recipe {
  const pick = (ctx: RecipeContext) => lanesToday(ctx)[n - 1];
  return {
    key: `${PREFIX}genre_${n}`,
    personal: true,
    limit: ROW_LIMIT,
    min: MIN_ROW,
    title: (ctx) => {
      const lane = pick(ctx);
      return lane ? laneTitle(lane) : `A kind of title you watch (${['first', 'second', 'third'][n - 1]})`;
    },
    detail: `${PERSONAL} · the genres you keep coming back to, together${n > 1 ? ' · another one each day' : ''}`,
    plan: (ctx) => {
      const lane = pick(ctx);
      if (!lane) return null;
      const floor = floorOf(ctx, lane.kind);
      const base = { sort_by: 'popularity.desc', 'vote_average.gte': Math.max(6.3, floor.rating + 0.2).toFixed(1), 'vote_count.gte': String(Math.round(floor.votes * 1.5)), ...laneFilter(ctx, lane) };
      const params = ctx.kids ? forKids(lane.kind, base, lane.genres.map((g) => g.id)) : base;
      // The best-known page, and one further down that changes with the day: half of what the
      // row draws on is new tomorrow. A lane of one genre also reads what the profile's own
      // titles of that genre point to (answers Top picks has asked for already).
      return [discoverSource(lane.kind, params, 1), discoverSource(lane.kind, params, 2 + (dayIndex(ctx.today) % 3)), ...laneSeeds(ctx, lane).map((s) => seedSource(s.kind, s.id))];
    },
    build: (ctx, data) => {
      const lane = pick(ctx);
      if (!lane) return [];
      const why = laneWhy(lane);
      const order = (items: Candidate[], salt: string) => rankForProfile(items, { today: ctx.today, seed: seedOf(ctx, `${laneKey(lane)}${salt}`), lean: leanOf(ctx) });
      const general = order(uniqueCandidates(lists(data.slice(0, 2)).flat()), '');
      // What the profile's own titles point to leads; TMDB's list of the genre fills the row out.
      const own = oneGenre(lane) ? order(laneOwn(ctx, lane, bundles(data.slice(2))), ':own') : [];
      return uniqueCandidates([...own, ...general]).map((c) => withWhy(c, why));
    },
  };
}

/**
 * The genre the acclaimed row is about: the profile's strongest that none of today's genre rows
 * is about, so the page does not say "horror" four times.
 */
function acclaimedPick(ctx: RecipeContext): GenreAffinity | undefined {
  if (!ctx.taste) return undefined;
  const taken = new Set(lanesToday(ctx).flatMap((l) => l.genres.map((g) => `${l.kind}:${g.id}`)));
  return ctx.taste.genres.find((g) => !taken.has(`${g.kind}:${g.id}`)) ?? ctx.taste.genres[0];
}

/**
 * The lanes Hidden gems looks in: two that have no row of their own today, so it shows another
 * side of the profile; the strongest two when there are no others.
 */
function gemLanes(ctx: RecipeContext): Lane[] {
  if (!ctx.taste) return [];
  const all = ctx.taste.lanes?.length ? ctx.taste.lanes : genreRowPicks(ctx.taste.genres, 2).map(asLane);
  const today = lanesToday(ctx);
  const shown = new Set(today.map(laneKey));
  // The ones without a row first; then, to make two, today's rows from the last up.
  return [...all.filter((l) => !shown.has(laneKey(l))), ...[...today].reverse()].slice(0, 2);
}

// ---------- Film series, people, new seasons ----------

/** The person whose row it is today: the strongest few take turns. */
function personToday(ctx: RecipeContext): PersonAffinity | undefined {
  const people = ctx.taste?.people ?? [];
  return people.length ? people[dayIndex(ctx.today) % people.length] : undefined;
}

export function personTitle(p: Pick<PersonAffinity, 'name' | 'job' | 'works'>): string {
  if (p.job === 'director') return `Directed by ${p.name}`;
  if (p.job === 'creator') return p.works[0] ? `From ${p.name}, creator of ${p.works[0]}` : `From ${p.name}`;
  return `More with ${p.name}`;
}

const and = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0] ?? '');

export function personWhy(p: Pick<PersonAffinity, 'name' | 'job' | 'works'>): string {
  const works = and(p.works.slice(0, 2));
  if (!works) return personTitle(p);
  return p.job === 'director' ? `${p.name} directed ${works}` : p.job === 'creator' ? `${p.name} created ${works}` : `${p.name} was in ${works}`;
}

/**
 * The films of a series the profile has not watched, the one after its latest first. `watched`
 * are the films it has seen; only films that are out count as part of the series.
 */
export function restOfSeries(parts: Candidate[], watched: number[], name: string, today: string, full?: string): Candidate[] {
  const out = parts.filter((c) => !!c.date && c.date <= today);
  const seen = out.filter((c) => watched.includes(c.id));
  if (!seen.length || seen.length >= out.length) return [];
  const latest = seen[seen.length - 1].date!;
  // `full` is the series' name as TMDB gave it, which in another language than English cannot be shortened to stand before "films".
  const why = `You watched ${seen.length} of ${full ? filmsOfSeries(out.length, full) : `the ${out.length} ${name} films`}`;
  const unseen = out.filter((c) => !watched.includes(c.id));
  return [...unseen.filter((c) => c.date! > latest), ...unseen.filter((c) => c.date! <= latest)].map((c) => withWhy(c, why));
}

// ---------- On the person's streaming services ----------

/**
 * What a discover query about services shares: the country, the services (any of them), and the
 * ways of watching that come with having a service (not renting or buying).
 */
const onServices = (ctx: RecipeContext, ids: number[]): Record<string, string> => ({ watch_region: ctx.region ?? 'US', with_watch_providers: ids.join('|'), with_watch_monetization_types: 'flatrate|free|ads' });

/** The services with a say today, or none when none are chosen (the rows about them then do not exist). */
const todaysServices = (ctx: RecipeContext): Service[] => (ctx.region ? servicesToday(ctx.services, ctx.today) : []);

/** Films count as new on a service for a year (they reach one months after the cinema), shows for five months. */
const NEW_FILM_DAYS = 365;
const NEW_SHOW_DAYS = 150;

const SERVICES_NOTE = 'Says where a title can be found · ROVE still plays from your addons and servers';

function servicesNew(): Recipe {
  return {
    key: SMART.servicesNew,
    personal: false,
    usesTaste: true,
    // Wide cards, each saying which service it is on: the row is about where, and Home gets a change from posters.
    shape: 'wide',
    limit: 16,
    min: MIN_ROW,
    title: (ctx) => {
      const s = todaysServices(ctx)[0];
      return s ? `New on ${s.name}` : 'New on your services';
    },
    detail: `Out lately and on a streaming service you chose in Settings, another one each day · ${SERVICES_NOTE}`,
    plan: (ctx) => {
      const s = todaysServices(ctx)[0];
      if (!s) return null;
      const movie = { sort_by: 'popularity.desc', ...onServices(ctx, [s.id]), 'primary_release_date.gte': daysBefore(ctx.today, NEW_FILM_DAYS), 'primary_release_date.lte': ctx.today, 'vote_count.gte': '20' };
      const tv = { sort_by: 'popularity.desc', ...onServices(ctx, [s.id]), 'first_air_date.gte': daysBefore(ctx.today, NEW_SHOW_DAYS), 'first_air_date.lte': ctx.today, 'vote_count.gte': '5', without_genres: DAILY_TV };
      return ctx.kids ? [discoverSource('movie', forKids('movie', movie)), discoverSource('tv', forKids('tv', tv))] : [discoverSource('movie', movie), discoverSource('tv', tv)];
    },
    build: (ctx, data) => {
      const s = todaysServices(ctx)[0];
      if (!s) return [];
      // Each type in the profile's order (what fits its genres leads), then in turns.
      const ranked = lists(data).map((l, i) => rankForProfile(l.filter((c) => inLanguage(ctx, c)), { today: ctx.today, seed: seedOf(ctx, `service-new${i}`), lean: leanOf(ctx) }));
      return interleave(...ranked).map((c) => withWhy(c, `On ${s.name}`));
    },
  };
}

function servicesPopular(): Recipe {
  return {
    key: SMART.servicesPopular,
    personal: false,
    usesTaste: true,
    limit: ROW_LIMIT,
    min: MIN_ROW,
    title: (ctx) => {
      const all = todaysServices(ctx);
      return all.length === 1 && (ctx.services?.length ?? 0) === 1 ? `Popular on ${all[0].name}` : 'Popular on your services';
    },
    detail: `What is watched most on the streaming services you chose in Settings, in the order that suits what you watch · ${SERVICES_NOTE}`,
    // A film list and a show list for each service that has a say today: asked one service at a
    // time, so every title can say which service it is on.
    plan: (ctx) => {
      const all = todaysServices(ctx);
      if (!all.length) return null;
      return all.flatMap((s) => {
        const movie = { sort_by: 'popularity.desc', ...onServices(ctx, [s.id]), 'vote_count.gte': '100' };
        const tv = { sort_by: 'popularity.desc', ...onServices(ctx, [s.id]), 'vote_count.gte': '40', without_genres: DAILY_TV };
        return ctx.kids ? [discoverSource('movie', forKids('movie', movie)), discoverSource('tv', forKids('tv', tv))] : [discoverSource('movie', movie), discoverSource('tv', tv)];
      });
    },
    build: (ctx, data) => {
      const all = todaysServices(ctx);
      const found = new Map<string, { c: Candidate; on: string[] }>();
      lists(data).forEach((l, i) => {
        const s = all[Math.floor(i / 2)];
        if (!s) return;
        for (const c of l) {
          if (!released(c, ctx.today) || !inLanguage(ctx, c)) continue;
          const e = found.get(candidateKey(c)) ?? { c, on: [] };
          if (!e.on.includes(s.name)) e.on.push(s.name);
          found.set(candidateKey(c), e);
        }
      });
      const why = new Map([...found.values()].map((e) => [e.c, `On ${and(e.on)}`]));
      return rankForProfile([...why.keys()], { today: ctx.today, seed: seedOf(ctx, 'service-popular'), lean: leanOf(ctx) }).map((c) => withWhy(c, why.get(c)));
    },
  };
}

// ---------- Films like a show, shows like a film ----------

/** A show counts as binged from about six episodes (taste.ts seriesDepth). */
const BINGE_DEPTH = 0.85;
/** "Recently": the title was watched within this many days. */
const CROSS_DAYS = 60;
/** A match shares this much of its genres with the title it is like (of both taken together). */
const CROSS_ALIKE = 1 / 3;
/** Fewer keywords than this say too little about a title to match another type by. */
const CROSS_KEYWORDS = 3;

/**
 * The title a "like this, in the other type" row is about: the show most recently binged (for
 * films like it), or the film most recently watched (for shows like it). Only one that can be
 * matched: it has keywords, and most of its genres exist for the other type (a horror film has no
 * genre among shows to be matched by, and a row made from the rest of it would be about nothing).
 */
export function crossSeed(ctx: RecipeContext, from: Kind): SavedSeed | undefined {
  const to: Kind = from === 'tv' ? 'movie' : 'tv';
  const since = dayIndex(ctx.today) - CROSS_DAYS;
  return (ctx.taste?.seeds ?? [])
    .filter((s) => s.kind === from && s.watched && !!s.name && s.depth >= (from === 'tv' ? BINGE_DEPTH : 1))
    .filter((s) => Math.floor(s.at / 86400000) >= since)
    .filter((s) => (s.keywords?.length ?? 0) >= CROSS_KEYWORDS && !!s.genres?.length && crossGenres(to, s.genres).length > 0 && crossCover(to, s.genres) >= 0.5)
    .sort((a, b) => b.at - a.at || a.id - b.id)[0];
}

const crossGenres = (to: Kind, genres: number[]) => genresAcross(to, genres);
/** The share of a title's genres the other type has a genre for. */
const crossCover = (to: Kind, genres: number[]) => (genres.length ? genres.filter((g) => genresAcross(to, [g]).length > 0).length / genres.length : 0);

/** How alike in genre a title of the other type is to the seed: the share of both their genres they have in common. */
export function crossAlike(c: Pick<Candidate, 'genres'>, wanted: number[]): number {
  const common = wanted.filter((g) => c.genres.includes(g)).length;
  const all = new Set([...c.genres, ...wanted]).size;
  return all > 0 ? common / all : 0;
}

function cross(from: Kind): Recipe {
  const to: Kind = from === 'tv' ? 'movie' : 'tv';
  const what = to === 'movie' ? 'Movies' : 'Shows';
  return {
    key: to === 'movie' ? SMART.crossMovies : SMART.crossShows,
    personal: true,
    quiet: true,
    limit: ROW_LIMIT,
    min: MIN_ROW,
    title: (ctx) => {
      const s = crossSeed(ctx, from);
      return s ? `${what} like ${s.name}` : from === 'tv' ? 'Movies like a show you binged' : 'Shows like a film you watched';
    },
    detail: `${PERSONAL} · ${to === 'movie' ? 'films' : 'shows'} about the same things, and of the same kind, as ${from === 'tv' ? 'a show you watched a run of lately' : 'a film you watched lately'}`,
    plan: (ctx, wide) => {
      const s = crossSeed(ctx, from);
      if (!s) return null;
      const floor = floorOf(ctx, to);
      // About any of the same things (TMDB's keywords are the same numbers for films and shows),
      // and of any of its genres as the other type numbers them. The closest are picked out below.
      const params = { sort_by: 'popularity.desc', with_keywords: s.keywords!.join('|'), with_genres: crossGenres(to, s.genres!).join('|'), 'vote_count.gte': String(floor.votes), 'vote_average.gte': floor.rating.toFixed(1), ...tasteLanguages(ctx) };
      const pages = wide ? [1, 2, 3] : [1, 2];
      return pages.map((page) => discoverSource(to, ctx.kids ? forKids(to, params) : params, page));
    },
    build: (ctx, data) => {
      const s = crossSeed(ctx, from);
      if (!s) return [];
      const wanted = crossGenres(to, s.genres!);
      const why = becauseOf([s.name]);
      const alike = new Map(uniqueCandidates(lists(data).flat()).map((c) => [c, crossAlike(c, wanted)]));
      // The profile's order, then the closest in kind first (a stable sort keeps the profile's order among equals).
      return rankForProfile([...alike.keys()].filter((c) => released(c, ctx.today) && alike.get(c)! >= CROSS_ALIKE), { today: ctx.today, seed: seedOf(ctx, `cross-${to}`), lean: leanOf(ctx) })
        .sort((a, b) => Math.round(alike.get(b)! * 10) - Math.round(alike.get(a)! * 10))
        .map((c) => withWhy(c, why));
    },
  };
}

const RECIPES: Recipe[] = [
  {
    key: SMART.topPicks,
    personal: true,
    limit: ROW_LIMIT,
    min: MIN_ROW,
    title: () => 'Top picks for you',
    detail: `${PERSONAL} · what your most watched titles point to`,
    plan: seedPlan,
    build: (ctx, data) =>
      // No three in a row of one type: a profile that watches both sees both along the row.
      spread(
        topPickBlend(ctx, data).map((e) => withWhy(e.c, pickWhy(ctx, e))),
        (c) => c.kind,
        3,
      ),
  },
  {
    key: SMART.newSeasons,
    personal: true,
    claims: true,
    keepsKnown: true,
    quiet: true,
    shape: 'wide',
    limit: 10,
    min: 1,
    title: () => 'New seasons of shows you watch',
    detail: `${PERSONAL} · a show you are up to date with has a new season out`,
    plan: (ctx) => {
      const shows = (ctx.taste?.seeds ?? []).filter((s) => s.kind === 'tv' && s.watched && !!s.season);
      return shows.length ? shows.map((s) => seedSource(s.kind, s.id)) : null;
    },
    build: (ctx, data) => {
      const shows = (ctx.taste?.seeds ?? []).filter((s) => s.kind === 'tv' && s.watched && !!s.season);
      const found: { c: Candidate; date: string }[] = [];
      bundles(data).forEach((b, i) => {
        const season = b?.self && b.seasons ? newSeason(b.seasons, shows[i]?.season, ctx.today) : null;
        if (season) found.push({ c: withWhy(b!.self!, `Season ${season.n} is out · since ${niceDate(season.date!)}`), date: season.date! });
      });
      return found.sort((a, b) => b.date.localeCompare(a.date) || a.c.id - b.c.id).map((f) => f.c);
    },
  },
  because(1),
  {
    key: SMART.trending,
    personal: false,
    limit: ROW_LIMIT,
    min: MIN_ROW,
    title: () => 'Trending this week',
    detail: `${GENERAL} · out already, and in a language you watch`,
    // The second and third pages: the Top 10 rows show the head of the week's list themselves
    // (its first page is those twenty titles, near enough), and what they show is not repeated here.
    plan: (ctx) => (ctx.kids ? [popular('movie', ctx, 1), popular('tv', ctx, 1)] : [trendingSource('all', 2), trendingSource('all', 3)]),
    build: (ctx, data) => {
      const all = ctx.kids ? interleave(...lists(data)) : uniqueCandidates(lists(data).flat());
      // What is left under the charts is the long tail of "trending": only what is out, has
      // been seen by more than a handful, and is in a language the profile watches.
      return all.filter((c) => released(c, ctx.today) && c.votes >= TRENDING_MIN_VOTES && inLanguage(ctx, c)).map((c) => withWhy(c, 'Trending this week'));
    },
  },
  topTen('movie'),
  genre(1),
  {
    key: SMART.spotlight,
    personal: true,
    claims: true,
    quiet: true,
    shape: 'spotlight',
    limit: 1,
    min: 1,
    title: () => 'Today’s pick for you',
    detail: `${PERSONAL} · one of your top picks, on its own · another one each day`,
    plan: seedPlan,
    build: (ctx, data) => {
      // One of the best few, by the day; it needs a backdrop to be drawn large.
      const pool = topPickBlend(ctx, data)
        .filter((e) => !!e.c.backdrop)
        .slice(0, SPOTLIGHT_POOL);
      return dayOrder(pool, seedOf(ctx, 'spotlight'), (e) => candidateKey(e.c)).map((e) => withWhy(e.c, pickWhy(ctx, e)));
    },
  },
  because(2),
  {
    key: SMART.newReleases,
    personal: false,
    usesTaste: true,
    limit: ROW_LIMIT,
    min: MIN_ROW,
    title: (ctx) => (ctx.taste?.genres.length ? 'New releases you might like' : 'New releases'),
    detail: 'Out in the last two months · in your genres once you have watched something',
    plan: (ctx) => {
      const from = daysBefore(ctx.today, 60);
      // Films by when they could first be watched at home in the US (digital or disc), not by
      // their cinema date: a film in cinemas this week is not something to watch tonight. No
      // older than a year, so a re-release of a classic is not "new".
      const movie = { sort_by: 'popularity.desc', region: 'US', with_release_type: '4|5', 'release_date.gte': from, 'release_date.lte': ctx.today, 'primary_release_date.gte': daysBefore(ctx.today, 365), 'vote_count.gte': '30', 'vote_average.gte': '5.8', ...tasteGenres(ctx, 'movie'), ...tasteLanguages(ctx) };
      // Shows by their first episode: new shows, not every show with an episode this month.
      const tv = { sort_by: 'popularity.desc', 'first_air_date.gte': from, 'first_air_date.lte': ctx.today, 'vote_count.gte': '10', 'vote_average.gte': '6', without_genres: DAILY_TV, ...tasteGenres(ctx, 'tv'), ...tasteLanguages(ctx) };
      return ctx.kids ? [discoverSource('movie', forKids('movie', movie)), discoverSource('tv', forKids('tv', tv))] : [discoverSource('movie', movie), discoverSource('tv', tv)];
    },
    build: (ctx, data) => {
      const lean = leanOf(ctx);
      const why = lean ? 'New, and in genres you watch' : 'New this season';
      // Each type in the profile's order (what fits its genres leads), then in turns.
      const ranked = lists(data).map((l, i) => (lean ? rankForProfile(l, { today: ctx.today, seed: seedOf(ctx, `new${i}`), lean }) : l));
      return interleave(...ranked).map((c) => withWhy(c, why));
    },
  },
  {
    key: SMART.franchise,
    personal: true,
    claims: true,
    quiet: true,
    shape: 'wide',
    limit: 12,
    min: 2,
    title: () => 'More from film series you started',
    detail: `${PERSONAL} · the films you have not seen of a series you watched some of`,
    plan: (ctx) => {
      const series = ctx.taste?.franchises ?? [];
      return series.length ? series.map((f) => collectionSource(f.id)) : null;
    },
    build: (ctx, data) => {
      const series = ctx.taste?.franchises ?? [];
      // One series after another in turns, each starting with the film after the last one watched.
      // The films watched are counted from the history itself where it is at hand: the profile
      // may not have been told about every one of them yet.
      const seen = (parts: Candidate[], f: Franchise) => [...new Set([...f.watched, ...parts.filter((c) => ctx.watchedFilm?.(c.id)).map((c) => c.id)])];
      return interleave(...lists(data).map((parts, i) => (series[i] ? restOfSeries(parts, seen(parts, series[i]), series[i].name, ctx.today, series[i].full) : [])));
    },
  },
  topTen('tv'),
  genre(2),
  {
    key: SMART.person,
    personal: true,
    // Not a quiet row: it is asked for when it comes near, and with someone to name it nearly
    // always has titles, so its place is held while it loads rather than opening up under the eye.
    limit: ROW_LIMIT,
    min: 6,
    title: (ctx) => {
      const p = personToday(ctx);
      return p ? personTitle(p) : 'More with someone you keep watching';
    },
    detail: `${PERSONAL} · an actor, director or creator behind two or more titles you watched · another one each day`,
    plan: (ctx) => {
      const p = personToday(ctx);
      return p ? [personSource(p.id)] : null;
    },
    build: (ctx, data) => {
      const p = personToday(ctx);
      const credits = data[0] as PersonCredits | undefined;
      if (!p || !credits) return [];
      const why = personWhy(p);
      const mine = p.job === 'cast' ? credits.cast : uniqueCandidates([...credits.made, ...credits.cast]);
      // Their best-known work first, rating settling what is close; nothing under half the profile's floor (a person's list is short).
      const worth = mine.filter((c) => released(c, ctx.today) && clears(c, { votes: floorOf(ctx, c.kind).votes / 2, rating: floorOf(ctx, c.kind).rating - 0.3 }));
      const score = (c: Candidate) => Math.log10(c.votes + 10) * (steadyRating(c) - 4);
      return worth.sort((a, b) => score(b) - score(a) || a.id - b.id).map((c) => withWhy(c, why));
    },
  },
  because(3),
  {
    key: SMART.acclaimed,
    personal: true,
    // Wide cards, each with its rating under it: the rating is the point of the row, and the
    // lower half of Home gets a change from posters.
    shape: 'wide',
    limit: 16,
    min: MIN_ROW,
    title: (ctx) => {
      const g = acclaimedPick(ctx);
      return g ? `Critically acclaimed ${g.id === DOCUMENTARY ? 'documentaries' : `${laneWords({ genres: [g] })} ${g.kind === 'movie' ? 'movies' : 'shows'}`}` : 'Critically acclaimed in a genre you watch';
    },
    detail: `${PERSONAL} · the best rated of all time in a genre you watch`,
    plan: (ctx) => {
      const g = acclaimedPick(ctx);
      if (!g) return null;
      const lane = asLane(g);
      const base = { sort_by: 'vote_average.desc', 'vote_average.gte': g.kind === 'movie' ? '7.6' : '8', 'vote_count.gte': g.kind === 'movie' ? '2500' : '600', ...laneFilter(ctx, lane) };
      // One page: the twenty best rated are more than the row shows.
      return [discoverSource(g.kind, ctx.kids ? forKids(g.kind, base, [g.id]) : base, 1)];
    },
    build: (ctx, data) => {
      // The best rated lead, in an order that is partly the day's: the same forty classics do not open with the same five.
      const seed = seedOf(ctx, 'acclaimed');
      const score = (c: Candidate) => steadyRating(c) + 0.6 * hash01(`${seed}:${candidateKey(c)}`);
      return uniqueCandidates(lists(data).flat())
        .sort((a, b) => score(b) - score(a) || a.id - b.id)
        .map((c) => withWhy(c, `Rated ${c.rating.toFixed(1)} by ${c.votes.toLocaleString('en-US')} people`));
    },
  },
  genre(3),
  {
    key: SMART.hiddenGems,
    personal: true,
    limit: ROW_LIMIT,
    min: MIN_ROW,
    title: () => 'Hidden gems',
    detail: `${PERSONAL} · rated highly, seen by few, in the kinds of title you watch`,
    plan: (ctx) => {
      if (!ctx.taste?.genres.length) return null;
      const since = daysBefore(ctx.today, 20 * 365);
      // Out for a year at least: a new release has few votes because it is new, not because it was overlooked.
      const until = daysBefore(ctx.today, 365);
      // Two of the profile's lanes (a pair of genres each, both at once): titles in any one
      // genre are a list of everything, and two genres that merely top the profile's list may
      // never have been watched together.
      return gemLanes(ctx).map((lane) => {
        // Enough votes for the rating to mean something, few enough that it is not on every
        // list (films gather several times the votes shows do). Within that band the most voted
        // come first: sorted by rating, the band's top is whatever a few hundred fans rated 9.5.
        const band: Record<string, string> =
          lane.kind === 'movie'
            ? { 'vote_average.gte': '7.1', 'vote_count.gte': '300', 'vote_count.lte': '4000', 'primary_release_date.gte': since, 'primary_release_date.lte': until }
            : { 'vote_average.gte': '7.6', 'vote_count.gte': '80', 'vote_count.lte': '700', 'first_air_date.gte': since, 'first_air_date.lte': until };
        const params = { sort_by: 'vote_count.desc', ...band, ...laneFilter(ctx, lane) };
        return discoverSource(lane.kind, ctx.kids ? forKids(lane.kind, params, lane.genres.map((g) => g.id)) : params);
      });
    },
    build: (_ctx, data) => interleave(...lists(data).map(rankByRating)).map((c) => withWhy(c, `Rated ${c.rating.toFixed(1)}, and little seen`)),
  },
  servicesNew(),
  servicesPopular(),
  cross('tv'),
  cross('movie'),
];

const BY_KEY = new Map(RECIPES.map((r) => [r.key, r]));

/** The recipe behind a row key. The watchlist row has none: it reads the watchlist, not TMDB. */
export const recipeFor = (key: string): Recipe | undefined => BY_KEY.get(key);

export const WATCHLIST_ROW = {
  key: SMART.watchlist,
  title: 'From your watchlist',
  detail: 'Watchlist titles you have not started, newest first · appears with 8 or more',
  min: MIN_ROW,
  limit: 30,
};

/** Made from the history alone, like the watchlist row: it has no recipe and asks TMDB for nothing (rewatch.ts). */
export const REWATCH_ROW = {
  key: SMART.rewatch,
  title: 'Worth a rewatch',
  detail: 'Favourites and titles you watched more than once, finished a year ago or longer · appears with 6 or more',
  min: 6,
  limit: 20,
};

/** A row's heading and its line in Settings, for the profile as it is now. */
export function rowLabel(key: string, ctx: RecipeContext): { title: string; detail: string } {
  if (key === WATCHLIST_ROW.key) return { title: WATCHLIST_ROW.title, detail: WATCHLIST_ROW.detail };
  if (key === REWATCH_ROW.key) return { title: REWATCH_ROW.title, detail: REWATCH_ROW.detail };
  const r = BY_KEY.get(key);
  return r ? { title: r.title(ctx), detail: r.detail } : { title: key, detail: '' };
}

// ---------- A title page's "More like this" ----------

/**
 * Why a title recommended on another title's page also suits this profile, or nothing when it
 * is there only for being like that title. `picks` are today's top picks, by `kind:id`.
 */
export function relatedWhy(c: Pick<Candidate, 'kind' | 'id' | 'genres' | 'lang'>, taste: SavedTaste | null, picks: Set<string>): string | undefined {
  if (picks.has(candidateKey(c))) return 'Also one of your top picks today';
  const lane = taste?.lanes?.find((l) => l.kind === c.kind && l.genres.every((g) => c.genres.includes(g.id)) && (!l.anime || c.lang === 'ja'));
  return lane ? laneWhy(lane) : undefined;
}

// ---------- The banner ----------

/** The titles the banner rotates through. */
export const HERO_COUNT = 7;

/**
 * The banner's titles for the day, from what the rows already loaded: a new season of a show the
 * profile watches leads when there is one, then its top picks, new releases in its genres and
 * what is trending take turns. Every one needs a backdrop (the banner is one), and comes with
 * its reason. `seed` is the day's: the banner is the same all day and different tomorrow.
 */
export function heroLineup(parts: { seasons: Candidate[]; picks: Candidate[]; fresh: Candidate[]; trending: Candidate[] }, seed: string, count = HERO_COUNT): Candidate[] {
  const art = (l: Candidate[]) => l.filter((c) => !!c.backdrop);
  const day = (l: Candidate[], pool: number, salt: string) => dayOrder(art(l).slice(0, pool), `${seed}:${salt}`, candidateKey);
  const seasons = art(parts.seasons).slice(0, 2);
  // The picks in the day's order, then one for each watched title they come from before a
  // second for any: the banner is not five titles "because you watched" the same show.
  const byReason = new Map<string, Candidate[]>();
  for (const c of day(parts.picks, 12, 'picks')) byReason.set(c.why ?? '', [...(byReason.get(c.why ?? '') ?? []), c]);
  const picks = interleave(...byReason.values());
  const fresh = day(parts.fresh, 6, 'fresh');
  const trending = day(parts.trending, 6, 'trending');
  // Two picks for each of the others: the banner is the profile's first, the week's second.
  const turns = interleave(picks.slice(0, 1), fresh.slice(0, 1), picks.slice(1, 2), trending.slice(0, 1), picks.slice(2, 3), fresh.slice(1, 2), picks.slice(3, 4), trending.slice(1, 2), picks.slice(4));
  return uniqueCandidates([...seasons.slice(0, 1), ...turns.slice(0, 1), ...seasons.slice(1), ...turns.slice(1)]).slice(0, count);
}
