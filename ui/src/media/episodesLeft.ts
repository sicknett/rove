// What a Continue Watching card of a show can say beyond its episode: how many aired episodes are
// left to watch from that episode on, or, when the episode itself has not aired, the day it does.
// Worked out from the show's episode guide and the watched marks, both already at hand: nothing
// is asked for on a card's account.

import { airTime } from '../library/continue';
import { byOrder, runningOrder, type EpisodeRef } from '../library/episodes';
import { dayWord } from '../library/upcoming';

export interface EpisodeStatus {
  /** Aired episodes still to watch, the card's own included. 0 while the card waits for an episode. */
  left: number;
  /** The card's episode has not aired: when it does. */
  airsAt?: number;
}

/**
 * Where a viewer stands in a show, seen from the episode a card offers (`at`). Counted over the
 * running order (no specials, no extras), from that episode to the last one that has aired:
 * episodes before it do not count (someone who started with season 2 is not eight episodes
 * behind), and neither do later ones already watched. While a show is being watched again (the
 * card's own episode carries a mark from before) the earlier marks say nothing, and every aired
 * episode from here on counts.
 *
 * Null when it cannot be told: no guide, or the card's episode is not part of the running order.
 * An episode with no air date counts as aired, as it does everywhere else.
 */
export function episodeStatus(episodes: readonly EpisodeRef[] | null | undefined, at: { season?: number; episode?: number }, isWatched: (season: number, episode: number) => boolean, now: number): EpisodeStatus | null {
  if (!episodes?.length || at.season === undefined || at.episode === undefined) return null;
  const from = { season: at.season, episode: at.episode };
  const list = runningOrder(episodes);
  const own = list.find((e) => byOrder(e, from) === 0);
  if (!own) return null;
  const aired = (e: EpisodeRef) => {
    const t = airTime(e.released);
    return !(Number.isFinite(t) && t > now);
  };
  if (!aired(own)) return { left: 0, airsAt: airTime(own.released) };
  const again = isWatched(own.season, own.episode);
  let left = 0;
  for (const e of list) {
    if (byOrder(e, from) < 0 || !aired(e)) continue;
    if (byOrder(e, from) > 0 && !again && isWatched(e.season, e.episode)) continue;
    left++;
  }
  return { left };
}

/** "5 left": what the badge says. */
export function leftLabel(left: number): string {
  return `${left} left`;
}

/** The same in full, for a screen reader and the tooltip. */
export function leftTitle(left: number): string {
  return `${left} aired episode${left === 1 ? '' : 's'} left to watch`;
}

/** "Airs today", "Airs Friday", "Airs 12 December": the day an episode that is waited for airs. */
export function airsLabel(airsAt: number, now: number, locale?: string): string {
  const day = dayWord(airsAt, now, undefined, locale);
  return `Airs ${day === 'Today' || day === 'Tomorrow' ? day.toLowerCase() : day}`;
}
