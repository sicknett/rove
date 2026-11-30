// One full read of a server's movies and shows, shared by everything that needs it: finding the
// server's copy of a title (a source, the show behind an episode) and the library index behind
// the poster badge, "only my servers" and the server's artwork.

import type { LibraryEntry, MediaServer } from './types';

/** A read is good for this long for finding sources; the library index keeps its own, longer clock. */
const FRESH_MS = 10 * 60 * 1000;

const reads = new Map<string, { at: number; value: Promise<LibraryEntry[]> }>();
const listeners = new Set<(serverId: string, entries: LibraryEntry[]) => void>();

/**
 * The server's titles, read at most once per ten minutes unless `fresh` asks for a new read.
 * Every finished read is handed to the listeners (the library index keeps it).
 */
export function scanLibrary(s: MediaServer, read: (s: MediaServer) => Promise<LibraryEntry[]>, fresh = false): Promise<LibraryEntry[]> {
  const hit = reads.get(s.id);
  if (hit && !fresh && Date.now() - hit.at < FRESH_MS) return hit.value;
  const value = read(s).then((entries) => {
    for (const l of [...listeners]) l(s.id, entries);
    return entries;
  });
  reads.set(s.id, { at: Date.now(), value });
  value.catch(() => {
    if (reads.get(s.id)?.value === value) reads.delete(s.id);
  });
  return value;
}

export function onScan(fn: (serverId: string, entries: LibraryEntry[]) => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** After a server was signed in to again (another user sees other titles) or removed. */
export function forgetScan(serverId: string) {
  reads.delete(serverId);
}

export interface TitleIndex {
  /** `movie:tt…` / `series:tt…` → server item id */
  byImdb: Map<string, string>;
  /** server item id → IMDb id */
  byItem: Map<string, string>;
}

const indexes = new WeakMap<LibraryEntry[], TitleIndex>();

/** The read as two lookups by IMDb id, made once per read. */
export function titleIndex(entries: LibraryEntry[]): TitleIndex {
  let index = indexes.get(entries);
  if (!index) {
    index = { byImdb: new Map(), byItem: new Map() };
    for (const e of entries) {
      if (!e.imdb) continue;
      index.byImdb.set(`${e.type}:${e.imdb}`, e.item);
      index.byItem.set(e.item, e.imdb);
    }
    indexes.set(entries, index);
  }
  return index;
}
