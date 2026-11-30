// The library index: which movies and shows each media server has, by IMDb, TMDB and TVDB id.
// Behind the poster badge, "only show my servers' content" and "use the server's artwork".
//
// One entry per title: the server's item id, up to three ids, and what its pictures are made
// from. It is read from the server in pages (see each adapter's `scan`), kept in memory as three
// lookups, and saved per server so the next start has it at once. It is read again in the
// background when it is older than six hours and one of the three switches is on, when a server's
// card in Settings is refreshed, and for free whenever ROVE reads the library anyway to find a
// source (at most every ten minutes).
//
// What it costs for 5,000 films and 500 shows. Measured on a made-up library of that size
// (library.test.ts prints these): the saved file is about 0.9 MB for Jellyfin or Emby and about
// 0.7 MB for Plex; the lookups are built in about 10 ms; a lookup is one map read, and a page of
// 50 titles is filtered in about 50 microseconds. Not measured, because it depends on the server:
// the read itself. It is 6 requests of up to 1,000 titles to Jellyfin or Emby, and one request
// per 500 titles per library to Plex (12 here); Plex sends each title's full details, so its
// read is several megabytes. In memory the index is one small object and up to four map entries
// per title.

import { useMemo } from 'react';
import { create } from 'zustand';
import { parseId } from '../addons/ids';
import { docs } from '../lib/native';
import { useSettings } from '../state/settings';
import { canonicalNow } from '../tracking/idmap';
import { serverAdapter } from './index';
import { onScan, scanLibrary } from './scan';
import { enabledServers, savedServer, useServers } from './store';
import { parseServerId, type LibraryEntry, type MediaServer } from './types';

/** An index older than this is read again when it is needed. */
export const LIBRARY_MAX_AGE_MS = 6 * 60 * 60 * 1000;

const docName = (serverId: string) => `server-library-${serverId}`;

/** An entry as it is saved: positions instead of names, so 5,500 titles stay well under a megabyte. */
type SavedEntry = [item: string, type: 0 | 1, imdb: string | 0, tmdb: number, tvdb: number, poster: string | 0, backdrop: string | 0, logo: string | 0];

interface SavedIndex {
  version: 1;
  at: number;
  entries: SavedEntry[];
}

export const packEntry = (e: LibraryEntry): SavedEntry => [e.item, e.type === 'movie' ? 0 : 1, e.imdb ?? 0, e.tmdb ?? 0, e.tvdb ?? 0, e.poster ?? 0, e.backdrop ?? 0, e.logo ?? 0];
export const unpackEntry = (r: SavedEntry): LibraryEntry => ({ item: r[0], type: r[1] === 0 ? 'movie' : 'series', imdb: r[2] || undefined, tmdb: r[3] || undefined, tvdb: r[4] || undefined, poster: r[5] || undefined, backdrop: r[6] || undefined, logo: r[7] || undefined });

export interface IndexInfo {
  /** When the server was last read. */
  at: number;
  movies: number;
  shows: number;
}

interface LibraryState {
  /** Goes up whenever a lookup may answer differently than before. */
  version: number;
  /** At least one of the open profile's servers has its index in memory. */
  ready: boolean;
  info: Record<string, IndexInfo>;
  /** Servers being read right now. */
  reading: Record<string, boolean>;
  /** Why the last read of a server failed. */
  failed: Record<string, string>;
}

export const useLibrary = create<LibraryState>(() => ({ version: 0, ready: false, info: {}, reading: {}, failed: {} }));

export interface LibraryHit {
  serverId: string;
  entry: LibraryEntry;
}

/** Every server's entries, whether or not the server is in use right now. */
const indexes = new Map<string, { at: number; entries: LibraryEntry[] }>();
/** `m:i:tt0133093`, `s:t:1399`, `m:v:169`: type, id family, id → who has it. Only the servers in use. */
let lookup = new Map<string, LibraryHit[]>();
/** The servers the lookups were built from, in order. */
let scope: string[] = [];

const typeKey = (type: string) => (type === 'movie' ? 'm' : 's');

function rebuild() {
  const servers = enabledServers();
  scope = servers.map((s) => s.id);
  const next = new Map<string, LibraryHit[]>();
  const put = (key: string, hit: LibraryHit) => {
    const had = next.get(key);
    if (had) had.push(hit);
    else next.set(key, [hit]);
  };
  for (const serverId of scope) {
    for (const entry of indexes.get(serverId)?.entries ?? []) {
      const t = typeKey(entry.type);
      const hit = { serverId, entry };
      if (entry.imdb) put(`${t}:i:${entry.imdb}`, hit);
      if (entry.tmdb) put(`${t}:t:${entry.tmdb}`, hit);
      if (entry.tvdb) put(`${t}:v:${entry.tvdb}`, hit);
      put(`x:${serverId}:${entry.item}`, hit);
    }
  }
  lookup = next;
  useLibrary.setState({ version: useLibrary.getState().version + 1, ready: scope.some((id) => indexes.has(id)) });
}

function keep(serverId: string, entries: LibraryEntry[], at: number) {
  indexes.set(serverId, { at, entries });
  const info: IndexInfo = { at, movies: entries.filter((e) => e.type === 'movie').length, shows: entries.filter((e) => e.type === 'series').length };
  useLibrary.setState({ info: { ...useLibrary.getState().info, [serverId]: info } });
  rebuild();
}

/** The lookup key for an id as ROVE's screens carry it, or null when it names no known family. */
function keyOf(base: string, type: string): string | null {
  const t = typeKey(type);
  if (/^tt\d+$/.test(base)) return `${t}:i:${base}`;
  const m = /^(tmdb|tvdb|imdb):(.+)$/i.exec(base);
  if (!m) return null;
  const family = m[1].toLowerCase();
  if (family === 'imdb') return /^tt\d+$/.test(m[2]) ? `${t}:i:${m[2]}` : null;
  return /^\d+$/.test(m[2]) ? `${t}:${family === 'tmdb' ? 't' : 'v'}:${Number(m[2])}` : null;
}

const NONE: LibraryHit[] = [];

/**
 * The open profile's servers that have this title, in the order of the servers. The id is any
 * ROVE uses for a title or one of its episodes: `tt…`, `tmdb:…`, `tvdb:…`, `srv:…`.
 */
export function onServers(id: string, type: string): LibraryHit[] {
  const ref = parseServerId(id);
  if (ref) return lookup.get(`x:${ref.serverId}:${ref.itemId}`) ?? NONE;
  const base = parseId(id).base;
  const key = keyOf(base, type);
  const hits = key ? lookup.get(key) : undefined;
  if (hits) return hits;
  // A server may know the title under its other id: the id map says which that is, when it knows.
  const other = canonicalNow(base, type === 'movie' ? 'movie' : 'series');
  const otherKey = other !== base ? keyOf(other, type) : null;
  return (otherKey && lookup.get(otherKey)) || NONE;
}

/** Whether one of the open profile's servers has this title. A server's own item always is. */
export function isOnServer(id: string, type: string): boolean {
  const ref = parseServerId(id);
  if (ref) return scope.includes(ref.serverId);
  return onServers(id, type).length > 0;
}

/** `isOnServer` for a component: answers again when an index is read or a server is switched. */
export function useOnServer(id: string, type: string): boolean {
  return useLibrary((s) => s.version >= 0 && isOnServer(id, type));
}

/** Whether a poster shows the "on your server" mark: the title is on a server and the mark is switched on. */
export function useServerBadge(id: string, type: string): boolean {
  const on = useSettings((s) => s.settings.servers.badge);
  const has = useOnServer(id, type);
  return on && has;
}

export interface TitleArt {
  poster?: string;
  background?: string;
  logo?: string;
}

/** The pictures the first server that has the title offers for it, or undefined when none has it. */
export function serverArt(id: string, type: string): TitleArt | undefined {
  for (const hit of onServers(id, type)) {
    const server = savedServer(hit.serverId);
    if (!server) continue;
    const art = serverAdapter(server.kind).art(server, hit.entry);
    if (art.poster || art.background || art.logo) return art;
  }
  return undefined;
}

/** A title with the server's pictures in place of the ones it came with, where the server has them. */
function dressed<T extends TitleArt>(item: T, id: string, type: string): T {
  // It came from a server, with that server's pictures on it: another server's are not better.
  if ('serverItemId' in item) return item;
  const art = serverArt(id, type);
  if (!art) return item;
  const poster = art.poster ?? item.poster;
  const background = art.background ?? item.background;
  const logo = art.logo ?? item.logo;
  return poster === item.poster && background === item.background && logo === item.logo ? item : { ...item, poster, background, logo };
}

/**
 * What the library switches do to a list of titles: "only show my servers' content" takes out
 * the ones no server has, "use the server's artwork" changes pictures. With both off, lists come
 * back as they went in (the same array).
 */
export interface ServerView {
  /** Titles no server has are being left out right now. */
  filtering: boolean;
  /** The server's pictures are being used right now. */
  artwork: boolean;
  /** Whether a title stays: always, unless titles are being left out and no server has it. */
  has: (id: string, type: string) => boolean;
  /** For titles as addons and lists give them (`id`, `type`, `poster`, `background`, `logo`). */
  titles: <T extends TitleArt & { id: string; type: string }>(items: T[]) => T[];
  /** For titles as cards carry them (`metaId`, `type`). */
  cards: <T extends TitleArt & { metaId: string; type: string }>(items: T[]) => T[];
  /** For anything else: only leaves out, by the id and type read from each item. */
  keep: <T>(items: T[], idOf: (item: T) => string, typeOf: (item: T) => string) => T[];
}

const same = <T>(items: T[]) => items;
const PLAIN: ServerView = { filtering: false, artwork: false, has: () => true, titles: same, cards: same, keep: same };

/**
 * The view for the switches as given. `ready` false (no index has been read yet) leaves nothing
 * out: an empty app while the first read runs would look broken, and say nothing true.
 */
export function serverView(opts: { onlyMine: boolean; artwork: boolean; ready: boolean }): ServerView {
  const filtering = opts.onlyMine && opts.ready;
  const artwork = opts.artwork && opts.ready;
  if (!filtering && !artwork) return PLAIN;
  const has = (id: string, type: string) => !filtering || isOnServer(id, type);
  const pass = <T extends TitleArt>(items: T[], idOf: (item: T) => string, typeOf: (item: T) => string): T[] => {
    let changed = false;
    const out: T[] = [];
    for (const item of items) {
      const id = idOf(item);
      const type = typeOf(item);
      if (!has(id, type)) {
        changed = true;
        continue;
      }
      const shown = artwork ? dressed(item, id, type) : item;
      if (shown !== item) changed = true;
      out.push(shown);
    }
    return changed ? out : items;
  };
  return {
    filtering,
    artwork,
    has,
    titles: (items) => pass(items, (x) => x.id, (x) => x.type),
    cards: (items) => pass(items, (x) => x.metaId, (x) => x.type),
    keep: (items, idOf, typeOf) => (filtering ? items.filter((x) => isOnServer(idOf(x), typeOf(x))) : items),
  };
}

/** The view for the open profile's switches. A new one only when its answers may have changed. */
export function useServerView(): ServerView {
  const onlyMine = useSettings((s) => s.settings.servers.onlyMine);
  const artwork = useSettings((s) => s.settings.servers.artwork);
  const ready = useLibrary((s) => s.ready);
  const version = useLibrary((s) => s.version);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => serverView({ onlyMine, artwork, ready }), [onlyMine, artwork, ready, version]);
}

/**
 * A list of titles as the library switches leave it, for where it is about to be drawn:
 * `const items = useServerTitles(flatItems(q.data?.pages));`. The same array comes back while
 * the switches are off or change nothing.
 */
export function useServerTitles<T extends TitleArt & { id: string; type: string }>(items: T[]): T[] {
  const view = useServerView();
  return useMemo(() => view.titles(items), [view, items]);
}

/** The same for titles as cards carry them (`metaId`, `type`): rows made from history, recommendations. */
export function useServerCards<T extends TitleArt & { metaId: string; type: string }>(items: T[]): T[] {
  const view = useServerView();
  return useMemo(() => view.cards(items), [view, items]);
}

/** Whether anything that is switched on needs the index. */
export function libraryIndexNeeded(): boolean {
  const s = useSettings.getState().settings.servers;
  return s.badge || s.onlyMine || s.artwork;
}

const reads = new Map<string, Promise<IndexInfo | null>>();

/**
 * Reads a server's library now and keeps it. One read per server at a time. Resolves with what
 * was read, or null when the server is gone or could not be read (said in `failed`).
 */
export function readLibrary(serverId: string): Promise<IndexInfo | null> {
  const running = reads.get(serverId);
  if (running) return running;
  const server = savedServer(serverId);
  if (!server) return Promise.resolve(null);
  const note = (patch: Partial<LibraryState>) => useLibrary.setState(patch);
  const without = (map: Record<string, unknown>) => {
    const out = { ...map };
    delete out[serverId];
    return out;
  };
  note({ reading: { ...useLibrary.getState().reading, [serverId]: true }, failed: without(useLibrary.getState().failed) as Record<string, string> });
  const run = scanLibrary(server, (s) => serverAdapter(s.kind).scan(s), true)
    .then(
      // The read itself was kept by the listener below.
      () => useLibrary.getState().info[serverId] ?? null,
      (e) => {
        note({ failed: { ...useLibrary.getState().failed, [serverId]: e instanceof Error ? e.message : 'The library could not be read.' } });
        return null;
      },
    )
    .finally(() => {
      reads.delete(serverId);
      note({ reading: without(useLibrary.getState().reading) as Record<string, boolean> });
    });
  reads.set(serverId, run);
  return run;
}

const loaded = new Set<string>();

/** What was saved for a server at an earlier start, once. */
async function loadSaved(serverId: string) {
  if (loaded.has(serverId)) return;
  loaded.add(serverId);
  const saved = await docs.read<SavedIndex>(docName(serverId)).catch(() => null);
  // A read finished while the file was being opened: that one is newer.
  if (!saved || saved.version !== 1 || !Array.isArray(saved.entries) || indexes.has(serverId)) return;
  keep(serverId, saved.entries.map(unpackEntry), saved.at);
}

let ensuring: Promise<void> | null = null;
let ensureAgain = false;

async function ensureOnce() {
  const servers = enabledServers().filter((s) => s.token);
  await Promise.all(servers.map((s) => loadSaved(s.id)));
  if (!libraryIndexNeeded()) return;
  for (const s of servers) {
    const at = indexes.get(s.id)?.at ?? 0;
    if (Date.now() - at >= LIBRARY_MAX_AGE_MS && savedServer(s.id)?.enabled) await readLibrary(s.id);
  }
}

/**
 * For each of the open profile's servers: what was saved is loaded, and when a switch that needs
 * the index is on and the index is missing or older than six hours, the server is read again.
 * One server at a time, so a start with three servers does not ask them all at once. Asked for
 * while it runs (a switch was turned on meanwhile), it goes through the servers once more.
 */
export function ensureLibraryIndexes(): Promise<void> {
  if (ensuring) {
    ensureAgain = true;
    return ensuring;
  }
  ensuring = (async () => {
    do {
      ensureAgain = false;
      await ensureOnce();
    } while (ensureAgain);
  })().finally(() => (ensuring = null));
  return ensuring;
}

/** A server was removed, or signed in to as someone else: what was read for it is void. */
export function dropLibraryIndex(serverId: string) {
  loaded.delete(serverId);
  written.delete(serverId);
  const had = indexes.delete(serverId);
  const info = { ...useLibrary.getState().info };
  delete info[serverId];
  useLibrary.setState({ info });
  void docs.remove(docName(serverId)).catch(() => undefined);
  if (had) rebuild();
}

let started = false;
/** What was last written for each server, and when. */
const written = new Map<string, { text: string; at: number }>();

/** Starts keeping the index up to date. Once, when the servers have loaded (store.ts). */
export function startLibraryIndex() {
  if (started) return;
  started = true;
  // Every finished read of a server, whoever asked for it, becomes its index.
  onScan((serverId, entries) => {
    if (!savedServer(serverId)) return;
    const at = Date.now();
    keep(serverId, entries, at);
    // Reads made to find a source come every ten minutes at most, and mostly find nothing new:
    // the file is written when its content changed, or to move its date on once an hour.
    const packed = entries.map(packEntry);
    const text = JSON.stringify(packed);
    const last = written.get(serverId);
    if (last && last.text === text && at - last.at < 60 * 60 * 1000) return;
    written.set(serverId, { text, at });
    void docs.write(docName(serverId), { version: 1, at, entries: packed } satisfies SavedIndex).catch((e) => console.warn('the library index could not be saved', e instanceof Error ? e.message : ''));
  });
  useServers.subscribe((now, before) => {
    // Gone, or signed in to anew under the same id (perhaps as someone else): that index is void.
    if (now.all !== before.all) {
      for (const old of before.all) {
        const cur = now.all.find((x) => x.id === old.id);
        if (!cur || cur.token !== old.token || cur.userId !== old.userId) dropLibraryIndex(old.id);
      }
    }
    // Switched on or off, or another profile's servers: the lookups cover the servers in use.
    const inUse = enabledServers().map((s) => s.id);
    if (inUse.length !== scope.length || inUse.some((id, i) => id !== scope[i])) {
      rebuild();
      void ensureLibraryIndexes();
    }
  });
  let needed = libraryIndexNeeded();
  useSettings.subscribe(() => {
    const now = libraryIndexNeeded();
    if (now && !needed) void ensureLibraryIndexes();
    needed = now;
  });
  rebuild();
  // After the start has settled: the first screen's own requests go first.
  setTimeout(() => void ensureLibraryIndexes(), 4000);
  // ROVE may stay open for days. Looked at once an hour; read only when older than six.
  setInterval(() => void ensureLibraryIndexes(), 60 * 60 * 1000);
}

/** For tests: forget everything. */
export function resetLibraryForTests() {
  indexes.clear();
  loaded.clear();
  written.clear();
  reads.clear();
  lookup = new Map();
  scope = [];
  useLibrary.setState({ version: 0, ready: false, info: {}, reading: {}, failed: {} });
}

/** For tests and for a read that did not come through `scanLibrary`: keep these entries as a server's index. */
export function setLibraryIndex(server: Pick<MediaServer, 'id'>, entries: LibraryEntry[], at = Date.now()) {
  keep(server.id, entries, at);
}
