import { describe, expect, it, vi } from 'vitest';

vi.mock('../bridge', () => ({ inShell: false }));
vi.mock('../lib/native', () => ({ docs: { read: async () => null, write: async () => undefined }, secrets: { read: async () => null, write: async () => undefined }, secretBytes: {}, nativeFetch: async () => ({}), cacheFiles: {}, NetworkError: class extends Error {} }));
vi.mock('../state/profiles', () => ({ profileDoc: (name: string) => `p1-${name}` }));
vi.mock('./client', () => ({ liveWorker: {} }));

const { due, guideSources } = await import('./refresh');
import type { Provider } from './types';

const HOUR = 3600_000;
const p = (id: string, over: Partial<Provider> = {}): Provider => ({ id, kind: 'm3u', name: id, enabled: true, addedAt: 0, ...over });

describe('what is due to be read again', () => {
  const now = 1_000 * HOUR;
  const always = () => true;
  it('reads a provider never read, and one older than the schedule allows', () => {
    const list = [p('new'), p('fresh', { channelsAt: now - 2 * HOUR, guideAt: now - 2 * HOUR }), p('old', { channelsAt: now - 30 * HOUR, guideAt: now - 13 * HOUR })];
    expect(due(list, now, 24, 12, always)).toEqual({ channels: ['new', 'old'], guide: ['new', 'old'] });
  });
  it('never by itself when the schedule says so, except a first read', () => {
    const list = [p('new'), p('old', { channelsAt: now - 900 * HOUR, guideAt: now - 900 * HOUR })];
    expect(due(list, now, 0, 0, always)).toEqual({ channels: ['new'], guide: ['new'] });
  });
  it('leaves out providers switched off, and guides that are not read by address', () => {
    const list = [p('off', { enabled: false }), p('xt', { kind: 'xtream' })];
    expect(due(list, now, 24, 12, (x) => x.kind === 'm3u')).toEqual({ channels: ['xt'], guide: [] });
  });
});

describe('where a provider’s guide comes from', () => {
  it('prefers the addresses typed in, at most two, over the ones the playlist names', () => {
    const typed = guideSources(p('a'), { url: 'http://x/list.m3u', epgUrls: ['https://g.example/1.xml', 'file:///c:/x.xml', 'https://g.example/2.xml.gz', 'https://g.example/3.xml'], listedEpgUrls: ['https://listed.example/a.xml'] });
    expect(typed.map((g) => g.url)).toEqual(['https://g.example/1.xml', 'https://g.example/2.xml.gz']);
    const listed = guideSources(p('a'), { url: 'http://x/list.m3u', listedEpgUrls: ['https://listed.example/a.xml', 'https://listed.example/b.xml'] });
    expect(listed.map((g) => g.url)).toEqual(['https://listed.example/a.xml', 'https://listed.example/b.xml']);
    // Each address is kept under an id of its own, the same every time, without the address in it.
    expect(listed[0].src).toMatch(/^a:[0-9a-z]+$/);
    expect(guideSources(p('a'), { listedEpgUrls: ['https://listed.example/a.xml'] })[0].src).toBe(listed[0].src);
  });
  it('downloads an Xtream panel’s whole guide only when asked to', () => {
    const login = { server: 'http://tv.example', username: 'u', password: 'p' };
    expect(guideSources(p('x', { kind: 'xtream' }), login)).toEqual([]);
    expect(guideSources(p('x', { kind: 'xtream', fullGuide: true }), login)).toEqual([{ src: 'x:xmltv', url: 'http://tv.example/xmltv.php?username=u&password=p' }]);
  });
});
