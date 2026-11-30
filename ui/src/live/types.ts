// Live TV: the shapes shared by the readers, the worker, the stores and the screens.

export type ProviderKind = 'm3u' | 'xtream';

/** What is known about an Xtream account from its last sign-in. */
export interface XtreamAccount {
  status?: string;
  /** Unix seconds; absent for an account that does not run out. */
  expires?: number;
  maxConnections?: number;
  /** The server's time zone by name (`Europe/London`), for catch-up addresses. */
  timezone?: string;
  /** Server local time minus UTC in seconds when the sign-in was read, used when the zone's name is not one this PC knows. */
  tzOffsetSec?: number;
  /** `ts`, `m3u8`: what the account may ask for. */
  formats?: string[];
}

/** A TV provider as it is saved in the open (no addresses, no sign-ins: those are in `ProviderSecret`). */
export interface Provider {
  id: string;
  kind: ProviderKind;
  name: string;
  enabled: boolean;
  addedAt: number;
  /** Sent when reading the playlist and guide, and when playing, for providers that want a certain player. */
  userAgent?: string;
  /** Xtream: the stream container asked for. `ts` unless the account only allows `m3u8`. */
  output?: 'ts' | 'm3u8';
  /** Xtream: download the whole guide (xmltv.php) instead of asking channel by channel. */
  fullGuide?: boolean;
  account?: XtreamAccount;
  /** When the channel list was last read, how many live channels it had, and what went wrong if it failed. */
  channelsAt?: number;
  channelCount?: number;
  /** Films and episodes that the playlist lists beside its channels (left out of Live TV). */
  otherCount?: number;
  channelsError?: string;
  /** When the guide was last read (M3U, or Xtream with `fullGuide`), and what went wrong if it failed. */
  guideAt?: number;
  guideError?: string;
  /** How many guide addresses the playlist itself names (so the form can say so without the secret). */
  listedGuides?: number;
  /** The ids the guides read last are kept under, so one whose address was taken away can be dropped. */
  guideSources?: string[];
}

/** The part of a provider that is a secret: kept encrypted for this Windows user. */
export interface ProviderSecret {
  /** M3U: the playlist address. */
  url?: string;
  /** M3U: guide addresses typed in (at most two). The ones the playlist names are kept apart. */
  epgUrls?: string[];
  /** M3U: guide addresses the playlist's own header named, as of the last read. */
  listedEpgUrls?: string[];
  /** Xtream: `http://host:port`, no path. */
  server?: string;
  username?: string;
  password?: string;
}

export type CatchupMode = 'default' | 'append' | 'shift' | 'flussonic' | 'xc' | 'vod';

export interface Catchup {
  mode: CatchupMode;
  /** A full address or a query to append, with the placeholders the playlist format defines. */
  source?: string;
  /** How far back the provider keeps this channel. */
  days: number;
  /** Hours to move the times in the address by (a provider whose clock is elsewhere). */
  correction?: number;
}

/** One channel, as small as it can be: tens of thousands are held at once. */
export interface Channel {
  /** Stable for the provider across refreshes (favourites and renames hang on it). */
  id: string;
  /** The provider it belongs to. Filled in when the list is loaded, not stored per channel. */
  pid: string;
  name: string;
  logo?: string;
  /** Its categories, the first being the main one. Empty for a channel in none. */
  groups: string[];
  /** The channel number the provider gives. */
  num?: number;
  /** The guide id (`tvg-id`, Xtream `epg_channel_id`) and the name to match the guide by when there is none. */
  tvgId?: string;
  tvgName?: string;
  /** M3U: the stream address. Xtream channels build theirs from `sid` and the sign-in. */
  url?: string;
  /** Xtream: the stream number. */
  sid?: number;
  /** Xtream: an address the panel says to play instead of its own. */
  direct?: string;
  catchup?: Catchup;
  /** Hours to move this channel's guide times by (`tvg-shift`). */
  shift?: number;
  userAgent?: string;
  referrer?: string;
  headers?: Record<string, string>;
  radio?: boolean;
  adult?: boolean;
}

/** A channel as the worker hands it over and as it is cached: without the provider id. */
export type StoredChannel = Omit<Channel, 'pid'>;

/** A programme in the guide. Times are Unix seconds. */
export interface Programme {
  start: number;
  stop: number;
  title: string;
  sub?: string;
  desc?: string;
  category?: string;
  /** `S2 E5`, when the guide says. */
  episode?: string;
  /** The provider's own id for the programme, used in some catch-up addresses. */
  catchupId?: string;
  /** Xtream: the provider still has this programme to play back. */
  archived?: boolean;
}

/** The key of a channel anywhere in the app: provider and channel. */
export const channelKey = (c: Pick<Channel, 'pid' | 'id'>) => `${c.pid}:${c.id}`;

export const newProviderId = () => `tv${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
