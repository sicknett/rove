// Continue Watching: resume points, plus the next episode of shows whose latest watched episode
// was finished. One card per title, newest activity first.

import { titleKey } from '../addons/ids';
import type { ProgressEntry, WatchedEntry, MediaType } from '../state/history';
import { byOrder, runningOrder, type EpisodeRef } from './episodes';

export type { EpisodeRef } from './episodes';

export interface ContinueItem {
  kind: 'resume' | 'next';
  key: string;
  metaId: string;
  type: MediaType;
  season?: number;
  episode?: number;
  videoId?: string;
  at: number;
  /** 0..1 for resume points. */
  progress?: number;
  positionS?: number;
  durationS?: number;
  /** The running time is a guess (see ProgressEntry.estimated). */
  estimated?: boolean;
  episodeTitle?: string;
  still?: string;
  /**
   * Only on a card that waits for an episode (`waitingEpisodes`): when that episode airs. It
   * cannot be played yet, so such a card opens the show's page instead.
   */
  airsAt?: number;
}

export interface ContinueInput {
  progress: Record<string, ProgressEntry>;
  watched: Record<string, WatchedEntry>;
  /** Title key (addons/ids titleKey) -> when the title was removed from Continue Watching. */
  dismissed: Record<string, number>;
  /** Episodes of each series, where known (from its metadata). */
  episodes: Map<string, EpisodeRef[] | null>;
  now?: number;
}

export interface ContinueResult {
  items: ContinueItem[];
  /** Series whose episode list is needed to work out what comes next. */
  needEpisodes: string[];
}

type Numbered = { season: number; episode: number };

const markKey = (e: Numbered) => `${e.season}:${e.episode}`;

/**
 * When an episode airs, as a time on this PC. Addons send a date, or midnight UTC standing for
 * one: that is a calendar day, not an instant, so it is read as that day here (west of UTC it
 * would otherwise land on the evening before). NaN when unknown.
 */
export function airTime(released: string | null | undefined): number {
  if (!released) return NaN;
  const day = airDay(released);
  return day ? new Date(day[0], day[1] - 1, day[2]).getTime() : Date.parse(released);
}

/** Whether `released` carries a real time of day (and not just a date). */
export function hasAirClock(released: string | null | undefined): boolean {
  return !!released && !airDay(released) && Number.isFinite(Date.parse(released));
}

function airDay(released: string): [number, number, number] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ]00:00(?::00(?:\.0+)?)?(?:Z|[+-]00:?00)?)?$/.exec(released.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/**
 * The first aired episode after `after` that is not in `watched` (`season:episode`). Null while
 * the next one has not aired. Over the running order (library/episodes): specials and a season's
 * extras never come next.
 */
export function nextEpisode(episodes: EpisodeRef[], after: { season: number; episode: number }, watched: Set<string>, now: number): EpisodeRef | null {
  const list = runningOrder(episodes);
  for (const e of list) {
    if (byOrder(e, after) <= 0) continue;
    if (watched.has(markKey(e))) continue;
    const released = airTime(e.released);
    if (Number.isFinite(released) && released > now) return null;
    return e;
  }
  return null;
}

/** Where a viewer is in a show, from its watched marks. */
export interface SeriesPosition {
  /** The episode finished last. Marks made at the same moment (a whole season at once) go to the later episode. */
  latest: WatchedEntry & Numbered;
  /** `season:episode` -> when it was marked. */
  marks: Map<string, number>;
}

function addMark(pos: SeriesPosition | undefined, w: WatchedEntry): SeriesPosition | undefined {
  if (w.season === undefined || w.episode === undefined) return pos;
  const mark = w as WatchedEntry & Numbered;
  if (!pos) return { latest: mark, marks: new Map([[markKey(mark), w.at]]) };
  pos.marks.set(markKey(mark), w.at);
  if (w.at > pos.latest.at || (w.at === pos.latest.at && byOrder(mark, pos.latest) > 0)) pos.latest = mark;
  return pos;
}

/** The position in one show, given its watched entries. Null when no episode is marked. */
export function seriesPosition(entries: Iterable<WatchedEntry>): SeriesPosition | null {
  let pos: SeriesPosition | undefined;
  for (const w of entries) pos = addMark(pos, w);
  return pos ?? null;
}

/**
 * The episode a viewer goes on from: the one finished last. When that was a special or an extra
 * it says nothing about what follows (an extra filed as S1 E101 does not come after the whole of
 * season 1, and a special comes before everything only by its number), so then it is the
 * last-finished episode of the running order. With none of those marked, the mark itself stands.
 */
function lastInOrder(list: EpisodeRef[], pos: SeriesPosition): Numbered & { at: number; again: boolean } {
  const latest = pos.latest;
  const again = (latest.plays ?? 1) > 1;
  if (latest.season > 0 && list.some((e) => e.season === latest.season && e.episode === latest.episode)) return { season: latest.season, episode: latest.episode, at: latest.at, again };
  let best: (Numbered & { at: number; again: boolean }) | null = null;
  // In order, so marks made at the same moment go to the later episode (as in seriesPosition).
  for (const e of list) {
    const at = pos.marks.get(markKey(e));
    if (at !== undefined && (!best || at >= best.at)) best = { season: e.season, episode: e.episode, at, again: false };
  }
  return best ?? { season: latest.season, episode: latest.episode, at: latest.at, again };
}

/**
 * The episode that follows the one playing, if it has aired: the next in the running order.
 * Nothing follows a special, nor an extra the data files in a season. An extra can carry the
 * number of a real episode (two videos under one number); `videoId` then says which of the two
 * is playing, and without it the real episode is assumed.
 */
export function followingEpisode(episodes: EpisodeRef[], current: { season?: number; episode?: number; videoId?: string }, now: number): EpisodeRef | null {
  const { season, episode } = current;
  if (season === undefined || season === 0) return null;
  const same = episodes.filter((e) => e.season === season && e.episode === episode);
  const playing = same.find((e) => !!e.id && e.id === current.videoId) ?? same.find((e) => !e.extra) ?? same[0];
  if (playing?.extra) return null;
  return nextEpisode(episodes, { season, episode: episode ?? 0 }, new Set(), now);
}

/**
 * The episode to offer after the one finished last: the first aired one after it that has not
 * been watched. While a show is being watched again (the latest mark is a repeat), marks from
 * the earlier run do not count, so the next one in order is offered. The title page's Play
 * button and Continue Watching both use this.
 */
export function upNext(episodes: EpisodeRef[], pos: SeriesPosition, now: number): EpisodeRef | null {
  const e = nextUnwatched(episodes, pos);
  if (!e) return null;
  const released = airTime(e.released);
  return Number.isFinite(released) && released > now ? null : e;
}

/** The first episode after the one finished last that has not been watched, aired or not. */
function nextUnwatched(episodes: EpisodeRef[], pos: SeriesPosition): EpisodeRef | null {
  const list = runningOrder(episodes);
  const from = lastInOrder(list, pos);
  for (const e of list) {
    if (byOrder(e, from) <= 0) continue;
    const mark = pos.marks.get(markKey(e));
    if (mark !== undefined && !(from.again && mark < from.at)) continue;
    return e;
  }
  return null;
}

export interface WaitingInput {
  progress: Record<string, ProgressEntry>;
  watched: Record<string, WatchedEntry>;
  dismissed: Record<string, number>;
  /** Episodes of each series, where known. */
  episodes: Map<string, EpisodeRef[] | null | undefined>;
  now?: number;
  /** Only episodes airing within this long are waited for; a show on a long break leaves the row until then. */
  withinMs: number;
}

/**
 * Shows the viewer is up to date with, whose next episode has a day and has not aired: the
 * cards Continue Watching keeps when it is set to show air dates. One per show, with `airsAt`.
 * Not for a show with a resume point newer than its last finished episode (that one has its
 * card), nor one removed from the row or dropped since.
 */
export function waitingEpisodes({ progress, watched, dismissed, episodes, now = Date.now(), withinMs }: WaitingInput): ContinueItem[] {
  const series = new Map<string, SeriesPosition>();
  for (const w of Object.values(watched)) {
    if (w.type !== 'series') continue;
    const pos = addMark(series.get(w.metaId), w);
    if (pos) series.set(w.metaId, pos);
  }
  const resumed = new Map<string, number>();
  for (const p of Object.values(progress)) if (p.type === 'series' && p.durationS > 0) resumed.set(p.metaId, Math.max(resumed.get(p.metaId) ?? 0, p.updatedAt));
  const out: ContinueItem[] = [];
  for (const [metaId, pos] of series) {
    const at = pos.latest.at;
    const hiddenAt = dismissed[titleKey(metaId, 'series')];
    if (hiddenAt !== undefined && hiddenAt >= at) continue;
    if ((resumed.get(metaId) ?? -1) >= at) continue;
    const list = episodes.get(metaId);
    if (!list) continue;
    const next = nextUnwatched(list, pos);
    const airsAt = airTime(next?.released);
    if (!next || !Number.isFinite(airsAt) || airsAt <= now || airsAt - now > withinMs) continue;
    out.push({ kind: 'next', key: `${metaId}:${next.season}:${next.episode}`, metaId, type: 'series', season: next.season, episode: next.episode, videoId: next.id, at, episodeTitle: next.title, still: next.thumbnail, airsAt });
  }
  return out.sort((a, b) => b.at - a.at);
}

/**
 * Continue Watching with the cards that wait for an episode put in among the rest, newest
 * activity first. A title that already has a card keeps that one.
 */
export function withWaiting<T extends ContinueItem>(items: T[], waiting: ContinueItem[]): (T | ContinueItem)[] {
  if (!waiting.length) return items;
  const have = new Set(items.map((i) => titleKey(i.metaId, i.type)));
  return [...items, ...waiting.filter((w) => !have.has(titleKey(w.metaId, w.type)))].sort((a, b) => b.at - a.at);
}

/** Continue Watching on Home shows this many when it is set to show all of them; the Library has the rest. */
export const CONTINUE_ALL = 100;

/** How many titles Continue Watching draws on Home for the saved limit (0 is all). */
export const continueCount = (limit: number): number => (limit > 0 ? limit : CONTINUE_ALL);

export function deriveContinue({ progress, watched, dismissed, episodes, now = Date.now() }: ContinueInput): ContinueResult {
  // One card per title. A `tmdb:` id is a different title as a movie and as a show.
  const best = new Map<string, ContinueItem>();
  // Only a recorded dismissal hides anything: entries with no timestamp (0) would otherwise
  // compare as dismissed forever.
  const hidden = (title: string, at: number) => {
    const d = dismissed[title];
    return d !== undefined && d >= at;
  };
  const offer = (item: ContinueItem) => {
    const title = titleKey(item.metaId, item.type);
    if (hidden(title, item.at)) return;
    const prev = best.get(title);
    if (!prev || item.at > prev.at) best.set(title, item);
  };

  for (const p of Object.values(progress)) {
    if (!(p.durationS > 0)) continue;
    offer({
      kind: 'resume',
      key: p.key,
      metaId: p.metaId,
      type: p.type,
      season: p.season,
      episode: p.episode,
      videoId: p.videoId,
      at: p.updatedAt,
      progress: Math.min(1, Math.max(0, p.positionS / p.durationS)),
      positionS: p.positionS,
      durationS: p.durationS,
      estimated: p.estimated,
      episodeTitle: p.episodeTitle,
      still: p.still,
    });
  }

  // Where each series stands: its latest finished episode and all its marks.
  const series = new Map<string, SeriesPosition>();
  for (const w of Object.values(watched)) {
    if (w.type !== 'series') continue;
    const pos = addMark(series.get(w.metaId), w);
    if (pos) series.set(w.metaId, pos);
  }

  const needEpisodes: string[] = [];
  for (const [metaId, pos] of series) {
    const w = pos.latest;
    const title = titleKey(metaId, 'series');
    const current = best.get(title);
    if (current && current.at >= w.at) continue; // a newer resume point wins
    if (hidden(title, w.at)) continue;
    const list = episodes.get(metaId);
    if (list === undefined) {
      needEpisodes.push(metaId);
      continue;
    }
    if (!list) continue;
    const next = upNext(list, pos, now);
    if (!next) {
      // Finished (or waiting on a new episode): a stale resume point from before should not linger.
      if (current && current.at < w.at) best.delete(title);
      continue;
    }
    offer({
      kind: 'next',
      key: `${metaId}:${next.season}:${next.episode}`,
      metaId,
      type: 'series',
      season: next.season,
      episode: next.episode,
      videoId: next.id,
      at: w.at,
      episodeTitle: next.title,
      still: next.thumbnail,
    });
  }

  const items = [...best.values()].sort((a, b) => b.at - a.at);
  // Most recent first, so the visible cards resolve first.
  needEpisodes.sort((a, b) => (series.get(b)?.latest.at ?? 0) - (series.get(a)?.latest.at ?? 0));
  return { items, needEpisodes };
}
