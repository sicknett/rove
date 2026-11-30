// Settings → Data → "Clear, one thing at a time": what each button removes, how much of it there
// is, what its confirmation says, and the removing itself. Kept apart from the page so each
// action can be checked without one: the stores it reaches are handed in (`ClearDeps`), and
// data.tsx hands in the real ones.
//
// Nothing here touches a tracker. Where a tracker would bring something back at its next sync,
// the confirmation says so.

export type ClearId = 'cache' | 'idmap' | 'recs' | 'links' | 'resume' | 'shuffle' | 'searches' | 'all';

export interface ClearDeps {
  docs: { read: <T>(name: string) => Promise<T | null>; write: (name: string, value: unknown) => Promise<void>; remove: (name: string) => Promise<void> };
  /** The open profile's name for a document kept per profile. */
  profileDoc: (base: string) => string;
  /** Lists, catalogs and details held in memory (the query cache and the request cache). */
  memory: { count: () => number; clear: () => void };
  /** Ratings fetched for title pages. */
  ratings: { clear: () => Promise<void> };
  /** The names and pictures remembered for titles in history. */
  cards: { count: () => number; clear: () => number };
  idmap: { count: () => number; clear: () => Promise<number> };
  /**
   * The rows made from history. `hidden` is how many titles are marked Not interested, or null
   * when the rows are not loaded (their switch is off): the count is then read from their file.
   */
  recs: { hidden: () => number | null; flush: () => void; reload: () => Promise<void> };
  /** Links that worked last time. */
  links: { flush: () => Promise<void>; reload: () => Promise<void> };
  resume: { count: () => number; clear: () => number };
  /** Shuffle rounds: which episodes of each show "Play a random episode" has already played. `clear` empties them, in memory too. */
  shuffle: { clear: () => Promise<void> };
  /** Search screens waiting in history, which hold the recent searches they loaded. */
  searchScreens: { close: () => void };
}

export interface ClearCounts {
  /** Lists, catalogs and details in memory. */
  cached: number;
  /** Names and pictures remembered for titles. */
  pictures: number;
  ids: number;
  notInterested: number;
  links: number;
  resume: number;
  /** Shows with a shuffle round under way. */
  shuffled: number;
  searches: number;
  /** Recent questions to the assistant. */
  asks: number;
}

interface RecsFile {
  hidden?: Record<string, unknown>;
}
interface ShuffleFile {
  shows?: Record<string, unknown>;
}
interface LinksFile {
  byVideo?: Record<string, unknown>;
  bingeByTitle?: Record<string, unknown>;
}

const sizeOf = (v: unknown) => (v && typeof v === 'object' ? Object.keys(v).length : 0);
const listOf = (v: unknown) => (Array.isArray(v) ? v.length : 0);

/** How much there is of each thing, read now. */
export async function readCounts(d: ClearDeps): Promise<ClearCounts> {
  await d.links.flush().catch(() => undefined);
  const [recs, links, searches, asks, shuffle] = await Promise.all([
    d.recs.hidden() === null ? d.docs.read<RecsFile>(d.profileDoc('recs')).catch(() => null) : Promise.resolve(null),
    d.docs.read<LinksFile>(d.profileDoc('links')).catch(() => null),
    d.docs.read<unknown>(d.profileDoc('searches')).catch(() => null),
    d.docs.read<unknown>(d.profileDoc('asks')).catch(() => null),
    d.docs.read<ShuffleFile>(d.profileDoc('shuffle')).catch(() => null),
  ]);
  return {
    cached: d.memory.count(),
    pictures: d.cards.count(),
    ids: d.idmap.count(),
    notInterested: d.recs.hidden() ?? sizeOf(recs?.hidden),
    links: sizeOf(links?.byVideo),
    resume: d.resume.count(),
    shuffled: sizeOf(shuffle?.shows),
    searches: listOf(searches),
    asks: listOf(asks),
  };
}

// ---------- The removing ----------

/** Cached lists and artwork: everything fetched that is held in memory, the ratings, and the names and pictures remembered for titles. */
export async function clearCache(d: ClearDeps): Promise<void> {
  d.memory.clear();
  await d.ratings.clear();
  d.cards.clear();
}

export async function clearIdMap(d: ClearDeps): Promise<void> {
  await d.idmap.clear();
}

/**
 * The rows made for you: what they were worked out from, and (unless `keepNotInterested`) the
 * titles marked Not interested. What was waiting to be saved goes out first, so it cannot land
 * on top; then the rows are loaded again from the emptied files and rebuild themselves.
 */
export async function clearRecommendations(d: ClearDeps, opts: { keepNotInterested?: boolean } = {}): Promise<void> {
  d.recs.flush();
  const name = d.profileDoc('recs');
  const kept = opts.keepNotInterested ? (await d.docs.read<RecsFile>(name).catch(() => null))?.hidden : undefined;
  if (kept && sizeOf(kept)) await d.docs.write(name, { version: 1, taste: null, because: null, hidden: kept, tmdbOf: {}, facts: {}, hero: null });
  else await d.docs.remove(name);
  await d.docs.remove(d.profileDoc('recs-cache'));
  await d.recs.reload();
}

/** Remembered links: the link that worked last time for each video, and the release each show was on. */
export async function clearLinks(d: ClearDeps): Promise<void> {
  await d.links.flush();
  await d.docs.write(d.profileDoc('links'), { byVideo: {}, bingeByTitle: {} });
  await d.links.reload();
}

export async function clearResume(d: ClearDeps): Promise<number> {
  return d.resume.clear();
}

/** Shuffle history: every show's round starts afresh. */
export async function clearShuffle(d: ClearDeps): Promise<void> {
  await d.shuffle.clear();
}

/** Recent searches, and recent questions to the assistant. */
export async function clearSearches(d: ClearDeps): Promise<void> {
  await d.docs.write(d.profileDoc('searches'), []);
  await d.docs.write(d.profileDoc('asks'), []);
  // A Search screen waiting in history still shows the list it loaded: it is closed, and opens fresh.
  d.searchScreens.close();
}

/**
 * Everything that is a copy of something fetched. Not what the person chose or did: titles
 * marked Not interested, shuffle rounds, recent searches, resume points and the history itself all stay.
 */
export async function clearEverythingCached(d: ClearDeps): Promise<void> {
  await clearCache(d);
  await clearIdMap(d);
  await clearRecommendations(d, { keepNotInterested: true });
  await clearLinks(d);
}

export async function runClear(id: ClearId, d: ClearDeps): Promise<void> {
  if (id === 'cache') return clearCache(d);
  if (id === 'idmap') return clearIdMap(d);
  if (id === 'recs') return clearRecommendations(d);
  if (id === 'links') return clearLinks(d);
  if (id === 'resume') return void (await clearResume(d));
  if (id === 'shuffle') return clearShuffle(d);
  if (id === 'searches') return clearSearches(d);
  return clearEverythingCached(d);
}

// ---------- What each one says ----------

const n = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString()} ${count === 1 ? one : many}`;

export interface ClearText {
  /** The catalog entry the button sits in. */
  settingId: string;
  button: string;
  /** How much there is, beside the button. */
  count: string;
  /** Nothing to clear: the button is off, and this says why. */
  empty: boolean;
  title: string;
  /** Exactly what goes. */
  goes: string;
  /** What does not, and whether anything brings back what went. */
  after: string;
  /** Said once it is done. */
  done: string;
}

/**
 * What a clear button and its confirmation say, for the counts as they are and the tracker that
 * is connected (its name, or null).
 */
export function clearText(id: ClearId, c: ClearCounts, tracker: string | null): ClearText {
  switch (id) {
    case 'cache':
      return {
        settingId: 'data.cache',
        button: 'Clear…',
        count: `${n(c.cached, 'list or page', 'lists and pages')} in memory · ${n(c.pictures, 'title')} with a remembered name and picture`,
        empty: c.cached + c.pictures === 0,
        title: 'Clear cached lists and artwork?',
        goes: `The catalogs, lists, title details and ratings ROVE has fetched (${n(c.cached, 'list or page', 'lists and pages')} in memory), and the names and pictures it remembers for ${n(c.pictures, 'title')} in your history and lists.`,
        after: 'Everything is fetched again from your addons and TMDB as you browse; until it is, some posters are blank. Your history, watchlist, favourites and settings are not touched. None of this is kept on a tracker.',
        done: 'Cached lists and artwork cleared',
      };
    case 'idmap':
      return {
        settingId: 'data.clearIdMap',
        button: 'Clear…',
        count: `${n(c.ids, 'title')} matched`,
        empty: c.ids === 0,
        title: 'Clear the id map?',
        goes: `The ${n(c.ids, 'match', 'matches')} ROVE has learned between a title’s IMDb id and its TMDB number.`,
        after: `Nothing in your history moves or is lost. Each title is looked up again the next time it is needed, so the next ${tracker ? `sync with ${tracker}` : 'visit to Home'} takes longer. A tracker does not bring these back; they are worked out afresh.`,
        done: 'Id map cleared',
      };
    case 'recs':
      return {
        settingId: 'data.clearRecs',
        button: 'Clear…',
        count: `${n(c.notInterested, 'title')} marked Not interested`,
        empty: false,
        title: 'Clear recommendations and “Not interested”?',
        goes: `What the rows made for you were worked out from (your taste profile and TMDB’s answers for them), and the ${n(c.notInterested, 'title')} you marked Not interested.`,
        after: `The rows are worked out again from your history the next time Home opens, and may look different. ${c.notInterested ? 'Titles you marked Not interested can be recommended again. ' : ''}Your history itself is not touched, and none of this is kept on a tracker.`,
        done: 'Recommendations cleared',
      };
    case 'links':
      return {
        settingId: 'data.clearLinks',
        button: 'Clear…',
        count: n(c.links, 'link'),
        empty: c.links === 0,
        title: 'Clear remembered links?',
        goes: `The ${n(c.links, 'link')} that worked the last time you played something, and which release each show was on.`,
        after: 'The next time you press Play, ROVE asks your addons for sources again instead of starting at once. Your resume points stay. None of this is kept on a tracker.',
        done: 'Remembered links cleared',
      };
    case 'resume':
      return {
        settingId: 'data.clearResume',
        button: 'Clear…',
        count: n(c.resume, 'resume point'),
        empty: c.resume === 0,
        title: 'Clear resume points?',
        goes: `The ${n(c.resume, 'place', 'places')} you stopped at partway through a film or an episode, on this PC. Those titles leave Continue Watching.`,
        after: tracker
          ? `Watched marks, your watchlist and your favourites stay. ${tracker} is not touched: at the next sync it brings back the positions it holds. To be rid of one for good, use Remove from Continue Watching on its card, which clears it on ${tracker} too.`
          : 'Watched marks, your watchlist and your favourites stay. No tracker is connected, so nothing brings these back.',
        done: 'Resume points cleared',
      };
    case 'shuffle':
      return {
        settingId: 'data.clearShuffle',
        button: 'Clear…',
        count: `${n(c.shuffled, 'show')} with a round under way`,
        empty: c.shuffled === 0,
        title: 'Clear shuffle history?',
        goes: `Which episodes “Play a random episode” has already played, for ${n(c.shuffled, 'show')}.`,
        after: 'The next shuffle of each show starts a new round, so an episode it played lately can come up again. Nothing you watched is unmarked. This is kept only on this PC, so nothing brings it back.',
        done: 'Shuffle history cleared',
      };
    case 'searches':
      return {
        settingId: 'data.clearSearches',
        button: 'Clear…',
        count: c.asks ? `${n(c.searches, 'search', 'searches')} · ${n(c.asks, 'question')} to the assistant` : n(c.searches, 'search', 'searches'),
        empty: c.searches + c.asks === 0,
        title: 'Clear recent searches?',
        goes: `Your ${n(c.searches, 'recent search', 'recent searches')}${c.asks ? ` and your ${n(c.asks, 'recent question')} to the assistant` : ''}.`,
        after: 'They are kept only on this PC, so nothing brings them back. An open Search screen is closed.',
        done: 'Recent searches cleared',
      };
    case 'all':
      return {
        settingId: 'data.clearAllCached',
        button: 'Clear everything cached…',
        count: 'the four caches above, at once',
        empty: false,
        title: 'Clear everything cached?',
        goes: 'Every copy of something ROVE fetched: cached lists, details, ratings, names and pictures; the id map; what the rows made for you were worked out from; and remembered links.',
        after: `Kept: your watch history, resume points, watchlist, favourites, dropped shows, titles marked Not interested, shuffle history, recent searches and every setting. Everything cleared is fetched or worked out again, so Home and the next ${tracker ? `sync with ${tracker}` : 'Play'} are slower once. None of it is kept on a tracker.`,
        done: 'Everything cached is cleared',
      };
  }
}

/** The buttons, in the order the page lists them. */
export const CLEAR_ORDER: ClearId[] = ['cache', 'idmap', 'recs', 'links', 'resume', 'shuffle', 'searches', 'all'];
