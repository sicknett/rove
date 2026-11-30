// Media servers wired into the rest of ROVE: metadata for server-only items, server copies as
// sources next to addon sources, search, and playback reports back to the server.

import { parseId } from '../addons/ids';
import type { InstalledAddon, ManifestCatalog, Meta, MetaPreview, SourcedStream } from '../addons/types';
import { settingsNow } from '../state/settings';
import { rawAdapter, registerServerAdapter } from './adapters';
import { reExchange } from './embyConnect';
import { isAuthFailure, isUnreachable } from './http';
import { enabledServers, savedServer, serverById, useServers } from './store';
import { parseServerId, type MediaServer, type PlaybackReport, type ServerAdapter, type ServerItemPreview, type ServerKind } from './types';

export { registerServerAdapter };

/** The server as it is saved now: a caller may still hold it at an address it has since left. */
const latest = (s: MediaServer): MediaServer => savedServer(s.id) ?? s;

/**
 * One call to a server, with what every call needs around it: the address in use; when that
 * address does not answer, the next one that does (and the call once more there); and when an
 * Emby Connect server refuses its token, a new one exchanged for.
 */
async function around<T>(given: MediaServer, run: (s: MediaServer) => Promise<T>): Promise<T> {
  const s = latest(given);
  try {
    const result = await run(s);
    if (useServers.getState().status[s.id]?.auth === 'refused') useServers.getState().noteAuth(s.id, 'ok');
    return result;
  } catch (e) {
    if (isUnreachable(e)) {
      const moved = await useServers.getState().failover(s.id);
      if (moved) return run(moved);
    } else if (isAuthFailure(e) && savedServer(s.id)) {
      const again = await reExchange(s);
      if (again) {
        useServers.getState().update(s.id, again);
        return run(latest(s));
      }
      useServers.getState().noteAuth(s.id, 'refused');
    }
    throw e;
  }
}

const withoutProgress = <T extends ServerItemPreview>(items: T[]): T[] => items.map(({ progress: _progress, ...rest }) => rest as T);

/**
 * "Track only with my tracking service", per server. With it on, nothing of the server's own
 * watch state comes into ROVE (its resume points, the progress bars from them) and nothing ROVE
 * plays is told to the server (no playback reports, no watched marks).
 */
export const tracksOnly = (s: MediaServer): boolean => !!latest(s).trackOnly;

function wrap(a: ServerAdapter): ServerAdapter {
  /** A page of titles: without the server's progress on them when it is not wanted. */
  const titles = async (s: MediaServer, read: (s: MediaServer) => Promise<ServerItemPreview[]>) => {
    const items = await around(s, read);
    return tracksOnly(s) ? withoutProgress(items) : items;
  };
  return {
    kind: a.kind,
    libraries: (s) => around(s, (x) => a.libraries(x)),
    items: (s, libraryId, offset, limit) => titles(s, (x) => a.items(x, libraryId, offset, limit)),
    recentlyAdded: (s, limit) => titles(s, (x) => a.recentlyAdded(x, limit)),
    resume: (s, limit) => (tracksOnly(s) ? Promise.resolve([]) : around(s, (x) => a.resume(x, limit))),
    search: (s, query, limit) => titles(s, (x) => a.search(x, query, limit)),
    lists: (s) => around(s, (x) => a.lists(x)),
    async listItems(s, list, offset, limit) {
      const page = await around(s, (x) => a.listItems(x, list, offset, limit));
      return tracksOnly(s) ? { ...page, items: withoutProgress(page.items) } : page;
    },
    meta: (s, itemId) => around(s, (x) => a.meta(x, itemId)),
    findByImdb: (s, imdbId, type, season, episode) => around(s, (x) => a.findByImdb(x, imdbId, type, season, episode)),
    streams: (s, itemId) => around(s, (x) => a.streams(x, itemId)),
    report: (s, itemId, what, positionS, durationS) => (tracksOnly(s) ? Promise.resolve() : around(s, (x) => a.report(x, itemId, what, positionS, durationS))),
    setWatched: (s, itemId, watched) => (tracksOnly(s) ? Promise.resolve() : around(s, (x) => a.setWatched(x, itemId, watched))),
    scan: (s) => around(s, (x) => a.scan(x)),
    art: (s, entry) => a.art(latest(s), entry),
    ping: (s, url, timeoutMs) => a.ping(s, url, timeoutMs),
  };
}

const wrapped = new Map<ServerAdapter, ServerAdapter>();

/** The way to talk to a server of this kind. Every caller outside this folder comes through here. */
export function serverAdapter(kind: ServerKind): ServerAdapter {
  const raw = rawAdapter(kind);
  let a = wrapped.get(raw);
  if (!a) wrapped.set(raw, (a = wrap(raw)));
  return a;
}

/**
 * Servers look like addons to the rest of ROVE: rows for Home (continue, recently added, each
 * library), a search catalog, and sources for the picker. The server's own Continue row is left
 * out when ROVE is not to take its watch state, and the search catalog when media servers are
 * not to be searched.
 */
export function serverAsAddon(s: MediaServer, opts: { search?: boolean } = {}): InstalledAddon {
  const search = opts.search ?? settingsNow().servers.search;
  const catalogs: ManifestCatalog[] = [
    ...(s.trackOnly ? [] : [{ type: 'movie', id: 'resume', name: `Continue on ${s.name}` }]),
    { type: 'movie', id: 'recent', name: `Recently added on ${s.name}` },
    ...(s.libraries ?? []).map((l) => ({ type: l.type === 'series' ? 'series' : 'movie', id: `lib_${l.id}`, name: `${l.name} · ${s.name}` })),
    ...(search ? [{ type: 'movie', id: 'search', name: s.name, showInHome: false, extra: [{ name: 'search', isRequired: true }] }] : []),
  ];
  return {
    url: `server:${s.id}`,
    enabled: s.enabled,
    addedAt: s.addedAt,
    manifest: { id: `server:${s.id}`, name: s.name, version: '', types: ['movie', 'series'], resources: ['catalog', 'stream'], catalogs },
  };
}

export const isServerAddon = (a: { url: string }) => a.url.startsWith('server:');

const PAGE = 50;

/** A server "catalog" page: `resume`, `recent`, `lib_<id>` or `search`. */
export async function serverCatalog(addon: InstalledAddon, catalogId: string, extra: Record<string, string | number | undefined>): Promise<MetaPreview[]> {
  const server = serverById(addon.url.slice('server:'.length));
  if (!server) return [];
  const a = serverAdapter(server.kind);
  const skip = Number(extra.skip) || 0;
  if (catalogId === 'search') return extra.search ? a.search(server, String(extra.search), PAGE) : [];
  if (catalogId === 'resume') return skip ? [] : a.resume(server, 40);
  if (catalogId === 'recent') return skip ? [] : a.recentlyAdded(server, 40);
  if (catalogId.startsWith('lib_')) return a.items(server, catalogId.slice(4), skip, PAGE);
  return [];
}

export function isServerStream(s: { addonId: string }) {
  return s.addonId.startsWith('server:');
}

export async function serverMeta(id: string): Promise<Meta | null> {
  const ref = parseServerId(id);
  const server = ref && serverById(ref.serverId);
  if (!ref || !server) return null;
  return serverAdapter(server.kind).meta(server, ref.itemId).catch(() => null);
}

/** Servers that could have this video: the one it came from, or every server for IMDb ids. */
export function serversFor(videoId: string): MediaServer[] {
  const ref = parseServerId(videoId);
  if (ref) return enabledServers().filter((s) => s.id === ref.serverId);
  return /^tt\d+/.test(videoId) ? enabledServers() : [];
}

/** Direct-play sources from one server for a video (a `srv:` id, or an IMDb title/episode). */
export async function serverStreams(server: MediaServer, type: 'movie' | 'series', videoId: string): Promise<SourcedStream[]> {
  const adapter = serverAdapter(server.kind);
  let itemId: string | null;
  const ref = parseServerId(videoId);
  if (ref) itemId = ref.itemId;
  else {
    const p = parseId(videoId);
    itemId = await adapter.findByImdb(server, p.base, type, p.season, p.episode);
  }
  if (!itemId) return [];
  const streams = await adapter.streams(server, itemId);
  // The name as it is now: the play links were made at the address in use now, too.
  const name = latest(server).name;
  return streams.map((s, rank) => ({
    ...s,
    addonId: `server:${server.id}`,
    addonName: name,
    rank,
    behaviorHints: { ...s.behaviorHints, serverId: server.id, serverItemId: itemId },
  }));
}

export async function searchServers(query: string, limit = 30): Promise<ServerItemPreview[]> {
  if (!settingsNow().servers.search) return [];
  const results = await Promise.all(enabledServers().map((s) => serverAdapter(s.kind).search(s, query, limit).catch(() => [] as ServerItemPreview[])));
  return results.flat();
}

/**
 * Whether ROVE takes this server's own watched marks and resume points, and tells it what was
 * played. False for a server set to "track only with my tracking service", and for one that is
 * gone. Anything that would copy a server's watch state into ROVE's history asks here first.
 */
export function serverSyncsWatchState(serverId: string): boolean {
  const s = savedServer(serverId);
  return !!s && !s.trackOnly;
}

/** Tells the server about playback of one of its items (resume point, watched). */
export async function reportToServer(stream: SourcedStream, what: PlaybackReport, positionS: number, durationS: number) {
  const serverId = stream.behaviorHints?.serverId as string | undefined;
  const itemId = stream.behaviorHints?.serverItemId as string | undefined;
  const server = serverId ? savedServer(serverId) : undefined;
  if (!server || !itemId || server.trackOnly) return;
  await serverAdapter(server.kind).report(server, itemId, what, positionS, durationS).catch((e) => console.warn('server report failed', e instanceof Error ? e.message : 'unknown error'));
}

export function serverName(id: string) {
  return serverById(id)?.name ?? 'Server';
}
