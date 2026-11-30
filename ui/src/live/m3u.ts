// Reads an M3U playlist a piece at a time, so one of any size never has to be held whole.
//
// The format as it is found in the wild (the IPTV Simple client's documentation is the nearest
// thing to a specification): a `#EXTM3U` line that may name the guide, then for each channel an
// `#EXTINF:` line with `key="value"` attributes and the name after the last comma, optional
// `#EXTGRP`, `#EXTVLCOPT`, `#KODIPROP` and `#EXTHTTP` lines, and the address on its own line.

import type { Catchup, CatchupMode, StoredChannel } from './types';

export interface M3uHeader {
  /** Guide addresses the playlist names (`url-tvg`, `x-tvg-url`, `tvg-url`), in order. */
  epgUrls: string[];
  catchup?: string;
  catchupDays?: number;
  catchupSource?: string;
  catchupCorrection?: number;
  tvgShift?: number;
}

/** One playlist entry as written, before it becomes a channel. */
export interface M3uEntry {
  name: string;
  url: string;
  attrs: Record<string, string>;
  /** From `#EXTGRP`, when the entry has no `group-title`. */
  extGroup?: string;
  userAgent?: string;
  referrer?: string;
  headers?: Record<string, string>;
  /** `#EXT-X-PLAYLIST-TYPE:VOD`, or `media="true"`: a file, not a channel. */
  vod?: boolean;
}

const KEY = /([A-Za-z][\w-]*)=/y;
const NEXT_ATTR = /^\s*(?:,|[A-Za-z][\w-]*=|$)/;

/**
 * The attributes of an `#EXTINF` or `#EXTM3U` line from `from` on, and what follows the comma
 * that ends them. Values are usually in double quotes; some lists use single quotes or none,
 * and some put a quote inside a quoted value (`tvg-name="Channel "One""`), so a quote only
 * closes a value when a comma, another attribute or the end of the line comes after it.
 */
export function readAttrs(line: string, from: number): { attrs: Record<string, string>; rest: string | null } {
  const attrs: Record<string, string> = {};
  let i = from;
  const n = line.length;
  for (;;) {
    while (i < n && (line.charCodeAt(i) === 32 || line.charCodeAt(i) === 9)) i++;
    if (i >= n) return { attrs, rest: null };
    if (line[i] === ',') return { attrs, rest: line.slice(i + 1) };
    KEY.lastIndex = i;
    const m = KEY.exec(line);
    if (!m) {
      // Something that is not an attribute: the name starts after the next comma.
      const comma = line.indexOf(',', i);
      return { attrs, rest: comma < 0 ? null : line.slice(comma + 1) };
    }
    const key = m[1].toLowerCase();
    i = KEY.lastIndex;
    const q = line[i];
    let value: string;
    if (q === '"' || q === "'") {
      let search = i + 1;
      let end = -1;
      for (;;) {
        const k = line.indexOf(q, search);
        if (k < 0) break;
        if (NEXT_ATTR.test(line.slice(k + 1, k + 40))) {
          end = k;
          break;
        }
        search = k + 1;
      }
      if (end < 0) {
        // Never closed: everything up to the last comma is the value, the name follows it.
        const comma = line.lastIndexOf(',');
        if (comma > i) {
          attrs[key] = line.slice(i + 1, comma).trim();
          return { attrs, rest: line.slice(comma + 1) };
        }
        attrs[key] = line.slice(i + 1).trim();
        return { attrs, rest: null };
      }
      value = line.slice(i + 1, end);
      i = end + 1;
    } else {
      let end = i;
      while (end < n && line[end] !== ',' && line.charCodeAt(end) !== 32 && line.charCodeAt(end) !== 9) end++;
      value = line.slice(i, end);
      i = end;
    }
    // The first of a repeated attribute stands.
    if (!(key in attrs)) attrs[key] = value.trim();
  }
}

const num = (v: string | undefined): number | undefined => {
  if (v === undefined || v === '') return undefined;
  const n = Number(v.replace(',', '.'));
  return Number.isFinite(n) ? n : undefined;
};

function decoded(v: string): string {
  if (!v.includes('%')) return v;
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}

/** `User-Agent=…&Referer=…` (after a `|` on the address, or in a KODIPROP) into the entry. */
function takeHeaders(entry: Partial<M3uEntry>, text: string) {
  for (const pair of text.split('&')) {
    const eq = pair.indexOf('=');
    if (eq <= 0) continue;
    const key = pair.slice(0, eq).trim().replace(/^!/, '');
    const value = decoded(pair.slice(eq + 1).trim());
    if (!key || !value) continue;
    setHeader(entry, key, value);
  }
}

function setHeader(entry: Partial<M3uEntry>, key: string, value: string) {
  const k = key.toLowerCase();
  if (k === 'user-agent' || k === 'http-user-agent') entry.userAgent ??= value;
  else if (k === 'referer' || k === 'referrer' || k === 'http-referrer' || k === 'http-referer') entry.referrer ??= value;
  // Not headers: instructions to another player's network layer.
  else if (k === 'seekable' || k.startsWith('reconnect') || k.startsWith('icy')) return;
  else (entry.headers ??= {})[key] = value;
}

export class M3uParser {
  header: M3uHeader = { epgUrls: [] };
  /** Lines read, and entries handed on. */
  lines = 0;
  entries = 0;
  /** A `#EXTM3U` line was seen: the text is a playlist, even an empty one. */
  sawHeader = false;
  private rest = '';
  private pending: Partial<M3uEntry> | null = null;
  private group: string | undefined;
  private first = true;

  constructor(private readonly onEntry: (e: M3uEntry) => void) {}

  /** Takes the next piece of the playlist's text. Pieces may end anywhere, mid-line too. */
  push(text: string) {
    let data = this.rest + text;
    if (this.first && data.length) {
      this.first = false;
      if (data.charCodeAt(0) === 0xfeff) data = data.slice(1);
    }
    let at = 0;
    for (;;) {
      const nl = data.indexOf('\n', at);
      if (nl < 0) break;
      this.line(data.charCodeAt(nl - 1) === 13 ? data.slice(at, nl - 1) : data.slice(at, nl));
      at = nl + 1;
    }
    this.rest = at ? data.slice(at) : data;
  }

  end() {
    if (this.rest) this.line(this.rest);
    this.rest = '';
    this.pending = null;
  }

  private line(raw: string) {
    this.lines++;
    // Old Mac line ends inside a "line", and stray spaces.
    if (raw.includes('\r')) {
      for (const part of raw.split('\r')) this.line(part);
      this.lines--;
      return;
    }
    const line = raw.trim();
    if (!line) return;
    if (line.charCodeAt(0) !== 35 /* # */) {
      this.address(line);
      return;
    }
    if (line.startsWith('#EXTINF')) {
      this.pending = this.extinf(line);
    } else if (line.startsWith('#EXTM3U')) {
      this.readHeader(line);
    } else if (line.startsWith('#EXTGRP:')) {
      const g = line.slice(8).trim();
      // A begin directive: it holds for the channels after it too, until an empty one.
      this.group = g || undefined;
      if (this.pending && g) this.pending.extGroup = g;
    } else if (line.startsWith('#EXTVLCOPT:')) {
      if (!this.pending) return;
      const eq = line.indexOf('=');
      if (eq > 0) {
        const key = line.slice(11, eq).trim().toLowerCase();
        const value = line.slice(eq + 1).trim();
        if (key === 'http-user-agent' || key === 'http-referrer' || key === 'http-referer') setHeader(this.pending, key, value);
        else if (key === 'http-origin') setHeader(this.pending, 'Origin', value);
      }
    } else if (line.startsWith('#KODIPROP:')) {
      if (!this.pending) return;
      const eq = line.indexOf('=');
      if (eq > 0) {
        const key = line.slice(10, eq).trim().toLowerCase();
        if (key.endsWith('stream_headers') || key.endsWith('manifest_headers')) takeHeaders(this.pending, line.slice(eq + 1));
      }
    } else if (line.startsWith('#EXTHTTP:')) {
      if (!this.pending) return;
      try {
        const obj = JSON.parse(line.slice(9)) as Record<string, unknown>;
        for (const [k, v] of Object.entries(obj)) if (typeof v === 'string' && v) setHeader(this.pending, k, v);
      } catch {
        /* not JSON: ignored */
      }
    } else if (line.startsWith('#EXT-X-PLAYLIST-TYPE:')) {
      if (this.pending && /VOD/i.test(line.slice(21))) this.pending.vod = true;
    }
  }

  private readHeader(line: string) {
    this.sawHeader = true;
    const { attrs } = readAttrs(line, 7);
    const urls = [attrs['url-tvg'], attrs['x-tvg-url'], attrs['tvg-url']]
      .filter(Boolean)
      .flatMap((v) => v.split(','))
      .map((v) => v.trim())
      .filter((v) => /^https?:\/\//i.test(v));
    for (const u of urls) if (!this.header.epgUrls.includes(u)) this.header.epgUrls.push(u);
    if (attrs['catchup']) this.header.catchup = attrs['catchup'];
    if (attrs['catchup-source']) this.header.catchupSource = attrs['catchup-source'];
    this.header.catchupDays ??= num(attrs['catchup-days']);
    this.header.catchupCorrection ??= num(attrs['catchup-correction']);
    this.header.tvgShift ??= num(attrs['tvg-shift']);
  }

  private extinf(line: string): Partial<M3uEntry> {
    // `#EXTINF:-1 key="v",Name`. The length is a number, sometimes missing.
    let i = line.indexOf(':') + 1;
    if (i === 0) i = 7;
    const dur = /^\s*-?\d+(?:\.\d+)?/.exec(line.slice(i, i + 24));
    if (dur) i += dur[0].length;
    const { attrs, rest } = readAttrs(line, i);
    const entry: Partial<M3uEntry> = { attrs, name: (rest ?? '').trim() };
    // A `group-title` ends the run an earlier #EXTGRP began.
    if (attrs['group-title'] !== undefined) this.group = undefined;
    if (this.group) entry.extGroup = this.group;
    const ua = attrs['http-user-agent'] ?? attrs['user-agent'];
    if (ua) entry.userAgent = ua;
    const ref = attrs['http-referrer'] ?? attrs['http-referer'] ?? attrs['referrer'] ?? attrs['referer'];
    if (ref) entry.referrer = ref;
    if (/^true$/i.test(attrs['media'] ?? '')) entry.vod = true;
    return entry;
  }

  private address(line: string) {
    const entry = this.pending;
    this.pending = null;
    // An address with no #EXTINF before it is a bare playlist line: a channel named after it.
    const e: Partial<M3uEntry> = entry ?? { attrs: {}, name: '' };
    let url = line;
    // `address|User-Agent=…&Referer=…`
    const bar = url.indexOf('|');
    if (bar > 0 && /^[!\w-]+=/.test(url.slice(bar + 1))) {
      takeHeaders(e, url.slice(bar + 1));
      url = url.slice(0, bar).trim();
    }
    // Only web addresses can be played (no files, no plugin or rtp addresses).
    if (!/^https?:\/\//i.test(url)) return;
    e.url = url;
    if (!e.name) e.name = e.attrs?.['tvg-name'] ?? '';
    this.entries++;
    this.onEntry(e as M3uEntry);
  }
}

/**
 * A film or an episode rather than a channel: by how the playlist marks it (`media="true"`,
 * `#EXT-X-PLAYLIST-TYPE:VOD`), or by the `/movie/` and `/series/` folders provider panels keep
 * them in. Not by a file ending alone: public lists have channels that are a looping `.mp4`.
 */
export function entryKind(e: M3uEntry): 'live' | 'movie' | 'series' {
  let path = e.url;
  const q = path.search(/[?#]/);
  if (q >= 0) path = path.slice(0, q);
  if (/\/series\//i.test(path)) return 'series';
  if (/\/movie\//i.test(path)) return 'movie';
  if (e.vod) return /\bS\d{1,2}\s*E\d{1,3}\b/i.test(e.name) ? 'series' : 'movie';
  return 'live';
}

const MODES: Record<string, CatchupMode> = {
  default: 'default',
  append: 'append',
  shift: 'shift',
  timeshift: 'shift',
  flussonic: 'flussonic',
  'flussonic-hls': 'flussonic',
  'flussonic-ts': 'flussonic',
  fs: 'flussonic',
  xc: 'xc',
  xtream: 'xc',
  vod: 'vod',
};

function catchupOf(attrs: Record<string, string>, header: M3uHeader): Catchup | undefined {
  // The old SIPTV form: `timeshift="3"` is shift mode for three days.
  const oldDays = num(attrs['timeshift']);
  const name = (attrs['catchup'] ?? attrs['catchup-type'] ?? (oldDays ? 'shift' : header.catchup) ?? '').toLowerCase();
  const mode = MODES[name];
  if (!mode) return undefined;
  const source = attrs['catchup-source'] ?? header.catchupSource;
  // `vod` plays an address made for each programme, so it is nothing without one.
  if (mode === 'vod' && !source) return undefined;
  const days = num(attrs['catchup-days']) ?? oldDays ?? header.catchupDays ?? (num(attrs['catchup-time']) ? Math.ceil(num(attrs['catchup-time'])! / 86400) : undefined) ?? 1;
  const correction = num(attrs['catchup-correction']) ?? header.catchupCorrection;
  const out: Catchup = { mode, days: Math.max(0, days) };
  if (source) out.source = source;
  if (correction) out.correction = correction;
  return out.days > 0 ? out : undefined;
}

/** A short, stable id from text (FNV-1a, base 36). */
export function shortHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/**
 * Turns entries into channels with ids that stay the same from one read of the playlist to the
 * next: the guide id and the name, not the address (addresses carry tokens that change). Two
 * entries alike in both (a main and a backup stream) are told apart by their order.
 */
export class ChannelBuilder {
  private readonly seen = new Map<string, number>();

  constructor(private readonly header: M3uHeader) {}

  build(e: M3uEntry): StoredChannel {
    const a = e.attrs;
    const name = e.name || a['tvg-name'] || 'Channel';
    const base = shortHash(`${(a['tvg-id'] ?? '').toLowerCase()}\n${name.toLowerCase()}`);
    const count = (this.seen.get(base) ?? 0) + 1;
    this.seen.set(base, count);
    const groupText = a['group-title'] ?? e.extGroup ?? '';
    const groups = groupText
      .split(';')
      .map((g) => g.trim())
      .filter((g, i, all) => g && all.indexOf(g) === i);
    const c: StoredChannel = { id: count === 1 ? base : `${base}.${count}`, name, groups, url: e.url };
    const logo = a['tvg-logo'] ?? a['logo'];
    if (logo && /^https?:\/\//i.test(logo)) c.logo = logo;
    const chno = num(a['tvg-chno'] ?? a['channel-number'] ?? a['ch-number']);
    if (chno !== undefined) c.num = chno;
    if (a['tvg-id']) c.tvgId = a['tvg-id'];
    if (a['tvg-name'] && a['tvg-name'] !== name) c.tvgName = a['tvg-name'];
    const shift = num(a['tvg-shift']) ?? this.header.tvgShift;
    if (shift) c.shift = shift;
    const catchup = catchupOf(a, this.header);
    if (catchup) c.catchup = catchup;
    if (e.userAgent) c.userAgent = e.userAgent;
    if (e.referrer) c.referrer = e.referrer;
    if (e.headers && Object.keys(e.headers).length) c.headers = e.headers;
    if (/^true$/i.test(a['radio'] ?? '')) c.radio = true;
    return c;
  }
}
