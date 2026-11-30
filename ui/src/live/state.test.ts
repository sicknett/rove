import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/native', () => ({ docs: { read: async () => null, write: async () => undefined } }));
vi.mock('../state/profiles', () => ({ profileDoc: (name: string) => `p1-${name}` }));

const state = await import('./state');
const org = await import('./org');
const { channelKey } = await import('./types');
import type { Provider, StoredChannel } from './types';

const provider = (id: string): Provider => ({ id, kind: 'm3u', name: id, enabled: true, addedAt: 0 });
const ch = (id: string, name: string, groups: string[] = [], extra: Partial<StoredChannel> = {}): StoredChannel => ({ id, name, groups, ...extra });

/** Hands a provider's list over as the worker does: in slices, the last one marked done. */
function deliver(pid: string, list: StoredChannel[], slice = 2) {
  for (let i = 0; i < list.length || i === 0; i += slice) {
    state.acceptChannels({ ev: 'channels', pid, slice: structuredClone(list.slice(i, i + slice)), total: list.length, done: i + slice >= list.length });
  }
}

const A = [ch('1', 'US: CNN', ['News']), ch('2', 'BBC One', ['UK', 'News']), ch('3', 'ESPN', ['Sports']), ch('4', 'Loose')];
const B = [ch('x1', 'Canal+ Sport', ['Sports']), ch('x2', 'Télé Matin', ['France'])];

beforeEach(() => {
  state.resetLiveData();
  deliver('a', A);
  deliver('b', B);
});

const opts = (over: Partial<Parameters<typeof state.channelsOf>[2]> = {}) => ({ providers: [provider('a'), provider('b')], hiddenChannels: new Set<string>(), hiddenCategories: new Set<string>(), showHidden: false, ...over });

describe('channels in memory', () => {
  it('shows the slices of a first load as they come, and the whole list at the end', () => {
    state.resetLiveData();
    const seen: number[] = [];
    const big = Array.from({ length: 5 }, (_, i) => ch(String(i), `C${i}`));
    for (let i = 0; i < 5; i += 2) {
      state.acceptChannels({ ev: 'channels', pid: 'a', slice: big.slice(i, i + 2), total: 5, done: i + 2 >= 5 });
      seen.push(state.providerData('a')!.list.length);
    }
    expect(seen).toEqual([2, 4, 5]);
    expect(state.providerData('a')!.complete).toBe(true);
    // Every channel knows its provider.
    expect(state.providerData('a')!.list.every((c) => c.pid === 'a')).toBe(true);
  });

  it('swaps a refreshed list in only once it has all arrived', () => {
    state.acceptChannels({ ev: 'channels', pid: 'a', slice: [ch('9', 'New')], total: 3, done: false });
    // The old, complete list stays on screen meanwhile.
    expect(state.providerData('a')!.list).toHaveLength(4);
    state.acceptChannels({ ev: 'channels', pid: 'a', slice: [ch('10', 'Newer'), ch('11', 'Newest')], total: 3, done: true });
    expect(state.providerData('a')!.list.map((c) => c.id)).toEqual(['9', '10', '11']);
  });

  it('files channels under every category they are in, and the rest under none', () => {
    const d = state.providerData('a')!;
    expect(d.categories.map((c) => [c.name, c.count])).toEqual([
      ['News', 2],
      ['UK', 1],
      ['Sports', 1],
      ['', 1],
    ]);
    expect(state.findChannel('a:2')?.name).toBe('BBC One');
    expect(state.findChannel('nope')).toBeUndefined();
  });

  it('gives each list its channels in its own order', () => {
    let d = org.EMPTY_ORG;
    d = org.toggleFavorite(org.toggleFavorite(d, 'b:x1'), 'a:3');
    d = org.addRecent(org.addRecent(d, 'a:1', 1), 'a:2', 2);
    d = org.createGroup(d, 'Mine', 'g', ['a:4', 'b:x2', 'gone:1']);
    const names = (ref: Parameters<typeof state.channelsOf>[0], o = opts()) => state.channelsOf(ref, d, o).map((c) => c.name);
    expect(names({ kind: 'favorites' })).toEqual(['Canal+ Sport', 'ESPN']);
    expect(names({ kind: 'recent' })).toEqual(['BBC One', 'US: CNN']);
    // A channel that no longer exists is passed over.
    expect(names({ kind: 'group', id: 'g' })).toEqual(['Loose', 'Télé Matin']);
    expect(names({ kind: 'category', pid: 'a', name: 'News' })).toEqual(['US: CNN', 'BBC One']);
    expect(names({ kind: 'all', pid: 'b' })).toEqual(['Canal+ Sport', 'Télé Matin']);
    expect(names({ kind: 'all' })).toHaveLength(6);
    // A provider switched off shows nowhere, favourites included.
    expect(names({ kind: 'favorites' }, opts({ providers: [provider('a')] }))).toEqual(['ESPN']);
    expect(names({ kind: 'category', pid: 'b', name: 'Sports' }, opts({ providers: [provider('a')] }))).toEqual([]);
  });

  it('leaves hidden channels and categories out until asked to show them', () => {
    const hiddenChannels = new Set([channelKey({ pid: 'a', id: '1' })]);
    const hiddenCategories = new Set([org.categoryKey('a', 'Sports'), org.categoryKey('a', 'UK')]);
    const all = (o: ReturnType<typeof opts>) => state.channelsOf({ kind: 'all', pid: 'a' }, org.EMPTY_ORG, o).map((c) => c.id);
    // ESPN is only in a hidden category; BBC One is also in News, which is not hidden.
    expect(all(opts({ hiddenChannels, hiddenCategories }))).toEqual(['2', '4']);
    expect(all(opts({ hiddenChannels, hiddenCategories, showHidden: true }))).toEqual(['1', '2', '3', '4']);
    expect(state.channelsOf({ kind: 'category', pid: 'a', name: 'News' }, org.EMPTY_ORG, opts({ hiddenChannels })).map((c) => c.id)).toEqual(['2']);
  });

  it('searches names with every word, accents aside, names that start with the words first', () => {
    const find = (q: string, names: Record<string, string> = {}, o = opts()) => state.searchChannels(q, o, names).map((c) => c.name);
    expect(find('sport')).toEqual(['Canal+ Sport']);
    expect(find('tele')).toEqual(['Télé Matin']);
    expect(find('one bbc')).toEqual(['BBC One']);
    expect(find('cnn')).toEqual(['US: CNN']);
    expect(find('e')).toEqual(['ESPN', 'BBC One', 'Loose', 'Télé Matin']);
    // A name the person gave is searched too.
    expect(find('headlines', { 'a:1': 'Headlines' })).toEqual(['US: CNN']);
    expect(find('cnn', {}, opts({ hiddenChannels: new Set(['a:1']) }))).toEqual([]);
    expect(find('   ')).toEqual([]);
  });

  it('forgets a removed provider', () => {
    state.dropProvider('a');
    expect(state.providerData('a')).toBeUndefined();
    expect(state.findChannel('a:1')).toBeUndefined();
  });
});
