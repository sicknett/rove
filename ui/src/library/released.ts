// Whether a title is out yet, and the one filter Home's rows and banner use to leave out the
// ones that are not (Settings → Home layout, "Hide what is not out yet"). The watchlist,
// Continue Watching, Upcoming, the Calendar and Search do not use it: there a title that is not
// out is the point.

import { useMemo } from 'react';
import { useSettings } from '../state/settings';
import { airTime } from './continue';

/**
 * What a title may say about its release, whichever shape it came in: an addon's card
 * (`released`, `releaseInfo`, `year`), a TMDB title (`date`, `release_date`, `first_air_date`).
 */
export interface Dated {
  released?: string | null;
  releaseInfo?: string | null;
  year?: string | number | null;
  date?: string | null;
  release_date?: string | null;
  first_air_date?: string | null;
}

/**
 * When a title comes out, as a time on this PC. A date is that calendar day here (library/continue
 * `airTime`). A year alone stands for its first day: enough to tell a title of a coming year
 * from one of this year or before. Null when nothing says.
 */
export function releaseTime(t: Dated): number | null {
  for (const text of [t.released, t.date, t.release_date, t.first_air_date]) {
    if (!text) continue;
    const at = airTime(text);
    if (Number.isFinite(at)) return at;
  }
  // "2027", "2027-", "2025-2027": the year it started.
  const year = /^\s*(\d{4})\b/.exec(String(t.releaseInfo ?? t.year ?? ''));
  return year ? new Date(Number(year[1]), 0, 1).getTime() : null;
}

/** Not out yet: its release is known and still to come. A title that says nothing counts as out. */
export function notOutYet(t: Dated, now = Date.now()): boolean {
  const at = releaseTime(t);
  return at !== null && at > now;
}

/**
 * `items` without the titles that are not out yet, when `hide` is on. The same array comes back
 * when nothing is left out, so a row that loses nothing is not drawn again.
 */
export function releasedOnly<T extends Dated>(items: T[], hide: boolean, now = Date.now()): T[] {
  if (!hide || !items.some((t) => notOutYet(t, now))) return items;
  return items.filter((t) => !notOutYet(t, now));
}

/** Whether the profile keeps unreleased titles out of Home's rows and the banner. */
export function useHideUnreleased(): boolean {
  return useSettings((s) => s.settings.homeRows.hideUnreleased);
}

/** `releasedOnly` by the profile's setting, for a row or the banner on Home. */
export function useReleasedOnly<T extends Dated>(items: T[]): T[] {
  const hide = useHideUnreleased();
  return useMemo(() => releasedOnly(items, hide), [items, hide]);
}
