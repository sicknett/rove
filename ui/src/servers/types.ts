// Media servers (Jellyfin, Emby, Silo, Plex) as sources next to addons.
//
// Server items carry their IMDb id as ROVE's id when the server knows it, so a title is one title
// whether it comes from an addon or a server: one page, one Continue Watching entry, one tracker
// history. Items with no IMDb id use `srv:<serverId>:<itemId>`.

import type { Meta, MetaPreview, Stream } from '../addons/types';

/** Silo speaks Jellyfin's API, so it shares that adapter. */
export type ServerKind = 'jellyfin' | 'emby' | 'silo' | 'plex';

export const SERVER_KIND_NAMES: Record<ServerKind, string> = { jellyfin: 'Jellyfin', emby: 'Emby', silo: 'Silo', plex: 'Plex' };

/** One address a Plex server was listed under. */
export interface PlexConnection {
  uri: string;
  local: boolean;
  relay: boolean;
}

export interface MediaServer {
  id: string;
  kind: ServerKind;
  name: string;
  /**
   * The address in use: the one that answered last. Every request, picture and play link is made
   * from it. Which addresses it is chosen from: `localUrl` and `remoteUrl` (a server added by
   * address, or through Emby Connect) or `connections` (Plex). See addresses.ts.
   */
  url: string;
  /** The address on the home network, tried first each time ROVE starts. */
  localUrl?: string;
  /** The address from outside the home network, used when the local one does not answer. */
  remoteUrl?: string;
  token: string;
  userId?: string;
  userName?: string;
  /** Plex: the server's machine identifier. Emby through Emby Connect: its system id. */
  machineId?: string;
  /**
   * Plex: every address the server was listed under when it was added (this network, remote,
   * relay). `url` is the one that answered; the others are tried when it stops answering.
   */
  connections?: PlexConnection[];
  /**
   * Emby Connect: what the server token was exchanged from. Kept so a token the server no longer
   * accepts can be exchanged for again without asking for the Emby Connect password.
   */
  connect?: { userId: string; accessKey: string };
  /** Movie and show libraries, refreshed when ROVE starts. */
  libraries?: ServerLibrary[];
  enabled: boolean;
  /**
   * "Track only with my tracking service": ROVE neither shows this server's own resume points
   * and watched marks nor tells the server what was played.
   */
  trackOnly?: boolean;
  /** A row on Home with this server's libraries and collections as tiles (homeRow.ts). */
  homeRow?: boolean;
  /** The profiles that row has been put into, so one that deletes it does not get it back. */
  homeRowIn?: string[];
  /** The profiles this sign-in is for. Absent or empty: every profile. */
  profiles?: string[];
  addedAt: number;
}

/** What a sign-in hands to the store: everything but what the store decides. */
export type NewServer = Omit<MediaServer, 'id' | 'addedAt' | 'enabled'>;

export interface ServerLibrary {
  id: string;
  name: string;
  type: 'movie' | 'series' | 'mixed';
  /** The library's own picture, when its address needs no token (Jellyfin, Emby). */
  image?: string;
}

export interface ServerItemPreview extends MetaPreview {
  /** The item on the server, for playback and reporting. */
  serverItemId: string;
  /** 0..1 when the server has a resume point. */
  progress?: number;
}

/** A collection (Jellyfin and Emby call it a box set) or a video playlist on a server. */
export interface ServerList {
  id: string;
  kind: 'collection' | 'playlist';
  name: string;
  /** How many items the server counts in it (a playlist counts episodes, which ROVE shows as their shows). */
  itemCount?: number;
  poster?: string;
}

/** One page of a server list. `next` is the offset of the page after it, or null at the end. */
export interface ServerListPage {
  items: ServerItemPreview[];
  next: number | null;
}

/**
 * One movie or show a server has, as the library index keeps it: the server's item, the ids other
 * services know the title by, and enough to build its pictures.
 */
export interface LibraryEntry {
  /** The item's id on the server. */
  item: string;
  type: 'movie' | 'series';
  imdb?: string;
  tmdb?: number;
  tvdb?: number;
  /** Jellyfin and Emby: the poster's image tag. Plex: the poster's path. */
  poster?: string;
  /** Jellyfin and Emby: the backdrop's image tag. Plex: the backdrop's path. */
  backdrop?: string;
  /** Jellyfin and Emby: the logo's image tag. Plex: the logo's address. */
  logo?: string;
}

export type PlaybackReport = 'start' | 'progress' | 'pause' | 'stop';

export interface ServerAdapter {
  kind: ServerKind;
  libraries(s: MediaServer): Promise<ServerLibrary[]>;
  /** One page of a library, newest additions first by default. */
  items(s: MediaServer, libraryId: string, offset: number, limit: number): Promise<ServerItemPreview[]>;
  recentlyAdded(s: MediaServer, limit: number): Promise<ServerItemPreview[]>;
  /** The server's own continue watching (resume points). */
  resume(s: MediaServer, limit: number): Promise<ServerItemPreview[]>;
  search(s: MediaServer, query: string, limit: number): Promise<ServerItemPreview[]>;
  /** The server's collections and video playlists: collections first, each group by name. */
  lists(s: MediaServer): Promise<ServerList[]>;
  /** One page of a collection or playlist, in the server's order. Episodes stand for their show. */
  listItems(s: MediaServer, list: Pick<ServerList, 'id' | 'kind'>, offset: number, limit: number): Promise<ServerListPage>;
  /** Full details for a server-only item (`srv:` ids), with episodes for shows. */
  meta(s: MediaServer, itemId: string): Promise<Meta | null>;
  /** The server's own item for a title or episode identified by IMDb id, if it has it. */
  findByImdb(s: MediaServer, imdbId: string, type: 'movie' | 'series', season?: number, episode?: number): Promise<string | null>;
  /** Direct-play streams for an item (one per version/file). */
  streams(s: MediaServer, itemId: string): Promise<Stream[]>;
  report(s: MediaServer, itemId: string, what: PlaybackReport, positionS: number, durationS: number): Promise<void>;
  setWatched(s: MediaServer, itemId: string, watched: boolean): Promise<void>;
  /** Every movie and show the signed-in user can see, for the library index. Read in pages. */
  scan(s: MediaServer): Promise<LibraryEntry[]>;
  /**
   * Asks `url` whether this server is there, without signing in. Resolves when it is; rejects
   * with a ServerError that says why not (nothing answered, too slow, another server).
   */
  ping(s: Pick<MediaServer, 'kind' | 'name' | 'machineId'>, url: string, timeoutMs: number): Promise<void>;
  /** Addresses of a title's pictures on the server, from what the index kept. */
  art(s: MediaServer, entry: LibraryEntry): { poster?: string; background?: string; logo?: string };
}

export function serverItemId(serverId: string, itemId: string) {
  return `srv:${serverId}:${itemId}`;
}

export function parseServerId(id: string): { serverId: string; itemId: string } | null {
  const m = /^srv:([^:]+):(.+)$/.exec(id);
  return m ? { serverId: m[1], itemId: m[2] } : null;
}
