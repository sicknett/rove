// A row on Home per media server: its libraries and its collections and playlists as tiles, in
// the server's order.
//
// The row is a collection (state/collections) that ROVE keeps for the server: each tile is a
// folder whose one source is a library (read through the server's catalogs, as its own rows are)
// or one of the server's lists. That makes it a Home row like any other: the editor moves, hides
// and renames it, and a tile opens the way every folder does. ROVE rewrites the tiles when the
// server's libraries or lists change; a cover or a shape chosen for a tile in the folder editor
// is kept.
//
// Collections are kept per profile and in a plain file, so two things follow. A tile's cover is
// only ever an address without a token in it: Jellyfin and Emby pictures are; Plex pictures are
// not, so Plex tiles show their name on a plain tile. And the row is put into a profile once: a
// profile that deletes it does not get it back until the switch is turned off and on again.

import { docs } from '../lib/native';
import { useCollections, type Collection, type CollectionFolder } from '../state/collections';
import { profileDoc, useProfiles } from '../state/profiles';
import { serverAdapter } from './index';
import { savedServer, serverById, useServers } from './store';
import type { MediaServer, ServerList } from './types';

const PREFIX = 'server_';

/** The id of the collection that is a server's row. */
export const serverRowId = (serverId: string) => `${PREFIX}${serverId}`;
/** The key of that row in Home's layout. */
export const serverRowKey = (serverId: string) => `collection_${serverRowId(serverId)}`;

/** A picture's address, only when nothing in it signs anyone in. */
export function tokenless(url: string | undefined, server: Pick<MediaServer, 'token'>): string | undefined {
  if (!url) return undefined;
  if (server.token && url.includes(server.token)) return undefined;
  return /[?&](x-plex-token|api_key|apikey|token|access_token)=/i.test(url) ? undefined : url;
}

/** What a tile keeps when ROVE rewrites the row: what the person may have set in the folder editor. */
function kept(had: CollectionFolder | undefined): Partial<CollectionFolder> {
  if (!had) return {};
  const out: Partial<CollectionFolder> = {};
  if (had.tileShape) out.tileShape = had.tileShape;
  if (had.hideTitle !== undefined) out.hideTitle = had.hideTitle;
  if (had.coverEmoji) out.coverEmoji = had.coverEmoji;
  return out;
}

/** The row for a server: a tile per library, then per collection and playlist, in the server's order. */
export function serverRow(server: MediaServer, lists: ServerList[], had?: Collection): Collection {
  const before = new Map((had?.folders ?? []).map((f) => [f.id, f]));
  const folders: CollectionFolder[] = [];
  for (const l of server.libraries ?? []) {
    const id = `lib_${l.id}`;
    folders.push({
      id,
      title: l.name,
      tileShape: 'landscape',
      coverImageUrl: tokenless(l.image, server) ?? null,
      ...kept(before.get(id)),
      sources: [{ provider: 'addon', addonId: `server:${server.id}`, type: l.type === 'series' ? 'series' : 'movie', catalogId: `lib_${l.id}`, title: l.name }],
    });
  }
  for (const l of lists) {
    const id = `${l.kind}_${l.id}`;
    folders.push({
      id,
      title: l.name,
      tileShape: 'landscape',
      coverImageUrl: tokenless(l.poster, server) ?? null,
      ...kept(before.get(id)),
      sources: [{ provider: 'server', serverId: server.id, serverListId: l.id, serverListKind: l.kind, title: l.name }],
    });
  }
  return { id: serverRowId(server.id), title: had?.title ?? server.name, pinToTop: had?.pinToTop ?? true, viewMode: had?.viewMode ?? 'TABBED_GRID', folders };
}

const sameRow = (a: Collection, b: Collection) => JSON.stringify(a) === JSON.stringify(b);

/** Whether the open profile has the server's row right now. */
export function hasServerRow(serverId: string): boolean {
  return useCollections.getState().saved.some((c) => c.id === serverRowId(serverId));
}

/** `hasServerRow` for a component. */
export function useHasServerRow(serverId: string): boolean {
  return useCollections((s) => s.saved.some((c) => c.id === serverRowId(serverId)));
}

/**
 * Writes the server's row into the open profile's collections: new when it is not there, else
 * its tiles brought in line with the server. The server's lists are asked for; when that fails
 * the libraries alone make the row (or, for a row that exists, its list tiles stay as they are).
 */
export async function writeServerRow(serverId: string): Promise<boolean> {
  const server = serverById(serverId);
  const store = useCollections.getState();
  if (!server || !store.loaded) return false;
  const profile = profileDoc('collections');
  const lists = await serverAdapter(server.kind)
    .lists(server)
    .catch(() => null);
  // Another profile was opened while the server answered: this row is not for that one.
  if (profileDoc('collections') !== profile) return false;
  const now = serverById(serverId);
  if (!now) return false;
  const had = useCollections.getState().saved.find((c) => c.id === serverRowId(serverId));
  const row = serverRow(now, lists ?? [], had);
  if (!lists && had) {
    // Only the libraries are known this time: the tiles for lists stay.
    const fromLists = had.folders.filter((f) => !f.id.startsWith('lib_'));
    row.folders = [...row.folders, ...fromLists];
  }
  if (!row.folders.length) return false;
  if (!had || !sameRow(had, row)) useCollections.getState().merge([row]);
  return true;
}

/** Takes the server's row out of the open profile's collections. Returns it, for putting it back. */
export function removeServerRow(serverId: string): Collection | undefined {
  const had = useCollections.getState().saved.find((c) => c.id === serverRowId(serverId));
  if (had) useCollections.getState().remove(had.id);
  return had;
}

/**
 * The switch in Settings: on puts the row into the open profile now (other profiles that use the
 * server get it the next time they are opened), off takes it out everywhere, each profile when
 * it is next opened.
 */
export async function setServerRow(serverId: string, on: boolean): Promise<boolean> {
  const servers = useServers.getState();
  const profile = useProfiles.getState().activeId;
  if (!on) {
    servers.update(serverId, { homeRow: false, homeRowIn: [] });
    removeServerRow(serverId);
    return true;
  }
  servers.update(serverId, { homeRow: true, homeRowIn: profile ? [profile] : [] });
  return writeServerRow(serverId);
}

const seededProfiles = new Set<string>();

/** Whether a profile's default collections are in (App seeds them right after the profile loads). */
async function seeded(profile: string): Promise<boolean> {
  if (seededProfiles.has(profile)) return true;
  for (let i = 0; i < 15; i++) {
    if (profileDoc('collections') !== profile) return false;
    if (await docs.read<boolean>(profileDoc('collections-seeded')).catch(() => null)) return seededProfiles.add(profile), true;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return false;
}

let reconciling: Promise<void> | null = null;
let again = false;

async function reconcile() {
  const profile = profileDoc('collections');
  const profileId = useProfiles.getState().activeId;
  if (!profileId || !useCollections.getState().loaded || !useServers.getState().loaded) return;
  // A profile's first start fills its collections only while it has none: wait for that.
  if (!(await seeded(profile))) return;
  for (const c of useCollections.getState().saved.filter((x) => x.id.startsWith(PREFIX))) {
    const id = c.id.slice(PREFIX.length);
    const mine = serverById(id);
    if (mine?.homeRow && mine.enabled) continue;
    useCollections.getState().remove(c.id);
    // Taken out by ROVE (the server is off, or not this profile's), not by the person: it
    // comes back when the server does.
    const saved = savedServer(id);
    if (saved?.homeRow && saved.homeRowIn?.includes(profileId)) useServers.getState().update(id, { homeRowIn: saved.homeRowIn.filter((p) => p !== profileId) });
  }
  for (const server of useServers.getState().servers.filter((s) => s.homeRow && s.enabled && s.token)) {
    if (profileDoc('collections') !== profile) return;
    const hadIt = (server.homeRowIn ?? []).includes(profileId);
    if (!hasServerRow(server.id) && hadIt) continue;
    const written = await writeServerRow(server.id);
    const now = savedServer(server.id);
    if (written && now && !hadIt) useServers.getState().update(server.id, { homeRowIn: [...(now.homeRowIn ?? []), profileId] });
  }
}

/**
 * Brings the open profile's server rows in line with the servers: rows whose server is gone,
 * switched off, not for this profile or no longer wants one are taken out; servers that want a
 * row get it in a profile that has not had it yet; rows that exist get the server's current
 * tiles. A row the profile deleted itself stays deleted.
 */
export function reconcileServerRows(): Promise<void> {
  if (reconciling) {
    // Something changed while the rows were being gone through: once more when that is done.
    again = true;
    return reconciling;
  }
  reconciling = reconcile()
    .catch((e) => console.warn('server rows could not be brought up to date', e instanceof Error ? e.message : ''))
    .finally(() => {
      reconciling = null;
      if (again) {
        again = false;
        void reconcileServerRows();
      }
    });
  return reconciling;
}

let started = false;

/** Starts keeping the rows in line. Once, when the servers have loaded (store.ts). */
export function startServerRows() {
  if (started) return;
  started = true;
  let profile = '';
  // A profile's collections have loaded.
  useCollections.subscribe((now) => {
    if (!now.loaded || profileDoc('collections') === profile) return;
    profile = profileDoc('collections');
    void reconcileServerRows();
  });
  // A server's libraries, name, address or switch changed: its tiles follow.
  const face = (s: MediaServer) => JSON.stringify([s.name, s.url, s.enabled, !!s.homeRow, s.libraries ?? [], s.profiles ?? []]);
  useServers.subscribe((now, before) => {
    if (now.servers === before.servers) return;
    const was = new Map(before.servers.map((s) => [s.id, face(s)]));
    const gone = before.servers.some((s) => !now.servers.some((x) => x.id === s.id));
    if (gone || now.servers.some((s) => (s.homeRow || hasServerRow(s.id)) && was.get(s.id) !== face(s))) void reconcileServerRows();
  });
  if (useCollections.getState().loaded) {
    profile = profileDoc('collections');
    void reconcileServerRows();
  }
}
