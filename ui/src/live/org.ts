// How someone has organised their channels: favourites in their own order, what they watched
// lately, what they hid, the groups they made and the names they gave. Kept per profile. The
// changes are plain functions on the saved document, so they can be tested without the app.

import { create } from 'zustand';
import { docs } from '../lib/native';
import { profileDoc } from '../state/profiles';

/** A list of channels the side list can show. */
export type ListRef =
  | { kind: 'recent' }
  | { kind: 'favorites' }
  | { kind: 'group'; id: string }
  /** One category of one provider. */
  | { kind: 'category'; pid: string; name: string }
  /** Every channel of one provider, or of all of them. */
  | { kind: 'all'; pid?: string };

export interface ChannelGroup {
  id: string;
  name: string;
  /** Channel keys (`provider:channel`), in the group's order. */
  channels: string[];
}

export interface OrgDoc {
  version: 1;
  favorites: string[];
  recents: { key: string; at: number }[];
  hiddenChannels: string[];
  /** `provider\ncategory`. */
  hiddenCategories: string[];
  groups: ChannelGroup[];
  /** The user's own names for channels, by channel key. */
  names: Record<string, string>;
  /** The list that was open last, and how it was shown. */
  last?: ListRef;
  view?: 'guide' | 'list';
}

export const EMPTY_ORG: OrgDoc = { version: 1, favorites: [], recents: [], hiddenChannels: [], hiddenCategories: [], groups: [], names: {} };
export const MAX_RECENTS = 40;

export const categoryKey = (pid: string, name: string) => `${pid}\n${name}`;
export const sameList = (a: ListRef | undefined, b: ListRef | undefined) => JSON.stringify(a) === JSON.stringify(b);

const without = <T>(list: T[], item: T) => list.filter((x) => x !== item);

/** A saved document with whatever is missing or malformed made good. */
export function readOrg(raw: unknown): OrgDoc {
  const d = (raw && typeof raw === 'object' ? raw : {}) as Partial<OrgDoc>;
  const strings = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string'))] : []);
  return {
    version: 1,
    favorites: strings(d.favorites),
    recents: (Array.isArray(d.recents) ? d.recents : []).filter((r) => r && typeof r.key === 'string' && typeof r.at === 'number').slice(0, MAX_RECENTS),
    hiddenChannels: strings(d.hiddenChannels),
    hiddenCategories: strings(d.hiddenCategories),
    groups: (Array.isArray(d.groups) ? d.groups : []).filter((g) => g && typeof g.id === 'string' && typeof g.name === 'string').map((g) => ({ id: g.id, name: g.name, channels: strings(g.channels) })),
    names: d.names && typeof d.names === 'object' ? Object.fromEntries(Object.entries(d.names).filter(([, v]) => typeof v === 'string' && v)) : {},
    last: d.last && typeof d.last === 'object' && typeof (d.last as ListRef).kind === 'string' ? d.last : undefined,
    view: d.view === 'list' || d.view === 'guide' ? d.view : undefined,
  };
}

export function toggleFavorite(d: OrgDoc, key: string): OrgDoc {
  return { ...d, favorites: d.favorites.includes(key) ? without(d.favorites, key) : [...d.favorites, key] };
}

/** Moves an item of a list to stand at `to` (its place counted in the list without it). */
function moved(list: string[], key: string, to: number): string[] {
  if (!list.includes(key)) return list;
  const rest = without(list, key);
  rest.splice(Math.max(0, Math.min(rest.length, to)), 0, key);
  return rest;
}

export function moveFavorite(d: OrgDoc, key: string, to: number): OrgDoc {
  return { ...d, favorites: moved(d.favorites, key, to) };
}

/** A channel was watched: it goes to the front of the recent ones. */
export function addRecent(d: OrgDoc, key: string, at: number): OrgDoc {
  return { ...d, recents: [{ key, at }, ...d.recents.filter((r) => r.key !== key)].slice(0, MAX_RECENTS) };
}

export function removeRecent(d: OrgDoc, key: string): OrgDoc {
  return { ...d, recents: d.recents.filter((r) => r.key !== key) };
}

export function setChannelHidden(d: OrgDoc, key: string, hidden: boolean): OrgDoc {
  return { ...d, hiddenChannels: hidden ? [...without(d.hiddenChannels, key), key] : without(d.hiddenChannels, key) };
}

export function setCategoryHidden(d: OrgDoc, pid: string, name: string, hidden: boolean): OrgDoc {
  const k = categoryKey(pid, name);
  return { ...d, hiddenCategories: hidden ? [...without(d.hiddenCategories, k), k] : without(d.hiddenCategories, k) };
}

export function renameChannel(d: OrgDoc, key: string, name: string | undefined): OrgDoc {
  const names = { ...d.names };
  const trimmed = name?.trim();
  if (trimmed) names[key] = trimmed;
  else delete names[key];
  return { ...d, names };
}

export const newGroupId = () => `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function createGroup(d: OrgDoc, name: string, id = newGroupId(), channels: string[] = []): OrgDoc {
  const trimmed = name.trim();
  if (!trimmed) return d;
  return { ...d, groups: [...d.groups, { id, name: trimmed, channels }] };
}

export function renameGroup(d: OrgDoc, id: string, name: string): OrgDoc {
  const trimmed = name.trim();
  if (!trimmed) return d;
  return { ...d, groups: d.groups.map((g) => (g.id === id ? { ...g, name: trimmed } : g)) };
}

export function deleteGroup(d: OrgDoc, id: string): OrgDoc {
  const last = d.last?.kind === 'group' && d.last.id === id ? undefined : d.last;
  return { ...d, groups: d.groups.filter((g) => g.id !== id), last };
}

export function setInGroup(d: OrgDoc, id: string, key: string, inGroup: boolean): OrgDoc {
  return { ...d, groups: d.groups.map((g) => (g.id !== id ? g : { ...g, channels: inGroup ? [...without(g.channels, key), key] : without(g.channels, key) })) };
}

export function moveInGroup(d: OrgDoc, id: string, key: string, to: number): OrgDoc {
  return { ...d, groups: d.groups.map((g) => (g.id !== id ? g : { ...g, channels: moved(g.channels, key, to) })) };
}

/**
 * The list Live TV opens on (Settings → Live TV), falling back to one that has something in it:
 * recently watched, else favourites, else every channel. A last list whose group was deleted, or
 * whose provider is gone or switched off, counts as none.
 */
export function openingList(openTo: 'recent' | 'favorites' | 'last', d: OrgDoc, enabledPids: string[]): ListRef {
  const fav: ListRef = d.favorites.length ? { kind: 'favorites' } : { kind: 'all' };
  if (openTo === 'recent') return d.recents.length ? { kind: 'recent' } : fav;
  if (openTo === 'favorites') return fav;
  const last = d.last;
  if (!last) return fav;
  if (last.kind === 'group' && !d.groups.some((g) => g.id === last.id)) return fav;
  if ((last.kind === 'category' || last.kind === 'all') && last.pid !== undefined && !enabledPids.includes(last.pid)) return fav;
  return last;
}

/** A provider was removed: everything that pointed at its channels goes with it. */
export function forgetProvider(d: OrgDoc, pid: string): OrgDoc {
  const own = (key: string) => key.startsWith(`${pid}:`);
  const last = d.last && 'pid' in d.last && d.last.pid === pid ? undefined : d.last;
  return {
    ...d,
    favorites: d.favorites.filter((k) => !own(k)),
    recents: d.recents.filter((r) => !own(r.key)),
    hiddenChannels: d.hiddenChannels.filter((k) => !own(k)),
    hiddenCategories: d.hiddenCategories.filter((k) => !k.startsWith(`${pid}\n`)),
    groups: d.groups.map((g) => ({ ...g, channels: g.channels.filter((k) => !own(k)) })),
    names: Object.fromEntries(Object.entries(d.names).filter(([k]) => !own(k))),
    last,
  };
}

interface OrgState {
  /** The document name this was loaded for (it differs per profile), or null before the first load. */
  loadedFor: string | null;
  doc: OrgDoc;
  favorites: Set<string>;
  hiddenChannels: Set<string>;
  hiddenCategories: Set<string>;
  load: () => Promise<void>;
  /** Applies a change and saves it. */
  change: (fn: (d: OrgDoc) => OrgDoc) => void;
}

let writing: Promise<void> = Promise.resolve();

const derived = (doc: OrgDoc) => ({ doc, favorites: new Set(doc.favorites), hiddenChannels: new Set(doc.hiddenChannels), hiddenCategories: new Set(doc.hiddenCategories) });

export const useOrg = create<OrgState>((set, get) => ({
  loadedFor: null,
  ...derived(EMPTY_ORG),

  async load() {
    const name = profileDoc('live');
    if (get().loadedFor === name) return;
    // Anything still being written for the profile before is on disk first.
    await writing;
    const raw = await docs.read<OrgDoc>(name).catch(() => null);
    set({ loadedFor: name, ...derived(readOrg(raw)) });
  },

  change(fn) {
    const name = get().loadedFor;
    if (!name) return;
    const next = fn(get().doc);
    if (next === get().doc) return;
    set(derived(next));
    // One write after another, each with the document as it then stands.
    writing = writing.then(() => docs.write(name, get().loadedFor === name ? get().doc : next)).catch((e) => console.error('could not save the Live TV lists', e));
  },
}));

export const orgNow = () => useOrg.getState().doc;
