# Changelog

All notable changes to ROVE. Dates are when the change was made. Screenshots live in
`docs/screenshots/` and are linked from the entry that introduced the screen.

## 0.4.5 — 2026-12-01

**Changed**
- One code, 8 characters, made by the device that has the setup: Share your setup → Create code
  shows it, and the other device types it under Use a code. The 45-character code is gone, and
  so is Send with a code. The code is cancelled, and the copy behind it deleted, when the window
  closes with nobody having taken it.
- This is version 2 of the short-code protocol (docs/apple/short-code.md, with new test
  vectors). ROVE on Apple devices still speaks version 1, so the two do not work together until
  the Apple app is updated.

**Checked**
- Version 1's Apple test vectors still match with version 1's labels; version 2's vectors are
  pinned in the tests. Both sides against each other, including a forged answer (refused, and the
  code ends), a setup that does not open, a closed code and one that ran out. Through ntfy.sh:
  Create code in the page, taken by a stand-in receiver, which got the long code, and the page
  showed "Sent to"; a code shown by a stand-in sender, typed into Use a code in the page, which
  got the long code and told the sender its copy could not be fetched (a copy that did not exist).
  1,701 tests pass; type check clean.

## 0.4.4 — 2026-12-01

**Added**
- Share a setup with an 8-character code, the same as ROVE on Mac, iPhone, iPad and Apple TV.
  Settings → Data → Use a code now shows a code (good for ten minutes) for another device to send
  to; Share your setup has Send with a code, where you type the code the other device shows. The
  long code still works ("Have a longer code?").

**Checked**
- The Apple app's four test vectors (mailbox topic and exchange generator) match; X25519 matches
  the platform's own; both sides against each other, including a wrong guess, a forged reply and
  a code that ran out. Through ntfy.sh itself: the page sent a real setup (built-in collections
  and Home layout only) to a stand-in receiver, which got the long code and said so, and the copy
  was deleted; a code sent to the page arrived and its failure was reported back. Not yet tried
  with a real Apple device. 1,700 tests pass; type check clean.

## 0.4.3 — 2026-11-30

**Fixed**
- IMDb trailers in hover previews were drawn squashed, with a black band under the picture.
  Windows draws a playing video as a layer of its own, and that layer ignored the scaling and
  cropping the preview used. The video is now sized to the file's own shape and placed without
  either, in previews and in the Home banner.
- Trailers cut wider than 16:9 (2.39:1 films) in IMDb's newer files no longer show a black strip
  in previews: the preview zooms by the film's widest picture as IMDb lists it, up to 1.4×.

**Checked**
- In a test copy, a real capture of its window (not the page's own screenshot, which never showed
  the fault): before, Spider-Man: Brand New Day's trailer filled about 469 × 225 of its 469 × 264
  preview; after, Spider-Man and Street Fighter fill the whole preview in natural proportions, and
  the Home banner's trailer fills the banner. 1,688 tests pass; type check clean.

## 0.4.2 — 2026-11-30

**Changed**
- Trailers in hover previews and the Home banner now play the studio's own trailer from IMDb as a
  plain video: the picture appears within about a second, with no YouTube buttons, title or logo,
  and the opening rating card and black are skipped. YouTube is used when IMDb has no trailer.
  Settings → Appearance → Trailers from switches to YouTube only.
- Hover previews open on every title card: posters in grids (Discover, Library, See all, lists,
  collections, search) float over the grid without moving it, and wide cards (Continue Watching,
  Upcoming, featured rows) grow a little and play the trailer.
- Settings are simpler: 13 sections under five headings, short labels, explanations only where
  they prevent a mistake, and rare settings under one Advanced at the bottom of their page. All of
  Home's settings are on one page; audio and subtitles share a page.

**Fixed**
- A trailer that cannot play leaves the picture showing, with no error from YouTube.

**Checked**
- In a test copy of the signed build, hovering a poster in "Top picks for you" opened its preview
  and an IMDb trailer was playing 1.0 s later, with no YouTube controls
  ([screenshot](docs/screenshots/home-preview.jpg)); in an earlier test build 18 of 19 titles had
  an IMDb trailer, 0.6–1.1 s from hover to picture, and the one without fell back to YouTube.
- Settings → Appearance in the signed build, with Trailers from
  ([screenshot](docs/screenshots/settings-appearance.jpg)). 1,685 tests pass; Windows Defender
  finds nothing in the Setup.

## 0.4.1 — 2026-11-30

The first update delivered from inside the app on a code-signed build.

**Changed**
- The trailer language setting is called "Trailers in", like the language setting beside it.

**Checked**
- Updated a real installed 0.4.0 from Settings → About: the Setup was downloaded and checked in
  about a second, ROVE closed, Setup installed it without a question, and 0.4.1 was running
  about three and a half seconds later, still signed. Windows Defender raised nothing.

## 0.4.0 — 2026-11-30

The largest update so far: a full audit with fixes across the app, then most of what Strand
offers that ROVE did not.

**Fixed**
- Autoplay skipped an episode: when the countdown started the next episode, the card carried its
  finished countdown into that episode and started the one after it at once. Each episode now
  has its own card, and nothing moves on by itself from an episode watched less than halfway.
- The banner froze on one title, until it was switched off and on, when a trailer stopped by
  itself; it now notices, nudges the trailer, and moves on. A trailer no longer plays out of
  sight (with sound, when sound was on) when Home is left while it loads, or while the window is
  minimised. A banner that failed to load at start is asked for again.
- The next episode or video started paused when the one before sat on its last frame.
- Trakt: watched ticks vanished within minutes and finished shows read "Play S1 E1" (Trakt now
  pages its watched lists). Simkl: finished shows lost their ticks at sync, watchlist adds never
  arrived, and removing a title from the watchlist deleted its watch history there. A tracker
  answer missing much of the history is no longer believed. Both are asked "anything changed?"
  before the whole library is fetched again.
- The Bluetooth audio offset worked backwards.
- "Remove from Continue Watching" came back from the tracker after a stop.
- After a special or an extra, the wrong episode was offered next.
- A Kids profile's Search showed unfiltered addon results.
- Back from a title to Search lost the scroll position; one dead addon made every empty search
  read "Search did not load".
- Rows opened scrolled into their middle, a row could stick to the pointer after a drag, and a
  row moved by a hover preview stayed moved. Home no longer jumps as the banner arrives, and no
  longer redraws in full on every saved position.
- The default subtitle "shadow" drew a thin hard sliver, not a shadow.
- Calendar said "Nothing airing" when shows had failed to load. Removing a watchlist title did not
  reach PublicMetaDB.
- About 40 smaller fixes; the audits are in `docs/audit/2026-11-30-*.md`.

**Added: Home and discovery**
- Rows made for you now read your whole history: film series count once, anime and the other
  languages you watch are recognised, and weakly rated or barely seen titles are left out. New
  rows: New seasons of shows you watch, More from film series you started, More with an actor or
  director you return to, Critically acclaimed, Today's pick, Hidden gems that are old enough to
  be found, and genre rows made of the kinds of title you actually watch together. Every
  recommended title says why it is there. The banner features picks made for you, chosen daily.
- Edit Home in place: drag rows (or Alt+arrows), hide, rename, choose each row's style (posters,
  wide cards or numbered), star rows for the banner, with Undo. Add a row: addon catalogs by
  genre or year, ten TMDB charts, a TMDB list or collection by link, lists, saved searches.
  Settings → Home layout is the same list. Banner style (full or card) and a second banner source.
- Upcoming (or Airing this week) row, From your favourites row, a Continue Watching limit, and a
  switch to keep titles that are not out yet off Home.
- Search: browse genres, decades and 78 themes (heists, time travel, K-drama, limited series and
  more) before you type. Discover filters by keyword, and a theme opens there under its name.

**Added: titles and watching**
- Title page: ratings from IMDb, Rotten Tomatoes, Metacritic, TMDB, Letterboxd, Trakt and
  MyAnimeList (with your MDBList key), About, Where to watch (data from JustWatch), Videos,
  Reviews and the rest of a film series. The main button says Play, Resume, Rewatch, or when the
  next episode airs; Shuffle plays a random episode. Hide episode spoilers; show or hide Specials;
  sources prepared when a page opens so Play is immediate.
- Favourites, and "Stop watching this show" with a Dropped list; both sync where the tracker can.
- Picture quality preferences (highest resolution, prefer HDR, never Dolby Vision), your own
  source order, a loading screen that says what is happening, up-next countdown length or wait
  for the episode to end, a note when a film has a scene in its credits, suggestions when a film
  or series ends, and a sleep timer.
- Subtitles: languages with fallbacks and regional kinds, standard / SDH / forced, anime dub or
  original, weight, edge, soft shadow or box with opacity, keep a styled file's own look, and
  Find subtitles from OpenSubtitles (your own account) and SubDL (your own key).

**Added: Live TV**
- Add an M3U playlist or an Xtream sign-in and watch its channels with a guide, search,
  favourites, groups, hidden channels, renaming, catch-up where the provider keeps programmes,
  and reconnecting. Smooth with tens of thousands of channels.

**Added: servers, sharing, settings**
- Media servers: sign in with a Plex account (several servers at once), Emby Connect, a remote
  address used when the local one does not answer, status per address, a badge on posters for
  titles on your server, only show your servers' content, server artwork, a Home row per server,
  track only with your tracking service, and sign-ins per profile.
- Share your setup: tick exactly what goes (which addons, collections, settings groups, profiles,
  keys, servers), or save it as a file; the receiver ticks what to take and adds it to their own
  setup or replaces it. Tracker sign-ins are never shared.
- Settings → General: opening screen, navigation order and which entries show (Ctrl+1 to 9
  follow it), new-episode notifications. Accounts: where the watchlist and favourites are kept,
  and how often the tracker is asked. Data: export tracking data, clear caches one at a time,
  copy a report for a bug with keys and addresses removed. A backup file now also carries each
  profile's watchlist, favourites and dropped shows.

**Checked**
- In a test copy of the signed build (its own data folder, a copy of a real history and its
  0.3.1 settings), with a test-only addon that plays a 10-second public clip for every episode:
  Breaking Bad S1 E1 ran into E2 at 10.9 s, E3 at 20.9 s and E4 at 31.3 s, each episode playing
  its whole clip, and after three episodes with no input the player asked "Are you still
  watching?" ([screenshot](docs/screenshots/player-still-watching.jpg)).
- Home with the rows made for you and a personal banner with its reason
  ([Home](docs/screenshots/home.jpg)); Live TV with a public iptv-org playlist: channels and
  categories at once, a channel playing ([guide](docs/screenshots/live-tv-guide.jpg),
  [playing](docs/screenshots/live-tv-playing.jpg)); leaving it and playing a film, which played,
  with suggestions at its end ([screenshot](docs/screenshots/player-suggestions.jpg)).
- The program and the Setup carry a valid, timestamped signature; the build installs updates
  itself; Windows Defender finds nothing in either and raised nothing while the test copy ran.
- Type check clean; 1,630 interface tests and 30 shell tests pass.
- Not checked: installing an update from inside the app (it needs a newer signed release to
  update to: the first chance is the next one); real accounts and servers (Trakt, Simkl, Plex,
  Emby, Jellyfin, MDBList, OpenSubtitles, SubDL, an Xtream provider); new-episode notifications
  on the desktop; how the motion of the new Home, drag and previews feels.

**Changed**
- Code-signed. The program, the Setup and its uninstaller carry the publisher's signature, and
  updates install from inside the app again: the Update button downloads, checks and installs the
  new version, and ROVE reopens.

## 0.3.1 — 2026-11-25

**Added**
- Share your setup with a code. Settings → Data → Create a code makes a short code (45 letters
  and digits). A friend enters it in their ROVE, in Settings → Data → Use a code or on first
  start, and gets your addons, profiles, settings, Home layout and collections. They see what
  the code holds and confirm before anything is replaced.
- What is and is not shared: watch history, recent searches, profile PINs, per-show audio and
  subtitle choices and the external player never are. API keys and sign-ins are included only
  if you switch that on, and such a code lasts one day. Addon links are always included, and a
  link can carry that addon's own keys: that is how the friend gets the same addons.
- Where the copy is kept: it is encrypted on your PC and stored at paste.unredacted.org
  (privatebin.net if that is unreachable), public services built to hold text they cannot read.
  Only someone with the code can open it. It is deleted by itself after at most a week, and Stop
  sharing deletes it at once.
- A setup that arrives by code cannot set a profile PIN, a profile picture from the web or an
  external player on the PC that receives it.

**Checked**
- Between two test copies of this build, each with its own data folder and only the default
  setup: one made a code in Settings → Data ([Data](docs/screenshots/settings-data.jpg)); the
  other, on its first start, took the code typed in lower case with spaces, showed what it held
  ([Use this setup?](docs/screenshots/share-use.jpg)), applied it and opened on a Home with the
  shared collections; Stop sharing in the first then made the code answer "There is nothing at
  paste.unredacted.org for this code any more".
- 555 unit tests pass, among them: the code's check characters catch a wrong or swapped
  character; a tampered copy is refused; a copy made without keys holds none of the test keys;
  a code can only reach the two services.
- Windows Defender finds nothing in the program or the Setup.
- Not checked: a code carrying real keys or real addons (the tests use made-up ones); the
  fallback service from inside the app (tried only from outside it); the Copy button; two
  different PCs.

## 0.3.0 — 2026-11-25

**Added**
- Resting the pointer on a poster in a row opens it where it sits: the card widens into a 16:9
  preview with the title's backdrop, then its trailer, with the logo, year, age rating, length
  and genres, and Play, Watchlist, Details and a sound button. The row slides just enough to
  keep it whole, one preview is open at a time, and the banner's trailer waits meanwhile.
  Appearance has a switch for it; Reduce motion turns it off too.
- Rows can be dragged with the mouse: click, hold and pull. Let go and the row carries on a
  little and comes to rest on a card. A drag never opens the card it ended on.
- Search is rebuilt. Before you type: recent searches, Trending now, genre tiles and popular
  people. As you type: a best match with Play, Details and Watchlist, then rows for Movies,
  Shows, People, your media servers, your library and what addons add; chips to narrow by kind,
  a sort, and a year typed at the end works as a year filter ("dune 2021"). The whole page works
  from the keyboard.
- Discover is rebuilt around finding something: filters for genres, years, rating, length,
  language and where to watch (by country), starting points such as Critically acclaimed, Hidden
  gems and Under 90 minutes, Surprise me, and Save to Home, which turns the current search into a
  Home row that stays current. The addon catalog browser is still there, under Catalogs.
- A font picker for subtitles: Segoe UI, Arial, Verdana, Trebuchet, Bahnschrift, Georgia and
  Consolas, each shown in its own face. All come with Windows, which is what the player draws
  with. Segoe UI is the new default; the old default, Inter, was never available to the player.
- Settings is reorganised: sections grouped as Watching, Home and look, Content and This PC; a
  search box (Ctrl+F) that finds any setting; rarely changed settings under Advanced; and a
  reset for each section, with Undo.
- The player's Speed and Picture menus have a Back heading that returns to More, and Escape goes
  back one level instead of closing everything.

**Changed**
- Top 10 rows: each place now has its own narrow column beside the poster ("01" to "10"),
  instead of a large numeral behind the art.
- The row arrows are small round buttons level with the middle of the posters. They were tall
  strips of shade that dimmed half of the first and last poster.
- The Update button (unsigned builds) hands the new Setup's own download link to the browser, so
  the file downloads straight away with no web page to click through. Installing from inside the
  app stays a build option for code-signed builds.

**Fixed**
- Hovering a card in a row cut off its top edge and glow: each card was being clipped to its own
  box. The hovered card is no longer clipped, and rows leave room above for the lift.
- Seasons with specials or extras drew wrong episodes or left stale ones behind after switching
  season. Addons that list a video twice gave two rows the same identity; the title page and
  the player's episode list now share one guide that keeps them apart, with numbered seasons
  first, then Specials, and a season's extras after its episodes.
- Library posters were often blank. Posters now come from TMDB by the title's id first and from
  the addons second, and one that fails to load is replaced instead of left empty.

**Checked**
- In a test copy of this build (its own data folder, a copy of a real history): the picture
  plays; a poster's preview opens in place, shows the backdrop and then plays the trailer while
  the banner's trailer waits ([preview](docs/screenshots/home-preview.jpg)); a row dragged with
  a simulated mouse follows it, carries on and rests on a card without opening one; the round
  arrows; the Top 10 columns ([Top 10](docs/screenshots/home-top10.jpg)); Speed and Picture go
  back to More by the heading and by Escape ([Speed](docs/screenshots/player-speed.jpg)); a
  saved "Inter" becomes Segoe UI in the picker, and the player draws a test subtitle in Segoe UI
  and, switched, in Georgia; Search before typing and for "dune 2021"
  ([search](docs/screenshots/search.jpg)); Discover ([discover](docs/screenshots/discover.jpg));
  Library with every poster on screen loaded; Supernatural's Specials, seasons 2, 15 and 1 in
  turn, each with its own episodes.
- Type check clean; 518 unit tests pass; Windows Defender finds nothing in the program or the
  Setup, and raised nothing while the test copy ran.
- Not checked: dragging with a real mouse (the drag was simulated inside the page); how the
  preview's motion feels; Search results from a real media server; Ask with a real key; the
  Update button's download, which can only be tried from this version once a newer one exists.

## 0.2.3 — 2026-11-25

**Fixed**
- Scrolling Home was laggy. Three things were drawn at a cost on every frame and are gone: a blur
  that sat, hidden, behind the rating chip on every poster (191 of them on a full Home); the fade
  masks on the banner, which are expensive over a playing video; and the trailer being torn down
  and rebuilt as the banner scrolled out of and into view. The trailer now pauses and stops being
  drawn while it is out of sight, and carries on when you come back.
- The banner's trailer left dark bars with hard edges in wide or short windows. It now covers the
  banner at any window shape.

**Added**
- A volume slider opens beside the banner's sound button; the level is remembered.

**Checked**
- Home at rest: 75 frames a second, no long tasks, nothing re-rendering (10 s, test copy on a
  copy of a real history). Scrolling smoothness itself was not measured with a scripted scroll.
- Browser build at a 2000×620 window: the trailer covers the banner, no masks are in use, the
  slider is present.

## 0.2.2 — 2026-11-25

**Fixed**
- Windows Defender quarantined ROVE after it updated itself (Trojan:Win32/Bearfoos.A!ml, a
  machine-learning verdict): an unsigned program that downloads an installer and runs it looks
  like a dropper. Builds that are not code-signed no longer do that. The Update button still
  finds new versions, and now opens the download page; you run the Setup, and everything you set
  up stays. Installing updates from inside the app is a build option (`self-update`) kept for
  code-signed builds.
- Releases 0.2.0 and 0.2.1 were withdrawn for this reason.

**Removed**
- Home no longer takes its colour from the banner: the colour did not always follow the banner,
  and the plain dark page is back.

**Faster**
- The banner loads only the picture that is showing and its neighbours, not all eight at once.
- Wide cards (Continue Watching) load pictures sized for a card instead of banner-sized ones.
- The Claude client library loads when Claude is first asked something, not at start: the app's
  start-up script is about a third smaller.

**Checked**
- Defender scans the program and the Setup clean; the installed copy ran on a test data folder
  without being flagged.

## 0.2.1 — 2026-11-25

**Fixed**
- Updating from inside the app did not install: the installer tried to restart itself quietly
  and Windows refused. An update now runs the installer in plain view with every question
  answered for you: a short progress window, then ROVE reopens.
- The player's More menu is wide enough for its labels.

**Checked**
- An installed 0.2.0 on a test data folder found this release, downloaded and verified it,
  installed it and reopened as 0.2.1.

## 0.2.0 — 2026-11-25

The first release that updates itself. Everything under "Audit and repair" below is part of it.

### Discovery, lists, assistant, updates

**Added**
- **Rows made for you.** Home builds streaming-service style rows from your own history, with no
  account and no key to enter: Top picks for you, Because you watched …, Trending this week,
  numbered Top 10 movies and shows, New releases you might like, rows for your strongest genres,
  Hidden gems and From your watchlist. Titles you have watched, are watching or marked "Not
  interested" are left out, and one title does not repeat across rows. One switch in Settings →
  Home layout turns them all off.
- **Lists from Trakt, MDBList and your media servers.** "Import lists" (Library → Collections,
  Settings → Home layout, and inside a collection's editor) adds your lists, liked, popular and
  searched lists, or a pasted link, as rows on Home or as folders in a collection. Server
  collections and playlists count as lists.
- **The built-in Home's Trakt folders work.** Kaptain's Collection ships with 326 Trakt-list
  folders that could not load before; they do now. Folders and collections an earlier build
  removed for that reason are put back once, without touching anything you made.
- **AI assistant** (Settings → Accounts) with your own key: Claude, Gemini, or any
  OpenAI-compatible service. "Ask" in Search takes a request in plain words and shows real
  titles with a one-line reason each; a "For you" row on Home refreshes at most once a day.
  Nothing is sent unless you connect one.
- **Update button.** ROVE looks for a newer release at start and in Settings → About; updating
  downloads the Setup, checks it against the release signature, installs and reopens ROVE.
- **Banner like a streaming service's.** A title's trailer fades in over its art, the description
  steps aside and the logo shrinks while it plays, and the banner moves on when it ends. It can
  start by itself or only under the pointer, has a sound button (quiet by default), and never
  shows YouTube's own controls. Settings → Home layout also chooses what the banner features:
  the rows, Continue Watching, or your watchlist.
- **Home takes its colour from the banner** (removed again in 0.2.2).
- **Navigation on the left or across the top** (Settings → Appearance).
- **Player:** button names show at once on hover; Speed, Picture, Picture in picture, Playback
  info and Keyboard shortcuts moved into one More menu; the episode list has a season picker,
  opens on the episode that is playing and shows each episode's description. The title page uses
  the same season picker when a show has more than six seasons.

**Fixed**
- Side panels (episodes, sources) could not be scrolled: the panel grew taller than the window.
- Trakt sign-in follows Trakt's current system (its sign-in host, no app secret).
- Backups include the assistant and MDBList keys when keys are included.

**Changed**
- One version number for the app, the page and the installer (`shell/Cargo.toml`).
- The installer waits for ROVE to close during an update instead of giving up, and reopens it.
- GPL-3.0 licence, a privacy note (PRIVACY.md) and credits added.

**Checked**
- Typecheck; 316 unit tests in the page, 4 in the shell (including that an update with a wrong
  or missing signature is refused).
- A test copy of the built app on a copy of a real synced history: the made-for-you rows appear
  under Continue Watching in order; the banner's trailer plays and fades into the page colour
  with no edge; the navigation bar takes the colour; the player shows its picture with the
  shorter control bar and More menu. Windows Defender scans the build clean.
- In the browser build: list import with public Trakt lists read for real; MDBList with stand-in
  answers; the assistant's screens against a stand-in service; top navigation; the page colour.
- Trakt's sign-in host answered a device-code request made with ROVE's app id.
- Not checked: a real assistant key; Trakt, MDBList or media-server accounts; the update
  download and install against a published release (checked after this release exists).

**Note**
- An earlier form of the updater made Windows Defender's machine-learning check flag ROVE itself
  (it started the installer with "silent" switches, which reads as a dropper). The app now passes
  only an update marker and the installer makes itself quiet. Unsigned builds can still be
  flagged by such checks; code signing is the lasting answer.

### 2026-11-25 — Audit and repair

The whole app was read for defects and the findings were worked through. The lists, with the
state of every item, are in `docs/audit/` (player, tracking, and everything else): 96 fixed,
10 partly, 2 open.

**Fixed: playback**
- No picture during playback. The video window was cut out from under the page (sibling
  clipping), and the main window lost the style that keeps it from painting over its children
  each time it was shown, maximized or put in full screen. The style is now enforced on every
  change and the video window is no longer clipped.
- Play no longer waits for the slowest stream addon: it starts once no unanswered addon could
  change the choice, or a few seconds after the first answer.
- A film or last episode that reaches its end is marked watched and the player closes; with a
  next episode it starts (auto-play and "still watching" respected). The Up Next card retracts
  when you seek back.
- The exact position is saved (and queued for the tracker) on every way out of a video:
  episode change, source change, leaving the player, closing the window. A media server gets its
  stop report.
- A link is remembered only after it has actually played; a failed one is forgotten, and the
  "finding a fresh source" loop is gone. Position survives a failed or slow source switch.
- Picture mode, zoom, subtitle delay and speed no longer leak into the next video. Shortcuts keep
  working after using the volume slider, with Caps Lock on, and are off under dialogs.
- Picture in picture: the small window drags by its picture, ignores full screen, and returns to
  the size and state it came from. External player: ROVE pauses and says whether it opened.

**Fixed: Continue Watching and tracking**
- Continue Watching was missing from Home when collections were pinned (they were forced above
  every row). Home now follows the order in Settings → Home layout exactly.
- One id per title. History pulled from a tracker was stored under `tmdb:` ids because a failed
  id lookup was remembered forever; "next episode" cards, names, art and the title page's ticks
  and Resume button then did not line up. Lookups are retried, existing entries move to the
  IMDb id once it is known (nothing is dropped when it is not), and metadata and sources fall
  back to the other id form.
- Sync no longer deletes a resume point that is newer here than on the tracker, no longer treats
  a failed or partial download as "removed elsewhere", keeps unsent changes if the app closes
  mid-send, and cannot write one profile's data into another during a profile switch.
- "Watched" is sent once per viewing instead of every few seconds through the credits. Bulk
  marks skip episodes already watched. Watchlist changes queue and sync both ways.
- Poster-style Continue Watching cards play on click and have Remove and Mark watched.

**Fixed: Home, browsing, settings**
- Back and forward arrows are hidden on Home and wherever neither goes anywhere. Sidebar tabs
  return to the screen you left instead of stacking copies.
- Banner trailers play only while the pointer rests on the banner, and page media no longer
  appears in the Windows media overlay or takes the media keys.
- Long dropdowns scroll; Escape in a dropdown no longer closes the dialog around it; window
  buttons work while a dialog is open.
- A failing addon shows an error with Try again instead of empty content or minutes of
  placeholders; a failed "load more" keeps what was loaded.
- Default collections: sources ROVE cannot show are removed at seed, import and once for
  collections already saved. The folder editor has a genre picker; "Add folder" then Cancel
  leaves nothing behind; tile shape applies per tile.
- Deleting a profile and restoring a backup ask first; a PIN-protected profile needs its PIN to
  be edited; undo for a removed addon or server restores it as it was.
- A saved file that exists but cannot be read is no longer replaced by an empty one.

**Added**
- A ⋯ menu on every Home row (also on right-click of its header): Move up, Move down, Hide from
  Home, Edit folders, Home layout. Settings → Home layout has an Edit folders button per
  collection.
- Scroll bars are hidden everywhere.

**Checked**
- Typecheck; 120 unit tests.
- Packaged build in a test copy with its own data folder: a sample clip shows its picture with
  the controls on top in windowed, maximized and full screen (the app's own window area
  captured); at the end of the clip the player closes back to Home.
- A copy of a real PublicMetaDB-synced history (28 resume points, 649 watched): all entries kept,
  positions unchanged, 637 watched entries moved to IMDb ids, 12 with no match left as they were.
- Browser build with the same history and Cinemeta: Continue Watching shows names, art and
  "Next" cards.
- Not checked: a real session with stream addons and a tracker account (sign-ins are not copied
  into test copies), real media servers, subtitle shadow style, Plex address recovery.

### 2026-11-24 — Windows installer

**Added**
- `ROVE-Setup-<version>.exe` (about 36 MB), built by `tools\make-installer.ps1` with Inno Setup.
  Installs for the current Windows account without an administrator prompt, adds Start menu and
  optional desktop shortcuts, registers an uninstaller in Settings → Apps, and checks for
  WebView2 first. Installing over an existing copy updates it in place; your data in
  `%LOCALAPPDATA%\ROVE` is kept, and uninstalling asks before removing it.
- ROVE holds a named lock while it runs so Setup can tell it is open and ask you to close it
  instead of replacing files in use.

**Checked**
- Silent install into a test folder: files, Start menu entry and Apps entry created; the
  installed copy opened and played a sample stream. Silent uninstall removed the files, the
  shortcut and the Apps entry and left the ROVE data folder untouched.
- Installing over a running ROVE in silent mode stops with an error rather than replacing files
  in use; the interactive Setup shows Inno Setup's "close ROVE first" prompt instead (not
  clicked through here).
- Not signed: Windows SmartScreen warns on first run.

### 2026-11-24 — Media servers, tracker choice, collections for everyone, smooth scrolling

| Media servers | Accounts |
|---|---|
| ![Settings · Media servers](docs/screenshots/settings-servers.jpg) | ![Settings · Accounts](docs/screenshots/settings-accounts.jpg) |
| ![Home collections](docs/screenshots/home-collections.jpg) | ![Collection editor](docs/screenshots/collection-editor.jpg) |

**Added**
- Media servers (Settings → Media servers): Jellyfin, Emby, Silo (which speaks Jellyfin's API)
  and Plex. Jellyfin, Emby and Silo sign in with a username and password, or Quick Connect where
  the server has it on; Plex signs in through plex.tv in the browser and lists the account's
  servers, and ROVE picks the address that answers (local first, relay last).
- Each server adds rows to Home (Continue on, Recently added, one per library), results to
  Search (listed first), and its own copy as a source next to addon sources, marked "Your
  server". Titles the server knows by IMDb id are the same title as from addons: one page, one
  Continue Watching entry, one tracker history. Titles only on the server open from the server.
- Playback from a server is direct play of the original file, and the server is told about
  start, progress, pause and stop, so its own resume points and watched marks stay right.
- Tracker choice per profile (Settings → Accounts): PublicMetaDB, Trakt, Simkl or MDBList.
  Trakt and Simkl sign in with a short code shown in ROVE and approved in the browser (Simkl's
  newer device sign-in, falling back to its PIN sign-in); MDBList and PublicMetaDB use an API
  key. Every tracker syncs resume points, watched history and the watchlist both ways; Trakt
  rewatches are respected, and tokens renew themselves. Continue Watching is always kept on this
  PC whether or not a tracker is connected.
- Resume points that a tracker only knows as a percentage start at that share of the video and
  do not show minutes left.
- Backups include tracker sign-ins and media servers when keys are included.
- Every new profile starts with the bundled collection set (streaming services, networks,
  genres, moods, studios, decades and more), so Home is full without importing anything.
- The banner takes titles from the first collection when no catalog row feeds it, and uses
  textless backdrops.
- Edit collections and their folders from Home and the Library: rename, reorder, cover art,
  sources, and a right-click menu on every folder.
- ROVE has its own TMDB key built in; a personal key in Settings → Accounts still wins.

**Fixed**
- Scrolling Home was slow. Cards no longer each carry a shadow and animation, off-screen rows
  and cards skip layout and paint, and the banner no longer pans its image. Measured in the real
  window on a copy of a full Home (19 rows): before, 70.8 fps with frames up to 133 ms; after,
  74.8 fps on a 75 Hz screen with one slow frame (27 ms).
- A catalog source that ignores paging (returning the same titles for every page) made rows and
  "See all" keep asking for more forever. A page with nothing new now ends the list.

**Checked**
- Unit tests for the Trakt, Simkl and MDBList mappings and request bodies, and for the
  Jellyfin, Emby and Plex adapters (ids, image and file links, headers, play reports).
- In the running interface against a stand-in Jellyfin server: sign-in, Home rows, Search, a
  server-only show's page and episodes, and the source list. Not yet checked against real
  Jellyfin, Emby, Silo or Plex servers, or real Trakt, Simkl and MDBList accounts.
- Trakt and Simkl sign-in need ROVE's app ids at build time (`VITE_TRAKT_CLIENT_ID`,
  `VITE_TRAKT_CLIENT_SECRET`, `VITE_SIMKL_CLIENT_ID`); without them the screen says the build
  does not include that tracker.

### 2026-11-24 — Window, Home and profile fixes

**Fixed**
- The window could not be moved. The page runs in WebView2's own process, which holds the mouse
  while the button is down, so the system's move could not start from ROVE's side. The title bar
  now uses WebView2's title-bar regions: drag, Snap, double-click to maximize and the window menu
  all behave like any Windows app. The splash, profile picker and first-run setup now have the
  title bar too. Resizing from the top edge follows the mouse directly for the same reason.
  Checked by a scripted mouse drag on the debug and the packaged build.
- The background glitched while resizing: the window now paints ROVE's background, no longer
  paints over the video and page windows, and animations and blur pause during the resize.
- Collection folders whose TMDB source says `MOVIE`/`TV` in capitals loaded TV lists as movies.

**Added**
- Profile photos: upload an image in Settings → Profiles; it is centre-cropped and shown in the
  picker, the sidebar and everywhere else.
- Home explains collection-based setups (a metadata addon that keeps its catalogs off Home) and
  offers Import collection and Discover right there.
- Continue Watching cards show the title, then the episode and time left.
- Trakt list folders say they need Trakt (coming) instead of showing an empty grid.

### 2026-11-24 — The full app

The prototype player became the whole app. Every screen below was checked in the running
interface; the [feature checklist](FEATURES.md) marks what is not yet checked against real stream
addons and accounts.

| Home | Show |
|---|---|
| ![Home](docs/screenshots/home.jpg) | ![Show](docs/screenshots/title-show.jpg) |
| ![Episodes](docs/screenshots/episodes.jpg) | ![Continue Watching](docs/screenshots/continue-watching.jpg) |
| ![Discover](docs/screenshots/discover.jpg) | ![Search](docs/screenshots/search.jpg) |
| ![Settings · Home layout](docs/screenshots/settings-home-layout.jpg) | ![Profiles](docs/screenshots/profiles.jpg) |

**Added**
- Home: featured banner with logo art and optional trailers, Continue Watching with next episodes,
  a row per catalog loading as it scrolls, collection rows, and a layout editor.
- Title pages for movies and shows: logo art, ratings, age rating, season tabs, episode cards
  with watched ticks and progress, cast, More like this, details, trailer, right-click menus.
- Discover with catalog picker and genre chips; Search across every catalog with recent searches;
  Library (Watchlist, Continue Watching, History, Collections); Calendar; person pages.
- Source picker that fills in as addons answer, with quality badges and filters; auto-play by
  binge group, first source or regex; reuse of a recent working link; external players.
- Player: next-episode card with countdown, "Are you still watching?", skip intro/recap/credits,
  episode list, source switching, picture/speed/audio/subtitle menus, subtitle styling, subtitles
  from subtitle addons, per-show audio and subtitle memory, keyboard help, wheel volume, error
  screen with Retry and Try another source, picture in picture, Windows media controls.
- PublicMetaDB sync, watchlist mirroring, profiles with PINs and kids mode, accent colours.
- Back up and restore for moving to another PC (addons, profiles, settings; keys optional).
- Settings for accounts, addons, Home layout, playback, sources, languages and subtitles, audio,
  appearance, profiles, data and about.
- Safe close: the window asks the page to save everything before the app exits.

**Fixed**
- Two screens asking for the same data shared one request; when the first gave up it failed the
  other too (title pages could show "could not be loaded"). Shared requests are never cancelled
  now; each caller only stops waiting.
- Updating a screen's address (for example the search text) rebuilt the screen each time, so it
  kept fading in. Screens now update in place.
- Messages from the shell reached only the last listener, so the player could stop hearing
  position updates once another part of the page listened. Every listener gets every message now.
- Streams were sent with an empty user agent, which some hosts refuse (HTTP 400).
- Inactive banner slides could take keyboard focus.

**Removed**
- The Nuvio import. ROVE is for anyone; moving between PCs uses ROVE's own backup.

**Tests**: 28 interface unit tests, 2 shell tests; native playback checked with the debug and the
packaged release build.

### 2026-11-24 — Foundation, player and data layer

**App shell (Rust)**
- Frameless window with a ROVE title bar, snapping, resizing from every edge, maximize and
  borderless fullscreen; one running copy (a second launch brings the window forward).
- mpv draws the video with Direct3D 11 (gpu-next, hardware decoding) in a child window beneath a
  transparent WebView2 page, the pattern Stremio's and AIOStreams' Windows apps use.
- Local service for the page under `rove.localhost/__api`: HTTP requests without CORS limits,
  JSON documents in the data folder, and secrets (addon links, API keys) encrypted with Windows
  DPAPI for the signed-in user.
- Import from Nuvio: addon links, collections, home layout, TMDB key, player preferences,
  per-show track choices and search history (never the PublicMetaDB key).
- Picture in picture: a small always-on-top window in the screen corner; restores exactly.
- Window size, position and maximized state remembered between starts.
- Player command allow-list: only web links can be played, only known properties set, audio
  filters limited to fixed presets; external players launch only a chosen `.exe` with the link.
- Screenshots save to `Pictures\ROVE`.
- Log file at `%LOCALAPPDATA%\ROVE\logs\rove.log`, including mpv warnings and errors.

**Bluetooth and audio**
- Audio returns after the output device drops (Bluetooth headphones reconnecting): mpv falls back
  to a silent output so the picture keeps playing, then ROVE reopens the real output when the
  device list changes or on a 5/10/20/30 s backoff. Verified: no stall and no re-buffer through a
  simulated 10 s outage. Not yet verified on a real headset.
- Audio offset setting for Bluetooth latency (−500 to +1500 ms), remembered.

**Addons and data**
- Stremio addon protocol: manifests, catalogs (with genre and paging), metadata, streams and
  subtitles; routing by resource, type and id prefix, falling through on empty answers;
  `cacheMaxAge` honoured; in-flight requests de-duplicated; retries with backoff.
- TMDB: logos, cast, recommendations, certifications, trailers, IMDb↔TMDB mapping; TMDB
  collection sources (lists, collections, companies, networks, discover, people).
- PublicMetaDB: two-way sync of resume points, watched history and the watchlist; progress saved
  on pause and stop and every 5 minutes; watched at 90 %; nothing saved under 2 %; changes queue
  in an outbox and retry with backoff; timestamps in all PMDB formats parsed.
- Continue Watching: resume points plus the next aired episode after the latest finished one,
  one card per title, newest first; removing a title hides it until there is new activity.
- Source choice keeps each addon's own order (AIOStreams sorts server-side), skips rows without a
  link, follows the previous episode's binge group, then the auto-play rule (first, binge, regex).
- Skip segments from chapter names, TheIntroDB, IntroDB, PublicMetaDB and AniSkip, best source
  per segment, implausible timestamps dropped.
- Track choice per show (remembered), then preferred languages; subtitle modes off / forced only /
  when the audio is in another language / always; SDH last when asked.

**Tests**
- 32 unit tests (ids, PublicMetaDB parsing, Continue Watching, stream choice, skip segments,
  track choice) and 2 shell tests (DPAPI round trip, Nuvio settings parsing).
