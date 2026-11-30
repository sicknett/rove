// The country "where to watch" is looked up in. One choice for the whole app, kept on this
// computer under the name Discover has always used for it (`rove.watchRegion`), so the country
// picked in Discover is the country a title page uses, and the other way round. Until one is
// picked it is the system's (screens/discover/filters.ts `defaultRegion`).

import { useSyncExternalStore } from 'react';
import { defaultRegion } from '../screens/discover/filters';

export const REGION_KEY = 'rove.watchRegion';

const listeners = new Set<() => void>();

function stored(): string | null {
  try {
    const v = localStorage.getItem(REGION_KEY);
    return v && /^[A-Z]{2}$/.test(v) ? v : null;
  } catch {
    return null;
  }
}

function systemRegion(): string {
  const nav = typeof navigator === 'undefined' ? undefined : navigator;
  return defaultRegion(nav?.languages?.length ? nav.languages : nav?.language ? [nav.language] : []);
}

/** The country in use: the one picked, else the system's. */
export function watchRegion(): string {
  return stored() ?? systemRegion();
}

/** Whether a country was picked (and not just taken from the system). */
export function watchRegionIsPicked(): boolean {
  return stored() !== null;
}

/** Picks the country; null goes back to the system's. */
export function setWatchRegion(code: string | null) {
  try {
    if (code && /^[A-Z]{2}$/.test(code)) localStorage.setItem(REGION_KEY, code);
    else localStorage.removeItem(REGION_KEY);
  } catch {
    // Remembered for this run only.
  }
  listeners.forEach((fn) => fn());
}

const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));

/** The country in use, kept current when it is changed here. Read again whenever the screen draws, so a change made in Discover is picked up too. */
export function useWatchRegion(): string {
  return useSyncExternalStore(subscribe, watchRegion);
}

const names = typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;

/** "United Kingdom" for GB; the code itself when it has no name. */
export function regionName(code: string): string {
  try {
    return names?.of(code) ?? code;
  } catch {
    return code;
  }
}
