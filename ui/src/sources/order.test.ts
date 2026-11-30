import { describe, expect, it } from 'vitest';
import type { SourcedStream, Stream } from '../addons/types';
import { activeRules, arrangeStreams, inPersonOrder, kindsInOrder, providerLeads, providerRanking, type OrderPrefs } from './order';
import { NO_QUALITY_PREFS, type QualityPrefs } from './quality';
import { autoPick, orderStreams } from './select';

const OFF: OrderPrefs & QualityPrefs = { ...NO_QUALITY_PREFS, customOrder: false, kindOrder: ['servers', 'addons'], providerOrder: [], sortRules: ['provider'], perProviderLimit: 0 };
const mine = (p: Partial<OrderPrefs & QualityPrefs>): OrderPrefs & QualityPrefs => ({ ...OFF, customOrder: true, ...p });

const s = (addonId: string, rank: number, text: Stream = {}): SourcedStream => ({ addonId, addonName: addonId, rank, url: `https://cdn.example/${addonId}/${rank}.mkv`, ...text });
const ids = (list: SourcedStream[]) => list.map((x) => `${x.addonId}${x.rank}`);

// Two addons and a media server, each with its own order.
const found = [
  s('torrentio', 0, { name: '[RD download] Torrentio\n4k', title: 'Film.2160p.WEB-DL.HEVC\n👤 310 💾 18.4 GB' }),
  s('torrentio', 1, { name: '[RD+] Torrentio\n1080p', title: 'Film.1080p.WEB-DL.x264\n👤 95 💾 4.2 GB' }),
  s('torrentio', 2, { name: '[RD+] Torrentio\n4k HDR', title: 'Film.2160p.BluRay.HDR.HEVC\n👤 40 💾 31 GB' }),
  s('aio', 0, { name: '[RD⚡] AIOStreams 1080p', description: '🎥 BluRay 🎞️ AVC\n📦 9.8 GB' }),
  s('aio', 1, { name: '[RD⚡] AIOStreams 4K', description: '🎥 WEB-DL 📺 DV 🎞️ HEVC\n📦 22 GB' }),
  s('aio', 2, { name: '[RD⏳] AIOStreams 720p', description: '🎥 HDTV\n📦 1.1 GB' }),
  s('server:home', 0, { name: 'Home\n1080p', title: '1080p · H264 · AC3 · 7.9 GB', behaviorHints: { videoSize: 7_900_000_000 } }),
];
const servers = ['server:home'];
const addons = ['torrentio', 'aio'];

describe('the default order', () => {
  it('is exactly each addon’s own order, servers first, while “my own order” is off', () => {
    const ranking = providerRanking(servers, addons, OFF);
    expect(ranking).toEqual(['server:home', 'torrentio', 'aio']);
    const out = arrangeStreams(found, ranking, OFF);
    expect(out).toEqual(orderStreams(found, ranking));
    expect(ids(out)).toEqual(['server:home0', 'torrentio0', 'torrentio1', 'torrentio2', 'aio0', 'aio1', 'aio2']);
    // What is saved for the person's order is ignored while the switch is off.
    const saved = { ...OFF, kindOrder: ['addons', 'servers'] as OrderPrefs['kindOrder'], providerOrder: ['aio'], sortRules: ['cached', 'sizeAsc'] as OrderPrefs['sortRules'], perProviderLimit: 1 };
    expect(ids(arrangeStreams(found, providerRanking(servers, addons, saved), saved))).toEqual(ids(out));
    expect(providerLeads(saved)).toBe(true);
  });

  it('only moves sources a quality preference sets aside, to the end, in the same order', () => {
    const cap = { ...OFF, maxResolution: '1080p' as const };
    const ranking = providerRanking(servers, addons, cap);
    expect(ids(arrangeStreams(found, ranking, cap))).toEqual(['server:home0', 'torrentio1', 'aio0', 'aio2', 'torrentio0', 'torrentio2', 'aio1']);
    const noDv = { ...OFF, avoidDolbyVision: true };
    expect(ids(arrangeStreams(found, ranking, noDv))).toEqual(['server:home0', 'torrentio0', 'torrentio1', 'torrentio2', 'aio0', 'aio2', 'aio1']);
    // "Prefer HDR" alone reorders nothing: it only changes which source is picked.
    expect(arrangeStreams(found, ranking, { ...OFF, preferHdr: true })).toEqual(orderStreams(found, ranking));
  });
});

describe('my own source order', () => {
  it('changes nothing by itself: provider order is the only rule to begin with', () => {
    const p = mine({});
    expect(ids(arrangeStreams(found, providerRanking(servers, addons, p), p))).toEqual(ids(orderStreams(found, ['server:home', 'torrentio', 'aio'])));
    expect(providerLeads(p)).toBe(true);
  });

  it('puts the kinds of provider, and the providers within a kind, in the person’s order', () => {
    expect(providerRanking(servers, addons, mine({ kindOrder: ['addons', 'servers'] }))).toEqual(['torrentio', 'aio', 'server:home']);
    expect(providerRanking(servers, addons, mine({ providerOrder: ['aio'] }))).toEqual(['server:home', 'aio', 'torrentio']);
    // A provider that was removed since, or one added since: the first is ignored, the second follows the placed ones.
    expect(providerRanking(['server:a', 'server:b'], ['x', 'y', 'z'], mine({ providerOrder: ['z', 'gone', 'server:b', 'x'] }))).toEqual(['server:b', 'server:a', 'z', 'x', 'y']);
    expect(kindsInOrder(['addons'])).toEqual(['addons', 'servers']);
    expect(kindsInOrder(undefined)).toEqual(['servers', 'addons']);
    expect(inPersonOrder(['a', 'b', 'c'], ['c', 'a'])).toEqual(['c', 'a', 'b']);
    const p = mine({ kindOrder: ['addons', 'servers'], providerOrder: ['aio', 'torrentio'] });
    expect(ids(arrangeStreams(found, providerRanking(servers, addons, p), p))).toEqual(['aio0', 'aio1', 'aio2', 'torrentio0', 'torrentio1', 'torrentio2', 'server:home0']);
  });

  it('sorts inside each provider by the rules below “provider order”', () => {
    const p = mine({ sortRules: ['provider', 'cached', 'resolution'] });
    expect(ids(arrangeStreams(found, providerRanking(servers, addons, p), p))).toEqual(['server:home0', 'torrentio2', 'torrentio1', 'torrentio0', 'aio1', 'aio0', 'aio2']);
    expect(providerLeads(p)).toBe(true);
  });

  it('sorts across providers by the rules above it, the provider settling ties', () => {
    const p = mine({ sortRules: ['cached', 'resolution', 'provider'] });
    const ranking = providerRanking(servers, addons, p);
    // Cached (and the server's own copy) first; among those 4K, then 1080p in provider order.
    expect(ids(arrangeStreams(found, ranking, p))).toEqual(['torrentio2', 'aio1', 'server:home0', 'torrentio1', 'aio0', 'torrentio0', 'aio2']);
    expect(providerLeads(p)).toBe(false);
    expect(ids(arrangeStreams(found, ranking, mine({ sortRules: ['hdr'] }))).slice(0, 2)).toEqual(['torrentio2', 'aio1']);
    expect(ids(arrangeStreams(found, ranking, mine({ sortRules: ['sizeDesc'] }))).slice(0, 3)).toEqual(['torrentio2', 'aio1', 'torrentio0']);
    expect(ids(arrangeStreams(found, ranking, mine({ sortRules: ['sizeAsc'] }))).slice(0, 3)).toEqual(['aio2', 'torrentio1', 'server:home0']);
    // Seeders: only the torrent addon says; the rest keep their order after it.
    expect(ids(arrangeStreams(found, ranking, mine({ sortRules: ['seeders'] })))).toEqual(['torrentio0', 'torrentio1', 'torrentio2', 'server:home0', 'aio0', 'aio1', 'aio2']);
  });

  it('puts sources that do not say last for that rule, never first', () => {
    const list = [s('a', 0, { name: 'no word about size or resolution' }), s('a', 1, { name: '720p', title: '900 MB' }), s('a', 2, { name: '1080p', title: '2 GB' })];
    for (const rule of ['resolution', 'sizeDesc', 'sizeAsc'] as const) {
      expect(ids(arrangeStreams(list, ['a'], mine({ sortRules: [rule] }))).at(-1), rule).toBe('a0');
    }
  });

  it('keeps at most so many from each provider, after sorting, and never counts rows without a link', () => {
    const p = mine({ sortRules: ['provider', 'resolution'], perProviderLimit: 2 });
    const note = s('aio', 3, { url: undefined, name: 'Statistics' });
    const out = arrangeStreams([...found, note], providerRanking(servers, addons, p), p);
    expect(ids(out)).toEqual(['server:home0', 'torrentio0', 'torrentio2', 'aio1', 'aio0', 'aio3']);
    // Sources a preference sets aside give way to ones it does not, inside the limit.
    const capped = mine({ sortRules: ['provider', 'resolution'], perProviderLimit: 1, maxResolution: '1080p' });
    expect(ids(arrangeStreams(found, providerRanking(servers, addons, capped), capped))).toEqual(['server:home0', 'torrentio1', 'aio0']);
  });

  it('ignores rules it does not know, a rule named twice, and the second of the two size rules', () => {
    expect(activeRules(['cached', 'cached', 'nonsense' as never, 'sizeAsc', 'sizeDesc', 'provider'])).toEqual(['cached', 'sizeAsc', 'provider']);
    expect(activeRules(undefined)).toEqual([]);
    expect(providerLeads(mine({ sortRules: [] }))).toBe(true);
  });

  it('feeds the auto-play rules: “first source” is the first in the person’s order', () => {
    const p = mine({ sortRules: ['cached', 'resolution', 'provider'] });
    const ordered = arrangeStreams(found, providerRanking(servers, addons, p), p);
    expect(autoPick(ordered, { mode: 'first', quality: p })).toMatchObject({ addonId: 'torrentio', rank: 2 });
    expect(autoPick(ordered, { mode: 'first', quality: { ...p, maxResolution: '1080p' } })).toMatchObject({ addonId: 'server:home' });
    expect(autoPick(ordered, { mode: 'regex', regex: 'aiostreams', quality: { ...p, avoidDolbyVision: true } })).toMatchObject({ addonId: 'aio', rank: 0 });
  });
});
