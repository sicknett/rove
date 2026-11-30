// Every control in Settings, in one list: where it lives, what it is called, what its hint says
// and the words a person might search for it by. The pages take their labels and hints from
// here, so search, the "changed" counts and "Reset this section" always describe what is on
// screen. An entry's `id` is also the anchor a deep link or a search result scrolls to.
//
// Labels are a few words. A hint is there only when it prevents a mistake or says something the
// label cannot, in one short sentence. Search makes up for the short text with generous keywords.

import type { Settings } from '../../state/settings';

export type SectionId = 'playback' | 'languages' | 'home' | 'appearance' | 'general' | 'addons' | 'servers' | 'livetv' | 'accounts' | 'metadata' | 'profiles' | 'data' | 'about';

/** A stored preference, as `<part>.<key>` of the settings document. */
export type SettingPath = { [S in keyof Settings]: `${S}.${keyof Settings[S] & string}` }[keyof Settings];

export interface SectionInfo {
  id: SectionId;
  label: string;
  /** Whose the section's choices are: the open profile's, or everyone's on this PC. */
  scope: 'profile' | 'shared' | 'mixed';
  /** Extra words that find the section itself. */
  keywords?: string;
}

/** The sections, under a few plain headings, in the order they are listed. */
export const SECTION_GROUPS: { label: string; sections: SectionInfo[] }[] = [
  {
    label: 'General',
    sections: [
      { id: 'general', label: 'General', scope: 'profile', keywords: 'opening start screen navigation entries order notifications' },
      { id: 'appearance', label: 'Appearance', scope: 'profile', keywords: 'theme look posters colour accent previews' },
      { id: 'home', label: 'Home', scope: 'profile', keywords: 'rows shelves banner hero layout continue watching upcoming streaming services' },
      { id: 'metadata', label: 'Metadata', scope: 'mixed', keywords: 'title page ratings scores reviews where to watch spoilers details information' },
    ],
  },
  {
    label: 'Watching',
    sections: [
      { id: 'playback', label: 'Playback', scope: 'profile', keywords: 'player sources streams quality' },
      { id: 'languages', label: 'Audio & subtitles', scope: 'profile', keywords: 'captions cc language languages sound' },
    ],
  },
  {
    label: 'Sources',
    sections: [
      { id: 'addons', label: 'Addons', scope: 'shared', keywords: 'stremio catalogs streams' },
      { id: 'servers', label: 'Media servers', scope: 'mixed', keywords: 'plex jellyfin emby silo' },
      { id: 'livetv', label: 'Live TV', scope: 'mixed', keywords: 'iptv m3u xtream channels guide epg xmltv television broadcast' },
    ],
  },
  {
    label: 'Accounts',
    sections: [
      { id: 'accounts', label: 'Accounts', scope: 'mixed', keywords: 'sign in keys services tracker assistant tmdb' },
      { id: 'profiles', label: 'Profiles', scope: 'shared', keywords: 'users who is watching' },
    ],
  },
  {
    label: 'This PC',
    sections: [
      { id: 'data', label: 'Data', scope: 'shared', keywords: 'backup restore share code storage history cache' },
      { id: 'about', label: 'About', scope: 'shared', keywords: 'version update credits' },
    ],
  },
];

export const SECTIONS: SectionInfo[] = SECTION_GROUPS.flatMap((g) => g.sections);

const SECTION_IDS = new Set<string>(SECTIONS.map((s) => s.id));

/**
 * Sections that used to exist, and where their controls went. A link to one still lands on the
 * right page, at the right control.
 */
const MOVED: Record<string, { section: SectionId; focus: string }> = {
  sources: { section: 'playback', focus: 'sources.autoPlay' },
  audio: { section: 'languages', focus: 'playback.rememberVolume' },
};

/** The section a route names (the first one when it names none), and a control to bring into view. */
export function resolveSection(name: string | undefined): { section: SectionId; focus?: string } {
  if (name && SECTION_IDS.has(name)) return { section: name as SectionId };
  if (name && MOVED[name]) return MOVED[name];
  return { section: SECTIONS[0].id };
}

export const sectionInfo = (id: SectionId) => SECTIONS.find((s) => s.id === id)!;

export interface SettingEntry {
  id: string;
  section: SectionId;
  /** The heading it sits under on its page. Empty when its group has none. */
  group: string;
  label: string;
  /** Only when it is needed: one short sentence. */
  hint?: string;
  /** Words people use for it that are in neither the label nor the hint. */
  keywords?: string;
  /** Behind the section's "Advanced" disclosure. */
  advanced?: boolean;
  /** The stored preference behind it, when it is one (reset and "changed" go by this). */
  path?: SettingPath;
}

const entry = (section: SectionId, group: string, advanced = false) => (id: string, label: string, hint?: string, keywords?: string, path?: SettingPath): SettingEntry => ({
  id,
  section,
  group,
  label,
  hint,
  keywords,
  advanced: advanced || undefined,
  path,
});

/** An entry whose id is the stored preference it controls. */
const pref = (section: SectionId, group: string, advanced = false) => (path: SettingPath, label: string, hint?: string, keywords?: string): SettingEntry => entry(section, group, advanced)(path, label, hint, keywords, path);

export const ENTRIES: SettingEntry[] = [
  // ---------- General ----------
  pref('general', 'Starting')('general.startScreen', 'Opening screen', undefined, 'start startup launch default first screen landing home library search discover calendar live tv'),
  pref('general', 'Navigation')('appearance.navPosition', 'Position', undefined, 'sidebar menu top bar tabs left navigation where'),
  pref('general', 'Navigation')('general.navOrder', 'Entries', 'Drag to reorder. Switch off what you do not use.', 'reorder order hide move navigation entries shortcuts ctrl number home search discover library calendar live tv'),
  pref('general', 'Navigation')('general.navHidden', 'Show all entries', 'Switches every hidden entry back on.', 'hidden show all navigation restore'),
  pref('general', 'Notifications')('general.episodeAlerts', 'New episodes', 'Only while ROVE is open.', 'notify notification toast alert new episode airs windows action center tell me'),

  // ---------- Appearance ----------
  pref('appearance', 'Look')('appearance.accent', 'Accent colour', undefined, 'theme color sage mist sand rose sky tint'),
  pref('appearance', 'Look')('appearance.reduceMotion', 'Reduce motion', 'Trailers have their own switches.', 'animation accessibility transitions calm'),
  pref('appearance', 'Posters')('appearance.cardSize', 'Poster size', undefined, 'card zoom bigger smaller grid'),
  pref('appearance', 'Posters')('appearance.showTitles', 'Titles', undefined, 'names captions labels text hide show under posters'),
  pref('appearance', 'Posters')('appearance.showYear', 'Release year', undefined, 'date year captions hide show under posters'),
  pref('appearance', 'Posters')('appearance.showRatings', 'Ratings', undefined, 'imdb score stars rating on posters corner'),
  pref('appearance', 'Previews and trailers')('appearance.hoverPreview', 'Hover previews', 'Plays the trailer when you rest on a poster.', 'trailer trailers expand autoplay peek video preview on hover'),
  pref('appearance', 'Previews and trailers')('appearance.previewDelay', 'Preview delay', undefined, 'hover delay wait dwell seconds timing open a preview after'),
  pref('appearance', 'Previews and trailers')('appearance.trailersMuted', 'Start muted', undefined, 'sound mute audio volume silent autoplay banner hero preview trailers'),
  pref('appearance', 'Previews and trailers')('appearance.trailerSource', 'Trailers from', 'IMDb starts at once; YouTube is used when it has none.', 'imdb youtube source trailer preview banner studio clean'),
  pref('appearance', 'Previews and trailers')(
    'appearance.trailerLanguage',
    // Not "Trailer language": a search for "language" is nearly always for the audio and subtitle
    // languages, and a label with the word itself would outrank them.
    'Trailers in',
    'English when there is none in this language.',
    'language dubbed trailer preview banner german french spanish official',
  ),

  // ---------- Home ----------
  pref('home', 'Banner')('appearance.heroEnabled', 'Show banner', undefined, 'hero featured billboard spotlight top of home'),
  pref('home', 'Banner')('appearance.heroSource', 'Banner shows', undefined, 'hero source featured starred watchlist automatic primary picks'),
  entry('home', 'Banner')('home.heroSecondary', 'Mix in', 'Alternates with a second source, title by title.', 'hero second secondary source alternate mix takes turns'),
  entry('home', 'Banner')('home.heroStyle', 'Banner style', undefined, 'hero card inset full width billboard look edge'),
  pref('home', 'Banner')('appearance.heroTrailers', 'Banner trailers', undefined, 'hero trailer video autoplay youtube play'),
  pref('home', 'Banner')('appearance.heroTrailerStart', 'Trailers start', undefined, 'hero trailer autoplay hover pointer by themselves'),
  entry('home', 'Rows')('home.rowLength', 'Row length', 'More titles load as you scroll.', 'shelf length titles per row count how many load'),
  pref('home', 'Rows')('appearance.smartRows', 'Rows made for you', 'Worked out on this PC from what you watch.', 'recommendations suggestions personal smart for you top picks because you watched trending top 10 new releases genres'),
  entry('home', 'Rows')('home.notInterested', 'Not interested', 'Titles you hid from the rows made for you.', 'hidden hide blocked allow again'),
  pref('home', 'Rows')('homeRows.hideUnreleased', 'Hide unreleased titles', 'Your watchlist, Upcoming and Search still show them.', 'unreleased upcoming future coming soon not released filter announced not out yet'),
  pref('home', 'Continue Watching')('homeRows.continueLimit', 'Titles shown', undefined, 'limit count how many cap number row length continue watching'),
  pref('home', 'Continue Watching')('homeRows.continueAirDates', 'Keep caught-up shows', 'Shown with the air date when the next episode is near.', 'air date next episode airs waiting caught up weekly up to date'),
  pref('home', 'Continue Watching')('appearance.landscapeContinueWatching', 'Wide cards', undefined, 'landscape thumbnails stills episode continue watching'),
  pref('home', 'Continue Watching')('appearance.episodesLeft', 'Episodes left', undefined, 'badge remaining count episodes left unwatched continue watching'),
  pref('home', 'Continue Watching')('playback.continuePlays', 'Play at once', 'Off opens the title’s page first.', 'skip details resume card home row open page title continue watching'),
  pref('home', 'Upcoming')('homeRows.upcomingDays', 'Look ahead', undefined, 'days window week fortnight month airing this week how far upcoming'),
  pref('home', 'Upcoming')('homeRows.upcomingWatchlist', 'Include watchlist', 'Adds premieres and new films from your watchlist.', 'premieres films movies new seasons returning releases upcoming'),
  pref('home', 'Upcoming')('homeRows.filmRelease', 'Films count from', undefined, 'theatrical cinema digital streaming disc release date premiere film counts as out'),
  pref('home', 'Streaming services')('homeRows.services', 'Your services', undefined, 'netflix disney prime max hulu apple streaming providers subscriptions where to watch new on popular on'),
  entry('home', 'Rows on Home')('home.rows', 'Rows on Home', 'Drag to reorder. A star features a row in the banner.', 'reorder rename hide catalogs order move drag star collections lists edit home upcoming'),
  entry('home', 'Rows on Home')('home.addRow', 'Add a row', 'A catalog, a list, a saved search or a collection.', 'trakt mdblist tmdb letterboxd list import catalog genre new row collection'),
  entry('home', 'Rows on Home')('home.resetRows', 'Reset rows', 'Every row back as Home first had it.', 'default layout restore'),

  // ---------- Metadata ----------
  pref('metadata', 'Language')(
    'metadata.language',
    // Without the word "language" itself, for the same reason as "Trailers in".
    'Titles and descriptions',
    'Your metadata addon has its own language setting.',
    'metadata language tmdb translate localized names overview artwork posters logos german french spanish',
  ),
  entry('metadata', 'Ratings')('metadata.mdblistKey', 'MDBList key', 'Adds Rotten Tomatoes, Metacritic, Letterboxd and more.', 'mdblist api key rotten tomatoes metacritic letterboxd trakt myanimelist imdb scores critics audience more ratings'),
  pref('metadata', 'Ratings')('metadata.ratingOrder', 'Rating sources', 'Drag to reorder.', 'order reorder sort arrange imdb rotten tomatoes critics audience metacritic tmdb letterboxd trakt myanimelist mal scores'),
  pref('metadata', 'Ratings')('metadata.ratingsOff', 'Show all sources', 'Switches every rating source back on.', 'hide show ratings sources enable disable switched off'),
  pref('metadata', 'Ratings')('metadata.ratingLinks', 'Open rating sites', 'Clicking a rating opens its page in your browser.', 'link browser open reviews website click external'),
  pref('metadata', 'Title page')('metadata.showAbout', 'Show About', undefined, 'overview synopsis plot description details section hide'),
  pref('metadata', 'Title page')('metadata.showWhereToWatch', 'Show Where to watch', undefined, 'streaming services providers netflix justwatch availability section hide'),
  entry('metadata', 'Title page')('metadata.region', 'Country', 'Discover’s Where to watch filter uses it too.', 'region location country where to watch providers locale'),
  pref('metadata', 'Title page')('metadata.showReviews', 'Show Reviews', undefined, 'critics opinions comments section hide'),
  pref('metadata', 'Title page')('metadata.showVideos', 'Show Videos', undefined, 'trailers teasers clips featurettes youtube extras section hide'),
  pref('metadata', 'Episodes')('metadata.hideSpoilers', 'Hide spoilers', 'Blurs stills and descriptions of unwatched episodes.', 'spoiler blur stills thumbnails descriptions unwatched episodes'),
  pref('metadata', 'Episodes')('metadata.hideSpoilerTitles', 'Hide episode names', undefined, 'spoiler titles names unwatched episodes'),
  pref('metadata', 'Episodes')('metadata.showSpecials', 'Show Specials', undefined, 'season 0 specials extras hide seasons'),

  // ---------- Playback ----------
  pref('playback', 'Starting')('playback.resume', 'Unfinished titles', undefined, 'resume continue start over saved position where I left off partway stopped'),
  pref('playback', 'Starting')('sources.autoPlay', 'Source to play', undefined, 'autoplay auto play stream quality picker source list ask sources choose best match first rule'),
  pref('playback', 'Starting')('metadata.prefetchSources', 'Prepare sources early', 'Finds sources as a page opens, so Play starts sooner.', 'prefetch preload background instant play faster sources streams load title page'),
  pref('playback', 'Quality')('sources.maxResolution', 'Maximum resolution', undefined, '4k 2160p 1080p 720p 480p cap limit highest quality data bandwidth'),
  pref('playback', 'Quality')('sources.preferHdr', 'Prefer HDR', undefined, 'hdr10 hdr10+ hlg high dynamic range when available'),
  pref('playback', 'Quality')('sources.avoidDolbyVision', 'Avoid Dolby Vision', 'It often shows wrong colours on a PC monitor.', 'dv dovi purple green colours colors tone mapping washed out never'),
  pref('playback', 'Episodes')('playback.autoPlayNext', 'Autoplay next episode', undefined, 'autoplay auto play binge up next continuous automatically'),
  pref('playback', 'Episodes')('playback.nextWaitForEnd', 'Wait for the end', 'The next episode starts only after the credits.', 'up next credits finish whole episode no countdown'),
  pref('playback', 'Episodes')('playback.nextCountdownSec', 'Countdown', undefined, 'timer seconds up next next episode'),
  pref('playback', 'Episodes')('playback.stillWatchingAfter', 'Ask “Still watching?”', 'Pauses after this many episodes play on their own.', 'sleep asleep idle pause binge are you'),
  entry('playback', 'Episodes')('playback.sleepTimer', 'Sleep timer', 'In the player, under More.', 'sleep stop bedtime night minutes turn off'),
  pref('playback', 'Skipping')('playback.skipIntro', 'Intros', undefined, 'skip intro opening theme'),
  pref('playback', 'Skipping')('playback.skipRecap', 'Recaps', undefined, 'skip recap previously on'),
  pref('playback', 'Skipping')('playback.skipCredits', 'Credits', 'Automatic goes straight to the next episode.', 'skip credits outro ending'),
  pref('playback', 'Ending')('playback.creditsSceneAlert', 'Credits scene alert', 'Says when a film has a scene in its credits.', 'post-credits after credits mid-credits stinger alert stay bonus scene tmdb'),
  pref('playback', 'Ending')('playback.endSuggestions', 'Suggestions', 'Titles to watch next when a film or series ends.', 'because you watched recommendations suggestions end of film more like this what to watch next'),
  pref('playback', 'Controls')('playback.seekStepSec', 'Jump distance', 'For the arrow keys and the buttons beside Play.', 'seek rewind fast forward jump step seconds skip back'),
  pref('playback', 'Controls')('playback.loadingStatus', 'Loading details', 'Progress and status under the logo while a stream opens.', 'loading screen progress bar status logo only finding sources buffering'),
  pref('playback', 'Sources', true)('sources.preferBingeGroup', 'Keep the same release', 'A season plays from one release and quality.', 'binge group quality consistent same stream between episodes'),
  pref('playback', 'Sources', true)('sources.regex', 'Your rule', 'A regular expression matched against source names.', 'regex regular expression filter pattern 4k 1080p hdr dv quality auto-pick my rule'),
  pref('playback', 'Sources', true)('sources.pickerTimeoutSec', 'Wait for slower addons', 'Longer can find a better source; shorter starts sooner.', 'timeout slow addon sources finding the best source delay seconds grace'),
  pref('playback', 'Sources', true)('sources.reuseLinkHours', 'Reuse a working link', 'Debrid links expire, so longer is not always better.', 'cache remember stream debrid expire hours'),
  pref('playback', 'Source order', true)('sources.customOrder', 'Use my own order', 'Off keeps each addon’s order, with servers first.', 'sort custom ordering sources arrange rank source order'),
  pref('playback', 'Source order', true)('sources.kindOrder', 'Provider types', undefined, 'category kinds media server addon first order'),
  pref('playback', 'Source order', true)('sources.providerOrder', 'Providers', 'New providers go last.', 'addon server order drag reorder priority'),
  pref('playback', 'Source order', true)('sources.sortRules', 'Sort by', 'Rules apply from the top. Below Provider order, within each provider.', 'sort rules cached resolution hdr size seeders order'),
  pref('playback', 'Source order', true)('sources.perProviderLimit', 'Sources per provider', undefined, 'limit cap results count maximum per addon'),
  pref('playback', 'Player', true)('playback.nextLeadSec', 'Next episode card', 'How early it shows when the credits are not marked.', 'up next lead time credits seconds before the end'),
  pref('playback', 'Player', true)('sources.externalPlayer', 'External player', 'The full path to a player’s .exe, such as VLC.', 'vlc mpv mpc potplayer open in program path exe'),
  pref('playback', 'Player', true)('playback.hwdec', 'Hardware decoding', 'Turn off only if video shows blocks or green.', 'gpu graphics card hwdec decoder software artefacts artifacts'),

  // ---------- Audio & subtitles ----------
  pref('languages', 'Languages')('languages.audio', 'Audio languages', undefined, 'dub dubbed original spoken language fallback second sound'),
  pref('languages', 'Languages')('languages.subtitles', 'Subtitle languages', undefined, 'language fallback second read captions'),
  pref('languages', 'Languages')('languages.animeAudio', 'Anime audio', 'For titles ROVE can tell are anime.', 'sub dub dubbed japanese original anime plays'),
  pref('languages', 'Audio')('playback.rememberVolume', 'Remember volume', undefined, 'loudness level sound'),
  pref('languages', 'Audio')('audio.volumeMax', 'Volume boost', 'Loud scenes can distort above 100 %.', 'louder amplify quiet maximum'),
  pref('languages', 'Audio')('audio.normalize', 'Even out loudness', 'Lifts dialogue and softens explosions.', 'normalize night mode dynamic range compression loud quiet scenes dialogue voices'),
  pref('languages', 'Audio')('audio.delayMs', 'Audio offset', 'Raise it if Bluetooth headphones lag behind the picture.', 'bluetooth lip sync delay lag latency headphones out of sync'),
  pref('languages', 'Subtitles')('languages.subtitleMode', 'Show subtitles', undefined, 'forced signs default automatic foreign auto-select turn on when'),
  pref('languages', 'Subtitles')('languages.subtitleType', 'Subtitle type', 'SDH adds sound descriptions for the hard of hearing.', 'sdh hearing impaired hi deaf cc sound descriptions standard forced kind'),
  pref('languages', 'Subtitle look')('subtitleStyle.size', 'Size', undefined, 'subtitle text bigger smaller font size'),
  pref('languages', 'Subtitle look')('subtitleStyle.font', 'Font', undefined, 'subtitle typeface family lettering'),
  pref('languages', 'Subtitle look')('subtitleStyle.weight', 'Weight', undefined, 'subtitle bold thick heavy medium semibold'),
  pref('languages', 'Subtitle look')('subtitleStyle.color', 'Text colour', undefined, 'subtitle color yellow white'),
  pref('languages', 'Subtitle look')('subtitleStyle.edge', 'Edge', undefined, 'subtitle outline border stroke drop shadow style'),
  pref('languages', 'Subtitle look')('subtitleStyle.background', 'Background', undefined, 'subtitle background shadow glow box panel behind the text'),
  pref('languages', 'Subtitle look')('subtitleStyle.backgroundOpacity', 'Background opacity', undefined, 'subtitle background transparency darkness see-through alpha'),
  pref('languages', 'Subtitle look')('subtitleStyle.keepStyling', 'Keep styled subtitles', 'Subtitles with their own fonts, common in anime, stay as made.', 'ass ssa override typesetting signs karaoke author styled own look'),
  pref('languages', 'Subtitle search')('languages.onlineSources', 'Online sources', 'Searched from Find subtitles in the player, in this order.', 'opensubtitles subdl online download find order sources reorder web search'),
  entry('languages', 'Subtitle search')('subtitles.opensubtitles', 'OpenSubtitles', 'Sign in for more than five downloads a day.', 'opensubtitles account sign in login user name password downloads limit'),
  entry('languages', 'Subtitle search')('subtitles.subdl', 'SubDL', 'Needs your own API key from subdl.com.', 'subdl api key account limit'),
  pref('languages', 'Subtitle search')('languages.onlineAuto', 'Download automatically', 'Adds the best match when nothing else fits. Uses a download.', 'auto-select automatic download online web pick best match by itself'),
  pref('languages', 'Audio', true)('audio.passthrough', 'Surround passthrough', 'Sends Dolby and DTS untouched to a receiver over HDMI.', 'passthrough bitstream dts atmos truehd hdmi soundbar avr exclusive spdif receiver surround'),
  pref('languages', 'Subtitles', true)('subtitleStyle.outlineSize', 'Edge thickness', undefined, 'subtitle border outline width stroke shadow distance'),
  pref('languages', 'Subtitles', true)('subtitleStyle.outlineColor', 'Outline colour', undefined, 'subtitle border color stroke'),
  pref('languages', 'Subtitles', true)('subtitleStyle.marginY', 'Height from bottom', 'Raise it to clear a soundbar or black bars.', 'subtitle position margin height raise lower distance'),
  pref('languages', 'Subtitles', true)('subtitleStyle.delayMs', 'Subtitle offset', 'The player’s subtitle menu changes it for one video.', 'subtitle delay early late timing shift sync'),

  // ---------- Addons ----------
  entry('addons', 'Add an addon')('addons.install', 'Add an addon', 'Paste the manifest link from the addon’s configure page.', 'install manifest stremio link url torrentio aiostreams aiometadata cinemeta'),
  entry('addons', 'Installed')('addons.installed', 'Installed addons', 'Switch, reorder, configure, refresh or remove addons.', 'order enable disable remove configure refresh catalogs streams metadata subtitles'),

  // ---------- Media servers ----------
  entry('servers', 'Your servers')('servers.list', 'Your servers', 'Switch off, edit, sign in again or remove a server.', 'plex jellyfin emby silo library libraries edit remove remote local address profiles sign in again home row'),
  entry('servers', 'Your servers')('servers.status', 'Connection', 'Checked when this page opens.', 'status reachable offline online local remote relay refresh check connection timed out answer'),
  pref('servers', 'Library')('servers.search', 'Search servers', undefined, 'find results plex jellyfin emby media servers'),
  pref('servers', 'Library')('servers.badge', 'Mark owned titles', 'A small mark on posters of titles your servers have.', 'badge poster owned in my library have it available plex jellyfin emby'),
  pref('servers', 'Library')('servers.onlyMine', 'Only my servers', 'Hides titles that none of your servers have.', 'hide filter only mine own library offline kids content'),
  pref('servers', 'Library')('servers.artwork', 'Server artwork', 'Posters and logos from your server instead of TMDB.', 'posters backdrops logos custom art images pictures'),
  entry('servers', 'Add a server')('servers.add', 'Add a server', 'Jellyfin, Emby, Silo or Plex.', 'plex jellyfin emby silo quick connect sign in address emby connect plex account pin remote local'),
  entry('servers', 'Add a server')('servers.trackOnly', 'Track with my tracker only', 'What you play is not reported to the server.', 'watched state resume sync scrobble report progress trakt simkl server history tracking service'),

  // ---------- Live TV ----------
  entry('livetv', 'Providers')('livetv.providers', 'TV providers', 'M3U playlists and Xtream sign-ins, stored encrypted.', 'iptv m3u playlist xtream codes sign in login server username password epg xmltv guide address provider add remove order'),
  pref('livetv', 'Channels')('live.openTo', 'Opens on', undefined, 'start default recent favourites favorites last list live tv opens'),
  pref('livetv', 'Channels')('live.stripPrefixes', 'Hide country prefixes', 'Shows “US: CNN” as CNN.', 'country code prefix strip remove us uk tidy names'),
  pref('livetv', 'Channels')('live.bufferSec', 'Buffer', 'More waits longer but stutters less.', 'cache buffering stutter lag delay network slow before a channel plays'),
  pref('livetv', 'Channels')('live.showFps', 'Frame rate overlay', 'For finding out why a channel stutters.', 'fps frames per second stutter judder dropped diagnostics stats'),
  pref('livetv', 'Updates')('live.channelRefreshHours', 'Channel lists', undefined, 'refresh update reload schedule playlist channels interval read again'),
  pref('livetv', 'Updates')('live.guideRefreshHours', 'Guides', undefined, 'refresh update reload schedule epg xmltv programmes interval read again'),
  entry('livetv', 'Updates')('livetv.refreshNow', 'Refresh now', undefined, 'refresh reload update now channels guides epg read everything again'),
  entry('livetv', 'Updates')('livetv.clear', 'Saved lists and guides', 'Live TV reads them again when it opens.', 'cache clear storage space delete reset epg kept'),
  entry('livetv', 'Updates')('livetv.clearChannels', 'Clear channel lists', undefined, 'cache clear channels playlist'),
  entry('livetv', 'Updates')('livetv.clearGuides', 'Clear guides', undefined, 'cache clear epg xmltv programmes'),

  // ---------- Accounts ----------
  entry('accounts', 'Tracking')('accounts.tracker', 'Tracker', 'Keeps history, progress and your watchlist in step everywhere.', 'trakt simkl mdblist publicmetadb pmdb sync watch history watchlist scrobble sign in connect'),
  pref('accounts', 'Lists and syncing')('tracking.syncEvery', 'Sync', undefined, 'interval frequency timer how often manual refresh every minutes hourly on open tracker'),
  pref('accounts', 'Lists and syncing')('tracking.watchlist', 'Watchlist', undefined, 'destination save where watchlist sync service device only local kept'),
  pref('accounts', 'Lists and syncing')('tracking.favourites', 'Favourites', undefined, 'heart favorites loved liked destination where sync kept'),
  entry('accounts', 'Lists and syncing')('accounts.dropped', 'Dropped shows', 'Kept out of Continue Watching until you play them again.', 'stop watching drop dropped hidden give up resume'),
  entry('accounts', 'AI assistant')('accounts.assistant', 'AI assistant', 'Powers Ask in Search and the For you row.', 'ai claude gemini openai chatgpt ollama openrouter groq ask for you recommendations api key model'),
  entry('accounts', 'TMDB')('accounts.tmdb', 'TMDB key', 'Artwork, cast, trailers and recommendations come from TMDB.', 'themoviedb api key artwork cast trailers metadata'),

  // ---------- Profiles ----------
  entry('profiles', '')('profiles.list', 'Profiles', 'Add a profile, or change its name, photo, PIN or Kids setting.', 'user name photo avatar picture colour pin lock kids children add delete who is watching'),
  entry('profiles', 'Starting')('profiles.autoOpenLast', 'Open last profile', 'Skips “Who’s watching?” unless that profile has a PIN.', 'startup picker who is watching launch automatically'),

  // ---------- Data ----------
  entry('data', 'Backup')('data.backupKeys', 'Include sign-ins and keys', 'Keep that file as safe as a password.', 'secrets passwords api keys put in backup'),
  entry('data', 'Backup')('data.backup', 'Back up', 'Saves one .json file.', 'export save move transfer another pc backup'),
  entry('data', 'Backup')('data.restore', 'Restore', 'Replaces this PC’s setup. You confirm first.', 'import load move transfer backup'),
  entry('data', 'Share your setup')('data.shareCreate', 'Create a code', 'Choose what a friend gets, as a code or a file.', 'share code friend send give export setup invite choose pick which addons collections lists settings profiles api keys media servers file save'),
  entry('data', 'Share your setup')('data.shareUse', 'Use a code', 'Take what a friend shared, from a code or a file.', 'share code friend enter redeem import receive setup file open add merge replace'),
  entry('data', 'Your data')('data.export', 'Export tracking data', 'This profile’s history and lists as one .json file.', 'export download save history json takeout backup watched list resume points watchlist favourites'),
  entry('data', 'Your data')('data.report', 'Copy a report', 'For whoever is helping you. Keys and addresses are removed.', 'send log report bug problem support developer clipboard diagnose troubleshooting version'),
  entry('data', 'Your data')('data.logs', 'Logs', 'Never holds addon links or keys.', 'log report problem bug troubleshooting folder'),
  entry('data', 'Your data')('data.screenshots', 'Screenshots', undefined, 'pictures capture folder player'),
  entry('data', 'Clear one at a time', true)('data.cache', 'Cached lists and artwork', 'Fetched again as you browse.', 'cache clear refresh stale posters images art catalogs'),
  entry('data', 'Clear one at a time', true)('data.clearIdMap', 'ID map', 'Matches between IMDb and TMDB ids.', 'imdb tmdb ids mapping matches clear'),
  entry('data', 'Clear one at a time', true)('data.clearRecs', 'Recommendations', 'Also forgets titles marked Not interested.', 'recommendation cache taste profile hidden not interested rows made for you reset'),
  entry('data', 'Clear one at a time', true)('data.clearLinks', 'Remembered links', undefined, 'links streams sources cache debrid remembered reuse'),
  entry('data', 'Clear one at a time', true)('data.clearResume', 'Resume points', 'Watched marks and lists stay.', 'progress positions continue watching playback resume clear'),
  entry('data', 'Clear one at a time', true)('data.clearShuffle', 'Shuffle history', undefined, 'shuffle random episode round played clear'),
  entry('data', 'Clear one at a time', true)('data.clearSearches', 'Recent searches', undefined, 'search history recent queries asks assistant clear'),
  entry('data', 'Clear one at a time', true)('data.clearAllCached', 'All caches', 'The four caches above. Nothing you chose or did.', 'clear all cache everything reset storage'),
  entry('data', 'Remove')('data.clearHistory', 'Clear watch history', 'Removes progress, watched marks and the local watchlist.', 'delete history progress watched erase wipe dropped shows this pc profile'),

  // ---------- About ----------
  entry('about', '')('about.update', 'Updates', 'ROVE also checks when it starts.', 'version new release upgrade check download install'),
  entry('about', 'Built with')('about.credits', 'Built with', 'mpv, WebView2, TMDB and community skip times.', 'credits licence license mpv tmdb third party what rove is built with'),
];

const BY_ID = new Map(ENTRIES.map((e) => [e.id, e]));

export function entryOf(id: string): SettingEntry | undefined {
  return BY_ID.get(id);
}

/** The stored preferences a section's page controls. */
export function sectionPaths(section: SectionId, only?: 'advanced'): SettingPath[] {
  return ENTRIES.filter((e) => e.section === section && e.path && (only !== 'advanced' || e.advanced)).map((e) => e.path!);
}
