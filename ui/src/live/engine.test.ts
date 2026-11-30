import { describe, expect, it } from 'vitest';
import { LiveEngine, type ChannelsResult, type GuideResult, type JobSpec } from './engine';
import { MemoryKV } from './kv';
import type { StoredChannel } from './types';

const NOW = Date.parse('2026-11-30T18:30:00Z') / 1000;
const stamp = (sec: number) => new Date(sec * 1000).toISOString().replace(/[-:T]/g, '').slice(0, 14);

function setup(flushBytes?: number) {
  const kv = new MemoryKV();
  const got: Record<string, StoredChannel[]> = {};
  const messages: { pid: string; size: number; done: boolean; total: number }[] = [];
  const engine = new LiveEngine(
    kv,
    (m) => {
      (got[m.pid] ??= []).push(...m.slice);
      messages.push({ pid: m.pid, size: m.slice.length, done: m.done, total: m.total });
    },
    () => NOW,
    flushBytes,
  );
  /** Feeds text to a job in pieces of an awkward size. */
  const run = async <T>(spec: JobSpec, text: string, piece = 997): Promise<T> => {
    const job = engine.open(spec);
    const bytes = new TextEncoder().encode(text);
    for (let i = 0; i < bytes.length; i += piece) await job.push(bytes.subarray(i, i + piece));
    return (await job.close()) as T;
  };
  return { kv, engine, got, messages, run };
}

const PLAYLIST = `#EXTM3U x-tvg-url="https://guide.example/a.xml.gz"
#EXTINF:-1 tvg-id="CNN.us" tvg-logo="https://l.example/cnn.png" group-title="News",US: CNN HD
http://tv.example/live/u/p/1.ts
#EXTINF:-1 tvg-id="" tvg-name="BBC One" group-title="UK",UK | BBC 1 (London)
http://tv.example/live/u/p/2.ts
#EXTINF:-1 group-title="Portugal",RTP 1 FHD
http://tv.example/live/u/p/3.ts
#EXTINF:-1 tvg-id="shifted.tv" tvg-shift="2" group-title="Other",Shifted
http://tv.example/live/u/p/4.ts
#EXTINF:-1 tvg-id="nothing.tv" group-title="Other",Not In The Guide
http://tv.example/live/u/p/5.ts
#EXTINF:-1 group-title="Films",Heat (1995)
http://tv.example/movie/u/p/900.mkv
`;

const programme = (ch: string, start: number, minutes: number, title: string, extra = '') =>
  `<programme start="${stamp(start)} +0000"${minutes ? ` stop="${stamp(start + minutes * 60)} +0000"` : ''} channel="${ch}"><title>${title}</title>${extra}</programme>\n`;

const GUIDE =
  `<?xml version="1.0" encoding="UTF-8"?>\n<tv>\n` +
  `<channel id="cnn.US"><display-name>CNN</display-name></channel>\n` +
  `<channel id="bbc1.uk"><display-name>BBC One</display-name><display-name>BBC 1</display-name></channel>\n` +
  `<channel id="rtp1.pt"><display-name>RTP 1</display-name></channel>\n` +
  `<channel id="shifted.tv"><display-name>Shifted</display-name></channel>\n` +
  programme('cnn.US', NOW - 1800, 60, 'The Situation Room', '<desc>News &amp; talk.</desc><category>News</category>') +
  programme('cnn.US', NOW + 1800, 0, 'Erin Burnett OutFront') +
  programme('cnn.US', NOW + 5400, 60, 'Anderson Cooper 360') +
  programme('bbc1.uk', NOW - 3600, 90, 'The One Show') +
  programme('bbc1.uk', NOW + 1800, 30, 'EastEnders', '<episode-num system="onscreen">S41E190</episode-num>') +
  programme('rtp1.pt', NOW - 600, 60, 'Telejornal') +
  programme('rtp1.pt', NOW - 86400, 60, 'Telejornal (yesterday)') +
  programme('shifted.tv', NOW, 60, 'Two Hours On') +
  programme('unlisted.tv', NOW, 60, 'A Channel The Guide Never Declared') +
  `</tv>\n`;

const WINDOW = { from: NOW - 6 * 3600, to: NOW + 48 * 3600 };

describe('reading a playlist in the worker', () => {
  it('hands the live channels over, counts the rest, and makes the bytes to keep', async () => {
    const { got, messages, run, engine } = setup();
    const result = await run<ChannelsResult>({ kind: 'm3u', pid: 'tv1' }, PLAYLIST, 53);
    expect(result).toMatchObject({ count: 5, other: 1, epgUrls: ['https://guide.example/a.xml.gz'] });
    expect(got.tv1.map((c) => c.name)).toEqual(['US: CNN HD', 'UK | BBC 1 (London)', 'RTP 1 FHD', 'Shifted', 'Not In The Guide']);
    expect(messages).toEqual([{ pid: 'tv1', size: 5, done: true, total: 5 }]);

    // The bytes are the list again: a second start reads them and gets the same channels.
    const again = setup();
    const job = again.engine.open({ kind: 'cache', pid: 'tv1' });
    await job.push(new Uint8Array(result.cache));
    expect(await job.close()).toEqual({ count: 5, other: 1, epgUrls: ['https://guide.example/a.xml.gz'] });
    expect(again.got.tv1).toEqual(got.tv1);
    void engine;
  });

  it('hands a long list over in slices', async () => {
    const { messages, run } = setup();
    let text = '#EXTM3U\n';
    for (let i = 0; i < 4500; i++) text += `#EXTINF:-1 tvg-id="c${i}" group-title="G${i % 40}",Channel ${i}\nhttp://tv.example/live/u/p/${i}.ts\n`;
    const result = await run<ChannelsResult>({ kind: 'm3u', pid: 'big' }, text, 64 * 1024);
    expect(result.count).toBe(4500);
    expect(messages.map((m) => [m.size, m.done])).toEqual([[2000, false], [2000, false], [500, true]]);
  });

  it('says so when the address gave something that is not a playlist', async () => {
    const { run, got } = setup();
    await expect(run({ kind: 'm3u', pid: 'tv1' }, '<html><body>Sign in</body></html>')).rejects.toThrow(/did not give a playlist/);
    expect(got.tv1).toBeUndefined();
    // An empty playlist is a playlist.
    expect(await run<ChannelsResult>({ kind: 'm3u', pid: 'tv1' }, '#EXTM3U\n')).toMatchObject({ count: 0 });
  });

  it('reads a list in a Windows code page', async () => {
    const { engine, got } = setup();
    const job = engine.open({ kind: 'm3u', pid: 'tv1' });
    const text = '#EXTM3U\n#EXTINF:-1 group-title="Français",Télé Québec\nhttp://tv.example/1.ts\n';
    await job.push(Uint8Array.from(text, (c) => c.charCodeAt(0)));
    const result = (await job.close()) as ChannelsResult;
    expect(result.encoding).toBe('windows-1252');
    expect(got.tv1[0]).toMatchObject({ name: 'Télé Québec', groups: ['Français'] });
  });
});

describe('reading panel answers in the worker', () => {
  it('makes channels from the categories and streams read before', async () => {
    const { run, engine, got } = setup();
    await run({ kind: 'json', name: 'c' }, JSON.stringify([{ category_id: '1', category_name: 'News' }]));
    await run({ kind: 'json', name: 's' }, JSON.stringify([{ num: 1, name: 'CNN', stream_type: 'live', stream_id: '11', category_id: '1', epg_channel_id: 'cnn.us', tv_archive: 1, tv_archive_duration: '3' }]));
    const result = engine.xtreamChannels('x1', 'c', 's');
    expect(result.count).toBe(1);
    expect(got.x1).toEqual([{ id: 'x11', sid: 11, name: 'CNN', groups: ['News'], num: 1, tvgId: 'cnn.us', catchup: { mode: 'xc', days: 3 } }]);
    // The answers are used once.
    expect(() => engine.xtreamChannels('x1', 'c', 's')).toThrow(/did not send a channel list/);
  });

  it('refuses an answer that is a sign-in failure, not a list', async () => {
    const { run, engine } = setup();
    await run({ kind: 'json', name: 'c' }, '[]');
    await run({ kind: 'json', name: 's' }, JSON.stringify({ user_info: { auth: 0 } }));
    expect(() => engine.xtreamChannels('x1', 'c', 's')).toThrow(/did not send a channel list/);
  });
});

describe('the guide', () => {
  async function withGuide(flushBytes?: number) {
    const s = setup(flushBytes);
    await s.run({ kind: 'm3u', pid: 'tv1' }, PLAYLIST);
    s.engine.setSources('tv1', ['tv1:a']);
    const result = await s.run<GuideResult>({ kind: 'xmltv', src: 'tv1:a', ...WINDOW }, GUIDE, 211);
    const id = (name: string) => s.got.tv1.find((c) => c.name === name)!.id;
    return { ...s, result, id };
  }

  it('is read and counted', async () => {
    const { result, engine } = await withGuide();
    expect(result).toMatchObject({ channels: 4, programmes: 9, kept: 8 });
    expect(await engine.guideInfo('tv1:a')).toMatchObject({ src: 'tv1:a', gen: 1, at: NOW, channels: 4, programmes: 8, ...WINDOW });
    expect(await engine.guideInfo('tv1:none')).toBeNull();
  });

  it('answers what is on a channel matched by its guide id, whatever the capitals', async () => {
    const { engine, id } = await withGuide();
    const out = await engine.programmes('tv1', [id('US: CNN HD')], NOW - 3600, NOW + 86400);
    expect(out[id('US: CNN HD')]).toEqual({
      known: true,
      at: undefined,
      list: [
        { start: NOW - 1800, stop: NOW + 1800, title: 'The Situation Room', desc: 'News & talk.', category: 'News' },
        // No end in the guide: it ends where the next one starts.
        { start: NOW + 1800, stop: NOW + 5400, title: 'Erin Burnett OutFront' },
        { start: NOW + 5400, stop: NOW + 9000, title: 'Anderson Cooper 360' },
      ],
    });
  });

  it('matches by the guide name, then by the channel’s own name, without prefixes or quality words', async () => {
    const { engine, id } = await withGuide();
    const out = await engine.programmes('tv1', [id('UK | BBC 1 (London)'), id('RTP 1 FHD'), id('Not In The Guide')], NOW - 7200, NOW + 86400);
    expect(out[id('UK | BBC 1 (London)')].list.map((p) => p.title)).toEqual(['The One Show', 'EastEnders']);
    expect(out[id('UK | BBC 1 (London)')].list[1].episode).toBe('S41 E190');
    // Yesterday's programme was outside the window kept.
    expect(out[id('RTP 1 FHD')].list.map((p) => p.title)).toEqual(['Telejornal']);
    expect(out[id('Not In The Guide')]).toEqual({ list: [], known: false });
  });

  it('gives only the part of the day asked for, and moves a shifted channel', async () => {
    const { engine, id } = await withGuide();
    const cnn = id('US: CNN HD');
    expect((await engine.programmes('tv1', [cnn], NOW + 1800, NOW + 5400))[cnn].list.map((p) => p.title)).toEqual(['Erin Burnett OutFront']);
    const shifted = id('Shifted');
    expect((await engine.programmes('tv1', [shifted], NOW, NOW + 86400))[shifted].list).toEqual([{ start: NOW + 7200, stop: NOW + 10800, title: 'Two Hours On' }]);
    // A channel the page asks about that is not in the list is simply unknown.
    expect((await engine.programmes('tv1', ['nope'], NOW, NOW + 1))['nope']).toEqual({ list: [], known: false });
  });

  it('reads the same when the guide is written out in many small writes', async () => {
    const whole = await withGuide();
    const pieces = await withGuide(1);
    const ids = whole.got.tv1.map((c) => c.id);
    expect(await pieces.engine.programmes('tv1', ids, NOW - 86400, NOW + 86400)).toEqual(await whole.engine.programmes('tv1', ids, NOW - 86400, NOW + 86400));
    // And really was in several writes per channel.
    expect(await pieces.kv.countPrefix('prog', 'tv1:a#1')).toBeGreaterThan(await whole.kv.countPrefix('prog', 'tv1:a#1'));
  });

  it('replaces the old guide only once the new one is complete', async () => {
    const { engine, run, id, kv } = await withGuide();
    const cnn = id('US: CNN HD');
    const newer = GUIDE.replace('The Situation Room', 'Breaking News');
    await run({ kind: 'xmltv', src: 'tv1:a', ...WINDOW }, newer);
    expect((await engine.guideInfo('tv1:a'))!.gen).toBe(2);
    expect((await engine.programmes('tv1', [cnn], NOW - 3600, NOW))[cnn].list[0].title).toBe('Breaking News');
    expect(await kv.countPrefix('prog', 'tv1:a#1')).toBe(0);
    expect(await kv.countPrefix('titles', 'tv1:a#1')).toBe(0);

    // A download that turns out not to be a guide leaves the one there is.
    await expect(run({ kind: 'xmltv', src: 'tv1:a', ...WINDOW }, '<html>Service unavailable</html>')).rejects.toThrow(/did not give a TV guide/);
    expect((await engine.programmes('tv1', [cnn], NOW - 3600, NOW))[cnn].list[0].title).toBe('Breaking News');
    expect(await kv.countPrefix('prog', 'tv1:a#3')).toBe(0);

    // So does one that is cut off part-way.
    const job = engine.open({ kind: 'xmltv', src: 'tv1:a', ...WINDOW });
    await job.push(new TextEncoder().encode(newer.slice(0, 900)));
    job.abort();
    await new Promise((r) => setTimeout(r, 0));
    expect((await engine.guideInfo('tv1:a'))!.gen).toBe(2);
    expect(await kv.countPrefix('prog', 'tv1:a#3')).toBe(0);
  });

  it('looks in a second guide for what the first does not have', async () => {
    const { engine, run, id } = await withGuide();
    engine.setSources('tv1', ['tv1:a', 'tv1:b']);
    await run({ kind: 'xmltv', src: 'tv1:b', ...WINDOW }, `<tv><channel id="nothing.tv"><display-name>Elsewhere</display-name></channel>${programme('nothing.tv', NOW, 30, 'Found In The Second Guide')}${programme('CNN.us', NOW, 30, 'Not This One')}</tv>`);
    const out = await engine.programmes('tv1', [id('Not In The Guide'), id('US: CNN HD')], NOW, NOW + 3600);
    expect(out[id('Not In The Guide')].list.map((p) => p.title)).toEqual(['Found In The Second Guide']);
    // The first guide that knows a channel is the one used for it.
    expect(out[id('US: CNN HD')].list.map((p) => p.title)).toEqual(['The Situation Room', 'Erin Burnett OutFront']);
  });

  it('is cleared for one address or for a whole provider', async () => {
    const { engine, run, kv, id } = await withGuide();
    await run({ kind: 'xmltv', src: 'tv1:ab', ...WINDOW }, GUIDE);
    await run({ kind: 'xmltv', src: 'tv10:a', ...WINDOW }, GUIDE);
    expect(await engine.guideSize('tv1')).toEqual({ records: 10, sources: 2 });
    await engine.clearGuide('tv1:a');
    expect(await engine.guideInfo('tv1:a')).toBeNull();
    expect(await engine.guideInfo('tv1:ab')).not.toBeNull();
    expect((await engine.programmes('tv1', [id('US: CNN HD')], NOW, NOW + 1))[id('US: CNN HD')].known).toBe(false);
    await engine.clearGuide('tv1');
    expect(await engine.guideSize('tv1')).toEqual({ records: 0, sources: 0 });
    // Another provider whose id starts the same is untouched.
    expect(await engine.guideInfo('tv10:a')).not.toBeNull();
    expect(await kv.countPrefix('titles', 'tv10:a')).toBeGreaterThan(0);
  });

  it('can be marked as checked without being read again', async () => {
    const { kv, id } = await withGuide();
    let now = NOW;
    const later = new LiveEngine(kv, () => undefined, () => now);
    now = NOW + 7200;
    await later.touchGuide('tv1:a');
    expect((await later.guideInfo('tv1:a'))!.at).toBe(NOW + 7200);
    void id;
  });
});

describe('a guide asked for channel by channel', () => {
  it('is kept per channel with when it was fetched', async () => {
    const { run, engine } = setup();
    await run({ kind: 'json', name: 'c' }, '[]');
    await run({ kind: 'json', name: 's' }, JSON.stringify([{ name: 'One', stream_id: 11 }, { name: 'Two', stream_id: 12 }]));
    engine.xtreamChannels('x1', 'c', 's');
    engine.setSources('x1', [], 'x1:x');
    expect(await engine.programmes('x1', ['x11'], NOW, NOW + 3600)).toEqual({ x11: { list: [], known: false } });
    await engine.putChannel('x1:x', '11', [{ start: NOW - 600, stop: NOW + 1200, title: 'Now Showing', desc: 'Words.', archived: true }, { start: NOW + 1200, stop: NOW + 3000, title: 'Up Next' }]);
    expect(await engine.programmes('x1', ['x11', 'x12'], NOW, NOW + 3600)).toEqual({
      x11: { known: true, at: NOW, list: [{ start: NOW - 600, stop: NOW + 1200, title: 'Now Showing', desc: 'Words.', archived: true }, { start: NOW + 1200, stop: NOW + 3000, title: 'Up Next' }] },
      x12: { list: [], known: false },
    });
    expect(await engine.search(['x1'], 'next', NOW)).toEqual([{ pid: 'x1', id: 'x12'.replace('2', '1'), start: NOW + 1200, stop: NOW + 3000, title: 'Up Next' }]);
    // A new answer for the channel replaces the old one.
    await engine.putChannel('x1:x', '11', [{ start: NOW, stop: NOW + 60, title: 'Changed' }]);
    expect((await engine.programmes('x1', ['x11'], NOW, NOW + 3600)).x11.list.map((p) => p.title)).toEqual(['Changed']);
    expect(await engine.search(['x1'], 'next', NOW)).toEqual([]);
  });
});

describe('searching programme titles', () => {
  it('finds programmes that are on or still to come, on the playlist’s own channels', async () => {
    const s = setup();
    await s.run({ kind: 'm3u', pid: 'tv1' }, PLAYLIST);
    s.engine.setSources('tv1', ['tv1:a']);
    await s.run({ kind: 'xmltv', src: 'tv1:a', ...WINDOW }, GUIDE);
    const id = (name: string) => s.got.tv1.find((c) => c.name === name)!.id;

    expect(await s.engine.search(['tv1'], 'telejornal', NOW)).toEqual([{ pid: 'tv1', id: id('RTP 1 FHD'), start: NOW - 600, stop: NOW + 3000, title: 'Telejornal' }]);
    // Every word, in any order, whatever the capitals.
    expect((await s.engine.search(['tv1'], 'ROOM situation', NOW)).map((h) => h.title)).toEqual(['The Situation Room']);
    expect(await s.engine.search(['tv1'], 'situation comedy', NOW)).toEqual([]);
    // Soonest first, and by name among those that start together.
    expect((await s.engine.search(['tv1'], 'e', NOW)).map((h) => h.title)).toEqual(['The One Show', 'The Situation Room', 'Telejornal', 'EastEnders', 'Erin Burnett OutFront', 'Anderson Cooper 360']);
    expect((await s.engine.search(['tv1'], 'e', NOW, 2)).map((h) => h.title)).toEqual(['The One Show', 'The Situation Room']);
    // What is over is not offered; nor is a guide channel no playlist channel belongs to.
    expect(await s.engine.search(['tv1'], 'yesterday', NOW)).toEqual([]);
    expect(await s.engine.search(['tv1'], 'never declared', NOW)).toEqual([]);
    expect(await s.engine.search(['tv1'], '   ', NOW)).toEqual([]);
    expect(await s.engine.search(['other'], 'telejornal', NOW)).toEqual([]);
  });

  it('reads on through many pages of titles', async () => {
    const s = setup(50_000);
    let list = '#EXTM3U\n';
    let guide = '<tv>';
    for (let c = 0; c < 300; c++) {
      list += `#EXTINF:-1 tvg-id="c${c}",Channel ${c}\nhttp://tv.example/${c}.ts\n`;
      guide += `<channel id="c${c}"><display-name>Channel ${c}</display-name></channel>`;
    }
    for (let c = 0; c < 300; c++) for (let n = 0; n < 60; n++) guide += programme(`c${c}`, NOW + n * 1800, 30, n === 37 && c % 50 === 0 ? `Needle ${c}` : `Programme ${n} with a reasonably long title for channel ${c}`);
    guide += '</tv>';
    await s.run({ kind: 'm3u', pid: 'tv1' }, list, 64 * 1024);
    s.engine.setSources('tv1', ['tv1:a']);
    const result = await s.run<GuideResult>({ kind: 'xmltv', src: 'tv1:a', ...WINDOW }, guide, 256 * 1024);
    expect(result.kept).toBe(18000);
    expect(await s.kv.countPrefix('titles', 'tv1:a#1')).toBeGreaterThan(1);
    expect((await s.engine.search(['tv1'], 'needle', NOW)).map((h) => h.title)).toEqual(['Needle 0', 'Needle 100', 'Needle 150', 'Needle 200', 'Needle 250', 'Needle 50']);
  });
});
