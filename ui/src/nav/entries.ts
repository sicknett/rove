// The main navigation as the person arranged it: which entries are shown, in what order, and
// which one ROVE opens on. The entries themselves are declared where they are drawn
// (components/AppShell `NAV`); nothing here knows their names, so an entry added later (Live TV)
// takes its place at the end, switched on, without anything being changed here. Settings is not
// an entry: it is always there, last.

import { useSyncExternalStore } from 'react';
import type { LucideIcon } from 'lucide-react';
import { settingsNow } from '../state/settings';
import { useNav, type Route } from './router';

export interface NavEntry {
  key: string;
  label: string;
  route: Route;
  icon?: LucideIcon;
}

/** What is saved of the person's arrangement (settings `general.navOrder` and `general.navHidden`). */
export interface NavPrefs {
  order: string[];
  hidden: string[];
}

export interface PlacedEntry<T> {
  entry: T;
  on: boolean;
}

/**
 * Every entry that exists, in the person's order, each with whether it is shown. An entry the
 * saved order does not name follows the named ones, in the order it was declared, and is on. A
 * saved name with no entry behind it (a build without that screen) is passed over, not forgotten.
 * One entry is always on: with every one switched off, the first is shown anyway, or there would
 * be nowhere to go but Settings.
 */
export function arrangeNav<T extends { key: string }>(entries: T[], prefs: NavPrefs): PlacedEntry<T>[] {
  const byKey = new Map(entries.map((e) => [e.key, e]));
  const named = new Set<string>();
  const out: T[] = [];
  for (const key of prefs.order) {
    const entry = byKey.get(key);
    if (!entry || named.has(key)) continue;
    named.add(key);
    out.push(entry);
  }
  for (const entry of entries) if (!named.has(entry.key)) out.push(entry);
  const hidden = new Set(prefs.hidden);
  const placed = out.map((entry) => ({ entry, on: !hidden.has(entry.key) }));
  if (placed.length && !placed.some((p) => p.on)) placed[0] = { ...placed[0], on: true };
  return placed;
}

/** The entries the navigation draws, in order. */
export function shownNav<T extends { key: string }>(entries: T[], prefs: NavPrefs): T[] {
  return arrangeNav(entries, prefs)
    .filter((p) => p.on)
    .map((p) => p.entry);
}

/**
 * The saved order after `key` is moved to place `to` among the entries that exist. Names saved
 * for entries that do not exist now keep their place after the entry they followed, so a screen
 * that comes back is where it was left.
 */
export function moveNav<T extends { key: string }>(entries: T[], prefs: NavPrefs, key: string, to: number): string[] {
  const keys = arrangeNav(entries, prefs).map((p) => p.entry.key);
  const from = keys.indexOf(key);
  if (from < 0) return prefs.order;
  const at = Math.max(0, Math.min(keys.length - 1, to));
  keys.splice(from, 1);
  keys.splice(at, 0, key);
  // Saved names with no entry now: each goes back in after the one it followed.
  const exists = new Set(keys);
  let anchor: string | null = null;
  const after = new Map<string | null, string[]>();
  const seen = new Set<string>();
  for (const k of prefs.order) {
    if (seen.has(k)) continue;
    seen.add(k);
    if (exists.has(k)) anchor = k;
    else after.set(anchor, [...(after.get(anchor) ?? []), k]);
  }
  const out = [...(after.get(null) ?? [])];
  for (const k of keys) out.push(k, ...(after.get(k) ?? []));
  return out;
}

/**
 * The saved list of switched-off entries after `key` is switched. Switching off the last entry
 * that is on is refused (the list comes back unchanged).
 */
export function switchNav<T extends { key: string }>(entries: T[], prefs: NavPrefs, key: string, on: boolean): string[] {
  const without = prefs.hidden.filter((k) => k !== key);
  if (on) return without;
  // Nothing else would be left on: `arrangeNav` would force one back, so say no here instead.
  const stillOn = entries.some((e) => e.key !== key && !without.includes(e.key));
  return stillOn ? [...without, key] : prefs.hidden;
}

/**
 * The entry ROVE opens on: the chosen one while it exists and is shown, else the first one
 * shown. Null only when there are no entries at all.
 */
export function openingEntry<T extends { key: string }>(entries: T[], prefs: NavPrefs, start: string): T | null {
  const shown = shownNav(entries, prefs);
  return shown.find((e) => e.key === start) ?? shown[0] ?? null;
}

/** The entry Ctrl+`digit` opens: the first nine, in the order they are shown. */
export function shortcutEntry<T>(shown: T[], digit: string): T | null {
  return /^[1-9]$/.test(digit) ? shown[Number(digit) - 1] ?? null : null;
}

// ---------- The entries this build has ----------

let declared: NavEntry[] = [];
const listeners = new Set<() => void>();

/** Told by the shell which entries it draws, once, as it loads. */
export function declareNav(entries: NavEntry[]) {
  declared = entries;
  listeners.forEach((l) => l());
}

export const declaredNav = () => declared;

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

/** The entries this build has, for a screen that lists them (Settings → General). */
export function useDeclaredNav(): NavEntry[] {
  return useSyncExternalStore(subscribe, declaredNav);
}

export function navPrefsNow(): NavPrefs {
  const g = settingsNow().general;
  return { order: g.navOrder, hidden: g.navHidden };
}

/**
 * Puts the opening screen in place of Home, when history holds nothing but the Home it starts
 * with (a profile has just been opened). Anything else is left alone: it is somewhere the person
 * went.
 */
export function openStartScreen() {
  const { stack, index } = useNav.getState();
  if (stack.length !== 1 || index !== 0 || stack[0].route.name !== 'home') return;
  const entry = openingEntry(declared, navPrefsNow(), settingsNow().general.startScreen);
  if (!entry || entry.route.name === 'home') return;
  useNav.setState({ stack: [{ key: stack[0].key, route: entry.route }], index: 0 });
}

let following = false;

/**
 * From here on, a history that is started afresh (a profile opening: the app sets it to Home
 * alone, once that profile's settings are loaded) opens on the chosen screen instead. Called
 * once by the shell. It acts when the history is set, not while anything is being drawn.
 */
export function followStartScreen() {
  if (following) return;
  following = true;
  let seen = -1;
  useNav.subscribe((s) => {
    const first = s.stack[0];
    if (s.stack.length !== 1 || s.index !== 0 || first.route.name !== 'home' || first.key === seen) return;
    // Once per fresh start: Home reached again under the same key (the Home tab) stays Home.
    seen = first.key;
    openStartScreen();
  });
}
