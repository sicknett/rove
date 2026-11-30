// The order sources are listed in. By default: the person's media servers, then the addons as
// installed, each keeping the order it sent its sources in. With "Use my own source order" on:
// the kinds of provider and the providers in the person's order, sorted by the rules they chose,
// and at most so many from each provider. In both cases sources a quality preference sets aside
// go below the rest.

import type { SourcedStream } from '../addons/types';
import type { ProviderKind, SortRule } from '../state/settings';
import { isHdr, readQuality, setAside, type Quality, type QualityPrefs } from './quality';
import { isPlayable, orderStreams } from './select';

export interface OrderPrefs {
  customOrder: boolean;
  kindOrder: ProviderKind[];
  providerOrder: string[];
  sortRules: SortRule[];
  perProviderLimit: number;
}

/** Every rule there is, in the order they are offered. */
export const SORT_RULES: { key: SortRule; label: string; hint: string }[] = [
  { key: 'provider', label: 'Provider order', hint: 'Your providers in the order above. Rules below this one sort inside each provider; rules above it sort across all of them.' },
  { key: 'cached', label: 'Cached first', hint: 'Sources a debrid service already has, and your own servers, before ones that must be fetched.' },
  { key: 'resolution', label: 'Higher resolution first', hint: '4K, then 1440p, 1080p, 720p and 480p. Sources that name none come last.' },
  { key: 'hdr', label: 'HDR first', hint: 'Sources named as HDR or Dolby Vision before the rest.' },
  { key: 'sizeDesc', label: 'Larger files first', hint: 'Usually the higher bitrate. Sources that give no size come last.' },
  { key: 'sizeAsc', label: 'Smaller files first', hint: 'Easier on a slow connection. Sources that give no size come last.' },
  { key: 'seeders', label: 'Most seeders first', hint: 'Only torrent addons say this; sources without a count come last.' },
];

const KNOWN_RULES = new Set<string>(SORT_RULES.map((r) => r.key));
const KINDS: ProviderKind[] = ['servers', 'addons'];

export const isServerProvider = (id: string) => id.startsWith('server:');

/** The rules in effect: known ones, each once, and only the first of the two size rules. */
export function activeRules(rules: readonly SortRule[] | undefined): SortRule[] {
  const out: SortRule[] = [];
  for (const r of rules ?? []) {
    if (!KNOWN_RULES.has(r) || out.includes(r)) continue;
    if ((r === 'sizeAsc' && out.includes('sizeDesc')) || (r === 'sizeDesc' && out.includes('sizeAsc'))) continue;
    out.push(r);
  }
  return out;
}

/** Both kinds, in the person's order; one that is missing from what was saved goes last. */
export function kindsInOrder(order: readonly ProviderKind[] | undefined): ProviderKind[] {
  const out = (order ?? []).filter((k, i, all) => KINDS.includes(k) && all.indexOf(k) === i);
  return [...out, ...KINDS.filter((k) => !out.includes(k))];
}

/** `ids` in the person's order: the ones they placed first, then the rest as they come. */
export function inPersonOrder(ids: string[], placed: readonly string[] | undefined): string[] {
  const at = new Map((placed ?? []).map((id, i) => [id, i]));
  return ids
    .map((id, i) => ({ id, i, p: at.get(id) }))
    .sort((a, b) => (a.p ?? Infinity) - (b.p ?? Infinity) || a.i - b.i)
    .map((x) => x.id);
}

/**
 * Provider ids in the order their sources are listed. `servers` and `addons` are as installed.
 * Without the person's own order that is: servers, then addons.
 */
export function providerRanking(servers: string[], addons: string[], prefs: Pick<OrderPrefs, 'customOrder' | 'kindOrder' | 'providerOrder'>): string[] {
  if (!prefs.customOrder) return [...servers, ...addons];
  const byKind: Record<ProviderKind, string[]> = { servers: inPersonOrder(servers, prefs.providerOrder), addons: inPersonOrder(addons, prefs.providerOrder) };
  return kindsInOrder(prefs.kindOrder).flatMap((k) => byKind[k]);
}

/**
 * Whether the provider decides the order before anything else does. Then a source from a
 * provider further down can never come ahead of one further up, which lets Play start without
 * waiting for the slower providers (select.ts `decide`).
 */
export function providerLeads(prefs: Pick<OrderPrefs, 'customOrder' | 'sortRules'>): boolean {
  if (!prefs.customOrder) return true;
  const rules = activeRules(prefs.sortRules);
  return rules.length === 0 || rules[0] === 'provider';
}

/** Higher first, and "says nothing" last, for numbers where more is better. */
const desc = (a: number | null, b: number | null) => (b ?? -1) - (a ?? -1);

function compareBy(rule: SortRule, a: Row, b: Row): number {
  switch (rule) {
    case 'provider':
      // Only which provider: within one, the rules after this one decide, and then its own order.
      return a.provider - b.provider;
    case 'cached':
      return Number(b.cached) - Number(a.cached);
    case 'resolution':
      return desc(a.q.height || null, b.q.height || null);
    case 'hdr':
      return Number(isHdr(b.q)) - Number(isHdr(a.q));
    case 'sizeDesc':
      return desc(a.q.size, b.q.size);
    case 'sizeAsc':
      // Smaller first, but a source that gives no size still goes last.
      return (a.q.size ?? Infinity) - (b.q.size ?? Infinity);
    case 'seeders':
      return desc(a.q.seeders, b.q.seeders);
  }
}

interface Row {
  s: SourcedStream;
  q: Quality;
  /** Place of its provider in the ranking. */
  provider: number;
  /** Starts at once: a debrid service has it, or it is on the person's own server. */
  cached: boolean;
  /** Place in the default order, which settles every tie. */
  base: number;
  aside: boolean;
}

/**
 * Every source found, in the order it is listed and picked from.
 * `ranking` is `providerRanking`'s answer for the providers that were asked.
 */
export function arrangeStreams(streams: SourcedStream[], ranking: string[], prefs: OrderPrefs & QualityPrefs): SourcedStream[] {
  const base = orderStreams(streams, ranking);
  const quality = prefs.maxResolution !== 'any' || prefs.avoidDolbyVision;
  // Nothing of the person's own is in play: each addon's order, exactly as it sent it.
  if (!prefs.customOrder && !quality) return base;

  const place = new Map(ranking.map((id, i) => [id, i]));
  let rows: Row[] = base.map((s, i) => {
    const q = readQuality(s);
    return { s, q, provider: place.get(s.addonId) ?? 99, cached: q.cached || isServerProvider(s.addonId), base: i, aside: isPlayable(s) && !!setAside(s, prefs, q) };
  });

  if (prefs.customOrder) {
    const rules = activeRules(prefs.sortRules);
    rows = [...rows].sort((a, b) => {
      for (const rule of rules) {
        const d = compareBy(rule, a, b);
        if (d) return d;
      }
      return a.base - b.base;
    });
  }

  // Set aside by a quality preference: still listed, below everything that is not.
  rows = [...rows.filter((r) => !r.aside), ...rows.filter((r) => r.aside)];

  if (prefs.customOrder && prefs.perProviderLimit > 0) {
    const taken = new Map<string, number>();
    rows = rows.filter((r) => {
      // Rows without a link (an addon's notes and error lines) are not sources and do not count.
      if (!isPlayable(r.s)) return true;
      const n = taken.get(r.s.addonId) ?? 0;
      taken.set(r.s.addonId, n + 1);
      return n < prefs.perProviderLimit;
    });
  }
  return rows.map((r) => r.s);
}
