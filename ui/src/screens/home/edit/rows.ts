// The rows Home can show, as Home and its editor both know them: what each is, what it is called
// before anyone renames it, and where it comes from.

import { useEffect, useMemo } from 'react';
import { catalogKey, findAddon, homeCatalogs } from '../../../addons/client';
import type { InstalledAddon, ManifestCatalog } from '../../../addons/types';
import { assistantName, useAssistantSettings } from '../../../ai';
import { sourceOrigin } from '../../../data/sources';
import { useSmartRowDefs } from '../../../recs/hooks';
import { isServerAddon } from '../../../servers';
import { useCatalogSources } from '../../../servers/useSources';
import { listRowKey, useCollections, withHiddenCollectionKeys, type Collection, type CollectionSource, type ListRow } from '../../../state/collections';
import { CONTINUE_KEY, FAVOURITES_KEY, FOR_YOU_KEY, UPCOMING_KEY, useHomeLayout, type RowPref, type RowShape } from '../../../state/homeLayout';
import { useSettings } from '../../../state/settings';
import { catalogRowTitle, chartOf } from './candidates';

export interface CatalogRowDef {
  kind: 'catalog';
  key: string;
  addon: InstalledAddon;
  catalog: ManifestCatalog;
  title: string;
}
export interface CollectionRowDef {
  kind: 'collection';
  key: string;
  collection: Collection;
  title: string;
}
export interface ContinueRowDef {
  kind: 'continue';
  key: string;
  title: string;
}
/** The AI assistant's recommendations (ai/ForYouRow). Exists only while an assistant is connected. */
export interface ForYouRowDef {
  kind: 'for-you';
  key: string;
  title: string;
  /** The assistant's name, for the line under the row's name. */
  assistant: string;
}
/** A list imported as a row of its own (lists/ListRow), a saved Discover search, or a catalog added by hand. */
export interface ListRowDef {
  kind: 'list';
  key: string;
  list: ListRow;
  title: string;
}
/** A row made from the profile's own history (recs/, SmartRows): Top picks, Because you watched, the Top 10s, … */
export interface SmartRowDef {
  kind: 'smart';
  key: string;
  title: string;
  /** What the row is, in the words of whoever makes it (recs/recipes). */
  detail: string;
}
/**
 * Episodes about to air for the shows being watched, and what is about to come out from the
 * watchlist (screens/home/UpcomingRow). One row, however far it looks ahead: set to a week it is
 * called Airing this week.
 */
export interface UpcomingRowDef {
  kind: 'upcoming';
  key: string;
  title: string;
  /** How many days ahead it looks (0: no limit), for the line under its name. */
  days: number;
  /** Whether it also shows what is coming from the watchlist. */
  watchlist: boolean;
}
/** The profile's favourites as a row (screens/home/FavouritesRow). Exists for everyone; off until it is added. */
export interface FavouritesRowDef {
  kind: 'favourites';
  key: string;
  title: string;
}
export type RowDef = CatalogRowDef | CollectionRowDef | ContinueRowDef | ForYouRowDef | ListRowDef | SmartRowDef | UpcomingRowDef | FavouritesRowDef;

/** What the Upcoming row is called for the number of days it looks ahead. */
export const upcomingTitle = (days: number) => (days === 7 ? 'Airing this week' : 'Upcoming');

const AHEAD: Record<number, string> = { 7: 'the next seven days', 14: 'the next two weeks', 30: 'the next month', 0: 'any day ahead' };

/** Every row that exists now, in the order Home first lists them (what a reset starts from). */
export function useHomeRows(): RowDef[] {
  const addons = useCatalogSources();
  const collections = useCollections((s) => s.collections);
  const lists = useCollections((s) => s.lists);
  const assistant = useAssistantSettings();
  const smart = useSmartRowDefs();
  const upcomingDays = useSettings((s) => s.settings.homeRows.upcomingDays);
  const upcomingWatchlist = useSettings((s) => s.settings.homeRows.upcomingWatchlist);

  return useMemo(() => {
    const defs: RowDef[] = [
      { kind: 'continue', key: CONTINUE_KEY, title: 'Continue Watching' },
      { kind: 'upcoming', key: UPCOMING_KEY, title: upcomingTitle(upcomingDays), days: upcomingDays, watchlist: upcomingWatchlist },
    ];
    if (assistant) defs.push({ kind: 'for-you', key: FOR_YOU_KEY, title: 'For you', assistant: assistantName(assistant) });
    for (const d of smart) defs.push({ kind: 'smart', key: d.key, title: d.title, detail: d.detail });
    defs.push({ kind: 'favourites', key: FAVOURITES_KEY, title: 'From your favourites' });
    const seen = new Set<string>();
    for (const addon of addons.filter((a) => a.enabled)) {
      for (const catalog of homeCatalogs(addon)) {
        const key = catalogKey(addon, catalog);
        if (seen.has(key)) continue;
        seen.add(key);
        defs.push({ kind: 'catalog', key, addon, catalog, title: isServerAddon(addon) ? catalog.name : catalogRowTitle(catalog) });
      }
    }
    for (const c of collections) defs.push({ kind: 'collection', key: `collection_${c.id}`, collection: c, title: c.title });
    for (const l of lists) defs.push({ kind: 'list', key: listRowKey(l.id), list: l, title: l.title });
    return defs;
  }, [addons, collections, lists, assistant, smart, upcomingDays, upcomingWatchlist]);
}

/**
 * The rows that join a Home that is already laid out near the top: at the end of a long Home
 * they would never be seen. Upcoming, For you, the rows made from history and collections pinned
 * to the top, in the order they are meant to stand in: each new one goes right after the nearest
 * of these before it that is on Home already, or under Continue Watching when none is
 * (state/homeLayout `placeNew`).
 */
export const pinnedKeys = (rows: RowDef[]) => rows.filter((d) => d.kind === 'upcoming' || d.kind === 'for-you' || d.kind === 'smart' || (d.kind === 'collection' && d.collection.pinToTop)).map((d) => d.key);

/** What `ensure` and `reset` are told exists: the rows, with the collections this build cannot show yet, so each has its place when one can. */
export const layoutKeys = (rows: RowDef[]) => withHiddenCollectionKeys(rows.map((d) => d.key));

/**
 * Gives every row that exists a place in the layout. Also when the layout itself changes: after
 * a reset every row is missing from it, and this puts them back. With nothing missing it does
 * nothing.
 */
export function useEnsureRows(rows: RowDef[]) {
  const prefs = useHomeLayout((s) => s.items);
  const ensure = useHomeLayout((s) => s.ensure);
  useEffect(() => {
    if (useHomeLayout.getState().loaded) ensure(layoutKeys(rows), pinnedKeys(rows));
  }, [rows, ensure, prefs]);
}

export interface PlacedRow {
  def: RowDef;
  pref: RowPref;
}

/** The rows that have a place in the layout, top to bottom, switched on or not. */
export function placed(rows: RowDef[], prefs: RowPref[]): PlacedRow[] {
  const prefOf = new Map(prefs.map((p) => [p.key, p]));
  return rows
    .map((def) => ({ def, pref: prefOf.get(def.key) }))
    .filter((x): x is PlacedRow => !!x.pref)
    .sort((a, b) => a.pref.order - b.pref.order);
}

const providerOf = (s: CollectionSource) => (s.provider ?? 'addon').toLowerCase();

/** A row that is a list in the layout (`list_…`) is one of several things to the person: say which. */
export function listKind(s: CollectionSource): 'search' | 'catalog' | 'chart' | 'list' {
  const provider = providerOf(s);
  const tmdbType = (s.tmdbSourceType ?? '').toUpperCase();
  if (provider === 'tmdb' && tmdbType === 'DISCOVER') return 'search';
  if (provider === 'tmdb' && tmdbType === 'CHART') return 'chart';
  return provider === 'addon' ? 'catalog' : 'list';
}

/**
 * The line under a row's name: what kind of row it is, then where it comes from. `kind` is
 * empty for the rows made from history, whose own line already says both.
 */
export function describeRow(row: RowDef): { kind: string; origin: string } {
  switch (row.kind) {
    case 'continue':
      return { kind: 'From your history', origin: 'resume points and next episodes' };
    case 'upcoming':
      return { kind: 'From your history', origin: `episodes airing in ${AHEAD[row.days] ?? `the next ${row.days} days`} for shows you watch${row.watchlist ? ', and what is coming from your watchlist' : ''} · shown only when something is coming` };
    case 'favourites':
      return { kind: 'From your lists', origin: 'titles you marked as favourites, newest first · shown once you have some' };
    case 'for-you':
      return { kind: 'Assistant', origin: `recommendations from ${row.assistant}, from what you watched` };
    case 'smart':
      return { kind: '', origin: row.detail };
    case 'catalog':
      return isServerAddon(row.addon) ? { kind: 'Media server', origin: row.addon.manifest.name } : { kind: 'Catalog', origin: row.addon.manifest.name };
    case 'collection': {
      const n = row.collection.folders.length;
      return { kind: 'Collection', origin: `${n} ${n === 1 ? 'folder' : 'folders'}` };
    }
    case 'list': {
      const s = row.list.source;
      const what = listKind(s);
      if (what === 'search') return { kind: 'Saved search', origin: 'Discover' };
      if (what === 'catalog') return { kind: 'Catalog', origin: [(s.addonId && findAddon(s.addonId)?.manifest.name) || s.addonId, s.genre].filter(Boolean).join(' · ') };
      if (what === 'chart') return { kind: 'TMDB catalogue', origin: chartOf(s)?.title ?? 'TMDB' };
      const provider = providerOf(s);
      if (provider === 'tmdb') {
        const type = (s.tmdbSourceType ?? '').toUpperCase();
        const word = type === 'LIST' ? 'list' : type === 'COLLECTION' ? 'film collection' : type === 'NETWORK' ? 'network' : type === 'COMPANY' ? 'studio' : type === 'PERSON' ? 'actor' : type === 'DIRECTOR' ? 'director' : 'source';
        return { kind: `TMDB ${word}`, origin: s.tmdbId ? `number ${s.tmdbId}` : 'TMDB' };
      }
      const origin = sourceOrigin(s);
      // "Trakt · your watchlist" reads as "Trakt list · your watchlist".
      const name = provider === 'trakt' ? 'Trakt' : provider === 'mdblist' ? 'MDBList' : provider === 'tmdb' ? 'TMDB' : '';
      if (name && origin.startsWith(`${name} · `)) return { kind: `${name} list`, origin: origin.slice(name.length + 3) };
      return { kind: provider === 'server' ? 'Media server list' : 'List', origin };
    }
  }
}

/** The same line as one string, for lists that show rows in words only. */
export function rowLine(row: RowDef): string {
  const { kind, origin } = describeRow(row);
  return [kind, origin].filter(Boolean).join(' · ');
}

/** A way of drawing a row, as it is offered: its value in the layout (none: the usual way) and what it is called. */
export interface ShapeChoice {
  value: RowShape | 'auto';
  label: string;
}

/**
 * How this kind of row can be drawn, the usual way first. Empty for the rows that have one look
 * only: Continue Watching has its own setting, and the rows made from history and the
 * assistant's are drawn by their own screens.
 */
export function rowShapes(row: RowDef): ShapeChoice[] {
  if (row.kind === 'catalog' || row.kind === 'list')
    return [
      { value: 'auto', label: 'Posters' },
      { value: 'wide', label: 'Wide cards' },
      { value: 'numbered', label: 'Numbered' },
    ];
  if (row.kind === 'collection')
    return [
      { value: 'auto', label: 'As each folder is set' },
      { value: 'poster', label: 'Poster tiles' },
      { value: 'wide', label: 'Wide tiles' },
    ];
  return [];
}

/** The shape a row is drawn in: the one chosen for it when its kind can be drawn that way, else none (the usual way). */
export function shapeOf(row: RowDef, pref: Pick<RowPref, 'shape'>): RowShape | undefined {
  return pref.shape && rowShapes(row).some((c) => c.value === pref.shape) ? pref.shape : undefined;
}

/** What can be done to a row besides moving, renaming and hiding it. */
export function rowAbilities(row: RowDef): { banner: boolean; folders: boolean; remove: boolean } {
  return { banner: row.kind === 'catalog', folders: row.kind === 'collection', remove: row.kind === 'list' };
}
