// What the Calendar screen (screens/library.tsx) decides before it draws: which episodes fall in
// the range it shows, and what to say when there are none. Kept apart from the screen so it can
// be checked without one.

export const DAY = 24 * 3600 * 1000;

export type CalendarRange = 'upcoming' | 'recent';

/**
 * Whether an episode airing at `at` belongs on the calendar at `now`: from a day back to six weeks
 * ahead for "Coming up" (today's episodes stay on it once they have aired), the last three weeks
 * for "Recently aired".
 */
export function inCalendarRange(range: CalendarRange, at: number, now: number): boolean {
  return range === 'upcoming' ? at >= now - DAY && at <= now + 45 * DAY : at < now && at >= now - 21 * DAY;
}

/** How the shows the calendar follows came back from the metadata addons. */
export interface CalendarCounts {
  /** Shows followed. */
  shows: number;
  /** Episodes in the range shown. */
  entries: number;
  /** Shows still being asked about for the first time. */
  loading: number;
  /** Shows whose request failed. */
  failed: number;
  /** Shows no metadata addon has. */
  missing: number;
}

/**
 * What the calendar draws: the list; or, with nothing in range, why. A list still filling in is
 * shown as it comes; with nothing yet, it is loading, not empty. When every show failed it did
 * not load, and when no addon knew any of them there are no dates to show: neither is "nothing
 * airing", which is only said once the shows were really looked at.
 */
export type CalendarView = 'no-shows' | 'list' | 'loading' | 'failed' | 'no-metadata' | 'empty';

export function calendarView({ shows, entries, loading, failed, missing }: CalendarCounts): CalendarView {
  if (shows <= 0) return 'no-shows';
  if (entries > 0) return 'list';
  if (loading > 0) return 'loading';
  if (failed >= shows) return 'failed';
  if (failed === 0 && missing >= shows) return 'no-metadata';
  return 'empty';
}
