// Sharing a setup: one ROVE makes a code, a friend types it into theirs and gets the parts of the
// setup the sender ticked, down to the single addon, collection, list, key and server: addons,
// collections and lists, Home layout, groups of settings, profiles, and, only when asked for, API
// keys and media servers (with or without the sign-ins to them). Tracker sign-ins never travel.
// The same parts can be saved as a file instead and sent by any other means. What the friend does
// with them (add them, or replace their own) is in shareApply.ts.
//
// With a code, what travels is sealed on this PC (shareSeal.ts) and kept for a few days by a
// public PrivateBin service: a pastebin whose whole purpose is holding text it cannot read. The
// service sees ciphertext, a size and an IP address. The key is only in the code (shareCode.ts),
// so whoever has the code can read the copy, and nobody else can. A file is not sealed.
//
// A code can only ever make ROVE talk to the services listed here: it names one by a single
// character, and the copy's id is rebuilt from the code's bytes as 16 hex digits.

import { makeBackup, readBackup, saveTextFile, type Backup } from './backup';
import { nativeFetch } from './native';
import { formatShareCode, KEY_BYTES, parseShareCode, ShareCodeError } from './shareCode';
import { randomBytes, seal, SealError, unseal, type Sealed } from './shareSeal';
import { folderSources, parseCollections, type Collection, type CollectionSource, type ListRow } from '../state/collections';
import { CONTINUE_KEY, FOR_YOU_KEY, isSmartKey } from '../state/homeLayout';
import { MAX_PROFILES, useProfiles, type Profile } from '../state/profiles';

export interface ShareHost {
  /** The character that names it in a code. Never reuse one: codes already given out point at it. */
  letter: string;
  /** How the interface names it. */
  name: string;
  /** Where its PrivateBin answers. */
  url: string;
  /** How long a copy is kept: the service's own name for the period, and its length. */
  keep: { id: string; seconds: number };
  /** The same for a copy with sign-ins and keys in it, which should not lie around. */
  keepWithKeys: { id: string; seconds: number };
  /** The largest ciphertext (base 64 characters) sent to it, under what it was seen to accept. */
  maxCipherChars: number;
}

const DAY = 86_400;

/**
 * In the order they are tried. Both were checked with made-up data in November 2026:
 * paste.unredacted.org refuses more than 10 MiB and offers a day or a week; privatebin.net, the
 * PrivateBin project's own service, took 2 MB and refused 4 MB, and offers three days at most.
 * A service asked for a period it does not offer uses its own default, so the time a code
 * really has left is read back from the service, never assumed.
 */
export const SHARE_HOSTS: ShareHost[] = [
  { letter: 'A', name: 'paste.unredacted.org', url: 'https://paste.unredacted.org/', keep: { id: '1week', seconds: 7 * DAY }, keepWithKeys: { id: '1day', seconds: DAY }, maxCipherChars: 8_000_000 },
  { letter: 'B', name: 'privatebin.net', url: 'https://privatebin.net/', keep: { id: '3day', seconds: 3 * DAY }, keepWithKeys: { id: '1day', seconds: DAY }, maxCipherChars: 1_900_000 },
];

/** An answer from a service larger than this is not read, let alone decrypted. */
export const MAX_ANSWER_CHARS = 12 * 1024 * 1024;
/** A setup that unpacks to more than this is refused. Real ones are a few megabytes. */
export const MAX_SETUP_BYTES = 48 * 1024 * 1024;

export type ShareProblem = 'network' | 'refused' | 'gone' | 'too-large' | 'newer' | 'not-a-setup' | 'nothing' | 'unreadable';

/** Sharing or using a code failed, with a sentence for the user. */
export class ShareError extends Error {
  constructor(readonly problem: ShareProblem, message: string) {
    super(message);
    this.name = 'ShareError';
  }
}

/** A sentence for whatever went wrong while making or using a code. */
export function shareMessage(e: unknown): string {
  if (e instanceof ShareError || e instanceof ShareCodeError || e instanceof SealError) return e.message;
  return 'Something went wrong. Nothing on this PC was changed.';
}

// ---------- What is shared ----------

/**
 * The parts of a setup a code can hold, in the order the interface lists them. Collections, Home
 * layout and settings are kept per profile; `profiles` is the profiles themselves (name, colour,
 * picture), which decides whether the friend can take them as profiles of their own.
 */
export type SharePart = 'addons' | 'collections' | 'home' | 'settings' | 'profiles' | 'keys' | 'servers';
export const SHARE_PARTS: SharePart[] = ['addons', 'collections', 'home', 'settings', 'profiles', 'keys', 'servers'];

/**
 * Settings travel in groups, so a friend can have the subtitle look without the playback rules.
 * Each group is whole sections of a profile's settings (state/settings.ts).
 */
export type SettingsGroup = 'playback' | 'subtitles' | 'sources' | 'appearance';
export const SETTINGS_GROUPS: SettingsGroup[] = ['playback', 'subtitles', 'sources', 'appearance'];
export const GROUP_SECTIONS: Record<SettingsGroup, string[]> = { playback: ['playback', 'audio'], subtitles: ['languages', 'subtitleStyle'], sources: ['sources', 'servers'], appearance: ['appearance'] };

/** The API keys every profile shares (state/keys.ts). */
export type KeyName = 'tmdb' | 'mdblist' | 'ai';
export const KEY_NAMES: KeyName[] = ['tmdb', 'mdblist', 'ai'];
const KEY_FIELDS: Record<KeyName, 'tmdbApiKey' | 'mdblistApiKey' | 'ai'> = { tmdb: 'tmdbApiKey', mdblist: 'mdblistApiKey', ai: 'ai' };
export const KEY_LABELS: Record<KeyName, string> = { tmdb: 'TMDB key', mdblist: 'MDBList key', ai: 'AI assistant key' };

/** All of something, or the ones named. An empty list is none of it. */
export type Some = 'all' | string[];
const takes = (some: Some, id: string) => some === 'all' || some.includes(id);
const any = (some: Some) => some === 'all' || some.length > 0;

/**
 * What the sender ticked, down to the single addon, collection, list, server and key. Tracker
 * sign-ins (Trakt, Simkl, MDBList, PublicMetaDB) are not here because they are never shared: a
 * friend signed in as the sender would write what they watch into the sender's history.
 */
export interface ShareChoice {
  /** By manifest id. */
  addons: Some;
  /** Collections and lists, by their Home row key (`collection_<id>`, `list_<id>`). */
  collections: Some;
  /** The Home layout: the rows of what is shared, and ROVE's own rows, in their order. */
  home: boolean;
  settings: SettingsGroup[];
  /** The profiles that travel as profiles, by id. None: only the open profile's things are shared, without the profile. */
  profiles: string[];
  keys: KeyName[];
  /** Media servers, by id. */
  servers: Some;
  /** With the sign-ins to those servers. Without, a server arrives as its name and address, and the friend signs in. */
  serverSignIns: boolean;
}

/** A media server as a code may carry it (servers/types.ts has the full form). An empty token is a server without its sign-in. */
export interface SharedServer {
  id: string;
  kind: string;
  name: string;
  url: string;
  token: string;
  userId?: string;
  machineId?: string;
  localUrl?: string;
  remoteUrl?: string;
  enabled?: boolean;
  [more: string]: unknown;
}

/** What a code carries, once it has been read and checked. */
export interface SharedSetup {
  /** The parts that are really inside: named by the code, and not empty. */
  parts: SharePart[];
  createdAt: string;
  /** The name of the profile that shared it. */
  sharedBy?: string;
  /** The profile it was shared from, when that profile's things are inside. */
  from?: string;
  addons: Backup['addons'];
  /** The profiles whose things are inside. Offered as profiles only when `parts` has `profiles`. */
  profiles: { profiles: Profile[]; autoOpenLast?: boolean };
  perProfile: Backup['perProfile'];
  keys?: Backup['keys'];
  servers?: { version: 1; servers: SharedServer[] };
  /** The names of the addons the collections inside are read from and that did not come along. */
  needs?: { addons: { id: string; name: string }[] };
}

/**
 * A code that holds every part is a backup, exactly as ROVE 0.3.1 shared it, so 0.3.1 can still
 * use it. A code that holds only some parts says so under its own name, which 0.3.1 does not
 * know: it answers "made by a newer ROVE" instead of replacing a whole setup with a part of one.
 */
const PARTIAL_FORMAT = 'rove-share';

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** How many of something a profile's document holds, read the way the app reads it. */
export function readCollectionsDoc(doc: unknown): { collections: Collection[]; lists: ListRow[] } {
  let collections: Collection[] = [];
  try {
    collections = parseCollections(doc);
  } catch {
    /* not collections at all */
  }
  const raw = isObject(doc) && Array.isArray(doc.lists) ? doc.lists : [];
  const lists = raw.filter((l): l is ListRow => isObject(l) && typeof l.id === 'string' && typeof l.title === 'string' && isObject(l.source));
  return { collections, lists };
}

const providerOf = (s: CollectionSource) => (s.provider ?? 'addon').toLowerCase();
/** A Trakt source that is read from whichever account is signed in: its watchlist, or one of its own lists. */
export const isOwnTraktSource = (s: CollectionSource) => providerOf(s) === 'trakt' && !(Number(s.traktListId) > 0) && (s.traktUser && s.traktSlug ? s.traktUser === 'me' : s.traktKind === 'watchlist');
/** The same for MDBList: the watchlist of whoever the key belongs to. */
export const isOwnMdblistSource = (s: CollectionSource) => providerOf(s) === 'mdblist' && !(Number(s.mdblistId) > 0) && !(s.mdblistUser && s.mdblistSlug) && s.mdblistKind === 'watchlist';

/** Every source of a profile's collections and lists, with the collection or list it belongs to. */
export function sourcesIn(doc: { collections: Collection[]; lists: ListRow[] }): { item: object; source: CollectionSource }[] {
  const out: { item: object; source: CollectionSource }[] = [];
  for (const c of doc.collections) for (const f of c.folders) for (const source of folderSources(f)) out.push({ item: c, source });
  for (const l of doc.lists) out.push({ item: l, source: l.source });
  return out;
}

/** What a profile's collections and lists are read from: how many of them need each thing. */
export interface SourceUse {
  /** Collections and lists with a catalog from an addon, and those addons. */
  addon: number;
  addons: { id: string; name: string }[];
  tmdb: number;
  /** MDBList lists: they need an MDBList key. */
  mdblist: number;
  /** A watchlist, or an account's own lists: read from whoever is signed in. */
  own: number;
  /** Lists from a media server. */
  server: number;
}

function sourceUse(doc: { collections: Collection[]; lists: ListRow[] }, addonName: (id: string) => string): SourceUse {
  const sets = { addon: new Set<object>(), tmdb: new Set<object>(), mdblist: new Set<object>(), own: new Set<object>(), server: new Set<object>() };
  const addons = new Map<string, string>();
  for (const { item, source } of sourcesIn(doc)) {
    const provider = providerOf(source);
    if (provider === 'addon' && source.addonId?.startsWith('server:')) sets.server.add(item);
    else if (provider === 'addon') {
      sets.addon.add(item);
      if (source.addonId) addons.set(source.addonId, addonName(source.addonId));
    } else if (provider === 'tmdb') sets.tmdb.add(item);
    else if (provider === 'server') sets.server.add(item);
    else if (isOwnTraktSource(source) || isOwnMdblistSource(source)) sets.own.add(item);
    else if (provider === 'mdblist') sets.mdblist.add(item);
  }
  return { addon: sets.addon.size, addons: [...addons].map(([id, name]) => ({ id, name })), tmdb: sets.tmdb.size, mdblist: sets.mdblist.size, own: sets.own.size, server: sets.server.size };
}

const TRACKER_NAMES: Record<string, string> = { trakt: 'Trakt', simkl: 'Simkl', mdblist: 'MDBList', pmdb: 'PublicMetaDB' };
/** The tracker a saved sign-in is for, in words. */
export function signInName(tracker: unknown, pmdbKey?: unknown): string | null {
  if (isObject(tracker) && typeof tracker.provider === 'string') return TRACKER_NAMES[tracker.provider] ?? 'Tracker';
  return pmdbKey ? TRACKER_NAMES.pmdb : null;
}

/** A collection or a list by name, for ticking it: `key` is its Home row key. */
export interface ShareItem {
  key: string;
  title: string;
  /** What kind of thing it is, in a few words: "Collection · 12 folders", "List · Trakt". */
  detail: string;
  /** What it is read from: addons by manifest id, media servers by id, and whether it needs an MDBList key or is an account's own watchlist or lists. */
  reads: { addons: string[]; servers: string[]; mdblist: boolean; own: boolean };
}

/** What one collection or list is read from (see ShareItem). */
function readsOf(sources: CollectionSource[]): ShareItem['reads'] {
  const addons = new Set<string>();
  const servers = new Set<string>();
  let mdblist = false;
  let own = false;
  for (const s of sources) {
    const provider = providerOf(s);
    if (provider === 'server' && s.serverId) servers.add(s.serverId);
    else if (provider === 'addon' && s.addonId?.startsWith('server:')) servers.add(s.addonId.slice('server:'.length));
    else if (provider === 'addon' && s.addonId) addons.add(s.addonId);
    else if (isOwnTraktSource(s) || isOwnMdblistSource(s)) own = true;
    else if (provider === 'mdblist') mdblist = true;
  }
  return { addons: [...addons], servers: [...servers], mdblist, own };
}

/** One profile whose things are in a setup, in numbers and names: nothing here is a secret. */
export interface ProfileContents {
  id: string;
  name: string;
  collections: number;
  lists: number;
  /** Its collections, then its lists, in their order. */
  items: ShareItem[];
  /** Rows its Home layout arranges, or null when no layout is inside. */
  homeRows: number | null;
  /** The groups of settings that are inside. */
  settings: SettingsGroup[];
  /** From a setup ROVE 0.3.1 or a backup made: the tracker it is signed in to, when that sign-in is inside. */
  signIn: string | null;
  uses: SourceUse;
}

/** What a setup holds, for showing: names and counts, never a link, a key or a token. */
export interface ShareContents {
  parts: SharePart[];
  /** Addons by name, in order. */
  addons: { id: string; name: string }[];
  profiles: ProfileContents[];
  /** The profile it was shared from, when its things are inside. */
  from: string | null;
  /** The API keys every profile shares. */
  keys: { name: KeyName; label: string }[];
  /** Media servers by name and address ("Jellyfin (jelly.example)"), and whether the sign-in to each is inside. */
  servers: { id: string; label: string; signedIn: boolean }[];
  sharedBy: string | null;
  /** When it was made (ms), if it says. */
  createdAt: number | null;
}

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
};

const LIST_FROM: Record<string, string> = { trakt: 'Trakt', mdblist: 'MDBList', server: 'media server', tmdb: 'TMDB', addon: 'addon catalog' };
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** The settings groups a profile's settings document has something for. */
export function groupsIn(settings: unknown): SettingsGroup[] {
  return isObject(settings) ? SETTINGS_GROUPS.filter((g) => GROUP_SECTIONS[g].some((section) => isObject(settings[section]))) : [];
}

export function describeSetup(s: SharedSetup): ShareContents {
  const names = new Map<string, string>();
  for (const a of s.needs?.addons ?? []) names.set(a.id, a.name);
  for (const a of s.addons) names.set(a.manifest.id, a.manifest.name);
  const profiles = s.profiles.profiles.map((p): ProfileContents => {
    const entry = s.perProfile[p.id] ?? {};
    const doc = readCollectionsDoc(entry.collections);
    const home = isObject(entry.home) && Array.isArray(entry.home.items) ? entry.home.items.length : null;
    const items: ShareItem[] = [
      ...doc.collections.map((c) => ({ key: `collection_${c.id}`, title: c.title, detail: `Collection · ${plural(c.folders.length, 'folder')}`, reads: readsOf(c.folders.flatMap(folderSources)) })),
      ...doc.lists.map((l) => ({ key: `list_${l.id}`, title: l.title, detail: `List · ${LIST_FROM[providerOf(l.source)] ?? 'list'}`, reads: readsOf([l.source]) })),
    ];
    return { id: p.id, name: p.name, collections: doc.collections.length, lists: doc.lists.length, items, homeRows: home, settings: groupsIn(entry.settings), signIn: signInName(entry.tracker, entry.pmdbKey), uses: sourceUse(doc, (id) => names.get(id) ?? id) };
  });
  const made = Date.parse(s.createdAt);
  return {
    parts: s.parts,
    addons: s.addons.map((a) => ({ id: a.manifest.id, name: a.manifest.name })),
    profiles,
    from: s.from ?? null,
    keys: KEY_NAMES.filter((k) => !!s.keys?.[KEY_FIELDS[k]]).map((name) => ({ name, label: KEY_LABELS[name] })),
    servers: (s.servers?.servers ?? []).map((x) => ({ id: x.id, label: hostOf(x.url) ? `${x.name} (${hostOf(x.url)})` : x.name, signedIn: !!x.token })),
    sharedBy: s.sharedBy ?? null,
    createdAt: Number.isNaN(made) ? null : made,
  };
}

/** Takes the external player out of a profile's settings: it is a program's path on one PC. */
function withoutExternalPlayer(settings: unknown): unknown {
  if (!isObject(settings) || !isObject(settings.sources) || !('externalPlayer' in settings.sources)) return settings;
  const { externalPlayer: _dropped, ...sources } = settings.sources;
  return { ...settings, sources };
}

/** The parts a setup really has something for. */
function partsInside(s: Omit<SharedSetup, 'parts'>, asProfiles: boolean): SharePart[] {
  const entries = s.profiles.profiles.map((p) => s.perProfile[p.id] ?? {});
  const has: Record<SharePart, boolean> = {
    addons: s.addons.length > 0,
    collections: entries.some((e) => {
      const doc = readCollectionsDoc(e.collections);
      return doc.collections.length + doc.lists.length > 0;
    }),
    home: entries.some((e) => isObject(e.home) && Array.isArray(e.home.items)),
    settings: entries.some((e) => isObject(e.settings)),
    profiles: asProfiles && s.profiles.profiles.length > 0,
    keys: !!(s.keys?.tmdbApiKey || s.keys?.mdblistApiKey || s.keys?.ai) || entries.some((e) => !!e.tracker || !!e.pmdbKey),
    servers: !!s.servers?.servers.length,
  };
  return SHARE_PARTS.filter((p) => has[p]);
}

/**
 * The 256-bit key a copy is sealed under, made from the secret its code carries. The code stays
 * short enough to pass on (the secret is 128 random bits), and the cipher still gets a full key.
 */
export async function sealingKey(secret: Uint8Array): Promise<Uint8Array> {
  const label = new TextEncoder().encode('ROVE setup share key 1');
  const input = new Uint8Array(label.length + secret.length);
  input.set(label);
  input.set(secret, label.length);
  return new Uint8Array(await crypto.subtle.digest('SHA-256', input));
}

/**
 * Everything ticked, as ROVE 0.3.1 shared a setup. `withKeys` adds the API keys and the media
 * servers with their sign-ins (0.3.1 also sent tracker sign-ins with them; this ROVE never does).
 */
export function everything(withKeys: boolean, profileIds: string[] = useProfiles.getState().profiles.map((p) => p.id)): ShareChoice {
  return { addons: 'all', collections: 'all', home: true, settings: [...SETTINGS_GROUPS], profiles: profileIds, keys: withKeys ? [...KEY_NAMES] : [], servers: withKeys ? 'all' : [], serverSignIns: withKeys };
}

/** A media server without the sign-in to it: its name, kind and address, switched off until someone signs in. */
function withoutSignIn(s: SharedServer): SharedServer {
  const bare: SharedServer = { id: s.id, kind: s.kind, name: s.name, url: s.url, token: '', enabled: false };
  // What it is known by, so the friend's own sign-in to it finds it: its other addresses and its own id. Nothing else of it travels.
  for (const field of ['localUrl', 'remoteUrl', 'machineId'] as const) if (typeof s[field] === 'string') bare[field] = s[field];
  if (Array.isArray(s.connections)) bare.connections = s.connections;
  return bare;
}

/** A media server with the sign-in to it, as it is saved here, without which of this PC's profiles use it. */
function withSignIn(s: SharedServer): SharedServer {
  const { profiles: _profiles, ...rest } = s;
  return rest as SharedServer;
}

/** The ticked collections and lists of a profile's document, or all of it. Also says whether anything was left out. */
function pickCollections(doc: unknown, pick: Some): { doc: unknown; all: boolean } {
  if (pick === 'all' || !isObject(doc)) return { doc: pick === 'all' ? doc : undefined, all: pick === 'all' || doc === undefined };
  const collections = Array.isArray(doc.collections) ? doc.collections : [];
  const lists = Array.isArray(doc.lists) ? doc.lists : [];
  const keptCollections = collections.filter((c) => isObject(c) && takes(pick, `collection_${String(c.id)}`));
  const keptLists = lists.filter((l) => isObject(l) && takes(pick, `list_${String(l.id)}`));
  const all = keptCollections.length === collections.length && keptLists.length === lists.length;
  if (all) return { doc, all };
  return { doc: keptCollections.length + keptLists.length ? { ...doc, collections: keptCollections, lists: keptLists } : undefined, all };
}

/** The ticked groups of a profile's settings, never with the external player. */
function pickSettings(settings: unknown, groups: SettingsGroup[]): unknown {
  if (!isObject(settings) || !groups.length) return undefined;
  const clean = withoutExternalPlayer(settings) as Record<string, unknown>;
  if (SETTINGS_GROUPS.every((g) => groups.includes(g))) return clean;
  const out: Record<string, unknown> = {};
  for (const g of groups) for (const section of GROUP_SECTIONS[g]) if (clean[section] !== undefined) out[section] = clean[section];
  return Object.keys(out).length ? out : undefined;
}

/**
 * A Home layout with only the rows of what is shared with it: the ticked collections, lists,
 * addons and servers, and ROVE's own rows (Continue Watching, For you, the rows made from
 * history: their keys say nothing). A row of something that stays behind would name it.
 */
function pickLayout(home: unknown, shared: { rows: Set<string>; owners: string[] }): unknown {
  if (!isObject(home) || !Array.isArray(home.items)) return home;
  const own = (key: string) => key === CONTINUE_KEY || key === FOR_YOU_KEY || isSmartKey(key);
  const items = home.items.filter((i) => isObject(i) && typeof i.key === 'string' && (own(i.key) || shared.rows.has(i.key) || shared.owners.some((owner) => (i.key as string).startsWith(`${owner}:`))));
  return items.length === home.items.length ? home : { ...home, items };
}

/** The setup for these ticks, and whether it is every part of one (see makeShareBackup and makeShareText). */
async function buildShare(choice: ShareChoice): Promise<{ setup: SharedSetup; whole: boolean }> {
  // Anything still waiting to save goes first, so what is shared is what the app shows.
  const { flushAll } = await import('../state/flushAll');
  await flushAll();
  // Keys and servers are in the encrypted store: it is only read when one of them is ticked.
  const b = await makeBackup(choice.keys.length > 0 || any(choice.servers));
  const all = b.profiles.profiles;
  const { profiles: live, activeId } = useProfiles.getState();
  const open = all.find((p) => p.id === activeId) ?? all[0];
  const ticked = all.filter((p) => choice.profiles.includes(p.id));
  const addons = b.addons.filter((a) => takes(choice.addons, a.manifest.id));
  const serversHere = isObject(b.servers) && Array.isArray(b.servers.servers) ? (b.servers.servers as SharedServer[]) : [];
  const servers = serversHere.filter((s) => isObject(s) && takes(choice.servers, s.id));
  const everyGroup = SETTINGS_GROUPS.every((g) => choice.settings.includes(g));

  const perProfile: Backup['perProfile'] = {};
  let everyCollection = true;
  for (const p of ticked.length ? ticked : open ? [open] : []) {
    const had = b.perProfile[p.id] ?? {};
    const entry: Backup['perProfile'][string] = {};
    const settings = pickSettings(had.settings, choice.settings);
    if (settings !== undefined) entry.settings = settings;
    const collections = pickCollections(had.collections, choice.collections);
    if (!collections.all) everyCollection = false;
    if (collections.doc !== undefined) entry.collections = collections.doc;
    if (choice.home && had.home !== undefined) entry.home = had.home;
    // Without the profiles themselves, a profile travels only as the owner of what is in its entry.
    if (ticked.length || Object.keys(entry).length) perProfile[p.id] = entry;
  }
  // Every part of a setup, as 0.3.1 knows one. A server without its sign-in is not something 0.3.1 could use.
  const whole = addons.length === b.addons.length && everyCollection && choice.home && everyGroup && all.length > 0 && ticked.length === all.length && (servers.length === 0 || choice.serverSignIns);
  if (!whole) {
    for (const entry of Object.values(perProfile)) {
      if (entry.home === undefined) continue;
      const doc = readCollectionsDoc(entry.collections);
      const rows = new Set([...doc.collections.map((c) => `collection_${c.id}`), ...doc.lists.map((l) => `list_${l.id}`)]);
      entry.home = pickLayout(entry.home, { rows, owners: [...addons.map((a) => a.manifest.id), ...servers.map((s) => `server:${s.id}`)] });
    }
  }
  const carried = ticked.length
    ? ticked.map(({ pin: _pin, ...p }) => p)
    : all.filter((p) => perProfile[p.id]).map((p): Profile => ({ id: p.id, name: p.name, color: p.color, createdAt: p.createdAt }));

  const setup: Omit<SharedSetup, 'parts'> = {
    createdAt: b.createdAt,
    addons,
    profiles: ticked.length ? { profiles: carried, autoOpenLast: b.profiles.autoOpenLast } : { profiles: carried },
    perProfile,
  };
  if (open && perProfile[open.id]) setup.from = open.id;
  const keys: NonNullable<Backup['keys']> = {};
  for (const name of KEY_NAMES) if (choice.keys.includes(name) && b.keys?.[KEY_FIELDS[name]]) (keys as Record<string, unknown>)[KEY_FIELDS[name]] = b.keys[KEY_FIELDS[name]];
  if (Object.keys(keys).length) setup.keys = keys;
  if (servers.length) setup.servers = { version: 1, servers: servers.map(choice.serverSignIns ? withSignIn : withoutSignIn) };
  const name = live.find((p) => p.id === activeId)?.name.trim();
  // "Me" is the name every first profile starts with: it says nothing about who is sharing.
  if (name && name !== 'Me') setup.sharedBy = name.slice(0, 60);
  // The friend is told by name which addons the collections are read from and did not come along. No link goes with it.
  const nameOf = new Map(b.addons.map((a) => [a.manifest.id, a.manifest.name]));
  const sharedAddons = new Set(addons.map((a) => a.manifest.id));
  const used = new Set<string>();
  for (const entry of Object.values(perProfile)) for (const { source } of sourcesIn(readCollectionsDoc(entry.collections))) if (providerOf(source) === 'addon' && source.addonId) used.add(source.addonId);
  const needed = [...used].filter((id) => nameOf.has(id) && !sharedAddons.has(id)).map((id) => ({ id, name: nameOf.get(id)! }));
  if (needed.length) setup.needs = { addons: needed };
  return { setup: { ...setup, parts: partsInside(setup, ticked.length > 0) }, whole };
}

/**
 * What a code made with these ticks carries. It starts as the backup Settings → Data saves and
 * keeps only what was ticked. Never in it, whatever is ticked: tracker sign-ins, profile PINs,
 * recent searches, the audio and subtitle choices remembered per show (they name what was
 * watched), and the external player's path. API keys and the sign-ins to media servers are in it
 * only when asked for; with neither keys nor servers ticked, this PC's encrypted store is not
 * even read. Addon links, for the addons that are ticked, travel as they are, and a link can
 * carry its addon's configuration, keys included: that is how the friend gets the same addons.
 *
 * Collections, Home layout and settings come from the profiles that are ticked or, with none
 * ticked, from the profile that is open, which then travels without its picture.
 */
export async function makeShareBackup(choice: ShareChoice): Promise<SharedSetup> {
  return (await buildShare(choice)).setup;
}

/**
 * The same as the text that is sealed and uploaded. With every part ticked it is a backup,
 * exactly as ROVE 0.3.1 shared a setup, so 0.3.1 can still use it; otherwise it names its parts
 * under a format 0.3.1 does not know (see PARTIAL_FORMAT).
 */
export async function makeShareText(choice: ShareChoice): Promise<{ text: string; setup: SharedSetup }> {
  const { setup, whole } = await buildShare(choice);
  const { parts, ...rest } = setup;
  return { setup, text: JSON.stringify(whole ? { format: 'rove-backup', version: 1, ...rest } : { format: PARTIAL_FORMAT, version: 1, parts, ...rest }) };
}

/**
 * Everything on this PC that a code could carry, in names and counts, for the window where the
 * ticks are made. Keys and sign-ins are read to say which there are; they go no further than this.
 */
export async function describeThisPc(): Promise<ShareContents> {
  return describeSetup((await buildShare(everything(true))).setup);
}

const NOT_A_SETUP = 'The code opened, but what it holds is not a setup this ROVE can use. It may have been made by a newer ROVE: update this one and try again.';
const SAFE_ID = /^[A-Za-z0-9_-]{1,40}$/;
const SERVER_KINDS = ['jellyfin', 'emby', 'silo', 'plex'];
const isWebLink = (v: unknown): v is string => typeof v === 'string' && /^https?:\/\//i.test(v);

/**
 * Checks a setup that came from someone else, beyond what a backup file gets, and takes out what
 * a code has no business setting on this PC: a PIN (it would lock the profile with a number only
 * the sender knows), a profile photo that is a web address, the external player (a program this
 * PC would then start), recent searches and per-show track choices. Throws when the profiles,
 * addons or servers are not what ROVE saves.
 *
 * `named` is the parts a partial code says it holds; without it the setup is a whole one. A part
 * that is not named is taken out even if something for it is there.
 */
export function checkSharedBackup(b: Omit<Backup, 'format' | 'version'> & { from?: unknown; needs?: unknown }, named?: unknown): SharedSetup {
  function fail(): never {
    throw new ShareError('not-a-setup', NOT_A_SETUP);
  }
  const whole = named === undefined;
  if (!whole && (!Array.isArray(named) || named.some((p) => typeof p !== 'string'))) fail();
  // A part this ROVE does not know is left where it is: the parts it does know still work.
  const says = (p: SharePart) => whole || (named as string[]).includes(p);

  const profiles = b.profiles?.profiles;
  if (!Array.isArray(profiles) || profiles.length > MAX_PROFILES || (whole && profiles.length < 1)) fail();
  const ids = new Set<string>();
  const cleanProfiles = profiles.map((p) => {
    if (!isObject(p) || typeof p.id !== 'string' || !SAFE_ID.test(p.id) || ids.has(p.id)) fail();
    if (typeof p.name !== 'string' || !p.name.trim() || p.name.length > 60 || typeof p.color !== 'string' || p.color.length > 40) fail();
    ids.add(p.id);
    const { pin: _pin, image, ...rest } = p;
    return typeof image === 'string' && image.startsWith('data:image/') ? { ...rest, image } : rest;
  });

  if (!Array.isArray(b.addons)) fail();
  for (const a of b.addons) {
    if (!isObject(a) || !isWebLink(a.url) || !isObject(a.manifest)) fail();
    if (typeof a.manifest.id !== 'string' || typeof a.manifest.name !== 'string') fail();
  }

  if (b.perProfile !== undefined && !isObject(b.perProfile)) fail();
  const perProfile: Backup['perProfile'] = {};
  for (const [id, raw] of Object.entries(b.perProfile ?? {})) {
    // Documents for a profile the setup does not have would be written and never used.
    if (!ids.has(id) || !isObject(raw)) continue;
    const entry: Backup['perProfile'][string] = {};
    if (says('settings') && raw.settings !== undefined) entry.settings = withoutExternalPlayer(raw.settings);
    if (says('home') && raw.home !== undefined) entry.home = raw.home;
    if (says('collections') && raw.collections !== undefined) entry.collections = raw.collections;
    if (says('keys') && raw.tracker) entry.tracker = raw.tracker;
    if (says('keys') && typeof raw.pmdbKey === 'string' && raw.pmdbKey) entry.pmdbKey = raw.pmdbKey;
    perProfile[id] = entry;
  }

  const setup: Omit<SharedSetup, 'parts'> = {
    createdAt: typeof b.createdAt === 'string' ? b.createdAt : '',
    addons: says('addons') ? b.addons : [],
    profiles: { profiles: cleanProfiles as unknown as Profile[], autoOpenLast: typeof b.profiles.autoOpenLast === 'boolean' ? b.profiles.autoOpenLast : undefined },
    perProfile,
  };
  if (says('keys') && isObject(b.keys)) setup.keys = b.keys;
  if (says('servers') && b.servers !== undefined && b.servers !== null) {
    const list = isObject(b.servers) ? b.servers.servers : null;
    if (!Array.isArray(list)) fail();
    for (const s of list) {
      if (!isObject(s) || typeof s.id !== 'string' || !SAFE_ID.test(s.id) || typeof s.kind !== 'string' || !SERVER_KINDS.includes(s.kind)) fail();
      if (typeof s.name !== 'string' || s.name.length > 120 || !isWebLink(s.url) || typeof s.token !== 'string') fail();
      // A Plex server's other addresses are tried when the first stops answering: web addresses only.
      if (s.connections !== undefined && (!Array.isArray(s.connections) || s.connections.some((c) => !isObject(c) || !isWebLink(c.uri)))) fail();
      if ((s.localUrl !== undefined && !isWebLink(s.localUrl)) || (s.remoteUrl !== undefined && !isWebLink(s.remoteUrl))) fail();
    }
    // Which profiles a sign-in is for is this PC's to say: here it starts as every profile's.
    if (list.length) setup.servers = { version: 1, servers: list.map(({ profiles: _profiles, ...s }) => s as SharedServer) };
  }
  if (typeof b.sharedBy === 'string' && b.sharedBy.trim()) setup.sharedBy = b.sharedBy.trim().slice(0, 60);
  // Whose things go into the friend's own profile: the profile that shared, else the first one.
  const named1 = typeof b.from === 'string' && ids.has(b.from) ? b.from : cleanProfiles.find((p) => p.name === setup.sharedBy)?.id ?? cleanProfiles[0]?.id;
  if (typeof named1 === 'string') setup.from = named1;
  if (isObject(b.needs) && Array.isArray(b.needs.addons)) {
    const addons = b.needs.addons.filter((a): a is { id: string; name: string } => isObject(a) && typeof a.id === 'string' && typeof a.name === 'string' && a.name.length <= 120).slice(0, 200);
    if (addons.length) setup.needs = { addons: addons.map(({ id, name }) => ({ id, name })) };
  }
  const parts = partsInside(setup, says('profiles'));
  if (!parts.length) fail();
  return { ...setup, parts };
}

/** Reads what a code's copy holds: a whole setup (a backup, as ROVE 0.3.1 shared it) or a part of one. */
export function readSharedSetup(text: string): SharedSetup {
  try {
    const raw: unknown = JSON.parse(text);
    if (isObject(raw) && raw.format === PARTIAL_FORMAT && raw.version === 1) return checkSharedBackup(raw as unknown as Backup, raw.parts ?? null);
    return checkSharedBackup(readBackup(text));
  } catch {
    throw new ShareError('not-a-setup', NOT_A_SETUP);
  }
}

// ---------- Talking to a service ----------

interface Answer {
  status?: unknown;
  message?: unknown;
  id?: unknown;
  deletetoken?: unknown;
  adata?: unknown;
  ct?: unknown;
  meta?: unknown;
}

const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

async function ask(host: ShareHost, query: string, body: string | undefined, signal?: AbortSignal): Promise<Answer> {
  let res;
  try {
    res = await nativeFetch(
      {
        url: host.url + query,
        method: body === undefined ? 'GET' : 'POST',
        // The first header is how a PrivateBin service is asked for JSON rather than its page.
        headers: { 'X-Requested-With': 'JSONHttpRequest', Accept: 'application/json', 'Accept-Language': 'en', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body,
        timeoutMs: 90_000,
      },
      signal,
    );
  } catch (e) {
    if (isAbort(e)) throw e;
    throw new ShareError('network', `${host.name} could not be reached. Check the internet connection and try again.`);
  }
  // Wherever the service may have sent the request on to, an answer from anywhere else is not its answer.
  let from = '';
  try {
    from = new URL(res.url).origin;
  } catch {
    /* not an address at all */
  }
  if (from !== new URL(host.url).origin) throw new ShareError('refused', `${host.name} sent the request somewhere else, so its answer was not used.`);
  if (res.body.length > MAX_ANSWER_CHARS) throw new ShareError('too-large', `${host.name} sent back more than a ROVE setup can be, so it was not opened.`);
  if (res.status === 413) throw new ShareError('too-large', `This setup is too large for ${host.name}.`);
  let answer: unknown;
  try {
    answer = JSON.parse(res.body);
  } catch {
    answer = null;
  }
  if (res.status < 200 || res.status > 299 || !isObject(answer)) {
    throw new ShareError('refused', `${host.name} did not answer as expected (HTTP ${res.status}). Try again in a few minutes.`);
  }
  return answer;
}

const saidBy = (a: Answer) => (typeof a.message === 'string' && a.message.length < 200 ? ` It said: “${a.message}”` : '');

async function upload(host: ShareHost, sealed: Sealed, expire: string, signal?: AbortSignal): Promise<{ id: string; deleteToken: string | null }> {
  const a = await ask(host, '', JSON.stringify({ v: 2, adata: sealed.adata, ct: sealed.ct, meta: { expire } }), signal);
  if (a.status !== 0 || typeof a.id !== 'string' || !/^[0-9a-f]{16}$/.test(a.id)) {
    throw new ShareError('refused', `${host.name} did not take the copy.${saidBy(a)}`);
  }
  return { id: a.id, deleteToken: typeof a.deletetoken === 'string' && /^[0-9a-f]{16,128}$/.test(a.deletetoken) ? a.deletetoken : null };
}

async function download(host: ShareHost, id: string, signal?: AbortSignal): Promise<{ sealed: { adata: unknown; ct: unknown }; secondsLeft: number | null }> {
  const a = await ask(host, `?${id}`, undefined, signal);
  // A PrivateBin service gives one answer for a copy it never had, one that ran out and one that was deleted.
  if (a.status !== 0) throw new ShareError('gone', `There is nothing at ${host.name} for this code any more. Codes stop working after a few days, or when the person who made one stops sharing. Ask them for a new one.`);
  const left = isObject(a.meta) ? a.meta.time_to_live : null;
  return { sealed: { adata: a.adata, ct: a.ct }, secondsLeft: typeof left === 'number' && Number.isFinite(left) && left > 0 ? left : null };
}

/** Deletes the copy a code points at, so the code stops working now. */
export async function stopSharing(share: Pick<CreatedShare, 'host' | 'id' | 'deleteToken'>, signal?: AbortSignal): Promise<void> {
  if (!share.deleteToken) throw new ShareError('refused', `${share.host.name} gave no way to delete the copy early. It is deleted when the code runs out.`);
  const a = await ask(share.host, '', JSON.stringify({ pasteid: share.id, deletetoken: share.deleteToken }), signal);
  if (a.status !== 0) throw new ShareError('refused', `${share.host.name} did not delete the copy.${saidBy(a)}`);
}

// ---------- Making and using a code ----------

export interface CreatedShare {
  code: string;
  host: ShareHost;
  id: string;
  /** Lets this ROVE delete the copy early. Kept in memory only. */
  deleteToken: string | null;
  /** When the service deletes the copy (ms). */
  expiresAt: number;
  /** What went into it. */
  contents: ShareContents;
}

const megabytes = (chars: number) => `${(chars / 1_000_000).toFixed(1)} MB`;

/**
 * Seals the ticked parts of this PC's setup, hands the sealed copy to the first service that
 * takes it, reads it back the way the friend's ROVE will, and returns the code. Nothing is
 * uploaded that the read-back did not prove can be opened again.
 */
export async function createShare(choice: ShareChoice, signal?: AbortSignal): Promise<CreatedShare> {
  const { text, setup } = await makeShareText(choice);
  if (!setup.parts.length) throw new ShareError('nothing', 'There is nothing in what is ticked, so no code was made.');
  // With a key or a sign-in inside, a copy is kept for the shortest time a service offers.
  const withKeys = setup.parts.includes('keys') || !!setup.servers?.servers.some((s) => s.token);
  const secret = randomBytes(KEY_BYTES);
  const key = await sealingKey(secret);
  const sealed = await seal(text, key);
  const hosts = SHARE_HOSTS.filter((h) => sealed.ct.length <= h.maxCipherChars);
  if (!hosts.length) {
    const most = Math.max(...SHARE_HOSTS.map((h) => h.maxCipherChars));
    throw new ShareError('too-large', `What is ticked is too large to share with a code: ${megabytes(sealed.ct.length)} once sealed, and the most a code can carry is ${megabytes(most)}. Untick something, or use Back up instead and send the file.`);
  }
  let failure: unknown;
  for (const host of hosts) {
    const keep = withKeys ? host.keepWithKeys : host.keep;
    try {
      const { id, deleteToken } = await upload(host, sealed, keep.id, signal);
      try {
        const back = await download(host, id, signal);
        if ((await unseal(back.sealed, key, MAX_SETUP_BYTES)) !== text) throw new ShareError('refused', `${host.name} did not keep the copy as it was sent.`);
        // A service that no longer offers the period asked for falls back to its own, which may be far longer.
        if (back.secondsLeft !== null && back.secondsLeft > keep.seconds + 3600) throw new ShareError('refused', `${host.name} would keep the copy longer than ROVE asked for, so it was deleted there again.`);
        return { code: formatShareCode({ host: host.letter, id, key: secret }), host, id, deleteToken, expiresAt: Date.now() + (back.secondsLeft ?? keep.seconds) * 1000, contents: describeSetup(setup) };
      } catch (e) {
        // A copy that cannot be read back is of no use to anyone: it does not stay.
        if (deleteToken) await stopSharing({ host, id, deleteToken }).catch(() => undefined);
        throw e;
      }
    } catch (e) {
      if (isAbort(e)) throw e;
      failure = e;
    }
  }
  throw failure;
}

export interface FetchedShare {
  setup: SharedSetup;
  contents: ShareContents;
  /** The service the copy came from, or null for a setup opened from a file. */
  host: ShareHost | null;
  /** When the code stops working (ms), when the service says. */
  expiresAt: number | null;
}

// ---------- A file instead of a code ----------

/**
 * Saves the ticked parts as a file, for sending by any other means: the same text a code's copy
 * holds, but not encrypted, so whoever has the file can read it. With every part ticked it is a
 * backup like any other. False when the person cancelled. Nothing is uploaded.
 */
export async function saveShareFile(choice: ShareChoice): Promise<{ saved: boolean; contents: ShareContents }> {
  const { text, setup } = await makeShareText(choice);
  if (!setup.parts.length) throw new ShareError('nothing', 'There is nothing in what is ticked, so no file was saved.');
  const saved = await saveTextFile(JSON.stringify(JSON.parse(text), null, 2), `ROVE setup ${new Date().toISOString().slice(0, 10)}.json`, 'ROVE setup');
  return { saved, contents: describeSetup(setup) };
}

/**
 * Opens a setup from the text of a file: one saved by saveShareFile, or a ROVE backup. It gets
 * the same checks as a setup that came by code, since it too comes from someone else. Changes
 * nothing on this PC.
 */
export function readShareFile(text: string): FetchedShare {
  if (text.length > MAX_SETUP_BYTES) throw new ShareError('too-large', 'That file is larger than a ROVE setup can be, so it was not opened.');
  try {
    const setup = readSharedSetup(text);
    return { setup, contents: describeSetup(setup), host: null, expiresAt: null };
  } catch {
    throw new ShareError('not-a-setup', 'That file is not a setup this ROVE can use. It should be one saved with “Save as a file” or “Back up” in ROVE. If it is, a newer ROVE made it: update this one and try again.');
  }
}

/** Fetches and opens the setup a code points at. Changes nothing on this PC. */
export async function fetchShare(codeText: string, signal?: AbortSignal): Promise<FetchedShare> {
  const code = parseShareCode(codeText);
  const host = SHARE_HOSTS.find((h) => h.letter === code.host);
  if (!host) throw new ShareError('newer', 'This code points at a service this ROVE does not know. It was made by a newer ROVE: update this one and try again.');
  const { sealed, secondsLeft } = await download(host, code.id, signal);
  const text = await unseal(sealed, await sealingKey(code.key), MAX_SETUP_BYTES);
  const setup = readSharedSetup(text);
  return { setup, contents: describeSetup(setup), host, expiresAt: secondsLeft === null ? null : Date.now() + secondsLeft * 1000 };
}
