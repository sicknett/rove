// Live TV: the person's own TV providers. Down the side, the lists (recently watched, favourites,
// their own groups, then each provider's categories); in the main part the channels of the list
// chosen, as a guide (channels down, time across) or as a list with what is on now and next.
// Search covers channel names and programme titles.
//
// Nothing here runs while the screen is not the one in front (it stays mounted in history, and
// under the player): the clock, the reads that are due and the guide requests all wait for it.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarClock, Clock, Eye, EyeOff, Folder, FolderPlus, History, LayoutList, ListVideo, MoreHorizontal, Plus, RefreshCw, Search, Settings as SettingsIcon, Star, Tv, X } from 'lucide-react';
import { useNav, useScreen } from '../../nav/router';
import { useSettings } from '../../state/settings';
import { Button, Empty, Menu, Segmented } from '../../ui/controls';
import { openContextMenu } from '../../ui/contextmenu';
import { toast } from '../../ui/toast';
import { liveWorker } from '../../live/client';
import type { SearchHit } from '../../live/engine';
import { displayName } from '../../live/names';
import {
  categoryKey, createGroup, deleteGroup, moveFavorite, moveInGroup, newGroupId, openingList, removeRecent, renameChannel, renameGroup, sameList, setCategoryHidden, setChannelHidden, setInGroup, toggleFavorite, useOrg, type ListRef, type OrgDoc,
} from '../../live/org';
import { playCatchup, playChannel, useLivePlayer } from '../../live/player/session';
import { useProviders } from '../../live/providers';
import { isReading, loadKept, refreshChannels, refreshDue, refreshGuide, startLive } from '../../live/refresh';
import { failureText } from '../../live/source';
import { channelsOf, findChannel, providerData, searchChannels, useLive, type ListOptions } from '../../live/state';
import { channelKey, type Channel, type Provider } from '../../live/types';
import { ChannelList, type ListRow } from './ChannelList';
import { GuideGrid } from './GuideGrid';
import { useNowSec } from './parts';
import { ProgrammeSheet, type ProgrammeTarget } from './ProgrammeSheet';
import { NameDialog, ProviderDialog } from './ProviderDialog';
import '../../live/live.css';

/** How far back the grid reaches (more for providers that keep programmes to play back), and ahead. */
const GRID_BACK_H = 6;
const GRID_BACK_CATCHUP_H = 24;
const GRID_AHEAD_H = 48;
/** While the screen is in front, what is due is looked at again this often. */
const DUE_CHECK_MS = 30 * 60_000;
/** Programmes a search lists at most. */
const PROGRAMME_HITS = 150;

const listLabel = (ref: ListRef, org: OrgDoc, providers: Provider[]): string => {
  switch (ref.kind) {
    case 'recent':
      return 'Recently watched';
    case 'favorites':
      return 'Favourites';
    case 'group':
      return org.groups.find((g) => g.id === ref.id)?.name ?? 'Group';
    case 'category':
      return ref.name || 'Other channels';
    case 'all':
      return ref.pid && providers.length > 1 ? `All of ${providers.find((p) => p.id === ref.pid)?.name ?? 'this provider'}` : 'All channels';
  }
};

export function LiveTV() {
  const { active } = useScreen();
  const loaded = useProviders((s) => s.loaded);
  const loadFailed = useProviders((s) => s.loadFailed);
  const providers = useProviders((s) => s.providers);
  const enabled = useMemo(() => providers.filter((p) => p.enabled), [providers]);
  const version = useLive((s) => s.version);
  const busy = useLive((s) => s.busy);
  const org = useOrg((s) => s.doc);
  const orgLoaded = useOrg((s) => s.loadedFor !== null);
  const favorites = useOrg((s) => s.favorites);
  const hiddenChannels = useOrg((s) => s.hiddenChannels);
  const hiddenCategories = useOrg((s) => s.hiddenCategories);
  const live = useSettings((s) => s.settings.live);
  const goTab = useNav((s) => s.goTab);
  const now = useNowSec(active);
  const playingKey = useLivePlayer((s) => (s.session ? channelKey(s.session.channel) : undefined));

  const [started, setStarted] = useState(false);
  const [list, setList] = useState<ListRef | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [openHidden, setOpenHidden] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [sheet, setSheet] = useState<ProgrammeTarget | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Provider | undefined>(undefined);
  const [naming, setNaming] = useState<{ title: string; label: string; initial: string; confirm: string; hint?: string; allowEmpty?: boolean; done: (v: string) => void } | null>(null);
  const [jump, setJump] = useState(0);
  const searchBox = useRef<HTMLInputElement>(null);

  // Started the first time the screen is in front: the providers, this profile's lists, the
  // channel lists kept from last time, then whatever the schedule says is due.
  useEffect(() => {
    if (!active) return;
    let alive = true;
    void (async () => {
      await startLive();
      if (!alive) return;
      setStarted(true);
      for (const p of useProviders.getState().providers) if (p.enabled) await loadKept(p.id);
      if (alive) void refreshDue(live.channelRefreshHours, live.guideRefreshHours);
    })();
    const timer = window.setInterval(() => void refreshDue(live.channelRefreshHours, live.guideRefreshHours), DUE_CHECK_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [active, live.channelRefreshHours, live.guideRefreshHours]);

  // A provider switched back on (or added elsewhere) has its kept list shown.
  useEffect(() => {
    if (!active || !started) return;
    for (const p of enabled) if (!providerData(p.id)) void loadKept(p.id);
  }, [active, started, enabled]);

  // The list to open on, once this profile's lists are known.
  useEffect(() => {
    if (list || !started || !orgLoaded || !loaded) return;
    setList(openingList(live.openTo, org, enabled.map((p) => p.id)));
  }, [list, started, orgLoaded, loaded, live.openTo, org, enabled]);

  const current: ListRef = list ?? { kind: 'all' };
  const choose = (ref: ListRef) => {
    setList(ref);
    setShowHidden(false);
    setQuery('');
    if (!sameList(useOrg.getState().doc.last, ref)) useOrg.getState().change((d) => ({ ...d, last: ref }));
  };

  const view = org.view ?? 'guide';
  const setView = (v: 'guide' | 'list') => useOrg.getState().change((d) => ({ ...d, view: v }));

  const nameOf = useCallback((c: Channel) => displayName(c.name, live.stripPrefixes, org.names[channelKey(c)]), [live.stripPrefixes, org.names]);

  const opts = useMemo<ListOptions>(() => ({ providers: enabled, hiddenChannels, hiddenCategories, showHidden }), [enabled, hiddenChannels, hiddenCategories, showHidden]);
  // Only what the open list depends on: starring a channel does not rebuild a category's list.
  const listDeps = current.kind === 'favorites' ? org.favorites : current.kind === 'recent' ? org.recents : current.kind === 'group' ? org.groups : null;
  const channels = useMemo(() => channelsOf(current, org, opts), [JSON.stringify(current), listDeps, opts, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const hiddenHere = useMemo(() => (showHidden ? 0 : channelsOf(current, org, { ...opts, showHidden: true }).length - channels.length), [channels, showHidden]); // eslint-disable-line react-hooks/exhaustive-deps

  // Search: channel names here, programme titles in the worker. Typed letters wait a moment.
  useEffect(() => {
    const t = window.setTimeout(() => setQ(query.trim()), 180);
    return () => window.clearTimeout(t);
  }, [query]);
  const channelHits = useMemo(() => (q ? searchChannels(q, opts, org.names, 200) : []), [q, opts, org.names, version]);
  useEffect(() => {
    if (!q || !active) return setHits([]);
    let alive = true;
    liveWorker
      .search(
        enabled.map((p) => p.id),
        q,
        Math.floor(Date.now() / 1000),
        PROGRAMME_HITS,
      )
      .then((h) => alive && setHits(h))
      .catch(() => alive && setHits([]));
    return () => {
      alive = false;
    };
  }, [q, active, enabled, version]);
  const searchRows = useMemo<ListRow[]>(() => {
    if (!q) return [];
    const rows: ListRow[] = [];
    if (channelHits.length) {
      rows.push({ kind: 'head', text: `Channels · ${channelHits.length >= 200 ? '200+' : channelHits.length}` });
      for (const c of channelHits) rows.push({ kind: 'channel', channel: c });
    }
    const progs: ListRow[] = [];
    for (const hit of hits) {
      const channel = findChannel(`${hit.pid}:${hit.id}`);
      if (!channel || (!showHidden && hiddenChannels.has(channelKey(channel)))) continue;
      progs.push({ kind: 'programme', hit, channel });
    }
    if (progs.length) rows.push({ kind: 'head', text: `Programmes · ${hits.length >= PROGRAMME_HITS ? `${progs.length}+` : progs.length}` }, ...progs);
    return rows;
  }, [q, channelHits, hits, showHidden, hiddenChannels]);
  const listRows = useMemo<ListRow[]>(() => channels.map((channel) => ({ kind: 'channel', channel })), [channels]);

  // Ctrl+F searches Live TV while it is in front.
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'f' || document.querySelector('.overlay')) return;
      e.preventDefault();
      searchBox.current?.focus();
      searchBox.current?.select();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);

  // The hours the grid covers, set when the screen opens and moved on only every few hours, so
  // the grid does not shift under the person while they look at it.
  const catchupAnywhere = useMemo(() => enabled.some((p) => providerData(p.id)?.list.some((c) => c.catchup)), [enabled, version]);
  const [anchor, setAnchor] = useState(() => Math.floor(Date.now() / 3_600_000) * 3600);
  useEffect(() => {
    if (now - anchor > 4 * 3600) setAnchor(Math.floor(now / 3600) * 3600);
  }, [now, anchor]);
  const gridFrom = anchor - (catchupAnywhere ? GRID_BACK_CATCHUP_H : GRID_BACK_H) * 3600;
  const gridTo = anchor + GRID_AHEAD_H * 3600;

  // ---------- Actions ----------

  const play = useCallback(
    (c: Channel, from?: Channel[]) => {
      if (!playChannel(c, from ?? channels)) toast.error(`${nameOf(c)} has no address ROVE can play.`);
    },
    [channels, nameOf],
  );
  const star = useCallback((c: Channel) => useOrg.getState().change((d) => toggleFavorite(d, channelKey(c))), []);
  const onProgramme = useCallback((channel: Channel, programme: ProgrammeTarget['programme']) => setSheet({ channel, programme }), []);

  const ask = (n: typeof naming) => setNaming(n);
  const newGroup = (withKey?: string) =>
    ask({
      title: 'New group',
      label: 'Name',
      initial: '',
      confirm: 'Create',
      done: (name) => {
        const id = newGroupId();
        useOrg.getState().change((d) => createGroup(d, name, id, withKey ? [withKey] : []));
        if (withKey) toast.success(`Added to ${name}`);
        else choose({ kind: 'group', id });
      },
    });

  const onMenu = useCallback(
    (e: React.MouseEvent, c: Channel) => {
      e.preventDefault();
      const key = channelKey(c);
      const doc = useOrg.getState().doc;
      const change = useOrg.getState().change;
      const fav = doc.favorites.includes(key);
      const hidden = doc.hiddenChannels.includes(key);
      const order = current.kind === 'favorites' ? doc.favorites : current.kind === 'group' ? doc.groups.find((g) => g.id === current.id)?.channels : null;
      const at = order ? order.indexOf(key) : -1;
      const items: Parameters<typeof openContextMenu>[1] = [
        { label: 'Watch', icon: <Tv size={16} />, onSelect: () => play(c) },
        { label: fav ? 'Remove from favourites' : 'Add to favourites', icon: <Star size={16} />, onSelect: () => star(c) },
      ];
      if (order && at >= 0) {
        const move = (to: number) => change((d) => (current.kind === 'favorites' ? moveFavorite(d, key, to) : moveInGroup(d, (current as { id: string }).id, key, to)));
        items.push({ label: 'Move up', onSelect: () => move(at - 1), disabled: at === 0 }, { label: 'Move down', onSelect: () => move(at + 1), disabled: at === order.length - 1 });
      }
      items.push('divider');
      for (const g of doc.groups) {
        const inIt = g.channels.includes(key);
        items.push({ label: inIt ? `Remove from ${g.name}` : `Add to ${g.name}`, icon: <Folder size={16} />, onSelect: () => change((d) => setInGroup(d, g.id, key, !inIt)) });
      }
      items.push({ label: 'New group with this channel…', icon: <FolderPlus size={16} />, onSelect: () => newGroup(key) });
      items.push('divider');
      items.push({
        label: 'Rename…',
        onSelect: () =>
          ask({
            title: `Rename ${nameOf(c)}`,
            label: 'Name',
            initial: doc.names[key] ?? c.name,
            confirm: 'Rename',
            allowEmpty: true,
            hint: `Left empty, the provider’s name is used: ${c.name}`,
            done: (name) => change((d) => renameChannel(d, key, name && name !== c.name ? name : undefined)),
          }),
      });
      if (doc.names[key]) items.push({ label: 'Use the provider’s name', onSelect: () => change((d) => renameChannel(d, key, undefined)) });
      items.push({
        label: hidden ? 'Show this channel again' : 'Hide this channel',
        icon: hidden ? <Eye size={16} /> : <EyeOff size={16} />,
        onSelect: () => {
          change((d) => setChannelHidden(d, key, !hidden));
          if (!hidden) toast.info(`${nameOf(c)} is hidden`, { label: 'Undo', run: () => useOrg.getState().change((d) => setChannelHidden(d, key, false)) });
        },
      });
      if (current.kind === 'recent') items.push({ label: 'Remove from recently watched', onSelect: () => change((d) => removeRecent(d, key)) });
      openContextMenu(e, items);
    },
    [current, play, star, nameOf], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const onCategoryMenu = (e: React.MouseEvent, pid: string, name: string) => {
    e.preventDefault();
    const hidden = hiddenCategories.has(categoryKey(pid, name));
    openContextMenu(e, [
      {
        label: hidden ? 'Show this category again' : 'Hide this category',
        icon: hidden ? <Eye size={16} /> : <EyeOff size={16} />,
        onSelect: () => {
          useOrg.getState().change((d) => setCategoryHidden(d, pid, name, !hidden));
          if (!hidden && current.kind === 'category' && current.pid === pid && current.name === name) choose({ kind: 'all', pid: enabled.length > 1 ? pid : undefined });
        },
      },
    ]);
  };

  const onGroupMenu = (e: React.MouseEvent, id: string, name: string) => {
    e.preventDefault();
    openContextMenu(e, [
      { label: 'Rename…', onSelect: () => ask({ title: `Rename ${name}`, label: 'Name', initial: name, confirm: 'Rename', done: (n) => useOrg.getState().change((d) => renameGroup(d, id, n)) }) },
      {
        label: 'Delete this group',
        danger: true,
        onSelect: () => {
          const before = useOrg.getState().doc.groups;
          useOrg.getState().change((d) => deleteGroup(d, id));
          if (current.kind === 'group' && current.id === id) choose({ kind: 'favorites' });
          toast.info(`${name} deleted`, { label: 'Undo', run: () => useOrg.getState().change((d) => ({ ...d, groups: before })) });
        },
      },
    ]);
  };

  const onReorder = current.kind === 'favorites' || current.kind === 'group' ? (key: string, to: number) => useOrg.getState().change((d) => (current.kind === 'favorites' ? moveFavorite(d, key, to) : moveInGroup(d, (current as { id: string }).id, key, to))) : undefined;

  // ---------- What the screen says ----------

  const busyLine = enabled.map((p) => (busy[p.id] ? `${p.name}: ${busy[p.id]}` : null)).find(Boolean);
  const failing = enabled.find((p) => p.channelsError && !busy[p.id]);
  const guideFailing = enabled.find((p) => p.guideError && !busy[p.id]);
  const anyChannels = enabled.some((p) => (providerData(p.id)?.list.length ?? 0) > 0);
  const waitingFirst = enabled.some((p) => !providerData(p.id) && (isReading(p.id) || !p.channelsAt));

  if (!loaded || !started) return <div className="live" />;

  if (loadFailed)
    return (
      <div className="live live--single">
        <Empty icon={<Tv size={34} />} title="Your TV providers could not be read">
          ROVE left them as they are on disk. Close ROVE and open it again; if this stays, see Settings → Data → Logs.
        </Empty>
      </div>
    );

  if (!providers.length)
    return (
      <div className="live live--single">
        <div className="live__intro">
          <Tv size={40} className="live__intro-icon" />
          <h1 className="page-title">Live TV</h1>
          <p>Watch the channels of a TV service you subscribe to, with its guide. ROVE does not come with channels: add the playlist address or the Xtream sign-in your provider gave you.</p>
          <ul>
            <li>An M3U playlist address, with the XMLTV guide it names or one you add.</li>
            <li>An Xtream Codes sign-in: server, username and password.</li>
          </ul>
          <p className="live__intro-note">Addresses and passwords are stored encrypted for your Windows account.</p>
          <Button variant="primary" icon={<Plus size={17} />} onClick={() => setAdding(true)} data-autofocus>
            Add a provider
          </Button>
        </div>
        <ProviderDialog open={adding} onClose={() => setAdding(false)} />
      </div>
    );

  const searching = q.length > 0;
  const heading = searching ? `Results for “${q}”` : listLabel(current, org, enabled);
  const count = searching ? null : channels.length;

  return (
    <div className="live">
      <nav className="live__side" aria-label="Channel lists">
        <h1 className="page-title live__title">Live TV</h1>
        {org.recents.length > 0 && <SideItem icon={<History size={17} />} label="Recently watched" count={org.recents.length} on={!searching && current.kind === 'recent'} onClick={() => choose({ kind: 'recent' })} />}
        <SideItem icon={<Star size={17} />} label="Favourites" count={org.favorites.length} on={!searching && current.kind === 'favorites'} onClick={() => choose({ kind: 'favorites' })} />
        <SideItem icon={<ListVideo size={17} />} label="All channels" count={enabled.reduce((n, p) => n + (providerData(p.id)?.list.length ?? 0), 0)} on={!searching && current.kind === 'all' && !current.pid} onClick={() => choose({ kind: 'all' })} />

        <div className="live__side-head">
          <span className="live__side-head-text">My groups</span>
          <button type="button" className="live__side-add" aria-label="New group" title="New group" onClick={() => newGroup()}>
            <Plus size={15} />
          </button>
        </div>
        {org.groups.length === 0 && <p className="live__side-note">Right-click a channel to put it in a group of your own.</p>}
        {org.groups.map((g) => (
          <SideItem key={g.id} icon={<Folder size={17} />} label={g.name} count={g.channels.length} on={!searching && current.kind === 'group' && current.id === g.id} onClick={() => choose({ kind: 'group', id: g.id })} onContextMenu={(e) => onGroupMenu(e, g.id, g.name)} />
        ))}

        {enabled.map((p) => {
          const d = providerData(p.id);
          const cats = d?.categories ?? [];
          const visible = cats.filter((c) => !hiddenCategories.has(categoryKey(p.id, c.name)));
          const hidden = cats.length - visible.length;
          const expanded = openHidden.has(p.id);
          return (
            <div key={p.id} className="live__provider">
              <div className="live__side-head">
                <span className="live__side-head-text" title={p.name}>
                  {p.name}
                </span>
                <Menu
                  trigger={(t) => (
                    <button type="button" ref={t.ref} className="live__side-add" aria-label={`${p.name}: more`} aria-expanded={t['aria-expanded']} onClick={t.onClick}>
                      <MoreHorizontal size={15} />
                    </button>
                  )}
                  items={[
                    { label: 'Read the channels again', icon: <RefreshCw size={16} />, onSelect: () => void refreshChannels(p.id).catch((e) => toast.error(`${p.name}: ${failureText(e)}`)) },
                    { label: 'Read the guide again', icon: <CalendarClock size={16} />, onSelect: () => void refreshGuide(p.id, true).catch((e) => toast.error(`${p.name}: ${failureText(e)}`)) },
                    { label: 'Change this provider…', onSelect: () => setEditing(p) },
                    { label: 'Live TV settings', icon: <SettingsIcon size={16} />, onSelect: () => goTab({ name: 'settings', section: 'livetv' }) },
                  ]}
                />
              </div>
              {enabled.length > 1 && <SideItem quiet label="All channels" count={d?.list.length ?? 0} on={!searching && current.kind === 'all' && current.pid === p.id} onClick={() => choose({ kind: 'all', pid: p.id })} />}
              {(expanded ? cats : visible).map((c) => {
                const isHidden = hiddenCategories.has(categoryKey(p.id, c.name));
                return (
                  <SideItem
                    key={c.name || '\u0000'}
                    label={c.name || 'Other channels'}
                    count={c.count}
                    hidden={isHidden}
                    on={!searching && current.kind === 'category' && current.pid === p.id && current.name === c.name}
                    onClick={() => choose({ kind: 'category', pid: p.id, name: c.name })}
                    onContextMenu={(e) => onCategoryMenu(e, p.id, c.name)}
                  />
                );
              })}
              {hidden > 0 && (
                <button type="button" className="live__cat live__cat--quiet" onClick={() => setOpenHidden((s) => (s.has(p.id) ? new Set([...s].filter((x) => x !== p.id)) : new Set(s).add(p.id)))}>
                  {expanded ? <EyeOff size={15} /> : <Eye size={15} />}
                  <span className="live__cat-name">{expanded ? 'Leave hidden categories out' : `Show ${hidden} hidden`}</span>
                </button>
              )}
              {!d && <p className="live__side-note">{busy[p.id] ?? (p.channelsError ? 'The channels could not be read.' : 'Reading channels…')}</p>}
            </div>
          );
        })}
        {providers.length > enabled.length && (
          <p className="live__side-note">
            {providers.length - enabled.length} provider{providers.length - enabled.length === 1 ? ' is' : 's are'} switched off in{' '}
            <button type="button" className="live__link" onClick={() => goTab({ name: 'settings', section: 'livetv' })}>
              Settings
            </button>
            .
          </p>
        )}
        <button type="button" className="live__cat live__cat--quiet live__add" onClick={() => setAdding(true)}>
          <Plus size={15} />
          <span className="live__cat-name">Add a provider</span>
        </button>
      </nav>

      <section className="live__main" aria-label={heading}>
        <div className="live__bar">
          <h2 className="live__heading">{heading}</h2>
          {count !== null && <span className="live__count">{count.toLocaleString()}</span>}
          <span className="live__grow" />
          <label className="live__search" role="search">
            <Search size={15} className="live__search-icon" aria-hidden />
            <input ref={searchBox} type="text" value={query} placeholder="Channels and programmes" aria-label="Search channels and programmes" spellCheck={false} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && query && (e.preventDefault(), setQuery(''))} />
            {query && (
              <button type="button" className="live__search-clear" aria-label="Clear the search" onClick={() => (setQuery(''), searchBox.current?.focus())}>
                <X size={14} />
              </button>
            )}
          </label>
          {!searching && view === 'guide' && (
            <Button variant="ghost" size="sm" icon={<Clock size={15} />} onClick={() => setJump((j) => j + 1)} title="Back to now">
              Now
            </Button>
          )}
          {!searching && <Segmented label="Show as" value={view} onChange={setView} options={[{ value: 'guide', label: 'Guide' }, { value: 'list', label: 'List' }]} />}
          <button type="button" className="icon-btn live__settings" aria-label="Live TV settings" title="Live TV settings" onClick={() => goTab({ name: 'settings', section: 'livetv' })}>
            <SettingsIcon size={19} />
          </button>
        </div>

        <div className="live__status" role="status">
          {busyLine ? (
            <span>{busyLine}</span>
          ) : failing ? (
            <span className="live__status--error">
              {failing.name}: {failing.channelsError}{' '}
              <button type="button" onClick={() => void refreshChannels(failing.id).catch(() => undefined)}>
                Try again
              </button>
            </span>
          ) : guideFailing ? (
            <span className="live__status--error">
              {guideFailing.name}: the guide could not be read. {guideFailing.guideError}{' '}
              <button type="button" onClick={() => void refreshGuide(guideFailing.id, true).catch(() => undefined)}>
                Try again
              </button>
            </span>
          ) : null}
          {!searching && (hiddenHere > 0 || showHidden) && (
            <button type="button" onClick={() => setShowHidden((v) => !v)}>
              {showHidden ? 'Leave hidden channels out' : `Show ${hiddenHere} hidden`}
            </button>
          )}
        </div>

        <div className="live__body">
          {searching ? (
            searchRows.length ? (
              <ChannelList rows={searchRows} nameOf={nameOf} playingKey={playingKey} favorites={favorites} dimmed={showHidden ? hiddenChannels : undefined} now={now} active={active} onPlay={(c) => play(c, channelHits)} onMenu={onMenu} onStar={star} onProgramme={onProgramme} />
            ) : (
              <div className="live__empty">
                <Empty icon={<Search size={30} />} title={`Nothing called “${q}”`}>
                  Search looks through channel names, and through programme titles where there is a guide.
                </Empty>
              </div>
            )
          ) : channels.length ? (
            view === 'guide' ? (
              <GuideGrid channels={channels} nameOf={nameOf} playingKey={playingKey} favorites={favorites} dimmed={showHidden ? hiddenChannels : undefined} now={now} active={active} from={gridFrom} to={gridTo} jump={jump} onPlay={play} onMenu={onMenu} onStar={star} onProgramme={onProgramme} />
            ) : (
              <ChannelList rows={listRows} nameOf={nameOf} playingKey={playingKey} favorites={favorites} dimmed={showHidden ? hiddenChannels : undefined} now={now} active={active} onPlay={play} onMenu={onMenu} onStar={star} onProgramme={onProgramme} onReorder={onReorder} />
            )
          ) : (
            <div className="live__empty">
              <EmptyList current={current} anyChannels={anyChannels} waiting={waitingFirst} hidden={hiddenHere} enabled={enabled.length} />
            </div>
          )}
        </div>
      </section>

      <ProgrammeSheet
        target={sheet}
        name={sheet ? nameOf(sheet.channel) : ''}
        starred={sheet ? favorites.has(channelKey(sheet.channel)) : false}
        onClose={() => setSheet(null)}
        onWatch={(c) => {
          setSheet(null);
          play(c);
        }}
        onCatchUp={(c, p) => {
          setSheet(null);
          if (!playCatchup(c, p, channels)) toast.error('That programme can no longer be played.');
        }}
        onStar={star}
      />
      <ProviderDialog open={adding || !!editing} edit={editing} onClose={() => (setAdding(false), setEditing(undefined))} />
      <NameDialog
        open={!!naming}
        title={naming?.title ?? ''}
        label={naming?.label ?? ''}
        initial={naming?.initial ?? ''}
        confirm={naming?.confirm ?? 'OK'}
        hint={naming?.hint}
        allowEmpty={naming?.allowEmpty}
        onSubmit={(v) => naming?.done(v)}
        onClose={() => setNaming(null)}
      />
    </div>
  );
}

function SideItem({ icon, label, count, on, hidden, quiet, onClick, onContextMenu }: { icon?: React.ReactNode; label: string; count?: number; on: boolean; hidden?: boolean; quiet?: boolean; onClick: () => void; onContextMenu?: (e: React.MouseEvent) => void }) {
  return (
    <button type="button" className={`live__cat${on ? ' is-on' : ''}${hidden ? ' is-hidden' : ''}${quiet ? ' live__cat--quiet' : ''}`} aria-current={on ? 'true' : undefined} onClick={onClick} onContextMenu={onContextMenu} title={label}>
      {icon}
      <span className="live__cat-name">{label}</span>
      {count !== undefined && <span className="live__cat-count">{count.toLocaleString()}</span>}
    </button>
  );
}

function EmptyList({ current, anyChannels, waiting, hidden, enabled }: { current: ListRef; anyChannels: boolean; waiting: boolean; hidden: number; enabled: number }) {
  if (!enabled) return <Empty icon={<Tv size={30} />} title="Every provider is switched off">Switch one on in Settings → Live TV.</Empty>;
  if (!anyChannels && waiting) return <Empty icon={<LayoutList size={30} />} title="Reading your channels…">The first read of a large list can take a minute. Next time Live TV opens at once.</Empty>;
  if (hidden > 0) return <Empty icon={<EyeOff size={30} />} title="Every channel here is hidden">Use “Show {hidden} hidden” above to see them.</Empty>;
  switch (current.kind) {
    case 'recent':
      return <Empty icon={<History size={30} />} title="Nothing watched yet">Channels you watch are listed here, latest first.</Empty>;
    case 'favorites':
      return <Empty icon={<Star size={30} />} title="No favourites yet">Star a channel to keep it here. Drag favourites into the order you like.</Empty>;
    case 'group':
      return <Empty icon={<Folder size={30} />} title="This group is empty">Right-click a channel anywhere in Live TV and choose this group.</Empty>;
    default:
      return <Empty icon={<Tv size={30} />} title="No channels here">{anyChannels ? 'This list has no channels.' : 'The provider sent no channels. Check its address in Settings → Live TV.'}</Empty>;
  }
}
