// Keeps a profile's local history in step with the tracker it chose (PublicMetaDB, Trakt, Simkl
// or MDBList). History is always kept locally; the tracker gets every change through the outbox,
// with retries and backoff, and its own history is pulled in as often as Settings → Accounts says
// (tracking/destinations syncPlan). The watchlist and the favourites can be kept somewhere other
// than the tracker, or on this PC only; dropped shows go to the tracker when it can hold them.

import { create } from 'zustand';
import { titleKey, tmdbTitleNumber, watchKey } from '../addons/ids';
import { pool } from '../lib/http';
import { secrets } from '../lib/native';
import { profileDoc, useProfiles } from '../state/profiles';
import { isDropOp, isFavouriteOp, isListOp, unmappedTitles, useHistory, type DroppedShow, type DropOp, type FavouriteOp, type LibraryItem, type ListOp, type OutboxOp, type WatchedEntry } from '../state/history';
import { useKeys } from '../state/keys';
import { settingsNow, useSettings } from '../state/settings';
import { adapterFor, TRACKER_IDS } from './adapters';
import { mdblistAdapter, mdblistWatchlist, mdblistWatchlistStamp } from './adapters/mdblist';
import { dueOnFocus, favouritesTarget, sameTarget, syncPlan, watchlistTarget, type FavouritesSetting, type ListContext, type ListTarget, type WatchlistSetting } from './destinations';
import { canonicalId, canonicalNow, setIdMapKey } from './idmap';
import { TrackerError, type DroppedEntry, type PullResult, type PushResult, type TrackerAccount, type TrackerAdapter, type TrackerId, type WatchlistEntry } from './types';

export type SyncState = 'off' | 'idle' | 'syncing' | 'error' | 'unauthorized';

interface TrackerState {
  account: TrackerAccount | null;
  /** The PublicMetaDB key when PublicMetaDB is the tracker (it also feeds id mapping and skip times). */
  apiKey: string | null;
  state: SyncState;
  message: string | null;
  lastSyncAt: number | null;
  counts: { resume: number; watched: number } | null;
  /** What went wrong keeping the watchlist on a service that is not the tracker (the MDBList key), when something did. */
  listNote: string | null;
  load: () => Promise<void>;
  /** Saves a signed-in account (checked by the caller) and syncs. */
  setAccount: (account: TrackerAccount) => Promise<void>;
  disconnect: () => Promise<void>;
}

const DOC = () => profileDoc('tracker');

let running: Promise<void> | null = null;
/** A sync asked for while one was running: it runs right after (a full one wins over a push). */
let again: 'full' | 'push' | null = null;
let pushTimer: number | undefined;
let pullTimer: number | undefined;
let backoffMs = 0;
/**
 * MDBList's "watchlist last changed" stamp from the last whole read of it with the key saved for
 * lists: the list is read again only once the stamp has moved. Kept for this run only.
 */
let keyList: { key: string; stamp: string } | null = null;
/**
 * Counts up whenever the profile or its tracker account changes. A sync started before the
 * change checks it after every wait and stops, so it never writes one profile's (or one
 * account's) data into another.
 */
let generation = 0;
/** After this many failed sends, with the tracker otherwise answering, a change is given up on. */
const MAX_TRIES = 6;
/** A list this long that the tracker suddenly reports as empty is taken as a bad answer, not as cleared. */
const SUSPICIOUS_EMPTY = 10;
/** A watched list that lacks at least this many of the marks the tracker held before, and at least this share of them, is taken the same way. */
const SUSPICIOUS_LOSS_MIN = 25;
const SUSPICIOUS_LOSS_SHARE = 0.5;

/** A different profile, account or no account from here on: what was running or waiting is void. */
function changedAccount(apiKey: string | null) {
  generation++;
  backoffMs = 0;
  again = null;
  keyList = null;
  window.clearTimeout(pushTimer);
  // What each tracker kept from its last pull (playback ids, list ids) was the other account's.
  for (const id of TRACKER_IDS) adapterFor(id).reset?.();
  setIdMapKey(apiKey);
}

/** What tells two accounts of one tracker apart, when anything does. */
const identity = (a: TrackerAccount) => a.apiKey ?? a.username ?? null;

export const useTracker = create<TrackerState>((set, get) => ({
  account: null,
  apiKey: null,
  state: 'off',
  message: null,
  lastSyncAt: null,
  counts: null,
  listNote: null,

  async load() {
    let account = await secrets.read<TrackerAccount>(DOC()).catch(() => null);
    if (!account) {
      // Profiles from before tracker choice kept a PublicMetaDB key on its own.
      const old = await secrets.read<{ apiKey?: string }>(profileDoc('pmdb')).catch(() => null);
      if (old?.apiKey) {
        account = { provider: 'pmdb', apiKey: old.apiKey };
        await secrets.write(DOC(), account);
        await secrets.remove(profileDoc('pmdb'));
      }
    }
    const apiKey = account?.provider === 'pmdb' ? account.apiKey ?? null : null;
    changedAccount(apiKey);
    set({ account, apiKey, state: account ? 'idle' : 'off', message: null, counts: null, lastSyncAt: null, listNote: null });
  },

  async setAccount(account) {
    const before = get().account;
    await secrets.write(DOC(), account);
    // "Synced" means "this account has it". Another account (or tracker) has none of it, and its
    // first pull must not take what it lacks for removed.
    const sameAccount = !!before && before.provider === account.provider && identity(before) !== null && identity(before) === identity(account);
    if (!sameAccount) useHistory.getState().forgetTracker();
    const apiKey = account.provider === 'pmdb' ? account.apiKey ?? null : null;
    changedAccount(apiKey);
    set({ account, apiKey, state: 'idle', message: null, counts: null });
    void syncNow();
  },

  async disconnect() {
    await secrets.remove(DOC());
    useHistory.getState().forgetTracker();
    changedAccount(null);
    set({ account: null, apiKey: null, state: 'off', message: null, counts: null, lastSyncAt: null });
  },
}));

export function trackerName(id: TrackerId | undefined) {
  return id ? adapterFor(id).name : 'No tracker';
}

/**
 * The account with a token that still works. Tokens are renewed in their last hour (Trakt's now
 * last a day, so "a day ahead" would renew on every sync and burn through refresh tokens).
 */
async function freshAccount(stale: () => boolean): Promise<TrackerAccount | null> {
  const account = useTracker.getState().account;
  if (!account) return null;
  const adapter = adapterFor(account.provider);
  if (!adapter.refresh || !account.expiresAt || account.expiresAt - Date.now() > 3600 * 1000) return account;
  const expired = account.expiresAt <= Date.now();
  try {
    const renewed = await adapter.refresh(account);
    if (stale()) return null;
    await secrets.write(DOC(), renewed);
    useTracker.setState({ account: renewed });
    return renewed;
  } catch (e) {
    // The current token is good for a while yet: carry on with it and renew next time.
    if (!expired) return account;
    // The tracker refused the refresh token (revoked, or already used): only signing in again helps.
    if (e instanceof TrackerError && e.kind === 'rejected') throw new TrackerError('unauthorized', `${adapter.name} did not renew the sign-in.`, e.status);
    throw e;
  }
}

interface PushReport {
  sent: number;
  /** Not sent, worth another try. */
  failed: OutboxOp[];
  /** Could not be matched to a title on the tracker (no id mapping yet). */
  unmatched: OutboxOp[];
  /** Refused by the tracker and dropped. */
  refused: number;
  /** The tracker could not be reached (or asked to slow down), so the rest was not attempted. */
  stopped: boolean;
}

/** A watchlist add or removal, through the adapter's watchlist calls. */
async function pushListOp(adapter: TrackerAdapter, account: TrackerAccount, op: ListOp): Promise<PushResult> {
  const title = { metaId: op.metaId, type: op.type, tmdbId: op.tmdbId, name: op.name };
  if (op.op === 'list-add') return adapter.watchlistAdd ? (await adapter.watchlistAdd(account, title)) ?? 'synced' : 'skip';
  if (!adapter.watchlistRemove) return 'skip';
  // With what has been watched here: on a tracker where taking a title off the list would take
  // its watch history too, the adapter leaves a watched title alone.
  const h = useHistory.getState();
  return (await adapter.watchlistRemove(account, title, { progress: h.progress, watched: h.watched })) ?? 'synced';
}

/** What is connected, as far as lists go (tracking/destinations). */
function listContext(): ListContext {
  return { tracker: useTracker.getState().account?.provider ?? null, mdblistKey: useKeys.getState().mdblistApiKey };
}

/** Where the profile's watchlist is kept besides this PC, as things are now. */
export const watchlistPlace = (): ListTarget => watchlistTarget(settingsNow().tracking.watchlist, listContext());
/** Where its favourites are. */
export const favouritesPlace = (): ListTarget => favouritesTarget(settingsNow().tracking.favourites, listContext());

/** The MDBList key standing in as an account, for the watchlist calls. */
const keyAccount = (apiKey: string): TrackerAccount => ({ provider: 'mdblist', apiKey });

/**
 * The watchlist is kept on MDBList with the key saved for lists and MDBList refused the key:
 * said in Settings, and the change waits (a new key, or another place for the list, lets it go).
 */
async function withListKey<T>(run: () => Promise<T>): Promise<T | 'wait'> {
  try {
    const out = await run();
    if (useTracker.getState().listNote) useTracker.setState({ listNote: null });
    return out;
  } catch (e) {
    // Refused for what it is (a title MDBList does not know): dropped like any refused change.
    if (e instanceof TrackerError && e.kind === 'rejected') throw e;
    const refused = e instanceof TrackerError && e.kind === 'unauthorized';
    useTracker.setState({ listNote: refused ? 'MDBList did not accept the key saved for lists, so your watchlist is not being sent there.' : 'MDBList could not be reached. Watchlist changes wait here and are sent at the next sync.' });
    return 'wait';
  }
}

/** A favourite added or taken off, through the tracker's favourites calls. */
async function pushFavouriteOp(adapter: TrackerAdapter, account: TrackerAccount, op: FavouriteOp): Promise<PushResult> {
  const title = { metaId: op.metaId, type: op.type, tmdbId: op.tmdbId, name: op.name };
  const call = op.op === 'fav-add' ? adapter.favouriteAdd : adapter.favouriteRemove;
  return call ? (await call(account, title)) ?? 'synced' : 'skip';
}

/** A show dropped or taken up again. A tracker that cannot hold that keeps nothing: it stays on this PC. */
async function pushDropOp(adapter: TrackerAdapter, account: TrackerAccount, op: DropOp): Promise<PushResult> {
  const title = { metaId: op.metaId, type: op.type, tmdbId: op.tmdbId, name: op.name };
  if (op.op === 'drop') return adapter.dropShow ? (await adapter.dropShow(account, { ...title, at: op.at })) ?? 'synced' : 'skip';
  return adapter.resumeShow ? (await adapter.resumeShow(account, title)) ?? 'synced' : 'skip';
}

/**
 * Sends one change to the place it belongs: history and dropped shows to the tracker, the
 * watchlist and the favourites to wherever Settings → Accounts keeps them. `wait` when that
 * place is not connected now; `skip` when the list is kept on this PC only.
 */
async function sendOp(op: OutboxOp, account: TrackerAccount | null): Promise<PushResult | 'wait'> {
  if (isListOp(op)) {
    const place = watchlistPlace();
    if (place.kind === 'mdblist-key') return withListKey(() => pushListOp(mdblistAdapter, keyAccount(place.apiKey), op));
    if (place.kind === 'tracker') return account ? pushListOp(adapterFor(account.provider), account, op) : 'wait';
    // On this PC only by choice: nothing to send. Otherwise its place is missing for now (no tracker, no key).
    return settingsNow().tracking.watchlist === 'device' ? 'skip' : 'wait';
  }
  if (isFavouriteOp(op)) {
    const place = favouritesPlace();
    if (place.kind === 'tracker') return account ? pushFavouriteOp(adapterFor(account.provider), account, op) : 'wait';
    // Kept here by choice, or the tracker has no such list. Chosen for a tracker that is not connected yet: it waits.
    return settingsNow().tracking.favourites === 'tracker' && !account ? 'wait' : 'skip';
  }
  if (!account) return 'wait';
  const adapter = adapterFor(account.provider);
  if (isDropOp(op)) return pushDropOp(adapter, account, op);
  const h = useHistory.getState();
  return adapter.push(account, op, { progress: h.progress, watched: h.watched });
}

/**
 * Sends the outbox, one change at a time. A change leaves the outbox only once the tracker has
 * it (or refused it), so closing the app in the middle loses nothing. One that fails stays for
 * the next run and does not hold up the others; when the tracker cannot be reached at all the
 * rest is not attempted.
 */
async function pushOutbox(account: TrackerAccount | null, stale: () => boolean): Promise<PushReport> {
  const name = account ? adapterFor(account.provider).name : 'MDBList';
  const report: PushReport = { sent: 0, failed: [], unmatched: [], refused: 0, stopped: false };
  const sig = (o: OutboxOp) => `${o.op}|${o.key}|${o.at}`;
  for (const op of useHistory.getState().outbox) {
    if (stale()) return report;
    const h = useHistory.getState();
    // Replaced by a newer change to the same key since this run began: that one goes next run.
    if (!h.outbox.some((o) => sig(o) === sig(op))) continue;
    try {
      const result = await sendOp(op, account);
      if (stale()) return report;
      // Its place is not connected right now: it waits, and holds nothing up.
      if (result === 'wait') continue;
      if (result === 'unmapped') {
        report.unmatched.push(op);
        continue;
      }
      const synced =
        result !== 'synced'
          ? undefined
          : op.op === 'resume'
            ? { progress: [op.key] }
            : op.op === 'watched'
              ? { watched: [op.key] }
              : op.op === 'list-add'
                ? { library: [op.key.slice('list:'.length)] }
                : op.op === 'fav-add'
                  ? { favourites: [op.key.slice('fav:'.length)] }
                  : op.op === 'drop'
                    ? { dropped: [op.key.slice('drop:'.length)] }
                    : undefined;
      useHistory.getState().settleOutbox({ done: [op], synced });
      report.sent++;
    } catch (e) {
      if (stale()) return report;
      if (e instanceof TrackerError && e.kind === 'unauthorized') throw e;
      if (e instanceof TrackerError && e.kind === 'rejected') {
        console.warn(`${name} refused a change; dropping it`, op.op, op.key, e.status);
        useHistory.getState().settleOutbox({ done: [op] });
        report.refused++;
        continue;
      }
      // No answer at all (offline, or told to slow down): the rest would fare no better.
      if (!(e instanceof TrackerError) || e.status === undefined || e.status === 429) {
        report.stopped = true;
        break;
      }
      report.failed.push(op);
    }
  }
  return report;
}

/**
 * The tracker's watchlist merged into the local one. Local-only additions stay, a removal not
 * sent yet stays removed, and a title this tracker had before but no longer lists was removed
 * there (only believed when its whole list arrived).
 */
function mergeWatchlist(items: WatchlistEntry[], complete: boolean) {
  mergeTitleList('library', items, complete);
}

/** The same for the favourites, which are kept the same way. */
function mergeFavourites(items: WatchlistEntry[], complete: boolean) {
  mergeTitleList('favourites', items, complete);
}

/** What `mergeTitleList` works out, without the store: the list as it should be now, or null when nothing changes. */
export function mergedTitleList(local: Record<string, LibraryItem>, items: WatchlistEntry[], complete: boolean, pending: Map<string, 'add' | 'remove'>): Record<string, LibraryItem> | null {
  const next: Record<string, LibraryItem> = {};
  for (const it of items) {
    if (!it.metaId) continue;
    const metaId = canonicalNow(it.metaId, it.type);
    const key = titleKey(metaId, it.type);
    if (pending.get(key) === 'remove') continue;
    const prev = local[key];
    // What is known here (art, the year, when it was added) stays; the tracker fills the gaps.
    next[key] = {
      ...it,
      ...prev,
      metaId,
      name: prev?.name ?? it.name,
      poster: prev?.poster ?? it.poster,
      tmdbId: prev?.tmdbId ?? it.tmdbId ?? tmdbTitleNumber(it.metaId) ?? undefined,
      addedAt: prev?.addedAt ?? it.addedAt ?? Date.now(),
      synced: true,
    };
  }
  const listed = Object.keys(next).length;
  const hadSynced = Object.values(local).filter((i) => i.synced).length;
  const believeAbsence = complete && !(listed === 0 && hadSynced >= SUSPICIOUS_EMPTY);
  for (const [key, item] of Object.entries(local)) {
    if (key in next) continue;
    const removedThere = believeAbsence && item.synced && !pending.has(key);
    if (!removedThere) next[key] = item;
  }
  // Most pulls change nothing: no write, and no re-render of every card, for those.
  const same = Object.keys(next).length === Object.keys(local).length && Object.entries(next).every(([k, v]) => local[k] && JSON.stringify(local[k]) === JSON.stringify(v));
  return same ? null : next;
}

function mergeTitleList(which: 'library' | 'favourites', items: WatchlistEntry[], complete: boolean) {
  const h = useHistory.getState();
  const prefix = which === 'library' ? 'list:' : 'fav:';
  const mine = which === 'library' ? isListOp : isFavouriteOp;
  const pending = new Map(h.outbox.filter(mine).map((o) => [o.key.slice(prefix.length), o.op.endsWith('remove') ? ('remove' as const) : ('add' as const)]));
  const next = mergedTitleList(h[which], items, complete, pending);
  if (!next) return;
  if (which === 'library') h.setLibrary(next);
  else h.setFavourites(next);
}

/**
 * The tracker's dropped shows merged into the ones kept here, by the same rules: a show dropped
 * only here stays, one taken up again here and not sent yet stays taken up, and a show this
 * tracker held as dropped and no longer lists was taken up again there (only believed when its
 * whole list arrived). Null when nothing changes.
 */
export function mergedDropped(local: Record<string, DroppedShow>, items: DroppedEntry[], complete: boolean, pending: Map<string, 'drop' | 'undrop'>): Record<string, DroppedShow> | null {
  const next: Record<string, DroppedShow> = {};
  for (const it of items) {
    if (!it.metaId || it.type !== 'series') continue;
    const metaId = canonicalNow(it.metaId, it.type);
    const key = titleKey(metaId, it.type);
    if (pending.get(key) === 'undrop') continue;
    const prev = local[key];
    next[key] = { ...prev, metaId, type: 'series', name: prev?.name ?? it.name, tmdbId: prev?.tmdbId ?? it.tmdbId ?? tmdbTitleNumber(it.metaId) ?? undefined, at: prev?.at ?? it.at ?? Date.now(), synced: true };
  }
  const listed = Object.keys(next).length;
  const hadSynced = Object.values(local).filter((i) => i.synced).length;
  const believeAbsence = complete && !(listed === 0 && hadSynced >= SUSPICIOUS_EMPTY);
  for (const [key, item] of Object.entries(local)) {
    if (key in next) continue;
    const resumedThere = believeAbsence && item.synced && !pending.has(key);
    if (!resumedThere) next[key] = item;
  }
  const same = Object.keys(next).length === Object.keys(local).length && Object.entries(next).every(([k, v]) => local[k] && JSON.stringify(local[k]) === JSON.stringify(v));
  return same ? null : next;
}

function mergeDropped(items: DroppedEntry[], complete: boolean) {
  const h = useHistory.getState();
  const pending = new Map(h.outbox.filter(isDropOp).map((o) => [o.key.slice('drop:'.length), o.op as 'drop' | 'undrop']));
  const next = mergedDropped(h.dropped, items, complete, pending);
  if (next) h.setDropped(next);
}
/**
 * Whether a pull's watched list looks cut short: most of what this tracker was known to hold is
 * suddenly not in it. A tracker that changes how it answers (pages where there was one list,
 * episodes only on request) otherwise reads as "the user unwatched nearly everything", and the
 * marks kept here would go. A real clear-out on the tracker's side is not followed either while
 * it looks like this; nothing is lost by that.
 */
export function watchedLooksCutShort(remote: Pick<PullResult, 'watched'>, local: Record<string, WatchedEntry>): boolean {
  const had = Object.values(local).filter((w) => w.synced);
  if (had.length < SUSPICIOUS_LOSS_MIN) return false;
  // Compared under the id history uses, as the merge does (state/history applyRemote).
  const listed = new Set(remote.watched.map((r) => watchKey(canonicalNow(r.metaId, r.type), r.season, r.episode)));
  const gone = had.filter((w) => !listed.has(w.key)).length;
  return gone >= SUSPICIOUS_LOSS_MIN && gone >= had.length * SUSPICIOUS_LOSS_SHARE;
}

/** A pull with the parts that look wrong marked incomplete, so nothing local is removed on their word. */
function guarded(remote: PullResult): PullResult {
  const h = useHistory.getState();
  const incomplete = new Set(remote.incomplete ?? []);
  const synced = (all: Record<string, { synced?: boolean }>) => Object.values(all).filter((e) => e.synced).length;
  if (remote.watched.length === 0 && synced(h.watched) >= SUSPICIOUS_EMPTY) incomplete.add('watched');
  if (remote.progress.length === 0 && synced(h.progress) >= SUSPICIOUS_EMPTY) incomplete.add('progress');
  if (!incomplete.has('watched') && watchedLooksCutShort(remote, h.watched)) {
    console.warn(`tracker pull: most of the ${synced(h.watched)} watched marks it held are missing from its answer; nothing is removed here`);
    incomplete.add('watched');
  }
  return incomplete.size ? { ...remote, incomplete: [...incomplete] } : remote;
}

let resolving = false;

/**
 * Asks for the IMDb id of every title still kept under a `tmdb:` id, a few at a time, in the
 * background. Each answer moves that title's entries over (the history store listens to the id
 * map). A title that gets no answer stays exactly as it is and is asked about again later.
 */
export async function resolveHistoryIds(): Promise<void> {
  if (resolving) return;
  resolving = true;
  const gen = generation;
  try {
    const titles = unmappedTitles(useHistory.getState());
    await pool(titles, 4, async (t) => {
      if (gen === generation) await canonicalId(t.metaId, t.type);
    });
    if (gen === generation) useHistory.getState().rekey();
  } catch (e) {
    console.warn('id lookup for history failed', e);
  } finally {
    resolving = false;
  }
}

async function run(kind: 'full' | 'push') {
  const gen = generation;
  const profile = useProfiles.getState().activeId;
  // The profile id changes the moment another profile is picked, before its data has loaded.
  const stale = () => gen !== generation || profile !== useProfiles.getState().activeId;
  const first = useTracker.getState().account;
  // With no tracker there is still something to do when the watchlist is kept on MDBList by its key.
  if (!first && watchlistPlace().kind !== 'mdblist-key') return;
  const name = first ? trackerName(first.provider) : 'MDBList';
  if (first) useTracker.setState({ state: 'syncing', message: null });
  try {
    const account = first ? await freshAccount(stale) : null;
    if ((first && !account) || stale()) return;
    const report = await pushOutbox(account, stale);
    if (stale()) return;
    // The pull goes ahead whatever the push did: one change that keeps failing must not stop
    // everything the tracker has from arriving.
    let pulled = false;
    let cutShort = false;
    if (kind === 'full' && account) {
      const pulledAt = Date.now();
      const pulledNow = await adapterFor(account.provider).pull(account);
      if (stale()) return;
      const h = useHistory.getState();
      // The pull has just looked up the IMDb id of every title: local entries move there first,
      // so both sides meet under the same key (for the check of the answer as for the merge).
      h.rekey();
      const remote = guarded(pulledNow);
      // The adapter thought its watched list whole and the check did not: worth saying.
      cutShort = !pulledNow.incomplete?.includes('watched') && pulledNow.watched.length > 0 && !!remote.incomplete?.includes('watched');
      h.applyRemote(remote, pulledAt);
      // The tracker's lists are merged in only where this profile keeps that list with the tracker:
      // a watchlist kept on this PC (or elsewhere) is neither filled nor emptied by it.
      if (remote.watchlist && watchlistPlace().kind === 'tracker') mergeWatchlist(remote.watchlist, !remote.incomplete?.includes('watchlist'));
      if (remote.favourites && favouritesPlace().kind === 'tracker') mergeFavourites(remote.favourites, !remote.incomplete?.includes('favourites'));
      if (remote.dropped) mergeDropped(remote.dropped, !remote.incomplete?.includes('dropped'));
      useTracker.setState({ counts: remote.counts });
      pulled = true;
      void resolveHistoryIds();
    }
    if (kind === 'full') {
      const place = watchlistPlace();
      if (place.kind === 'mdblist-key') {
        await pullKeyWatchlist(place.apiKey, stale);
        if (stale()) return;
      }
    }
    // The tracker answered (a pull, or another change went through), so what failed is about the
    // change itself: count the try, and give up on a change that has used all of them.
    let spent: OutboxOp[] = [];
    if (pulled || report.sent > 0) {
      const tried = [...report.failed, ...report.unmatched];
      spent = tried.filter((o) => (o.tries ?? 0) + 1 >= MAX_TRIES);
      if (spent.length) console.warn(`${name}: giving up on ${spent.length} change(s) that could not be sent`, spent.map((o) => `${o.op} ${o.key}`));
      useHistory.getState().settleOutbox({ failed: tried.filter((o) => !spent.includes(o)), done: spent });
    }
    const waiting = report.failed.filter((o) => !spent.includes(o)).length;
    if (report.stopped) throw new TrackerError('retry', `Changes are waiting to be sent to ${name}.`);
    if (waiting > 0) throw new TrackerError('retry', `${waiting} change(s) could not be sent to ${name}.`);
    backoffMs = 0;
    const notes = [
      report.unmatched.length ? `${report.unmatched.length} change(s) could not be matched to a title on ${name} and were not sent.` : null,
      report.refused ? `${name} refused ${report.refused} change(s).` : null,
      cutShort ? `${name} listed far less watched history than it held before, so nothing was removed here.` : null,
    ].filter(Boolean);
    if (account) useTracker.setState({ state: 'idle', lastSyncAt: Date.now(), message: notes.length ? notes.join(' ') : null });
    else useTracker.setState({ lastSyncAt: Date.now() });
  } catch (e) {
    if (stale()) return;
    // No tracker: only the watchlist's own place was being synced, and its trouble is said beside that setting.
    if (!first) return void useTracker.setState({ listNote: e instanceof TrackerError ? e.message : 'MDBList could not be reached.' });
    if (e instanceof TrackerError && e.kind === 'unauthorized') {
      useTracker.setState({ state: 'unauthorized', message: `${name} no longer accepts this sign-in. Connect again in Settings → Accounts.` });
      return;
    }
    const wait = e instanceof TrackerError && e.retryAt ? Math.max(30000, e.retryAt - Date.now()) : 0;
    backoffMs = Math.min(Math.max(wait, backoffMs ? backoffMs * 2 : 30000), 15 * 60 * 1000);
    const message = e instanceof TrackerError ? e.message : `Could not reach ${name}.`;
    useTracker.setState({ state: 'error', message: `${message} Retrying in ${Math.round(backoffMs / 1000)} s.` });
    window.clearTimeout(pushTimer);
    pushTimer = window.setTimeout(() => void syncNow(), backoffMs);
  }
}

/**
 * Pull and push now. While a run is going the request is noted and runs right after it, so
 * "Sync now" during a push still pulls, and a change made mid-run is not left waiting.
 */
export function syncNow(kind: 'full' | 'push' = 'full'): Promise<void> {
  if (running) {
    if (kind === 'full' || !again) again = kind;
    return running;
  }
  running = run(kind).finally(() => {
    running = null;
    const next = again;
    again = null;
    if (next && canSync()) void syncNow(next);
  });
  return running;
}

/** Whether there is anywhere to sync with: a tracker, or the MDBList key the watchlist is kept with. */
const canSync = () => !!useTracker.getState().account || watchlistPlace().kind === 'mdblist-key';

/**
 * The watchlist kept on MDBList with the key saved for lists, read and merged in. MDBList is
 * first asked when the list last changed, and the list is read only when that has moved since
 * the last whole read. Trouble is said beside the setting and stops nothing else.
 */
async function pullKeyWatchlist(apiKey: string, stale: () => boolean) {
  try {
    const account = keyAccount(apiKey);
    const stamp = await mdblistWatchlistStamp(account);
    if (stale() || (stamp && keyList && keyList.key === apiKey && keyList.stamp === stamp)) return;
    const list = await mdblistWatchlist(account);
    if (stale()) return;
    if (!list) return void useTracker.setState({ listNote: 'MDBList did not send your watchlist. It is asked again at the next sync.' });
    mergeWatchlist(list.items, list.complete);
    keyList = stamp && list.complete ? { key: apiKey, stamp } : null;
    if (useTracker.getState().listNote) useTracker.setState({ listNote: null });
  } catch (e) {
    if (stale()) return;
    const refused = e instanceof TrackerError && e.kind === 'unauthorized';
    useTracker.setState({ listNote: refused ? 'MDBList did not accept the key saved for lists, so your watchlist is not being read from there.' : 'MDBList could not be reached. Your watchlist is read again at the next sync.' });
  }
}

/**
 * The watchlist or the favourites are about to be kept somewhere else. Nothing is moved: what
 * the old place holds stays there, what is here stays here. What is forgotten is which titles
 * the old place had (so the new place's first answer removes nothing here), and changes still
 * waiting to go to the old place (so they do not land in the new one). The new place's own list
 * is added to this one at the sync that follows.
 */
export function changeListPlace(list: 'watchlist', to: WatchlistSetting): void;
export function changeListPlace(list: 'favourites', to: FavouritesSetting): void;
export function changeListPlace(list: 'watchlist' | 'favourites', to: WatchlistSetting | FavouritesSetting): void {
  const before = list === 'watchlist' ? watchlistPlace() : favouritesPlace();
  placeBeingChanged = true;
  try {
    useSettings.getState().set('tracking', list === 'watchlist' ? { watchlist: to as WatchlistSetting } : { favourites: to as FavouritesSetting });
  } finally {
    placeBeingChanged = false;
  }
  placeChanged(list, before, list === 'watchlist' ? watchlistPlace() : favouritesPlace());
}

/** True while `changeListPlace` writes the setting: it sees to the change itself. */
let placeBeingChanged = false;

/** What follows from a list being kept at `after` where it was kept at `before`. */
function placeChanged(list: 'watchlist' | 'favourites', before: ListTarget, after: ListTarget) {
  // The same place under another name (MDBList as "the tracker" and as "MDBList"): nothing changes.
  if (sameTarget(before, after)) return;
  useHistory.getState().forgetListSync(list === 'watchlist' ? 'library' : 'favourites');
  if (list === 'watchlist') {
    keyList = null;
    useTracker.setState({ listNote: null });
  }
  if (after.kind !== 'device' && canSync()) void syncNow('full');
}

/**
 * Sends the titles that are only on this PC to the place the list is kept: an add for each, as
 * if it had just been added. The number queued. Nothing is taken off anywhere.
 */
export function sendListToPlace(list: 'watchlist' | 'favourites'): number {
  const place = list === 'watchlist' ? watchlistPlace() : favouritesPlace();
  if (place.kind === 'device') return 0;
  const n = useHistory.getState().sendUnsynced(list === 'watchlist' ? 'library' : 'favourites');
  if (n && canSync()) void syncNow('push');
  return n;
}

/** Starts background sync for the active profile; returns a stop function. */
export function startSync(): () => void {
  const plan = () => syncPlan(settingsNow().tracking.syncEvery);
  const sig = (o: OutboxOp) => `${o.op}|${o.key}|${o.at}`;
  let seen = new Set(useHistory.getState().outbox.map(sig));
  const unsub = useHistory.subscribe((s, prev) => {
    if (s.outbox === prev.outbox) return;
    // Only a new change starts a push. Changes leaving the outbox as they are sent do not.
    const fresh = s.outbox.some((o) => !seen.has(sig(o)));
    seen = new Set(s.outbox.map(sig));
    // Set to sync only when asked: the change waits in the outbox for Sync now.
    if (fresh && canSync() && plan().sendChanges) {
      window.clearTimeout(pushTimer);
      pushTimer = window.setTimeout(() => void syncNow('push'), 4000);
    }
  });
  // History written before every title had one id: look the rest up now, without holding anything up.
  void resolveHistoryIds();
  const tick = () => {
    if (canSync() && document.visibilityState !== 'hidden') void syncNow('full');
  };
  // The timer follows the setting, also when it is changed while ROVE is open.
  const arm = () => {
    window.clearInterval(pullTimer);
    const every = plan().everyMs;
    pullTimer = every ? window.setInterval(tick, every) : undefined;
  };
  arm();
  const unsubSettings = useSettings.subscribe((s, prev) => {
    const now = s.settings.tracking;
    const was = prev.settings.tracking;
    if (now.syncEvery !== was.syncEvery) arm();
    // A list's place changed some other way than by its own control (the section was reset, or
    // an undo put it back): the same care is taken.
    if (placeBeingChanged) return;
    const ctx = listContext();
    if (now.watchlist !== was.watchlist) placeChanged('watchlist', watchlistTarget(was.watchlist, ctx), watchlistTarget(now.watchlist, ctx));
    if (now.favourites !== was.favourites) placeChanged('favourites', favouritesTarget(was.favourites, ctx), favouritesTarget(now.favourites, ctx));
  });
  const firstTick = plan().atStart ? window.setTimeout(tick, 1500) : undefined;
  const onFocus = () => {
    if (dueOnFocus(plan(), useTracker.getState().lastSyncAt, Date.now())) tick();
  };
  window.addEventListener('focus', onFocus);
  return () => {
    unsub();
    unsubSettings();
    window.clearInterval(pullTimer);
    window.clearTimeout(pushTimer);
    window.clearTimeout(firstTick);
    window.removeEventListener('focus', onFocus);
  };
}

/** Which profile the tracker state belongs to, for screens that show it. */
export function trackerProfileId() {
  return useProfiles.getState().activeId;
}
