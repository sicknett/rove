// Catch-up: the address of a programme a provider still keeps, for M3U channels that say how
// (`catchup`, `catchup-source`, `catchup-days`). The modes and the placeholders are the ones the
// IPTV Simple client documents; like it, `{Y}{m}{d}{H}{M}{S}` and the formatted forms are in this
// PC's own time, and `{utc}`, `${start}` and the rest are Unix seconds.

import type { Catchup } from './types';

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

function stamp(date: Date, format: string): string {
  return format.replace(/[YmdHMS]/g, (c) => {
    switch (c) {
      case 'Y': return pad(date.getFullYear(), 4);
      case 'm': return pad(date.getMonth() + 1);
      case 'd': return pad(date.getDate());
      case 'H': return pad(date.getHours());
      case 'M': return pad(date.getMinutes());
      default: return pad(date.getSeconds());
    }
  });
}

/** Fills a catch-up template for a programme that began at `start` and runs `duration` seconds. */
export function fillTemplate(template: string, start: number, duration: number, now: number, catchupId = ''): string {
  const begin = new Date(start * 1000);
  const end = new Date((start + duration) * 1000);
  const current = new Date(now * 1000);
  const times: Record<string, [number, Date]> = {
    utc: [start, begin],
    start: [start, begin],
    utcend: [start + duration, end],
    end: [start + duration, end],
    lutc: [now, current],
    now: [now, current],
    timestamp: [now, current],
  };
  return template.replace(/\$?\{([a-zA-Z-]+)(?::([^}]*))?\}/g, (whole, name: string, arg: string | undefined) => {
    if (name.length === 1 && 'YmdHMS'.includes(name) && arg === undefined) return stamp(begin, name);
    const key = name.toLowerCase();
    if (key in times) return arg === undefined ? String(times[key][0]) : stamp(times[key][1], arg);
    if (key === 'duration' || key === 'offset') {
      const value = key === 'duration' ? duration : now - start;
      const divider = arg === undefined ? 1 : Math.floor(Number(arg));
      return divider >= 1 ? String(Math.floor(value / divider)) : whole;
    }
    if (key === 'catchup-id') return catchupId;
    return whole;
  });
}

/** The template a channel's catch-up mode gives for its live address, or null when it gives none. */
export function catchupTemplate(liveUrl: string, c: Catchup): string | null {
  switch (c.mode) {
    case 'default':
      if (c.source) return /^https?:\/\//i.test(c.source) ? c.source : liveUrl + c.source;
      return null;
    case 'append':
      return c.source ? liveUrl + c.source : null;
    case 'vod':
      return c.source && /^https?:\/\//i.test(c.source) ? c.source : null;
    case 'shift':
      return `${liveUrl}${liveUrl.includes('?') ? '&' : '?'}utc={utc}&lutc={lutc}`;
    case 'flussonic': {
      // http://host/151/mpegts?token=t        →  http://host/151/timeshift_abs-{utc}.ts?token=t
      // http://host/325/index.m3u8?token=t    →  http://host/325/timeshift_rel-{offset:1}.m3u8?token=t
      // http://host/325/mono.m3u8?token=t     →  http://host/325/mono-timeshift_rel-{offset:1}.m3u8?token=t
      let m = /^(https?:\/\/[^/]+)\/(.*)\/([^/]*)(mpegts|\.m3u8)(\?.+=.+)?$/.exec(liveUrl);
      if (m) {
        const [, host, id, list, type, query = ''] = m;
        if (type === 'mpegts') return `${host}/${id}/timeshift_abs-{utc}.ts${query}`;
        return list === 'index' ? `${host}/${id}/timeshift_rel-{offset:1}.m3u8${query}` : `${host}/${id}/${list}-timeshift_rel-{offset:1}.m3u8${query}`;
      }
      m = /^(https?:\/\/[^/]+)\/(.*)\/([^?]*)(\?.+=.+)?$/.exec(liveUrl);
      if (m) return `${m[1]}/${m[2]}/timeshift_rel-{offset:1}.m3u8${m[4] ?? ''}`;
      return null;
    }
    case 'xc': {
      // http://host/user/pass/1477            →  http://host/timeshift/user/pass/{duration:60}/{Y}-{m}-{d}:{H}-{M}/1477.ts
      // http://host/live/user/pass/1477.m3u8  →  …/1477.m3u8
      const m = /^(https?:\/\/[^/]+)\/(?:live\/)?([^/]+)\/([^/]+)\/([^/.]+)(\.m3u8?|\.ts)?$/.exec(liveUrl);
      if (!m) return null;
      const ext = m[5] && m[5] !== '.ts' ? m[5] : '.ts';
      return `${m[1]}/timeshift/${m[2]}/${m[3]}/{duration:60}/{Y}-{m}-{d}:{H}-{M}/${m[4]}${ext}`;
    }
  }
}

/** Whether a programme that began at `start` is still within what the provider keeps. */
export function withinCatchup(c: Catchup | undefined, start: number, now: number): boolean {
  if (!c || !(c.days > 0)) return false;
  return start <= now && now - start <= c.days * 86400;
}

/**
 * The address to play a programme of an M3U channel from its start, or null when the channel's
 * catch-up cannot give one. `catchup-correction` moves the times by that many hours.
 */
export function catchupUrl(liveUrl: string, c: Catchup, programme: { start: number; stop: number; catchupId?: string }, now: number): string | null {
  const template = catchupTemplate(liveUrl, c);
  if (!template) return null;
  if (template.includes('{catchup-id}') && !programme.catchupId) return null;
  const shift = Math.round((c.correction ?? 0) * 3600);
  // The programme's whole length, also for one still on air (as the reference client asks):
  // the provider plays up to what it has.
  const length = Math.max(60, programme.stop - programme.start);
  const url = fillTemplate(template, programme.start - shift, length, now - shift, programme.catchupId);
  return /^https?:\/\//i.test(url) ? url : null;
}
