// The channels in memory, by provider. Tens of thousands of them, so they are not kept in a
// React store: components subscribe to a version number and read the lists from here.

import { create } from 'zustand';
import type { ChannelsEvent } from './client';
import { fold } from './names';
import { categoryKey, type ListRef, type OrgDoc } from './org';
import { channelKey, type Channel, type Provider } from './types';

export interface Category {
  pid: string;
  /** Empty for the channels that are in no category. */
  name: string;
  count: number;
}

export interface ProviderData {
  pid: string;
  list: Channel[];
  byId: Map<string, Channel>;
  categories: Category[];
  byCategory: Map<string, Channel[]>;
  /** The whole list has arrived (false while the first slices of a first load are shown). */
  complete: boolean;
  /** Names folded for searching, made the first time someone searches. */
  folded?: string[];
}

interface LiveState {
  /** Goes up whenever any provider's channels change. */
  version: number;
  /** What each provider is doing right now, in words, for the status line. */
  busy: Record<string, string>;
}

export const useLive = create<LiveState>(() => ({ version: 0, busy: {} }));

const data = new Map<string, ProviderData>();
const arriving = new Map<string, Channel[]>();

export function setBusy(pid: string, text: string | null) {
  const busy = { ...useLive.getState().busy };
  if (text) busy[pid] = text;
  else delete busy[pid];
  useLive.setState({ busy });
}

function publish(pid: string, list: Channel[], complete: boolean) {
  const byId = new Map<string, Channel>();
  const byCategory = new Map<string, Channel[]>();
  for (const c of list) {
    byId.set(c.id, c);
    if (!c.groups.length) {
      const other = byCategory.get('');
      if (other) other.push(c);
      else byCategory.set('', [c]);
      continue;
    }
    for (const g of c.groups) {
      const members = byCategory.get(g);
      if (members) members.push(c);
      else byCategory.set(g, [c]);
    }
  }
  const categories: Category[] = [];
  for (const [name, members] of byCategory) if (name) categories.push({ pid, name, count: members.length });
  const other = byCategory.get('');
  if (other) categories.push({ pid, name: '', count: other.length });
  data.set(pid, { pid, list, byId, categories, byCategory, complete });
  useLive.setState({ version: useLive.getState().version + 1 });
}

/** A slice of a provider's channel list from the worker. */
export function acceptChannels(e: ChannelsEvent) {
  const slice = e.slice as Channel[];
  for (const c of slice) c.pid = e.pid;
  let buf = arriving.get(e.pid);
  if (!buf) arriving.set(e.pid, (buf = []));
  for (const c of slice) buf.push(c);
  const shown = data.get(e.pid);
  // A first load shows what has arrived so far; a refresh swaps the whole list in at the end,
  // so the list on screen does not jump while it is being read.
  if (e.done) {
    arriving.delete(e.pid);
    publish(e.pid, buf, true);
  } else if (!shown || !shown.complete) {
    publish(e.pid, buf.slice(), false);
  }
}

export function providerData(pid: string): ProviderData | undefined {
  return data.get(pid);
}

export function dropProvider(pid: string) {
  arriving.delete(pid);
  if (data.delete(pid)) useLive.setState({ version: useLive.getState().version + 1 });
}

/** A channel by its key (`provider:channel`). */
export function findChannel(key: string): Channel | undefined {
  const colon = key.indexOf(':');
  if (colon < 0) return undefined;
  return data.get(key.slice(0, colon))?.byId.get(key.slice(colon + 1));
}

/** Whether every category a channel is in has been hidden. */
function inHiddenCategory(c: Channel, hidden: Set<string>): boolean {
  if (!hidden.size) return false;
  if (!c.groups.length) return hidden.has(categoryKey(c.pid, ''));
  for (const g of c.groups) if (!hidden.has(categoryKey(c.pid, g))) return false;
  return true;
}

export interface ListOptions {
  /** Enabled providers, in the user's order. */
  providers: Provider[];
  hiddenChannels: Set<string>;
  hiddenCategories: Set<string>;
  showHidden: boolean;
}

/** The channels of a list, in its order. */
export function channelsOf(ref: ListRef, org: OrgDoc, o: ListOptions): Channel[] {
  const enabled = new Set(o.providers.map((p) => p.id));
  const visible = (c: Channel) => o.showHidden || !o.hiddenChannels.has(channelKey(c));
  const fromKeys = (keys: string[]) => {
    const out: Channel[] = [];
    for (const key of keys) {
      const c = findChannel(key);
      if (c && enabled.has(c.pid) && visible(c)) out.push(c);
    }
    return out;
  };
  switch (ref.kind) {
    case 'recent':
      return fromKeys(org.recents.map((r) => r.key));
    case 'favorites':
      return fromKeys(org.favorites);
    case 'group':
      return fromKeys(org.groups.find((g) => g.id === ref.id)?.channels ?? []);
    case 'category': {
      if (!enabled.has(ref.pid)) return [];
      const members = data.get(ref.pid)?.byCategory.get(ref.name) ?? [];
      return o.showHidden || !o.hiddenChannels.size ? members : members.filter(visible);
    }
    case 'all': {
      const out: Channel[] = [];
      const plain = o.showHidden || (!o.hiddenChannels.size && !o.hiddenCategories.size);
      for (const p of o.providers) {
        if (ref.pid && p.id !== ref.pid) continue;
        const list = data.get(p.id)?.list;
        if (!list) continue;
        if (plain) for (const c of list) out.push(c);
        else for (const c of list) if (!o.hiddenChannels.has(channelKey(c)) && !inHiddenCategory(c, o.hiddenCategories)) out.push(c);
      }
      return out;
    }
  }
}

/**
 * Channels whose name (the provider's, or the one the user gave) has every word typed. Names
 * that start with what was typed come first; otherwise the lists' own order.
 */
export function searchChannels(query: string, o: ListOptions, names: Record<string, string>, limit = 300): Channel[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const first: Channel[] = [];
  const rest: Channel[] = [];
  const renamed = Object.keys(names).length > 0;
  for (const p of o.providers) {
    const d = data.get(p.id);
    if (!d) continue;
    d.folded ??= d.list.map((c) => fold(c.name));
    for (let i = 0; i < d.list.length; i++) {
      const c = d.list[i];
      let name = d.folded[i];
      if (renamed) {
        const own = names[channelKey(c)];
        if (own) name = `${fold(own)} ${name}`;
      }
      let all = true;
      for (const w of words) {
        if (!name.includes(w)) {
          all = false;
          break;
        }
      }
      if (!all) continue;
      if (!o.showHidden && (o.hiddenChannels.has(channelKey(c)) || inHiddenCategory(c, o.hiddenCategories))) continue;
      (name.startsWith(words[0]) ? first : rest).push(c);
      if (first.length >= limit) return first;
    }
  }
  return first.concat(rest).slice(0, limit);
}

/** For tests: forget everything. */
export function resetLiveData() {
  data.clear();
  arriving.clear();
  useLive.setState({ version: 0, busy: {} });
}
