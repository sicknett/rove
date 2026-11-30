// Using a shared setup (share.ts): the person ticks which of its parts to take and says how.
//
// "Add" puts what is new beside what is already here. Nothing here is removed or changed: an
// addon, collection, list or server this PC already has is left exactly as it is, the open
// profile keeps its settings, and a key or sign-in is taken only where there is none.
//
// "Replace" puts each ticked part in the place of this PC's own, as restoring a backup does. A
// first start works the same way, with nothing here yet to lose.
//
// Either way nothing that is not ticked is written. Collections, Home layout and settings go
// into the profile that is open, unless profiles are taken as well: then they go into those.
//
// planShare works everything out from what this PC holds without touching it, so the window can
// say what will happen before it does; applyShare reads the PC again, plans and writes.

import type { Backup } from './backup';
import { docs, freezeWrites, secrets } from './native';
import { GROUP_SECTIONS, groupsIn, isOwnMdblistSource, isOwnTraktSource, KEY_LABELS, KEY_NAMES, readCollectionsDoc, SETTINGS_GROUPS, ShareError, signInName, sourcesIn, type SettingsGroup, type SharedServer, type SharedSetup } from './share';
import { sourceKey, type Collection, type CollectionSource, type ListRow } from '../state/collections';
import { CONTINUE_KEY, type RowPref } from '../state/homeLayout';
import { BUILT_IN_TMDB_KEY } from '../state/keys';
import { MAX_PROFILES, useProfiles, type Profile } from '../state/profiles';

type Addon = Backup['addons'][number];

export type ApplyMode = 'add' | 'replace';

/** What the person ticked on the receiving side. */
export interface TakeChoice {
  mode: ApplyMode;
  addons: boolean;
  collections: boolean;
  home: boolean;
  /** The groups of settings to take. */
  settings: SettingsGroup[];
  /** The setup's profiles to take as profiles, by their id in the setup. None: things go into the open profile. */
  profiles: string[];
  /** With no profiles taken: whose collections, Home layout and settings to take. Null is the profile that shared. */
  from: string | null;
  keys: boolean;
  servers: boolean;
}

interface CollectionsDoc {
  collections: Collection[];
  lists?: ListRow[];
  defaultsRestored?: boolean;
}

interface LayoutDoc {
  heroEnabled: boolean;
  items: RowPref[];
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

// ---------- Ids ----------

/** A new id that nothing in `taken` has, which then has it too. */
function freshId(prefix: string, taken: Set<string>): string {
  for (;;) {
    const id = `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    if (!taken.has(id)) return taken.add(id), id;
  }
}

// ---------- Addons ----------

/** Two links to the same manifest: a trailing slash or a space around one does not make another addon. */
const linkOf = (url: string) => url.trim().replace(/\/+$/, '');

/** An addon as a code may set it: the fields ROVE saves, nothing else a code may have put beside them. */
function addonFrom(a: Addon, addedAt: number): Addon {
  const off = Array.isArray(a.disabledResources) ? a.disabledResources.filter((r) => typeof r === 'string') : undefined;
  return { url: linkOf(a.url), enabled: a.enabled !== false, ...(off?.length ? { disabledResources: off } : {}), manifest: a.manifest, addedAt };
}

export interface AddonMerge {
  addons: Addon[];
  added: Addon[];
  /** Theirs that are here already, with whether the one here has another link (its own configuration). */
  already: { name: string; ownLink: boolean }[];
}

/**
 * This PC's addons with theirs added at the end, in their order. One here with the same link or
 * the same manifest id is the same addon and stays as it is: two with one id would answer for
 * each other's catalogs and rows.
 */
export function mergeAddons(mine: Addon[], theirs: Addon[], now = Date.now()): AddonMerge {
  const addons = [...mine];
  const added: Addon[] = [];
  const already: AddonMerge['already'] = [];
  for (const a of theirs) {
    const twin = addons.find((x) => linkOf(x.url) === linkOf(a.url) || x.manifest.id === a.manifest.id);
    if (twin) {
      // One that came twice in the same setup is not something this PC "already had".
      if (!added.includes(twin)) already.push({ name: twin.manifest.name, ownLink: linkOf(twin.url) !== linkOf(a.url) });
      continue;
    }
    const fresh = addonFrom(a, now + added.length);
    addons.push(fresh);
    added.push(fresh);
  }
  return { addons, added, already };
}

// ---------- Media servers ----------

/**
 * The same server signed in to as the same user (servers/store.ts has the rule). A server that
 * came without its sign-in has no user: it is the same as whatever sign-in there is to its address.
 */
function sameServer(a: SharedServer, b: SharedServer): boolean {
  if (a.kind !== b.kind) return false;
  const sameMachine = a.machineId && b.machineId ? a.machineId === b.machineId : addressesOf(a).some((x) => addressesOf(b).includes(x));
  if (!sameMachine) return false;
  if (!a.token || !b.token) return true;
  return !a.userId || !b.userId || a.userId === b.userId;
}

/** Every address a server is known under, without the slash a typed one may end in. */
function addressesOf(s: SharedServer): string[] {
  const listed = Array.isArray(s.connections) ? s.connections.map((c) => (isObject(c) ? c.uri : undefined)) : [];
  return [s.url, s.localUrl, s.remoteUrl, ...listed].filter((u): u is string => typeof u === 'string' && !!u).map((u) => u.trim().replace(/\/+$/, ''));
}

/** A server from a setup as it is saved here: one without a sign-in is switched off until someone signs in to it. */
const serverFrom = (s: SharedServer, id: string): SharedServer => (s.token ? { ...s, id } : { ...s, id, token: '', enabled: false, addedAt: typeof s.addedAt === 'number' ? s.addedAt : Date.now() });

export interface ServerMerge {
  servers: SharedServer[];
  added: SharedServer[];
  already: SharedServer[];
  /** Their id for a server → its id here, where the two differ. */
  ids: Map<string, string>;
}

/**
 * This PC's servers with theirs added at the end. A server this PC is already signed in to
 * stays as it is, whoever it is signed in as there. One that is here without a sign-in gets
 * theirs, when theirs came with one. A new one whose id is taken here by another server gets a
 * new id.
 */
export function mergeServers(mine: SharedServer[], theirs: SharedServer[]): ServerMerge {
  const servers = [...mine];
  const added: SharedServer[] = [];
  const already: SharedServer[] = [];
  const ids = new Map<string, string>();
  const taken = new Set(mine.map((s) => s.id));
  for (const s of theirs) {
    const at = servers.findIndex((x) => sameServer(x, s));
    const twin = servers[at];
    if (twin) {
      if (twin.id !== s.id) ids.set(s.id, twin.id);
      if (!twin.token && s.token && !added.includes(twin)) {
        // Waiting here for a sign-in, and this is one: it keeps its id and its place.
        servers[at] = serverFrom(s, twin.id);
        added.push(servers[at]);
      } else if (!added.includes(twin)) already.push(twin);
      continue;
    }
    const id = taken.has(s.id) ? freshId('s', taken) : (taken.add(s.id), s.id);
    if (id !== s.id) ids.set(s.id, id);
    const fresh = serverFrom(s, id);
    servers.push(fresh);
    added.push(fresh);
  }
  return { servers, added, already, ids };
}

/**
 * Their servers in the place of this PC's. One that came without its sign-in, to a server this
 * PC is signed in to, is that server as it is here: the sign-in is not thrown away for an entry
 * without one.
 */
export function replaceServers(mine: SharedServer[], theirs: SharedServer[]): ServerMerge & { going: SharedServer[] } {
  const ids = new Map<string, string>();
  const already: SharedServer[] = [];
  const added: SharedServer[] = [];
  const servers = theirs.map((s) => {
    const twin = s.token ? undefined : mine.find((x) => x.token && sameServer(x, s));
    if (!twin) return added.push(serverFrom(s, s.id)), added[added.length - 1];
    if (twin.id !== s.id) ids.set(s.id, twin.id);
    already.push(twin);
    return twin;
  });
  return { servers, added, already, ids, going: mine.filter((x) => !theirs.some((s) => sameServer(x, s))) };
}

/** A source that points at a server, pointed at that server's id on this PC. */
function sourceWithServerIds(s: CollectionSource, ids: Map<string, string>): CollectionSource {
  if (s.serverId && ids.has(s.serverId)) return { ...s, serverId: ids.get(s.serverId) };
  const viaAddon = s.addonId?.startsWith('server:') ? s.addonId.slice('server:'.length) : undefined;
  if (viaAddon && ids.has(viaAddon)) return { ...s, addonId: `server:${ids.get(viaAddon)}` };
  return s;
}

function collectionsWithServerIds(doc: { collections: Collection[]; lists: ListRow[] }, ids: Map<string, string>): { collections: Collection[]; lists: ListRow[] } {
  if (!ids.size) return doc;
  return {
    collections: doc.collections.map((c) => ({ ...c, folders: c.folders.map((f) => ({ ...f, sources: f.sources?.map((s) => sourceWithServerIds(s, ids)), catalogSources: f.catalogSources?.map((s) => sourceWithServerIds(s, ids) as typeof s) })) })),
    lists: doc.lists.map((l) => ({ ...l, source: sourceWithServerIds(l.source, ids) })),
  };
}

/** A Home row key of a server's library (`server:<id>:…`), for that server's id on this PC. */
function rowKeyWithServerIds(key: string, ids: Map<string, string>): string {
  if (!key.startsWith('server:')) return key;
  for (const [theirs, here] of ids) if (key.startsWith(`server:${theirs}:`)) return `server:${here}:${key.slice(`server:${theirs}:`.length)}`;
  return key;
}

// ---------- Collections and lists ----------

const titleOf = (t: string) => t.trim().toLowerCase();
/** What a collection shows, whatever its folders are called or how they are ordered. */
const sourcesOf = (c: Collection) => [...new Set(sourcesIn({ collections: [c], lists: [] }).map((x) => sourceKey(x.source)))].sort().join('\n');

/**
 * Whether a collection here is the one they shared. With the same id it is, as long as it still
 * has the same name or still shows the same things: one of the two was edited since. With
 * another id it is when both the name and what it shows match (the same thing made twice, or
 * taken from the same code before). Two that share only an id are different collections.
 */
export function sameCollection(a: Collection, b: Collection): boolean {
  const title = titleOf(a.title) === titleOf(b.title);
  const sources = sourcesOf(a) === sourcesOf(b);
  return a.id === b.id ? title || sources : title && sources;
}

export interface CollectionMerge {
  doc: CollectionsDoc;
  added: Collection[];
  addedLists: ListRow[];
  /** Theirs that this profile has already: left as they are here. */
  already: number;
  alreadyLists: number;
  /** For each collection and list that was added: its Home row key in their layout, and its key here. */
  rows: [theirs: string, here: string][];
}

/**
 * A profile's collections and lists with theirs added at the end, in their order.
 *
 * - A collection this profile already has (see sameCollection) is not added and not changed.
 * - A list is a row of one source: one whose source already has a row here is not added.
 * - Anything else is added. If its id is taken here by something different it gets a new id,
 *   so nothing here is ever overwritten.
 */
export function mergeCollections(mine: CollectionsDoc | null, theirs: unknown): CollectionMerge {
  const incoming = readCollectionsDoc(theirs);
  // What is saved here is written back exactly as it was. It is compared in the form the app reads it in.
  const saved = Array.isArray(mine?.collections) ? mine.collections : [];
  const savedLists = Array.isArray(mine?.lists) ? mine.lists : [];
  const here = readCollectionsDoc(mine);
  const added: Collection[] = [];
  const addedLists: ListRow[] = [];
  const rows: [string, string][] = [];
  let already = 0;
  let alreadyLists = 0;
  const ids = new Set(saved.map((c) => c?.id));
  for (const c of incoming.collections) {
    if ([...here.collections, ...added].some((x) => sameCollection(x, c))) {
      already++;
      continue;
    }
    const id = ids.has(c.id) ? freshId('c', ids) : (ids.add(c.id), c.id);
    added.push(id === c.id ? c : { ...c, id });
    rows.push([`collection_${c.id}`, `collection_${id}`]);
  }
  const listIds = new Set(savedLists.map((l) => l?.id));
  for (const l of incoming.lists) {
    if ([...here.lists, ...addedLists].some((x) => sourceKey(x.source) === sourceKey(l.source))) {
      alreadyLists++;
      continue;
    }
    const id = listIds.has(l.id) ? freshId('l', listIds) : (listIds.add(l.id), l.id);
    addedLists.push({ id, title: l.title, source: l.source, addedAt: typeof l.addedAt === 'number' ? l.addedAt : Date.now() });
    rows.push([`list_${l.id}`, `list_${id}`]);
  }
  return { doc: { ...(mine ?? {}), collections: [...saved, ...added], lists: [...savedLists, ...addedLists] }, added, addedLists, already, alreadyLists, rows };
}

// ---------- Home layout ----------

/** A Home layout from a code, kept to what a layout is: at most a few thousand rows, each a key and its switches. */
export function readLayout(raw: unknown): LayoutDoc | null {
  if (!isObject(raw) || !Array.isArray(raw.items)) return null;
  const seen = new Set<string>();
  const items: RowPref[] = [];
  for (const [n, it] of raw.items.slice(0, 4000).entries()) {
    if (!isObject(it) || typeof it.key !== 'string' || !it.key || it.key.length > 400 || seen.has(it.key)) continue;
    seen.add(it.key);
    const row: RowPref = { key: it.key, enabled: it.enabled !== false, order: typeof it.order === 'number' && Number.isFinite(it.order) ? it.order : n };
    if (typeof it.customTitle === 'string' && it.customTitle.trim()) row.customTitle = it.customTitle.slice(0, 120);
    if (it.hero === true) row.hero = true;
    if (it.shape === 'poster' || it.shape === 'wide') row.shape = it.shape;
    items.push(row);
  }
  return { heroEnabled: raw.heroEnabled !== false, items: items.sort((a, b) => a.order - b.order).map((i, n) => ({ ...i, order: n })) };
}

/**
 * A Home layout with the rows that were just added put in. They go in one block right under
 * Continue Watching, where a row someone shared will be seen (the end of a long Home is not),
 * in the order their layout has them, shown or hidden and named as there. Rows their layout
 * does not mention follow, switched on. Every row that was here keeps its place among the
 * others and its switches; a row that is here already is not touched. An added row feeds the
 * banner only on a Home that had no rows yet: the banner of a Home in use stays as it is.
 *
 * `rows` is the added rows as [key in their layout, key here], in the order they were added.
 */
export function mergeHomeLayout(mine: LayoutDoc | null, theirs: LayoutDoc | null, rows: [theirs: string, here: string][]): { doc: LayoutDoc; placed: number } {
  // The rows that are here go back exactly as they are saved, whatever else a row may carry.
  const here = (Array.isArray(mine?.items) ? mine.items.filter((i) => isObject(i) && typeof i.key === 'string') : []).sort((a, b) => a.order - b.order);
  const known = new Set(here.map((i) => i.key));
  const wanted = new Map(rows.filter(([, key]) => !known.has(key)));
  const fresh = here.length === 0;
  const block: RowPref[] = [];
  for (const it of theirs?.items ?? []) {
    const key = wanted.get(it.key);
    if (!key) continue;
    wanted.delete(it.key);
    block.push({ key, enabled: it.enabled, order: 0, ...(it.customTitle ? { customTitle: it.customTitle } : {}), ...(it.shape ? { shape: it.shape } : {}), hero: fresh && !!it.hero });
  }
  for (const key of wanted.values()) block.push({ key, enabled: true, order: 0, hero: false });
  const at = here.findIndex((i) => i.key === CONTINUE_KEY) + 1;
  const items = [...here.slice(0, at), ...block, ...here.slice(at)].map((i, n) => ({ ...i, order: n }));
  return { doc: { ...(mine ?? {}), heroEnabled: mine?.heroEnabled ?? theirs?.heroEnabled ?? true, items }, placed: block.length };
}

// ---------- What may not show ----------

export type NoteKind = 'addon' | 'tmdb-key' | 'mdblist-key' | 'sign-in' | 'own' | 'server';

/** Collections and lists that will not show (or will not show the sender's titles) on this PC, and why. */
export interface ShareNote {
  kind: NoteKind;
  /** How many collections and lists it is about. */
  count: number;
  /** For `addon`: the addons that will be missing. */
  names?: string[];
}

/** What this PC will have once the setup is in: the things collections and lists are read with. */
interface Access {
  /** Manifest ids of the addons that will be installed and switched on. */
  addons: Set<string>;
  servers: Set<string>;
  tmdbKey: boolean;
  mdblistKey: boolean;
  /** Signed in to Trakt, and whether that sign-in is the sender's. */
  trakt: 'none' | 'own' | 'theirs';
  /** Whether the MDBList key is the sender's. */
  mdblistTheirs: boolean;
}

function notesFor(doc: { collections: Collection[]; lists: ListRow[] }, access: Access, addonName: (id: string) => string): ShareNote[] {
  const hit: Record<NoteKind, Set<object>> = { addon: new Set(), 'tmdb-key': new Set(), 'mdblist-key': new Set(), 'sign-in': new Set(), own: new Set(), server: new Set() };
  const names = new Set<string>();
  for (const { item, source } of sourcesIn(doc)) {
    const provider = (source.provider ?? 'addon').toLowerCase();
    if (provider === 'tmdb') {
      if (!access.tmdbKey) hit['tmdb-key'].add(item);
    } else if (provider === 'server' || (provider === 'addon' && source.addonId?.startsWith('server:'))) {
      const id = source.serverId ?? source.addonId?.slice('server:'.length) ?? '';
      if (!access.servers.has(id)) hit.server.add(item);
    } else if (provider === 'addon') {
      if (!source.addonId || access.addons.has(source.addonId)) continue;
      hit.addon.add(item);
      names.add(addonName(source.addonId));
    } else if (isOwnTraktSource(source)) {
      if (access.trakt === 'none') hit['sign-in'].add(item);
      else if (access.trakt === 'own') hit.own.add(item);
    } else if (provider === 'mdblist') {
      if (!access.mdblistKey) hit['mdblist-key'].add(item);
      else if (isOwnMdblistSource(source) && !access.mdblistTheirs) hit.own.add(item);
    }
  }
  return (Object.keys(hit) as NoteKind[]).filter((k) => hit[k].size).map((kind) => ({ kind, count: hit[kind].size, ...(kind === 'addon' ? { names: [...names] } : {}) }));
}

function addNotes(into: ShareNote[], more: ShareNote[]) {
  for (const n of more) {
    const had = into.find((x) => x.kind === n.kind);
    if (!had) into.push({ ...n });
    else {
      had.count += n.count;
      if (n.names) had.names = [...new Set([...(had.names ?? []), ...n.names])];
    }
  }
}

// ---------- This PC ----------

/** What this PC holds that a shared setup can touch, read fresh from what is saved. */
export interface ThisPc {
  addons: Addon[];
  profilesDoc: { profiles: Profile[]; lastActiveId?: string; autoOpenLast?: boolean };
  /** The profile that is open: where collections, Home layout and settings go when no profiles are taken. */
  openId: string;
  collections: CollectionsDoc | null;
  home: LayoutDoc | null;
  /** Every profile's settings, by profile id: taking a group of settings leaves the other groups as they are. */
  settingsById: Record<string, unknown>;
  /** The open profile's tracker sign-in, if it has one. */
  tracker: unknown;
  /** Its PublicMetaDB key in the older form, if it has one. */
  pmdb: boolean;
  keys: Record<string, unknown> | null;
  serversDoc: { servers: SharedServer[] } | null;
}

const UNREADABLE = 'Something saved on this PC could not be read, so nothing was changed. Try again, or restart ROVE.';

/**
 * Reads this PC. A document that is there but cannot be read stops everything (it must not be
 * taken for "nothing saved" and then be replaced by what was added to nothing).
 */
export async function readThisPc(): Promise<ThisPc> {
  // Anything still waiting to save goes first, so what is read is what the app shows.
  const { flushAll } = await import('../state/flushAll');
  await flushAll();
  try {
    const live = useProfiles.getState();
    const profilesDoc = (await docs.read<ThisPc['profilesDoc']>('profiles')) ?? { profiles: live.profiles };
    const openId = live.activeId ?? profilesDoc.lastActiveId ?? profilesDoc.profiles[0]?.id ?? 'p1';
    const addonsDoc = await secrets.read<{ addons?: Addon[] }>('addons');
    const serversDoc = await secrets.read<{ servers?: SharedServer[] }>('servers');
    const settingsById: Record<string, unknown> = {};
    for (const p of profilesDoc.profiles) settingsById[p.id] = await docs.read(`settings-${p.id}`);
    return {
      addons: Array.isArray(addonsDoc?.addons) ? addonsDoc.addons : [],
      profilesDoc,
      openId,
      collections: await docs.read<CollectionsDoc>(`collections-${openId}`),
      home: await docs.read<LayoutDoc>(`home-${openId}`),
      settingsById,
      tracker: await secrets.read(`tracker-${openId}`),
      pmdb: !!(await secrets.read<{ apiKey?: string }>(`pmdb-${openId}`))?.apiKey,
      keys: await secrets.read<Record<string, unknown>>('keys'),
      serversDoc: Array.isArray(serversDoc?.servers) ? { ...serversDoc, servers: serversDoc.servers } : null,
    };
  } catch {
    throw new ShareError('unreadable', UNREADABLE);
  }
}

// ---------- The plan ----------

interface Write {
  kind: 'doc' | 'secret';
  name: string;
  value: unknown;
}

/** What using a setup does, in names and counts, for saying it before and after. A part that is not taken is not in it. */
export interface ShareReport {
  mode: ApplyMode;
  /** The open profile, where things go when no profiles are taken. */
  into: string;
  /** Whose collections, Home layout and settings were taken, when no profiles are. */
  from: string | null;
  /** Replacing: `going` are the addons here that are not in the setup, `relinked` the ones that are in it under another link. */
  addons?: { added: string[]; already: { name: string; ownLink: boolean }[]; going: string[]; relinked: string[] };
  collections?: { added: number; addedLists: number; already: number; alreadyLists: number; going: number; goingLists: number };
  /** Rows placed on Home (add), or rows their layout arranges (replace). */
  home?: { rows: number };
  /** The groups of settings that are replaced. */
  settings?: SettingsGroup[];
  profiles?: { taken: string[]; noRoom: string[]; going: string[]; sameName: string[] };
  keys?: { taken: string[]; kept: string[] };
  /** `signIn`: the added ones that came without a sign-in and wait, switched off, for the person to sign in. */
  servers?: { added: string[]; already: string[]; going: string[]; signIn: string[] };
  notes: ShareNote[];
}

export interface SharePlan {
  writes: Write[];
  report: ShareReport;
}

const KEY_FIELD = { tmdb: 'tmdbApiKey', mdblist: 'mdblistApiKey', ai: 'ai' } as const;

/**
 * A profile's settings once the ticked groups of theirs are taken: their sections for those
 * groups, the sections that are here for the rest, and the external player this PC has set for
 * the profile, which no setup can set or unset. With every group taken from settings that have
 * every group, it is their settings as shared, as restoring a backup would put them. Returns the
 * groups that were taken with it, or null when none of the ticked groups is in theirs.
 */
export function settingsWith(theirs: unknown, groups: SettingsGroup[], mine: unknown): { settings: unknown; taken: SettingsGroup[] } | null {
  const taken = groupsIn(theirs).filter((g) => groups.includes(g));
  if (!isObject(theirs) || !taken.length) return null;
  let settings: Record<string, unknown>;
  if (taken.length === SETTINGS_GROUPS.length) settings = { ...theirs };
  else {
    settings = isObject(mine) ? { ...mine } : {};
    for (const g of taken) for (const section of GROUP_SECTIONS[g]) if (theirs[section] !== undefined) settings[section] = theirs[section];
  }
  const player = isObject(mine) && isObject(mine.sources) ? mine.sources.externalPlayer : undefined;
  if (isObject(settings.sources)) {
    const { externalPlayer: _theirs, ...sources } = settings.sources;
    settings.sources = typeof player === 'string' && player ? { ...sources, externalPlayer: player } : sources;
  } else if (typeof player === 'string' && player) settings.sources = { externalPlayer: player };
  return { settings, taken };
}

const trackerOf = (t: unknown): { provider?: unknown; accessToken?: unknown; apiKey?: unknown } | null => (isObject(t) ? t : null);

/**
 * Works out what taking `take` from `setup` does to `pc`: every document that would be written,
 * and the same in words. Reads and writes nothing, so it can be asked again at every tick.
 */
export function planShare(setup: SharedSetup, take: TakeChoice, pc: ThisPc, opts: { now?: number; builtInTmdbKey?: boolean } = {}): SharePlan {
  const now = opts.now ?? Date.now();
  const has = (p: SharedSetup['parts'][number]) => setup.parts.includes(p);
  const add = take.mode === 'add';
  const writes: Write[] = [];
  const mine = pc.profilesDoc.profiles;
  const open = mine.find((p) => p.id === pc.openId);
  const carried = setup.profiles.profiles;
  const asProfiles = has('profiles') ? carried.filter((p) => take.profiles.includes(p.id)) : [];
  const source = asProfiles.length ? null : carried.find((p) => p.id === take.from) ?? carried.find((p) => p.id === setup.from) ?? carried[0] ?? null;
  const report: ShareReport = { mode: take.mode, into: open?.name ?? 'this profile', from: source?.name ?? null, notes: [] };
  const names = new Map<string, string>();
  for (const a of setup.needs?.addons ?? []) names.set(a.id, a.name);
  for (const a of [...pc.addons, ...setup.addons]) names.set(a.manifest.id, a.manifest.name);
  const addonName = (id: string) => names.get(id) ?? id;

  // Addons.
  let addonsAfter = pc.addons;
  let addonsAdded: Addon[] = [];
  if (take.addons && has('addons')) {
    if (add) {
      const m = mergeAddons(pc.addons, setup.addons, now);
      addonsAfter = m.addons;
      addonsAdded = m.added;
      report.addons = { added: m.added.map((a) => a.manifest.name), already: m.already, going: [], relinked: [] };
      if (m.added.length) writes.push({ kind: 'secret', name: 'addons', value: { version: 1, addons: m.addons } });
    } else {
      addonsAfter = setup.addons;
      const links = new Set(setup.addons.map((a) => linkOf(a.url)));
      const ids = new Set(setup.addons.map((a) => a.manifest.id));
      const lost = pc.addons.filter((a) => !links.has(linkOf(a.url)));
      report.addons = {
        added: setup.addons.map((a) => a.manifest.name),
        already: [],
        going: lost.filter((a) => !ids.has(a.manifest.id)).map((a) => a.manifest.name),
        relinked: lost.filter((a) => ids.has(a.manifest.id)).map((a) => a.manifest.name),
      };
      writes.push({ kind: 'secret', name: 'addons', value: { version: 1, addons: setup.addons } });
    }
  }

  // Media servers.
  const serversHere = pc.serversDoc?.servers ?? [];
  let serversAfter = serversHere;
  let serverIds = new Map<string, string>();
  let serversAdded: SharedServer[] = [];
  if (take.servers && has('servers') && setup.servers) {
    const m = add ? { ...mergeServers(serversHere, setup.servers.servers), going: [] } : replaceServers(serversHere, setup.servers.servers);
    serversAfter = m.servers;
    serverIds = m.ids;
    serversAdded = m.added;
    report.servers = { added: m.added.map((s) => s.name), already: m.already.map((s) => s.name), going: m.going.map((s) => s.name), signIn: m.added.filter((s) => !s.token).map((s) => s.name) };
    if (!add || m.added.length) writes.push({ kind: 'secret', name: 'servers', value: add ? { version: 1, ...(pc.serversDoc ?? {}), servers: m.servers } : { version: 1, servers: m.servers } });
  }

  // The keys every profile shares.
  const keysHere = pc.keys ?? {};
  let keysAfter = keysHere;
  const takeKeys = take.keys && has('keys');
  if (takeKeys) {
    report.keys = { taken: [], kept: [] };
    const next: Record<string, unknown> = { ...keysHere };
    for (const name of KEY_NAMES) {
      const field = KEY_FIELD[name];
      const label = KEY_LABELS[name];
      const theirs = setup.keys?.[field];
      if (!theirs) continue;
      if (add && keysHere[field]) report.keys.kept.push(label);
      else {
        next[field] = theirs;
        report.keys.taken.push(label);
      }
    }
    // Every key the setup holds goes in; one it does not hold is left as it is on this PC.
    if (report.keys.taken.length) {
      keysAfter = next;
      writes.push({ kind: 'secret', name: 'keys', value: next });
    }
  }

  /** What a profile will read its collections and lists with, given the sign-in it ends up with. */
  const accessWith = (tracker: unknown, theirs: boolean): Access => {
    const t = trackerOf(tracker);
    const mdblistTracker = t?.provider === 'mdblist' && !!t.apiKey;
    return {
      addons: new Set(addonsAfter.filter((a) => a.enabled !== false).map((a) => a.manifest.id)),
      // A server is of use once it is switched on and signed in to.
      servers: new Set(serversAfter.filter((s) => s.enabled !== false && s.token).map((s) => s.id)),
      tmdbKey: !!keysAfter.tmdbApiKey || (opts.builtInTmdbKey ?? !!BUILT_IN_TMDB_KEY),
      mdblistKey: mdblistTracker || !!keysAfter.mdblistApiKey,
      trakt: t?.provider === 'trakt' && t.accessToken ? (theirs ? 'theirs' : 'own') : 'none',
      mdblistTheirs: mdblistTracker ? theirs : !!keysAfter.mdblistApiKey && keysAfter.mdblistApiKey !== keysHere.mdblistApiKey,
    };
  };
  const groupsTaken = new Set<SettingsGroup>();
  // A document from the setup as it is written: as it was shared (as restoring a backup writes it), unless a server in it has another id here.
  const withServerIds = (shared: unknown, mapped: { collections: Collection[]; lists: ListRow[] }) => (serverIds.size ? { ...(isObject(shared) ? shared : {}), ...mapped } : shared);
  const layoutWithServerIds = (shared: unknown, layout: LayoutDoc | null) => (serverIds.size && layout ? { ...layout, items: layout.items.map((i) => ({ ...i, key: rowKeyWithServerIds(i.key, serverIds) })) } : shared);
  /** A sign-in from the setup, written for a profile here. A tracker sign-in comes before the older PublicMetaDB key. */
  const writeSignIn = (id: string, entry: Backup['perProfile'][string]) => {
    if (entry.tracker) writes.push({ kind: 'secret', name: `tracker-${id}`, value: entry.tracker });
    else if (entry.pmdbKey) writes.push({ kind: 'secret', name: `pmdb-${id}`, value: { apiKey: entry.pmdbKey } });
  };

  if (asProfiles.length) {
    // The setup's profiles become profiles here, each with the ticked parts of its own things.
    const taken = new Set(mine.map((p) => p.id));
    const room = add ? Math.max(0, MAX_PROFILES - mine.length) : MAX_PROFILES;
    const coming = asProfiles.slice(0, room);
    report.profiles = {
      taken: coming.map((p) => p.name),
      noRoom: asProfiles.slice(room).map((p) => p.name),
      going: add ? [] : mine.filter((p) => !coming.some((x) => x.id === p.id)).map((p) => p.name),
      sameName: add ? coming.filter((p) => mine.some((x) => titleOf(x.name) === titleOf(p.name))).map((p) => p.name) : [],
    };
    const counted = { added: 0, addedLists: 0, rows: 0 };
    const landed: Profile[] = [];
    for (const p of coming) {
      const entry = setup.perProfile[p.id] ?? {};
      // Added beside the profiles here, a profile gets an id nothing here has had, so no history or document of this PC ends up under it.
      const id = add ? freshId('p', taken) : p.id;
      landed.push(add ? { ...p, id, createdAt: now } : p);
      let theirTracker: unknown = null;
      if (takeKeys && (entry.tracker || entry.pmdbKey)) {
        writeSignIn(id, entry);
        theirTracker = entry.tracker ?? { provider: 'pmdb', apiKey: entry.pmdbKey };
        report.keys!.taken.push(`${signInName(entry.tracker, entry.pmdbKey)} sign-in for ${p.name}`);
      }
      if (take.collections && entry.collections !== undefined) {
        const doc = collectionsWithServerIds(readCollectionsDoc(entry.collections), serverIds);
        // Replacing keeps the document as it was shared, as restoring a backup does.
        writes.push({ kind: 'doc', name: `collections-${id}`, value: withServerIds(entry.collections, doc) });
        counted.added += doc.collections.length;
        counted.addedLists += doc.lists.length;
        const keepsOwn = !add && id === pc.openId && !theirTracker;
        addNotes(report.notes, notesFor(doc, accessWith(theirTracker ?? (keepsOwn ? pc.tracker : null), !!theirTracker), addonName));
      }
      if (take.home && entry.home !== undefined) {
        const layout = readLayout(entry.home);
        counted.rows += layout?.items.length ?? 0;
        writes.push({ kind: 'doc', name: `home-${id}`, value: layoutWithServerIds(entry.home, layout) });
      }
      // Beside the profiles here it starts from nothing; in the place of one with the same id, from that profile's settings.
      const settings = settingsWith(entry.settings, take.settings, add ? null : pc.settingsById[id]);
      if (settings) {
        writes.push({ kind: 'doc', name: `settings-${id}`, value: settings.settings });
        for (const g of settings.taken) groupsTaken.add(g);
      }
    }
    if (take.collections && has('collections')) report.collections = { added: counted.added, addedLists: counted.addedLists, already: 0, alreadyLists: 0, going: 0, goingLists: 0 };
    if (take.home && has('home')) report.home = { rows: counted.rows };
    if (coming.length) {
      writes.push({
        kind: 'doc',
        name: 'profiles',
        value: add ? { ...pc.profilesDoc, profiles: [...mine, ...landed] } : { profiles: landed, lastActiveId: landed[0].id, autoOpenLast: setup.profiles.autoOpenLast ?? true },
      });
    }
  } else if (source) {
    // No profiles taken: the ticked parts of one profile's things go into the profile that is open.
    const entry = setup.perProfile[source.id] ?? {};
    const id = pc.openId;
    let theirTracker: unknown = null;
    if (takeKeys && (entry.tracker || entry.pmdbKey)) {
      const label = `${signInName(entry.tracker, entry.pmdbKey)} sign-in`;
      if (add && (pc.tracker || pc.pmdb)) report.keys!.kept.push(label);
      else {
        writeSignIn(id, entry);
        theirTracker = entry.tracker ?? { provider: 'pmdb', apiKey: entry.pmdbKey };
        report.keys!.taken.push(label);
      }
    }
    const access = accessWith(theirTracker ?? pc.tracker, !!theirTracker);
    let rows: [string, string][] = [];
    if (take.collections && entry.collections !== undefined) {
      const here = readCollectionsDoc(pc.collections);
      if (add) {
        const m = mergeCollections(pc.collections, collectionsWithServerIds(readCollectionsDoc(entry.collections), serverIds));
        rows = m.rows;
        report.collections = { added: m.added.length, addedLists: m.addedLists.length, already: m.already, alreadyLists: m.alreadyLists, going: 0, goingLists: 0 };
        if (m.added.length + m.addedLists.length) writes.push({ kind: 'doc', name: `collections-${id}`, value: m.doc });
        addNotes(report.notes, notesFor({ collections: m.added, lists: m.addedLists }, access, addonName));
      } else {
        const doc = readCollectionsDoc(entry.collections);
        const mapped = collectionsWithServerIds(doc, serverIds);
        report.collections = { added: doc.collections.length, addedLists: doc.lists.length, already: 0, alreadyLists: 0, going: here.collections.length, goingLists: here.lists.length };
        writes.push({ kind: 'doc', name: `collections-${id}`, value: withServerIds(entry.collections, mapped) });
        addNotes(report.notes, notesFor(mapped, access, addonName));
      }
    }
    if (take.home && entry.home !== undefined) {
      const layout = readLayout(entry.home);
      if (add) {
        // The rows of what was just added: the new collections and lists, and the catalogs of the new addons and servers.
        const owners = [...addonsAdded.map((a) => a.manifest.id), ...serversAdded.map((s) => `server:${s.id}`)];
        const all: [string, string][] = [...rows];
        for (const it of layout?.items ?? []) {
          const key = rowKeyWithServerIds(it.key, serverIds);
          if (owners.some((owner) => key.startsWith(`${owner}:`))) all.push([it.key, key]);
        }
        const m = mergeHomeLayout(pc.home, layout, all);
        report.home = { rows: m.placed };
        if (m.placed) writes.push({ kind: 'doc', name: `home-${id}`, value: m.doc });
      } else {
        report.home = { rows: layout?.items.length ?? 0 };
        writes.push({ kind: 'doc', name: `home-${id}`, value: layoutWithServerIds(entry.home, layout) });
      }
    }
    // Adding leaves the open profile's settings as they are: settings cannot be added to, only replaced.
    const settings = add ? null : settingsWith(entry.settings, take.settings, pc.settingsById[id]);
    if (settings) {
      writes.push({ kind: 'doc', name: `settings-${id}`, value: settings.settings });
      for (const g of settings.taken) groupsTaken.add(g);
    }
  }

  if (groupsTaken.size) report.settings = SETTINGS_GROUPS.filter((g) => groupsTaken.has(g));
  if (report.keys && !report.keys.taken.length && !report.keys.kept.length) delete report.keys;
  return { writes, report };
}

/**
 * Puts the ticked parts of a setup in place, adding or replacing as chosen, and returns what
 * was done. The page has to reload afterwards. Only ever called after the person saw what is
 * inside and said yes. Throws a ShareError, with nothing changed, when this PC could not be read.
 */
export async function applyShare(setup: SharedSetup, take: TakeChoice): Promise<ShareReport> {
  const plan = planShare(setup, take, await readThisPc());
  for (const w of plan.writes) await (w.kind === 'secret' ? secrets : docs).write(w.name, w.value);
  await docs.write('onboarded', true);
  // The page reloads next; nothing from before may save over what was just written.
  freezeWrites();
  return plan.report;
}

// ---------- In words ----------

const listed = (names: string[]) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
const things = (n: number) => (n === 1 ? '1 collection or list' : `${n} collections or lists`);

/**
 * A note as a sentence for the person about to take a setup. `sender` is who shared it ("Sam"),
 * for the notes that are about whose titles show.
 */
export function noteText(note: ShareNote, sender: string | null): string {
  const one = note.count === 1;
  const theirs = sender ? `${sender}’s` : 'the sender’s';
  switch (note.kind) {
    case 'addon': {
      const names = note.names ?? [];
      const which = names.length ? listed(names.slice(0, 4)) + (names.length > 4 ? ` and ${names.length - 4} more` : '') : 'an addon';
      return `${things(note.count)} ${one ? 'uses' : 'use'} catalogs from ${which}, which will not be on this PC. ${one ? 'It shows' : 'They show'} nothing from ${names.length === 1 ? 'that addon' : 'those addons'} until ${names.length === 1 ? 'it is' : 'they are'} added in Settings → Addons.`;
    }
    case 'tmdb-key':
      return `${things(note.count)} ${one ? 'needs' : 'need'} a TMDB key. Add one in Settings → Accounts.`;
    case 'mdblist-key':
      return `${things(note.count)} ${one ? 'is read' : 'are read'} from MDBList, which needs an MDBList key. Add one in Settings → Accounts.`;
    case 'sign-in':
      return `${things(note.count)} ${one ? 'is' : 'are'} a Trakt account’s own watchlist or lists. ${one ? 'It shows' : 'They show'} once Trakt is connected in Settings → Accounts, and then with that account’s titles, not ${theirs}.`;
    case 'own':
      return `${things(note.count)} ${one ? 'is' : 'are'} an account’s own watchlist or lists. Here ${one ? 'it shows' : 'they show'} your titles, not ${theirs}.`;
    default:
      return `${things(note.count)} ${one ? 'comes' : 'come'} from a media server this PC will not be signed in to. ${one ? 'It shows' : 'They show'} once you sign in to it in Settings → Media servers.`;
  }
}
