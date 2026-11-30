import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useQueries } from '@tanstack/react-query';
import { ArrowDown, ArrowDownToLine, ArrowLeft, ArrowRight, ArrowUp, ArrowUpToLine, EyeOff, FolderOpen, FolderPen, Pencil, Plus, Puzzle, SlidersHorizontal, Trash2, Upload } from 'lucide-react';
import { openContextMenu } from '../../ui/contextmenu';
import { toast } from '../../ui/toast';
import { catalogNeeds } from '../../addons/client';
import { ADDONS_UNREADABLE, useAddons } from '../../addons/store';
import type { MetaPreview } from '../../addons/types';
import { asMediaType, flatItems, useCardArt, useCatalog } from '../../data/hooks';
import { Row, RowRetry, useNearViewport } from '../../media/Row';
import { FeatureCard, PosterCard, Ranked, WideCard } from '../../media/cards';
import { navigate } from '../../nav/router';
import { alternate, CONTINUE_KEY, FAVOURITES_KEY, FOR_YOU_KEY, inOrder, isSmartKey, stepIndex, UPCOMING_KEY, useHomeLayout, type HeroSecondary, type RowShape } from '../../state/homeLayout';
import { continueLine, openContinue, useContinueRow } from '../../library/continueRow';
import { releasedOnly, useHideUnreleased, useReleasedOnly } from '../../library/released';
import { FavouritesRow } from './FavouritesRow';
import { UpcomingRow } from './UpcomingRow';
import { SmartRow } from './SmartRows';
import { ForYouRow } from '../../ai/ForYouRow';
import { folderSources, parseCollections, useCollections, type CollectionFolder, type CollectionSource } from '../../state/collections';
import { blockerMessage, fetchSourcePage, sourceBlocker, sourceKey, useSourceAccess, useSourceItems } from '../../data/sources';
import { BlockerAction, loadFailure, removeListRow } from '../../lists/ListRow';
import { useSettings } from '../../state/settings';
import { Button, Empty, type MenuItem } from '../../ui/controls';
import { Img } from '../../ui/Img';
import { Hero, type HeroItem } from './Hero';
import { usePersonalHeroItems } from './heroSource';
import { isServerAddon } from '../../servers';
import { useHomeEdit } from './edit/mode';
import { RowsEditor } from './edit/RowsEditor';
import { listKind, placed, shapeOf, useEnsureRows, useHomeRows, type CatalogRowDef, type CollectionRowDef, type ListRowDef, type RowDef } from './edit/rows';
import { useServerTitles } from '../../servers/library';
import { tmdbLanguage } from '../../meta/tmdb';

/** The rows Home draws: the ones that exist and are switched on, in the layout's order, under the names they were given. */
function useRowDefs() {
  const available = useHomeRows();
  useEnsureRows(available);
  const prefs = useHomeLayout((s) => s.items);
  return useMemo(
    () =>
      // Exactly the order the editor shows. Pinned collections are placed at the top when they
      // are added (see ensure), not forced above everything, or they bury Continue Watching.
      placed(available, prefs)
        .filter((r) => r.pref.enabled)
        .map(({ def, pref }) => ({ ...def, title: pref.customTitle || def.title, hero: !!pref.hero, shape: shapeOf(def, pref) })),
    [available, prefs],
  );
}

type RowMenu = (MenuItem | 'divider')[];

/** What a row's menu needs from the page it is on. */
interface RowMenuHost {
  /** The rows that draw something right now, top to bottom. */
  drawn: () => string[];
  /** Makes `change` with `key`'s row staying where it is on screen, so the next click finds it again. */
  inPlace: (key: string, change: () => void) => void;
}

/**
 * The quick changes, straight from a Home row: move it, hide it, open the editor on it. A step
 * up or down goes past the nearest row that draws something: a row that is switched on but empty
 * (Continue Watching with nothing to continue, a catalog with no titles) is not a neighbour, or
 * moving past it would look like nothing happened.
 */
function rowMenu(row: RowDef, host: RowMenuHost): RowMenu {
  const layout = useHomeLayout.getState();
  // Every row the layout knows, shown or hidden, in order: a move lands next to the neighbour on Home.
  const all = inOrder(layout.items).map((i) => i.key);
  const drawn = host.drawn();
  const up = stepIndex(all, drawn, row.key, -1);
  const down = stepIndex(all, drawn, row.key, 1);
  const step = (to: number | null) => to !== null && host.inPlace(row.key, () => layout.moveRow(row.key, to, all));
  // To an end of Home the row leaves the screen: say where it went, with a way back.
  const send = (to: number, where: string) => {
    const before = { items: layout.items, heroEnabled: layout.heroEnabled };
    layout.moveRow(row.key, to, all);
    toast.info(`${row.title} moved to the ${where} of Home`, { label: 'Undo', run: () => useHomeLayout.getState().restore(before) });
  };
  const items: RowMenu = [
    { label: 'Move to top', icon: <ArrowUpToLine size={16} />, disabled: up === null, onSelect: () => send(0, 'top') },
    { label: 'Move up', icon: <ArrowUp size={16} />, disabled: up === null, onSelect: () => step(up) },
    { label: 'Move down', icon: <ArrowDown size={16} />, disabled: down === null, onSelect: () => step(down) },
    { label: 'Move to bottom', icon: <ArrowDownToLine size={16} />, disabled: down === null, onSelect: () => send(all.length - 1, 'bottom') },
    'divider',
  ];
  if (row.kind === 'collection') items.push({ label: 'Edit folders', icon: <FolderPen size={16} />, onSelect: () => navigate({ name: 'collection-edit', id: row.collection.id }) });
  items.push(
    {
      label: 'Hide from Home',
      icon: <EyeOff size={16} />,
      onSelect: () => {
        layout.setRow(row.key, { enabled: false });
        toast.info(`${row.title} hidden`, { label: 'Undo', run: () => useHomeLayout.getState().setRow(row.key, { enabled: true }) });
      },
    },
    { label: 'Edit Home…', icon: <SlidersHorizontal size={16} />, onSelect: () => useHomeEdit.getState().enter(row.key) },
  );
  if (row.kind === 'list')
    items.push('divider', { label: listKind(row.list.source) === 'list' ? 'Remove list' : 'Remove from Home', icon: <Trash2 size={16} />, danger: true, onSelect: () => removeListRow(row.list.id, row.title) });
  return items;
}

/** Home: its rows under the banner, or, while it is being edited, the rows as a list to arrange. */
export function Home() {
  const editing = useHomeEdit((s) => s.editing);
  if (editing)
    return (
      <div className="home--editing">
        <RowsEditor variant="home" onDone={(touched) => useHomeEdit.getState().leave(touched ?? useHomeEdit.getState().from)} />
      </div>
    );
  return <HomeRows />;
}

type DrawnRow = ReturnType<typeof useRowDefs>[number];

/** While the banner is on and nothing has said yet what it shows, its place is held this long at the least. */
const BANNER_WAIT_MS = 1500;

/**
 * The banner and everything it is made from. Its own component, so that what it listens to (the
 * history, for Continue Watching, the watchlist and the picks made for the profile) draws the
 * banner again and not every row of Home: a playback position is saved every few seconds.
 *
 * While the banner is switched on and its titles are still on their way, a space its size is
 * held, so the rows do not start at the top and get pushed down when it arrives. The space is
 * given up only once it is known there is nothing to show.
 */
const HomeBanner = memo(function HomeBanner({ rows }: { rows: DrawnRow[] }) {
  const heroOn = useHomeLayout((s) => s.heroEnabled);
  const heroSetting = useSettings((s) => s.settings.appearance.heroEnabled);
  const on = heroOn && heroSetting;
  // Set in from the window's edges as a rounded card, with the rows starting under it and not over it.
  const card = useHomeLayout((s) => s.heroStyle === 'card');
  const addonsLoaded = useAddons((s) => s.loaded);

  // The banner takes titles from rows marked for it, else the first catalog row, else the first
  // folders of the first collection (collection-based setups have no catalog rows).
  const collections = useCollections((s) => s.collections);
  // Which sources can be read changes as keys, accounts and addons finish loading: the banner's
  // feeds are worked out again then, not left as they were when Home first drew.
  const access = useSourceAccess();
  const heroFeeds = useMemo(() => {
    if (!on) return [];
    const marked = rows.filter((r): r is Extract<DrawnRow, { kind: 'catalog' }> => r.kind === 'catalog' && r.hero).slice(0, 2);
    const firstCatalog = rows.find((r): r is Extract<DrawnRow, { kind: 'catalog' }> => r.kind === 'catalog' && r.catalog.type !== 'library' && !isServerAddon(r.addon));
    const catalogFeeds = (marked.length ? marked : firstCatalog ? [firstCatalog] : []).map((r) => ({
      key: r.key,
      source: { provider: 'addon', addonId: r.addon.manifest.id, type: r.catalog.type, catalogId: r.catalog.id } as CollectionSource,
    }));
    if (catalogFeeds.length) return catalogFeeds;
    const first = collections[0];
    return (first?.folders ?? [])
      .slice(0, 3)
      .map((f) => folderSources(f).find((src) => !sourceBlocker(src)))
      .filter((src): src is CollectionSource => !!src)
      .slice(0, 2)
      .map((source) => ({ key: sourceKey(source), source }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, rows, collections, access]);
  const heroQueries = useQueries({
    queries: heroFeeds.map((f) => ({
      // In the language titles are shown in: another language is another answer.
      queryKey: ['hero', f.key, tmdbLanguage()],
      queryFn: ({ signal }: { signal: AbortSignal }) => fetchSourcePage(f.source, (f.source.provider ?? 'addon') === 'tmdb' ? 1 : 0, signal),
      staleTime: 20 * 60 * 1000,
      // The banner is the first thing asked for at start, when the network may not be up yet.
      retry: 2,
      retryDelay: (n: number) => 1500 * (n + 1),
      // A feed that still failed is asked again every minute while Home is there, until it answers:
      // Home stays mounted for the whole session, and nothing else would ask.
      refetchInterval: (q: { state: { status: string } }) => (q.state.status === 'error' ? 60 * 1000 : false),
    })),
  });
  const heroItems = useMemo(() => {
    const lists = heroQueries.map((q) => (q.data ?? []).filter((m) => m.background || m.poster));
    const out: MetaPreview[] = [];
    for (let i = 0; i < 10; i++) for (const l of lists) if (l[i] && !out.some((x) => x.id === l[i].id)) out.push(l[i]);
    return out.slice(0, 8);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heroQueries.map((q) => q.dataUpdatedAt).join(',')]);

  // The user's own pick for the banner (Continue Watching or the watchlist) wins over the rows.
  const personalHero = usePersonalHeroItems();
  // A second source takes turns with the first, title by title.
  const heroSecondary = useHomeLayout((s) => s.heroSecondary);
  const second = useSecondaryHero(on ? heroSecondary : 'none', heroItems);
  // Titles that are not out yet are left out when the profile asks for that (library/released).
  const hideUnreleased = useHideUnreleased();
  const items = useMemo<HeroItem[]>(() => {
    const first: HeroItem[] = personalHero ?? heroItems;
    return releasedOnly(second.length ? alternate(first, second) : first, hideUnreleased);
  }, [personalHero, heroItems, second, hideUnreleased]);

  // Nothing yet: still on its way while the addons or a feed are loading, and for a moment after
  // Home opens (the picks made for the profile do not say when they are still being worked out).
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setWaited(true), BANNER_WAIT_MS);
    return () => window.clearTimeout(t);
  }, []);
  const loading = !addonsLoaded || !waited || heroQueries.some((q) => q.isLoading);

  if (!on || (!items.length && !loading)) return null;
  // The rows after it are placed by which of these it is (edit/edit.css `.home__banner`).
  return <div className={`home__banner home__banner--${card ? 'card' : 'full'}`}>{items.length ? <Hero items={items} variant={card ? 'card' : 'full'} /> :<div className="hero home__banner-wait" aria-hidden />}</div>;
});

/** Home's rows under the banner. Nothing here listens to the history: the rows that need it do so themselves. */
function HomeRows() {
  const loaded = useAddons((s) => s.loaded);
  const addonsUnreadable = useAddons((s) => s.loadFailed);
  const addonCount = useAddons((s) => s.addons.length);
  const rows = useRowDefs();
  const rowsEl = useRef<HTMLDivElement>(null);
  const rowEl = (key: string) => rowsEl.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(key)}"]`) ?? null;
  const host: RowMenuHost = {
    // Read from the page when a row's menu opens: only the rows themselves know whether they
    // have anything to show.
    drawn: () => [...(rowsEl.current?.querySelectorAll<HTMLElement>('[data-row]') ?? [])].filter((el) => el.querySelector('.row')).map((el) => el.dataset.row!),
    // The row swaps with its neighbour and the page scrolls by the difference, so the row (and
    // its menu button) is still under the pointer for the next step. The button keeps the keyboard.
    inPlace(key, change) {
      const el = rowEl(key);
      const scroller = el?.closest<HTMLElement>('.screen');
      const was = el?.getBoundingClientRect().top ?? 0;
      flushSync(change);
      if (!el || !scroller) return;
      scroller.scrollTop += el.getBoundingClientRect().top - was;
      el.querySelector<HTMLElement>('.row__menu')?.focus({ preventScroll: true });
    },
  };
  const menuFor = (r: RowDef) => () => rowMenu(r, host);

  // Back from editing: the row that was last touched is in front of the person, so what they
  // changed is what they see. One of the first rows, or nothing touched: the top of Home.
  useLayoutEffect(() => {
    const edit = useHomeEdit.getState();
    if (edit.returnTo === undefined) return;
    const key = edit.returnTo;
    useHomeEdit.setState({ returnTo: undefined });
    const at = key ? rows.findIndex((r) => r.key === key) : -1;
    if (at < 2) rowsEl.current?.closest('.screen')?.scrollTo({ top: 0 });
    else rowEl(key!)?.scrollIntoView({ block: 'center' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const allAddons = useAddons((s) => s.addons);
  const collectionCount = useCollections((s) => s.collections.length);
  const anyRowOff = useHomeLayout((s) => s.items.some((i) => !i.enabled && i.key !== CONTINUE_KEY && i.key !== FOR_YOU_KEY && i.key !== UPCOMING_KEY && i.key !== FAVOURITES_KEY && !isSmartKey(i.key)));
  // Rows besides Continue Watching and For you, which both come from what was watched and not
  // from an addon. With none, Home says how to get some; with any, it is a Home.
  const hasRows = rows.some((r) => r.kind !== 'continue' && r.kind !== 'for-you' && r.kind !== 'smart' && r.kind !== 'upcoming' && r.kind !== 'favourites');
  // Catalogs the addon itself keeps off Home (for collections, or needing a genre): offer a way in.
  const keptOff = allAddons.some((a) => a.enabled && a.manifest.catalogs.some((c) => c.showInHome === false || catalogNeeds(c).some((n) => n !== 'search')));
  const showBuildHome = !hasRows && !addonsUnreadable && collectionCount === 0;

  // Only on a Home with nothing else on it: a media server's rows or collections are a Home too.
  if (loaded && addonCount === 0 && !hasRows && !addonsUnreadable) {
    return (
      <div className="screen-pad">
        <Empty icon={<Puzzle size={40} />} title="Add your addons to fill Home" action={<Button variant="primary" onClick={() => navigate({ name: 'settings', section: 'addons' })}>Open addons</Button>}>
          ROVE shows catalogs from your metadata addon (such as AIOMetadata) and plays from your stream addon (such as AIOStreams).
        </Empty>
      </div>
    );
  }

  return (
    <div className="home">
      <HomeBanner rows={rows} />
      <div ref={rowsEl} className="home__rows">
        {addonsUnreadable && <AddonsUnreadable />}
        {showBuildHome && <NoHomeRows reason={anyRowOff ? 'off' : keptOff ? 'kept-off' : 'none'} />}
        {rows.map((r) => (
          <div key={r.key} data-row={r.key}>
            {r.kind === 'continue' ? (
              <ContinueRow title={r.title} menu={menuFor(r)} />
            ) : r.kind === 'for-you' ? (
              <ForYouRow title={r.title} menu={menuFor(r)} />
            ) : r.kind === 'smart' ? (
              <SmartRow rowKey={r.key} title={r.title} menu={menuFor(r)} />
            ) : r.kind === 'upcoming' ? (
              <UpcomingRow title={r.title} menu={menuFor(r)} />
            ) : r.kind === 'favourites' ? (
              <FavouritesRow title={r.title} menu={menuFor(r)} />
            ) : r.kind === 'catalog' ? (
              <CatalogRow def={r} shape={r.shape} menu={menuFor(r)} />
            ) : r.kind === 'list' ? (
              <SourceRow def={r} shape={r.shape} menu={menuFor(r)} />
            ) : (
              <CollectionRow def={r} shape={r.shape} menu={menuFor(r)} />
            )}
          </div>
        ))}
        {/* The way into the editor that is always there; each row's own menu has it too. */}
        <div className="home__edit">
          <Button variant="ghost" size="sm" icon={<SlidersHorizontal size={15} />} onClick={() => useHomeEdit.getState().enter()}>
            Edit Home
          </Button>
          <Button variant="ghost" size="sm" icon={<Plus size={15} />} onClick={() => useHomeEdit.getState().enter(null, true)}>
            Add a row
          </Button>
        </div>
      </div>
    </div>
  );
}

/** The saved addons exist but could not be read: said plainly, with a way to try again. */
function AddonsUnreadable() {
  return (
    <section className="home-empty">
      <div className="home-empty__text">
        <h2 className="home-empty__title">Your addons could not be loaded</h2>
        <p className="home-empty__body">{ADDONS_UNREADABLE}</p>
      </div>
      <div className="home-empty__actions">
        <Button variant="primary" onClick={() => void useAddons.getState().load()}>
          Try again
        </Button>
      </div>
    </section>
  );
}

/**
 * Shown when Home has no rows besides Continue Watching: every row is switched off, the addons
 * keep their catalogs off Home (common with collection-based setups), or they have none.
 */
function NoHomeRows({ reason }: { reason: 'off' | 'kept-off' | 'none' }) {
  const file = useRef<HTMLInputElement>(null);
  const importFile = async (f: File) => {
    try {
      const parsed = parseCollections(JSON.parse(await f.text()));
      if (!parsed.length) throw new Error('empty');
      useCollections.getState().merge(parsed);
      toast.success(`Imported ${parsed.length} collection${parsed.length > 1 ? 's' : ''}`);
    } catch {
      toast.error('That file is not a collection export.');
    }
  };
  return (
    <section className="home-empty">
      <div className="home-empty__text">
        <h2 className="home-empty__title">Build your Home</h2>
        <p className="home-empty__body">
          {reason === 'off'
            ? 'Every row is switched off. Edit Home to switch rows back on (they are all still there), or import a collection file.'
            : reason === 'kept-off'
              ? 'Your metadata addon keeps its catalogs off Home (they are meant for collections or need a genre picked). Add the ones you want as rows, or import a collection file to fill Home.'
              : 'Your addons have no catalogs for Home. Add a metadata addon (such as AIOMetadata), or import a collection file.'}
        </p>
      </div>
      <div className="home-empty__actions">
        <Button variant="primary" icon={<Upload size={16} />} onClick={() => file.current?.click()}>
          Import collection
        </Button>
        {reason === 'off' ? (
          <Button variant="secondary" icon={<SlidersHorizontal size={16} />} onClick={() => useHomeEdit.getState().enter()}>
            Edit Home
          </Button>
        ) : reason === 'kept-off' ? (
          <Button variant="secondary" icon={<Plus size={16} />} onClick={() => useHomeEdit.getState().enter(null, true)}>
            Add a row
          </Button>
        ) : (
          <Button variant="secondary" icon={<Puzzle size={16} />} onClick={() => navigate({ name: 'settings', section: 'addons' })}>
            Open addons
          </Button>
        )}
        <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => (e.target.files?.[0] && void importFile(e.target.files[0]), (e.target.value = ''))} />
      </div>
    </section>
  );
}

function ContinueRow({ title, menu }: { title: string; menu: () => RowMenu }) {
  // As many as Settings → Home layout says, with the cards that wait for an episode when it asks for those.
  const { items, now } = useContinueRow();
  const landscape = useSettings((s) => s.settings.appearance.landscapeContinueWatching);
  useCardArt(items.map((i) => ({ metaId: i.metaId, type: i.type, name: i.name, poster: i.poster })));
  if (!items.length) return null;
  return (
    <Row title={title} menu={menu} shape={landscape ? 'wide' : 'poster'} className="row--continue" action={<button className="row__more" onClick={() => navigate({ name: 'library', tab: 'continue' })}>See all</button>}>
      {items.map((it) => {
        const card = { metaId: it.metaId, type: it.type, name: it.name, poster: it.poster, background: it.background, logo: it.logo };
        const sub = continueLine(it, now);
        return landscape ? (
          <WideCard
            key={`${it.type}:${it.metaId}`}
            title={card}
            image={it.still && it.kind === 'resume' ? it.still : it.background ?? it.still}
            subtitle={sub}
            progress={it.progress}
            remainingS={it.durationS && it.positionS && !it.estimated ? it.durationS - it.positionS : undefined}
            continueKey={it.key}
            season={it.season}
            episode={it.episode}
            airsAt={it.airsAt}
            onPlay={() => openContinue(it)}
          />
        ) : (
          // Like the wide card: the poster plays, the name opens the title, the menu has Remove and Mark watched.
          <PosterCard key={`${it.type}:${it.metaId}`} title={card} subtitle={sub} progress={it.progress} continueKey={it.key} season={it.season} episode={it.episode} airsAt={it.airsAt} onPlay={() => openContinue(it)} />
        );
      })}
    </Row>
  );
}

/** Titles in a numbered row: a Top 10, however long the list behind it is. */
const NUMBERED = 10;

/**
 * A row's titles as cards, in the shape chosen for the row: posters, wide cards on the backdrop,
 * or posters with their place as a large numeral (the look of the Top 10 rows; styles.css `.rank`).
 */
function titleCards(items: MetaPreview[], shape: RowShape | undefined) {
  return items.map((m, i) => {
    const title = { metaId: m.id, type: asMediaType(m.type), name: m.name, poster: m.poster, background: m.background, logo: m.logo, year: m.releaseInfo, rating: m.imdbRating };
    if (shape === 'wide') return <FeatureCard key={m.id} title={title} />;
    const card = <PosterCard key={m.id} title={title} progress={(m as { progress?: number }).progress} />;
    if (shape !== 'numbered') return card;
    return (
      <Ranked key={m.id} rank={i + 1}>
        <PosterCard title={title} />
      </Ranked>
    );
  });
}

/**
 * How many of a row's loaded titles are drawn. A row starts with the row length from Settings →
 * Home layout and draws that many more each time it is scrolled near its end, so a Home of
 * forty rows is not forty times a hundred cards. `more` says whether titles that are loaded are
 * still waiting to be drawn; `next` draws the next lot.
 */
function useRowLength(loaded: number, shape: RowShape | undefined) {
  const length = useHomeLayout((s) => s.rowLength);
  const [extra, setExtra] = useState(0);
  const shown = shape === 'numbered' ? NUMBERED : length + extra;
  return { shown, more: shape !== 'numbered' && shown < loaded, next: () => setExtra((n) => n + length) };
}

function CatalogRow({ def, shape, menu }: { def: CatalogRowDef; shape?: RowShape; menu: () => RowMenu }) {
  const [ref, near] = useNearViewport<HTMLDivElement>();
  const q = useCatalog(def.addon.manifest.id, def.catalog.type, def.catalog.id, {}, near);
  const items = useReleasedOnly(useServerTitles(flatItems(q.data?.pages)));
  const { shown, more, next } = useRowLength(items.length, shape);
  if (q.isSuccess && items.length === 0) return <div ref={ref} />;
  // What is loaded is drawn first; the addon is asked for another page only after that. A numbered row has all it shows.
  const onNearEnd = () => {
    if (more) next();
    else if (shape !== 'numbered' && q.hasNextPage && !q.isFetchingNextPage && !q.isFetchNextPageError) void q.fetchNextPage();
  };
  return (
    <div ref={ref}>
      <Row
        title={def.title}
        menu={menu}
        shape={shape === 'wide' ? 'wide' : 'poster'}
        loading={!near || q.isLoading}
        onNearEnd={onNearEnd}
        action={
          <button className="row__more" onClick={() => navigate({ name: 'catalog', addonId: def.addon.manifest.id, type: def.catalog.type, catalogId: def.catalog.id, title: def.title })}>
            See all
          </button>
        }
      >
        {q.isLoadingError && <RowRetry onRetry={() => void q.refetch()}>{def.addon.manifest.name} did not answer.</RowRetry>}
        {titleCards(items.slice(0, shown), shape)}
        {q.isFetchingNextPage && <div className="row__more-spinner" />}
        {q.isFetchNextPageError && !q.isFetchingNextPage && <RowRetry onRetry={() => void q.fetchNextPage()} />}
      </Row>
    </div>
  );
}

/**
 * A list as a row of its own: an imported list, a saved Discover search, a TMDB catalogue, a
 * catalog added by hand. As lists/ListRow draws one, with the row's shape and the row length.
 */
function SourceRow({ def, shape, menu }: { def: ListRowDef; shape?: RowShape; menu: () => RowMenu }) {
  const [ref, near] = useNearViewport<HTMLDivElement>();
  const source = def.list.source;
  const blocker = sourceBlocker(source);
  const q = useSourceItems(source, near);
  const items = useReleasedOnly(useServerTitles(flatItems(q.data?.pages)));
  const { shown, more, next } = useRowLength(items.length, shape);
  // An empty list draws nothing, like an empty catalog. One that cannot be read says why: the
  // user put it here, and a row that silently went missing would look like a fault.
  if (!blocker && q.isSuccess && items.length === 0) return <div ref={ref} />;
  const why = blocker ? blockerMessage(blocker) : null;
  const onNearEnd = () => {
    if (more) next();
    else if (shape !== 'numbered' && q.hasNextPage && !q.isFetchingNextPage && !q.isFetchNextPageError) void q.fetchNextPage();
  };
  return (
    <div ref={ref}>
      <Row
        title={def.title}
        menu={menu}
        shape={shape === 'wide' ? 'wide' : 'poster'}
        loading={!blocker && (!near || q.isLoading)}
        onNearEnd={onNearEnd}
        action={
          !blocker && (
            <button className="row__more" onClick={() => navigate({ name: 'list', id: def.list.id })}>
              See all
            </button>
          )
        }
      >
        {why && blocker && (
          <div className="row__note">
            {why.title}
            <BlockerAction blocker={blocker} />
          </div>
        )}
        {!blocker && q.isLoadingError && <RowRetry onRetry={() => void q.refetch()}>{loadFailure(q.error)}</RowRetry>}
        {!blocker && titleCards(items.slice(0, shown), shape)}
        {q.isFetchingNextPage && <div className="row__more-spinner" />}
        {q.isFetchNextPageError && !q.isFetchingNextPage && <RowRetry onRetry={() => void q.fetchNextPage()} />}
      </Row>
    </div>
  );
}

/**
 * What the banner takes turns with, when a second source is set: Continue Watching, the
 * watchlist (newest first), or the starred rows (`fromRows`, which Home has already). Empty for
 * none, and while the source has nothing.
 */
function useSecondaryHero(source: HeroSecondary, fromRows: MetaPreview[]): HeroItem[] {
  // Continue Watching and the watchlist are read the way the banner's first source reads them
  // (heroSource): only while one of them is the source, and nothing is looked up for the others.
  const own = usePersonalHeroItems(source === 'continue' || source === 'watchlist' ? source : 'none');
  return source === 'rows' ? fromRows : own ?? NO_HERO;
}
const NO_HERO: HeroItem[] = [];

/** Home shows this many folders per collection row; Open shows them all. */
const ROW_FOLDER_LIMIT = 24;

/** The shape set for a folder in its editor ("Tile shape"); each tile is drawn in its own. */
const folderIsWide = (f: CollectionFolder) => /landscape|wide/i.test(f.tileShape ?? '');

function CollectionRow({ def, shape, menu }: { def: CollectionRowDef; shape?: RowShape; menu: () => RowMenu }) {
  const folders = def.collection.folders;
  if (!folders.length) return null;
  // One shape for every tile when the row was given one; else each folder's own.
  const isWide = shape === 'wide' ? () => true : shape === 'poster' ? () => false : folderIsWide;
  return (
    <Row
      title={def.title}
      menu={menu}
      shape={folders.every(isWide) ? 'wide' : 'poster'}
      action={
        <span className="row__actions">
          <button className="row__more" onClick={() => navigate({ name: 'collection-edit', id: def.collection.id })}>
            Edit
          </button>
          <button className="row__more" onClick={() => navigate({ name: 'collection', id: def.collection.id })}>
            {folders.length > ROW_FOLDER_LIMIT ? `All ${folders.length}` : 'Open'}
          </button>
        </span>
      }
    >
      {folders.slice(0, ROW_FOLDER_LIMIT).map((f, i) => (
        <div
          key={f.id}
          className={`card ${isWide(f) ? 'card--wide' : 'card--poster'} card--folder`}
          onContextMenu={(e) => {
            const store = useCollections.getState();
            const cid = def.collection.id;
            openContextMenu(e, [
              { label: 'Open', icon: <FolderOpen size={16} />, onSelect: () => navigate({ name: 'collection', id: cid, folder: f.id }) },
              { label: 'Edit folder', icon: <Pencil size={16} />, onSelect: () => navigate({ name: 'collection-edit', id: cid, folder: f.id }) },
              'divider',
              { label: 'Move left', icon: <ArrowLeft size={16} />, onSelect: () => store.moveFolder(cid, f.id, i - 1), disabled: i === 0 },
              { label: 'Move right', icon: <ArrowRight size={16} />, onSelect: () => store.moveFolder(cid, f.id, i + 1), disabled: i === folders.length - 1 },
              'divider',
              {
                label: 'Remove from this row',
                icon: <Trash2 size={16} />,
                danger: true,
                onSelect: () => {
                  const removed = store.removeFolder(cid, f.id);
                  if (removed) toast.info(`${f.title} removed`, { label: 'Undo', run: () => store.restoreFolder(cid, removed, i) });
                },
              },
            ]);
          }}
        >
          <button className="card__frame" onClick={() => navigate({ name: 'collection', id: def.collection.id, folder: f.id })} aria-label={f.title}>
            <Img src={f.coverImageUrl ?? undefined} alt="" className="card__img" fallback={<span className="card__monogram">{f.coverEmoji ?? f.title[0]}</span>} />
            {!f.hideTitle && (
              <>
                <span className="card__scrim" aria-hidden />
                <span className="card__folder-title">{f.title}</span>
              </>
            )}
          </button>
        </div>
      ))}
    </Row>
  );
}
