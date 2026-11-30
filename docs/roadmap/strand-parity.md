# Feature parity with Strand: work list

The owner uses Strand on Apple devices and wants ROVE to offer what it does. This list was made
on 2026-11-30 from a screen recording of Strand's Mac app (Home, Search, Live TV, Sports and
every Settings page) and from its public site. It records **what a feature does**, in our own
words, as a reference for behaviour only: no code, artwork, wording or layout is to be copied.

Status: `[have]` ROVE does this · `[part]` partly (what is missing) · `[none]` not in ROVE ·
`[wip]` being built now · `[n/a]` only makes sense on Apple devices or needs a paid service.
Batches (A to H) are the order of work at the end.

## Home
- `[have]` Large banner with logo art, year, genre, runtime, age rating, kind, score, overview, rotation dots.
- `[none]` Banner shows the first few cast members (small portraits and names). **B**
- `[none]` Banner style choice: full width behind the window, or an inset card. Primary and secondary source for the banner. `[part]` ROVE has one style and a source choice. **A**
- `[part]` Continue Watching cards show the episode code and time left; Strand also shows how many episodes are left in the show as a badge, and the row title opens a menu. **C**
- `[have]` Rows of posters; rows of wide art tiles that open folders (ROVE ships the same Kaptain collection: Discover, Streaming Services, Genres, Documentaries, Anime, Based on, Moods & Vibes, Studios, By Decade, Networks, Reality TV, Film Collections, Kids and Family).
- `[none]` "Upcoming" row: episodes airing soon for shows being watched, optionally premieres from the watchlist; a setting for how far ahead, and whether films count from cinema or digital release. **C**
- `[none]` "Airing this week" row. **C**

## Rows ("shelves") and their editor
- `[wip]` One list of every row with a show/hide eye, drag to reorder, a line saying what kind of row it is and where it comes from.
- `[part]` Per-row style: classic poster row, or a row of group tiles. ROVE decides by kind. **A**
- `[part]` Edit a row: title, show on Home, its source, edit its group, delete.
- `[part]` Edit a folder in a group: name, cover image address, tile shape (wide or poster), a background image, its sources (drag to reorder, delete), and "show each source as its own row" with a name per row. ROVE has folder editing; check each of these exists. **A**
- `[part]` Add a row from a source list: Trakt lists (browse popular lists or a user's), PublicMetaDB lists, media-server libraries, collections and playlists, TMDB catalogues (Trending movies/shows, Popular, Top rated, Now playing, Airing today, Trending today), a TMDB list or collection by id or link, live-TV favourites. ROVE has Trakt, MDBList and server lists and saved Discover searches; the plain TMDB catalogues and TMDB list/collection by link are missing. **A**
- `[none]` One row per media server showing its own libraries, switched per server. **F**
- `[none]` "Content shelf length": how many titles a row loads (20 by default). **C**

## Search
- `[have]` Search titles and people, recent searches, trending, genre tiles.
- `[none]` Decade tiles (60s to 20s). **D**
- `[none]` A large grid of themed tiles beyond plain genres (for example creature features, dystopian futures, whodunits, workplace comedies, space epics), each opening a browsable set. **D**

## Title page
- `[part]` Ratings from several sources side by side, in an order the user sets, each switchable: IMDb, Rotten Tomatoes critics and audience, Metacritic, TMDB, Letterboxd, Trakt, MyAnimeList (read through MDBList with the user's key). Optionally clicking one opens that site's reviews. ROVE shows one rating. **B**
- `[none]` Switches for sections of the page: About, Where to watch, Reviews. **B**
- `[none]` Hide episode spoilers (stills and descriptions of unwatched episodes). **B**
- `[part]` Show or hide the Specials season. ROVE always shows it last. **B**
- `[none]` Load sources and the trailer in the background when a title page opens, so Play is instant (switchable). **B**

## Posters
- `[part]` Switches: release year under posters, titles under posters, episodes-remaining badge. ROVE has ratings on posters and poster size. **C**
- `[none]` "Poster enhancement": ratings and tags drawn onto poster art by a provider. Low priority. **H**
- `[have]` Trailer preview when the pointer rests on a poster; `[part]` Strand adds a delay setting, start muted, and a trailer language. **C**

## Player and playback settings
- `[have]` Auto-play next episode, auto-select first source, resume.
- `[none]` "Skip details on Continue Watching": a Continue Watching card plays at once (ROVE does this already for the card; check it is a setting). **E**
- `[part]` Preferred resolution cap: highest, 4K, 1080p, 720p, 480p. ROVE has a resolution filter and a regex. **E**
- `[none]` Prefer HDR when available; never use Dolby Vision; convert Dolby Vision profile 7 to 8.1. On Windows these become: prefer or avoid HDR and Dolby Vision sources when choosing, and mpv's own tone mapping. **E**
- `[none]` Loading screen with a progress bar, percentage and status while a stream opens. **E**
- `[have]` Surround sound / passthrough switch.
- `[part]` Audio language and a fallback; subtitle language and a fallback; subtitle type (standard, SDH, forced); auto-select subtitles (automatic, always, forced only, never); anime audio preference (sub or dub). ROVE has ordered language lists and a subtitle mode; fallbacks, subtitle type and the anime preference are missing. **E**
- `[have]` Skip intro, recap and credits buttons, auto-skip intro.
- `[none]` Post-credits scene alert. **E**
- `[none]` "Because you watched": suggestions when a film or a series ends. **E**
- `[part]` Up next: auto-advance, countdown length (5 s there), "wait for the episode to end" instead of starting at the credits. ROVE has countdown and lead time. **E**
- `[have]` Choice of an external player.
- `[none]` Maximum streaming bitrate for media servers (needs server transcoding). **F**

## Subtitles
- `[part]` Online subtitle sources with the user's own keys, searched together in a set order: SubSource, SubDL, Wyzie, OpenSubtitles. ROVE takes subtitles from Stremio subtitle addons. **E**
- `[none]` Auto-sync a subtitle to the audio (beta there). Hard; later. **H**
- `[have]` Auto-select the first subtitle in the preferred language.
- `[part]` Style: font, size, weight, colour, edge style, background, opacity, position, sync offset, with a preview. ROVE has font, size, colour, outline, shadow or box, bold, position; weight choice, edge styles and background opacity are thinner. **E**
- `[none]` Keep a subtitle file's own styling (ASS) or override it with the user's. **E**
- `[n/a]` HDR subtitle brightness (revisit with HDR output).

## Sources
- `[have]` Sources from many providers, badges, filters, auto-play rules.
- `[none]` Custom source ordering: sort rules, filters and a result cap. `[part]` ROVE keeps each addon's order and has filters. **E**
- `[none]` Order of source categories (media servers, IPTV, WebDAV; for ROVE also addons) and of providers within one, by drag. **E**
- `[part]` Source appearance: show or hide the provider title; a custom formatter with templates; badge packs. ROVE shows AIOStreams formatting and built-in badges. **H**

## Media servers
- `[part]` Plex, Jellyfin, Emby by address and sign-in. Strand adds: sign in with a Plex account and pick a server; Emby Connect; a separate remote address used when the local one cannot be reached; a status dot per server saying whether local and remote answer, with the error in words. **F**
- `[none]` Library switches: a badge on posters for titles on a server; only show my server's content; search media servers; use the server's artwork; track only with the tracking service (do not pull the server's watched state). ROVE searches servers and marks "Your server" on sources. **F**

## Live TV (not in ROVE at all)
- `[none]` Providers: M3U playlist address, Xtream Codes sign-in; several at once, ordered; refresh channels and guide on a schedule; clear guide and channel caches. **G**
- `[none]` Guide: channels down the side with logos, a timeline of programmes across, a "now" marker, grid and list views, search channels and programmes, jump to now. **G**
- `[none]` Recently watched and Favourites lists, the provider's categories, hide channels and categories, make your own channel groups, reorder favourites. **G**
- `[none]` Open Live TV into recently watched, favourites or last viewed; guide colour theme; strip country prefixes from names. **G**
- `[none]` Playback: buffer length, catch-up offset, frames-per-second counter. **G**
- `[none]` The provider's films and series (VOD) as rows on Home and as sources on title pages. **G**
- `[none]` Live-TV rows on Home: favourite channels, recently watched, favourite categories. **G**
- `[none]` Recorder, multiview, radio. Later. **H**

## Sports (not in ROVE at all)
- `[none]` Follow teams and leagues; "this week" and "results" lists with kick-off times or scores, the competition and the broadcaster; a match sheet with timeline, statistics, line-ups and standings; hide scores; pick a channel to watch a match on. Needs a sports data source that may be used freely. **H**

## General settings
- `[none]` Opening screen; order of the navigation entries and which are shown. **C**
- `[none]` Notifications for new episodes of shows being watched (Windows notifications). **C**
- `[have]` Settings search.

## Accounts and tracking
- `[have]` Trakt, Simkl, MDBList, PublicMetaDB, or on this device only.
- `[none]` Choose where watchlist adds are saved, separately from the tracker; a Favourites list and where it is saved. **C**
- `[part]` Sync interval (every open, or timed). **C**
- `[have]` Keys for PublicMetaDB, IntroDB, MDBList.

## Data and storage
- `[part]` Clear caches one by one (tracker cache, rewatches, shuffle history, playback progress, link cache, everything). ROVE has clear cache and clear history. **C**
- `[none]` Export tracking data (history, watchlist, favourites, dropped shows, resume points, rewatches) to a file. **C**
- `[none]` Downloads with limits and a location. Later; low value on a desktop. **H**
- `[n/a]` iCloud copy of on-device tracking.

## Metadata
- `[none]` Episode numbering source (TVDB or TMDB); air dates in the local time zone. **B**
- `[none]` Hide titles not yet released from rows and the banner. **C**
- `[have]` Own TMDB key. `[none]` TMDB language for titles, overviews and art. **B**

## Share and import a setup
- `[wip]` Choose what goes in: rows (all, or pick which), the banner's setup, media servers (all, or pick which; sign-ins only if asked), API keys (pick which), playback settings, subtitle appearance, source ordering.
- `[have]` Send with a code. Strand's code is made on the receiving device, eight characters, good for ten minutes; that needs a meeting-point service ROVE does not have. ROVE's is made by the sender and lasts up to a week.
- `[part]` Send as a link or save as a file. ROVE has Back up to a file; a share file with the same choices, and opening one, is missing. **A**
- `[wip]` Import adds to what is there instead of replacing it.
- `[none]` Send the log to the developer from Settings. ROVE opens the logs folder. **C**

## Order of work
- **A. Rows and sharing** (in progress): the row editor, per-row style, TMDB catalogues and TMDB lists as rows, folder options, banner styles and sources, share choices, share file.
- **B. Title page and metadata:** several ratings, section switches, spoiler hiding, Specials switch, prefetch, cast on the banner, episode source, TMDB language.
- **C. Everyday options:** opening screen and navigation order, Upcoming and Airing this week rows, Continue Watching badges and limit, poster switches, preview delay and mute, watchlist and favourites destinations, sync interval, new-episode notifications, cache and export tools, send log.
- **D. Search:** decade tiles and themed tiles.
- **E. Playback:** resolution and HDR preferences, loading progress, language fallbacks and subtitle type, anime preference, up-next options, post-credits alert, end-of-film suggestions, online subtitle sources, subtitle style extras, source ordering.
- **F. Media servers:** account sign-ins, remote address, status, library switches, server rows.
- **G. Live TV:** providers, guide, favourites and groups, playback, VOD and Home rows.
- **H. Later or uncertain:** sports, recorder and multiview, downloads, subtitle auto-sync, source formatter templates, poster enhancement.
