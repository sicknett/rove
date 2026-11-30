import { describe, expect, it } from 'vitest';
import { parseXmltvTime, tidyProgrammes, XmltvParser, xmlText, type GuideChannel, type RawProgramme } from './xmltv';

const at = (iso: string) => Date.parse(iso) / 1000;

describe('XMLTV times', () => {
  it('reads the full form with an offset', () => {
    expect(parseXmltvTime('20080715003000 -0600')).toBe(at('2008-07-15T06:30:00Z'));
    expect(parseXmltvTime('19880523083000 +0300')).toBe(at('1988-05-23T05:30:00Z'));
    expect(parseXmltvTime('20261130201500 +0530')).toBe(at('2026-11-30T14:45:00Z'));
    expect(parseXmltvTime('20261130201500 +0000')).toBe(at('2026-11-30T20:15:00Z'));
  });

  it('takes no zone as UTC, and reads the shorter forms the DTD allows', () => {
    expect(parseXmltvTime('20261130201500')).toBe(at('2026-11-30T20:15:00Z'));
    expect(parseXmltvTime('200209')).toBe(at('2002-09-01T00:00:00Z'));
    expect(parseXmltvTime('202611302015')).toBe(at('2026-11-30T20:15:00Z'));
    expect(parseXmltvTime('20261130')).toBe(at('2026-11-30T00:00:00Z'));
  });

  it('reads zones written other ways', () => {
    expect(parseXmltvTime('200007281733 BST')).toBe(at('2000-07-28T16:33:00Z'));
    expect(parseXmltvTime('20261130201500+0100')).toBe(at('2026-11-30T19:15:00Z'));
    expect(parseXmltvTime('20261130201500 +01:00')).toBe(at('2026-11-30T19:15:00Z'));
    expect(parseXmltvTime('20261130201500 Z')).toBe(at('2026-11-30T20:15:00Z'));
    expect(parseXmltvTime('20261130201500 EST')).toBe(at('2026-12-01T01:15:00Z'));
    expect(parseXmltvTime(' 20261130201500 -0800 ')).toBe(at('2026-12-01T04:15:00Z'));
  });

  it('answers 0 for what is not a time', () => {
    for (const bad of ['', 'now', '2026', '20', '20261340000000', '2026-11-30 20:15']) expect(parseXmltvTime(bad), bad).toBe(bad === '2026' ? at('2026-01-01T00:00:00Z') : 0);
  });
});

describe('element text', () => {
  it('undoes entities, CDATA and line breaks', () => {
    expect(xmlText('Tom &amp; Jerry &lt;3 &quot;x&quot; &#233;t&#xE9; &apos;')).toBe('Tom & Jerry <3 "x" été \'');
    expect(xmlText('<![CDATA[Law & Order: <SVU>]]>')).toBe('Law & Order: <SVU>');
    expect(xmlText('  A film\n   about   things.\r\n ')).toBe('A film about things.');
    expect(xmlText('Tom &amp;amp; Jerry')).toBe('Tom & Jerry');
    expect(xmlText('Caf&eacute;')).toBe('Caf&eacute;');
  });
});

const GUIDE = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE tv SYSTEM "xmltv.dtd">
<tv generator-info-name="Example Generator" date="20261130000000 +0000">
  <channel id="CNN.us">
    <display-name lang="en">CNN</display-name>
    <display-name>CNN HD</display-name>
    <display-name>202</display-name>
    <icon src="https://logos.example/cnn.png" />
    <url>https://cnn.example</url>
  </channel>
  <channel id="bbc1.uk"><display-name>BBC One &amp; Friends</display-name></channel>
  <channel id='rtp1.pt'>
    <display-name>RTP 1</display-name>
  </channel>
  <programme start="20261130180000 +0000" stop="20261130190000 +0000" channel="CNN.us" catchup-id="abc123">
    <title lang="en">The Situation Room</title>
    <sub-title>Monday</sub-title>
    <desc lang="en">The day's news,
      with interviews &amp; analysis.</desc>
    <credits><director>Someone</director><actor role="Host">A Host</actor></credits>
    <date>20261130</date>
    <category lang="en">News</category>
    <category lang="en">Politics</category>
    <icon src="https://img.example/sr.jpg"/>
    <episode-num system="xmltv_ns">2 . 4 . 0/1</episode-num>
    <episode-num system="onscreen">S03E05</episode-num>
    <rating system="MPAA"><value>TV-PG</value></rating>
  </programme>
  <programme start="20261130190000 +0000" channel="CNN.us">
    <title>Erin Burnett OutFront</title>
  </programme>
  <programme channel="bbc1.uk" stop="20261130203000 +0000" start="20261130200000 +0000"><title><![CDATA[EastEnders <Omnibus>]]></title><episode-num system="xmltv_ns">.11.</episode-num></programme>
  <programme start="20261129200000 +0000" stop="20261129210000 +0000" channel="bbc1.uk"><title>Yesterday's News</title></programme>
  <programme start="20261205200000 +0000" stop="20261205210000 +0000" channel="bbc1.uk"><title>Next Week</title></programme>
  <programme start="20261130210000 +0100" stop="20261130220000 +0100" channel="rtp1.pt"><title lang="pt">Telejornal</title><title lang="en">Evening News</title><desc></desc></programme>
  <programme start="20261130220000 +0100" stop="20261130223000 +0100" channel="rtp1.pt"/>
  <programme start="bad" channel="rtp1.pt"><title>No time</title></programme>
</tv>
`;

function read(text: string, pieces = 1, from = at('2026-11-30T12:00:00Z'), to = at('2026-12-02T12:00:00Z')) {
  const channels: GuideChannel[] = [];
  const programmes: RawProgramme[] = [];
  const parser = new XmltvParser((c) => channels.push(c), (p) => programmes.push(p), { from, to, maxDesc: 40 });
  const size = Math.max(1, Math.ceil(text.length / pieces));
  for (let i = 0; i < text.length; i += size) parser.push(text.slice(i, i + size));
  parser.end();
  return { channels, programmes, parser };
}

describe('reading a guide', () => {
  const { channels, programmes, parser } = read(GUIDE);

  it('reads channels with every display name', () => {
    expect(channels).toEqual([
      { id: 'CNN.us', names: ['CNN', 'CNN HD', '202'], icon: 'https://logos.example/cnn.png' },
      { id: 'bbc1.uk', names: ['BBC One & Friends'] },
      { id: 'rtp1.pt', names: ['RTP 1'] },
    ]);
  });

  it('reads a programme with what the guide page shows', () => {
    expect(programmes[0]).toEqual({
      channel: 'CNN.us',
      start: at('2026-11-30T18:00:00Z'),
      stop: at('2026-11-30T19:00:00Z'),
      title: 'The Situation Room',
      sub: 'Monday',
      desc: 'The day\'s news, with interviews & analy…',
      category: 'News',
      episode: 'S3 E5',
      catchupId: 'abc123',
    });
  });

  it('keeps a programme with no end, for the next start to end it', () => {
    expect(programmes[1]).toEqual({ channel: 'CNN.us', start: at('2026-11-30T19:00:00Z'), stop: 0, title: 'Erin Burnett OutFront' });
  });

  it('reads attributes in any order, CDATA titles and zero-based episode numbers', () => {
    expect(programmes[2]).toEqual({ channel: 'bbc1.uk', start: at('2026-11-30T20:00:00Z'), stop: at('2026-11-30T20:30:00Z'), title: 'EastEnders <Omnibus>', episode: 'E12' });
  });

  it('applies the zone, and takes the first title', () => {
    expect(programmes[3]).toEqual({ channel: 'rtp1.pt', start: at('2026-11-30T20:00:00Z'), stop: at('2026-11-30T21:00:00Z'), title: 'Telejornal' });
  });

  it('skips what is outside the window, has no title or no time', () => {
    expect(programmes.map((p) => p.title)).toEqual(['The Situation Room', 'Erin Burnett OutFront', 'EastEnders <Omnibus>', 'Telejornal']);
    expect(parser.programmes).toBe(8);
    expect(parser.kept).toBe(4);
    expect(parser.channels).toBe(3);
  });

  it('reads the same however the text is cut into pieces', () => {
    for (const pieces of [2, 3, 5, 17, 101, GUIDE.length]) {
      const again = read(GUIDE, pieces);
      expect(again.channels, String(pieces)).toEqual(channels);
      expect(again.programmes, String(pieces)).toEqual(programmes);
    }
  });

  it('reads a guide written on one line', () => {
    const oneLine = GUIDE.replace(/>\s+</g, '><');
    expect(read(oneLine, 9).programmes.map((p) => p.title)).toEqual(programmes.map((p) => p.title));
  });
});

describe('putting a channel’s programmes in order', () => {
  it('sorts, drops doubles, fills a missing end and cuts an overlap', () => {
    const list = tidyProgrammes([
      { start: 3000, stop: 0, title: 'C' },
      { start: 1000, stop: 2500, title: 'A' },
      { start: 2000, stop: 3000, title: 'B' },
      { start: 2000, stop: 2900, title: 'B again' },
      { start: 9000, stop: 0, title: 'Last' },
    ]);
    expect(list).toEqual([
      { start: 1000, stop: 2000, title: 'A' },
      { start: 2000, stop: 3000, title: 'B' },
      { start: 3000, stop: 9000, title: 'C' },
      { start: 9000, stop: 12600, title: 'Last' },
    ]);
    expect(tidyProgrammes([{ start: 5, stop: 0, title: 'Only' }])).toEqual([{ start: 5, stop: 3605, title: 'Only' }]);
  });
});
