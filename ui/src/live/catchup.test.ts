import { describe, expect, it } from 'vitest';
import { catchupTemplate, catchupUrl, fillTemplate, withinCatchup } from './catchup';

// Local-time placeholders are written from this PC's clock, so the times here are built the same way.
const local = (y: number, mo: number, d: number, h: number, mi: number, s = 0) => new Date(y, mo - 1, d, h, mi, s).getTime() / 1000;
const start = local(2026, 11, 30, 20, 5, 7);
const now = start + 3 * 3600;

describe('catch-up placeholders', () => {
  it('fills the Unix-time ones', () => {
    expect(fillTemplate('?utc={utc}&lutc={lutc}', start, 1800, now)).toBe(`?utc=${start}&lutc=${now}`);
    expect(fillTemplate('?s=${start}&e=${end}&n=${now}&t=${timestamp}&x={utcend}', start, 1800, now)).toBe(`?s=${start}&e=${start + 1800}&n=${now}&t=${now}&x=${start + 1800}`);
  });

  it('fills the date parts and the formatted forms in local time', () => {
    expect(fillTemplate('&t={Y}-{m}-{d}T{H}:{M}:{S}', start, 1800, now)).toBe('&t=2026-11-30T20:05:07');
    expect(fillTemplate('?start={utc:YmdHM}&end=${end:YmdHM}', start, 1800, now)).toBe('?start=202611302005&end=202611302035');
    expect(fillTemplate('?start={utc:Ymd-H-M}&now=${now:Y/m/d H:M:S}', start, 1800, now)).toBe('?start=20261130-20-05&now=2026/11/30 23:05:07');
  });

  it('fills lengths and offsets, whole or divided', () => {
    expect(fillTemplate('{duration}|${duration}|{duration:60}|{duration:3600}', start, 7200, now)).toBe('7200|7200|120|2');
    expect(fillTemplate('?offset={offset:60}&o={offset:1}', start, 1800, now)).toBe('?offset=180&o=10800');
    // A divider that is not a whole positive number is left as written.
    expect(fillTemplate('{duration:0}{duration:x}', start, 1800, now)).toBe('{duration:0}{duration:x}');
  });

  it('fills the programme id and leaves what it does not know', () => {
    expect(fillTemplate('http://h.example/play?id={catchup-id}&k={unknown}', start, 60, now, 'ep-9')).toBe('http://h.example/play?id=ep-9&k={unknown}');
  });
});

describe('catch-up addresses by mode', () => {
  it('default: the source if it is whole, else appended', () => {
    expect(catchupTemplate('http://h.example/live/b.ts', { mode: 'default', days: 3, source: 'http://h.example/catchup-b.ts&cutv={Y}-{m}-{d}T{H}:{M}:{S}' })).toBe('http://h.example/catchup-b.ts&cutv={Y}-{m}-{d}T{H}:{M}:{S}');
    expect(catchupTemplate('http://h.example/live/b.ts', { mode: 'default', days: 3, source: '?utc={utc}' })).toBe('http://h.example/live/b.ts?utc={utc}');
    expect(catchupTemplate('http://h.example/live/b.ts', { mode: 'default', days: 3 })).toBeNull();
  });

  it('append and shift', () => {
    expect(catchupTemplate('http://h.example/live/c.ts', { mode: 'append', days: 3, source: '&cutv={utc}' })).toBe('http://h.example/live/c.ts&cutv={utc}');
    expect(catchupTemplate('http://h.example/live/c.ts', { mode: 'append', days: 3 })).toBeNull();
    expect(catchupTemplate('http://h.example/live/d.ts', { mode: 'shift', days: 3 })).toBe('http://h.example/live/d.ts?utc={utc}&lutc={lutc}');
    expect(catchupTemplate('http://h.example/live/d.ts?token=1', { mode: 'shift', days: 3 })).toBe('http://h.example/live/d.ts?token=1&utc={utc}&lutc={lutc}');
  });

  it('flussonic, from each stream form', () => {
    const t = (url: string) => catchupTemplate(url, { mode: 'flussonic', days: 3 });
    expect(t('http://ch01.example.net/151/mpegts?token=my_token')).toBe('http://ch01.example.net/151/timeshift_abs-{utc}.ts?token=my_token');
    expect(t('http://list.example:8888/325/index.m3u8?token=secret')).toBe('http://list.example:8888/325/timeshift_rel-{offset:1}.m3u8?token=secret');
    expect(t('http://list.example:8888/325/mono.m3u8?token=secret')).toBe('http://list.example:8888/325/mono-timeshift_rel-{offset:1}.m3u8?token=secret');
    expect(t('http://list.example:8888/325/live?token=my_token')).toBe('http://list.example:8888/325/timeshift_rel-{offset:1}.m3u8?token=my_token');
    expect(t('http://list.example:8888/video.m3u8')).toBeNull();
  });

  it('xtream, with and without an extension', () => {
    const t = (url: string) => catchupTemplate(url, { mode: 'xc', days: 3 });
    expect(t('http://list.example:8080/my@account.xc/my_password/1477')).toBe('http://list.example:8080/timeshift/my@account.xc/my_password/{duration:60}/{Y}-{m}-{d}:{H}-{M}/1477.ts');
    expect(t('http://list.example:8080/live/my@account.xc/my_password/1477.m3u8')).toBe('http://list.example:8080/timeshift/my@account.xc/my_password/{duration:60}/{Y}-{m}-{d}:{H}-{M}/1477.m3u8');
    expect(t('http://list.example:8080/live/u/p/1477.ts')).toBe('http://list.example:8080/timeshift/u/p/{duration:60}/{Y}-{m}-{d}:{H}-{M}/1477.ts');
    expect(t('http://other.example/stream.m3u8')).toBeNull();
  });

  it('vod needs a whole address of its own', () => {
    expect(catchupTemplate('http://h.example/j.ts', { mode: 'vod', days: 3, source: 'http://h.example/vod/{catchup-id}.m3u8' })).toBe('http://h.example/vod/{catchup-id}.m3u8');
    expect(catchupTemplate('http://h.example/j.ts', { mode: 'vod', days: 3, source: '{catchup-id}' })).toBeNull();
  });
});

describe('a programme’s catch-up address', () => {
  const programme = { start, stop: start + 3600 };

  it('is the filled template', () => {
    expect(catchupUrl('http://list.example:8080/live/u/p/1477.ts', { mode: 'xc', days: 3 }, programme, now)).toBe('http://list.example:8080/timeshift/u/p/60/2026-11-30:20-05/1477.ts');
    expect(catchupUrl('http://h.example/d.ts', { mode: 'shift', days: 3 }, programme, now)).toBe(`http://h.example/d.ts?utc=${start}&lutc=${now}`);
  });

  it('moves the times by the correction', () => {
    expect(catchupUrl('http://list.example:8080/live/u/p/1477.ts', { mode: 'xc', days: 3, correction: 2 }, programme, now)).toBe('http://list.example:8080/timeshift/u/p/60/2026-11-30:18-05/1477.ts');
    expect(catchupUrl('http://h.example/d.ts', { mode: 'shift', days: 3, correction: -1.5 }, programme, now)).toBe(`http://h.example/d.ts?utc=${start + 5400}&lutc=${now + 5400}`);
  });

  it('is nothing without what the template needs', () => {
    expect(catchupUrl('http://h.example/j.ts', { mode: 'vod', days: 3, source: 'http://h.example/vod/{catchup-id}.m3u8' }, programme, now)).toBeNull();
    expect(catchupUrl('http://h.example/j.ts', { mode: 'vod', days: 3, source: 'http://h.example/vod/{catchup-id}.m3u8' }, { ...programme, catchupId: 'e7' }, now)).toBe('http://h.example/vod/e7.m3u8');
    expect(catchupUrl('http://h.example/b.ts', { mode: 'default', days: 3 }, programme, now)).toBeNull();
  });

  it('is offered only within what the provider keeps', () => {
    expect(withinCatchup({ mode: 'xc', days: 2 }, now - 3600, now)).toBe(true);
    expect(withinCatchup({ mode: 'xc', days: 2 }, now - 3 * 86400, now)).toBe(false);
    expect(withinCatchup({ mode: 'xc', days: 2 }, now + 60, now)).toBe(false);
    expect(withinCatchup(undefined, now - 60, now)).toBe(false);
  });
});
