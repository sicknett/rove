// "Worth a rewatch": titles from the profile's own history that it finished a long time ago and
// cared about. Nothing is asked of TMDB for this row: it reads the history, and is a pure function
// of it and the day.
//
// What says someone cared, of what the history holds: the title is one of their favourites, or
// they watched it more than once. (There are no ratings in the history; were there, a high one
// would count the same way.) With too few such titles there is no row.

import { titleKey } from '../addons/ids';
import type { HistoryDoc, MediaType } from '../state/history';
import { hash01 } from './rank';

type History = Pick<HistoryDoc, 'watched' | 'progress' | 'favourites' | 'dropped'>;

const DAY_MS = 24 * 3600 * 1000;
/** "Long ago": the title was last watched at least this long before now. */
export const REWATCH_AFTER_DAYS = 365;
/** A show counts as watched through from this many episodes (a whole-show mark counts as that many). */
const SHOW_EPISODES = 6;
/** A show was gone back to when this many of its episodes were watched again. */
const SHOW_REPEATS = 3;

export interface RewatchPick {
  metaId: string;
  type: MediaType;
  tmdbId?: number;
  /** Why it is in the row: "One of your favourites · last watched in 2023". */
  why: string;
  /** When it was last watched. */
  at: number;
  /** How strongly the history speaks for it: a favourite, and each time it was watched again. */
  score: number;
}

interface Seen {
  metaId: string;
  type: MediaType;
  tmdbId?: number;
  /** The newest mark. */
  at: number;
  /** A film: times watched. */
  plays: number;
  /** A show: episodes marked, and how many of them more than once. */
  episodes: number;
  repeats: number;
}

function seenTitles(h: History): Map<string, Seen> {
  const out = new Map<string, Seen>();
  for (const w of Object.values(h.watched)) {
    const key = titleKey(w.metaId, w.type);
    const e = out.get(key) ?? { metaId: w.metaId, type: w.type, at: 0, plays: 0, episodes: 0, repeats: 0 };
    e.tmdbId ??= w.tmdbId;
    e.at = Math.max(e.at, w.at || 0);
    if (w.type === 'movie') e.plays = Math.max(e.plays, w.plays ?? 1);
    else {
      const whole = w.season === undefined || w.episode === undefined;
      e.episodes += whole ? SHOW_EPISODES : 1;
      if ((w.plays ?? 1) > 1) e.repeats += whole ? SHOW_REPEATS : 1;
    }
    out.set(key, e);
  }
  return out;
}

const times = (n: number) => (n === 2 ? 'twice' : `${n} times`);

/**
 * The titles worth offering again, the ones the history speaks for most first; among equals the
 * order is the day's (`seed`), so the row does not open on the same title every day.
 *
 * A title is in when it was finished (a film marked watched; a show watched through) at least a
 * year ago, nothing of it has been played since, it was not dropped, and it is a favourite or was
 * watched more than once.
 */
export function rewatchPicks(h: History, now: number, seed = ''): RewatchPick[] {
  const longAgo = now - REWATCH_AFTER_DAYS * DAY_MS;
  // Titles with a resume point since then are being watched now: Continue Watching has them.
  const playedSince = new Set<string>();
  for (const p of Object.values(h.progress)) if (p.updatedAt > longAgo) playedSince.add(titleKey(p.metaId, p.type));
  const picks: RewatchPick[] = [];
  for (const [key, e] of seenTitles(h)) {
    if (!(e.at > 0) || e.at > longAgo || playedSince.has(key) || h.dropped[key]) continue;
    if (e.type === 'series' && e.episodes < SHOW_EPISODES) continue;
    const favourite = !!h.favourites[key];
    const again = e.type === 'movie' ? e.plays > 1 : e.repeats >= SHOW_REPEATS;
    if (!favourite && !again) continue;
    const year = new Date(e.at).getFullYear();
    const said = favourite
      ? again && e.type === 'movie'
        ? `A favourite you watched ${times(e.plays)}`
        : 'One of your favourites'
      : e.type === 'movie'
        ? `You watched it ${times(e.plays)}`
        : 'You went back to it more than once';
    const repeats = e.type === 'movie' ? e.plays - 1 : again ? Math.floor(e.repeats / SHOW_REPEATS) : 0;
    picks.push({ metaId: e.metaId, type: e.type, tmdbId: e.tmdbId, why: `${said} · last in ${year}`, at: e.at, score: (favourite ? 2 : 0) + Math.min(3, repeats) });
  }
  const turn = (p: RewatchPick) => hash01(`${seed}:${titleKey(p.metaId, p.type)}`);
  return picks.sort((a, b) => b.score - a.score || turn(a) - turn(b) || a.metaId.localeCompare(b.metaId));
}
