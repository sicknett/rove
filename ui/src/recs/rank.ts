// Ranking, and what happens between rows: blending several seeds' recommendations into one
// list, ordering a discover page by rating and popularity together, keeping one title out of
// several rows, and choosing which titles get a "Because you watched" row today. All pure.

import { refKey, STRONG_DEPTH, type Kind } from './taste';

/** A title TMDB suggested, reduced to what ranking and a poster card need. */
export interface Candidate {
  id: number;
  kind: Kind;
  name: string;
  /** TMDB image paths (`/abc.jpg`), not URLs: they are saved with the cached lists. */
  poster?: string;
  backdrop?: string;
  /** Release or first air date, `YYYY-MM-DD`. */
  date?: string;
  rating: number;
  votes: number;
  popularity: number;
  genres: number[];
  /** The language it was made in (`en`, `ja`), where the list said. */
  lang?: string;
  /**
   * Why it is in the row it is in, as one short line ("Because you watched Severance"). Put on
   * by the row's recipe when the row is built, on a copy: the cached lists never carry it.
   */
  why?: string;
}

export const candidateKey = (c: Pick<Candidate, 'kind' | 'id'>) => refKey(c.kind, c.id);

/** The same title with the reason it is shown. */
export const withWhy = (c: Candidate, why: string | undefined): Candidate => (why ? { ...c, why } : c);

/** A row with fewer titles than this is not shown: two posters under a heading look broken. */
export const MIN_ROW = 8;
/** Cards in a row; "See all" has the rest. */
export const ROW_LIMIT = 20;
export const TOP_TEN = 10;

/**
 * A rating that does not trust a handful of votes: pulled towards an ordinary 6.5 until a few
 * hundred people have voted. An 8.9 from 12 votes ranks under a 7.8 from 4,000.
 */
export function steadyRating(c: Pick<Candidate, 'rating' | 'votes'>, prior = 300): number {
  const votes = Math.max(0, c.votes);
  return (votes * c.rating + prior * 6.5) / (votes + prior);
}

/** 0 for a 5 or worse, 1 for a 9 or better. */
const quality = (c: Candidate) => Math.min(1, Math.max(0, (steadyRating(c) - 5) / 4));
/** 0 with no votes, 1 from ten thousand. */
const confidence = (c: Candidate) => Math.min(1, Math.log10(Math.max(0, c.votes) + 1) / 4);

/**
 * One list from several seeds' recommendations ("Top picks"). A title scores once for every
 * seed that recommends it: the seed's weight, less the further down that seed's list it stands.
 * The seeds that agree on a title add up, so how many point at it counts most; among titles
 * one seed suggests, the stronger seeds' first suggestions lead. Rating and vote count then
 * move titles within reach of each other (a well-rated title gains up to half its score again),
 * and settle ties.
 *
 * One seed may not fill the list: of every `window` titles (a row's worth), a seed brings a
 * share at most, unless other seeds point at the same title. Otherwise the strongest seed's
 * recommendations would be the whole row, and its own "Because you watched" row would be left
 * with nothing.
 */
export function blendTopPicks(sources: { weight: number; items: Candidate[] }[], limit = 60, window = ROW_LIMIT): Candidate[] {
  return blendPicks(sources, limit, window).map((e) => e.c);
}

/** A blended title and the seeds that point at it (places in the list of sources), loudest first. */
export interface Blended {
  c: Candidate;
  seeds: number[];
}

/** Seeds of one sort that point at the same title: the loudest counts in full, each other one this much. */
const SAME_VOICE = 0.25;

/**
 * `blendTopPicks`, keeping which seeds spoke for each title (so the row can say "Because you
 * watched …"). `lean` (0..1 for a title) is how well it fits the genres the profile watches:
 * among titles the seeds agree on equally, the better fit comes first.
 *
 * `group` says which seeds are of one sort (two cartoons of one kind, two crime dramas). Seeds
 * that agree on a title add up because they are separate witnesses; two seeds of one sort
 * recommend the same titles as a matter of course, and are one witness: together they count as
 * the louder of them and a quarter of the other, as the films of one series do in the profile
 * (profile.ts works). Without a `group` every seed is its own.
 */
export function blendPicks(sources: { weight: number; items: Candidate[]; group?: number | string }[], limit = 60, window = ROW_LIMIT, lean?: (c: Candidate) => number): Blended[] {
  const top = Math.max(...sources.map((s) => s.weight), 0);
  if (!(top > 0)) return [];
  const groupOf = (n: number) => sources[n].group ?? `#${n}`;
  const scored = new Map<string, { c: Candidate; support: number; seeds: number; lead: number; best: number; parts: [number, number][] }>();
  sources.forEach((s, n) => {
    const weight = s.weight / top;
    if (!(weight > 0)) return;
    const seen = new Set<string>();
    s.items.forEach((c, i) => {
      const key = candidateKey(c);
      if (seen.has(key)) return;
      seen.add(key);
      const part = weight * (1 - 0.5 * (i / Math.max(1, s.items.length)));
      const e = scored.get(key) ?? { c, support: 0, seeds: 0, lead: n, best: 0, parts: [] };
      e.parts.push([n, part]);
      // The seed that speaks loudest for the title is the one whose share it counts against.
      if (part > e.best) (e.best = part), (e.lead = n);
      scored.set(key, e);
    });
  });
  // What speaks for each title: one voice per sort of seed.
  for (const e of scored.values()) {
    const voices = new Map<number | string, number[]>();
    for (const [n, part] of e.parts) voices.set(groupOf(n), [...(voices.get(groupOf(n)) ?? []), part]);
    e.seeds = voices.size;
    e.support = 0;
    for (const parts of voices.values()) {
      const [loudest, ...others] = parts.sort((a, b) => b - a);
      e.support += loudest + SAME_VOICE * others.reduce((sum, p) => sum + p, 0);
    }
  }
  const score = (e: { c: Candidate; support: number }) => e.support * (1 + 0.5 * quality(e.c) + (lean ? 0.3 * lean(e.c) : 0)) + 0.1 * quality(e.c) * confidence(e.c);
  let rest = [...scored.values()].sort((a, b) => score(b) - score(a) || b.c.votes - a.c.votes || a.c.id - b.c.id);
  const speaking = sources.filter((s) => s.weight > 0 && s.items.length).length;
  const share = Math.ceil(window / Math.min(Math.max(speaking, 1), 4));
  const out: Blended[] = [];
  while (rest.length && out.length < limit) {
    const used = new Map<number, number>();
    const later: typeof rest = [];
    let taken = 0;
    for (const e of rest) {
      const mine = used.get(e.lead) ?? 0;
      if (taken < window && out.length < limit && (e.seeds > 1 || mine < share)) {
        out.push({ c: e.c, seeds: [...e.parts].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([n]) => n) });
        taken++;
        if (e.seeds === 1) used.set(e.lead, mine + 1);
      } else later.push(e);
    }
    if (!taken) break;
    rest = later;
  }
  return out;
}

/**
 * A blended list with film series in their order. A film of a series whose parts are known
 * (`partsOf`: the series' films, oldest first) gives its place to the first film of that series
 * the profile has not seen (`seen`) and that is out: the list does not offer the third film to
 * someone who has not watched the first, and offers the next one to someone who has. The film
 * keeps the place and the reason of the one it stands in for; a series then appears once.
 * Everything else, and a film whose series is not known, stays as it is.
 */
export function firstPartsFirst(items: Blended[], partsOf: (c: Candidate) => Candidate[] | undefined, seen: (c: Candidate) => boolean, today: string): Blended[] {
  const out: Blended[] = [];
  const taken = new Set<string>();
  for (const e of items) {
    const parts = partsOf(e.c)?.filter((p) => !!p.date && p.date <= today);
    // Only for a film that is itself one of the parts that are out: an announced sequel is not swapped for anything.
    const first = parts?.some((p) => p.id === e.c.id) ? parts.find((p) => !seen(p)) : undefined;
    const c = first ?? e.c;
    const key = candidateKey(c);
    if (taken.has(key)) continue;
    taken.add(key);
    out.push(c === e.c ? e : { ...e, c });
  }
  return out;
}

// ---------- What is good enough to show ----------

/** What the profile's own titles are like: how many votes the middle one has, and how the lower ones are rated. */
export interface Norms {
  votes: number;
  rating: number;
}

/** A title needs this many votes and this rating to be recommended. */
export interface Floor {
  votes: number;
  rating: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * The floor for one type, set by what the profile itself watches. Someone whose titles have tens
 * of thousands of votes is not shown one with ninety; someone who watches off the beaten track
 * is. The rating floor sits a little under the profile's own lower ratings (horror is rated a
 * point under drama: a horror watcher's floor is lower), within limits either way. Shows gather
 * far fewer votes than films, and are rated higher.
 */
export function floorFor(kind: Kind, norms?: Norms): Floor {
  const tenth = (v: number) => Math.round(v * 10) / 10;
  if (kind === 'movie') return norms ? { votes: Math.round(clamp(norms.votes / 20, 40, 300)), rating: tenth(clamp(norms.rating - 0.4, 5.8, 6.8)) } : { votes: 150, rating: 6 };
  return norms ? { votes: Math.round(clamp(norms.votes / 20, 20, 100)), rating: tenth(clamp(norms.rating - 0.5, 6.2, 7)) } : { votes: 50, rating: 6.5 };
}

export const clears = (c: Pick<Candidate, 'rating' | 'votes'>, floor: Floor) => c.votes >= floor.votes && c.rating >= floor.rating;

/** Out already (or of no known date), for a list that may hold what is only announced. */
export const released = (c: Pick<Candidate, 'date'>, today: string) => !c.date || c.date <= today;

/**
 * A number from 0 to 1 that depends only on the text: the same title on the same day for the
 * same profile always gets the same one, so a row is in one order all day and another tomorrow.
 */
export function hash01(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  // The last steps of a 32-bit mix: neighbouring texts ("…:1", "…:2") land far apart.
  h ^= h >>> 16;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  h = Math.imul(h, 3266489909);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** 1 for a title out in the last two years, falling to 0 for one a quarter of a century old. */
function freshness(c: Candidate, today: string): number {
  const year = Number(c.date?.slice(0, 4));
  if (!year) return 0.3;
  return clamp(1 - (Number(today.slice(0, 4)) - year - 2) / 23, 0, 1);
}

/**
 * A discover list in the order this profile would want it: rating first, then how well known it
 * is, how well it fits the genres the profile watches (`lean`), and how recent it is, so a genre
 * row is not the same twenty classics for everyone. A little of the order is the day's (`seed`):
 * tomorrow the row leads with something else.
 */
export function rankForProfile(items: Candidate[], opts: { today: string; seed: string; lean?: (c: Candidate) => number }): Candidate[] {
  const maxPop = Math.max(...items.map((c) => c.popularity), 1);
  const pop = (c: Candidate) => Math.log1p(Math.max(0, c.popularity)) / Math.log1p(maxPop);
  const score = new Map(items.map((c) => [c, 0.38 * quality(c) + 0.17 * pop(c) + 0.2 * (opts.lean?.(c) ?? 0.5) + 0.1 * freshness(c, opts.today) + 0.15 * hash01(`${opts.seed}:${candidateKey(c)}`)]));
  return [...items].sort((a, b) => score.get(b)! - score.get(a)! || a.id - b.id);
}

/**
 * A title's recommendations in TMDB's order, tempered by rating, without the ones under the
 * floor. When too few clear it the floor is halved rather than the row lost: an obscure title's
 * recommendations are obscure too.
 */
export function rankRecs(recs: Candidate[], floor: Floor, enough = MIN_ROW): Candidate[] {
  let kept = recs.filter((c) => clears(c, floor));
  if (kept.length < enough) kept = recs.filter((c) => clears(c, { votes: floor.votes / 2, rating: floor.rating - 0.3 }));
  const place = new Map(recs.map((c, i) => [c, i]));
  const score = (c: Candidate) => 0.6 * (1 - place.get(c)! / Math.max(1, recs.length)) + 0.4 * quality(c);
  return kept.sort((a, b) => score(b) - score(a) || place.get(a)! - place.get(b)!);
}

/**
 * The same list with no more than `run` alike in a row (`of` says what "alike" is: a genre, a
 * type): the next different one is brought forward. Order is otherwise kept.
 */
export function spread<T>(items: T[], of: (item: T) => string | number, run = 2): T[] {
  const rest = [...items];
  const out: T[] = [];
  while (rest.length) {
    const tail = out.slice(-run);
    const blocked = tail.length === run && tail.every((t) => of(t) === of(tail[0])) ? of(tail[0]) : undefined;
    const at = blocked === undefined ? 0 : rest.findIndex((x) => of(x) !== blocked);
    out.push(...rest.splice(at < 0 ? 0 : at, 1));
  }
  return out;
}

/** A list in the day's order: the same all day, another tomorrow. */
export function dayOrder<T>(items: T[], seed: string, key: (item: T) => string): T[] {
  return [...items].sort((a, b) => hash01(`${seed}:${key(a)}`) - hash01(`${seed}:${key(b)}`) || key(a).localeCompare(key(b)));
}

/**
 * A discover page ordered by rating and popularity together (the genre rows): TMDB sorts by one
 * or the other, and either alone gives this week's noise or a list of classics.
 */
export function rankByBlend(items: Candidate[], ratingShare = 0.6): Candidate[] {
  const maxPop = Math.max(...items.map((c) => c.popularity), 1);
  const pop = (c: Candidate) => Math.log1p(Math.max(0, c.popularity)) / Math.log1p(maxPop);
  const score = (c: Candidate) => ratingShare * quality(c) + (1 - ratingShare) * pop(c);
  return [...items].sort((a, b) => score(b) - score(a) || a.id - b.id);
}

/** High rating first, without trusting a rating a few dozen votes made ("Hidden gems"). */
export function rankByRating(items: Candidate[]): Candidate[] {
  return [...items].sort((a, b) => steadyRating(b, 80) - steadyRating(a, 80) || a.id - b.id);
}

/** Lists taken in turns (movies and shows in one row), each keeping its own order; repeats dropped. */
export function interleave(...lists: Candidate[][]): Candidate[] {
  const out: Candidate[] = [];
  const seen = new Set<string>();
  const longest = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < longest; i++) {
    for (const l of lists) {
      const c = l[i];
      if (!c || seen.has(candidateKey(c))) continue;
      seen.add(candidateKey(c));
      out.push(c);
    }
  }
  return out;
}

export function uniqueCandidates(items: Candidate[]): Candidate[] {
  const seen = new Set<string>();
  return items.filter((c) => (seen.has(candidateKey(c)) ? false : (seen.add(candidateKey(c)), true)));
}

// ---------- Across rows ----------

export interface RowFeed {
  key: string;
  /**
   * What the row's recipe found, best first, already without what the profile has seen:
   * `pending` while it loads, `none` when the recipe does not apply, `error` when it failed.
   */
  items: Candidate[] | 'pending' | 'none' | 'error';
  /** Most cards the row shows. */
  limit: number;
  /** With fewer than this the row is not shown. */
  min: number;
  /**
   * A chart (Top 10): it shows its ranking whatever the rows above it show, since a chart with
   * holes where other rows took titles would not be a chart. What it shows is kept out of every
   * other row instead, wherever the chart stands on Home.
   */
  chart?: boolean;
  /**
   * The row is the best home for what it shows (the next film of a series the profile started,
   * a new season of its show, the day's one pick): it chooses before the ordinary rows, wherever
   * it stands on Home, and after the charts.
   */
  claims?: boolean;
}

export type RowResult = { status: 'ready'; items: Candidate[] } | { status: 'pending' | 'none' | 'error' };

/**
 * What each row shows, given all of them from the top of Home down. The charts choose first;
 * then a title goes to the first row that has it, and rows further down show their next best
 * instead. A row left with fewer than its minimum is not shown at all, and then keeps nothing
 * from the rows under it.
 *
 * A row cannot be settled before the charts and the rows above it have loaded (they choose
 * first), so it stays `pending` until they have. One that failed or does not apply holds
 * nothing up.
 */
export function assignRows(feeds: RowFeed[]): Map<string, RowResult> {
  const out = new Map<string, RowResult>();
  const taken = new Set<string>();
  let waiting = false;
  for (const f of feeds) {
    if (!f.chart) continue;
    if (f.items === 'pending') {
      waiting = true;
      out.set(f.key, { status: 'pending' });
    } else if (f.items === 'none' || f.items === 'error') out.set(f.key, { status: f.items });
    else if (f.items.length < f.min) out.set(f.key, { status: 'none' });
    else {
      const shown = f.items.slice(0, f.limit);
      for (const c of shown) taken.add(candidateKey(c));
      out.set(f.key, { status: 'ready', items: shown });
    }
  }
  // The rows that claim, in Home's order, then the rest. Each kind waits only for what chooses
  // before it: a claiming row for the charts and the claiming rows above it.
  for (const claiming of [true, false]) {
    for (const f of feeds) {
      if (f.chart || !!f.claims !== claiming) continue;
      if (f.items === 'none' || f.items === 'error') {
        out.set(f.key, { status: f.items });
        continue;
      }
      if (f.items === 'pending' || waiting) {
        waiting = true;
        out.set(f.key, { status: 'pending' });
        continue;
      }
      const free = f.items.filter((c) => !taken.has(candidateKey(c))).slice(0, f.limit);
      if (free.length < f.min) {
        out.set(f.key, { status: 'none' });
        continue;
      }
      for (const c of free) taken.add(candidateKey(c));
      out.set(f.key, { status: 'ready', items: free });
    }
  }
  return out;
}

// ---------- "Because you watched" ----------

export interface SeedRef {
  kind: Kind;
  id: number;
  name?: string;
}

const DAY_MS = 24 * 3600 * 1000;

/** A number that changes at local midnight. */
export function dayNumber(now: number, timezoneOffsetMin = new Date(now).getTimezoneOffset()): number {
  return Math.floor((now - timezoneOffsetMin * 60 * 1000) / DAY_MS);
}

/** How many recently watched titles take turns at the rows. */
export const BECAUSE_POOL = 6;

/**
 * The titles that get a "Because you watched" row on a given day. From the most recently watched
 * strong seeds: the newest of them always has the first row; the others take turns at the rest,
 * a different pair each day, with a show next to a film where there is one of each. The same day
 * always gives the same answer, so the rows do not change between two looks at Home.
 *
 * `kept` is what the day already started with: those stay where they are, and only empty places
 * are filled (a first title watched in the afternoon gets its row without moving the others).
 */
export function pickBecause(seeds: (SeedRef & { depth: number; at: number; watched: boolean })[], day: number, count = 3, kept: SeedRef[] = []): SeedRef[] {
  const same = (a: SeedRef, b: SeedRef) => a.kind === b.kind && a.id === b.id;
  const picks: SeedRef[] = kept.slice(0, count);
  const pool = seeds
    .filter((s) => s.watched && s.depth >= STRONG_DEPTH)
    .sort((a, b) => b.at - a.at || b.depth - a.depth || a.id - b.id)
    .slice(0, BECAUSE_POOL);
  const take = (s: SeedRef | undefined) => {
    if (s && picks.length < count && !picks.some((p) => same(p, s))) picks.push({ kind: s.kind, id: s.id, name: s.name });
  };
  take(pool[0]);
  const rest = pool.slice(1);
  if (!rest.length) return picks;
  const turn = ((day % rest.length) + rest.length) % rest.length;
  const turned = [...rest.slice(turn), ...rest.slice(0, turn)];
  // A film and a show side by side, where the history has both.
  const lead = picks[0];
  take(turned.find((s) => lead && s.kind !== lead.kind && !picks.some((p) => same(p, s))));
  for (const s of turned) take(s);
  return picks;
}
