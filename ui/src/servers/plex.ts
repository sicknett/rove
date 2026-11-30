// Plex. Sign in through plex.tv with a PIN (the user approves ROVE in the browser), then pick
// from the account's servers; each arrives with every address it can be reached at, and ROVE
// uses the first that answers (this network, then direct from outside, then Plex's relay).
// Playback is direct play of the file; the timeline is reported so Plex keeps resume points.
//
// The plex.tv calls follow Plex's own description ("Authenticating with Plex" on
// developer.plex.tv/pms, the token flow it calls traditional): a PIN from
// POST plex.tv/api/v2/pins?strong=true, the approval page at app.plex.tv/auth#?clientID&code,
// the PIN read again about once a second until it carries `authToken`, and the account's servers
// from clients.plex.tv/api/v2/resources with their `accessToken` and connections.

import type { Meta, Stream, Video } from '../addons/types';
import { cached, resolutionLabel, roveDeviceId, ServerError, serverFetch, serviceBase, sizeLabel } from './http';
import { scanLibrary, titleIndex } from './scan';
import { serverItemId, type LibraryEntry, type MediaServer, type PlaybackReport, type PlexConnection, type ServerAdapter, type ServerItemPreview, type ServerLibrary, type ServerList } from './types';

const plexTv = () => serviceBase('plexTv', 'https://plex.tv/api/v2');
/** Where Plex's description asks for the list of servers; plex.tv answers the same call. */
const plexClients = () => serviceBase('plexClients', 'https://clients.plex.tv/api/v2');
const plexAuthPage = () => serviceBase('plexAuth', 'https://app.plex.tv/auth');

async function plexHeaders(token?: string): Promise<Record<string, string>> {
  return {
    'X-Plex-Product': 'ROVE',
    'X-Plex-Version': '0.1',
    'X-Plex-Client-Identifier': await roveDeviceId(),
    'X-Plex-Platform': 'Windows',
    'X-Plex-Device': 'Windows',
    'X-Plex-Device-Name': 'ROVE',
    ...(token ? { 'X-Plex-Token': token } : {}),
  };
}

const q = (params: Record<string, string | number | boolean | undefined>) => {
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') out.set(k, String(v));
  return out.toString();
};

async function pms<T>(s: Pick<MediaServer, 'url' | 'token' | 'name'>, path: string, opts: { method?: 'GET' | 'PUT' | 'POST' | 'DELETE'; timeoutMs?: number; page?: { start: number; size: number } } = {}): Promise<T> {
  const headers = await plexHeaders(s.token);
  if (opts.page) {
    headers['X-Plex-Container-Start'] = String(opts.page.start);
    headers['X-Plex-Container-Size'] = String(opts.page.size);
  }
  return serverFetch<T>({ url: `${s.url}${path}`, method: opts.method, headers, service: s.name || 'Plex', timeoutMs: opts.timeoutMs });
}

// ---------- Sign-in ----------

/**
 * Where a sign-in stands. It starts `pending` and ends in one of the others, which nothing
 * changes afterwards: approved in the browser (with the account's token), run out, called off
 * here, or plex.tv could not be reached for the whole time it was valid.
 */
export type PlexPinState = { status: 'pending' } | { status: 'approved'; token: string } | { status: 'expired' } | { status: 'cancelled' };

export type PlexPinEvent =
  /** plex.tv answered a read of the PIN: with the token once it is approved, without it until then. */
  | { type: 'read'; authToken?: string | null }
  /** plex.tv no longer knows the PIN (it answers 404 once it has run out). */
  | { type: 'gone' }
  /** Time passed. */
  | { type: 'clock'; now: number; expiresAt: number }
  | { type: 'cancel' };

/** What a sign-in becomes when something happens to it. A sign-in that has ended stays as it ended. */
export function plexPinStep(state: PlexPinState, event: PlexPinEvent): PlexPinState {
  if (state.status !== 'pending') return state;
  switch (event.type) {
    case 'read':
      return event.authToken ? { status: 'approved', token: event.authToken } : state;
    case 'gone':
      return { status: 'expired' };
    case 'clock':
      return event.now >= event.expiresAt ? { status: 'expired' } : state;
    case 'cancel':
      return { status: 'cancelled' };
  }
}

export interface PlexPin {
  code: string;
  /** The page to approve ROVE on. */
  authUrl: string;
  /** When plex.tv stops accepting the PIN. */
  expiresAt: number;
  state: () => PlexPinState;
  /** How it ended. Never rejects. */
  done: Promise<Exclude<PlexPinState, { status: 'pending' }>>;
  cancel: () => void;
}

/** Plex asks for the PIN to be read about once a second. */
const PIN_POLL_MS = 1000;
/** Used when plex.tv does not say how long the PIN lasts. */
const PIN_LIFETIME_S = 15 * 60;

interface PinAnswer {
  id: number;
  code: string;
  expiresIn?: number;
  authToken?: string | null;
}

export async function startPlexSignIn(): Promise<PlexPin> {
  const headers = await plexHeaders();
  const pin = await serverFetch<PinAnswer>({ url: `${plexTv()}/pins?strong=true`, method: 'POST', headers, service: 'Plex' });
  if (!pin?.id || !pin.code) throw new ServerError('Plex did not start a sign-in. Try again.');
  const authUrl = `${plexAuthPage()}#?${q({ clientID: headers['X-Plex-Client-Identifier'], code: pin.code, 'context[device][product]': 'ROVE' })}`;
  const expiresAt = Date.now() + (Number(pin.expiresIn) > 0 ? Number(pin.expiresIn) : PIN_LIFETIME_S) * 1000;
  let state: PlexPinState = { status: 'pending' };
  const now = (): PlexPinState => state;
  const pending = () => now().status === 'pending';
  const waiting: { wake: (() => void) | null } = { wake: null };
  const apply = (event: PlexPinEvent) => void (state = plexPinStep(state, event));

  const done = (async () => {
    while (pending()) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, PIN_POLL_MS);
        waiting.wake = () => (clearTimeout(timer), resolve());
      });
      waiting.wake = null;
      apply({ type: 'clock', now: Date.now(), expiresAt });
      if (!pending()) break;
      try {
        const answer = await serverFetch<PinAnswer>({ url: `${plexTv()}/pins/${pin.id}`, headers, service: 'Plex', timeoutMs: 10000 });
        apply({ type: 'read', authToken: answer?.authToken });
      } catch (e) {
        // A PIN plex.tv no longer has is over. Anything else (the network dropped for a moment)
        // is tried again until the PIN runs out.
        if (e instanceof ServerError && e.status === 404) apply({ type: 'gone' });
      }
    }
    return now() as Exclude<PlexPinState, { status: 'pending' }>;
  })();

  return {
    code: pin.code,
    authUrl,
    expiresAt,
    state: now,
    done,
    cancel() {
      apply({ type: 'cancel' });
      waiting.wake?.();
    },
  };
}

/** Who a plex.tv token belongs to, for telling two people's sign-ins to one server apart. */
export async function plexAccount(accountToken: string): Promise<{ id?: string; name?: string }> {
  const u = await serverFetch<{ id?: number | string; uuid?: string; username?: string; title?: string; friendlyName?: string }>({ url: `${plexTv()}/user`, headers: await plexHeaders(accountToken), service: 'Plex', timeoutMs: 10000 });
  const id = u?.id ?? u?.uuid;
  return { id: id !== undefined && id !== '' ? String(id) : undefined, name: u?.friendlyName || u?.title || u?.username || undefined };
}

interface Resource {
  name: string;
  clientIdentifier: string;
  provides?: string;
  owned?: boolean;
  accessToken?: string;
  sourceTitle?: string | null;
  connections?: { uri: string; local: boolean; relay: boolean; protocol?: string }[];
}

export interface PlexServerChoice {
  name: string;
  machineId: string;
  owned: boolean;
  /** Whose server it is, when it is shared with this account. */
  owner?: string;
  token: string;
  connections: PlexConnection[];
}

export async function plexServers(accountToken: string): Promise<PlexServerChoice[]> {
  const headers = await plexHeaders(accountToken);
  const ask = (base: string) => serverFetch<Resource[]>({ url: `${base}/resources?includeHttps=1&includeRelay=1&includeIPv6=1`, headers, service: 'Plex' });
  let list: Resource[] | null;
  try {
    list = await ask(plexClients());
  } catch (e) {
    // A refused token is refused everywhere. Anything else: plex.tv itself has the same list.
    if (e instanceof ServerError && e.reason === 'auth') throw e;
    list = await ask(plexTv());
  }
  return (Array.isArray(list) ? list : [])
    .filter((r) => r && r.clientIdentifier && (r.provides ?? '').split(',').includes('server'))
    .map((r) => ({
      name: r.name,
      machineId: r.clientIdentifier,
      owned: !!r.owned,
      owner: r.owned ? undefined : r.sourceTitle || undefined,
      token: r.accessToken ?? accountToken,
      connections: (r.connections ?? []).filter((c) => c && c.uri).map(({ uri, local, relay }) => ({ uri: uri.replace(/\/+$/, ''), local: !!local, relay: !!relay })),
    }));
}

/**
 * The addresses plex.tv lists for a saved server right now, or null when it cannot say (the
 * saved token is a shared server's own, which plex.tv does not take, or plex.tv is unreachable).
 * A server's address changes when it or its router restarts; plex.tv always has the current ones.
 */
export async function currentPlexConnections(s: Pick<MediaServer, 'token' | 'machineId'>): Promise<PlexConnection[] | null> {
  if (!s.machineId) return null;
  const listed = (await plexServers(s.token).catch(() => [])).find((c) => c.machineId === s.machineId);
  return listed?.connections.length ? listed.connections : null;
}

// ---------- Items ----------

interface PlexItem {
  ratingKey: string;
  key?: string;
  type: string;
  title: string;
  year?: number;
  summary?: string;
  thumb?: string;
  art?: string;
  grandparentRatingKey?: string;
  grandparentTitle?: string;
  grandparentThumb?: string;
  grandparentArt?: string;
  parentIndex?: number;
  index?: number;
  originallyAvailableAt?: string;
  duration?: number;
  viewOffset?: number;
  audienceRating?: number;
  rating?: number;
  contentRating?: string;
  addedAt?: number;
  Guid?: { id: string }[];
  Genre?: { tag: string }[];
  Role?: { tag: string; role?: string; thumb?: string }[];
  Director?: { tag: string }[];
  Image?: { type: string; url: string }[];
  Media?: PlexMedia[];
  /** On a collection: what it holds (`movie`, `show`, …). */
  subtype?: string;
  /** On a playlist: `video`, `audio` or `photo`. */
  playlistType?: string;
  childCount?: number | string;
  leafCount?: number | string;
  /** A playlist's picture, made from its items. */
  composite?: string;
}

interface PlexMedia {
  id: number;
  videoResolution?: string;
  width?: number;
  height?: number;
  videoCodec?: string;
  audioCodec?: string;
  audioChannels?: number;
  bitrate?: number;
  container?: string;
  videoDynamicRange?: string;
  Part?: { key: string; file?: string; size?: number }[];
}

type Container<T = PlexItem> = { MediaContainer?: { Metadata?: T[]; Directory?: { key: string; title: string; type: string }[]; Hub?: { type: string; Metadata?: PlexItem[] }[]; size?: number; totalSize?: number } };

function photo(s: MediaServer, path: string | undefined, w: number, h: number) {
  if (!path) return undefined;
  return `${s.url}/photo/:/transcode?${q({ width: w, height: h, minSize: 1, upscale: 1, url: path, 'X-Plex-Token': s.token })}`;
}

const imdbOf = (it: PlexItem) => it.Guid?.map((g) => /^imdb:\/\/(tt\d+)/.exec(g.id)?.[1]).find(Boolean);
const tmdbOf = (it: PlexItem) => {
  const id = it.Guid?.map((g) => /^tmdb:\/\/(\d+)/.exec(g.id)?.[1]).find(Boolean);
  return id ? Number(id) : undefined;
};
const tvdbOf = (it: PlexItem) => {
  const id = it.Guid?.map((g) => /^tvdb:\/\/(\d+)/.exec(g.id)?.[1]).find(Boolean);
  return id ? Number(id) : undefined;
};

function preview(s: MediaServer, it: PlexItem): ServerItemPreview | null {
  if (it.type === 'episode' && it.grandparentRatingKey) {
    return {
      id: serverItemId(s.id, it.grandparentRatingKey),
      type: 'series',
      name: it.grandparentTitle ?? it.title,
      poster: photo(s, it.grandparentThumb, 342, 513),
      background: photo(s, it.grandparentArt, 1920, 1080),
      serverItemId: it.grandparentRatingKey,
      progress: it.viewOffset && it.duration ? it.viewOffset / it.duration : undefined,
    };
  }
  if (it.type !== 'movie' && it.type !== 'show') return null;
  const imdb = imdbOf(it);
  const logo = it.Image?.find((i) => i.type === 'clearLogo')?.url;
  return {
    id: imdb ?? serverItemId(s.id, it.ratingKey),
    type: it.type === 'movie' ? 'movie' : 'series',
    name: it.title,
    poster: photo(s, it.thumb, 342, 513),
    background: photo(s, it.art, 1920, 1080),
    logo: logo ? photo(s, logo, 800, 310) : undefined,
    description: it.summary,
    releaseInfo: it.year ? String(it.year) : undefined,
    year: it.year,
    imdbRating: it.audienceRating ? it.audienceRating.toFixed(1) : it.rating ? it.rating.toFixed(1) : undefined,
    genres: it.Genre?.map((g) => g.tag),
    serverItemId: it.ratingKey,
    progress: it.viewOffset && it.duration ? it.viewOffset / it.duration : undefined,
  };
}

function previews(s: MediaServer, items: PlexItem[] | undefined) {
  const seen = new Set<string>();
  const out: ServerItemPreview[] = [];
  for (const it of items ?? []) {
    const p = preview(s, it);
    if (p && !seen.has(p.id)) {
      seen.add(p.id);
      out.push(p);
    }
  }
  return out;
}

/** How many titles one request of a full read asks for. */
const SCAN_PAGE = 500;

/** Every movie and show in the server's libraries, with the ids other services know them by. */
async function scan(s: MediaServer): Promise<LibraryEntry[]> {
  const sections = await plexAdapter.libraries(s);
  const out: LibraryEntry[] = [];
  for (const lib of sections) {
    for (let start = 0; ; start += SCAN_PAGE) {
      const r = await pms<Container>(s, `/library/sections/${lib.id}/all?${q({ includeGuids: 1, excludeFields: 'summary,tagline' })}`, { timeoutMs: 60000, page: { start, size: SCAN_PAGE } });
      const items = r?.MediaContainer?.Metadata ?? [];
      for (const it of items) {
        if (it.type !== 'movie' && it.type !== 'show') continue;
        out.push({
          item: it.ratingKey,
          type: it.type === 'movie' ? 'movie' : 'series',
          imdb: imdbOf(it),
          tmdb: tmdbOf(it),
          tvdb: tvdbOf(it),
          poster: it.thumb,
          backdrop: it.art,
          logo: it.Image?.find((i) => i.type === 'clearLogo')?.url,
        });
      }
      const total = r?.MediaContainer?.totalSize;
      // The server's count when it gives one, else a short page, ends the library.
      if (items.length < SCAN_PAGE || (typeof total === 'number' && start + items.length >= total)) break;
    }
  }
  return out;
}

/** Every movie and show on the server by IMDb id (and back), from a read at most ten minutes old. */
async function imdbIndex(s: MediaServer) {
  return titleIndex(await scanLibrary(s, scan));
}

async function unify(s: MediaServer, items: ServerItemPreview[]) {
  if (!items.some((p) => p.id.startsWith('srv:'))) return items;
  const index = await imdbIndex(s).catch(() => null);
  if (!index) return items;
  const seen = new Set<string>();
  return items
    .map((p) => {
      const imdb = p.id.startsWith('srv:') ? index.byItem.get(p.serverItemId) : undefined;
      return imdb ? { ...p, id: imdb } : p;
    })
    .filter((p) => !seen.has(p.id) && !!seen.add(p.id));
}

const leavesCache = cached<PlexItem[]>(5 * 60 * 1000);
function episodesOf(s: MediaServer, showKey: string) {
  return leavesCache(`${s.id}:${showKey}`, async () => (await pms<Container>(s, `/library/metadata/${showKey}/allLeaves`))?.MediaContainer?.Metadata ?? []);
}

function streamFor(s: MediaServer, m: PlexMedia, many: boolean): Stream | null {
  const part = m.Part?.[0];
  if (!part) return null;
  const res = resolutionLabel(m.width, m.height) || (m.videoResolution ? (/^\d+$/.test(m.videoResolution) ? `${m.videoResolution}p` : m.videoResolution.toUpperCase()) : '');
  const hdr = m.videoDynamicRange && m.videoDynamicRange !== 'SDR' ? m.videoDynamicRange : '';
  const parts = [res, hdr, m.videoCodec?.toUpperCase(), m.audioCodec?.toUpperCase(), sizeLabel(part.size)].filter(Boolean);
  const file = part.file?.split(/[\\/]/).pop();
  return {
    url: `${s.url}${part.key}?${q({ 'X-Plex-Token': s.token })}`,
    name: `${s.name}${res ? `\n${res}` : ''}`,
    title: `${many && file ? `${file}\n` : ''}${parts.join(' · ')}`,
    behaviorHints: { filename: file, videoSize: part.size, notWebReady: true },
  };
}

export const plexAdapter: ServerAdapter = {
  kind: 'plex',

  async libraries(s) {
    const r = await pms<Container>(s, '/library/sections');
    return (r?.MediaContainer?.Directory ?? [])
      .filter((d) => d.type === 'movie' || d.type === 'show')
      .map<ServerLibrary>((d) => ({ id: d.key, name: d.title, type: d.type === 'movie' ? 'movie' : 'series' }));
  },

  async items(s, libraryId, offset, limit) {
    const r = await pms<Container>(s, `/library/sections/${libraryId}/all?${q({ sort: 'addedAt:desc', includeGuids: 1 })}`, { page: { start: offset, size: limit } });
    return previews(s, r?.MediaContainer?.Metadata);
  },

  async recentlyAdded(s, limit) {
    const libs = await plexAdapter.libraries(s);
    const pages = await Promise.all(
      libs.map((l) => pms<Container>(s, `/library/sections/${l.id}/all?${q({ sort: 'addedAt:desc', includeGuids: 1 })}`, { page: { start: 0, size: limit } }).catch(() => null)),
    );
    const all = pages.flatMap((p) => p?.MediaContainer?.Metadata ?? []).sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0));
    return previews(s, all).slice(0, limit);
  },

  async resume(s, limit) {
    const r = await pms<Container>(s, `/hubs/continueWatching?${q({ includeGuids: 1, count: limit })}`).catch(() => null);
    const items = r?.MediaContainer?.Hub?.flatMap((h) => h.Metadata ?? []) ?? r?.MediaContainer?.Metadata ?? [];
    return unify(s, previews(s, items));
  },

  async search(s, query, limit) {
    const r = await pms<Container>(s, `/hubs/search?${q({ query, limit, includeGuids: 1 })}`);
    const items = (r?.MediaContainer?.Hub ?? []).filter((h) => h.type === 'movie' || h.type === 'show').flatMap((h) => h.Metadata ?? []);
    return previews(s, items);
  },

  async lists(s) {
    const count = (n: number | string | undefined) => (Number(n) > 0 ? Number(n) : undefined);
    const libs = s.libraries?.length ? s.libraries : await plexAdapter.libraries(s);
    // A library whose collections cannot be read does not hide the others, or the playlists.
    const [playlists, ...perLibrary] = await Promise.all([
      pms<Container>(s, `/playlists?${q({ playlistType: 'video' })}`).catch(() => null),
      ...libs.map((l) => pms<Container>(s, `/library/sections/${l.id}/collections`).catch(() => null)),
    ]);
    if (!playlists && perLibrary.every((r) => !r)) throw new ServerError(`${s.name || 'Plex'} could not be reached.`);
    const byName = (a: ServerList, b: ServerList) => a.name.localeCompare(b.name);
    const collections = perLibrary
      .flatMap((r) => r?.MediaContainer?.Metadata ?? [])
      .filter((c) => !c.subtype || c.subtype === 'movie' || c.subtype === 'show')
      .map<ServerList>((c) => ({ id: c.ratingKey, kind: 'collection', name: c.title, itemCount: count(c.childCount), poster: photo(s, c.thumb, 342, 513) }));
    const lists = (playlists?.MediaContainer?.Metadata ?? [])
      .filter((p) => !p.playlistType || p.playlistType === 'video')
      .map<ServerList>((p) => ({ id: p.ratingKey, kind: 'playlist', name: p.title, itemCount: count(p.leafCount), poster: photo(s, p.composite ?? p.thumb, 342, 513) }));
    return [...collections.sort(byName), ...lists.sort(byName)];
  },

  async listItems(s, list, offset, limit) {
    const page = { page: { start: offset, size: limit } };
    const query = q({ includeGuids: 1 });
    let r: Container | null;
    if (list.kind === 'playlist') r = await pms<Container>(s, `/playlists/${list.id}/items?${query}`, page);
    else {
      // Plex documents `/items`; servers from before that path answer `/children`.
      r = await pms<Container>(s, `/library/collections/${list.id}/items?${query}`, page).catch((e) => {
        if (e instanceof ServerError && e.status === 404) return pms<Container>(s, `/library/collections/${list.id}/children?${query}`, page);
        throw e;
      });
    }
    const raw = r?.MediaContainer?.Metadata ?? [];
    const end = offset + raw.length;
    const total = r?.MediaContainer?.totalSize;
    const more = typeof total === 'number' ? end < total : raw.length >= limit;
    return { items: await unify(s, previews(s, raw)), next: more && raw.length ? end : null };
  },

  async meta(s, itemId) {
    const r = await pms<Container>(s, `/library/metadata/${itemId}?${q({ includeGuids: 1 })}`);
    const it = r?.MediaContainer?.Metadata?.[0];
    const p = it && preview(s, it);
    if (!it || !p) return null;
    const meta: Meta = {
      ...p,
      id: serverItemId(s.id, it.ratingKey),
      released: it.originallyAvailableAt,
      runtime: it.duration ? `${Math.round(it.duration / 60000)} min` : undefined,
      cast: it.Role?.map((x) => x.tag),
      director: it.Director?.map((x) => x.tag),
      app_extras: { certification: it.contentRating, cast: it.Role?.slice(0, 30).map((x) => ({ name: x.tag, character: x.role, photo: x.thumb })) },
      imdb_id: imdbOf(it),
      moviedb_id: tmdbOf(it),
    };
    if (it.type === 'show') {
      meta.videos = (await episodesOf(s, it.ratingKey)).map<Video>((e) => ({
        id: serverItemId(s.id, e.ratingKey),
        title: e.title,
        season: e.parentIndex ?? 1,
        episode: e.index,
        released: e.originallyAvailableAt,
        overview: e.summary,
        thumbnail: photo(s, e.thumb, 640, 360),
        runtime: e.duration ? Math.round(e.duration / 60000) : undefined,
      }));
    }
    return meta;
  },

  async findByImdb(s, imdbId, type, season, episode) {
    const index = await imdbIndex(s);
    const key = index.byImdb.get(`${type}:${imdbId}`);
    if (!key) return null;
    if (type === 'movie') return key;
    if (season === undefined || episode === undefined) return null;
    return (await episodesOf(s, key)).find((e) => (e.parentIndex ?? 1) === season && e.index === episode)?.ratingKey ?? null;
  },

  async streams(s, itemId) {
    const r = await pms<Container>(s, `/library/metadata/${itemId}`);
    const media = r?.MediaContainer?.Metadata?.[0]?.Media ?? [];
    return media.map((m) => streamFor(s, m, media.length > 1)).filter((x): x is Stream => !!x);
  },

  async report(s, itemId, what, positionS, durationS) {
    const state: Record<PlaybackReport, string> = { start: 'playing', progress: 'playing', pause: 'paused', stop: 'stopped' };
    await pms(s, `/:/timeline?${q({ ratingKey: itemId, key: `/library/metadata/${itemId}`, state: state[what], time: Math.round(positionS * 1000), duration: durationS > 0 ? Math.round(durationS * 1000) : undefined })}`);
  },

  async setWatched(s, itemId, watched) {
    await pms(s, `/:/${watched ? 'scrobble' : 'unscrobble'}?${q({ identifier: 'com.plexapp.plugins.library', key: itemId })}`);
  },

  scan,

  art(s, entry) {
    return { poster: photo(s, entry.poster, 342, 513), background: photo(s, entry.backdrop, 1920, 1080), logo: photo(s, entry.logo, 800, 310) };
  },

  async ping(s, url, timeoutMs) {
    // `/identity` answers without a token, so a refused sign-in is not mistaken for a dead address.
    const r = await serverFetch<{ MediaContainer?: { machineIdentifier?: string } }>({ url: `${url.replace(/\/+$/, '')}/identity`, headers: await plexHeaders(), service: s.name || 'Plex', timeoutMs });
    const machine = r && typeof r === 'object' ? r.MediaContainer?.machineIdentifier : undefined;
    if (!machine) throw new ServerError(`${url} is not a Plex server.`, undefined, 'not-server');
    if (s.machineId && machine !== s.machineId) throw new ServerError(`Another Plex server answers at ${url}.`, undefined, 'not-server');
  },
};
