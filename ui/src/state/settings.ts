// Per-profile preferences, with defaults for anything not set yet.

import { create } from 'zustand';
import { debouncedWriter, docs } from '../lib/native';
import { migrateSubtitleSettings } from '../player/subtitles/migrate';
import { profileDoc } from './profiles';

export type AutoPlayMode = 'off' | 'first' | 'binge' | 'regex';
export type SkipMode = 'off' | 'button' | 'auto';
/** When subtitles come on by themselves. Saved as 'foreign' until 0.3.1, now 'auto' (player/subtitles/migrate.ts). */
export type SubtitleMode = 'off' | 'forced' | 'auto' | 'always';
/** Which kind of track is preferred among those in the chosen language. */
export type SubtitleType = 'standard' | 'sdh' | 'forced';
/** Anime only: the original audio with subtitles, or the dub (the usual audio languages). */
export type AnimeAudio = 'original' | 'dub';
/** A built-in place subtitles are searched for on the web (player/subtitles/). */
export type SubtitleSourceId = 'opensubtitles' | 'subdl';
/** The highest resolution a source may have to be picked without asking. */
export type ResolutionCap = 'any' | '4K' | '1080p' | '720p' | '480p';
/** The kinds of provider sources come from. */
export type ProviderKind = 'servers' | 'addons';
/** What sources can be sorted by when the person orders them (sources/order.ts). */
export type SortRule = 'provider' | 'cached' | 'resolution' | 'hdr' | 'sizeDesc' | 'sizeAsc' | 'seeders';

/** A face every Windows PC has. The player has no fonts of its own, only the ones installed. */
export const DEFAULT_SUBTITLE_FONT = 'Segoe UI';

/**
 * The subtitle font in effect. "Inter" was the default once, but the player never had it (it is
 * this page's font, not one installed in Windows), so it means the default.
 */
export const subtitleFont = (saved: string | undefined) => (!saved || saved === 'Inter' ? DEFAULT_SUBTITLE_FONT : saved);

export interface Settings {
  appearance: {
    accent: 'sage' | 'mist' | 'sand' | 'rose' | 'sky';
    cardSize: 'small' | 'medium' | 'large';
    showRatings: boolean;
    heroEnabled: boolean;
    heroTrailers: boolean;
    /** Trailers start by themselves after a moment on a title, or only under the pointer. */
    heroTrailerStart: 'auto' | 'hover';
    /** What the banner features: the rows (starred ones first), or the user's own titles. */
    heroSource: 'auto' | 'continue' | 'watchlist';
    reduceMotion: boolean;
    /** Where the main navigation sits. */
    navPosition: 'left' | 'top';
    landscapeContinueWatching: boolean;
    /** Home rows made from what the profile watches (recs/): Top picks, Because you watched, Top 10s and the rest. One switch for all of them. */
    smartRows: boolean;
    /** Resting the pointer on a poster in a row widens it into a preview that plays the title's trailer. */
    hoverPreview: boolean;
    /** The title's name under each poster. */
    showTitles: boolean;
    /** The release year under each poster. */
    showYear: boolean;
    /** A Continue Watching card of a show says how many aired episodes are left to watch. */
    episodesLeft: boolean;
    /** How long the pointer rests on a poster before it opens into its preview, in seconds. */
    previewDelay: 0.5 | 1 | 2 | 3;
    /** Trailers (a poster's preview, the banner) start without sound. */
    trailersMuted: boolean;
    /** The language trailers are wanted in (`en`, `de`). English stands in when a title has none in it. */
    trailerLanguage: string;
    /** Where trailers come from: IMDb's own file first (YouTube when it has none), or YouTube only. */
    trailerSource: 'imdb' | 'youtube';
  };
  playback: {
    autoPlayNext: boolean;
    nextCountdownSec: number;
    /** Show the next-episode card this many seconds before the end when no credits marker exists. */
    nextLeadSec: number;
    stillWatchingAfter: number;
    skipIntro: SkipMode;
    skipRecap: SkipMode;
    skipCredits: SkipMode;
    resume: 'ask' | 'resume' | 'start';
    hwdec: 'auto-safe' | 'no';
    seekStepSec: number;
    rememberVolume: boolean;
    /** The next episode starts only when this one has run to its end, not after a countdown at the credits. */
    nextWaitForEnd: boolean;
    /** Say so when a film has a scene during or after its credits. */
    creditsSceneAlert: boolean;
    /** Offer a few titles to watch next when a film or a series ends. */
    endSuggestions: boolean;
    /** While a stream opens: a progress line and what is happening. Off shows the logo alone. */
    loadingStatus: boolean;
    /** A Continue Watching card plays at once. Off opens the title's page instead. */
    continuePlays: boolean;
  };
  sources: {
    autoPlay: AutoPlayMode;
    regex: string;
    pickerTimeoutSec: number;
    reuseLinkHours: number;
    preferBingeGroup: boolean;
    externalPlayer: string;
    /** Sources above this are not picked without asking, and are listed below the rest. */
    maxResolution: ResolutionCap;
    /** An HDR source is picked ahead of the others when there is one. */
    preferHdr: boolean;
    /** Sources named as Dolby Vision are never picked without asking. */
    avoidDolbyVision: boolean;
    /** Sources are listed in the person's order (the four below) instead of each addon's own. */
    customOrder: boolean;
    /** Which kind of provider comes first. */
    kindOrder: ProviderKind[];
    /** Provider ids (an addon's id, `server:<id>`) in the person's order. Ones not listed follow, as installed. */
    providerOrder: string[];
    /** What sources are sorted by, most important first. */
    sortRules: SortRule[];
    /** At most this many sources from one provider. 0 lists them all. */
    perProviderLimit: number;
  };
  languages: {
    audio: string[];
    subtitles: string[];
    subtitleMode: SubtitleMode;
    subtitleType: SubtitleType;
    animeAudio: AnimeAudio;
    /** The web subtitle sources in the order they are asked and listed; `on` switches one off without losing its place. */
    onlineSources: { id: SubtitleSourceId; on: boolean }[];
    /** Take the best web match by itself when subtitles are wanted and the file and the addons have none. */
    onlineAuto: boolean;
  };
  subtitleStyle: {
    size: number;
    color: string;
    outlineColor: string;
    /** How thick the edge is: the outline's width and the drop shadow's distance. */
    outlineSize: number;
    edge: 'none' | 'outline' | 'shadow' | 'both';
    background: 'none' | 'shadow' | 'box';
    /** How dark the soft shadow or the box is, 0 to 100. */
    backgroundOpacity: number;
    weight: 'regular' | 'medium' | 'bold';
    marginY: number;
    font: string;
    /** The timing offset every video starts with, in milliseconds (positive shows subtitles later). */
    delayMs: number;
    /** Styled subtitles (ASS/SSA) keep their author's fonts, colours and positions. */
    keepStyling: boolean;
  };
  audio: {
    delayMs: number;
    passthrough: boolean;
    volumeMax: number;
    normalize: boolean;
  };
  /** How this profile uses the media servers' libraries (servers/library.ts). */
  servers: {
    /** Search asks the media servers too. */
    search: boolean;
    /** A mark on posters of titles that are on one of the servers. */
    badge: boolean;
    /** Rows, search results and Discover show only titles that are on one of the servers. */
    onlyMine: boolean;
    /** Titles a server has are shown with its posters, backdrops and logos. */
    artwork: boolean;
  };
  /** The app as a whole: what it opens on, its navigation, what it tells Windows (Settings → General). */
  general: {
    /** The navigation entry ROVE opens on, by its key (nav/entries.ts). One that is gone or switched off means the first one shown. */
    startScreen: string;
    /** Navigation entries in the person's order, by key. Entries not named follow, as they were built in. */
    navOrder: string[];
    /** Navigation entries that are switched off, by key. */
    navHidden: string[];
    /** A Windows notification when an episode of a show being watched airs, while ROVE is open. */
    episodeAlerts: boolean;
  };
  /** Home's rows that come from what the profile watches (Settings → Home layout). */
  homeRows: {
    /** How many days ahead the Upcoming row looks. 0 is no limit. */
    upcomingDays: 7 | 14 | 30 | 0;
    /** Upcoming also shows films and shows on the watchlist that are about to come out. */
    upcomingWatchlist: boolean;
    /** The day a film counts as out: in cinemas, or at home (digital, then disc). */
    filmRelease: 'cinema' | 'digital';
    /** How many titles Continue Watching shows on Home. 0 is all of them. */
    continueLimit: 0 | 10 | 20 | 30;
    /** A show whose next episode has not aired yet stays in Continue Watching and says when it airs. */
    continueAirDates: boolean;
    /** Titles that are not out yet are kept out of Home's rows and the banner. */
    hideUnreleased: boolean;
    /** The streaming services the person has (TMDB watch-provider ids and names): what the "on your services" rows look in. */
    services: { id: number; name: string }[];
  };
  /** Where the profile's lists are kept and how often its tracker is asked (Settings → Accounts). */
  tracking: {
    /** Where watchlist changes go: the tracker in use, MDBList through the key saved for lists, or nowhere. */
    watchlist: 'tracker' | 'mdblist' | 'device';
    /** Where favourites are kept: on this PC only, or on the tracker when it has such a list. */
    favourites: 'device' | 'tracker';
    /** When history is fetched from the tracker: at start only, every so many minutes while open, or only when asked. */
    syncEvery: 'open' | '15' | '30' | '60' | 'manual';
  };
  /** What a title page shows about a title, and where it comes from (Settings → Metadata). */
  metadata: {
    /** Rating sources in the order a title page shows them (meta/ratings.ts ids). Ones not listed follow in the default order. */
    ratingOrder: string[];
    /** Rating sources that are switched off. */
    ratingsOff: string[];
    /** Clicking a rating opens that site's page for the title in the browser. */
    ratingLinks: boolean;
    /** The sections of a title page that can be left out. */
    showAbout: boolean;
    showWhereToWatch: boolean;
    showReviews: boolean;
    showVideos: boolean;
    /** Unwatched episodes show a blurred still and no description (title page and the player's episode list). */
    hideSpoilers: boolean;
    /** With that, their names are hidden too. */
    hideSpoilerTitles: boolean;
    /** Specials are listed with the seasons. Off leaves them out unless the profile has progress in them. */
    showSpecials: boolean;
    /** A title page asks for the sources of what Play would start as soon as it opens. */
    prefetchSources: boolean;
    /** The language of titles, descriptions and artwork from TMDB (`en-US`, `de-DE`). */
    language: string;
  };
  /** Live TV (Settings → Live TV). The providers themselves are shared by every profile (live/providers.ts). */
  live: {
    /** The list Live TV opens on: what was watched lately, the favourites, or the list open last time. */
    openTo: 'recent' | 'favorites' | 'last';
    /** Hours between reads of the providers' channel lists and of their guides. 0 is never by itself. */
    channelRefreshHours: number;
    guideRefreshHours: number;
    /** Seconds of a channel held ready before it starts, and before it carries on after it ran dry. */
    bufferSec: number;
    /** The frames-per-second read-out over a channel. */
    showFps: boolean;
    /** Show channel names without a country prefix (`US: `, `[UK] `). */
    stripPrefixes: boolean;
  };
}

export const DEFAULT_SETTINGS: Settings = {
  appearance: {
    accent: 'sage',
    cardSize: 'medium',
    showRatings: true,
    heroEnabled: true,
    heroTrailers: true,
    heroTrailerStart: 'auto',
    heroSource: 'auto',
    reduceMotion: false,
    navPosition: 'left',
    landscapeContinueWatching: true,
    smartRows: true,
    hoverPreview: true,
    showTitles: true,
    showYear: true,
    episodesLeft: true,
    previewDelay: 0.5,
    trailersMuted: true,
    trailerLanguage: 'en',
    trailerSource: 'imdb',
  },
  playback: {
    autoPlayNext: true,
    nextCountdownSec: 10,
    nextLeadSec: 35,
    stillWatchingAfter: 3,
    skipIntro: 'button',
    skipRecap: 'button',
    skipCredits: 'button',
    resume: 'resume',
    hwdec: 'auto-safe',
    seekStepSec: 10,
    rememberVolume: true,
    nextWaitForEnd: false,
    creditsSceneAlert: true,
    endSuggestions: true,
    loadingStatus: true,
    continuePlays: true,
  },
  sources: {
    autoPlay: 'binge',
    regex: '',
    pickerTimeoutSec: 0,
    reuseLinkHours: 6,
    preferBingeGroup: true,
    externalPlayer: '',
    maxResolution: 'any',
    preferHdr: false,
    avoidDolbyVision: false,
    customOrder: false,
    kindOrder: ['servers', 'addons'],
    providerOrder: [],
    sortRules: ['provider'],
    perProviderLimit: 0,
  },
  languages: {
    audio: ['en'],
    subtitles: ['en'],
    subtitleMode: 'forced',
    subtitleType: 'standard',
    animeAudio: 'dub',
    onlineSources: [
      { id: 'opensubtitles', on: true },
      { id: 'subdl', on: true },
    ],
    onlineAuto: false,
  },
  subtitleStyle: {
    size: 46,
    color: '#F2F2F2',
    outlineColor: '#000000',
    outlineSize: 2.5,
    edge: 'outline',
    background: 'shadow',
    backgroundOpacity: 60,
    weight: 'regular',
    marginY: 48,
    font: DEFAULT_SUBTITLE_FONT,
    delayMs: 0,
    keepStyling: true,
  },
  audio: {
    delayMs: 0,
    passthrough: false,
    volumeMax: 150,
    normalize: false,
  },
  servers: {
    search: true,
    badge: false,
    onlyMine: false,
    artwork: false,
  },
  general: {
    startScreen: 'home',
    navOrder: [],
    navHidden: [],
    episodeAlerts: false,
  },
  homeRows: {
    upcomingDays: 14,
    upcomingWatchlist: true,
    filmRelease: 'digital',
    continueLimit: 30,
    continueAirDates: false,
    hideUnreleased: false,
    services: [],
  },
  tracking: {
    watchlist: 'tracker',
    favourites: 'device',
    syncEvery: '15',
  },
  metadata: {
    // The same list as meta/ratings.ts DEFAULT_RATING_ORDER (a test keeps the two together).
    ratingOrder: ['imdb', 'tomatoes', 'audience', 'metacritic', 'tmdb', 'letterboxd', 'trakt', 'mal'],
    ratingsOff: [],
    ratingLinks: false,
    showAbout: true,
    showWhereToWatch: true,
    showReviews: true,
    showVideos: true,
    hideSpoilers: false,
    hideSpoilerTitles: false,
    showSpecials: true,
    prefetchSources: true,
    language: 'en-US',
  },
  live: {
    openTo: 'last',
    channelRefreshHours: 24,
    guideRefreshHours: 12,
    bufferSec: 2,
    showFps: false,
    stripPrefixes: false,
  },
};

type Section = keyof Settings;

interface SettingsState {
  loaded: boolean;
  settings: Settings;
  load: () => Promise<void>;
  set: <S extends Section>(section: S, patch: Partial<Settings[S]>) => void;
  replace: (s: Settings) => void;
  reset: (section?: Section) => void;
}

let writer = debouncedWriter((v) => docs.write(profileDoc('settings'), v));

/** Saved settings over the defaults, part by part. */
export function mergeSettings(stored: Partial<Settings> | null): Settings {
  const out = structuredClone(DEFAULT_SETTINGS);
  if (!stored) return out;
  for (const key of Object.keys(out) as Section[]) {
    if (stored[key] && typeof stored[key] === 'object') Object.assign(out[key], stored[key]);
  }
  // A font saved as the old default is the default: left as "Inter" it would count as a change
  // (Settings would offer to reset it) while the page and the player both show Segoe UI.
  out.subtitleStyle.font = subtitleFont(out.subtitleStyle.font);
  // Subtitle and language choices saved by 0.3.1 and earlier, read as what replaced them.
  migrateSubtitleSettings(out, stored);
  return out;
}

export const useSettings = create<SettingsState>((set, get) => ({
  loaded: false,
  settings: DEFAULT_SETTINGS,

  async load() {
    writer.flush();
    const name = profileDoc('settings');
    writer = debouncedWriter((v) => docs.write(name, v));
    const stored = await docs.read<Partial<Settings>>(name).catch(() => null);
    set({ settings: mergeSettings(stored), loaded: true });
  },

  set(section, patch) {
    const settings = { ...get().settings, [section]: { ...get().settings[section], ...patch } };
    set({ settings });
    writer.save(settings);
  },

  replace(s) {
    set({ settings: mergeSettings(s) });
    writer.save(get().settings);
  },

  reset(section) {
    const settings = section ? { ...get().settings, [section]: structuredClone(DEFAULT_SETTINGS[section]) } : structuredClone(DEFAULT_SETTINGS);
    set({ settings });
    writer.save(settings);
  },
}));

export function settingsNow(): Settings {
  return useSettings.getState().settings;
}

export function flushSettings() {
  return writer.flush();
}
