// What "Add a row" offers: everything that could be a row on Home and is not one now, in groups,
// each with a line saying what it is. Worked out from what is installed and what Home already
// has; nothing is asked of any addon or service to build the list.

import { catalogKey, catalogNeeds, genreOptions } from '../../../addons/client';
import type { InstalledAddon, ManifestCatalog } from '../../../addons/types';
import type { ListProviderId } from '../../../lists/types';
import { sourceKey, type CollectionSource } from '../../../state/collections';

/** Live channels have no page or player in ROVE (addons/client canOpenType). */
const LIVE_TYPES = new Set(['tv', 'channel', 'events']);

export const typeLabel = (t: string) => (t === 'movie' ? 'Movies' : t === 'series' ? 'Shows' : t ? t[0].toUpperCase() + t.slice(1) : '');

/** A catalog row's name on Home: "Popular · Movies", and with a genre "Popular · Movies · Comedy". */
export const catalogRowTitle = (catalog: Pick<ManifestCatalog, 'name' | 'type'>, genre?: string | null) => [catalog.name, typeLabel(catalog.type), genre].filter(Boolean).join(' · ');

export type AddCandidate =
  /** A row that exists and is switched off: it comes back in its place. */
  | { id: string; kind: 'show'; key: string; title: string; detail: string }
  /** The rows made from the profile's history, all of them, while their switch is off. */
  | { id: string; kind: 'smart-on'; title: string; detail: string; blocked?: string }
  /**
   * An addon's catalog that is not a row. `plain` is whether it can be added as it is; `genres`
   * are the genres (or years) it can be narrowed to and that are not rows already. A catalog
   * that only works with a genre has `plain: false`.
   */
  | { id: string; kind: 'catalog'; title: string; detail: string; addonId: string; addonName: string; type: string; catalogId: string; catalogName: string; plain: boolean; genres: string[]; genreWord: 'genre' | 'year' }
  /** One of TMDB's own running lists (trending, popular, top rated, in cinemas, on air today). */
  | { id: string; kind: 'tmdb-chart'; chart: TmdbChart; title: string; detail: string; blocked?: string }
  /** A TMDB list or film collection, by its link or number: found first, then named and added. */
  | { id: string; kind: 'tmdb-link'; title: string; detail: string; blocked?: string }
  /** Handed to the Import lists dialog, opened on this provider. */
  | { id: string; kind: 'import'; provider: ListProviderId; title: string; detail: string; state: string; ready: boolean }
  /** Handed to Discover, where a search is saved to Home. */
  | { id: string; kind: 'discover'; title: string; detail: string }
  | { id: string; kind: 'collection'; title: string; detail: string };

export interface AddGroup {
  id: 'hidden' | 'made' | 'catalogs' | 'tmdb' | 'lists' | 'search' | 'collections';
  title: string;
  items: AddCandidate[];
}

export interface CandidateInput {
  /** Every row that exists now, top to bottom, with whether it is switched on. */
  rows: { key: string; title: string; detail: string; enabled: boolean }[];
  /** Addons whose catalogs may be shown (addons/client canBrowse), in the user's order. Media servers are left out: all of theirs are rows already. */
  addons: InstalledAddon[];
  /** The sources of the lists that are rows now. */
  listSources: CollectionSource[];
  smart: {
    /** The switch in Settings → Home layout. */
    on: boolean;
    /** Whether there is a TMDB key to make them with. */
    tmdbKey: boolean;
  };
  providers: { id: ListProviderId; name: string; ready: boolean; summary: string; missing?: string }[];
}

export interface TmdbChart {
  /** What TMDB calls it (meta/tmdbSources `fetchTmdbChart`). */
  chart: 'trending_week' | 'trending_day' | 'popular' | 'top_rated' | 'now_playing' | 'airing_today';
  media: 'movie' | 'tv';
  title: string;
  detail: string;
}

/** TMDB's running lists, in the order they are offered. */
export const TMDB_CHARTS: TmdbChart[] = [
  { chart: 'trending_week', media: 'movie', title: 'Trending movies', detail: 'The films people looked up most on TMDB this week.' },
  { chart: 'trending_week', media: 'tv', title: 'Trending shows', detail: 'The shows people looked up most on TMDB this week.' },
  { chart: 'popular', media: 'movie', title: 'Popular movies', detail: 'What is popular on TMDB now, films.' },
  { chart: 'popular', media: 'tv', title: 'Popular shows', detail: 'What is popular on TMDB now, shows.' },
  { chart: 'top_rated', media: 'movie', title: 'Top rated movies', detail: 'The best scored films on TMDB, of any year.' },
  { chart: 'top_rated', media: 'tv', title: 'Top rated shows', detail: 'The best scored shows on TMDB, of any year.' },
  { chart: 'now_playing', media: 'movie', title: 'Now playing', detail: 'Films that are in cinemas now.' },
  { chart: 'airing_today', media: 'tv', title: 'Airing today', detail: 'Shows with a new episode out today.' },
  { chart: 'trending_day', media: 'movie', title: 'Trending movies today', detail: 'The films people looked up most on TMDB today.' },
  { chart: 'trending_day', media: 'tv', title: 'Trending shows today', detail: 'The shows people looked up most on TMDB today.' },
];

/** The source a chart row reads. */
export function chartSource(c: Pick<TmdbChart, 'chart' | 'media'>, title: string): CollectionSource {
  return { provider: 'tmdb', tmdbSourceType: 'CHART', mediaType: c.media, filters: { chart: c.chart }, title };
}

/** The chart a source reads, if it is one. */
export function chartOf(s: CollectionSource): TmdbChart | undefined {
  if ((s.provider ?? '').toLowerCase() !== 'tmdb' || (s.tmdbSourceType ?? '').toUpperCase() !== 'CHART') return undefined;
  const media = /^(tv|series)$/i.test(s.mediaType ?? '') ? 'tv' : 'movie';
  return TMDB_CHARTS.find((c) => c.chart === s.filters?.chart && c.media === media);
}

/**
 * What was pasted for "a TMDB list or collection": its number, and which of the two it is when
 * the link says so. A bare number could be either (`type` null: the person is asked). Null for
 * anything else, a link to a film or a show included.
 */
export function parseTmdbLink(text: string): { type: 'LIST' | 'COLLECTION' | null; id: number } | null {
  const t = text.trim();
  if (/^\d{1,10}$/.test(t)) return { type: null, id: Number(t) };
  const m = /(?:^|[\s/])(list|collection)s?[/:#\s]+(\d{1,10})(?![\d])/i.exec(t);
  if (!m) return null;
  // On themoviedb.org or with no site at all; a link to another site that happens to have /list/ in it is not one.
  const isLink = /^[a-z]+:\/\//i.test(t) || /\w\.\w+\//.test(t);
  if (isLink && !/(^|[/.])themoviedb\.org\//i.test(t)) return null;
  return { type: m[1].toLowerCase() === 'list' ? 'LIST' : 'COLLECTION', id: Number(m[2]) };
}

/** The source a TMDB list or film collection row reads. */
export function tmdbListSource(type: 'LIST' | 'COLLECTION', id: number, title: string): CollectionSource {
  return { provider: 'tmdb', tmdbSourceType: type, tmdbId: id, mediaType: 'movie', title };
}

const LIST_LINES: Record<ListProviderId, { title: string; detail: string }> = {
  trakt: { title: 'A Trakt list', detail: 'Your watchlist, your own lists, or any public list on Trakt.' },
  mdblist: { title: 'An MDBList list', detail: 'Any list on MDBList, by name or by its link.' },
  server: { title: 'A media server collection or playlist', detail: 'A box set or playlist from Jellyfin, Emby or Plex.' },
};

/** The source a catalog row reads, with or without a genre. */
export function catalogSource(c: { addonId: string; type: string; catalogId: string }, genre: string | null, title: string): CollectionSource {
  return { provider: 'addon', addonId: c.addonId, type: c.type, catalogId: c.catalogId, genre, title };
}

function catalogCandidates(addons: InstalledAddon[], homeKeys: Set<string>, taken: Set<string>): AddCandidate[] {
  const out: AddCandidate[] = [];
  const seen = new Set<string>();
  for (const addon of addons) {
    for (const catalog of addon.manifest.catalogs) {
      if (LIVE_TYPES.has(catalog.type)) continue;
      const key = catalogKey(addon, catalog);
      if (seen.has(key)) continue;
      seen.add(key);
      const needs = catalogNeeds(catalog);
      // A catalog that has to be given something else (a search, a list of ids) cannot stand as a row.
      if (needs.some((n) => n !== 'genre')) continue;
      const ref = { addonId: addon.manifest.id, type: catalog.type, catalogId: catalog.id };
      const isTaken = (genre: string | null) => taken.has(sourceKey(catalogSource(ref, genre, '')));
      const needsGenre = needs.includes('genre');
      const onHome = homeKeys.has(key);
      const plain = !needsGenre && !onHome && !isTaken(null);
      const genres = genreOptions(catalog).filter((g) => !isTaken(g));
      if (!plain && !genres.length) continue;
      const genreWord = genres.length > 0 && genres.every((g) => /^\d{4}$/.test(g)) ? 'year' : 'genre';
      const detail = needsGenre
        ? `${addon.manifest.name} · shows one ${genreWord} at a time: pick which`
        : onHome
          ? `${addon.manifest.name} · already a row: add one of its ${genreWord}s as a row of its own`
          : `${addon.manifest.name} · the addon keeps this one off Home${genres.length ? `: add all of it, or one ${genreWord}` : ''}`;
      out.push({ id: `catalog:${key}`, kind: 'catalog', title: catalogRowTitle(catalog), detail, ...ref, addonName: addon.manifest.name, catalogName: catalog.name, plain, genres, genreWord });
    }
  }
  // What can be added as it is comes first; a genre of a row that is there already is the afterthought.
  const rank = (c: AddCandidate) => (c.kind !== 'catalog' ? 0 : c.plain ? 0 : homeKeys.has(c.id.slice('catalog:'.length)) ? 2 : 1);
  return out.map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i).map((x) => x.c);
}

/** Everything that can be added to Home now, grouped. Groups with nothing in them are left out. */
export function addCandidates(input: CandidateInput): AddGroup[] {
  const groups: AddGroup[] = [];
  const hidden = input.rows.filter((r) => !r.enabled).map<AddCandidate>((r) => ({ id: `show:${r.key}`, kind: 'show', key: r.key, title: r.title, detail: r.detail }));
  if (hidden.length) groups.push({ id: 'hidden', title: 'Hidden rows', items: hidden });

  if (!input.smart.on)
    groups.push({
      id: 'made',
      title: 'Made for you',
      items: [
        {
          id: 'smart-on',
          kind: 'smart-on',
          title: 'Rows made for you',
          detail: 'Top picks, Because you watched, what is trending and more, worked out on this PC from what you watch.',
          blocked: input.smart.tmdbKey ? undefined : 'These rows come from TMDB, and there is no TMDB key. Add one in Settings → Accounts.',
        },
      ],
    });

  const homeKeys = new Set(input.rows.map((r) => r.key));
  const taken = new Set(input.listSources.map(sourceKey));
  const catalogs = catalogCandidates(input.addons, homeKeys, taken);
  if (catalogs.length) groups.push({ id: 'catalogs', title: 'Catalogs from your addons', items: catalogs });

  const noKey = input.smart.tmdbKey ? undefined : 'TMDB needs a key, and there is none. Add one in Settings → Accounts.';
  groups.push({
    id: 'tmdb',
    title: 'From TMDB',
    items: [
      ...TMDB_CHARTS.filter((c) => !taken.has(sourceKey(chartSource(c, '')))).map<AddCandidate>((c) => ({ id: `tmdb:${c.chart}:${c.media}`, kind: 'tmdb-chart', chart: c, title: c.title, detail: c.detail, blocked: noKey })),
      { id: 'tmdb-link', kind: 'tmdb-link', title: 'A TMDB list or film collection', detail: 'Paste its themoviedb.org link, or type its number.', blocked: noKey },
    ],
  });

  groups.push({
    id: 'lists',
    title: 'Lists',
    items: input.providers.map<AddCandidate>((p) => ({ id: `import:${p.id}`, kind: 'import', provider: p.id, ...LIST_LINES[p.id], state: p.ready ? p.summary : p.missing ?? p.summary, ready: p.ready })),
  });
  groups.push({
    id: 'search',
    title: 'A search of your own',
    items: [{ id: 'discover', kind: 'discover', title: 'A saved Discover search', detail: 'Narrow Discover by genre, year, rating or streaming service, then choose Save to Home there.' }],
  });
  groups.push({
    id: 'collections',
    title: 'Collections',
    items: [{ id: 'collection', kind: 'collection', title: 'A new collection', detail: 'A row of folder tiles. Each folder opens the catalogs or lists you put in it.' }],
  });
  return groups;
}

const words = (s: string) => s.toLowerCase().split(/\s+/).filter(Boolean);

/** The groups narrowed to what `query` finds: every word has to be in a candidate's name, its line, its group's name or one of its genres. */
export function searchCandidates(groups: AddGroup[], query: string): AddGroup[] {
  const wanted = words(query);
  if (!wanted.length) return groups;
  return groups
    .map((g) => ({
      ...g,
      items: g.items.filter((c) => {
        const text = [g.title, c.title, c.detail, c.kind === 'catalog' ? c.genres.join(' ') : '', c.kind === 'import' ? c.state : ''].join(' ').toLowerCase();
        return wanted.every((w) => text.includes(w));
      }),
    }))
    .filter((g) => g.items.length);
}

/** How many things the groups offer. */
export const candidateCount = (groups: AddGroup[]) => groups.reduce((n, g) => n + g.items.length, 0);
