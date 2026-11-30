// Where a profile's lists are kept besides this PC, and when its tracker is asked for news:
// the choices in Settings → Accounts worked out as plain values, so the sync engine and the
// settings page read the same answer. No requests are made here.
//
// What each tracker can hold was read from its published API reference on 2026-11-30 (see the
// notes on TRACKER_LISTS); nothing was tried against an account.

import type { Settings } from '../state/settings';
import type { TrackerId } from './types';

export type WatchlistSetting = Settings['tracking']['watchlist'];
export type FavouritesSetting = Settings['tracking']['favourites'];
export type SyncEvery = Settings['tracking']['syncEvery'];

/** What a tracker can hold besides history, progress and a watchlist. */
export interface TrackerLists {
  /** It has a favourites list ROVE can read and write. */
  favourites: boolean;
  /** Said in Settings beside the favourites choice: what it has, or why ROVE does not use it. */
  favouritesNote: string;
  /** It can mark a show as dropped. All four can. */
  dropped: boolean;
  /** What dropping a show does there. */
  droppedNote: string;
}

export const TRACKER_LISTS: Record<TrackerId, TrackerLists> = {
  // Trakt: POST /sync/favorites, POST /sync/favorites/remove, GET /sync/favorites/{type};
  // POST /users/hidden/dropped, …/remove, GET /users/hidden/dropped (trakt/trakt-api contracts).
  trakt: {
    favourites: true,
    favouritesNote: 'Trakt has a favourites list. It holds a limited number of titles (Trakt sets the limit per account); one that does not fit stays on this PC only.',
    dropped: true,
    droppedNote: 'Sent to Trakt as a dropped show, which hides it from progress there too.',
  },
  // Simkl: POST /lists/favorites exists, but its reference marks it beta and for PRO and VIP
  // accounts only, and documents no call that reads the list back; so it is not used.
  // Dropped is the `dropped` list of POST /sync/add-to-list (api.simkl.org).
  simkl: {
    favourites: false,
    favouritesNote: 'Simkl’s favourites are a beta feature for paid accounts, and its API has no documented way to read them back, so ROVE keeps your favourites on this PC.',
    dropped: true,
    droppedNote: 'Sent to Simkl by moving the show to its Dropped list; taking it up again moves it back to Watching.',
  },
  // MDBList: no favourites list in its reference. POST /sync/dropped, …/remove, GET /sync/dropped (beta).
  mdblist: {
    favourites: false,
    favouritesNote: 'MDBList has no favourites list, so ROVE keeps your favourites on this PC.',
    dropped: true,
    droppedNote: 'Sent to MDBList as a dropped show. MDBList only takes shows it has watch history for; others stay dropped on this PC.',
  },
  // PublicMetaDB: lists are `watchlist` or `custom`, nothing for favourites.
  // POST /api/external/dropped, DELETE …/dropped/:tmdbId/tv, GET …/dropped (publicmetadb.com/api-docs).
  pmdb: {
    favourites: false,
    favouritesNote: 'PublicMetaDB has a watchlist and custom lists but no favourites list, so ROVE keeps your favourites on this PC.',
    dropped: true,
    droppedNote: 'Sent to PublicMetaDB as a dropped show, which hides it from Up Next and its calendar there too.',
  },
};

/** What is connected, as far as lists go. */
export interface ListContext {
  /** The profile's tracker, when one is connected. */
  tracker: TrackerId | null;
  /** The MDBList key saved for reading lists (state/keys), when there is one. */
  mdblistKey: string | null;
}

/** Where watchlist changes go and where the list is read from. */
export type ListTarget = { kind: 'tracker'; id: TrackerId } | { kind: 'mdblist-key'; apiKey: string } | { kind: 'device' };

/**
 * The place the watchlist is kept besides this PC. "The tracker" with none connected, and
 * MDBList with no key saved, both come to this PC only: nothing is lost, it is just not sent.
 */
export function watchlistTarget(setting: WatchlistSetting, ctx: ListContext): ListTarget {
  if (setting === 'device') return { kind: 'device' };
  if (setting === 'mdblist') {
    // MDBList as the tracker is the same list, read with the rest of its sync.
    if (ctx.tracker === 'mdblist') return { kind: 'tracker', id: 'mdblist' };
    return ctx.mdblistKey ? { kind: 'mdblist-key', apiKey: ctx.mdblistKey } : { kind: 'device' };
  }
  return ctx.tracker ? { kind: 'tracker', id: ctx.tracker } : { kind: 'device' };
}

/** The place favourites are kept besides this PC: the tracker when it has such a list, else nowhere. */
export function favouritesTarget(setting: FavouritesSetting, ctx: ListContext): ListTarget {
  if (setting === 'tracker' && ctx.tracker && TRACKER_LISTS[ctx.tracker].favourites) return { kind: 'tracker', id: ctx.tracker };
  return { kind: 'device' };
}

/** Whether two targets are the same place (the same service; for a key, the same key). */
export function sameTarget(a: ListTarget, b: ListTarget): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'tracker') return a.id === (b as typeof a).id;
  if (a.kind === 'mdblist-key') return a.apiKey === (b as typeof a).apiKey;
  return true;
}

export interface DestinationChoice<T extends string> {
  value: T;
  label: string;
  /** Why it cannot be chosen now. */
  unavailable?: string;
}

const NAMES: Record<TrackerId, string> = { pmdb: 'PublicMetaDB', trakt: 'Trakt', simkl: 'Simkl', mdblist: 'MDBList' };

/** The places the watchlist can be kept, as Settings offers them. */
export function watchlistChoices(ctx: ListContext): DestinationChoice<WatchlistSetting>[] {
  const out: DestinationChoice<WatchlistSetting>[] = [{ value: 'tracker', label: ctx.tracker ? `${NAMES[ctx.tracker]} (your tracker)` : 'Your tracker', unavailable: ctx.tracker ? undefined : 'No tracker is connected.' }];
  // Offered only as "another service": with MDBList as the tracker it is the first choice already.
  if (ctx.tracker !== 'mdblist') out.push({ value: 'mdblist', label: 'MDBList', unavailable: ctx.mdblistKey ? undefined : 'Needs an MDBList key (Settings → Metadata, or Add a row → An MDBList list).' });
  out.push({ value: 'device', label: 'This PC only' });
  return out;
}

/** The places favourites can be kept. */
export function favouritesChoices(ctx: ListContext): DestinationChoice<FavouritesSetting>[] {
  const t = ctx.tracker;
  return [
    { value: 'device', label: 'This PC only' },
    { value: 'tracker', label: t ? `${NAMES[t]} (your tracker)` : 'Your tracker', unavailable: !t ? 'No tracker is connected.' : TRACKER_LISTS[t].favourites ? undefined : TRACKER_LISTS[t].favouritesNote },
  ];
}

// ---------- When the tracker is asked ----------

export interface SyncPlan {
  /** Fetch from the tracker when the profile opens. */
  atStart: boolean;
  /** Fetch again this often while ROVE is open. Null: not on a timer. */
  everyMs: number | null;
  /** Send a change to the tracker shortly after it is made. Off only for "when asked": changes then wait for Sync now. */
  sendChanges: boolean;
}

export function syncPlan(every: SyncEvery): SyncPlan {
  if (every === 'manual') return { atStart: false, everyMs: null, sendChanges: false };
  if (every === 'open') return { atStart: true, everyMs: null, sendChanges: true };
  const minutes = every === '60' ? 60 : every === '30' ? 30 : 15;
  return { atStart: true, everyMs: minutes * 60 * 1000, sendChanges: true };
}

/**
 * Whether coming back to the window is a moment to fetch: only on a timer plan, and only when a
 * whole interval has passed since the last sync (the timer may have been held back while the
 * window was hidden).
 */
export function dueOnFocus(plan: SyncPlan, lastSyncAt: number | null, now: number): boolean {
  return plan.everyMs !== null && now - (lastSyncAt ?? 0) >= plan.everyMs;
}

/** The plan in a sentence, for under the choice in Settings. */
export function syncPlanLine(every: SyncEvery): string {
  if (every === 'manual') return 'Nothing is fetched or sent until you press Sync now. What you watch meanwhile is kept here and goes out then.';
  if (every === 'open') return 'Your tracker is asked once, when ROVE opens. What you watch is still sent as you go.';
  return `Your tracker is asked when ROVE opens and every ${every === '60' ? 'hour' : `${every} minutes`} while it is open. It is first asked whether anything changed, so most of these cost one small request. What you watch is sent as you go.`;
}
