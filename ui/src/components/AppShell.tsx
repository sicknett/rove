import { useUpdate } from '../lib/update';
import { useSettings } from '../state/settings';
import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { CalendarDays, Compass, House, Library, Search, Settings as SettingsIcon } from 'lucide-react';
import { mountedEntries, ScreenContext, useNav, type Entry, type Route } from '../nav/router';
import { declareNav, declaredNav, followStartScreen, navPrefsNow, shortcutEntry, shownNav } from '../nav/entries';
import { EpisodeAlerts } from '../library/EpisodeAlerts';
import { useProfiles } from '../state/profiles';
import { useTracker } from '../tracking/sync';
import { Avatar } from './Avatar';
import { TitleBar } from './TitleBar';
import { Home } from '../screens/home/Home';
import { Title } from '../screens/title/Title';
import { Discover, CatalogPage, Search as SearchScreen, Person, CollectionPage } from '../screens/browse';
import { Library as LibraryScreen, Calendar } from '../screens/library';
import { Settings } from '../screens/settings/Settings';
import { CollectionEdit } from '../screens/collectionEdit';
import { ListPage } from '../lists/ListPage';
import { LiveTV } from '../screens/live/LiveTV';
import { Tv } from 'lucide-react';
import markUrl from '../assets/rove-mark.png';

const NAV: { route: Route; label: string; icon: typeof House; key: string }[] = [
  { route: { name: 'home' }, label: 'Home', icon: House, key: 'home' },
  { route: { name: 'search' }, label: 'Search', icon: Search, key: 'search' },
  { route: { name: 'discover' }, label: 'Discover', icon: Compass, key: 'discover' },
  { route: { name: 'library' }, label: 'Library', icon: Library, key: 'library' },
  { route: { name: 'calendar' }, label: 'Calendar', icon: CalendarDays, key: 'calendar' },
  { route: { name: 'live' }, label: 'Live TV', icon: Tv, key: 'live' },
];

// The entries above are the ones this build has. Which of them are shown, in what order, and
// which one ROVE opens on is the person's choice (Settings → General, nav/entries.ts): an entry
// added to the list above appears at the end, switched on, with nothing else to change.
declareNav(NAV);
followStartScreen();

function Sidebar() {
  const navOrder = useSettings((s) => s.settings.general.navOrder);
  const navHidden = useSettings((s) => s.settings.general.navHidden);
  const entries = useMemo(() => shownNav(NAV, { order: navOrder, hidden: navHidden }), [navOrder, navHidden]);
  const updateReady = useUpdate((s) => s.status === 'available');
  const current = useNav((s) => s.stack[s.index].route.name);
  const goTab = useNav((s) => s.goTab);
  const profile = useProfiles((s) => s.profiles.find((p) => p.id === s.activeId));
  const signOut = useProfiles((s) => s.signOut);
  const syncState = useTracker((s) => s.state);
  return (
    <nav className="sidebar" aria-label="Main">
      <img src={markUrl} alt="ROVE" className="sidebar__mark" draggable={false} />
      <div className="sidebar__items">
        {entries.map((n, i) => (
          <button key={n.key} className={`sidebar__item ${current === n.key ? 'is-on' : ''}`} aria-current={current === n.key ? 'page' : undefined} aria-keyshortcuts={i < 9 ? `Control+${i + 1}` : undefined} onClick={() => goTab(n.route)}>
            <n.icon size={21} strokeWidth={current === n.key ? 2.2 : 1.8} />
            <span className="sidebar__label">{n.label}</span>
          </button>
        ))}
      </div>
      <div className="sidebar__bottom">
        <button className={`sidebar__item ${current === 'settings' ? 'is-on' : ''}`} onClick={() => goTab({ name: 'settings' })}>
          <SettingsIcon size={21} strokeWidth={current === 'settings' ? 2.2 : 1.8} />
          <span className="sidebar__label">Settings</span>
          {updateReady && <span className="sidebar__dot" title="An update is available" />}
        </button>
        {profile && (
          <button className="sidebar__profile" title={`${profile.name} · switch profile`} onClick={signOut}>
            <Avatar profile={profile} size={34} />
            {(syncState === 'error' || syncState === 'unauthorized') && <span className="sidebar__alert" title="Sync needs attention" />}
          </button>
        )}
      </div>
    </nav>
  );
}

function renderRoute(route: Route) {
  switch (route.name) {
    case 'home':
      return <Home />;
    case 'title':
      return <Title type={route.type} id={route.id} season={route.season} />;
    case 'discover':
      return <Discover type={route.type} catalog={route.catalog} genre={route.genre} />;
    case 'catalog':
      return <CatalogPage addonId={route.addonId} type={route.type} catalogId={route.catalogId} title={route.title} genre={route.genre} />;
    case 'search':
      return <SearchScreen q={route.q} />;
    case 'library':
      return <LibraryScreen tab={route.tab} />;
    case 'calendar':
      return <Calendar />;
    case 'collection':
      return <CollectionPage id={route.id} folder={route.folder} />;
    case 'collection-edit':
      return <CollectionEdit id={route.id} folder={route.folder} />;
    case 'list':
      return <ListPage id={route.id} />;
    case 'person':
      return <Person id={route.id} name={route.label} />;
    case 'settings':
      return <Settings section={route.section} />;
    case 'live':
      return <LiveTV />;
  }
}

/** One screen in its own scroller, kept mounted while it is in recent history. */
const Screen = memo(function Screen({ entry, active, shown }: { entry: Entry; active: boolean; shown: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!active) return;
    const toTop = () => ref.current?.scrollTo({ top: 0, behavior: 'smooth' });
    window.addEventListener('rove:scroll-top', toTop);
    return () => window.removeEventListener('rove:scroll-top', toTop);
  }, [active]);

  // New parameters under the same key (a Settings section, a Discover filter) are a new page in
  // the same scroller: it starts at its top. Not the collection editor, where the parameter only
  // opens a folder's dialog over the list.
  const route = useRef(entry.route);
  useLayoutEffect(() => {
    if (route.current === entry.route) return;
    route.current = entry.route;
    if (entry.route.name !== 'collection-edit') ref.current?.scrollTo({ top: 0 });
  }, [entry.route]);

  // A screen that is hidden (another one opened over it, or video plays) loses the keyboard: the
  // browser drops focus from anything that stops being drawn. What had it gets it back when the
  // screen is on show again, so Back from a title lands on the card that opened it and Tab and
  // Enter carry on from there, not from the top of the window.
  const lastFocus = useRef<HTMLElement | null>(null);
  const onShow = active && shown;
  const wasOnShow = useRef(onShow);
  if (wasOnShow.current !== onShow) {
    wasOnShow.current = onShow;
    if (!onShow) {
      // Going out of sight: this is the last moment the control still has the keyboard.
      const now = document.activeElement;
      lastFocus.current = now instanceof HTMLElement && !!ref.current?.contains(now) ? now : null;
    }
  }
  useEffect(() => {
    if (!onShow) return;
    const el = lastFocus.current;
    lastFocus.current = null;
    const now = document.activeElement;
    // Only when nothing else has taken the keyboard meanwhile (the sidebar, a dialog).
    if (el && el.isConnected && ref.current?.contains(el) && (!now || now === document.body)) el.focus({ preventScroll: true });
  }, [onShow]);

  const screen = useMemo(() => ({ key: entry.key, active: active && shown }), [entry.key, active, shown]);
  return (
    <div ref={ref} className={`screen ${active ? 'is-active' : ''}`} hidden={!active} data-route={entry.route.name}>
      <ScreenContext.Provider value={screen}>{renderRoute(entry.route)}</ScreenContext.Provider>
    </div>
  );
});

export function AppShell({ hidden }: { hidden: boolean }) {
  const navTop = useSettings((s) => s.settings.appearance.navPosition === 'top');
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  const stack = useNav((s) => s.stack);
  const index = useNav((s) => s.index);
  const current = stack[index];
  // In key order, not history order: a tab's screen can move within history (goTab), and a
  // scroller that React moves in the page loses its scroll position.
  const mounted = mountedEntries(stack, index).sort((a, b) => a.key - b.key);

  // Mouse back/forward buttons and Alt+arrows.
  useEffect(() => {
    // Not under a dialog or sheet, nor under an open menu or dropdown: it would be left floating
    // over another screen.
    const covered = () => hiddenRef.current || !!document.querySelector('.overlay, .popover');
    const onMouse = (e: MouseEvent) => {
      if (covered()) return;
      if (e.button === 3) (e.preventDefault(), useNav.getState().back());
      if (e.button === 4) (e.preventDefault(), useNav.getState().forward());
    };
    const onKey = (e: KeyboardEvent) => {
      if (covered()) return;
      const at = e.target as HTMLElement;
      // Where a plain key is typing or choosing, not a shortcut.
      const typing = at.tagName === 'INPUT' || at.tagName === 'TEXTAREA' || at.tagName === 'SELECT' || at.isContentEditable;
      if (e.altKey && e.key === 'ArrowLeft') (e.preventDefault(), useNav.getState().back());
      else if (e.altKey && e.key === 'ArrowRight') (e.preventDefault(), useNav.getState().forward());
      else if ((e.ctrlKey && e.key.toLowerCase() === 'k') || (e.key === '/' && !typing && !e.ctrlKey && !e.altKey && !e.metaKey)) {
        e.preventDefault();
        useNav.getState().goTab({ name: 'search' });
        // Already on Search, or coming back to it: the box takes the keyboard either way.
        window.dispatchEvent(new CustomEvent('rove:focus-search'));
      } else if (e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && /^[1-9]$/.test(e.key)) {
        // Ctrl+1 to Ctrl+9: the navigation entries, in the order the person put them.
        const entry = shortcutEntry(shownNav(declaredNav(), navPrefsNow()), e.key);
        if (entry) (e.preventDefault(), useNav.getState().goTab(entry.route));
      } else if (e.key === 'Backspace' && !typing && !e.ctrlKey && !e.altKey && !e.metaKey) useNav.getState().back();
    };
    window.addEventListener('mouseup', onMouse);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mouseup', onMouse);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  return (
    <div className={`shell${navTop ? ' shell--nav-top' : ''}`} hidden={hidden} aria-hidden={hidden}>
      <TitleBar nav />
      {/* New-episode notifications (Settings → General): draws nothing, and does nothing while that is off. */}
      <EpisodeAlerts />
      <Sidebar />
      <main className="shell__main">
        {mounted.map((e) => (
          <Screen key={e.key} entry={e} active={e.key === current.key} shown={!hidden} />
        ))}
      </main>
    </div>
  );
}
