import { describe, expect, it } from 'vitest';
import { ChannelBuilder, entryKind, M3uParser, readAttrs, type M3uEntry } from './m3u';

function parse(text: string, pieces = 1) {
  const entries: M3uEntry[] = [];
  const parser = new M3uParser((e) => entries.push(e));
  if (pieces === 1) parser.push(text);
  else {
    const size = Math.max(1, Math.ceil(text.length / pieces));
    for (let i = 0; i < text.length; i += size) parser.push(text.slice(i, i + size));
  }
  parser.end();
  const builder = new ChannelBuilder(parser.header);
  return { entries, header: parser.header, channels: entries.map((e) => builder.build(e)) };
}

// Lines as public playlists and provider exports write them.
const PLAYLIST = [
  '\uFEFF#EXTM3U x-tvg-url="https://guide.example/us.xml.gz,https://guide.example/uk.xml.gz" catchup-correction="-2.5"',
  '#EXTINF:-1 tvg-id="CNN.us" tvg-name="CNN HD" tvg-logo="https://logos.example/cnn.png" group-title="News" tvg-chno="202",US: CNN HD',
  'http://tv.example:8080/live/alice/s3cret/101.ts',
  '#EXTINF:-1 tvg-id="1Plus1Ukraina.ua@SD" tvg-logo="https://i.example/LOY0rtp.png" http-user-agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0" group-title="General",1+1 Ukraina (1080p)',
  '#EXTVLCOPT:http-user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0',
  '#EXTVLCOPT:http-referrer=http://www.example.ma/',
  'http://stream.example.net/219/index.m3u8',
  '#EXTINF:-1 tvg-id="3ABNKids.us@SD" tvg-logo="https://i.example/z3npqO1.png" group-title="Animation;Kids;Religious",3ABN Kids (720p)',
  'https://3abn.example/kids/playlist.m3u8',
  '#EXTINF:0 tvg-id="" tvg-name="News, Weather & Sport" group-title="Local, Regional",News, Weather & Sport',
  'http://tv.example:8080/live/alice/s3cret/102.ts',
  '',
  '#EXTINF:-1,Bare Channel',
  '#EXTGRP:Leftovers',
  'http://tv.example:8080/live/alice/s3cret/103.ts',
  '#EXTINF:-1 tvg-id="rtp1.pt" catchup="xc" catchup-days="5",RTP 1',
  '#KODIPROP:inputstream.adaptive.stream_headers=User-Agent=Custom%2F1.0&Referer=https%3A%2F%2Fplayer.example%2F',
  'http://tv.example:8080/live/alice/s3cret/104.m3u8',
  '#EXTINF:-1 tvg-id="flus.tv" catchup="fs" catchup-days="3",Flussonic One',
  'http://flus.example:8888/325/mono.m3u8?token=abc',
  '#EXTINF:-1 tvg-id="arch.tv" catchup="default" catchup-source="http://arch.example/play/{utc}-{duration}.m3u8" catchup-days="2",Archive One',
  'http://arch.example/live.m3u8|User-Agent=VLC/3.0.20&Referer=http://arch.example/',
  '#EXTINF:-1 tvg-id="old.tv" timeshift="4",Old Style',
  'http://old.example/stream',
  '#EXTINF:-1 tvg-id="" tvg-name="Heat (1995)" tvg-logo="https://img.example/heat.jpg" group-title="Movies",Heat (1995)',
  'http://tv.example:8080/movie/alice/s3cret/9001.mkv',
  '#EXTINF:-1 tvg-name="Lost S01 E02" group-title="Series",Lost S01 E02',
  'http://tv.example:8080/series/alice/s3cret/7002.mp4',
  '#EXTINF:-1 tvg-id="radio.one" radio="true" group-title="Radio",Radio One',
  'http://radio.example/one.mp3',
  '#EXTINF:-1 tvg-id="local.file",A File',
  'C:\\Videos\\clip.ts',
  '#EXTINF:-1,Multicast',
  'rtp://239.0.0.1:1234',
].join('\r\n');

describe('reading a playlist', () => {
  const { entries, header, channels } = parse(PLAYLIST);
  const by = (name: string) => channels.find((c) => c.name === name)!;

  it('takes the guide addresses and defaults from the first line', () => {
    expect(header.epgUrls).toEqual(['https://guide.example/us.xml.gz', 'https://guide.example/uk.xml.gz']);
    expect(header.catchupCorrection).toBe(-2.5);
  });

  it('reads each channel with its attributes', () => {
    const cnn = by('US: CNN HD');
    expect(cnn).toMatchObject({ tvgId: 'CNN.us', tvgName: 'CNN HD', logo: 'https://logos.example/cnn.png', groups: ['News'], num: 202, url: 'http://tv.example:8080/live/alice/s3cret/101.ts' });
  });

  it('keeps commas that belong to a name or a value', () => {
    const c = by('News, Weather & Sport');
    expect(c.groups).toEqual(['Local, Regional']);
    expect(c.tvgId).toBeUndefined();
    // The same as the name, so not kept twice.
    expect(c.tvgName).toBeUndefined();
  });

  it('puts a channel in every group of a list, and takes #EXTGRP when there is no group-title', () => {
    expect(by('3ABN Kids (720p)').groups).toEqual(['Animation', 'Kids', 'Religious']);
    expect(by('Bare Channel').groups).toEqual(['Leftovers']);
    // #EXTGRP holds for the channels after it too.
    expect(by('RTP 1').groups).toEqual(['Leftovers']);
  });

  it('reads the user agent and referrer however they are given', () => {
    expect(by('1+1 Ukraina (1080p)')).toMatchObject({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0', referrer: 'http://www.example.ma/' });
    expect(by('RTP 1')).toMatchObject({ userAgent: 'Custom/1.0', referrer: 'https://player.example/' });
    const arch = by('Archive One');
    expect(arch).toMatchObject({ userAgent: 'VLC/3.0.20', referrer: 'http://arch.example/', url: 'http://arch.example/live.m3u8' });
  });

  it('reads catch-up in each of its spellings', () => {
    expect(by('RTP 1').catchup).toEqual({ mode: 'xc', days: 5, correction: -2.5 });
    expect(by('Flussonic One').catchup).toEqual({ mode: 'flussonic', days: 3, correction: -2.5 });
    expect(by('Archive One').catchup).toEqual({ mode: 'default', source: 'http://arch.example/play/{utc}-{duration}.m3u8', days: 2, correction: -2.5 });
    expect(by('Old Style').catchup).toEqual({ mode: 'shift', days: 4, correction: -2.5 });
    expect(by('US: CNN HD').catchup).toBeUndefined();
  });

  it('leaves out what cannot be played from the web', () => {
    expect(channels.some((c) => c.name === 'A File' || c.name === 'Multicast')).toBe(false);
    expect(entries).toHaveLength(12);
  });

  it('tells films and episodes from channels', () => {
    const kind = (name: string) => entryKind(entries.find((e) => e.name === name)!);
    expect(kind('Heat (1995)')).toBe('movie');
    expect(kind('Lost S01 E02')).toBe('series');
    expect(kind('US: CNN HD')).toBe('live');
    expect(kind('RTP 1')).toBe('live');
    expect(kind('Radio One')).toBe('live');
    expect(by('Radio One').radio).toBe(true);
  });

  it('reads the same whatever way the text is cut into pieces', () => {
    for (const pieces of [2, 3, 7, 50, PLAYLIST.length]) {
      expect(parse(PLAYLIST, pieces).channels).toEqual(channels);
    }
    // And with bare line feeds, or old carriage returns alone.
    expect(parse(PLAYLIST.replace(/\r\n/g, '\n')).channels).toEqual(channels);
    expect(parse(PLAYLIST.replace(/\r\n/g, '\r')).channels).toEqual(channels);
  });
});

describe('channel ids', () => {
  const list = (order: string[]) => ['#EXTM3U', ...order].join('\n');
  const a = '#EXTINF:-1 tvg-id="one.tv",One\nhttp://h.example/a/TOKEN1/1.ts';
  const a2 = '#EXTINF:-1 tvg-id="one.tv",One\nhttp://h.example/backup/TOKEN1/1.ts';
  const b = '#EXTINF:-1 tvg-id="two.tv",Two\nhttp://h.example/a/TOKEN1/2.ts';
  const c = '#EXTINF:-1,One\nhttp://h.example/a/TOKEN1/3.ts';

  it('stay the same when the addresses change, and differ between channels', () => {
    const first = parse(list([a, a2, b, c])).channels;
    const second = parse(list([a, a2, b, c]).replace(/TOKEN1/g, 'TOKEN2')).channels;
    expect(second.map((x) => x.id)).toEqual(first.map((x) => x.id));
    expect(new Set(first.map((x) => x.id)).size).toBe(4);
    expect(first[0].url).not.toBe(second[0].url);
  });

  it('tell two entries with the same id and name apart by their order', () => {
    const ids = parse(list([a, a2])).channels.map((x) => x.id);
    expect(ids[1]).toBe(`${ids[0]}.2`);
    // A new channel elsewhere in the list changes neither.
    expect(parse(list([b, a, c, a2])).channels.filter((x) => x.tvgId === 'one.tv').map((x) => x.id)).toEqual(ids);
  });
});

describe('odd quoting', () => {
  const attrs = (line: string) => readAttrs(line, line.indexOf(' '));

  it('reads a quote inside a quoted value', () => {
    const r = attrs('#EXTINF:-1 tvg-id="x" tvg-name="Channel "One" HD" group-title="A",Channel One');
    expect(r.attrs).toEqual({ 'tvg-id': 'x', 'tvg-name': 'Channel "One" HD', 'group-title': 'A' });
    expect(r.rest).toBe('Channel One');
  });

  it('reads single quotes, no quotes and capital letters', () => {
    const r = attrs("#EXTINF:-1 TVG-ID='x.y' tvg-chno=12 group-title='It''s News',Name, with comma");
    expect(r.attrs['tvg-id']).toBe('x.y');
    expect(r.attrs['tvg-chno']).toBe('12');
    expect(r.rest).toBe('Name, with comma');
  });

  it('survives a value that never closes', () => {
    const r = attrs('#EXTINF:-1 tvg-id="a" tvg-logo="http://x.example/logo.png,Broken Name');
    expect(r.attrs['tvg-id']).toBe('a');
    expect(r.rest).toBe('Broken Name');
  });

  it('reads an empty value and a line with no name', () => {
    const r = attrs('#EXTINF:-1 tvg-id="" tvg-logo="" group-title="G"');
    expect(r.attrs).toEqual({ 'tvg-id': '', 'tvg-logo': '', 'group-title': 'G' });
    expect(r.rest).toBeNull();
    // The name then comes from tvg-name.
    const { channels } = parse('#EXTM3U\n#EXTINF:-1 tvg-name="From Attr" group-title="G"\nhttp://x.example/1');
    expect(channels[0].name).toBe('From Attr');
  });

  it('reads a list with no #EXTM3U line and addresses with no #EXTINF', () => {
    const { channels } = parse('http://x.example/one.m3u8\n\n#EXTINF:-1,Two\nhttp://x.example/two.m3u8\n');
    expect(channels.map((c) => c.name)).toEqual(['Channel', 'Two']);
  });
});
