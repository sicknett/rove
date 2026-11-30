// A ROVE backup: everything needed to set up another PC the same way. Addons, profiles and each
// profile's settings, home layout, collections and track choices; API keys only when asked for
// (the file is then as sensitive as the keys): tracker sign-ins, media servers, TMDB key. Addon
// links are always in it, and a link can carry its addon's configuration (keys included), so no
// backup is free of secrets. Watch history is not included: the tracker carries it between devices.
// A backup saved to a file also holds each profile's lists kept on this PC (watchlist, favourites,
// shows stopped) and, with the keys, the subtitle sources' keys and sign-ins. A setup shared with
// a code never does (share.ts builds its own from the parts ticked).

import { docs, freezeWrites, secrets } from './native';
import { useProfiles, type Profile } from '../state/profiles';
import type { InstalledAddon } from '../addons/types';

const FORMAT = 'rove-backup';

const PER_PROFILE = ['settings', 'home', 'collections', 'tracks', 'searches'] as const;

export interface Backup {
  format: typeof FORMAT;
  version: 1;
  createdAt: string;
  addons: Pick<InstalledAddon, 'url' | 'enabled' | 'disabledResources' | 'manifest' | 'addedAt'>[];
  profiles: { profiles: Profile[]; autoOpenLast?: boolean };
  perProfile: Record<string, Partial<Record<(typeof PER_PROFILE)[number], unknown>> & { pmdbKey?: string; tracker?: unknown; lists?: ProfileLists }>;
  /** The whole keys document: TMDB key, MDBList key, the AI assistant's provider and key. */
  keys?: { tmdbApiKey?: string | null; mdblistApiKey?: string | null; ai?: unknown };
  servers?: unknown;
  /** The subtitle sources' keys and sign-ins (player/subtitles/accounts.ts). Only with the keys, only in a file. */
  subtitleSources?: unknown;
  /** On a setup shared with a code (see share.ts): the name of the profile that shared it. */
  sharedBy?: string;
}

/** A profile's own lists from its history document: everything there but the history itself. */
export interface ProfileLists {
  library?: Record<string, unknown>;
  favourites?: Record<string, unknown>;
  dropped?: Record<string, unknown>;
}
const LIST_FIELDS = ['library', 'favourites', 'dropped'] as const;

/** `forFile`: a backup saved by the person, which carries their own lists too (see the top). */
export async function makeBackup(includeKeys: boolean, forFile = false): Promise<Backup> {
  const addonsDoc = await secrets.read<{ addons: InstalledAddon[] }>('addons');
  const profilesDoc = (await docs.read<{ profiles: Profile[]; autoOpenLast?: boolean }>('profiles')) ?? { profiles: useProfiles.getState().profiles };
  const perProfile: Backup['perProfile'] = {};
  for (const p of profilesDoc.profiles) {
    const entry: Backup['perProfile'][string] = {};
    for (const name of PER_PROFILE) {
      const v = await docs.read(`${name}-${p.id}`).catch(() => null);
      if (v !== null) entry[name] = v;
    }
    if (includeKeys) {
      const tracker = await secrets.read(`tracker-${p.id}`).catch(() => null);
      if (tracker) entry.tracker = tracker;
      const k = await secrets.read<{ apiKey?: string }>(`pmdb-${p.id}`).catch(() => null);
      if (k?.apiKey) entry.pmdbKey = k.apiKey;
    }
    if (forFile) {
      const h = await docs.read<Record<string, unknown>>(`history-${p.id}`).catch(() => null);
      const lists: ProfileLists = {};
      for (const f of LIST_FIELDS) {
        const v = h?.[f];
        if (v && typeof v === 'object' && Object.keys(v).length) lists[f] = v as Record<string, unknown>;
      }
      if (Object.keys(lists).length) entry.lists = lists;
    }
    perProfile[p.id] = entry;
  }
  const backup: Backup = {
    format: FORMAT,
    version: 1,
    createdAt: new Date().toISOString(),
    addons: (addonsDoc?.addons ?? []).map(({ url, enabled, disabledResources, manifest, addedAt }) => ({ url, enabled, disabledResources, manifest, addedAt })),
    profiles: { profiles: profilesDoc.profiles, autoOpenLast: profilesDoc.autoOpenLast },
    perProfile,
  };
  if (includeKeys) {
    const keys = await secrets.read<{ tmdbApiKey?: string | null; mdblistApiKey?: string | null; ai?: unknown }>('keys').catch(() => null);
    backup.keys = { tmdbApiKey: keys?.tmdbApiKey ?? null, mdblistApiKey: keys?.mdblistApiKey ?? null, ai: keys?.ai ?? null };
    const servers = await secrets.read('servers').catch(() => null);
    if (servers) backup.servers = servers;
    if (forFile) {
      const subs = await secrets.read('subtitle-sources').catch(() => null);
      if (subs) backup.subtitleSources = subs;
    }
  }
  return backup;
}

type SaveWindow = Window & { showSaveFilePicker?: (o: unknown) => Promise<{ createWritable: () => Promise<{ write: (d: string) => Promise<void>; close: () => Promise<void> }> }> };

/** Asks where to save, then writes the file. False when the user cancelled. */
export async function saveBackup(includeKeys: boolean): Promise<boolean> {
  return saveTextFile(JSON.stringify(await makeBackup(includeKeys, true), null, 2), `ROVE backup ${new Date().toISOString().slice(0, 10)}.json`, 'ROVE backup');
}

/** Asks where to save a .json file under a suggested name, then writes it. False when the user cancelled. */
export async function saveTextFile(data: string, name: string, description: string): Promise<boolean> {
  const w = window as SaveWindow;
  if (w.showSaveFilePicker) {
    try {
      const handle = await w.showSaveFilePicker({ suggestedName: name, types: [{ description, accept: { 'application/json': ['.json'] } }] });
      const stream = await handle.createWritable();
      await stream.write(data);
      await stream.close();
      return true;
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') return false;
      throw e;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
  return true;
}

export interface RestoreSummary {
  addons: number;
  profiles: number;
  keys: boolean;
}

export function readBackup(text: string): Backup {
  const b = JSON.parse(text) as Backup;
  // A file with the ticked parts of a setup (share.ts) is not a backup: restoring one would put a part in the place of everything.
  if ((b as { format?: unknown } | null)?.format === 'rove-share') throw new Error('This file holds part of a setup, not a backup. Open it under Share your setup → Use a code → From a file.');
  if (b?.format !== FORMAT || b.version !== 1 || !Array.isArray(b.addons) || !b.profiles?.profiles) throw new Error('This is not a ROVE backup.');
  return b;
}

/** Replaces this PC's setup with the backup's. Watch history on this PC is kept. */
export async function restoreBackup(b: Backup): Promise<RestoreSummary> {
  // Anything still waiting to save goes first, so it cannot land on top of the restore.
  const { flushAll } = await import('../state/flushAll');
  await flushAll();
  await secrets.write('addons', { version: 1, addons: b.addons });
  await docs.write('profiles', { profiles: b.profiles.profiles, lastActiveId: b.profiles.profiles[0]?.id, autoOpenLast: b.profiles.autoOpenLast ?? true });
  for (const [id, entry] of Object.entries(b.perProfile ?? {})) {
    for (const name of PER_PROFILE) if (entry[name] !== undefined) await docs.write(`${name}-${id}`, entry[name]);
    if (entry.tracker) await secrets.write(`tracker-${id}`, entry.tracker);
    else if (entry.pmdbKey) await secrets.write(`pmdb-${id}`, { apiKey: entry.pmdbKey });
    if (entry.lists) await mergeLists(id, entry.lists);
  }
  // Every key the backup holds goes back; one it does not hold is left as it is on this PC.
  if (b.keys && (b.keys.tmdbApiKey || b.keys.mdblistApiKey || b.keys.ai)) {
    const here = await secrets.read<Record<string, unknown>>('keys').catch(() => null);
    await secrets.write('keys', {
      ...(here ?? {}),
      ...(b.keys.tmdbApiKey ? { tmdbApiKey: b.keys.tmdbApiKey } : {}),
      ...(b.keys.mdblistApiKey ? { mdblistApiKey: b.keys.mdblistApiKey } : {}),
      ...(b.keys.ai ? { ai: b.keys.ai } : {}),
    });
  }
  if (b.servers) await secrets.write('servers', b.servers);
  if (b.subtitleSources) await secrets.write('subtitle-sources', b.subtitleSources);
  await docs.write('onboarded', true);
  // The page reloads next; nothing from the old setup may save over the restored files.
  freezeWrites();
  return { addons: b.addons.length, profiles: b.profiles.profiles.length, keys: !!b.keys };
}

/**
 * Adds a backup's lists to the profile's history document on this PC. Nothing here is removed:
 * what the backup has is added beside it, and an entry both have keeps this PC's. The history
 * itself (progress, watched marks, what waits to go to the tracker) is not touched.
 */
async function mergeLists(profileId: string, lists: ProfileLists) {
  const name = `history-${profileId}`;
  const here = (await docs.read<Record<string, unknown>>(name).catch(() => null)) ?? {};
  const merged: Record<string, unknown> = { version: 1, ...here };
  for (const f of LIST_FIELDS) {
    const theirs = lists[f];
    if (!theirs || typeof theirs !== 'object') continue;
    const ours = here[f] && typeof here[f] === 'object' ? (here[f] as Record<string, unknown>) : {};
    merged[f] = { ...theirs, ...ours };
  }
  await docs.write(name, merged);
}
