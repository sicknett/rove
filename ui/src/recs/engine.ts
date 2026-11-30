// The rows made from a profile's own history: what each one shows right now.
//
// One place works all of them out, because they depend on each other: a title goes to the first
// row that has it (rank.ts assignRows), so a row cannot be settled alone. The components only
// say which rows are near the screen and read their row from `board`.
//
// What is kept per profile (the `recs` document): the taste profile (seeds and genre leanings),
// today's "Because you watched" titles, the titles marked Not interested, and the TMDB numbers
// looked up for history titles that had none. TMDB's answers are kept apart (cache.ts).
//
// Everything here that holds TMDB's words is in one language, the one titles are asked for in
// (meta/tmdb `tmdbLanguage`): the sources carry it in their names (sources.ts), and the document
// says which language it was learned in and is worked out afresh when that is no longer the one
// in use. Nothing in one language is shown beside something in another.

import type { QueryClient } from '@tanstack/react-query';
import { create } from 'zustand';
import { isImdbId, titleKey, tmdbTitleNumber } from '../addons/ids';
import { pool } from '../lib/http';
import { docs } from '../lib/native';
import { watchRegion } from '../meta/region';
import { DEFAULT_TMDB_LANGUAGE, findByImdb, hasTmdb, tmdbLanguage } from '../meta/tmdb';
import { useHistory } from '../state/history';
import { useHomeLayout } from '../state/homeLayout';
import { tmdbKeyId } from '../state/keys';
import { activeProfile, profileDoc, useProfiles } from '../state/profiles';
import { settingsNow, useSettings } from '../state/settings';
import { canonicalNow, onIdMapChange, rememberMapping, tmdbFor } from '../tracking/idmap';
import { loadCache, peekCache, putCache } from './cache';
import { franchisesOf, genreLean, peopleAffinity, tasteLanes, tasteNorms, typicality, type FactEntry, type TitleFacts } from './profile';
import { assignRows, candidateKey, dayNumber, interleave, pickBecause, ROW_LIMIT, type Candidate, type RowFeed, type SeedRef } from './rank';
import { heroLineup, isoDay, LEAD_SERIES, recipeFor, SMART, TASTE_REV, type Recipe, type RecipeContext, type SavedSeed, type SavedTaste } from './recipes';
import { readServices } from './services';
import { fetchFacts, fetchSeriesOf, kidSafe, seedSource, type SeedBundle, type SourceSpec } from './sources';
import { buildTaste, genreAffinities, kindOf, knownTitles, refKey, STRONG_DEPTH, tasteSignals, topLanguages, typeOf, type Kind, type KnownTitles, type SeedGroups, type TasteSignal } from './taste';

const HOUR = 3600 * 1000;
/** The taste profile is worked out again after this long, or sooner when the seeds are different titles. */
export const TASTE_TTL = 6 * HOUR;
/** After a refresh that TMDB did not answer, Home waits this long before it asks again by itself. */
const RETRY_AFTER_FAILURE = 10 * 60 * 1000;
/** History titles without a TMDB number that are looked up per visit, newest first. Each is asked once, ever. */
export const LOOKUPS_PER_VISIT = 40;
const BECAUSE_ROWS = 3;
/**
 * Watched titles that are not seeds are asked about too, for their facts only (genres, film
 * series, people), so the profile counts the whole history. Each is asked once, ever: this many
 * when the first profile is made, then a few per visit until the history is covered.
 */
export const FACTS_FIRST = 20;
export const FACTS_PER_VISIT = 10;
/** The history's strongest titles get facts; past this many a title says too little to ask about. */
export const FACTS_TITLES = 70;
/** Facts kept per profile. Those of titles no longer in the history go first. */
const FACTS_KEPT = 240;
/** The rows the banner's titles are drawn from. */
const HERO_ROWS = [SMART.newSeasons, SMART.topPicks, SMART.newReleases, SMART.top10Movies, SMART.top10Shows];
/** With fewer titles than this the banner is left to the rows starred for it. */
const HERO_MIN = 3;
/**
 * Top picks' leading films are asked which film series they belong to, so the row does not open
 * on a sequel to something unseen: the first few films of the row, each asked once, ever, and no
 * more than a handful per visit.
 */
export const LEAD_FILMS = 8;
export const SERIES_LOOKUPS_PER_VISIT = 12;
/** What is remembered about which film belongs to which series. The oldest answers go first. */
const SERIES_KEPT = 300;

interface Hidden {
  at: number;
  name?: string;
}

export interface RecsDoc {
  version: 1;
  taste: SavedTaste | null;
  /** The day (rank.ts dayNumber) and its "Because you watched" titles, by row. */
  because: { day: number; picks: SeedRef[] } | null;
  /** Not interested, by TMDB title (`movie:603`). */
  hidden: Record<string, Hidden>;
  /** History key -> TMDB title (`tv:1396`) for history entries that carry no TMDB number; '' when TMDB has none. */
  tmdbOf: Record<string, string>;
  /** TMDB title (`movie:603`) -> what the taste profile keeps about a watched title (profile.ts). */
  facts: Record<string, TitleFacts>;
  /**
   * The banner's titles for a day, chosen once: the banner is the same on every look that day,
   * and is there at once after a restart. `keeps` are the ones shown although the profile has
   * them (a watched show with a new season).
   */
  hero: { day: number; items: Candidate[]; keeps: string[] } | null;
  /** The language the names in here are in (the taste profile, the facts, the banner's titles). Absent in a document from before there was a choice: English. */
  lang?: string;
  /** TMDB film (`movie:603`) -> the film series it is part of (TMDB's collection number), 0 for none. Numbers only: the same in every language. */
  partOf: Record<string, number>;
}

const emptyDoc = (): RecsDoc => ({ version: 1, taste: null, because: null, hidden: {}, tmdbOf: {}, facts: {}, hero: null, lang: tmdbLanguage(), partOf: {} });

/** A saved document with anything missing or malformed replaced by empty. */
function readDoc(v: unknown): RecsDoc {
  const d = v as Partial<RecsDoc> | null;
  if (!d || typeof d !== 'object') return emptyDoc();
  const obj = <T>(x: unknown): Record<string, T> => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, T>) : {});
  // A profile saved before lanes, people and film series were part of it is worked out afresh.
  const whole = !!d.taste && Array.isArray(d.taste.seeds) && Array.isArray(d.taste.genres) && typeof d.taste.at === 'number' && Array.isArray(d.taste.lanes);
  const taste = whole ? { ...d.taste!, languages: Array.isArray(d.taste!.languages) ? d.taste!.languages : [] } : null;
  const because = taste && d.because && typeof d.because.day === 'number' && Array.isArray(d.because.picks) ? d.because : null;
  const hero = d.hero && typeof d.hero.day === 'number' && Array.isArray(d.hero.items) ? { day: d.hero.day, items: d.hero.items, keeps: Array.isArray(d.hero.keeps) ? d.hero.keeps : [] } : null;
  return { version: 1, taste, because, hidden: obj(d.hidden), tmdbOf: obj(d.tmdbOf), facts: obj(d.facts), hero, lang: typeof d.lang === 'string' ? d.lang : DEFAULT_TMDB_LANGUAGE, partOf: obj(d.partOf) };
}

export interface BoardRow {
  /**
   * `pending`: loading, or waiting for the rows above it. `none`: the row has nothing to show
   * (its recipe does not apply, or it found too few titles). `error`: TMDB did not answer.
   */
  status: 'pending' | 'none' | 'error' | 'ready';
  items: Candidate[];
}

const NO_ROW: BoardRow = { status: 'none', items: [] };
const PENDING: BoardRow = { status: 'pending', items: [] };

interface RecsState {
  /** The profile everything here belongs to; null until its document has been read. */
  profileId: string | null;
  doc: RecsDoc;
  /** `loading` only while there is no profile to show yet: a later refresh keeps the rows that are there. */
  tasteStatus: 'idle' | 'loading' | 'failed';
  /** Row key -> what the row shows on Home. */
  board: Record<string, BoardRow>;
  /** Row key -> the row's whole list, for "See all" (only for rows that were opened). */
  full: Record<string, BoardRow>;
  /** The banner's titles for today, each with its reason; empty when there is nothing personal to feature. */
  hero: Candidate[];
  /** The banner features the profile's own picks (or no longer does): what it needs is loaded with the rows. */
  wantHero: (on: boolean) => void;
  load: (profileId: string) => Promise<void>;
  /** The query client the sources are fetched through (its cache is what makes a second visit free). */
  bind: (client: QueryClient) => void;
  /** A row came near the screen, or left Home. */
  setNear: (key: string, near: boolean) => void;
  /** "See all" for a row was opened, or closed. */
  setOpen: (key: string, open: boolean) => void;
  /** Home is on show: refresh what is due. Asks for nothing that is still fresh. */
  visit: () => void;
  retry: (key: string) => void;
  /** Not interested: the title leaves every row, now and from then on. */
  hide: (c: Pick<Candidate, 'kind' | 'id' | 'name'>) => void;
  unhide: (key: string) => void;
  clearHidden: () => void;
}

// ---------- What is not shown to components ----------

interface SourceState {
  status: 'loading' | 'ok' | 'error';
  data?: unknown;
  /** When `data` was fetched. */
  at?: number;
  failedAt?: number;
}

let client: QueryClient | null = null;
const sources = new Map<string, SourceState>();
const inflight = new Map<string, Promise<unknown>>();
const near = new Set<string>();
const open = new Set<string>();
/** The rows switched on in Home layout, top to bottom. */
let order: string[] = [];
let known: KnownTitles = { keys: new Set(), tmdb: new Set(), unnumbered: [] };
/** TMDB titles the lookups matched to history titles that carry no number. */
let looked = new Set<string>();
let refreshing: Promise<void> | null = null;
let lookingUp = false;
let learning = false;
let learningSeries = false;
let seriesFailedAt = 0;
/** Film series lookups left for this visit. */
let seriesBudget = SERIES_LOOKUPS_PER_VISIT;
let heroWanted = false;
let heroWants = 0;
let tasteFailedAt = 0;
let lookupFailedAt = 0;
let factsFailedAt = 0;
let queued = false;
let subscribed = false;
let loadSeq = 0;
let lastVisit = 0;
/** Calls to `visit` closer together than this are the same look at Home. */
const VISIT_GAP = 1500;

const current = (profileId: string | null) => !!profileId && useRecs.getState().profileId === profileId && useProfiles.getState().activeId === profileId;

function save() {
  const { profileId, doc } = useRecs.getState();
  if (!profileId) return;
  docs.write(profileDoc('recs', profileId), doc).catch((e) => console.error('recommendations: not saved', e));
}

function setDoc(patch: Partial<RecsDoc>) {
  useRecs.setState({ doc: { ...useRecs.getState().doc, ...patch } });
  save();
}

/** The films marked watched, by TMDB number: what "you watched 2 of the 3" is counted from. */
let watchedFilms = new Set<number>();
const watchedFilm = (id: number) => watchedFilms.has(id);

/** The film series Top picks reads: those its leading films were found to belong to, the latest found first. */
function leadSeries(partOf: Record<string, number>): number[] {
  const out: number[] = [];
  for (const id of Object.values(partOf).reverse()) if (id > 0 && !out.includes(id) && out.length < LEAD_SERIES) out.push(id);
  return out;
}

export function recipeContext(): RecipeContext {
  const { doc } = useRecs.getState();
  const { partOf } = doc;
  return {
    taste: doc.taste,
    because: doc.because?.picks ?? [],
    kids: !!activeProfile()?.kids,
    today: isoDay(Date.now()),
    profile: useRecs.getState().profileId ?? undefined,
    watchedFilm,
    // The services the person has and the country they are looked up in (the one "where to watch" uses everywhere).
    services: readServices(settingsNow().homeRows.services),
    region: watchRegion(),
    seriesOf: (id) => partOf[refKey('movie', id)],
    leadSeries: leadSeries(partOf),
  };
}

function rebuildKnown() {
  const h = useHistory.getState();
  known = knownTitles(h);
  const { tmdbOf } = useRecs.getState().doc;
  looked = new Set(known.unnumbered.map((u) => tmdbOf[u.key]).filter((ref): ref is string => !!ref));
  watchedFilms = new Set();
  for (const w of Object.values(h.watched)) {
    if (w.type !== 'movie') continue;
    const id = w.tmdbId ?? tmdbTitleNumber(w.metaId) ?? parseRef(tmdbOf[titleKey(w.metaId, 'movie')])?.id;
    if (id) watchedFilms.add(id);
  }
}

function rebuildOrder() {
  order = [...useHomeLayout.getState().items]
    .filter((i) => i.enabled && !!recipeFor(i.key))
    .sort((a, b) => a.order - b.order)
    .map((i) => i.key);
}

/** Whether the profile has the title already: seen, started or on its watchlist. */
function has(c: Pick<Candidate, 'kind' | 'id'>): boolean {
  const key = candidateKey(c);
  if (known.tmdb.has(key) || looked.has(key)) return true;
  // A history entry under the IMDb id, for a title whose mapping the id map has learned.
  const type = typeOf(c.kind);
  return known.keys.has(titleKey(canonicalNow(`tmdb:${c.id}`, type), type));
}

/**
 * Whether a title may be shown: not seen, started, listed or dismissed, and fit for the profile.
 * `keepsKnown` is for a row about titles the profile has (a show of its own with a new season).
 */
function shows(c: Candidate, hidden: Record<string, Hidden>, kids: boolean, keepsKnown = false): boolean {
  if (hidden[candidateKey(c)] || (!keepsKnown && has(c))) return false;
  return !kids || kidSafe(c);
}

/**
 * The rows that have to be loaded: every row near the screen, every row above the lowest of
 * them (the rows above choose their titles first), and the charts and the rows that claim their
 * titles, wherever they are, as soon as any other row is wanted (what they show is kept out of
 * the other rows).
 */
function neededRows(): string[] {
  let lowest = -1;
  order.forEach((key, i) => {
    if (near.has(key) && !recipeFor(key)?.chart) lowest = i;
  });
  const first = (key: string) => !!recipeFor(key)?.chart || !!recipeFor(key)?.claims;
  return order.filter((key, i) => near.has(key) || i < lowest || (lowest >= 0 && first(key)));
}

const sameRow = (a: BoardRow | undefined, b: BoardRow) => !!a && a.status === b.status && a.items.length === b.items.length && a.items.every((c, i) => c === b.items[i] || (c.id === b.items[i].id && c.kind === b.items[i].kind && c.why === b.items[i].why));

/** The first taste profile is on its way, and this recipe is made from it: nothing to show or ask for yet. */
const awaitsTaste = (recipe: Recipe, ctx: RecipeContext, tasteLoading: boolean) => tasteLoading && !ctx.taste && (recipe.personal || !!recipe.usesTaste);

/** A recipe's list from what has loaded: `pending` while anything it needs is still on its way. */
function feedOf(key: string, ctx: RecipeContext, wide: boolean, tasteLoading: boolean, hidden: Record<string, Hidden>): Candidate[] | 'pending' | 'none' | 'error' {
  const recipe = recipeFor(key);
  if (!recipe) return 'none';
  if (awaitsTaste(recipe, ctx, tasteLoading)) return 'pending';
  const specs = recipe.plan(ctx, wide);
  if (!specs) return 'none';
  const states = specs.map((s) => sources.get(s.key));
  if (states.some((s) => !s || (s.status === 'loading' && s.data === undefined))) return 'pending';
  if (states.length && states.every((s) => s!.status === 'error')) return 'error';
  return recipe.build(ctx, states.map((s) => s!.data), wide).filter((c) => shows(c, hidden, ctx.kids, recipe.keepsKnown));
}

/**
 * While answers are on their way the board is not published with each one: a row made of
 * several answers (Top picks reads every seed) would rearrange itself once per answer, a
 * handful of times in a tenth of a second, and every row under it would follow. It is published
 * when all that was asked for has answered, or after this long at the latest (then again when
 * the rest is in), so a slow connection still shows what it has.
 */
const HOLD_MS = 1500;
let heldSince = 0;
let holdTimer: ReturnType<typeof setTimeout> | undefined;
/** Something that feeds the rows is being fetched. */
const settling = () => inflight.size > 0 || !!refreshing;

/**
 * Works the board out and publishes it. `now` is for a change the person made (a title
 * dismissed, a profile opened): that is shown at once, whatever is still loading.
 */
function recompute(now = false) {
  queued = false;
  const state = useRecs.getState();
  if (!state.profileId) return;
  const busy = settling();
  if (busy && !now) {
    const t = Date.now();
    if (!heldSince) heldSince = t;
    const left = HOLD_MS - (t - heldSince);
    if (left > 0) {
      holdTimer ??= setTimeout(() => {
        holdTimer = undefined;
        recompute();
      }, left);
      return;
    }
  }
  heldSince = busy ? Date.now() : 0;
  if (!busy && holdTimer !== undefined) {
    clearTimeout(holdTimer);
    holdTimer = undefined;
  }
  const ctx = recipeContext();
  const tasteLoading = state.tasteStatus === 'loading';
  const hidden = state.doc.hidden;
  const feeds: RowFeed[] = order.map((key) => {
    const recipe = recipeFor(key)!;
    return { key, items: feedOf(key, ctx, false, tasteLoading, hidden), limit: limitOf(recipe), min: recipe.min, chart: recipe.chart, claims: recipe.claims };
  });
  const assigned = assignRows(feeds);
  const board: Record<string, BoardRow> = {};
  let changed = Object.keys(state.board).length !== order.length;
  for (const key of order) {
    const r = assigned.get(key)!;
    let row: BoardRow = r.status === 'ready' ? { status: 'ready', items: r.items } : r.status === 'none' ? NO_ROW : r.status === 'pending' ? PENDING : { status: 'error', items: [] };
    // A row that shows titles keeps them while its new ones load (other seeds after a new
    // title was watched, a new day's page): it does not fall back to placeholders in between.
    if (busy && row.status === 'pending' && state.board[key]?.status === 'ready') row = state.board[key];
    // The same row object while it shows the same titles: its cards do not render again.
    board[key] = sameRow(state.board[key], row) ? state.board[key] : row;
    if (board[key] !== state.board[key]) changed = true;
  }
  const full: Record<string, BoardRow> = {};
  let fullChanged = Object.keys(state.full).length !== open.size;
  for (const key of open) {
    const items = feedOf(key, ctx, true, tasteLoading, hidden);
    const row: BoardRow = Array.isArray(items) ? { status: 'ready', items } : items === 'none' ? NO_ROW : items === 'pending' ? PENDING : { status: 'error', items: [] };
    full[key] = sameRow(state.full[key], row) ? state.full[key] : row;
    if (full[key] !== state.full[key]) fullChanged = true;
  }
  if (changed || fullChanged) useRecs.setState({ board: changed ? board : state.board, full: fullChanged ? full : state.full });
  updateHero(ctx, tasteLoading, hidden, !busy);
  if (!busy) void learnSeries();
}

/**
 * Asks, for the films that lead Top picks and have not been asked about, which film series each
 * belongs to. What is learned is kept for good; the row is then worked out again with the series'
 * films in their order (recipes.ts topPickBlend), which may bring other films to the front: they
 * are asked about in turn, within the visit's allowance.
 */
async function learnSeries() {
  const profileId = useRecs.getState().profileId;
  if (learningSeries || seriesBudget <= 0 || !profileId || !hasTmdb()) return;
  if (seriesFailedAt && Date.now() - seriesFailedAt < RETRY_AFTER_FAILURE) return;
  const row = useRecs.getState().board[SMART.topPicks];
  if (row?.status !== 'ready') return;
  const known = useRecs.getState().doc.partOf;
  const todo = row.items
    .filter((c) => c.kind === 'movie')
    .slice(0, LEAD_FILMS)
    .filter((c) => !(candidateKey(c) in known))
    .slice(0, seriesBudget);
  if (!todo.length) return;
  learningSeries = true;
  seriesBudget -= todo.length;
  try {
    const got = await pool(todo, 4, async (c) => ({ c, series: await fetchSeriesOf(c.id).catch(() => undefined) }));
    if (!current(profileId)) return;
    if (got.some((g) => g.series === undefined)) seriesFailedAt = Date.now();
    const learned = got.filter((g): g is { c: Candidate; series: number } => g.series !== undefined);
    if (!learned.length) return;
    const all = [...Object.entries(useRecs.getState().doc.partOf), ...learned.map((g): [string, number] => [candidateKey(g.c), g.series])];
    setDoc({ partOf: Object.fromEntries(all.slice(-SERIES_KEPT)) });
  } finally {
    learningSeries = false;
  }
  // A series was found: its films are asked for, and the row follows. None was: nothing changes.
  plan();
}

const sameTitles = (a: Candidate[], b: Candidate[]) => a.length === b.length && a.every((c, i) => c.id === b[i].id && c.kind === b[i].kind);

/**
 * The banner's titles. Today's are chosen once, when the rows they are drawn from have loaded,
 * and kept for the day; until then yesterday's stay on show, so the banner never stands empty
 * and changes once at most. A title watched or dismissed since leaves it. `mayChoose` is off
 * while answers are still on their way: the day's titles are not chosen from yesterday's lists.
 */
function updateHero(ctx: RecipeContext, tasteLoading: boolean, hidden: Record<string, Hidden>, mayChoose: boolean) {
  const state = useRecs.getState();
  const show = (items: Candidate[]) => {
    if (!sameTitles(state.hero, items)) useRecs.setState({ hero: items });
  };
  if (!heroWanted) return show([]);
  const saved = state.doc.hero;
  const day = dayNumber(Date.now());
  const still = saved ? saved.items.filter((c) => shows(c, hidden, ctx.kids, saved.keeps.includes(candidateKey(c)))) : [];
  if (saved?.day === day) return show(still.length >= HERO_MIN ? still : []);
  const feeds = HERO_ROWS.map((key) => feedOf(key, ctx, false, tasteLoading, hidden));
  if (!mayChoose || feeds.some((f) => f === 'pending')) return show(still.length >= HERO_MIN ? still : []);
  const [seasons, picks, fresh, films, series] = feeds.map((f) => (Array.isArray(f) ? f : []));
  // Without a pick of the profile's own there is nothing personal to feature: the banner follows the rows.
  if (!picks.length && !seasons.length) return show([]);
  // Of the week's charts, only what is in genres the profile watches.
  const lean = genreLean(ctx.taste?.genres ?? []);
  const trending = interleave(films, series).filter((c) => lean(c) >= 0.5);
  const items = heroLineup({ seasons, picks, fresh, trending }, `${ctx.profile ?? ''}:${ctx.today}`);
  if (items.length < HERO_MIN) return show([]);
  const keeps = seasons.map(candidateKey).filter((key) => items.some((c) => candidateKey(c) === key));
  setDoc({ hero: { day, items, keeps } });
  show(items);
}

/** Many things change at once (25 answers, 40 learned ids): the board is worked out once for all of them. */
function queueRecompute() {
  if (queued) return;
  queued = true;
  queueMicrotask(recompute);
}

/**
 * A source's answer: the one already here while it is fresh, else fetched. A fetch goes through
 * the query client (which holds it for its stale time) and lands in the saved cache. An answer
 * that could not be refreshed stays on show.
 */
function ensureSource<T>(spec: SourceSpec<T>): Promise<T> {
  const running = inflight.get(spec.key);
  if (running) return running as Promise<T>;
  const now = Date.now();
  let state = sources.get(spec.key);
  if (!state) {
    const saved = peekCache(spec.key);
    state = saved && (!spec.valid || spec.valid(saved.value)) ? { status: 'ok', data: saved.value, at: saved.at } : { status: 'loading' };
    sources.set(spec.key, state);
  }
  const fresh = state.status === 'ok' && state.at !== undefined && now >= state.at && now - state.at < spec.ttlMs;
  if (fresh) return Promise.resolve(state.data as T);
  // It has an answer, the refresh of it just failed: not again on every look at Home.
  if (state.data !== undefined && state.failedAt && now - state.failedAt < RETRY_AFTER_FAILURE) return Promise.resolve(state.data as T);
  if (state.status === 'error') sources.set(spec.key, { status: 'loading' });
  const fetched = client ? client.fetchQuery({ queryKey: ['recs', spec.key, tmdbKeyId()], queryFn: spec.fetch, staleTime: spec.ttlMs, gcTime: 24 * HOUR }) : spec.fetch();
  const p = fetched
    .then((data) => {
      sources.set(spec.key, { status: 'ok', data, at: Date.now() });
      putCache(spec.key, data);
      return data;
    })
    .catch((e) => {
      const prev = sources.get(spec.key);
      sources.set(spec.key, prev?.data !== undefined ? { ...prev, status: 'ok', failedAt: Date.now() } : { status: 'error', failedAt: Date.now() });
      throw e;
    })
    .finally(() => {
      inflight.delete(spec.key);
      queueRecompute();
    });
  inflight.set(spec.key, p);
  return p;
}

/** Asks for what the rows near the screen (and the lists that are open) need. */
function plan() {
  if (!useRecs.getState().profileId || !hasTmdb()) return;
  const ctx = recipeContext();
  const tasteLoading = useRecs.getState().tasteStatus === 'loading';
  const wanted: SourceSpec[] = [];
  const want = (key: string, wide: boolean) => {
    const recipe = recipeFor(key);
    if (recipe && !awaitsTaste(recipe, ctx, tasteLoading)) wanted.push(...(recipe.plan(ctx, wide) ?? []));
  };
  for (const key of neededRows()) want(key, false);
  for (const key of open) want(key, true);
  // The banner's titles for today are not chosen yet: what they are drawn from is asked for now
  // (the same sources the rows read, so nothing is asked twice).
  if (heroWanted && useRecs.getState().doc.hero?.day !== dayNumber(Date.now())) for (const key of HERO_ROWS) want(key, false);
  for (const spec of wanted) void ensureSource(spec).catch(() => undefined);
  queueRecompute();
}

const parseRef = (ref: string | undefined): { kind: Kind; id: number } | null => {
  const m = /^(movie|tv):(\d+)$/.exec(ref ?? '');
  return m ? { kind: m[1] as Kind, id: Number(m[2]) } : null;
};

/**
 * The TMDB title for a history title: a ref, null when TMDB has none, undefined when it could
 * not be asked. Whatever is found is also told to the id map, so cards and history line up.
 */
async function lookUp(metaId: string, type: 'movie' | 'series'): Promise<{ kind: Kind; id: number } | null | undefined> {
  // The id map first: it may know already, and it asks PublicMetaDB for ids TMDB cannot look up.
  const mapped = await tmdbFor(metaId, type).catch(() => null);
  if (mapped) return mapped;
  if (!isImdbId(metaId)) return undefined;
  try {
    // The id map does not say whether it found nothing or could not ask. This does (and is answered from memory if the map just asked).
    const found = await findByImdb(metaId);
    if (found) rememberMapping(metaId, found);
    return found;
  } catch {
    return undefined;
  }
}

/**
 * History titles that carry no TMDB number are looked up, so a recommendation can be recognised
 * as already watched. Newest first, a bounded number per visit, each remembered for good.
 */
async function lookUpUnnumbered() {
  const profileId = useRecs.getState().profileId;
  if (lookingUp || !profileId || !hasTmdb()) return;
  if (lookupFailedAt && Date.now() - lookupFailedAt < RETRY_AFTER_FAILURE) return;
  const asked = useRecs.getState().doc.tmdbOf;
  const todo = known.unnumbered.filter((u) => isImdbId(u.metaId) && !(u.key in asked)).slice(0, LOOKUPS_PER_VISIT);
  if (!todo.length) return;
  lookingUp = true;
  try {
    const found = await pool(todo, 4, async (u) => ({ u, ref: await lookUp(u.metaId, u.type) }));
    if (!current(profileId)) return;
    const learned: Record<string, string> = {};
    for (const { u, ref } of found) if (ref !== undefined) learned[u.key] = ref ? refKey(ref.kind, ref.id) : '';
    if (found.some((f) => f.ref === undefined)) lookupFailedAt = Date.now();
    if (!Object.keys(learned).length) return;
    setDoc({ tmdbOf: { ...useRecs.getState().doc.tmdbOf, ...learned } });
    rebuildKnown();
    queueRecompute();
  } finally {
    lookingUp = false;
  }
}

/** Today's "Because you watched" titles: chosen once a day, then only added to. */
function ensureBecause(now = Date.now()) {
  const { doc } = useRecs.getState();
  if (!doc.taste) return;
  const day = dayNumber(now);
  const kept = doc.because?.day === day ? doc.because.picks : [];
  const picks = pickBecause(
    doc.taste.seeds.filter((s) => !!s.name),
    day,
    BECAUSE_ROWS,
    kept,
  );
  if (doc.because?.day === day && picks.length === kept.length) return;
  setDoc({ because: { day, picks } });
}

/**
 * Works the taste profile out again when it is due: none saved yet, older than its lifetime, or
 * the history's strongest titles are no longer the ones it was made from. One request per seed
 * (answered from the cache for seeds that were there before).
 */
/** A history title's TMDB title, where the history carries its number or a lookup found it. */
function refOf(s: Pick<TasteSignal, 'key' | 'type' | 'tmdbId'>): { kind: Kind; id: number } | null {
  if (s.tmdbId) return { kind: kindOf(s.type), id: s.tmdbId };
  return parseRef(useRecs.getState().doc.tmdbOf[s.key]);
}

const factsOfSignal = (s: TasteSignal): TitleFacts | undefined => {
  const ref = refOf(s);
  return ref ? useRecs.getState().doc.facts[refKey(ref.kind, ref.id)] : undefined;
};

/**
 * Which history titles are alike, once their facts are known: the films of one series, and the
 * titles of one sort (nearly the same genres). The seeds are chosen to differ (taste.ts buildTaste).
 */
const SEED_GROUPS: SeedGroups = {
  series: (s) => {
    const series = factsOfSignal(s)?.collection;
    return series ? `collection:${series.id}` : undefined;
  },
  genres: (s) => factsOfSignal(s)?.genres.map((g) => g.id),
};

/** The history's titles whose facts are known, each with how much it counts. */
function factEntries(signals: TasteSignal[]): FactEntry[] {
  const { facts } = useRecs.getState().doc;
  const out: FactEntry[] = [];
  for (const s of signals) {
    const ref = refOf(s);
    const f = ref ? facts[refKey(ref.kind, ref.id)] : undefined;
    if (ref && f) out.push({ kind: ref.kind, id: ref.id, name: f.name ?? s.name, weight: s.weight, at: s.at, facts: f, depth: s.depth });
  }
  return out;
}

/**
 * How much each of the history's titles counts as taste (profile.ts `typicality`): a one-off
 * that has no company in the history counts for a fraction of its weight wherever the profile is
 * added up, and where the seeds are blended.
 */
const fitOf = (signals: TasteSignal[]) => typicality(factEntries(signals));

/** The same titles, each weighed by how much it counts as taste. */
const fitted = (entries: FactEntry[], fit: Map<string, number>): FactEntry[] => entries.map((e) => ({ ...e, weight: e.weight * (fit.get(refKey(e.kind, e.id)) ?? 1) }));

/**
 * What the history says beyond its seeds, from every title whose facts are known: the genres and
 * languages (watchlist titles count a little), and from what was really watched the lanes, the
 * people, the film series and what the titles are like.
 */
function profileParts(signals: TasteSignal[], fit = fitOf(signals)): Pick<SavedTaste, 'genres' | 'languages' | 'lanes' | 'people' | 'franchises' | 'norms'> {
  const all = fitted(factEntries(signals), fit);
  const watched = fitted(factEntries(signals.filter((s) => s.watched && s.depth >= STRONG_DEPTH)), fit);
  const lanes = tasteLanes(watched);
  // A lane's own language is one the profile watches, however small its share of everything (anime, for most who watch it).
  const languages = [...new Set([...topLanguages(all.map((e) => ({ weight: e.weight, language: e.facts.language }))), ...lanes.map((l) => l.language).filter((l): l is string => !!l)])];
  const norms: SavedTaste['norms'] = {};
  for (const kind of ['movie', 'tv'] as const) {
    const n = tasteNorms(watched, kind);
    if (n) norms[kind] = n;
  }
  return { genres: genreAffinities(all.map((e) => ({ kind: e.kind, weight: e.weight, genres: e.facts.genres }))), languages, lanes, people: peopleAffinity(watched), franchises: franchisesOf(watched), norms };
}

/** Keeps what was learned about titles. Over the limit, facts of titles the history no longer has go first. */
function rememberFacts(learned: Record<string, TitleFacts>, tmdbOf: Record<string, string> = {}) {
  if (!Object.keys(learned).length && !Object.keys(tmdbOf).length) return;
  const { doc } = useRecs.getState();
  let facts = { ...doc.facts, ...learned };
  if (Object.keys(facts).length > FACTS_KEPT) {
    const mine = new Set([...known.tmdb, ...looked]);
    facts = Object.fromEntries(Object.entries(facts).filter(([key]) => mine.has(key) || key in learned));
  }
  setDoc({ facts, tmdbOf: { ...doc.tmdbOf, ...tmdbOf } });
}

/** The watched titles whose facts are still to be asked for, strongest first. */
function withoutFacts(limit: number): { kind: Kind; id: number }[] {
  const history = useHistory.getState();
  if (!history.loaded || limit <= 0) return [];
  const { facts } = useRecs.getState().doc;
  const out: { kind: Kind; id: number }[] = [];
  for (const s of tasteSignals(history, Date.now()).filter((x) => x.watched && x.depth >= STRONG_DEPTH).slice(0, FACTS_TITLES)) {
    if (out.length >= limit) break;
    const ref = refOf(s);
    if (ref && !(refKey(ref.kind, ref.id) in facts)) out.push(ref);
  }
  return out;
}

/** Asks for the facts of up to `limit` watched titles that have none yet, and keeps them. True when any were learned. */
async function fetchMissingFacts(profileId: string, limit: number): Promise<boolean> {
  const todo = withoutFacts(limit);
  if (!todo.length) return false;
  const got = await pool(todo, 4, async (ref) => ({ ref, facts: await fetchFacts(ref.kind, ref.id).catch(() => undefined) }));
  if (!current(profileId)) return false;
  if (got.some((g) => !g.facts)) factsFailedAt = Date.now();
  const learned: Record<string, TitleFacts> = {};
  for (const g of got) if (g.facts) learned[refKey(g.ref.kind, g.ref.id)] = g.facts;
  rememberFacts(learned);
  return Object.keys(learned).length > 0;
}

/**
 * A few more of the history's titles are asked about on each visit, until all have facts. What
 * is learned is kept, and joins the profile the next time it is worked out: the rows on screen
 * are not rearranged under the person looking at them.
 */
async function learnFacts() {
  const profileId = useRecs.getState().profileId;
  if (learning || refreshing || !profileId || !hasTmdb() || !useRecs.getState().doc.taste) return;
  if (factsFailedAt && Date.now() - factsFailedAt < RETRY_AFTER_FAILURE) return;
  learning = true;
  try {
    await fetchMissingFacts(profileId, FACTS_PER_VISIT);
  } finally {
    learning = false;
  }
}

/** How many of the history's titles the saved profile was worked out from. More are known now: it is worked out again. */
const factCount = () => Object.keys(useRecs.getState().doc.facts).length;

function refreshTaste(): Promise<void> {
  if (refreshing) return refreshing;
  const profileId = useRecs.getState().profileId;
  const history = useHistory.getState();
  if (!profileId || !history.loaded || !hasTmdb()) return Promise.resolve();
  const now = Date.now();
  let base = buildTaste(history, now, SEED_GROUPS);
  const saved = useRecs.getState().doc.taste;
  if (![...base.seeds.movies, ...base.seeds.shows].length) {
    // Nothing to go on (any more): no personal rows.
    if (saved) setDoc({ taste: null, because: null });
    if (useRecs.getState().tasteStatus !== 'idle') useRecs.setState({ tasteStatus: 'idle' });
    queueRecompute();
    return Promise.resolve();
  }
  // A clock set back makes the saved profile look newer than now: that counts as old.
  // One made by an earlier build lacks what this one reads from it: it stays on show, and is worked out again now.
  const fresh = !!saved && now >= saved.at && now - saved.at < TASTE_TTL && saved.fingerprint === base.fingerprint && saved.rev === TASTE_REV;
  if (fresh) return Promise.resolve();
  if (tasteFailedAt && now - tasteFailedAt < RETRY_AFTER_FAILURE) return Promise.resolve();
  if (!saved) useRecs.setState({ tasteStatus: 'loading' });

  refreshing = (async () => {
    type Answer = { s: TasteSignal; ref: { kind: Kind; id: number }; bundle: SeedBundle | null };
    let answered: Answer[] = [];
    // The seeds are asked about; what comes back says which of them are films of one series,
    // and then the seeds are other titles (a series gets one). Twice over at most: the second
    // round's seeds are nearly always the last.
    for (let round = 0; round < 3; round++) {
      const numbered = await pool([...base.seeds.movies, ...base.seeds.shows], 4, async (s: TasteSignal) => ({ s, ref: refOf(s) ?? (await lookUp(s.metaId, s.type)) ?? null }));
      const withRef = numbered.filter((x): x is { s: TasteSignal; ref: { kind: Kind; id: number } } => !!x.ref);
      let failed = 0;
      answered = await pool(withRef, 4, async ({ s, ref }) => {
        const bundle = await ensureSource(seedSource(ref.kind, ref.id)).catch(() => (failed++, null));
        return { s, ref, bundle: bundle as SeedBundle | null };
      });
      if (!current(profileId)) return;
      if (withRef.length > 0 && failed === withRef.length) {
        // TMDB did not answer at all: what was saved stays, and Home asks again later.
        tasteFailedAt = Date.now();
        useRecs.setState({ tasteStatus: saved ? 'idle' : 'failed' });
        return;
      }
      const learned: Record<string, TitleFacts> = {};
      for (const a of answered) if (a.bundle?.facts) learned[refKey(a.ref.kind, a.ref.id)] = a.bundle.facts;
      // A seed whose number had to be looked up: remembered, so its facts are found by its history key.
      const numbers: Record<string, string> = {};
      for (const { s, ref } of withRef) if (!s.tmdbId && !useRecs.getState().doc.tmdbOf[s.key]) numbers[s.key] = refKey(ref.kind, ref.id);
      rememberFacts(learned, numbers);
      const next = buildTaste(history, now, SEED_GROUPS);
      if (next.fingerprint === base.fingerprint || round === 2) break;
      base = next;
    }
    // The first profile is made from as much of the history as a moment's asking covers.
    if (!saved) await fetchMissingFacts(profileId, FACTS_FIRST);
    if (!current(profileId)) return;
    const fit = fitOf(base.signals);
    const seeds: SavedSeed[] = answered.map(({ s, ref, bundle }) => ({
      key: s.key,
      kind: ref.kind,
      id: ref.id,
      name: s.name ?? bundle?.name,
      weight: s.weight,
      depth: s.depth,
      at: s.at,
      watched: s.watched,
      ...(s.season ? { season: s.season } : {}),
      fit: fit.get(refKey(ref.kind, ref.id)) ?? 1,
      ...(bundle?.genres.length ? { genres: bundle.genres.map((g) => g.id) } : {}),
      ...(bundle?.keywords?.length ? { keywords: bundle.keywords } : {}),
    }));
    tasteFailedAt = 0;
    useRecs.setState({ tasteStatus: 'idle' });
    setDoc({ taste: { rev: TASTE_REV, lang: tmdbLanguage(), at: Date.now(), fingerprint: base.fingerprint, seeds, ...profileParts(base.signals, fit), known: factCount() } });
    ensureBecause();
  })()
    .catch((e) => {
      console.error('recommendations: taste profile not refreshed', e);
      tasteFailedAt = Date.now();
      if (current(profileId)) useRecs.setState({ tasteStatus: useRecs.getState().doc.taste ? 'idle' : 'failed' });
    })
    .finally(() => {
      refreshing = null;
      // Whatever came of it, the rows that waited for the profile are asked for now.
      plan();
    });
  return refreshing;
}

/** History, the Home layout and the id map all change what the rows show. Listened to once. */
function subscribe() {
  if (subscribed) return;
  subscribed = true;
  useHistory.subscribe((s, prev) => {
    // Positions are saved every few seconds while something plays. Only a title coming or going matters here.
    if (s.watched === prev.watched && s.library === prev.library && (s.progress === prev.progress || Object.keys(s.progress).length === Object.keys(prev.progress).length)) return;
    rebuildKnown();
    queueRecompute();
  });
  useHomeLayout.subscribe((s, prev) => {
    // The row length is the person's own change: the rows follow it at once.
    if (s.rowLength !== prev.rowLength && s.items === prev.items) return recompute(true);
    if (s.items === prev.items) return;
    rebuildOrder();
    plan();
  });
  onIdMapChange(queueRecompute);
  useSettings.subscribe((s, prev) => {
    // Another language for titles: what was learned in the old one is put aside.
    if (s.settings.metadata.language !== prev.settings.metadata.language) return relanguage();
    // Other services: the rows about them are asked for again, and follow at once.
    if (s.settings.homeRows.services !== prev.settings.homeRows.services) {
      plan();
      recompute(true);
    }
  });
}

/**
 * The language titles are asked for in is no longer the one this profile's recommendations were
 * learned in. Everything that holds names goes (the taste profile, the facts about watched
 * titles, the day's banner) and is worked out again, as for a profile seen for the first time:
 * the lists are asked for afresh under the new language's names, and no row shows a mix. What
 * holds only numbers stays (titles marked Not interested, the ids looked up).
 */
function relanguage() {
  const state = useRecs.getState();
  const language = tmdbLanguage();
  if (!state.profileId || !current(state.profileId) || (state.doc.lang ?? DEFAULT_TMDB_LANGUAGE) === language) return;
  const history = useHistory.getState();
  const waiting = hasTmdb() && history.loaded && buildTaste(history, Date.now()).fingerprint !== '';
  tasteFailedAt = 0;
  factsFailedAt = 0;
  lastVisit = 0;
  useRecs.setState({ tasteStatus: waiting ? 'loading' : 'idle', hero: [] });
  setDoc({ lang: language, taste: null, because: null, hero: null, facts: {} });
  recompute(true);
  // Home is asked about again when it is next looked at; if it is on show now, that is now.
  if (near.size || open.size || heroWanted) useRecs.getState().visit();
}

/** However long a row is set to be, the lists behind the rows do not hold more good titles than this each. */
export const ROW_LIMIT_MAX = 30;

/**
 * How many titles a row may hold. An ordinary row of posters follows the row length set for Home
 * (the row draws that many at first and the rest as it is scrolled), never fewer than the usual
 * twenty; a chart, the day's pick and the rows of wide cards have their own number.
 */
function limitOf(recipe: Recipe): number {
  if (recipe.chart || recipe.shape || recipe.limit !== ROW_LIMIT) return recipe.limit;
  const length = useHomeLayout.getState().rowLength;
  return Math.max(ROW_LIMIT, Math.min(ROW_LIMIT_MAX, Number.isFinite(length) ? length : ROW_LIMIT));
}

export const useRecs = create<RecsState>((set, get) => ({
  profileId: null,
  doc: emptyDoc(),
  tasteStatus: 'idle',
  board: {},
  full: {},
  hero: [],

  wantHero(on) {
    // Counted: the banner may ask for the picks in two places (its first source and its second).
    const before = heroWants > 0;
    heroWants = Math.max(0, heroWants + (on ? 1 : -1));
    heroWanted = heroWants > 0;
    if (heroWanted === before || !get().profileId) return;
    plan();
    recompute(true);
  },

  async load(profileId) {
    if (get().profileId === profileId) return;
    const seq = ++loadSeq;
    set({ profileId: null, doc: emptyDoc(), tasteStatus: 'idle', board: {}, full: {}, hero: [] });
    sources.clear();
    tasteFailedAt = 0;
    lookupFailedAt = 0;
    factsFailedAt = 0;
    seriesFailedAt = 0;
    heldSince = 0;
    lastVisit = 0;
    const [stored] = await Promise.all([docs.read(profileDoc('recs', profileId)).catch(() => null), loadCache(profileId)]);
    // Another profile was picked while this one was being read.
    if (seq !== loadSeq || useProfiles.getState().activeId !== profileId) return;
    subscribe();
    const doc = readDoc(stored);
    // A history with something to go on and no profile yet: the personal rows are on their way, not absent.
    const history = useHistory.getState();
    const waiting = !doc.taste && hasTmdb() && history.loaded && buildTaste(history, Date.now()).fingerprint !== '';
    set({ profileId, doc, tasteStatus: waiting ? 'loading' : 'idle' });
    rebuildKnown();
    rebuildOrder();
    // More of the history has facts than when the profile was last worked out (they are learned
    // a few per visit): they join it now, before anything is drawn, with nothing to ask for.
    if (doc.taste && history.loaded && doc.taste.known !== Object.keys(doc.facts).length) {
      const signals = tasteSignals(history, Date.now());
      const fit = fitOf(signals);
      const seeds = doc.taste.seeds.map((s) => ({ ...s, fit: fit.get(refKey(s.kind, s.id)) ?? s.fit }));
      set({ doc: { ...doc, taste: { ...doc.taste, seeds, ...profileParts(signals, fit), known: Object.keys(doc.facts).length } } });
      save();
    }
    ensureBecause();
    recompute(true);
  },

  bind(c) {
    client = c;
  },

  setNear(key, isNear) {
    if (near.has(key) === isNear) return;
    if (isNear) near.add(key);
    else near.delete(key);
    plan();
  },

  setOpen(key, isOpen) {
    if (open.has(key) === isOpen) return;
    if (isOpen) open.add(key);
    else open.delete(key);
    plan();
  },

  visit() {
    const now = Date.now();
    // Every row on Home reports the same visit; it is one.
    if (!get().profileId || now - lastVisit < VISIT_GAP) return;
    lastVisit = now;
    seriesBudget = SERIES_LOOKUPS_PER_VISIT;
    // The profile's recommendations were learned in another language than the one in use now
    // (it was changed while another profile was open, or by a restored backup): put aside first.
    if ((get().doc.lang ?? DEFAULT_TMDB_LANGUAGE) !== tmdbLanguage()) relanguage();
    void refreshTaste();
    // Nothing is on its way after all (no TMDB key, or it was asked moments ago and failed): the personal rows are absent, not loading.
    if (!refreshing && get().tasteStatus === 'loading') set({ tasteStatus: get().doc.taste ? 'idle' : 'failed' });
    void lookUpUnnumbered();
    void learnFacts();
    ensureBecause();
    plan();
  },

  retry(key) {
    const recipe = recipeFor(key);
    if (!recipe) return;
    const specs = recipe.plan(recipeContext(), open.has(key)) ?? [];
    for (const spec of specs) {
      // Asked again now, whatever the wait after a failure says: the user asked.
      const state = sources.get(spec.key);
      if (state?.failedAt) sources.set(spec.key, { ...state, failedAt: undefined });
      void ensureSource(spec).catch(() => undefined);
    }
    queueRecompute();
  },

  hide(c) {
    setDoc({ hidden: { ...get().doc.hidden, [candidateKey(c)]: { at: Date.now(), name: c.name } } });
    recompute(true);
  },

  unhide(key) {
    const hidden = { ...get().doc.hidden };
    if (!(key in hidden)) return;
    delete hidden[key];
    setDoc({ hidden });
    recompute(true);
  },

  clearHidden() {
    if (!Object.keys(get().doc.hidden).length) return;
    setDoc({ hidden: {} });
    recompute(true);
  },
}));

/** For tests: back to nothing loaded, nothing fetched. */
export function resetRecs() {
  client = null;
  sources.clear();
  inflight.clear();
  near.clear();
  open.clear();
  order = [];
  known = { keys: new Set(), tmdb: new Set(), unnumbered: [] };
  looked = new Set();
  refreshing = null;
  lookingUp = false;
  learning = false;
  learningSeries = false;
  seriesFailedAt = 0;
  seriesBudget = SERIES_LOOKUPS_PER_VISIT;
  heroWanted = false;
  heroWants = 0;
  tasteFailedAt = 0;
  lookupFailedAt = 0;
  factsFailedAt = 0;
  queued = false;
  heldSince = 0;
  clearTimeout(holdTimer);
  holdTimer = undefined;
  lastVisit = 0;
  loadSeq++;
  useRecs.setState({ profileId: null, doc: emptyDoc(), tasteStatus: 'idle', board: {}, full: {}, hero: [] });
}
