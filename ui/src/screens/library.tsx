import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, CheckCircle2, CircleSlash, FolderPlus, Heart, History as HistoryIcon, Library as LibraryIcon, Pencil, Play, Trash2, ArrowUp, ArrowDown, Upload } from 'lucide-react';
import { titleKey } from '../addons/ids';
import type { MetaPreview } from '../addons/types';
import { episodeGuide, useCardArt } from '../data/hooks';
import { withCard } from '../library/cardArt';
import { airTime, hasAirClock, type EpisodeRef } from '../library/continue';
import { continueLine, openContinue, useContinueRow } from '../library/continueRow';
import { droppedList, resumeShow } from '../library/favourites';
import { useFollowed } from '../library/useFollowed';
import { PosterGrid } from '../media/Grid';
import { WideCard } from '../media/cards';
import { navigate, useNav, useScreen } from '../nav/router';
import { playEpisode } from '../player/launch';
import { useHistory, type LibraryItem } from '../state/history';
import { useSettings } from '../state/settings';
import { TRACKER_LISTS, favouritesTarget, watchlistTarget } from '../tracking/destinations';
import { trackerName, useTracker } from '../tracking/sync';
import { useKeys } from '../state/keys';
import '../screens/home/upcoming.css';
import { parseCollections, useCollections } from '../state/collections';
import { ImportListsButton } from '../lists/ImportLists';
import { Button, Empty, IconButton, Segmented, Spinner } from '../ui/controls';
import { calendarView, DAY, inCalendarRange, type CalendarRange } from './calendarView';
import { Img } from '../ui/Img';
import { toast } from '../ui/toast';

type Tab = 'watchlist' | 'favourites' | 'continue' | 'history' | 'dropped' | 'collections';

export function Library({ tab = 'watchlist' }: { tab?: Tab }) {
  const replace = useNav((s) => s.replace);
  // Dropped is a list most people never have: it gets a tab once there is something in it (and
  // keeps it while it is the tab that is open, so emptying it does not pull the page away).
  const anyDropped = useHistory((s) => Object.keys(s.dropped).length > 0);
  return (
    <div className="screen-pad">
      <header className="page-head">
        <h1 className="page-title">Library</h1>
        <Segmented<Tab>
          label="Library section"
          value={tab}
          onChange={(t) => replace({ name: 'library', tab: t })}
          options={[
            { value: 'watchlist', label: 'Watchlist' },
            { value: 'favourites', label: 'Favourites' },
            { value: 'continue', label: 'Continue Watching' },
            { value: 'history', label: 'History' },
            ...(anyDropped || tab === 'dropped' ? [{ value: 'dropped' as const, label: 'Dropped' }] : []),
            { value: 'collections', label: 'Collections' },
          ]}
        />
      </header>
      <div className="page-body">
        {tab === 'watchlist' && <Watchlist />}
        {tab === 'favourites' && <Favourites />}
        {tab === 'continue' && <ContinueGrid />}
        {tab === 'history' && <HistoryGrid />}
        {tab === 'dropped' && <DroppedList />}
        {tab === 'collections' && <CollectionsManager />}
      </div>
    </div>
  );
}

type Sort = 'added' | 'name';

/** What is on screen is measured (and its art asked for) once scrolling has paused this long… */
const SETTLE_MS = 140;
/** …or this often while it goes on without a pause. */
const SETTLE_MAX_MS = 450;

function scrollParent(el: HTMLElement | null): HTMLElement | null {
  for (let n = el?.parentElement ?? null; n; n = n.parentElement) {
    const o = getComputedStyle(n).overflowY;
    if (o === 'auto' || o === 'scroll') return n;
  }
  return null;
}

/**
 * Which of a grid's `count` items are on screen or about to be: the part of the grid inside the
 * scroller's view, with a screen and a bit more after it and most of a screen before (about the
 * rows the windowed grid keeps drawn). Every row of a grid is the same height, so the share of
 * its height in view is the share of its items; that holds for the windowed poster grid and for
 * a plain CSS grid alike, and needs nothing from either. The scroll handler itself only arms a
 * timer: measuring waits for a pause, so a list flicked through from top to bottom asks for the
 * art of where it ends up, not of everything it passed.
 */
function useVisibleRange<T extends HTMLElement>(count: number) {
  const ref = useRef<T>(null);
  // Until it is measured: about a screenful from the top.
  const [range, setRange] = useState({ from: 0, to: 24 });
  useEffect(() => {
    const el = ref.current;
    if (!el || !count) return;
    const scroller = scrollParent(el);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let latest: ReturnType<typeof setTimeout> | undefined;
    const measure = () => {
      if (timer !== undefined) clearTimeout(timer);
      if (latest !== undefined) clearTimeout(latest);
      timer = latest = undefined;
      const box = el.getBoundingClientRect();
      if (!(box.height > 0)) return;
      const view = scroller ? scroller.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
      const screen = view.bottom - view.top;
      const from = Math.max(0, Math.floor(((view.top - screen * 0.75 - box.top) / box.height) * count));
      const to = Math.min(count, Math.ceil(((view.bottom + screen * 1.25 - box.top) / box.height) * count));
      setRange((prev) => (prev.from === from && prev.to === to ? prev : { from, to: Math.max(from, to) }));
    };
    const settle = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(measure, SETTLE_MS);
      latest ??= setTimeout(measure, SETTLE_MAX_MS);
    };
    measure();
    const target: HTMLElement | Window = scroller ?? window;
    target.addEventListener('scroll', settle, { passive: true });
    // The grid's height changes as it lays out and as the window is resized.
    const ro = new ResizeObserver(settle);
    ro.observe(el);
    if (scroller) ro.observe(scroller);
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      if (latest !== undefined) clearTimeout(latest);
      target.removeEventListener('scroll', settle);
      ro.disconnect();
    };
  }, [count]);
  return [ref, range] as const;
}

/** Where a list is kept besides this PC, in a few words for under an empty list. */
function useListPlaces(): { watchlist: string; favourites: string } {
  const tracker = useTracker((s) => s.account?.provider ?? null);
  const mdblistKey = useKeys((s) => s.mdblistApiKey);
  const tracking = useSettings((s) => s.settings.tracking);
  const ctx = { tracker, mdblistKey };
  const w = watchlistTarget(tracking.watchlist, ctx);
  const f = favouritesTarget(tracking.favourites, ctx);
  return {
    watchlist: w.kind === 'tracker' ? `It syncs with your watchlist on ${trackerName(w.id)}.` : w.kind === 'mdblist-key' ? 'It syncs with your watchlist on MDBList.' : 'It is kept on this PC.',
    favourites: f.kind === 'tracker' ? `They sync with your favourites on ${trackerName(f.id)}.` : tracker && tracking.favourites === 'tracker' ? TRACKER_LISTS[tracker].favouritesNote : 'They are kept on this PC.',
  };
}

function Watchlist() {
  const library = useHistory((s) => s.library);
  const places = useListPlaces();
  return (
    <TitleList
      items={library}
      empty={
        <Empty icon={<LibraryIcon size={40} />} title="Your Watchlist is empty">
          Use the bookmark on any title to save it here. {places.watchlist}
        </Empty>
      }
      none={(type) => (type === 'movie' ? 'No movies on your Watchlist' : 'No shows on your Watchlist')}
    />
  );
}

/** The second list: titles marked with the heart. Where it is kept follows Settings → Accounts. */
function Favourites() {
  const favourites = useHistory((s) => s.favourites);
  const places = useListPlaces();
  return (
    <TitleList
      items={favourites}
      empty={
        <Empty icon={<Heart size={40} />} title="No favourites yet">
          Use the heart on any title to keep it here. {places.favourites}
        </Empty>
      }
      none={(type) => (type === 'movie' ? 'No movies among your favourites' : 'No shows among your favourites')}
    />
  );
}

/** A list of titles kept by the profile (the watchlist, the favourites) as a grid, by type and in the order chosen. */
function TitleList({ items: library, empty, none }: { items: Record<string, LibraryItem>; empty: React.ReactNode; none: (type: 'movie' | 'series') => string }) {
  const cards = useHistory((s) => s.cards);
  const [sort, setSort] = useState<Sort>('added');
  const [type, setType] = useState<'all' | 'movie' | 'series'>('all');
  const items = useMemo(() => {
    // An item a tracker sent may have no art of its own: the remembered card (which useCardArt
    // fills in) completes it.
    const list = Object.values(library)
      .filter((i) => type === 'all' || i.type === type)
      .map((i) => withCard(i, cards));
    list.sort((a, b) => (sort === 'added' ? b.addedAt - a.addedAt : (a.name ?? '').localeCompare(b.name ?? '')));
    return list;
  }, [library, cards, sort, type]);
  // Art only for what is on screen or about to be.
  const [gridRef, range] = useVisibleRange<HTMLDivElement>(items.length);
  useCardArt(items, { range });
  const previews = useMemo((): MetaPreview[] => items.map((i) => ({ id: i.metaId, type: i.type, name: i.name ?? '', poster: i.poster, background: i.background, releaseInfo: i.year })), [items]);
  if (!Object.keys(library).length) return <>{empty}</>;
  return (
    <>
      <div className="toolbar">
        <Segmented
          label="Type"
          value={type}
          onChange={setType}
          options={[
            { value: 'all', label: 'All' },
            { value: 'movie', label: 'Movies' },
            { value: 'series', label: 'Shows' },
          ]}
        />
        <Segmented
          label="Sort"
          value={sort}
          onChange={setSort}
          options={[
            { value: 'added', label: 'Recently added' },
            { value: 'name', label: 'A–Z' },
          ]}
        />
      </div>
      {/* The grid's element stays (it is what is measured); a filter that leaves nothing says so. */}
      <div ref={gridRef}>{items.length ? <PosterGrid items={previews} /> : <Empty title={none(type === 'movie' ? 'movie' : 'series')} />}</div>
    </>
  );
}

/**
 * The shows the profile stopped watching. Each stays out of Continue Watching, Upcoming and the
 * Calendar until it is played again or taken up again here.
 */
function DroppedList() {
  const dropped = useHistory((s) => s.dropped);
  const cards = useHistory((s) => s.cards);
  const tracker = useTracker((s) => s.account?.provider ?? null);
  const items = useMemo(() => droppedList(dropped).map((d) => withCard(d, cards)), [dropped, cards]);
  useCardArt(items);
  if (!items.length) {
    return (
      <Empty icon={<CircleSlash size={40} />} title="No dropped shows">
        “Stop watching this show” in a show’s menu puts it here: it then stays out of Continue Watching and Upcoming, also when new episodes air.
      </Empty>
    );
  }
  return (
    <>
      <p className="dropped-note">
        These shows stay out of Continue Watching, Upcoming and the Calendar, also when new episodes air. What you watched of them is kept. Playing one, or Resume watching here, brings it back.{' '}
        {tracker ? TRACKER_LISTS[tracker].droppedNote : 'No tracker is connected, so this list is kept on this PC.'}
      </p>
      <ul className="manage-list">
        {items.map((d) => (
          <li key={d.metaId} className="manage-item">
            <button className="manage-item__main" onClick={() => navigate({ name: 'title', type: 'series', id: d.metaId })}>
              <Img src={d.poster ?? d.background} alt="" className="manage-item__img" fallback={<span className="manage-item__mono">{(d.name ?? '?')[0]}</span>} />
              <span className="manage-item__text">
                <span className="manage-item__title">{d.name ?? d.metaId}</span>
                <span className="manage-item__sub">
                  Dropped {new Date(d.at).toLocaleDateString(undefined, { dateStyle: 'medium' })}
                  {tracker ? (d.synced ? ` · on ${trackerName(tracker)} too` : ' · on this PC only') : ''}
                </span>
              </span>
            </button>
            <div className="manage-item__actions">
              <Button variant="secondary" size="sm" icon={<Play size={15} />} onClick={() => resumeShow({ metaId: d.metaId, name: d.name })}>
                Resume watching
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function ContinueGrid() {
  // Everything in progress (Home shows the first of these), with the cards that wait for an
  // episode when Settings → Home layout asks for air dates.
  const { items, loading, now } = useContinueRow({ limit: 200, art: false });
  const [gridRef, range] = useVisibleRange<HTMLDivElement>(items.length);
  // Wide cards show the title's logo, so that is asked for too.
  useCardArt(items, { range, logo: true });
  if (!items.length && !loading) return <Empty title="Nothing in progress">Start something and it shows up here, and on Home.</Empty>;
  return (
    <div className="wide-grid" ref={gridRef}>
      {items.map((it) => (
        <WideCard
          key={`${it.type}:${it.metaId}`}
          title={{ metaId: it.metaId, type: it.type, name: it.name, poster: it.poster, background: it.background, logo: it.logo }}
          image={it.still && it.kind === 'resume' ? it.still : it.background ?? it.still}
          subtitle={continueLine(it, now)}
          progress={it.progress}
          remainingS={it.durationS && it.positionS && !it.estimated ? it.durationS - it.positionS : undefined}
          continueKey={it.key}
          season={it.season}
          episode={it.episode}
          airsAt={it.airsAt}
          onPlay={() => openContinue(it)}
        />
      ))}
    </div>
  );
}

function HistoryGrid() {
  const watched = useHistory((s) => s.watched);
  const cards = useHistory((s) => s.cards);
  const [type, setType] = useState<'all' | 'movie' | 'series'>('all');
  const titles = useMemo(() => {
    // One entry per title. A `tmdb:` id is a different title as a movie and as a show.
    const latest = new Map<string, { metaId: string; type: 'movie' | 'series'; at: number; count: number; tmdbId?: number }>();
    for (const w of Object.values(watched)) {
      const key = titleKey(w.metaId, w.type);
      const prev = latest.get(key);
      latest.set(key, { metaId: w.metaId, type: w.type, at: Math.max(prev?.at ?? 0, w.at), count: (prev?.count ?? 0) + 1, tmdbId: prev?.tmdbId ?? w.tmdbId });
    }
    return [...latest.values()].filter((t) => type === 'all' || t.type === type).sort((a, b) => b.at - a.at);
  }, [watched, type]);
  // A watched mark carries no art: all of it is the remembered card.
  const withArt = useMemo(() => titles.map((t) => withCard(t, cards)), [titles, cards]);
  // Art only for what is on screen or about to be, wherever in the list that is: the long tail
  // of an old history is not waited on, and does not wait for everything above it.
  const [gridRef, range] = useVisibleRange<HTMLDivElement>(withArt.length);
  useCardArt(withArt, { range });
  const previews = useMemo(
    (): MetaPreview[] => withArt.map((t) => ({ id: t.metaId, type: t.type, name: t.name ?? '', poster: t.poster, releaseInfo: t.type === 'series' ? `${t.count} episode${t.count > 1 ? 's' : ''}` : new Date(t.at).toLocaleDateString() })),
    [withArt],
  );
  if (!titles.length) return <Empty icon={<HistoryIcon size={40} />} title="No history yet">Finished movies and episodes appear here. Connect PublicMetaDB in Settings to bring in your history.</Empty>;
  return (
    <>
      <div className="toolbar">
        <Segmented
          label="Type"
          value={type}
          onChange={setType}
          options={[
            { value: 'all', label: `All · ${titles.length}` },
            { value: 'movie', label: 'Movies' },
            { value: 'series', label: 'Shows' },
          ]}
        />
      </div>
      <div ref={gridRef}>
        <PosterGrid items={previews} />
      </div>
    </>
  );
}

function CollectionsManager() {
  const collections = useCollections((s) => s.collections);
  const { merge, remove, move } = useCollections.getState();
  const file = useRef<HTMLInputElement>(null);

  const importFile = async (f: File) => {
    try {
      const parsed = parseCollections(JSON.parse(await f.text()));
      if (!parsed.length) throw new Error('empty');
      merge(parsed);
      toast.success(`Imported ${parsed.length} collection${parsed.length > 1 ? 's' : ''}`);
    } catch {
      toast.error('That file is not a collection export.');
    }
  };

  return (
    <>
      <div className="toolbar">
        <Button
          variant="secondary"
          icon={<FolderPlus size={16} />}
          onClick={() => {
            const c = useCollections.getState().create('New collection');
            navigate({ name: 'collection-edit', id: c.id });
          }}
        >
          New collection
        </Button>
        <ImportListsButton variant="secondary" />
        <Button variant="ghost" icon={<Upload size={16} />} onClick={() => file.current?.click()}>
          Import collection JSON
        </Button>
        {/* Emptied after each pick: the same file chosen again (after a failed import, or a fix to it) is a change too. */}
        <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => (e.target.files?.[0] && void importFile(e.target.files[0]), (e.target.value = ''))} />
      </div>
      {!collections.length ? (
        <Empty icon={<FolderPlus size={40} />} title="No collections">Import a collection file, such as one shared by the community, or import lists from Trakt, MDBList or a media server.</Empty>
      ) : (
        <ul className="manage-list">
          {collections.map((c, i) => (
            <li key={c.id} className="manage-item">
              <button className="manage-item__main" onClick={() => navigate({ name: 'collection', id: c.id })}>
                <Img src={c.backdropImageUrl ?? c.folders[0]?.coverImageUrl ?? undefined} alt="" className="manage-item__img" fallback={<span className="manage-item__mono">{c.title[0]}</span>} />
                <span className="manage-item__text">
                  <span className="manage-item__title">{c.title}</span>
                  <span className="manage-item__sub">
                    {c.folders.length} folder{c.folders.length === 1 ? '' : 's'}
                    {c.pinToTop ? ' · Pinned to the top of Home' : ''}
                  </span>
                </span>
              </button>
              <div className="manage-item__actions">
                <IconButton label="Edit" size="sm" onClick={() => navigate({ name: 'collection-edit', id: c.id })}>
                  <Pencil size={15} />
                </IconButton>
                <IconButton label="Move up" size="sm" disabled={i === 0} onClick={() => move(c.id, i - 1)}>
                  <ArrowUp size={16} />
                </IconButton>
                <IconButton label="Move down" size="sm" disabled={i === collections.length - 1} onClick={() => move(c.id, i + 1)}>
                  <ArrowDown size={16} />
                </IconButton>
                <IconButton
                  label="Delete"
                  size="sm"
                  onClick={() => {
                    remove(c.id);
                    // Its pages leave history with it, so Back never lands on a collection that is gone.
                    useNav.getState().drop((r) => (r.name === 'collection' || r.name === 'collection-edit') && r.id === c.id);
                    toast.info(`${c.title} deleted`, {
                      label: 'Undo',
                      // Back where it was in this list, not at the end of it.
                      run: () => {
                        merge([c]);
                        useCollections.getState().move(c.id, i);
                      },
                    });
                  }}
                >
                  <Trash2 size={16} />
                </IconButton>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

// ---------- Calendar ----------

/** The calendar looks at the clock again this often while it stays on show. */
const CALENDAR_STEP_MS = 10 * 60 * 1000;

export function Calendar() {
  const watched = useHistory((s) => s.watched);
  const [range, setRange] = useState<CalendarRange>('upcoming');
  // The screen stays mounted behind others, for days when the app is left open: it is drawn again
  // each time it comes back on show, and every ten minutes while it is, so "Today" is today.
  const { active } = useScreen();
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const t = window.setInterval(() => setTick((n) => n + 1), CALENDAR_STEP_MS);
    return () => window.clearInterval(t);
  }, [active]);

  // Shows being watched (recent activity) or on the watchlist, without the ones that were
  // dropped. The same lookup Home's Upcoming row uses (library/useFollowed), asked a few at a time.
  const followed = useFollowed();
  const shows = useMemo(() => followed.shows.map((s) => s.id), [followed.shows]);
  const metas = followed.queries;
  // Back on show: shows that did not answer are asked again, and so is anything older than its
  // three hours (a mounted screen is otherwise never asked again, however long it waits).
  const refetchDue = followed.refetchDue;
  useEffect(() => {
    if (active) refetchDue();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
  const now = Date.now();
  const step = Math.floor(now / CALENDAR_STEP_MS);
  const entries = useMemo(() => {
    const out: { date: number; metaId: string; name: string; poster?: string; background?: string; ep: EpisodeRef; meta: NonNullable<(typeof metas)[number]['data']> }[] = [];
    metas.forEach((q, i) => {
      const m = q.data;
      if (!m) return;
      // The running order: specials and a season's extras are not new episodes.
      for (const ep of episodeGuide(m).main) {
        if (!ep.released) continue;
        // A date with no time of day is that calendar day here, not midnight UTC (see airTime).
        const d = airTime(ep.released);
        if (!Number.isFinite(d)) continue;
        if (inCalendarRange(range, d, now)) out.push({ date: d, metaId: shows[i], name: m.name, poster: m.poster, background: m.background, ep, meta: m });
      }
    });
    out.sort((a, b) => (range === 'upcoming' ? a.date - b.date : b.date - a.date));
    return out;
    // `step` stands for the clock: what is in range moves on with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [metas.map((q) => q.dataUpdatedAt).join(','), range, shows, step]);

  const groups = useMemo(() => {
    const map = new Map<string, typeof entries>();
    for (const e of entries) {
      const label = dayLabel(e.date, now);
      map.set(label, [...(map.get(label) ?? []), e]);
    }
    return [...map.entries()];
  }, [entries, now]);

  const failed = metas.filter((q) => q.isError).length;
  const view = calendarView({
    shows: shows.length,
    entries: entries.length,
    loading: metas.filter((q) => q.isLoading).length,
    failed,
    missing: metas.filter((q) => q.isSuccess && !q.data).length,
  });
  const retrying = metas.some((q) => q.isError && q.isFetching);
  const tryAgain = (
    <Button variant="secondary" busy={retrying} onClick={refetchDue}>
      Try again
    </Button>
  );
  return (
    <div className="screen-pad">
      <header className="page-head">
        <h1 className="page-title">Calendar</h1>
        <Segmented
          label="Range"
          value={range}
          onChange={setRange}
          options={[
            { value: 'upcoming', label: 'Coming up' },
            { value: 'recent', label: 'Recently aired' },
          ]}
        />
      </header>
      {view === 'no-shows' ? (
        <Empty icon={<CalendarDays size={40} />} title="No shows to follow yet">Shows you watch or add to your Watchlist appear here when new episodes air.</Empty>
      ) : view === 'loading' ? (
        <div className="empty">
          <Spinner />
        </div>
      ) : view === 'failed' ? (
        <Empty icon={<CalendarDays size={40} />} title="The calendar did not load" action={tryAgain}>
          Your metadata addons did not answer, so there are no air dates to show.
        </Empty>
      ) : view === 'no-metadata' ? (
        <Empty icon={<CalendarDays size={40} />} title="No air dates for your shows">
          None of your metadata addons has the shows you follow. Episodes and their air dates come from a metadata addon (Settings → Addons).
        </Empty>
      ) : view === 'empty' ? (
        <Empty title={range === 'upcoming' ? 'Nothing airing in the next six weeks' : 'Nothing aired in the last three weeks'} action={failed > 0 ? tryAgain : undefined}>
          {failed > 0 ? `${failed} of your ${shows.length} shows did not load, so this may not be all of it.` : undefined}
        </Empty>
      ) : (
        <div className="calendar">
          {failed > 0 && (
            <p className="load-more calendar__note">
              {failed} of your {shows.length} shows did not load.
              <button className="row__more" onClick={refetchDue}>
                Try again
              </button>
            </p>
          )}
          {groups.map(([label, list]) => (
            <section key={label} className="calendar__day">
              <h2 className="calendar__date">{label}</h2>
              <div className="calendar__items">
                {list.map((e) => {
                  const isWatched = !!watched[`${e.metaId}:${e.ep.season}:${e.ep.episode}`];
                  const aired = e.date <= now;
                  return (
                    <article key={`${e.metaId}-${e.ep.key ?? e.ep.id}`} className="cal-item">
                      <button className="cal-item__thumb" onClick={() => (aired ? void playEpisode(e.meta, e.metaId, e.ep) : navigate({ name: 'title', type: 'series', id: e.metaId, season: e.ep.season }))}>
                        <Img src={e.ep.thumbnail ?? e.background} alt="" className="cal-item__img" fallback={<span className="card__monogram">{e.name[0]}</span>} />
                        {isWatched && (
                          <span className="episode__watched">
                            <CheckCircle2 size={16} />
                          </span>
                        )}
                      </button>
                      <button className="cal-item__text" onClick={() => navigate({ name: 'title', type: 'series', id: e.metaId, season: e.ep.season })}>
                        <span className="cal-item__show">{e.name}</span>
                        <span className="cal-item__ep">
                          S{e.ep.season} E{e.ep.episode}
                          {e.ep.title ? ` · ${e.ep.title}` : ''}
                        </span>
                        {hasAirClock(e.ep.released) && <span className="cal-item__time">{new Date(e.date).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span>}
                      </button>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function dayLabel(d: number, now: number) {
  const day = new Date(d);
  const today = new Date(now);
  const diff = Math.round((new Date(day.toDateString()).getTime() - new Date(today.toDateString()).getTime()) / DAY);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  return day.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
}
