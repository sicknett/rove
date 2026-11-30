// Every control in Settings, in one list: where it lives, what it is called, what its hint says
// and the words a person might search for it by. The pages take their labels and hints from
// here, so search, the "changed" counts and "Reset this section" always describe what is on
// screen. An entry's `id` is also the anchor a deep link or a search result scrolls to.

import type { Settings } from '../../state/settings';

export type SectionId = 'playback' | 'languages' | 'audio' | 'home' | 'appearance' | 'general' | 'addons' | 'servers' | 'livetv' | 'accounts' | 'metadata' | 'profiles' | 'data' | 'about';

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

/** The sections, grouped by what a person is trying to do, in the order they are listed. */
export const SECTION_GROUPS: { label: string; sections: SectionInfo[] }[] = [
  {
    label: 'Watching',
    sections: [
      { id: 'playback', label: 'Playback', scope: 'profile', keywords: 'player sources streams' },
      { id: 'languages', label: 'Subtitles & languages', scope: 'profile', keywords: 'captions cc' },
      { id: 'audio', label: 'Audio', scope: 'profile', keywords: 'sound volume' },
    ],
  },
  {
    label: 'Home and look',
    sections: [
      { id: 'home', label: 'Home layout', scope: 'profile', keywords: 'rows banner' },
      { id: 'appearance', label: 'Appearance', scope: 'profile', keywords: 'theme look posters' },
      { id: 'general', label: 'General', scope: 'profile', keywords: 'opening start screen entries order notifications' },
    ],
  },
  {
    label: 'Content',
    sections: [
      { id: 'addons', label: 'Addons', scope: 'shared', keywords: 'stremio catalogs streams' },
      { id: 'servers', label: 'Media servers', scope: 'mixed', keywords: 'plex jellyfin emby silo' },
      { id: 'livetv', label: 'Live TV', scope: 'mixed', keywords: 'iptv m3u xtream channels guide epg xmltv television broadcast' },
      { id: 'accounts', label: 'Accounts', scope: 'mixed', keywords: 'sign in keys services tracker assistant tmdb' },
      { id: 'metadata', label: 'Metadata', scope: 'mixed', keywords: 'title page ratings scores reviews where to watch spoilers details information' },
    ],
  },
  {
    label: 'This PC',
    sections: [
      { id: 'profiles', label: 'Profiles', scope: 'shared', keywords: 'users who is watching' },
      { id: 'data', label: 'Data', scope: 'shared', keywords: 'backup restore share code storage history' },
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
  /** What it does, why you would change it, or what it costs. Whole sentences. */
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
  // ---------- Playback ----------
  pref('playback', 'Starting')('playback.resume', 'A title you stopped partway', 'What Play does when you come back to something unfinished.', 'resume continue start over saved position where I left off'),
  pref('playback', 'Starting')(
    'sources.autoPlay',
    'Choosing the source',
    'Which stream starts when you press Play: the best match, the first one, one that fits your rule, or none until you pick from the list.',
    'autoplay stream quality picker source list ask sources',
  ),
  pref('playback', 'Starting')(
    'playback.continuePlays',
    'Play at once from Continue Watching',
    'Pressing a card in Continue Watching starts it straight away. Off opens the title’s page first; “Play” in the card’s menu still plays.',
    'skip details resume card home row open page title',
  ),
  pref('playback', 'Picture quality')(
    'sources.maxResolution',
    'Highest resolution to pick',
    'Sources above this are not picked for you. They are listed below the rest, say why, and can still be chosen by hand.',
    '4k 2160p 1080p 720p 480p cap limit maximum quality data bandwidth',
  ),
  pref('playback', 'Picture quality')('sources.preferHdr', 'Prefer HDR when available', 'When a title has HDR sources, one of them is picked ahead of the rest.', 'hdr10 hdr10+ hlg high dynamic range'),
  pref('playback', 'Picture quality')(
    'sources.avoidDolbyVision',
    'Never use Dolby Vision',
    'Dolby Vision files often show wrong colours on an ordinary monitor, where the picture has to be tone mapped. With this on, a source named as Dolby Vision is not picked for you.',
    'dv dovi purple green colours colors tone mapping washed out',
  ),
  pref('playback', 'Episodes')('playback.autoPlayNext', 'Play the next episode automatically', 'After a countdown when the credits start. Off shows the next episode and waits for you.', 'autoplay binge up next continuous'),
  pref('playback', 'Episodes')(
    'playback.nextWaitForEnd',
    'Wait for the episode to end',
    'The next-episode card still appears at the credits, but the next episode starts only when this one has played to its very end.',
    'up next credits finish whole episode no countdown',
  ),
  pref('playback', 'Episodes')('playback.nextCountdownSec', 'Countdown before the next episode', 'How long the next-episode card counts down before it plays.', 'timer seconds up next'),
  pref('playback', 'Episodes')(
    'playback.stillWatchingAfter',
    'Ask “Are you still watching?”',
    'Counts episodes that started by themselves while you touched nothing, then pauses until you answer.',
    'sleep asleep idle pause binge',
  ),
  entry('playback', 'Episodes')(
    'playback.sleepTimer',
    'Sleep timer',
    'Set it in the player while you watch: More, then Sleep timer. It stops after this episode, after a few more, or after a number of minutes, and saves your place.',
    'sleep stop bedtime night minutes turn off',
  ),
  pref('playback', 'Skipping')('playback.skipIntro', 'Intros', 'Offer a Skip Intro button, skip by itself, or leave intros alone.', 'skip intro opening theme'),
  pref('playback', 'Skipping')('playback.skipRecap', 'Recaps', 'Offer a Skip Recap button, skip by itself, or leave recaps alone.', 'skip recap previously on'),
  pref('playback', 'Skipping')(
    'playback.skipCredits',
    'Credits',
    'On an episode with another one after it, Automatic starts the next episode straight away, and otherwise the next-episode card takes the button’s place.',
    'skip credits outro ending',
  ),
  pref('playback', 'When a title ends')(
    'playback.creditsSceneAlert',
    'Say when a film has a scene in its credits',
    'A note as the credits start, when a scene during or after them is marked on TMDB (so not for every film that has one). ROVE never skips those credits by itself or puts suggestions over them.',
    'post-credits after credits mid-credits stinger alert stay bonus scene',
  ),
  pref('playback', 'When a title ends')(
    'playback.endSuggestions',
    'Suggest what to watch next',
    'When a film or the last episode of a series ends, a few titles TMDB recommends for it are offered, without the ones you have watched. Off goes straight back to the page.',
    'because you watched recommendations suggestions end of film more like this',
  ),
  pref('playback', 'Controls')('playback.seekStepSec', 'Skip back and forward by', 'The left and right arrow keys, and the two buttons beside Play.', 'seek rewind fast forward jump step seconds'),
  pref('playback', 'Sources', true)(
    'sources.preferBingeGroup',
    'Stay with the same release between episodes',
    'Follows the release your addon reports for the last episode, so a season keeps one quality and one group.',
    'binge group quality consistent same stream',
  ),
  pref('playback', 'Sources', true)(
    'sources.regex',
    'Your rule',
    'A regular expression tested against each source’s name and description, for example 2160p.*(DV|HDR). The first source that fits plays.',
    'regex regular expression filter pattern 4k 1080p hdr dv quality auto-pick',
  ),
  pref('playback', 'Sources', true)(
    'sources.reuseLinkHours',
    'Reuse a link that worked for',
    'Coming back to a title then starts at once, without asking your addons again. Debrid links stop working after a while, so longer is not always better.',
    'cache remember stream debrid expire hours',
  ),
  pref('playback', 'Sources', true)(
    'sources.pickerTimeoutSec',
    'Wait for slower addons',
    'Once the first addon has answered, how long the others may still change which source plays. Longer can find a better source; shorter starts sooner.',
    'timeout slow addon sources finding the best source delay seconds grace',
  ),
  pref('playback', 'Your own source order', true)(
    'sources.customOrder',
    'Use my own source order',
    'Off keeps each addon’s own order, with your media servers first. On lists and picks sources by the order and rules below.',
    'sort custom ordering sources arrange rank',
  ),
  pref('playback', 'Your own source order', true)('sources.kindOrder', 'Kinds of provider', 'Which comes first: your media servers or your addons.', 'category media server addon first order'),
  pref('playback', 'Your own source order', true)(
    'sources.providerOrder',
    'Providers',
    'The order inside each kind. A provider you add later goes last until you move it.',
    'addon server order drag reorder priority',
  ),
  pref('playback', 'Your own source order', true)(
    'sources.sortRules',
    'Sort by',
    'Rules that are switched on apply from the top down. Above “Provider order” a rule sorts across every provider; below it, inside each one. What a source does not say about itself goes last.',
    'sort rules cached resolution hdr size seeders order',
  ),
  pref('playback', 'Your own source order', true)(
    'sources.perProviderLimit',
    'Sources from one provider',
    'Keeps a long list short: only the first so many from each provider, after sorting.',
    'limit cap results count maximum per addon',
  ),
  pref('playback', 'Episodes', true)(
    'playback.nextLeadSec',
    'Show the next episode this long before the end',
    'Only for episodes whose credits are not marked. Reaching this point also counts the episode as watched.',
    'up next lead time credits seconds',
  ),
  pref('playback', 'Player', true)(
    'playback.loadingStatus',
    'Say what is happening while a stream opens',
    'Under the title’s logo: a progress line and one line of status, such as how many addons have answered or that the stream is opening. Off shows the logo alone.',
    'loading screen progress bar status logo only finding sources buffering',
  ),
  pref('playback', 'Player', true)(
    'sources.externalPlayer',
    'External player',
    'The full path to another player, for example C:\\Program Files\\VideoLAN\\VLC\\vlc.exe. Each source then gets an “Open in” button. ROVE’s own player stays the default.',
    'vlc mpv mpc potplayer open in program path exe',
  ),
  pref('playback', 'Player', true)(
    'playback.hwdec',
    'Hardware decoding',
    'Decodes video on the graphics card. Turn it off only if a video shows blocks or a green picture: the processor then does the work, and 4K may stutter.',
    'gpu graphics card hwdec decoder software artefacts artifacts',
  ),

  // ---------- Subtitles & languages ----------
  pref('languages', 'Languages')('languages.audio', 'Audio languages', 'Your first choice, then the fallbacks in order: a title plays in the first one it has.', 'dub dubbed original spoken language fallback second'),
  pref('languages', 'Languages')(
    'languages.subtitles',
    'Subtitle languages',
    'The languages you read: your first choice, then the fallbacks in order. Audio in one of them counts as understood.',
    'language fallback second',
  ),
  pref('languages', 'Languages')(
    'languages.animeAudio',
    'Anime plays',
    'Dubbed, by your audio languages like everything else, or in its original Japanese with subtitles. Only for titles ROVE can tell are anime.',
    'sub dub dubbed japanese original',
  ),
  pref('languages', 'Subtitles')(
    'languages.subtitleMode',
    'Turn subtitles on',
    'When subtitles come on by themselves: automatically when you would not understand the audio, always, for foreign lines only, or never.',
    'forced signs default automatic foreign auto-select',
  ),
  pref('languages', 'Subtitles')(
    'languages.subtitleType',
    'Kind of subtitles',
    'Which of several tracks is used: plain dialogue, one for the deaf and hard of hearing with sound descriptions, or only signs and foreign lines.',
    'sdh hearing impaired hi deaf cc sound descriptions standard forced type',
  ),
  pref('languages', 'Subtitle sources')(
    'languages.onlineSources',
    'Search the web for subtitles',
    'Asked together when you open Find subtitles in the player, and listed in this order. Drag a source to move it, or use the arrow keys on its handle.',
    'opensubtitles subdl online download find order sources reorder',
  ),
  entry('languages', 'Subtitle sources')(
    'subtitles.opensubtitles',
    'OpenSubtitles',
    'Sign in with your own OpenSubtitles account: downloads then count against its daily allowance, shown here once you are signed in. Five a day work without one.',
    'opensubtitles account sign in login user name password downloads limit',
  ),
  entry('languages', 'Subtitle sources')('subtitles.subdl', 'SubDL', 'Uses your own API key, from your account panel at subdl.com. Free keys search 2,000 times a day.', 'subdl api key account limit'),
  pref('languages', 'Subtitle sources')(
    'languages.onlineAuto',
    'Pick the best match by itself',
    'When subtitles should be on and neither the video nor an addon has any you read, the best web match is added without asking. Each one counts against that source’s downloads for the day.',
    'auto-select automatic download online web',
  ),
  pref('languages', 'Subtitle look')('subtitleStyle.size', 'Size', 'S, M, L and XL are the sizes the player’s subtitle menu offers.', 'subtitle text bigger smaller font size'),
  pref('languages', 'Subtitle look')('subtitleStyle.color', 'Text colour', 'Soft white is the easiest on the eyes in a dark room. Yellow stands out on bright pictures.', 'subtitle color yellow white'),
  pref('languages', 'Subtitle look')('subtitleStyle.edge', 'Edge', 'An outline round the letters, a hard drop shadow behind them, both, or neither.', 'subtitle outline border stroke drop shadow style'),
  pref('languages', 'Subtitle look')('subtitleStyle.background', 'Behind the text', 'A soft dark shadow, a dark box behind the lines, or nothing.', 'subtitle background shadow glow box panel'),
  pref('languages', 'Subtitle look')('subtitleStyle.backgroundOpacity', 'Opacity', 'How dark the soft shadow or the box is.', 'subtitle background transparency darkness see-through alpha'),
  pref('languages', 'Subtitle look')('subtitleStyle.font', 'Font', 'A few good subtitle faces that come with Windows, so the player always has them.', 'subtitle typeface family lettering'),
  pref('languages', 'Subtitle look')(
    'subtitleStyle.weight',
    'Weight',
    'Heavier letters are easier to read over a busy picture. Medium is drawn where the typeface has one (Segoe UI); the others go from regular straight to bold.',
    'subtitle bold thick heavy medium semibold',
  ),
  pref('languages', 'Subtitle look')(
    'subtitleStyle.keepStyling',
    'Styled subtitles keep their own look',
    'Subtitles that come with their own fonts, colours and positions (ASS, common for anime) are shown as their author made them. Off puts your look on their dialogue; signs stay as they are, and karaoke loses its colour sweep.',
    'ass ssa anime override typesetting signs karaoke author',
  ),
  pref('languages', 'Subtitle look', true)('subtitleStyle.outlineSize', 'Edge thickness', 'How wide the outline is, and how far the drop shadow falls.', 'subtitle border outline width stroke shadow distance'),
  pref('languages', 'Subtitle look', true)('subtitleStyle.outlineColor', 'Outline colour', 'Black suits every text colour. The others soften the edge.', 'subtitle border color stroke'),
  pref('languages', 'Subtitle look', true)(
    'subtitleStyle.delayMs',
    'Timing offset',
    'Every video starts with its subtitles this much later, or earlier below zero. The player’s subtitle menu changes it for the video you are watching.',
    'subtitle delay early late timing shift',
  ),
  pref('languages', 'Subtitle look', true)(
    'subtitleStyle.marginY',
    'Distance from the bottom',
    'Raise it to keep subtitles clear of a soundbar, or of the black bars of a wide film.',
    'subtitle position margin height raise lower',
  ),

  // ---------- Audio ----------
  pref('audio', 'Volume')('playback.rememberVolume', 'Remember the volume', 'Each title starts at the volume you last used.', 'loudness level sound'),
  pref('audio', 'Volume')('audio.volumeMax', 'Volume boost', 'Lets the volume go past 100 % for quiet films. Loud scenes can distort.', 'louder amplify quiet maximum'),
  pref('audio', 'Volume')(
    'audio.normalize',
    'Even out loud and quiet scenes',
    'Brings dialogue up and explosions down. Good for late nights.',
    'normalize night mode dynamic range compression loudness dialogue voices',
  ),
  pref('audio', 'Timing')(
    'audio.delayMs',
    'Audio offset',
    'Raise it when Bluetooth headphones play behind the picture: the video waits to match. The player’s audio menu changes the same value while you watch.',
    'bluetooth lip sync delay lag latency headphones out of sync',
  ),
  pref('audio', 'Output', true)(
    'audio.passthrough',
    'Send surround sound untouched to a receiver',
    'Dolby and DTS go out over HDMI as they are, and ROVE keeps the audio device to itself while it plays. Leave it off for headphones, speakers and most TVs.',
    'passthrough bitstream dolby dts atmos truehd hdmi soundbar avr exclusive spdif',
  ),

  // ---------- Home layout ----------
  pref('home', 'Banner')('appearance.heroEnabled', 'Show the banner', 'The large rotating feature at the top of Home.', 'hero featured billboard spotlight'),
  pref('home', 'Banner')('appearance.heroSource', 'The banner features', 'Picks made for you, Continue Watching, or your watchlist. The rows you starred fill in when it has nothing.', 'hero source featured starred watchlist automatic primary'),
  entry('home', 'Banner')('home.heroSecondary', 'The banner takes turns with', 'A second source the banner alternates with, title by title: the starred rows, Continue Watching or your watchlist.', 'hero second secondary source alternate mix'),
  entry('home', 'Banner')('home.heroStyle', 'Banner style', 'Edge to edge behind the top of the window, or a rounded card set in from its edges.', 'hero card inset full width billboard look'),
  pref('home', 'Banner')(
    'appearance.heroTrailers',
    'Play trailers in the banner',
    'The trailer fades in over the picture, and the banner moves on when it ends. It stays silent until you turn the sound on from the banner.',
    'hero trailer video autoplay youtube',
  ),
  pref('home', 'Banner')('appearance.heroTrailerStart', 'Banner trailers start', 'By themselves after a moment on a title, or only while the pointer rests on the banner.', 'hero trailer autoplay hover'),
  entry('home', 'Rows')(
    'home.rowLength',
    'Row length',
    'How many titles a catalog or list row draws at first. More come as you scroll the row, so a long Home stays light. The rows made for you and Continue Watching keep their own length.',
    'shelf length titles per row count how many load',
  ),
  pref('home', 'Rows')('appearance.landscapeContinueWatching', 'Wide Continue Watching cards', 'Episode stills in place of posters.', 'landscape thumbnails stills'),
  pref('home', 'Rows')(
    'appearance.smartRows',
    'Rows made for you',
    'Top picks, Because you watched, Trending, the Top 10s, New releases and your genres. Worked out on this PC from what you watch and looked up on TMDB, with no account and no AI key. Each one can be moved, renamed or switched off in the list below.',
    'recommendations suggestions personal smart for you',
  ),
  entry('home', 'Rows')('home.notInterested', 'Titles marked Not interested', 'Kept out of the rows made for you until you allow them again.', 'hidden hide blocked'),
  entry('home', 'Rows on Home')('home.rows', 'Rows on Home', 'Drag rows to reorder them, switch them on or off, rename them, and star the ones the banner takes titles from.', 'reorder rename hide catalogs order move drag star collections lists edit home'),
  entry('home', 'Rows on Home')(
    'home.addRow',
    'Add a row',
    'A catalog from an addon (one genre of it, if you like), a hidden row, a list from Trakt, MDBList or a media server, a saved Discover search, or a new collection.',
    'trakt mdblist tmdb letterboxd list import catalog genre new row collection',
  ),
  entry('home', 'Rows on Home')('home.resetRows', 'Reset rows', 'Every row back on, under its own name, in the order Home first gave them.', 'default layout restore'),

  // The rows that come from what the profile watches (settings/homeRows.tsx).
  pref('home', 'Continue Watching')('homeRows.continueLimit', 'Continue Watching shows', 'How many titles the row shows on Home. The Library’s Continue Watching has all of them.', 'limit count how many cap number row length'),
  pref('home', 'Continue Watching')(
    'homeRows.continueAirDates',
    'Keep shows that are waiting for an episode',
    'A show you are up to date with stays in Continue Watching while its next episode is less than a month away, and its card says the day it airs. Off, it leaves the row until the episode is out.',
    'air date next episode airs waiting caught up weekly',
  ),
  entry('home', 'Upcoming')('home.upcoming', 'Show Upcoming on Home', 'The row of episodes about to air. It is a row like the others: this is the same switch as in the list of rows below.', 'upcoming airing this week soon schedule new episodes row'),
  pref('home', 'Upcoming')('homeRows.upcomingDays', 'Look ahead', 'How far ahead Upcoming looks. With a week chosen the row is called Airing this week.', 'days window week fortnight month airing this week how far'),
  pref('home', 'Upcoming')(
    'homeRows.upcomingWatchlist',
    'Include my watchlist',
    'Also lists shows on your watchlist that are about to start or come back, and films on it that are about to come out.',
    'premieres films movies new seasons returning releases',
  ),
  pref('home', 'Upcoming')(
    'homeRows.filmRelease',
    'A film counts as out',
    'In cinemas, or when it can be watched at home (digital first, then disc). A film with no home release announced yet is not listed until it has one.',
    'theatrical cinema digital streaming disc release date premiere',
  ),
  pref('home', 'Releases')(
    'homeRows.hideUnreleased',
    'Hide what is not out yet',
    'Keeps titles whose release is still to come out of Home’s rows and the banner. Your watchlist, Continue Watching, Upcoming, the Calendar and Search still show them.',
    'unreleased upcoming future coming soon not released filter announced',
  ),

  // ---------- Appearance ----------
  pref('appearance', 'App')('appearance.accent', 'Accent colour', 'Tints switches, sliders and whatever is selected.', 'theme color sage mist sand rose sky'),
  pref('appearance', 'App')('appearance.navPosition', 'Navigation', 'Home, Search and the rest down the left edge, or across the top so pages get the full width.', 'sidebar menu top bar tabs position'),
  pref('appearance', 'App')('appearance.reduceMotion', 'Reduce motion', 'Cuts animations and transitions short. ROVE also follows the same setting in Windows. Trailers have their own switches.', 'animation accessibility transitions'),
  pref('appearance', 'Posters')('appearance.cardSize', 'Poster size', 'Wherever posters appear: Home, Search, Discover and the Library.', 'card zoom bigger smaller grid'),
  pref('appearance', 'Posters')('appearance.showTitles', 'Titles under posters', 'The name of each title under its poster. Off leaves the posters alone, and rows close up.', 'names captions labels text hide show'),
  pref('appearance', 'Posters')('appearance.showYear', 'Release year under posters', 'The year a title came out, under its name.', 'date year captions hide show'),
  pref('appearance', 'Posters')('appearance.showRatings', 'Ratings on posters', 'A small score in the corner of each poster.', 'imdb score stars rating'),
  pref('appearance', 'Posters')(
    'appearance.episodesLeft',
    'Episodes left on Continue Watching',
    'A small badge on a show’s card with how many aired episodes you still have to watch. It appears where ROVE already has the show’s episode list, and costs no extra requests.',
    'badge remaining count episodes left continue watching unwatched',
  ),
  pref('appearance', 'Previews and trailers')('appearance.hoverPreview', 'Preview on hover', 'A poster in a row widens into a preview and plays the title’s trailer when the pointer rests on it.', 'trailer expand autoplay peek video'),
  pref('appearance', 'Previews and trailers')('appearance.previewDelay', 'Open a preview after', 'How long the pointer rests on a poster before it opens.', 'hover delay wait dwell seconds timing'),
  pref('appearance', 'Previews and trailers')(
    'appearance.trailersMuted',
    'Start trailers muted',
    'Previews and the banner’s trailer start without sound. The speaker button on a trailer turns it on for the trailers that follow, until you close ROVE.',
    'sound mute audio volume silent autoplay banner hero preview',
  ),
  pref('appearance', 'Previews and trailers')(
    'appearance.trailerLanguage',
    // Named like "Titles and descriptions in" below: searching "language" is nearly always for
    // the audio and subtitle languages, and a label of its own would outrank them.
    'Trailers in',
    'A title’s trailer in this language is played when it has one, and its English trailer when it does not. The studio’s own trailers come first.',
    'dubbed language trailer preview banner german french spanish official',
  ),
  pref('appearance', 'Language')(
    'metadata.language',
    'Titles and descriptions in',
    'The language of names, descriptions and artwork that come from TMDB: the banner, previews, the rows made for you, Search and Discover. Your metadata addon has its own language setting: what comes from it (catalog rows, most of a title’s page) follows that one.',
    'metadata language tmdb translate localized names overview artwork posters logos german french spanish',
  ),
  pref('appearance', 'Your streaming services')(
    'homeRows.services',
    'Services you have',
    'Adds rows to Home with what is new and what is popular on them in your country. This only says where a title can be found: ROVE still plays from your own addons and servers.',
    'netflix disney prime max hulu apple streaming providers subscriptions where to watch new on popular on',
  ),

  // ---------- Addons ----------
  entry('addons', 'Add an addon')('addons.install', 'Add an addon', 'Paste the manifest link from the addon’s configure page.', 'install manifest stremio link url torrentio aiostreams aiometadata cinemeta'),
  entry('addons', 'Installed')('addons.installed', 'Installed addons', 'Switch an addon or one of its parts off, change the order, configure, refresh or remove it.', 'order enable disable remove configure refresh catalogs streams metadata subtitles'),

  // ---------- Media servers ----------
  entry('servers', 'Your servers')(
    'servers.list',
    'Your servers',
    'Switch a server off, edit its name and addresses, sign in to it again, choose which profiles use it, or remove it.',
    'plex jellyfin emby silo library libraries edit remove remote local address profiles sign in again home row',
  ),
  entry('servers', 'Your servers')('servers.status', 'Whether your servers answer', 'Each address of each server is asked when this page opens and when you press Refresh.', 'status reachable offline online local remote relay refresh check connection timed out'),
  pref('servers', 'Library')('servers.search', 'Search media servers', 'Search also asks each server that is switched on, and shows what it has first.', 'find results plex jellyfin emby'),
  pref('servers', 'Library')(
    'servers.badge',
    'Mark titles that are on a server',
    'A small mark on the poster of every title one of your servers has, wherever posters appear.',
    'badge poster owned in my library have it available plex jellyfin emby',
  ),
  pref('servers', 'Library')(
    'servers.onlyMine',
    'Only show my servers’ content',
    'Search results, Discover and the poster rows on Home leave out titles that are on none of your servers.',
    'hide filter only mine own library offline kids',
  ),
  pref('servers', 'Library')(
    'servers.artwork',
    'Use the server’s artwork',
    'Titles a server has are shown with that server’s poster, backdrop and logo in place of TMDB’s.',
    'posters backdrops logos custom art images pictures',
  ),
  entry('servers', 'Add a server')('servers.add', 'Add a server', 'By address, with a Plex account, or through Emby Connect.', 'plex jellyfin emby silo quick connect sign in address emby connect plex account pin remote local'),
  entry('servers', 'Add a server')(
    'servers.trackOnly',
    'Track only with my tracking service',
    'ROVE then leaves the server’s own watched marks and resume points alone, and does not report what you play to it. Each server has this switch under Edit as well.',
    'watched state resume sync scrobble report progress trakt simkl server history',
  ),

  // ---------- General ----------
  pref('general', 'Starting ROVE')('general.startScreen', 'Opening screen', 'The screen ROVE shows when a profile opens.', 'start startup launch default first screen landing home library search discover calendar live tv'),
  pref('general', 'Navigation')(
    'general.navOrder',
    'Navigation entries',
    'Drag an entry by its handle to move it, or with the keyboard on the handle press Alt+↑ or Alt+↓. Switch off the ones you do not use. Settings is always there, last.',
    'reorder order hide move entries shortcuts ctrl number home search discover library calendar live tv',
  ),
  pref('general', 'Navigation')('general.navHidden', 'Entries switched off', 'Each entry has its own switch in the list above. This puts every one of them back on.', 'hidden show all navigation restore'),
  pref('general', 'Notifications')(
    'general.episodeAlerts',
    'Tell me when a new episode airs',
    'A Windows notification when an episode of a show you are watching airs, while ROVE is open. ROVE does not run in the background, so nothing arrives while it is closed. Clicking one opens the show.',
    'notify notification toast alert new episode windows action center',
  ),

  // ---------- Accounts ----------
  entry('accounts', 'Tracking')('accounts.tracker', 'Tracker', 'Keeps history, progress and your watchlist in step with PublicMetaDB, Trakt, Simkl or MDBList.', 'trakt simkl mdblist publicmetadb pmdb sync watch history watchlist scrobble sign in connect'),
  pref('accounts', 'Lists and syncing')('tracking.syncEvery', 'Sync with your tracker', 'When ROVE asks your tracker what changed elsewhere.', 'interval frequency timer how often manual refresh every minutes hourly on open'),
  pref('accounts', 'Lists and syncing')('tracking.watchlist', 'Watchlist is kept', 'Where titles you add to your watchlist go besides this PC: your tracker, MDBList with its key, or nowhere.', 'destination save where watchlist sync service device only local'),
  pref('accounts', 'Lists and syncing')('tracking.favourites', 'Favourites are kept', 'On this PC only, or also on your tracker when it has a favourites list.', 'heart favorites loved liked destination where sync'),
  entry('accounts', 'Lists and syncing')('accounts.dropped', 'Dropped shows', 'What happens to a show you stop watching, here and on your tracker.', 'stop watching drop dropped hidden give up resume'),
  entry('accounts', 'AI assistant')('accounts.assistant', 'AI assistant', 'Powers Ask in Search and the For you row, with your own key.', 'ai claude gemini openai chatgpt ollama openrouter groq ask for you recommendations api key model'),
  entry('accounts', 'TMDB')('accounts.tmdb', 'TMDB key', 'Logo art, cast, trailers, recommendations and collections come from TMDB.', 'themoviedb api key artwork cast trailers metadata'),

  // ---------- Metadata ----------
  entry('metadata', 'Ratings')(
    'metadata.mdblistKey',
    'More ratings with an MDBList key',
    'A free MDBList key adds Rotten Tomatoes, Metacritic, Letterboxd, Trakt and MyAnimeList scores beside the one ROVE already shows. It costs one request for each title page you open, and the answer is kept for four days.',
    'mdblist api key rotten tomatoes metacritic letterboxd trakt myanimelist imdb scores critics audience',
  ),
  pref('metadata', 'Ratings')(
    'metadata.ratingOrder',
    'Rating sources',
    'The order they stand in under a title. Drag one by its handle, or press Alt+↑ and Alt+↓ on it. A source that has no score for a title is left out there.',
    'order reorder sort arrange imdb rotten tomatoes critics audience metacritic tmdb letterboxd trakt myanimelist mal scores',
  ),
  pref('metadata', 'Ratings')('metadata.ratingsOff', 'Sources switched off', 'Each source has its own switch in the list above. This puts every one of them back on.', 'hide show ratings sources enable disable'),
  pref('metadata', 'Ratings')(
    'metadata.ratingLinks',
    'Clicking a rating opens its site',
    'Opens the title’s page on IMDb, TMDB, Trakt, Letterboxd or MyAnimeList in your browser. A rating ROVE has no sure address for stays plain text.',
    'link browser open reviews website click external',
  ),
  pref('metadata', 'Title page')('metadata.showAbout', 'Show About', 'The description, tagline, director, writer, release date and the other details.', 'overview synopsis plot description details section hide'),
  pref('metadata', 'Title page')(
    'metadata.showWhereToWatch',
    'Show Where to watch',
    'The streaming services a title is on in your country, from JustWatch by way of TMDB. It is information only: Play still uses your addons and servers.',
    'streaming services providers netflix justwatch availability section hide',
  ),
  entry('metadata', 'Title page')(
    'metadata.region',
    'Country',
    'Where to watch looks services up in this country. Discover’s Where to watch filter uses the same one.',
    'region location country where to watch providers locale',
  ),
  pref('metadata', 'Title page')('metadata.showReviews', 'Show Reviews', 'A few reviews written by TMDB members, each folded to a few lines.', 'critics opinions comments section hide'),
  pref('metadata', 'Title page')('metadata.showVideos', 'Show Videos', 'The title’s trailers, teasers, clips and featurettes, which play on YouTube.', 'trailers teasers clips featurettes youtube extras section hide'),
  pref('metadata', 'Episodes')(
    'metadata.hideSpoilers',
    'Hide episode spoilers',
    'Episodes you have not watched show a blurred picture and no description, on the title page and in the player’s episode list.',
    'spoiler blur stills thumbnails descriptions unwatched episodes',
  ),
  pref('metadata', 'Episodes')('metadata.hideSpoilerTitles', 'Also hide episode names', 'An unwatched episode is then listed as “Episode 4” until you have watched it.', 'spoiler titles names unwatched episodes'),
  pref('metadata', 'Episodes')(
    'metadata.showSpecials',
    'Show the Specials season',
    'Off leaves Specials out of a show’s seasons, unless you have started or watched one of them.',
    'season 0 specials extras hide seasons',
  ),
  pref('metadata', 'Playing')(
    'metadata.prefetchSources',
    'Prepare sources when a title opens',
    'Asks your addons and servers for the film or the next episode as soon as its page opens, so Play starts sooner. Nothing is played, and nothing is added to your history. Never for a title that is not out yet.',
    'prefetch preload background instant play faster sources streams load',
  ),

  // ---------- Live TV ----------
  entry('livetv', 'Providers')(
    'livetv.providers',
    'TV providers',
    'Add, change, reorder, switch off or remove the M3U playlists and Xtream sign-ins Live TV shows. Addresses and passwords are stored encrypted for your Windows account.',
    'iptv m3u playlist xtream codes sign in login server username password epg xmltv guide address provider add remove order',
  ),
  pref('livetv', 'Opening')('live.openTo', 'Live TV opens on', 'The list shown when you open Live TV. A list with nothing in it falls back to your favourites, then to all channels.', 'start default recent favourites favorites last list'),
  pref('livetv', 'Keeping up to date')(
    'live.channelRefreshHours',
    'Read channel lists again',
    'How old a kept channel list may get before Live TV reads it again from the provider. It is only read while Live TV is open.',
    'refresh update reload schedule playlist channels interval',
  ),
  pref('livetv', 'Keeping up to date')(
    'live.guideRefreshHours',
    'Read guides again',
    'How old a downloaded guide may get before it is read again. Xtream providers without a downloaded guide are asked about the channels on screen instead.',
    'refresh update reload schedule epg xmltv programmes interval',
  ),
  entry('livetv', 'Keeping up to date')('livetv.refreshNow', 'Read everything again now', 'Reads every provider that is switched on now, whatever the schedule says.', 'refresh reload update now channels guides epg'),
  entry('livetv', 'Keeping up to date')('livetv.clear', 'Kept channel lists and guides', 'Clearing them frees the space; Live TV reads them again the next time it opens.', 'cache clear storage space delete reset epg'),
  entry('livetv', 'Keeping up to date')('livetv.clearChannels', 'Clear channel lists', 'Removes the channel lists kept on this PC.', 'cache clear channels playlist'),
  entry('livetv', 'Keeping up to date')('livetv.clearGuides', 'Clear guides', 'Removes the guides kept on this PC.', 'cache clear epg xmltv programmes'),
  pref('livetv', 'Channel names')('live.stripPrefixes', 'Leave out country prefixes', 'Shows “US: CNN” or “[UK] BBC One” as CNN and BBC One. A channel you renamed keeps your name.', 'country code prefix strip remove us uk tidy names'),
  pref('livetv', 'Watching')(
    'live.bufferSec',
    'Buffer before a channel plays',
    'How much of a channel is held ready before it starts, and before it carries on after running dry. More waits longer but stutters less on a slow line.',
    'cache buffering stutter lag delay network slow',
  ),
  pref('livetv', 'Watching')('live.showFps', 'Show the frame rate over a channel', 'Frames shown each second against the stream’s own rate, dropped frames and the buffer, for working out why a channel stutters.', 'fps frames per second stutter judder dropped diagnostics stats'),

  // ---------- Profiles ----------
  entry('profiles', '')('profiles.list', 'Profiles', 'Add a profile, or change one’s name, photo, colour, PIN and Kids setting.', 'user name photo avatar picture colour pin lock kids children add delete who is watching'),
  entry('profiles', 'Starting ROVE')('profiles.autoOpenLast', 'Open the last profile when ROVE starts', 'Skips the “Who’s watching?” screen, unless that profile has a PIN.', 'startup picker who is watching launch'),

  // ---------- Data ----------
  entry('data', 'Back up and move')('data.backupKeys', 'Put sign-ins and keys in the backup', 'Adds your tracker and media server sign-ins and your TMDB, MDBList and AI assistant keys. Keep that file like a password.', 'secrets passwords api keys'),
  entry('data', 'Back up and move')('data.backup', 'Back up', 'Saves one .json file you can copy to another PC.', 'export save move transfer another pc'),
  entry('data', 'Back up and move')('data.restore', 'Restore a backup', 'Replaces the addons, profiles and settings on this PC with the backup’s.', 'import load move transfer'),
  entry('data', 'Share your setup')('data.shareCreate', 'Create a code', 'Opens a window where you tick what a friend gets, then makes a code they type into their ROVE, or saves a file you send yourself.', 'share code friend send give export setup invite choose pick which addons collections lists settings profiles api keys media servers file save'),
  entry('data', 'Share your setup')('data.shareUse', 'Use a code', 'Opens what a friend shared, by code or from a file. You tick what to take, and add it to what you have or replace yours with it.', 'share code friend enter redeem import receive setup file open add merge replace'),
  entry('data', 'Your tracking data')('data.export', 'Export my tracking data', 'Saves this profile’s watch history, resume points, watchlist, favourites, dropped shows and rewatches as one file.', 'export download save history json takeout backup watched list'),
  entry('data', 'Folders and reports')('data.logs', 'Logs', 'For reporting a problem: playback events and errors, never addon links or keys.', 'log report problem bug troubleshooting folder'),
  entry('data', 'Folders and reports')(
    'data.report',
    'Copy a report',
    'For whoever is helping you with a problem: ROVE’s version, your Windows version and the last lines of the log, with keys, tokens, passwords and stream addresses taken out. It is put on the clipboard and shown to you first.',
    'send log report bug problem support developer clipboard diagnose troubleshooting version',
  ),
  entry('data', 'Folders and reports')('data.screenshots', 'Screenshots', 'Pictures you saved from the player.', 'pictures capture folder'),
  entry('data', 'Clear, one thing at a time')('data.cache', 'Cached lists and artwork', 'Catalogs, lists, details and ratings ROVE fetched, and the names and pictures it remembers for your titles. All of it is fetched again as you browse.', 'cache clear refresh stale posters images art catalogs'),
  entry('data', 'Clear, one thing at a time')('data.clearIdMap', 'The id map', 'Which IMDb id and which TMDB number are the same title. Titles are looked up again as they are needed.', 'imdb tmdb ids mapping matches clear'),
  entry('data', 'Clear, one thing at a time')(
    'data.clearRecs',
    'Recommendations and “Not interested”',
    'What the rows made for you were worked out from, and the titles you told ROVE not to recommend.',
    'recommendation cache taste profile hidden not interested rows made for you reset',
  ),
  entry('data', 'Clear, one thing at a time')('data.clearLinks', 'Remembered links', 'The link that worked last time for what you played, so Play can start at once.', 'links streams sources cache debrid remembered reuse'),
  entry('data', 'Clear, one thing at a time')('data.clearResume', 'Resume points only', 'The places you stopped at partway. Watched marks and your lists stay.', 'progress positions continue watching playback resume clear'),
  entry('data', 'Clear, one thing at a time')('data.clearShuffle', 'Shuffle history', 'Which episodes “Play a random episode” has already played for each show, so a round does not repeat one.', 'shuffle random episode round played clear'),
  entry('data', 'Clear, one thing at a time')('data.clearSearches', 'Recent searches', 'What you searched for lately, and what you asked the assistant.', 'search history recent queries asks clear'),
  entry('data', 'Clear, one thing at a time')('data.clearAllCached', 'Everything cached', 'The four caches above in one go: lists and artwork, the id map, what the recommendations were worked out from, and remembered links. Nothing you chose or did is removed.', 'clear all cache everything reset storage'),
  entry('data', 'Remove')('data.clearHistory', 'Clear this profile’s watch history on this PC', 'Removes progress, watched marks, the local watchlist and the list of dropped shows. Favourites are kept.', 'delete history progress watched erase wipe'),

  // ---------- About ----------
  entry('about', '')('about.update', 'Updates', 'ROVE looks for a new version when it starts, and whenever you ask here.', 'version new release upgrade check download install'),
  entry('about', 'Built with')('about.credits', 'What ROVE is built with', 'mpv, WebView2, TMDB and the community skip-time databases.', 'credits licence license mpv tmdb third party'),
];

const BY_ID = new Map(ENTRIES.map((e) => [e.id, e]));

export function entryOf(id: string): SettingEntry | undefined {
  return BY_ID.get(id);
}

/** The stored preferences a section's page controls. */
export function sectionPaths(section: SectionId, only?: 'advanced'): SettingPath[] {
  return ENTRIES.filter((e) => e.section === section && e.path && (only !== 'advanced' || e.advanced)).map((e) => e.path!);
}
