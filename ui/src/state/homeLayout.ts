// Which rows Home shows, in what order, under what names. Keys: `<addonId>:<type>:<catalogId>`
// for catalogs, `collection_<id>` for collections, `list_<id>` for lists imported as rows,
// `continue_watching`, `for_you` (the AI assistant's recommendations, a row only while an
// assistant is connected), and `smart_<recipe>` for the rows made from the profile's own history
// (recs/recipes.ts). Two more rows come from what the profile watches and keeps: `upcoming`
// (episodes and premieres about to air) and `favourites_row` (titles it marked as favourites).

import { create } from 'zustand';
import { debouncedWriter, docs } from '../lib/native';
import { profileDoc } from './profiles';

export const CONTINUE_KEY = 'continue_watching';
export const FOR_YOU_KEY = 'for_you';
/** Rows made from the profile's history (Top picks, Because you watched, Top 10s, …). */
export const SMART_PREFIX = 'smart_';
export const isSmartKey = (key: string) => key.startsWith(SMART_PREFIX);
/** Episodes airing soon for the shows being watched (screens/home/UpcomingRow). */
export const UPCOMING_KEY = 'upcoming';
/** The profile's favourites as a row (screens/home/FavouritesRow). Off until it is added. */
export const FAVOURITES_KEY = 'favourites_row';
/** Rows ROVE makes itself from the profile's history and lists: never a source for the banner, and not counted among the catalogs. */
const isOwnRow = (key: string) => isSmartKey(key) || key === UPCOMING_KEY || key === FAVOURITES_KEY;
/** Rows that exist for everyone but are not on Home until they are added ("Add a row" lists them as hidden rows). */
const STARTS_OFF = new Set([FAVOURITES_KEY]);

/**
 * How a row draws its titles: posters, wide cards (backdrops), or posters with their place in
 * the row as a large numeral (the first ten). For a collection's row of folder tiles, `poster`
 * and `wide` set the shape of every tile; unset, each folder keeps its own.
 */
export type RowShape = 'poster' | 'wide' | 'numbered';

export interface RowPref {
  key: string;
  enabled: boolean;
  customTitle?: string;
  order: number;
  /** Feeds the hero banner. */
  hero?: boolean;
  /** Chosen for this row in its editor. Unset: the way that kind of row is normally drawn. */
  shape?: RowShape;
}

/** The banner across the top of Home behind the window's edge, or as a rounded card set in from it. */
export type HeroStyle = 'full' | 'card';
/** What the banner takes turns with, besides what it mainly features (settings `appearance.heroSource`). */
export type HeroSecondary = 'none' | 'rows' | 'continue' | 'watchlist';

/** How many titles a row draws at first; the rest come as the row is scrolled. */
export const ROW_LENGTHS = [10, 20, 30, 50] as const;
export const DEFAULT_ROW_LENGTH = 20;

interface LayoutDoc {
  heroEnabled: boolean;
  items: RowPref[];
  heroStyle?: HeroStyle;
  heroSecondary?: HeroSecondary;
  rowLength?: number;
}

/** The layout at one moment: what an undo puts back. */
export interface LayoutSnapshot {
  heroEnabled: boolean;
  items: RowPref[];
}

const HERO_STYLES: HeroStyle[] = ['full', 'card'];
const HERO_SECONDARIES: HeroSecondary[] = ['none', 'rows', 'continue', 'watchlist'];

/** A saved row length as one the app offers: anything else (an older file, a hand edit) is the default. */
export const validRowLength = (n: unknown): number => ((ROW_LENGTHS as readonly number[]).includes(n as number) ? (n as number) : DEFAULT_ROW_LENGTH);

/**
 * Two lists taking turns, first from `a`: what the banner shows when it has a second source. No
 * title twice; `max` in all. With nothing in one list, it is the other list.
 */
export function alternate<T extends { id: string }>(a: T[], b: T[], max = 8): T[] {
  const out: T[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < Math.max(a.length, b.length) && out.length < max; i++)
    for (const item of [a[i], b[i]]) {
      if (!item || seen.has(item.id) || out.length >= max) continue;
      seen.add(item.id);
      out.push(item);
    }
  return out;
}

// ---------- Order, worked out without the store ----------

/** The rows top to bottom, as Home shows them. */
export const inOrder = (items: RowPref[]): RowPref[] => [...items].sort((a, b) => a.order - b.order);

const numbered = (items: RowPref[]): RowPref[] => items.map((i, n) => (i.order === n ? i : { ...i, order: n }));

/**
 * `key` moved to place `toIndex` among `listed`: the rows the person is looking at, top to
 * bottom. Rows the layout knows but that are not listed (an addon that is switched off for now, a
 * collection this build cannot show) stay in the places they hold, so they are where they were
 * when they come back. Without `listed`, every row counts.
 */
export function moveWithin(items: RowPref[], key: string, toIndex: number, listed?: string[]): RowPref[] {
  const all = inOrder(items);
  const shown = new Set(listed ?? all.map((i) => i.key));
  const slots: number[] = [];
  all.forEach((i, n) => shown.has(i.key) && slots.push(n));
  const seen = slots.map((n) => all[n]);
  const from = seen.findIndex((i) => i.key === key);
  if (from < 0) return items;
  const to = Math.max(0, Math.min(seen.length - 1, toIndex));
  if (to === from) return items;
  const [item] = seen.splice(from, 1);
  seen.splice(to, 0, item);
  const out = [...all];
  slots.forEach((n, i) => (out[n] = seen[i]));
  return numbered(out);
}

/**
 * Where a row lands in `listed` when it is moved one step on Home. `drawn` is the rows that show
 * something right now: a row that is switched off, or on but empty (Continue Watching with
 * nothing to continue, a catalog with no titles), is not a neighbour, or moving past it would
 * look like nothing happened. Null when there is no drawn row on that side.
 */
export function stepIndex(listed: string[], drawn: string[], key: string, dir: -1 | 1): number | null {
  const at = listed.indexOf(key);
  if (at < 0) return null;
  const isDrawn = new Set(drawn);
  for (let i = at + dir; i >= 0 && i < listed.length; i += dir) if (isDrawn.has(listed[i])) return i;
  return null;
}

/**
 * The layout as it was at `before`, for an undo. Rows that did not exist then (a list imported
 * since, a row a new addon brought) are kept, each right after the row it follows now, so an undo
 * never throws away something it did not make.
 */
export function restoreItems(now: RowPref[], before: RowPref[]): RowPref[] {
  const out = inOrder(before).map((i) => ({ ...i }));
  const was = new Set(out.map((i) => i.key));
  let anchor = -1;
  for (const item of inOrder(now)) {
    if (was.has(item.key)) {
      anchor = out.findIndex((i) => i.key === item.key);
      continue;
    }
    out.splice(anchor + 1, 0, { ...item });
    anchor++;
  }
  return numbered(out);
}

/**
 * A laid-out Home with rows that have just appeared given their places. `ordered` is the layout
 * top to bottom, `added` the new rows, `pinned` the rows that belong near the top, in the order
 * they are meant to stand in.
 *
 * Continue Watching goes first. A new pinned row goes right after the nearest pinned row before
 * it (in `pinned`) that has a place, wherever the person has put that one: so a row that joins
 * a family later (a new row made from history) lands inside it, in its intended order, and rows
 * that were moved stay where they were moved to. With no such neighbour it goes right under
 * Continue Watching. Everything else joins at the end.
 */
export function placeNew(ordered: RowPref[], added: RowPref[], pinned: string[]): RowPref[] {
  const out = [...ordered];
  const cw = added.find((i) => i.key === CONTINUE_KEY);
  if (cw) out.unshift(cw);
  const fresh = new Map(added.filter((i) => i.key !== CONTINUE_KEY).map((i) => [i.key, i]));
  const placedHere = new Set<string>();
  pinned.forEach((key, n) => {
    const item = fresh.get(key);
    if (!item || placedHere.has(key)) return;
    placedHere.add(key);
    let after = -1;
    for (let p = n - 1; p >= 0 && after < 0; p--) after = out.findIndex((i) => i.key === pinned[p]);
    const at = after >= 0 ? after + 1 : out.findIndex((i) => i.key === CONTINUE_KEY) + 1;
    out.splice(at, 0, item);
  });
  out.push(...added.filter((i) => i.key !== CONTINUE_KEY && !placedHere.has(i.key)));
  return numbered(out);
}

interface LayoutState extends LayoutSnapshot {
  heroStyle: HeroStyle;
  heroSecondary: HeroSecondary;
  rowLength: number;
  loaded: boolean;
  load: () => Promise<void>;
  /**
   * Gives rows that appeared a place (see placeNew): `pinned` ones near the top, beside their
   * neighbours, the rest at the end. All switched on, but for the ones that wait to be added
   * from "Add a row" (STARTS_OFF).
   */
  ensure: (keys: string[], pinned?: string[]) => void;
  setRow: (key: string, patch: Partial<RowPref>) => void;
  /** `key` to place `toIndex` among `visibleKeys` (see moveWithin). */
  moveRow: (key: string, toIndex: number, visibleKeys: string[]) => void;
  setHeroEnabled: (v: boolean) => void;
  setHeroStyle: (v: HeroStyle) => void;
  setHeroSecondary: (v: HeroSecondary) => void;
  setRowLength: (n: number) => void;
  /** Back to the default layout for the rows that exist now (`keys` and `pinned` as for `ensure`). */
  reset: (keys?: string[], pinned?: string[]) => void;
  /** Puts back the layout of an earlier moment (see restoreItems). */
  restore: (before: LayoutSnapshot) => void;
}

let writer = debouncedWriter((v) => docs.write(profileDoc('home'), v), 500);

export const useHomeLayout = create<LayoutState>((set, get) => {
  const commit = (patch: Partial<LayoutDoc>) => {
    set(patch);
    const s = get();
    writer.save({ heroEnabled: s.heroEnabled, items: s.items, heroStyle: s.heroStyle, heroSecondary: s.heroSecondary, rowLength: s.rowLength } satisfies LayoutDoc);
  };
  return {
    loaded: false,
    heroEnabled: true,
    items: [],
    heroStyle: 'full',
    heroSecondary: 'none',
    rowLength: DEFAULT_ROW_LENGTH,

    async load() {
      writer.flush();
      const name = profileDoc('home');
      writer = debouncedWriter((v) => docs.write(name, v), 500);
      const doc = await docs.read<LayoutDoc>(name).catch(() => null);
      set({
        loaded: true,
        heroEnabled: doc?.heroEnabled ?? true,
        items: doc?.items ?? [],
        heroStyle: HERO_STYLES.includes(doc?.heroStyle as HeroStyle) ? doc!.heroStyle! : 'full',
        heroSecondary: HERO_SECONDARIES.includes(doc?.heroSecondary as HeroSecondary) ? doc!.heroSecondary! : 'none',
        rowLength: validRowLength(doc?.rowLength),
      });
    },

    ensure(keys, pinned = []) {
      const known = new Set(get().items.map((i) => i.key));
      const missing = keys.filter((k) => !known.has(k));
      if (!missing.length) return;
      const heroCount = get().items.filter((i) => i.hero).length;
      // The rows ROVE makes itself (`smart_`, Upcoming, favourites) arrive ahead of the catalogs,
      // a dozen at a time. They are left out of the count below, so the same catalog rows feed the
      // banner with them as without.
      let ownSoFar = 0;
      const make = (key: string, at: number): RowPref => {
        const i = at - ownSoFar;
        if (isOwnRow(key)) ownSoFar++;
        return {
          key,
          enabled: !STARTS_OFF.has(key),
          order: 0,
          // The banner takes titles from catalog rows only: not from collections, lists (`list_`) or
          // the rows ROVE makes itself.
          hero: key !== CONTINUE_KEY && key !== FOR_YOU_KEY && !key.startsWith('collection_') && !key.startsWith('list_') && !isOwnRow(key) && !key.startsWith('server:') && heroCount + i < 2,
        };
      };
      commit({ items: placeNew(inOrder(get().items), missing.map(make), pinned) });
    },

    setRow(key, patch) {
      commit({ items: get().items.map((i) => (i.key === key ? { ...i, ...patch } : i)) });
    },

    moveRow(key, toIndex, visibleKeys) {
      const items = moveWithin(get().items, key, toIndex, visibleKeys);
      if (items !== get().items) commit({ items });
    },

    setHeroEnabled(v) {
      commit({ heroEnabled: v });
    },

    setHeroStyle(v) {
      commit({ heroStyle: v });
    },

    setHeroSecondary(v) {
      commit({ heroSecondary: v });
    },

    setRowLength(n) {
      commit({ rowLength: validRowLength(n) });
    },

    reset(keys = [], pinned = []) {
      commit({ heroEnabled: true, items: [] });
      // Built again straight away: an emptied layout shows no rows at all until something adds them.
      get().ensure(keys, pinned);
    },

    restore(before) {
      commit({ heroEnabled: before.heroEnabled, items: restoreItems(get().items, before.items) });
    },
  };
});

export function flushHomeLayout() {
  return writer.flush();
}
