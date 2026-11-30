// Reads an XMLTV guide a piece at a time. A guide can be hundreds of megabytes, so nothing here
// builds a document: each `<channel>` and `<programme>` element is found in the text as it goes
// by, read, handed on, and forgotten. Programmes outside the window asked for are skipped before
// their text is looked at.
//
// The format is the XMLTV DTD's: times are `YYYYMMDDhhmmss` or a leading part of that, with an
// optional zone after it (`+0100`, `-0530`, a few names); no zone means UTC. `stop` is optional.

export interface GuideChannel {
  id: string;
  /** Every `<display-name>`, in order. */
  names: string[];
  icon?: string;
}

export interface RawProgramme {
  channel: string;
  /** Unix seconds. `stop` is 0 when the guide gives none. */
  start: number;
  stop: number;
  title: string;
  sub?: string;
  desc?: string;
  category?: string;
  episode?: string;
  catchupId?: string;
}

const ZONES: Record<string, number> = {
  z: 0, utc: 0, gmt: 0, ut: 0, wet: 0, bst: 60, ist: 60, west: 60, cet: 60, cest: 120, met: 60, mest: 120, eet: 120, eest: 180, msk: 180,
  est: -300, edt: -240, cst: -360, cdt: -300, mst: -420, mdt: -360, pst: -480, pdt: -420, akst: -540, akdt: -480, hst: -600,
  ast: -240, adt: -180, nst: -210, ndt: -150, aest: 600, aedt: 660, acst: 570, acdt: 630, awst: 480, nzst: 720, nzdt: 780, jst: 540, kst: 540,
};

const digit = (s: string, i: number) => s.charCodeAt(i) - 48;
const two = (s: string, i: number) => digit(s, i) * 10 + digit(s, i + 1);

/**
 * An XMLTV time as Unix seconds, or 0 when it is not one. `20080715003000 -0600`,
 * `200007281733 BST`, `20240101`, `20240101120000+01:00`.
 */
export function parseXmltvTime(text: string): number {
  let s = text;
  let i = 0;
  const n = s.length;
  while (i < n && s.charCodeAt(i) === 32) i++;
  let d = 0;
  while (i + d < n && d < 14) {
    const c = s.charCodeAt(i + d);
    if (c < 48 || c > 57) break;
    d++;
  }
  // A leading part of YYYYMMDDhhmmss ends on a whole field.
  if (d < 4 || d % 2 === 1) return 0;
  s = i ? s.slice(i) : s;
  // `2026-11-30` is a date written another way, not a year with a zone.
  if (d < 8 && d < s.length && (s[d] === '-' || s[d] === '+' || s[d] === '/')) return 0;
  const year = two(s, 0) * 100 + two(s, 2);
  const month = d >= 6 ? two(s, 4) : 1;
  const day = d >= 8 ? two(s, 6) : 1;
  const hour = d >= 10 ? two(s, 8) : 0;
  const minute = d >= 12 ? two(s, 10) : 0;
  const second = d >= 14 ? two(s, 12) : 0;
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 24 || minute > 59 || second > 60) return 0;
  let utc = Date.UTC(year, month - 1, day, hour, minute, second) / 1000;
  // The zone.
  let z = d;
  while (z < s.length && s.charCodeAt(z) === 32) z++;
  if (z < s.length) {
    const sign = s[z];
    if (sign === '+' || sign === '-') {
      const rest = s.slice(z + 1).replace(':', '');
      if (/^\d{3,4}/.test(rest)) {
        const hhmm = rest.length >= 4 && /^\d{4}/.test(rest) ? rest.slice(0, 4) : `0${rest.slice(0, 3)}`;
        const minutes = two(hhmm, 0) * 60 + two(hhmm, 2);
        utc -= (sign === '+' ? 1 : -1) * minutes * 60;
      } else if (/^\d{1,2}/.test(rest)) {
        utc -= (sign === '+' ? 1 : -1) * parseInt(rest, 10) * 3600;
      }
    } else {
      const name = s.slice(z).trim().toLowerCase();
      const minutes = ZONES[name];
      if (minutes) utc -= minutes * 60;
    }
  }
  return Number.isFinite(utc) ? utc : 0;
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Element text as plain text: entities and CDATA undone, runs of white space made one space. */
export function xmlText(raw: string): string {
  let s = raw;
  if (s.includes('<![CDATA[')) s = s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_m, inner: string) => inner.replace(/&/g, '&amp;').replace(/</g, '&lt;'));
  if (s.includes('<')) s = s.replace(/<[^>]*>/g, '');
  if (s.includes('&')) {
    s = s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, body: string) => {
      if (body[0] === '#') {
        const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
      }
      return NAMED[body] ?? m;
    });
    // Guides escaped twice by their builder (`Tom &amp;amp; Jerry`).
    if (s.includes('&amp;')) s = s.replace(/&amp;/g, '&');
  }
  if (/\s\s|[\n\r\t]/.test(s)) s = s.replace(/\s+/g, ' ');
  return s.trim();
}

/** The value of an attribute in an opening tag. Double or single quotes. */
function attr(tag: string, name: string): string | undefined {
  let at = tag.indexOf(` ${name}=`);
  if (at < 0) {
    // After a line break or a tab rather than a space.
    const m = new RegExp(`\\s${name}\\s*=`).exec(tag);
    if (!m) return undefined;
    at = m.index;
  }
  let i = tag.indexOf('=', at) + 1;
  while (tag.charCodeAt(i) === 32) i++;
  const q = tag[i];
  if (q !== '"' && q !== "'") return undefined;
  const end = tag.indexOf(q, i + 1);
  if (end < 0) return undefined;
  const v = tag.slice(i + 1, end);
  return v.includes('&') ? xmlText(v) : v;
}

/** The text of the first `<name …>…</name>` in a block, cut to `max` characters. */
function child(block: string, name: string, max = 0): string | undefined {
  const open = `<${name}`;
  let at = block.indexOf(open);
  // `<title` must not find `<title-something`; `<desc` must not find `<description`.
  while (at >= 0) {
    const c = block.charCodeAt(at + open.length);
    if (c === 62 /* > */ || c === 32 || c === 47 /* / */ || c === 10 || c === 13 || c === 9) break;
    at = block.indexOf(open, at + open.length);
  }
  if (at < 0) return undefined;
  const gt = block.indexOf('>', at);
  if (gt < 0 || block.charCodeAt(gt - 1) === 47) return undefined;
  const end = block.indexOf(`</${name}>`, gt);
  if (end < 0) return undefined;
  let raw = block.slice(gt + 1, end);
  if (max && raw.length > max * 2) raw = raw.slice(0, max * 2);
  let text = xmlText(raw);
  if (max && text.length > max) text = `${text.slice(0, max - 1).trimEnd()}…`;
  return text || undefined;
}

/** `S2 E5` from `<episode-num>`: the on-screen form if it reads as one, else xmltv_ns (`1.4.0/1`, zero-based). */
function episodeOf(block: string): string | undefined {
  let at = block.indexOf('<episode-num');
  let ns: string | undefined;
  while (at >= 0) {
    const gt = block.indexOf('>', at);
    const end = block.indexOf('</episode-num>', gt);
    if (gt < 0 || end < 0) break;
    const tag = block.slice(at, gt);
    const value = block.slice(gt + 1, end).trim();
    if (tag.includes('onscreen')) {
      const m = /S\s*(\d{1,4})\s*[.:x ]?\s*E(?:P)?\s*(\d{1,4})/i.exec(value);
      if (m) return `S${Number(m[1])} E${Number(m[2])}`;
    } else if (tag.includes('xmltv_ns')) {
      const m = /^\s*(\d+)?\s*(?:\/\s*\d+)?\s*\.\s*(\d+)?/.exec(value);
      if (m && m[2] !== undefined) ns = m[1] !== undefined ? `S${Number(m[1]) + 1} E${Number(m[2]) + 1}` : `E${Number(m[2]) + 1}`;
    }
    at = block.indexOf('<episode-num', end);
  }
  return ns;
}

export interface XmltvOptions {
  /** Keep programmes that end after `from` and start before `to` (Unix seconds). */
  from: number;
  to: number;
  /** Longest description kept, in characters. */
  maxDesc?: number;
}

export class XmltvParser {
  /** What went by, and what was kept. */
  channels = 0;
  programmes = 0;
  kept = 0;
  private buf = '';
  private first = true;

  constructor(
    private readonly onChannel: (c: GuideChannel) => void,
    private readonly onProgramme: (p: RawProgramme) => void,
    private readonly opts: XmltvOptions,
  ) {}

  push(text: string) {
    let buf = this.buf ? this.buf + text : text;
    if (this.first && buf.length) {
      this.first = false;
      if (buf.charCodeAt(0) === 0xfeff) buf = buf.slice(1);
    }
    let pos = 0;
    let nextChannel = buf.indexOf('<channel', 0);
    let nextProgramme = buf.indexOf('<programme', 0);
    for (;;) {
      const isChannel = nextChannel >= 0 && (nextProgramme < 0 || nextChannel < nextProgramme);
      const start = isChannel ? nextChannel : nextProgramme;
      if (start < 0) {
        // Nothing more starts here. Keep a tail in case an opening tag is cut in two.
        pos = Math.max(pos, buf.length - 12);
        break;
      }
      const gt = buf.indexOf('>', start);
      if (gt < 0) {
        pos = start;
        break;
      }
      let end: number;
      if (buf.charCodeAt(gt - 1) === 47 /* self-closed */) {
        end = gt + 1;
      } else {
        const close = isChannel ? '</channel>' : '</programme>';
        const at = buf.indexOf(close, gt);
        if (at < 0) {
          pos = start;
          break;
        }
        end = at + close.length;
      }
      if (isChannel) {
        // `<channel` also begins nothing else in XMLTV, but be sure it is the element.
        const c = buf.charCodeAt(start + 8);
        if (c === 32 || c === 62 || c === 10 || c === 13 || c === 9) this.channel(buf, start, gt, end);
        nextChannel = buf.indexOf('<channel', end);
      } else {
        this.programme(buf, start, gt, end);
        nextProgramme = buf.indexOf('<programme', end);
      }
      pos = end;
    }
    this.buf = pos > 0 ? buf.slice(pos) : buf;
    // A block that never closes must not grow without end.
    if (this.buf.length > 4_000_000) this.buf = this.buf.slice(-64);
  }

  end() {
    this.buf = '';
  }

  private channel(buf: string, start: number, gt: number, end: number) {
    const id = attr(buf.slice(start, gt), 'id');
    if (!id) return;
    this.channels++;
    const block = buf.slice(gt + 1, end);
    const names: string[] = [];
    let at = block.indexOf('<display-name');
    while (at >= 0) {
      const open = block.indexOf('>', at);
      const close = block.indexOf('</display-name>', open);
      if (open < 0 || close < 0) break;
      const name = xmlText(block.slice(open + 1, close));
      if (name && !names.includes(name)) names.push(name);
      at = block.indexOf('<display-name', close);
    }
    const c: GuideChannel = { id, names };
    const icon = block.indexOf('<icon');
    if (icon >= 0) {
      const src = attr(block.slice(icon, block.indexOf('>', icon) + 1 || undefined), 'src');
      if (src && /^https?:\/\//i.test(src)) c.icon = src;
    }
    this.onChannel(c);
  }

  private programme(buf: string, start: number, gt: number, end: number) {
    this.programmes++;
    const tag = buf.slice(start, gt);
    const startText = attr(tag, 'start');
    if (!startText) return;
    const begins = parseXmltvTime(startText);
    if (!begins || begins >= this.opts.to) return;
    const stopText = attr(tag, 'stop');
    const stops = stopText ? parseXmltvTime(stopText) : 0;
    // With no end given, a programme is taken to be over within six hours of its start.
    if ((stops || begins + 6 * 3600) <= this.opts.from) return;
    const channel = attr(tag, 'channel');
    if (!channel) return;
    const block = buf.slice(gt + 1, end);
    const title = child(block, 'title', 200);
    if (!title) return;
    const p: RawProgramme = { channel, start: begins, stop: stops > begins ? stops : 0, title };
    const sub = child(block, 'sub-title', 200);
    if (sub) p.sub = sub;
    const desc = child(block, 'desc', this.opts.maxDesc ?? 600);
    if (desc) p.desc = desc;
    const category = child(block, 'category', 60);
    if (category) p.category = category;
    if (block.includes('<episode-num')) {
      const ep = episodeOf(block);
      if (ep) p.episode = ep;
    }
    const cid = tag.includes('catchup-id') ? attr(tag, 'catchup-id') : undefined;
    if (cid) p.catchupId = cid;
    this.kept++;
    this.onProgramme(p);
  }
}

/**
 * A channel's programmes put in order: sorted by start, doubles dropped, a missing end filled
 * from the next start (or an hour), and an overlap cut at the next start.
 */
export function tidyProgrammes<T extends { start: number; stop: number; title: string }>(list: T[]): T[] {
  if (list.length < 2) {
    if (list.length === 1 && !(list[0].stop > list[0].start)) list[0].stop = list[0].start + 3600;
    return list;
  }
  list.sort((a, b) => a.start - b.start || b.stop - a.stop);
  const out: T[] = [];
  for (const p of list) {
    const last = out[out.length - 1];
    if (last && last.start === p.start) continue;
    out.push(p);
  }
  for (let i = 0; i < out.length; i++) {
    const p = out[i];
    const next = out[i + 1];
    if (!(p.stop > p.start)) p.stop = next ? Math.min(next.start, p.start + 6 * 3600) : p.start + 3600;
    else if (next && p.stop > next.start) p.stop = next.start;
  }
  return out.filter((p) => p.stop > p.start);
}
