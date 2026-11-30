// The rows of Home as a list to arrange: drag a row (or Alt+Up / Alt+Down) to move it, switch
// it off and on, rename it in place, pick the rows the banner uses, open a collection's folders,
// take a list off, add what is missing. Home shows this in place of its rows while it is being
// edited, and Settings → Home layout shows the same list: there is one editor, not two.

import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpToLine, Bot, ChevronRight, Film, Folder, FolderPen, GripVertical, History, House, List as ListIcon, Pencil, Plus, Puzzle, RotateCcw, Search, Server, Sparkles, Star, Trash2, Undo2 } from 'lucide-react';
import { importAsRows } from '../../../lists/importing';
import { ImportListsDialog } from '../../../lists/ImportLists';
import type { ListProviderId } from '../../../lists/types';
import { navigate, useNav, useScreen } from '../../../nav/router';
import { isServerAddon } from '../../../servers';
import { listRowKey, sourceKey, useCollections } from '../../../state/collections';
import { useHomeLayout, type LayoutSnapshot, type RowPref, type RowShape } from '../../../state/homeLayout';
import { useSettings } from '../../../state/settings';
import { Button, IconButton, Menu } from '../../../ui/controls';
import { toast } from '../../../ui/toast';
import { Anchor } from '../../settings/parts';
import { AddRowDialog, type AddRowActions } from './AddRow';
import { catalogRowTitle, catalogSource, chartSource, tmdbListSource } from './candidates';
import './edit.css';
import { useHomeEdit } from './mode';
import { describeRow, layoutKeys, listKind, pinnedKeys, placed, rowAbilities, rowShapes, shapeOf, useEnsureRows, useHomeRows, type PlacedRow, type RowDef } from './rows';
import { RowSheet } from './RowSheet';
import { change, difference, endRun, enter, undo, type Aside, type EditSession } from './session';
import { Strip } from './Strip';
import { glide, useDragReorder } from './useDragReorder';

const snapshot = (): LayoutSnapshot => {
  const s = useHomeLayout.getState();
  return { items: s.items, heroEnabled: s.heroEnabled };
};

/** A control of a row, by what it does: the same one is found in the row above or below. */
type Act = 'grip' | 'banner' | 'folders' | 'rename' | 'remove' | 'open' | 'switch';

interface BarApi {
  grab: (e: React.PointerEvent, key: string, zone: 'grip' | 'body') => void;
  move: (key: string, to: number, how: 'keys' | 'menu') => void;
  toggle: (key: string, on: boolean) => void;
  banner: (key: string, on: boolean) => void;
  startRename: (key: string) => void;
  /** `name` null leaves the name as it was. `byKey`: ended with Enter or Escape, so the keyboard stays on the row. */
  rename: (key: string, name: string | null, byKey: boolean) => void;
  remove: (key: string) => void;
  /** Opens the row's own page. */
  open: (key: string) => void;
  shape: (key: string, shape: RowShape | undefined) => void;
  removeCollection: (key: string) => void;
}

function KindIcon({ def }: { def: RowDef }) {
  const size = 13;
  switch (def.kind) {
    case 'continue':
      return <History size={size} />;
    case 'for-you':
      return <Bot size={size} />;
    case 'smart':
      return <Sparkles size={size} />;
    case 'catalog':
      return isServerAddon(def.addon) ? <Server size={size} /> : <Puzzle size={size} />;
    case 'collection':
      return <Folder size={size} />;
    case 'list': {
      const what = listKind(def.list.source);
      return what === 'search' ? <Search size={size} /> : what === 'catalog' ? <Puzzle size={size} /> : what === 'chart' ? <Film size={size} /> : <ListIcon size={size} />;
    }
  }
}

/** The row's name as a field, in the place of the name. Enter keeps it, Escape leaves it as it was. */
function RenameField({ title, original, custom, onDone }: { title: string; original: string; custom: string; onDone: (name: string | null, byKey: boolean) => void }) {
  const [draft, setDraft] = useState(custom || original);
  const left = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, []);
  return (
    <input
      ref={input}
      className="hrow__name"
      value={draft}
      maxLength={80}
      spellCheck={false}
      autoComplete="off"
      placeholder={original}
      aria-label={`Name for ${title}`}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => !left.current && onDone(draft, false)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          left.current = true;
          onDone(draft, true);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          left.current = true;
          onDone(null, true);
        }
      }}
    />
  );
}

interface BarProps {
  def: RowDef;
  pref: RowPref;
  index: number;
  count: number;
  /** This row holds the list's place in the Tab order. */
  tab: boolean;
  renaming: boolean;
  flash: boolean;
  hintId: string;
  api: BarApi;
}

const Bar = memo(function Bar({ def, pref, index, count, tab, renaming, flash, hintId, api }: BarProps) {
  const key = def.key;
  const title = pref.customTitle || def.title;
  const { kind, origin } = describeRow(def);
  const can = rowAbilities(def);
  const tabIndex = tab ? 0 : -1;
  const off = !pref.enabled;
  const feeds = can.banner && !!pref.hero;
  const drawn = shapeOf(def, pref);
  const drawnAs = drawn && rowShapes(def).find((c) => c.value === drawn)?.label.toLowerCase();
  return (
    <li className={`hrow${off ? ' is-off' : ''}${flash ? ' is-flash' : ''}`} data-bar={key}>
      <Menu
        align="start"
        trigger={(p) => (
          <button
            {...p}
            type="button"
            className="hrow__grip"
            data-act="grip"
            tabIndex={tabIndex}
            aria-label={`Move ${title}, row ${index + 1} of ${count}`}
            aria-describedby={hintId}
            aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Alt+Home Alt+End"
            title="Drag to move. Click for top and bottom."
            onPointerDown={(e) => api.grab(e, key, 'grip')}
          >
            <GripVertical size={18} />
          </button>
        )}
        items={[
          { label: 'Move to top', icon: <ArrowUpToLine size={16} />, disabled: index === 0, onSelect: () => api.move(key, 0, 'menu') },
          { label: 'Move up', icon: <ArrowUp size={16} />, disabled: index === 0, onSelect: () => api.move(key, index - 1, 'menu') },
          { label: 'Move down', icon: <ArrowDown size={16} />, disabled: index === count - 1, onSelect: () => api.move(key, index + 1, 'menu') },
          { label: 'Move to bottom', icon: <ArrowDownToLine size={16} />, disabled: index === count - 1, onSelect: () => api.move(key, count - 1, 'menu') },
        ]}
      />
      {/* The whole line opens the row's page (the arrow at its end does the same from the keyboard); held and moved, it drags. */}
      <div className="hrow__main" onPointerDown={(e) => api.grab(e, key, 'body')} onClick={(e) => !renaming && !(e.target as HTMLElement).closest('input') && api.open(key)}>
        <Strip row={def} />
        <div className="hrow__text">
          {renaming ? <RenameField title={title} original={def.title} custom={pref.customTitle ?? ''} onDone={(name, byKey) => api.rename(key, name, byKey)} /> : <span className="hrow__title">{title}</span>}
          <span className="hrow__sub">
            {renaming ? (
              <>Enter to keep it, Esc to leave it. Empty it for the row’s own name.</>
            ) : (
              <>
                {off && <span className="hrow__flag">Hidden</span>}
                <span className="hrow__kind">
                  <KindIcon def={def} />
                  {kind || origin}
                </span>
                {kind && origin && <span className="hrow__origin">{origin}</span>}
                {drawnAs && <span className="hrow__origin">{drawnAs}</span>}
                {feeds && <span className="hrow__origin hrow__feeds">feeds the banner</span>}
                {pref.customTitle && pref.customTitle !== def.title && <span className="hrow__origin">was {def.title}</span>}
              </>
            )}
          </span>
        </div>
      </div>
      <div className="hrow__actions">
        {can.banner && (
          <IconButton label={feeds ? `Stop using ${title} for the banner` : `Use ${title} for the banner`} size="sm" active={feeds} aria-pressed={feeds} data-act="banner" tabIndex={tabIndex} onClick={() => api.banner(key, !feeds)}>
            <Star size={16} fill={feeds ? 'currentColor' : 'none'} />
          </IconButton>
        )}
        {def.kind === 'collection' && (
          <IconButton label={`Edit the folders of ${title}`} size="sm" data-act="folders" tabIndex={tabIndex} onClick={() => navigate({ name: 'collection-edit', id: def.collection.id })}>
            <FolderPen size={16} />
          </IconButton>
        )}
        <IconButton label={`Rename ${title}`} size="sm" data-act="rename" tabIndex={tabIndex} onClick={() => api.startRename(key)}>
          <Pencil size={15} />
        </IconButton>
        {can.remove && (
          <IconButton label={`Remove ${title} from Home`} size="sm" data-act="remove" tabIndex={tabIndex} onClick={() => api.remove(key)}>
            <Trash2 size={16} />
          </IconButton>
        )}
        <IconButton label={`Open ${title}: name, source, how it is drawn`} size="sm" data-act="open" tabIndex={tabIndex} onClick={() => api.open(key)}>
          <ChevronRight size={17} />
        </IconButton>
      </div>
      <button type="button" role="switch" aria-checked={!off} aria-label={`Show ${title} on Home`} title={off ? 'Hidden. Switch on to show it on Home.' : 'Shown on Home'} className={`switch ${off ? '' : 'is-on'}`} data-act="switch" tabIndex={tabIndex} onClick={() => api.toggle(key, off)}>
        <span className="switch__thumb" />
      </button>
    </li>
  );
});

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

interface Props {
  /** On Home itself (with Done), or as the list in Settings → Home layout. */
  variant: 'home' | 'settings';
  /** Editing is over. `touched` is the last row something was done to, if any. */
  onDone?: (touched: string | null) => void;
}

export function RowsEditor({ variant, onDone }: Props) {
  const defs = useHomeRows();
  useEnsureRows(defs);
  const items = useHomeLayout((s) => s.items);
  const rows = useMemo(() => placed(defs, items), [defs, items]);
  const { active } = useScreen();
  const hintId = useId();

  const list = useRef<HTMLUListElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [session, setSession] = useState<EditSession>(() => enter(snapshot()));
  const [tabKey, setTabKey] = useState<string | null>(() => (variant === 'home' ? useHomeEdit.getState().from : null));
  const [renaming, setRenaming] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [reveal, setReveal] = useState<{ key: string; act: Act | null } | null>(null);
  const [said, setSaid] = useState('');
  const [adding, setAdding] = useState(() => variant === 'home' && useHomeEdit.getState().adding);
  const [opened, setOpened] = useState<string | null>(null);
  const [importing, setImporting] = useState<{ provider: ListProviderId; before: LayoutSnapshot; had: string[] } | null>(null);
  const touched = useRef<string | null>(null);
  const lastHidden = useRef<string | null>(null);

  // What the handlers below read, so they can stay the same functions from one draw to the next
  // (a row is only drawn again when something about that row changed).
  const live = useRef({ rows, defs, session, renaming });
  live.current = { rows, defs, session, renaming };
  const keysNow = () => live.current.rows.map((r) => r.def.key);
  const rowNow = (key: string) => live.current.rows.find((r) => r.def.key === key);
  const titleNow = (key: string) => {
    const r = rowNow(key);
    return r ? r.pref.customTitle || r.def.title : 'the row';
  };

  const barEl = (key: string) => list.current?.querySelector<HTMLElement>(`[data-bar="${CSS.escape(key)}"]`) ?? null;
  const focusAct = (key: string, act: Act = 'grip') => {
    const el = barEl(key);
    (el?.querySelector<HTMLElement>(`[data-act="${act}"]`) ?? el?.querySelector<HTMLElement>('[data-act="grip"]'))?.focus({ preventScroll: true });
  };

  /**
   * Makes a change and remembers how Home was just before, so Undo can take it back. A change
   * that turned out to change nothing (`run` gives false) is not something to undo.
   */
  const act = useCallback((label: string, run: () => Aside | void | false, opts: { run?: string } = {}) => {
    const before = snapshot();
    const aside = run();
    if (aside === false) return;
    setSession((s) => change(s, { label, before, aside: aside ?? undefined, run: opts.run }));
  }, []);

  const moveTo = useCallback(
    (key: string, to: number, how: 'drag' | 'keys' | 'menu') => {
      const keys = keysNow();
      const from = keys.indexOf(key);
      const target = Math.max(0, Math.min(keys.length - 1, to));
      if (from < 0 || target === from) return;
      touched.current = key;
      const title = titleNow(key);
      const run = () => act(`moved ${title}`, () => useHomeLayout.getState().moveRow(key, target, keys), how === 'keys' ? { run: `move:${key}` } : undefined);
      // A drag glides by itself: the row is already under the pointer.
      if (how === 'drag') run();
      else glide(list.current, run, () => barEl(key)?.scrollIntoView({ block: 'nearest' }));
      setTabKey(key);
      focusAct(key);
      setSaid(`${title} moved to row ${target + 1} of ${keys.length}`);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [act],
  );

  const drag = useDragReorder({
    list,
    onDrop: (key, to) => moveTo(key, to, 'drag'),
    onPickUp: (key) => (setTabKey(key), setSaid(`Holding ${titleNow(key)}. Let go where it should be, or press Escape.`)),
    onCancel: (key) => setSaid(`${titleNow(key)} is back where it was`),
    viewTop: () => bar.current?.getBoundingClientRect().bottom ?? 0,
  });

  const api = useMemo<BarApi>(
    () => ({
      grab(e, key, zone) {
        const target = e.target as HTMLElement;
        if (target.closest('input')) return;
        // Touch and pen scroll the page from a row's body; they drag from the handle.
        if (zone === 'body' && e.pointerType !== 'mouse') return;
        drag.onPointerDown(e, key);
      },
      move: (key, to, how) => moveTo(key, to, how),
      toggle(key, on) {
        touched.current = key;
        const title = titleNow(key);
        act(on ? `showed ${title}` : `hid ${title}`, () => useHomeLayout.getState().setRow(key, { enabled: on }));
        setSaid(on ? `${title} is shown on Home` : `${title} is hidden. It stays in this list, dimmed.`);
      },
      banner(key, on) {
        touched.current = key;
        const title = titleNow(key);
        act(on ? `set the banner to use ${title}` : `stopped the banner using ${title}`, () => useHomeLayout.getState().setRow(key, { hero: on }));
        setSaid(on ? `The banner takes titles from ${title}` : `The banner no longer takes titles from ${title}`);
      },
      startRename(key) {
        setTabKey(key);
        setRenaming(key);
      },
      rename(key, name, byKey) {
        setRenaming(null);
        // The field is gone and took the keyboard with it: the pencil it came from gets it back.
        if (byKey) window.setTimeout(() => focusAct(key, 'rename'), 0);
        const r = rowNow(key);
        if (!r || name === null) return;
        const typed = name.trim();
        const next = typed && typed !== r.def.title ? typed : undefined;
        if ((r.pref.customTitle || undefined) === next) return;
        touched.current = key;
        act(`renamed ${r.pref.customTitle || r.def.title}`, () => useHomeLayout.getState().setRow(key, { customTitle: next }));
        setSaid(next ? `Renamed to ${next}` : `Back to its own name, ${r.def.title}`);
      },
      open(key) {
        setTabKey(key);
        setOpened(key);
      },
      shape(key, shape) {
        touched.current = key;
        const title = titleNow(key);
        act(`changed how ${title} is drawn`, () => useHomeLayout.getState().setRow(key, { shape }));
      },
      removeCollection(key) {
        const r = rowNow(key);
        if (!r || r.def.kind !== 'collection') return;
        const id = r.def.collection.id;
        const title = titleNow(key);
        glide(list.current, () =>
          act(`deleted ${title}`, () => {
            // As it is saved, with the folders this build cannot show: that is what comes back.
            const collection = useCollections.getState().saved.find((c) => c.id === id);
            if (!collection) return false;
            useCollections.getState().remove(id);
            useNav.getState().drop((route) => (route.name === 'collection' || route.name === 'collection-edit') && route.id === id);
            return { kind: 'collection-removed', collection };
          }),
        );
        setSaid(`${title} deleted. Undo puts it back.`);
      },
      remove(key) {
        const r = rowNow(key);
        if (!r || r.def.kind !== 'list') return;
        const id = r.def.list.id;
        const title = titleNow(key);
        const keys = keysNow();
        const next = keys[keys.indexOf(key) + 1] ?? keys[keys.indexOf(key) - 1];
        glide(list.current, () =>
          act(`removed ${title}`, () => {
            const removed = useCollections.getState().removeList(id);
            if (!removed) return false;
            // Its "See all" page leaves history with it, so Back never lands on a list that is gone.
            useNav.getState().drop((route) => route.name === 'list' && route.id === id);
            return { kind: 'list-removed', row: removed.row, index: removed.index };
          }),
        );
        if (next) (setTabKey(next), focusAct(next, 'remove'));
        setSaid(`${title} removed from Home. Undo puts it back.`);
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [act, moveTo, drag.onPointerDown],
  );

  const undoLast = useCallback(() => {
    const { session: next, step } = undo(live.current.session);
    if (!step) return;
    glide(list.current, () => {
      const aside = step.aside;
      const store = useCollections.getState();
      if (aside?.kind === 'list-removed') store.restoreList(aside.row, aside.index);
      else if (aside?.kind === 'lists-added')
        for (const id of aside.ids) {
          store.removeList(id);
          useNav.getState().drop((route) => route.name === 'list' && route.id === id);
        }
      else if (aside?.kind === 'collection-added') {
        store.remove(aside.id);
        useNav.getState().drop((route) => (route.name === 'collection' || route.name === 'collection-edit') && route.id === aside.id);
      } else if (aside?.kind === 'collection-removed') store.merge([aside.collection]);
      else if (aside?.kind === 'smart-rows-on') useSettings.getState().set('appearance', { smartRows: false });
      useHomeLayout.getState().restore(step.before);
      setSession(next);
    });
    setSaid(`Undone: ${step.label}`);
  }, []);

  const reset = () => {
    glide(list.current, () => act('reset every row', () => useHomeLayout.getState().reset(layoutKeys(live.current.defs), pinnedKeys(live.current.defs))));
    setSaid('Every row is back on, under its own name, in the original order. Undo takes that back.');
  };

  const done = useCallback(() => {
    const d = difference(live.current.session, snapshot());
    if (d.any) {
      const parts = [d.moved && `${plural(d.moved, 'row', 'rows')} moved`, d.added && `${d.added} added`, d.hidden && `${d.hidden} hidden`, d.shown && `${d.shown} shown again`, d.renamed && `${d.renamed} renamed`, d.styled && `${d.styled} drawn another way`].filter(Boolean);
      toast.success(parts.length ? `Home updated: ${parts.join(', ')}` : 'Home updated');
    }
    onDone?.(touched.current);
  }, [onDone]);

  // ---------- Adding ----------

  const adder = useMemo<AddRowActions>(
    () => ({
      show(key) {
        api.toggle(key, true);
        setReveal({ key, act: null });
      },
      addCatalog(c, genre) {
        const title = catalogRowTitle({ name: c.catalogName, type: c.type }, genre);
        const source = catalogSource(c, genre, title);
        this.addSource(source, title);
        return title;
      },
      addSource(source, title) {
        let ids: string[] = [];
        act(`added ${title}`, () => {
          ids = importAsRows([{ key: sourceKey(source), title, source }]).ids;
          return ids.length ? { kind: 'lists-added', ids } : false;
        });
        if (ids[0]) {
          touched.current = listRowKey(ids[0]);
          setReveal({ key: touched.current, act: null });
        }
        return ids.length > 0;
      },
      addChart(chart) {
        return this.addSource(chartSource(chart, chart.title), chart.title);
      },
      addTmdbList(type, id, title) {
        return this.addSource(tmdbListSource(type, id, title), title);
      },
      smartOn() {
        act('switched on the rows made for you', () => {
          useSettings.getState().set('appearance', { smartRows: true });
          return { kind: 'smart-rows-on' };
        });
      },
      importFrom(provider) {
        setAdding(false);
        setImporting({ provider, before: snapshot(), had: useCollections.getState().lists.map((l) => l.id) });
      },
      discover() {
        setAdding(false);
        navigate({ name: 'discover' });
      },
      collection() {
        let id = '';
        act('made a new collection', () => {
          id = useCollections.getState().create('New collection').id;
          return { kind: 'collection-added', id };
        });
        setAdding(false);
        navigate({ name: 'collection-edit', id });
      },
    }),
    [act, api],
  );

  /** The Import lists dialog closed: what it added counts as one change here, so Undo covers it too. */
  const importClosed = () => {
    const was = importing;
    setImporting(null);
    if (!was) return;
    const fresh = useCollections.getState().lists.filter((l) => !was.had.includes(l.id));
    if (!fresh.length) return;
    setSession((s) => change(s, { label: fresh.length === 1 ? `added ${fresh[0].title}` : `added ${fresh.length} lists`, before: was.before, aside: { kind: 'lists-added', ids: fresh.map((l) => l.id) } }));
    touched.current = listRowKey(fresh[0].id);
    setReveal({ key: touched.current, act: 'grip' });
  };

  // ---------- Finding a row again ----------

  // A row asked for (just added, the next hidden one, the row the editor was opened from) is
  // brought into view once it is in the list, and marked for a moment.
  useLayoutEffect(() => {
    if (!reveal) return;
    const el = barEl(reveal.key);
    if (!el) return;
    setReveal(null);
    setFlash(reveal.key);
    el.scrollIntoView({ block: 'center' });
    if (reveal.act) {
      setTabKey(reveal.key);
      focusAct(reveal.key, reveal.act);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal, rows]);

  useEffect(() => {
    // While "Add a row" covers the list, the mark waits: it is still there when the dialog closes.
    if (!flash || adding) return;
    const t = window.setTimeout(() => setFlash(null), 1800);
    return () => window.clearTimeout(t);
  }, [flash, adding]);

  // Opened on Home: at the row it was opened from, else at the top.
  useLayoutEffect(() => {
    if (variant !== 'home') return;
    const { from, adding: opensAdding } = useHomeEdit.getState();
    // Asked for once: coming back to this page later does not open "Add a row" again.
    useHomeEdit.setState({ adding: false });
    if (from && barEl(from)) return setReveal({ key: from, act: 'grip' });
    list.current?.closest('.screen')?.scrollTo({ top: 0 });
    const first = live.current.rows[0]?.def.key;
    if (first && !opensAdding) focusAct(first);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hiddenKeys = rows.filter((r) => !r.pref.enabled).map((r) => r.def.key);
  const nextHidden = () => {
    if (!hiddenKeys.length) return;
    const key = hiddenKeys[(hiddenKeys.indexOf(lastHidden.current ?? '') + 1) % hiddenKeys.length];
    lastHidden.current = key;
    setReveal({ key, act: 'switch' });
  };

  // ---------- Keyboard ----------

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      // Not under a dialog or an open menu, and not while a name is being typed.
      if (document.querySelector('.overlay, .popover')) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        undoLast();
      } else if (e.key === 'Escape' && variant === 'home' && !live.current.renaming) {
        e.preventDefault();
        done();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, variant, undoLast, done]);

  const onListKey = (e: React.KeyboardEvent) => {
    const target = e.target as HTMLElement;
    const el = target.closest<HTMLElement>('[data-bar]');
    if (!el || target.tagName === 'INPUT') return;
    const key = el.dataset.bar!;
    const keys = keysNow();
    const at = keys.indexOf(key);
    const where = e.key === 'ArrowUp' ? at - 1 : e.key === 'ArrowDown' ? at + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? keys.length - 1 : null;
    if (where !== null && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      e.preventDefault();
      // Alt+arrow is also Back and Forward elsewhere in the app, for Left and Right only.
      e.stopPropagation();
      if (e.altKey) return moveTo(key, where, 'keys');
      const to = keys[Math.max(0, Math.min(keys.length - 1, where))];
      if (!to || to === key) return;
      setTabKey(to);
      focusAct(to, (target.closest<HTMLElement>('[data-act]')?.dataset.act as Act | undefined) ?? 'grip');
      barEl(to)?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'F2') {
      e.preventDefault();
      api.startRename(key);
    } else if (e.key === 'Delete' && rowNow(key)?.def.kind === 'list') {
      e.preventDefault();
      api.remove(key);
    }
  };

  const tab = tabKey && rows.some((r) => r.def.key === tabKey) ? tabKey : rows[0]?.def.key ?? null;
  const onListFocus = (e: React.FocusEvent) => {
    const key = (e.target as HTMLElement).closest<HTMLElement>('[data-bar]')?.dataset.bar ?? null;
    // A run of keyboard moves is one step to undo; it ends when the keyboard goes to another row.
    if (key !== tab) setSession(endRun);
    setTabKey(key);
  };

  const shown = rows.length - hiddenKeys.length;
  const openedRow = opened ? rows.find((r) => r.def.key === opened) : undefined;
  const last = session.steps[session.steps.length - 1];

  return (
    <div className={`hedit hedit--${variant}`}>
      <div ref={bar} className="hedit__bar">
        <div className="hedit__lead">
          {variant === 'home' ? <h1 className="hedit__title">Edit Home</h1> : <h3 className="s-group__title">Rows on Home</h3>}
          <p className="hedit__status">
            <span>{rows.length ? `${shown} of ${plural(rows.length, 'row', 'rows')} shown` : 'No rows yet'}</span>
            {hiddenKeys.length > 0 && (
              <button type="button" className="hedit__jump" onClick={nextHidden} title="Go to the next hidden row">
                {hiddenKeys.length} hidden: find {hiddenKeys.length === 1 ? 'it' : 'the next'}
              </button>
            )}
          </p>
        </div>
        <div className="hedit__tools">
          <Anchor id="home.addRow">
            <Button variant="secondary" size={variant === 'home' ? 'md' : 'sm'} icon={<Plus size={16} />} onClick={() => setAdding(true)}>
              Add a row
            </Button>
          </Anchor>
          <Button variant="ghost" size={variant === 'home' ? 'md' : 'sm'} icon={<Undo2 size={16} />} disabled={!last} title={last ? `Undo: ${last.label} (Ctrl+Z)` : 'Nothing to undo'} aria-label={last ? `Undo: ${last.label}` : 'Undo'} onClick={undoLast}>
            Undo
          </Button>
          {variant === 'settings' && (
            <Button variant="ghost" size="sm" icon={<House size={15} />} onClick={() => (useHomeEdit.getState().enter(), useNav.getState().goTab({ name: 'home' }))}>
              Edit on Home
            </Button>
          )}
          {variant === 'home' && (
            <Button variant="primary" onClick={done}>
              Done
            </Button>
          )}
        </div>
      </div>

      <p id={hintId} className="hedit__hint">
        Drag a row to move it, or press <kbd>Alt</kbd> <kbd>↑</kbd> <kbd>↓</kbd> on it. Click a row for its name, source and style.
        <span className="hedit__live"> With the keyboard: Up and Down go from row to row, Alt+Home and Alt+End send a row to the top or bottom, F2 renames it, Delete removes a list.</span>
      </p>

      <ul ref={list} className="hedit__list" aria-label="Rows on Home, top to bottom" onKeyDown={onListKey} onFocus={onListFocus}>
        {rows.map((r: PlacedRow, i) => (
          <Bar key={r.def.key} def={r.def} pref={r.pref} index={i} count={rows.length} tab={r.def.key === tab} renaming={renaming === r.def.key} flash={flash === r.def.key} hintId={hintId} api={api} />
        ))}
      </ul>
      {!rows.length && <p className="hedit__empty">Rows appear here once an addon with catalogs, a media server or a collection is added. Add a row has everything that can go on Home.</p>}

      <div className="hedit__foot">
        <Anchor id="home.resetRows">
          <Button variant="ghost" size="sm" icon={<RotateCcw size={15} />} onClick={reset}>
            Reset rows
          </Button>
        </Anchor>
        <span className="hedit__foot-note">Every row back on, under its own name, in the order Home first gave them. Undo takes it back.</span>
      </div>

      <div className="hedit__live" role="status" aria-live="polite">
        {said}
      </div>

      {adding && <AddRowDialog rows={rows} actions={adder} onClose={() => setAdding(false)} />}
      {openedRow && <RowSheet row={openedRow} actions={api} onClose={() => setOpened(null)} />}
      {importing && <ImportListsDialog start={importing.provider} onClose={importClosed} />}
    </div>
  );
}
