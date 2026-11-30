// The work that must stay off the page's own thread: reading playlists, panel answers and guides
// piece by piece, keeping the guide in storage by channel, and answering questions about it
// (what is on these channels, which programmes are called this). It runs in a worker
// (worker.ts); nothing here touches the page, so the tests drive it directly.
//
// How the guide is kept. Each guide address is a "source". Its programmes are stored one record
// per channel (per write), keyed `source#generation \0 channel \0 write`, so showing a screen of
// channels reads exactly those channels. While a guide is read, programmes wait in memory by
// channel and are written out whenever about 16 MB have gathered, so a guide of any size passes
// through a bounded amount of memory. A refreshed guide is written as a new generation and the
// old one removed only once the new one is complete, so a failed download loses nothing. Titles
// are also kept as plain pages of text, which is what search reads.

import { charsetOf, TextStream } from './decode';
import type { KV } from './kv';
import { ChannelBuilder, entryKind, M3uParser, type M3uHeader } from './m3u';
import { matchName } from './names';
import type { Programme, StoredChannel } from './types';
import { tidyProgrammes, XmltvParser, type GuideChannel, type RawProgramme } from './xmltv';
import { readCategories, readLiveStreams } from './xtream';

/** A stored programme: start, stop, title, then sub-title, description, category, episode, catch-up id, archived. */
type Tuple = [number, number, string, (string | 0)?, (string | 0)?, (string | 0)?, (string | 0)?, (string | 0)?, (1 | 0)?];

interface ProgRecord {
  p: Tuple[];
  /** When a per-channel answer was fetched. */
  at?: number;
}

export interface GuideMeta {
  src: string;
  gen: number;
  /** When it was read, and the window kept (Unix seconds). */
  at: number;
  from: number;
  to: number;
  channels: number;
  programmes: number;
  /** For asking the server whether it changed. */
  etag?: string;
  lastModified?: string;
  /** Every channel id in the guide, and for matching by name: boiled-down display names with the index of their channel. */
  ids: string[];
  nameKeys: string[];
  nameIdx: number[];
}

export interface ChannelsResult {
  count: number;
  /** Films and episodes the playlist lists beside its channels. */
  other: number;
  /** Guide addresses the playlist names. */
  epgUrls: string[];
  /** The list as JSON bytes, for the page to keep (encrypted) for the next start. */
  cache: ArrayBuffer;
  encoding?: string;
}

export interface GuideResult {
  channels: number;
  programmes: number;
  kept: number;
  ms: number;
}

export interface ProgrammeAnswer {
  list: Programme[];
  /** A guide knows this channel (even if nothing is on in the window asked for). */
  known: boolean;
  /** For a per-channel source: when its answer was fetched. */
  at?: number;
}

export interface SearchHit {
  pid: string;
  /** The provider's channel id. */
  id: string;
  start: number;
  stop: number;
  title: string;
}

export type JobSpec =
  | { kind: 'm3u'; pid: string; contentType?: string }
  /** A panel answer kept under `name` until `xtreamChannels` uses it. */
  | { kind: 'json'; name: string }
  | { kind: 'xmltv'; src: string; from: number; to: number; contentType?: string; etag?: string; lastModified?: string }
  /** A channel list saved earlier. */
  | { kind: 'cache'; pid: string };

export interface Job {
  push(bytes: Uint8Array): Promise<void>;
  close(): Promise<unknown>;
  abort(): void;
}

interface ProviderState {
  channels: StoredChannel[];
  byId: Map<string, StoredChannel>;
  /** Guide sources, in the order they are looked in. */
  sources: string[];
  /** The source that holds per-channel answers (Xtream), if any. */
  perChannel?: string;
  reverse?: { byTvgId: Map<string, string[]>; byName: Map<string, string[]> };
}

const SLICE = 2000;
const FLUSH_BYTES = 16 * 1024 * 1024;
const TITLE_PAGE = 600_000;
const SEP = '\u0000';

const progPrefix = (src: string, gen: number, ch?: string) => (ch === undefined ? `${src}#${gen}${SEP}` : `${src}#${gen}${SEP}${ch}${SEP}`);
const pad = (n: number, w = 5) => String(n).padStart(w, '0');

function toTuple(p: RawProgramme | Programme): Tuple {
  const t: Tuple = [p.start, p.stop, p.title, p.sub || 0, p.desc || 0, p.category || 0, p.episode || 0, p.catchupId || 0, (p as Programme).archived ? 1 : 0];
  while (t.length > 3 && !t[t.length - 1]) t.pop();
  return t;
}

function fromTuple(t: Tuple): Programme {
  const p: Programme = { start: t[0], stop: t[1], title: t[2] };
  if (t[3]) p.sub = t[3];
  if (t[4]) p.desc = t[4];
  if (t[5]) p.category = t[5];
  if (t[6]) p.episode = t[6];
  if (t[7]) p.catchupId = t[7];
  if (t[8]) p.archived = true;
  return p;
}

/** Collects a guide as it is read and writes it out by channel. */
class GuideWriter {
  readonly ids: string[] = [];
  private readonly index = new Map<string, number>();
  private readonly nameKeys: string[] = [];
  private readonly nameIdx: number[] = [];
  private readonly named = new Set<string>();
  private buffered = new Map<string, Tuple[]>();
  private bytes = 0;
  private writes = 0;
  private titleLines: string[] = [];
  private titleChars = 0;
  private titlePages = 0;
  programmes = 0;

  constructor(
    private readonly kv: KV,
    private readonly src: string,
    private readonly gen: number,
    private readonly now: number,
    private readonly flushBytes: number,
  ) {}

  private indexOf(id: string): number {
    let i = this.index.get(id);
    if (i === undefined) {
      i = this.ids.length;
      this.ids.push(id);
      this.index.set(id, i);
    }
    return i;
  }

  channel(c: GuideChannel) {
    const i = this.indexOf(c.id);
    for (const name of c.names) {
      const key = matchName(name);
      if (!key) continue;
      // The first channel to carry a name keeps it.
      if (this.named.has(key)) continue;
      this.named.add(key);
      this.nameKeys.push(key);
      this.nameIdx.push(i);
    }
  }

  programme(p: RawProgramme) {
    const i = this.indexOf(p.channel);
    let list = this.buffered.get(p.channel);
    if (!list) this.buffered.set(p.channel, (list = []));
    list.push(toTuple(p));
    this.programmes++;
    this.bytes += 64 + p.title.length + (p.desc?.length ?? 0) + (p.sub?.length ?? 0);
    // Search looks ahead, not back: what is already over is left out of its pages.
    if ((p.stop || p.start + 3600) > this.now) {
      const minutes = p.stop > p.start ? Math.round((p.stop - p.start) / 60) : 0;
      const line = `${p.title.replace(/[\t\n]/g, ' ')}\t${i.toString(36)}\t${p.start.toString(36)}\t${minutes.toString(36)}`;
      this.titleLines.push(line);
      this.titleChars += line.length + 1;
    }
  }

  /** Writes out what has gathered, once it is enough to be worth a write. */
  async flushIfNeeded(): Promise<void> {
    if (this.bytes >= this.flushBytes) await this.flush();
  }

  private async flush(): Promise<void> {
    if (this.buffered.size) {
      const seq = pad(this.writes++);
      const entries: [string, unknown][] = [];
      for (const [ch, list] of this.buffered) entries.push([`${progPrefix(this.src, this.gen, ch)}${seq}`, { p: list } satisfies ProgRecord]);
      this.buffered = new Map();
      this.bytes = 0;
      // In a few transactions rather than one huge one.
      for (let i = 0; i < entries.length; i += 4000) await this.kv.putMany('prog', entries.slice(i, i + 4000));
    }
    await this.flushTitles(false);
  }

  private async flushTitles(all: boolean): Promise<void> {
    while (this.titleChars >= TITLE_PAGE || (all && this.titleLines.length)) {
      let chars = 0;
      let n = 0;
      while (n < this.titleLines.length && chars < TITLE_PAGE) chars += this.titleLines[n++].length + 1;
      const page = this.titleLines.slice(0, n).join('\n');
      this.titleLines = this.titleLines.slice(n);
      this.titleChars -= chars;
      await this.kv.putMany('titles', [[`${progPrefix(this.src, this.gen)}${pad(this.titlePages++)}`, page]]);
    }
  }

  async finish(extra: Pick<GuideMeta, 'from' | 'to' | 'etag' | 'lastModified'> & { channels: number }): Promise<GuideMeta> {
    await this.flush();
    await this.flushTitles(true);
    const meta: GuideMeta = { src: this.src, gen: this.gen, at: this.now, programmes: this.programmes, ids: this.ids, nameKeys: this.nameKeys, nameIdx: this.nameIdx, ...extra };
    await this.kv.putMany('meta', [[this.src, meta]]);
    return meta;
  }
}

interface SourceIndex {
  meta: GuideMeta;
  byId: Map<string, string>;
  byName: Map<string, string>;
}

export class LiveEngine {
  private readonly providers = new Map<string, ProviderState>();
  private readonly stash = new Map<string, unknown>();
  private readonly indexes = new Map<string, SourceIndex | null>();

  /** `emit` sends something to the page without being asked (channel slices as they are ready). */
  constructor(
    private readonly kv: KV,
    private readonly emit: (message: { ev: 'channels'; pid: string; slice: StoredChannel[]; total: number; done: boolean }) => void,
    private readonly clock: () => number = () => Math.floor(Date.now() / 1000),
    /** How much of a guide may wait in memory before it is written out. */
    private readonly flushBytes = FLUSH_BYTES,
  ) {}

  // ---------- Providers ----------

  private provider(pid: string): ProviderState {
    let p = this.providers.get(pid);
    if (!p) this.providers.set(pid, (p = { channels: [], byId: new Map(), sources: [] }));
    return p;
  }

  /** Which guide sources belong to a provider, in the order they are looked in. */
  setSources(pid: string, sources: string[], perChannel?: string) {
    const p = this.provider(pid);
    p.sources = sources;
    p.perChannel = perChannel;
  }

  forgetProvider(pid: string) {
    this.providers.delete(pid);
  }

  private setChannels(pid: string, channels: StoredChannel[]) {
    const p = this.provider(pid);
    p.channels = channels;
    p.byId = new Map(channels.map((c) => [c.id, c]));
    p.reverse = undefined;
    for (let i = 0; i < channels.length || i === 0; i += SLICE) {
      this.emit({ ev: 'channels', pid, slice: channels.slice(i, i + SLICE), total: channels.length, done: i + SLICE >= channels.length });
    }
  }

  private cacheBytes(channels: StoredChannel[], epgUrls: string[], other: number): ArrayBuffer {
    const bytes = new TextEncoder().encode(JSON.stringify({ v: 1, epgUrls, other, channels }));
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  }

  // ---------- Reading things that arrive in pieces ----------

  open(spec: JobSpec): Job {
    switch (spec.kind) {
      case 'm3u':
        return this.m3uJob(spec.pid, spec.contentType);
      case 'json':
        return this.textJob((text) => {
          this.stash.set(spec.name, JSON.parse(text));
          return { ok: true };
        });
      case 'cache':
        return this.textJob((text) => {
          const doc = JSON.parse(text) as { channels?: StoredChannel[]; epgUrls?: string[]; other?: number };
          const channels = Array.isArray(doc.channels) ? doc.channels : [];
          this.setChannels(spec.pid, channels);
          return { count: channels.length, other: doc.other ?? 0, epgUrls: doc.epgUrls ?? [] };
        });
      case 'xmltv':
        return this.xmltvJob(spec);
    }
  }

  private textJob(finish: (text: string) => unknown): Job {
    const stream = new TextStream();
    const parts: string[] = [];
    return {
      push: async (bytes) => void parts.push(stream.push(bytes)),
      close: async () => {
        parts.push(stream.end());
        return finish(parts.join(''));
      },
      abort: () => (parts.length = 0),
    };
  }

  private m3uJob(pid: string, contentType?: string): Job {
    const stream = new TextStream(charsetOf(contentType));
    const channels: StoredChannel[] = [];
    let other = 0;
    let builder: ChannelBuilder | null = null;
    let header: M3uHeader | null = null;
    const parser = new M3uParser((e) => {
      if (entryKind(e) !== 'live') {
        other++;
        return;
      }
      // The first line has been read by the time the first entry arrives.
      builder ??= new ChannelBuilder((header = parser.header));
      channels.push(builder.build(e));
    });
    return {
      push: async (bytes) => parser.push(stream.push(bytes)),
      close: async (): Promise<ChannelsResult> => {
        parser.push(stream.end());
        parser.end();
        const epgUrls = (header ?? parser.header).epgUrls;
        // Not a playlist at all (a sign-in page, an error in HTML): say so instead of "0 channels".
        if (!channels.length && !other && parser.lines > 0 && !parser.sawHeader) throw new Error('That address did not give a playlist.');
        this.setChannels(pid, channels);
        return { count: channels.length, other, epgUrls, cache: this.cacheBytes(channels, epgUrls, other), encoding: stream.encoding };
      },
      abort: () => (channels.length = 0),
    };
  }

  /** Channels from the two panel answers read earlier (`json` jobs named `cats` and `streams`). */
  xtreamChannels(pid: string, cats: string, streams: string): ChannelsResult {
    const categories = readCategories(this.stash.get(cats));
    const raw = this.stash.get(streams);
    this.stash.delete(cats);
    this.stash.delete(streams);
    if (!Array.isArray(raw) && !(raw && typeof raw === 'object' && !('user_info' in (raw as object)))) throw new Error('The server did not send a channel list.');
    const channels = readLiveStreams(raw, categories);
    this.setChannels(pid, channels);
    return { count: channels.length, other: 0, epgUrls: [], cache: this.cacheBytes(channels, [], 0) };
  }

  private xmltvJob(spec: Extract<JobSpec, { kind: 'xmltv' }>): Job {
    const started = performance.now();
    const stream = new TextStream(charsetOf(spec.contentType));
    let writer: GuideWriter | null = null;
    let parser: XmltvParser | null = null;
    let aborted = false;
    let gen = 0;
    const ready = (async () => {
      const old = await this.kv.get<GuideMeta>('meta', spec.src);
      gen = (old?.gen ?? 0) + 1;
      // Anything a read that was cut short left under this generation goes first.
      await this.kv.deletePrefix('prog', progPrefix(spec.src, gen));
      await this.kv.deletePrefix('titles', progPrefix(spec.src, gen));
      const w = new GuideWriter(this.kv, spec.src, gen, this.clock(), this.flushBytes);
      writer = w;
      parser = new XmltvParser((c) => w.channel(c), (p) => w.programme(p), { from: spec.from, to: spec.to });
      return old;
    })();
    return {
      push: async (bytes) => {
        await ready;
        if (aborted) return;
        parser!.push(stream.push(bytes));
        await writer!.flushIfNeeded();
      },
      close: async (): Promise<GuideResult> => {
        const old = await ready;
        parser!.push(stream.end());
        parser!.end();
        if (!parser!.channels && !parser!.programmes) {
          await this.dropGeneration(spec.src, gen);
          throw new Error('That address did not give a TV guide.');
        }
        await writer!.finish({ from: spec.from, to: spec.to, etag: spec.etag, lastModified: spec.lastModified, channels: parser!.channels });
        this.indexes.delete(spec.src);
        if (old) await this.dropGeneration(spec.src, old.gen);
        return { channels: parser!.channels, programmes: parser!.programmes, kept: parser!.kept, ms: Math.round(performance.now() - started) };
      },
      abort: () => {
        aborted = true;
        void ready.then(() => this.dropGeneration(spec.src, gen)).catch(() => undefined);
      },
    };
  }

  private async dropGeneration(src: string, gen: number) {
    await this.kv.deletePrefix('prog', progPrefix(src, gen));
    await this.kv.deletePrefix('titles', progPrefix(src, gen));
  }

  // ---------- The guide, kept ----------

  async guideInfo(src: string): Promise<Omit<GuideMeta, 'ids' | 'nameKeys' | 'nameIdx'> | null> {
    const meta = await this.kv.get<GuideMeta>('meta', src);
    if (!meta) return null;
    const { ids: _ids, nameKeys: _k, nameIdx: _i, ...rest } = meta;
    return rest;
  }

  /** Marks a guide as read just now without reading it again (the server said it has not changed). */
  async touchGuide(src: string): Promise<void> {
    const meta = await this.kv.get<GuideMeta>('meta', src);
    if (!meta) return;
    meta.at = this.clock();
    await this.kv.putMany('meta', [[src, meta]]);
    const index = this.indexes.get(src);
    if (index) index.meta = meta;
  }

  /** Removes a guide source, or with a provider id every source of that provider. */
  async clearGuide(srcOrPid: string): Promise<void> {
    if (srcOrPid.includes(':')) {
      await this.kv.deletePrefix('prog', `${srcOrPid}#`);
      await this.kv.deletePrefix('titles', `${srcOrPid}#`);
      await this.kv.delete('meta', srcOrPid);
      this.indexes.delete(srcOrPid);
      return;
    }
    const prefix = `${srcOrPid}:`;
    await this.kv.deletePrefix('prog', prefix);
    await this.kv.deletePrefix('titles', prefix);
    await this.kv.deletePrefix('meta', prefix);
    for (const key of [...this.indexes.keys()]) if (key.startsWith(prefix)) this.indexes.delete(key);
  }

  /** How many stored records the guides of a provider hold, as a rough size for Settings. */
  async guideSize(pid: string): Promise<{ records: number; sources: number }> {
    return { records: await this.kv.countPrefix('prog', `${pid}:`), sources: await this.kv.countPrefix('meta', `${pid}:`) };
  }

  private async index(src: string): Promise<SourceIndex | null> {
    const cached = this.indexes.get(src);
    if (cached !== undefined) return cached;
    const meta = await this.kv.get<GuideMeta>('meta', src);
    let index: SourceIndex | null = null;
    if (meta) {
      index = { meta, byId: new Map(), byName: new Map() };
      for (const id of meta.ids) index.byId.set(id.toLowerCase(), id);
      for (let i = 0; i < meta.nameKeys.length; i++) index.byName.set(meta.nameKeys[i], meta.ids[meta.nameIdx[i]]);
    }
    this.indexes.set(src, index);
    return index;
  }

  /**
   * The guide's channel for a playlist channel: by its guide id, then by its guide name, then by
   * its own name (the order the reference client matches in).
   */
  private async resolve(p: ProviderState, c: StoredChannel): Promise<{ index: SourceIndex; ch: string } | null> {
    const names = [c.tvgName, c.name].filter((n): n is string => !!n).map(matchName);
    for (const src of p.sources) {
      const index = await this.index(src);
      if (!index) continue;
      const byId = c.tvgId ? index.byId.get(c.tvgId.toLowerCase()) : undefined;
      if (byId) return { index, ch: byId };
    }
    for (const src of p.sources) {
      const index = await this.index(src);
      if (!index) continue;
      for (const n of names) {
        const ch = n ? index.byName.get(n) : undefined;
        if (ch) return { index, ch };
      }
    }
    return null;
  }

  /** What is on these channels between `from` and `to`. */
  async programmes(pid: string, ids: string[], from: number, to: number): Promise<Record<string, ProgrammeAnswer>> {
    const p = this.provider(pid);
    const out: Record<string, ProgrammeAnswer> = {};
    const prefixes: string[] = [];
    const wanted: { id: string; shift: number; direct: boolean }[] = [];
    for (const id of ids) {
      const c = p.byId.get(id);
      out[id] = { list: [], known: false };
      if (!c) continue;
      const found = await this.resolve(p, c);
      if (found) {
        prefixes.push(progPrefix(found.index.meta.src, found.index.meta.gen, found.ch));
        wanted.push({ id, shift: c.shift ?? 0, direct: false });
      } else if (p.perChannel && c.sid !== undefined) {
        prefixes.push(progPrefix(p.perChannel, 0, String(c.sid)));
        wanted.push({ id, shift: 0, direct: true });
      }
    }
    const records = await this.kv.getPrefixes<ProgRecord>('prog', prefixes);
    for (let i = 0; i < wanted.length; i++) {
      const w = wanted[i];
      const rows = records[i];
      if (w.direct && !rows.length) continue;
      const shift = Math.round(w.shift * 3600);
      const all: Programme[] = [];
      for (const r of rows) for (const t of r.p) all.push(fromTuple(t));
      const list = tidyProgrammes(all);
      if (shift) for (const x of list) (x.start += shift), (x.stop += shift);
      out[w.id] = { list: list.filter((x) => x.stop > from && x.start < to), known: true, at: w.direct ? rows[0]?.at : undefined };
    }
    return out;
  }

  /** Keeps a per-channel answer (Xtream) so the next start shows it at once and search finds it. */
  async putChannel(src: string, ch: string, list: Programme[]): Promise<void> {
    const at = this.clock();
    await this.kv.putMany('prog', [[`${progPrefix(src, 0, ch)}${pad(0)}`, { p: list.map(toTuple), at } satisfies ProgRecord]]);
    const lines = list.filter((p) => p.stop > at).map((p) => `${p.title.replace(/[\t\n]/g, ' ')}\t=${ch}\t${p.start.toString(36)}\t${Math.round((p.stop - p.start) / 60).toString(36)}`);
    await this.kv.putMany('titles', [[`${progPrefix(src, 0)}c${SEP}${ch}`, lines.join('\n')]]);
    if (!(await this.kv.get('meta', src))) {
      const meta: GuideMeta = { src, gen: 0, at, from: 0, to: 0, channels: 0, programmes: 0, ids: [], nameKeys: [], nameIdx: [] };
      await this.kv.putMany('meta', [[src, meta]]);
    }
  }

  // ---------- Search ----------

  private reverse(p: ProviderState) {
    if (p.reverse) return p.reverse;
    const byTvgId = new Map<string, string[]>();
    const byName = new Map<string, string[]>();
    const add = (map: Map<string, string[]>, key: string | undefined, id: string) => {
      if (!key) return;
      const list = map.get(key);
      if (list) list.push(id);
      else map.set(key, [id]);
    };
    for (const c of p.channels) {
      add(byTvgId, c.tvgId?.toLowerCase(), c.id);
      add(byName, matchName(c.tvgName ?? c.name), c.id);
      if (c.tvgName) add(byName, matchName(c.name), c.id);
    }
    return (p.reverse = { byTvgId, byName });
  }

  /**
   * Programmes whose title has every word of `q`, on the providers given, that have not ended
   * by `from`. Soonest first, at most `limit`.
   */
  async search(pids: string[], q: string, from: number, limit = 120): Promise<SearchHit[]> {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const hits: SearchHit[] = [];
    // Enough spare to still have the soonest after sorting, without reading on for ever.
    const enough = limit * 6;
    for (const pid of pids) {
      const p = this.providers.get(pid);
      if (!p) continue;
      const reverse = this.reverse(p);
      const sources: { src: string; gen: number; index: SourceIndex | null }[] = [];
      for (const src of p.sources) {
        const index = await this.index(src);
        if (index) sources.push({ src, gen: index.meta.gen, index });
      }
      if (p.perChannel) sources.push({ src: p.perChannel, gen: 0, index: null });
      for (const s of sources) {
        if (hits.length >= enough) break;
        // A guide channel's playlist channels, worked out once per guide channel.
        const owners = new Map<string, string[]>();
        const ownersOf = (ref: string): string[] => {
          let ids = owners.get(ref);
          if (ids) return ids;
          if (ref[0] === '=') {
            const sid = Number(ref.slice(1));
            ids = p.channels.filter((c) => c.sid === sid).map((c) => c.id);
          } else {
            const ch = s.index?.meta.ids[parseInt(ref, 36)];
            ids = ch ? [...(reverse.byTvgId.get(ch.toLowerCase()) ?? [])] : [];
            if (ch && !ids.length && s.index) {
              // No playlist channel names this id: the ones matched to it by name.
              for (let i = 0; i < s.index.meta.nameKeys.length; i++) {
                if (s.index.meta.ids[s.index.meta.nameIdx[i]] !== ch) continue;
                for (const id of reverse.byName.get(s.index.meta.nameKeys[i]) ?? []) if (!ids.includes(id)) ids.push(id);
              }
            }
          }
          owners.set(ref, ids);
          return ids;
        };
        await this.kv.scanPrefix<string>('titles', progPrefix(s.src, s.gen), (page) => {
          const lower = page.toLowerCase();
          let at = lower.indexOf(words[0]);
          while (at >= 0) {
            const lineStart = lower.lastIndexOf('\n', at) + 1;
            let lineEnd = lower.indexOf('\n', at);
            if (lineEnd < 0) lineEnd = lower.length;
            const tab = lower.indexOf('\t', lineStart);
            if (tab > at && tab <= lineEnd) {
              const title = lower.slice(lineStart, tab);
              if (words.every((w) => title.includes(w))) {
                const fields = page.slice(tab + 1, lineEnd).split('\t');
                const start = parseInt(fields[1], 36);
                const minutes = parseInt(fields[2], 36);
                const stop = start + (minutes > 0 ? minutes * 60 : 3600);
                if (stop > from) for (const id of ownersOf(fields[0])) hits.push({ pid, id, start, stop, title: page.slice(lineStart, tab) });
              }
            }
            at = lower.indexOf(words[0], lineEnd);
          }
          return hits.length < enough;
        });
      }
    }
    hits.sort((a, b) => a.start - b.start || a.title.localeCompare(b.title));
    return hits.slice(0, limit);
  }
}
