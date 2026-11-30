import { describe, expect, it } from 'vitest';
import { canCatchUp, catchupStreamUrl, channelByNumber, DEFAULT_USER_AGENT, neighbour, retryDelay, RETRY_DELAYS_MS, streamHeaders, streamUrl } from './play';
import type { Channel, Provider, ProviderSecret } from './types';

const m3u: Provider = { id: 'p', kind: 'm3u', name: 'P', enabled: true, addedAt: 0 };
const xtream: Provider = { id: 'x', kind: 'xtream', name: 'X', enabled: true, addedAt: 0, output: 'm3u8', account: { formats: ['ts', 'm3u8'], timezone: 'UTC' } };
const login: ProviderSecret = { server: 'http://tv.example:8080', username: 'me', password: 'p&ss' };
const ch = (over: Partial<Channel>): Channel => ({ id: '1', pid: 'p', name: 'One', groups: [], ...over });

describe('what a channel is played from', () => {
  it('plays an M3U channel from its own address, and only a web address', () => {
    expect(streamUrl(ch({ url: 'https://cdn.example/1.m3u8' }), m3u, {})).toBe('https://cdn.example/1.m3u8');
    expect(streamUrl(ch({ url: 'rtp://239.0.0.1:1234' }), m3u, {})).toBeNull();
    expect(streamUrl(ch({}), m3u, {})).toBeNull();
  });

  it('builds an Xtream address from the sign-in, unless the panel names its own', () => {
    expect(streamUrl(ch({ pid: 'x', sid: 42 }), xtream, login)).toBe('http://tv.example:8080/live/me/p%26ss/42.m3u8');
    expect(streamUrl(ch({ pid: 'x', sid: 42, direct: 'https://direct.example/a.ts' }), xtream, login)).toBe('https://direct.example/a.ts');
    // An account that only allows ts gets ts whatever was chosen.
    expect(streamUrl(ch({ pid: 'x', sid: 42 }), { ...xtream, account: { formats: ['ts'] } }, login)).toBe('http://tv.example:8080/live/me/p%26ss/42.ts');
    expect(streamUrl(ch({ pid: 'x', sid: 42 }), xtream, {})).toBeNull();
  });

  it('builds catch-up addresses only within what the provider keeps', () => {
    const now = Date.parse('2026-11-30T20:00:00Z') / 1000;
    const prog = { start: now - 2 * 3600, stop: now - 3600, title: 'Earlier' };
    const x = ch({ pid: 'x', sid: 42, catchup: { mode: 'xc', days: 2 } });
    expect(catchupStreamUrl(x, xtream, login, prog, now)).toBe('http://tv.example:8080/timeshift/me/p%26ss/60/2026-11-30:18-00/42.m3u8');
    expect(catchupStreamUrl(x, xtream, login, { ...prog, start: now - 3 * 86400, stop: now - 3 * 86400 + 3600 }, now)).toBeNull();
    expect(catchupStreamUrl(ch({ pid: 'x', sid: 42 }), xtream, login, prog, now)).toBeNull();
    const shift = ch({ url: 'http://tv.example/live/1.m3u8', catchup: { mode: 'shift', days: 1 } });
    expect(catchupStreamUrl(shift, m3u, {}, prog, now)).toBe(`http://tv.example/live/1.m3u8?utc=${prog.start}&lutc=${now}`);
    // A programme that has not begun cannot be played from its start.
    expect(canCatchUp(shift, { start: now + 60 }, now)).toBe(false);
  });
});

describe('the headers a channel is played with', () => {
  it('uses the channel’s own, else the provider’s user agent, else ROVE’s', () => {
    expect(streamHeaders(ch({}), m3u)).toEqual({ userAgent: DEFAULT_USER_AGENT, referrer: '', fields: '' });
    expect(streamHeaders(ch({}), { ...m3u, userAgent: 'VLC/3' }).userAgent).toBe('VLC/3');
    expect(streamHeaders(ch({ userAgent: 'Own/1', referrer: 'https://ref.example/' }), { ...m3u, userAgent: 'VLC/3' })).toMatchObject({ userAgent: 'Own/1', referrer: 'https://ref.example/' });
  });

  it('passes other headers to mpv escaped, and drops any that could be abused', () => {
    const h = streamHeaders(ch({ headers: { Origin: 'https://a.example', 'X-Token': 'a,b', Host: 'evil', 'Bad Name': 'x', 'X-Split': 'a\r\nInjected: 1' } }), m3u);
    expect(h.fields).toBe('Origin: https://a.example,X-Token: a\\,b');
    expect(streamHeaders(ch({ userAgent: 'x\r\ny' }), m3u).userAgent).toBe(DEFAULT_USER_AGENT);
  });
});

describe('moving between channels', () => {
  const list = [ch({ id: 'a', num: 101 }), ch({ id: 'b', num: 5 }), ch({ id: 'c' })];
  it('goes round at the ends', () => {
    expect(neighbour(list, list[2], 1)?.id).toBe('a');
    expect(neighbour(list, list[0], -1)?.id).toBe('c');
    expect(neighbour(list, list[1], 1)?.id).toBe('c');
    // One that left the list (hidden meanwhile) starts from the top or the bottom.
    expect(neighbour(list, ch({ id: 'zz' }), 1)?.id).toBe('a');
    expect(neighbour([list[0]], list[0], 1)).toBeNull();
  });

  it('finds a typed number by the provider’s numbering, else by place', () => {
    expect(channelByNumber(list, 101)?.id).toBe('a');
    expect(channelByNumber(list, 5)?.id).toBe('b');
    expect(channelByNumber(list, 3)?.id).toBe('c');
    expect(channelByNumber(list, 4)).toBeNull();
    expect(channelByNumber(list, 0)).toBeNull();
  });

  it('waits longer before each try at getting a channel back, then gives up', () => {
    expect(RETRY_DELAYS_MS.map((_, i) => retryDelay(i))).toEqual(RETRY_DELAYS_MS);
    for (let i = 1; i < RETRY_DELAYS_MS.length; i++) expect(RETRY_DELAYS_MS[i]).toBeGreaterThan(RETRY_DELAYS_MS[i - 1]);
    expect(retryDelay(RETRY_DELAYS_MS.length)).toBeNull();
  });
});
