// Sharing a setup (lib/share.ts): the window where the sender ticks what goes, down to the single
// addon, collection, key and server, and sends it as a code or saves it as a file; and the window
// that takes a code or a file, shows what is inside, lets the person tick what to take and whether
// to add it or replace their own with it (lib/shareApply.ts), and asks before anything on this PC
// goes. Settings → Data opens both; first-run setup opens the second.

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Copy, FileDown, FileUp } from 'lucide-react';
import {
  createShare,
  describeThisPc,
  fetchShare,
  KEY_NAMES,
  MAX_SETUP_BYTES,
  readShareFile,
  saveShareFile,
  SETTINGS_GROUPS,
  SHARE_HOSTS,
  SHARE_PARTS,
  ShareError,
  shareMessage,
  stopSharing,
  type CreatedShare,
  type FetchedShare,
  type KeyName,
  type ProfileContents,
  type SettingsGroup,
  type ShareChoice,
  type ShareContents,
  type ShareItem,
  type SharePart,
} from '../../lib/share';
import { applyShare, noteText, planShare, readThisPc, type ApplyMode, type ShareReport, type TakeChoice, type ThisPc } from '../../lib/shareApply';
import { CODE_LENGTH, groupCode, ShareCodeError, tidyCode } from '../../lib/shareCode';
import { closeOffer, postOffer, readShortCode, SendCodeError, sendDone, sendWithCode, SHORT_CODE_LENGTH, showShortCode, THIS_DEVICE, waitForAnswer, type DoneResult, type Offer, type SendOutcome, type SendProgress } from '../../lib/setupCode';
import { Button, Dialog, Segmented, Select, Switch } from '../../ui/controls';
import { toast } from '../../ui/toast';
import { count } from './format';

const [MAIN_HOST, SPARE_HOST] = SHARE_HOSTS;

/** "Wednesday 2 December at 18:24": a code's last moment, said in full. */
const until = (ms: number) => `${new Date(ms).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })} at ${new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;

const listed = (names: string[]) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
/** A list of names that stays about a line long: "A, B, C and 3 more". */
const some = (names: string[], most = 4) => (names.length <= most ? listed(names) : `${names.slice(0, most - 1).join(', ')} and ${names.length - most + 1} more`);
/** "18 collections and 2 lists", without the half there is none of. */
const collectionsAndLists = (collections: number, lists: number) => [collections ? count(collections, 'collection') : '', lists ? count(lists, 'list') : ''].filter(Boolean).join(' and ') || 'no collections or lists';
const isAre = (n: number) => (n === 1 ? 'is' : 'are');
const owned = (name: string) => `${name}’s`;
const unique = <T,>(list: T[]) => [...new Set(list)];

const PART_NAMES: Record<SharePart, string> = { addons: 'addons', collections: 'collections and lists', home: 'Home layout', settings: 'settings', profiles: 'profiles', keys: 'API keys', servers: 'media servers' };
const GROUP_NAMES: Record<SettingsGroup, string> = { playback: 'Playback and audio', subtitles: 'Subtitles and languages', sources: 'Sources, auto-play and server options', appearance: 'Appearance and Home options' };
const NEVER_SHARED = 'Tracker sign-ins, watch history, recent searches, profile PINs, track choices per show and the external player';

/**
 * Moves the keyboard to where a window's new contents begin whenever the window swaps what it
 * shows: the control marked `data-step-focus`, else the first tick. Without it the keyboard
 * stays on a button that is gone, and Tab starts from the page behind the window.
 */
function useStepFocus(step: string, open: boolean) {
  useEffect(() => {
    if (!open) return;
    const marked = document.querySelectorAll<HTMLElement>('.dialog [data-step-focus], .dialog .share-choices button:not(:disabled)');
    const dialogs = document.querySelectorAll('.dialog');
    const top = dialogs[dialogs.length - 1];
    [...marked].find((el) => top?.contains(el))?.focus();
  }, [step, open]);
}

/** Enter on a tick is the window's main button; Space ticks. */
const enterRuns = (run?: () => void) => (e: React.KeyboardEvent) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  run?.();
};

/**
 * One thing that can be ticked: the tick and its name, what it holds in a few plain words, and
 * under that anything the person should know before ticking it. `off` says why it cannot be
 * ticked, in place of what it holds.
 */
function Choice({ title, holds, checked, onChange, off, onEnter, children }: { title: string; holds: React.ReactNode; checked: boolean; onChange: (v: boolean) => void; off?: string | null; onEnter?: () => void; children?: React.ReactNode }) {
  const notes = useId();
  const on = checked && !off;
  return (
    <div className="share-choice">
      <button type="button" role="checkbox" aria-checked={on} aria-describedby={children ? notes : undefined} disabled={!!off} className="share-choice__pick" onClick={() => onChange(!checked)} onKeyDown={enterRuns(onEnter)}>
        <span className="share-choice__tick" aria-hidden>
          {on && <Check size={14} strokeWidth={3} />}
        </span>
        <span className="share-choice__title">{title}</span>
        <span className="share-choice__holds">{off || holds}</span>
      </button>
      {children && (
        <div id={notes} className="share-choice__notes">
          {children}
        </div>
      )}
    </div>
  );
}

interface Tick {
  id: string;
  name: string;
  /** A few words after the name: "open now", "without the sign-in". */
  tag?: string | null;
}

/** A handful of things under a choice, each with a tick of its own, side by side. */
function SubTicks({ items, ticked, onChange, label, onEnter }: { items: Tick[]; ticked: string[]; onChange: (ids: string[]) => void; label: string; onEnter?: () => void }) {
  return (
    <div className="share-subs" role="group" aria-label={label}>
      {items.map((it) => {
        const on = ticked.includes(it.id);
        return (
          // Kept in the order they are listed in, whichever was ticked first.
          <button key={it.id} type="button" role="checkbox" aria-checked={on} className="share-sub" onClick={() => onChange(items.map((x) => x.id).filter((id) => (id === it.id ? !on : ticked.includes(id))))} onKeyDown={enterRuns(onEnter)}>
            <span className="share-choice__tick" aria-hidden>
              {on && <Check size={12} strokeWidth={3} />}
            </span>
            {it.name}
            {it.tag && <span className="share-sub__tag">{it.tag}</span>}
          </button>
        );
      })}
    </div>
  );
}

/**
 * The single things of a choice, folded away under it: a line that says how many are ticked and
 * opens the list, where each has a tick, with "Select all" and "Deselect all" above them.
 * `off` is the ones that are not ticked.
 */
function Picker({ items, off, onChange, label, onEnter }: { items: { key: string; title: string; detail?: string }[]; off: string[]; onChange: (off: string[]) => void; label: string; onEnter?: () => void }) {
  const [open, setOpen] = useState(false);
  const list = useId();
  const on = items.filter((i) => !off.includes(i.key)).length;
  return (
    <div className="share-picker">
      <button type="button" className="share-picker__toggle" aria-expanded={open} aria-controls={list} onClick={() => setOpen(!open)}>
        <ChevronDown size={15} className="share-picker__chevron" />
        Choose which
        <span className="share-picker__count">
          {on} of {items.length}
        </span>
      </button>
      {open && (
        <div id={list}>
          <div className="share-picker__all">
            <button type="button" className="s-link" disabled={on === items.length} onClick={() => onChange([])}>
              Select all
            </button>
            <button type="button" className="s-link" disabled={on === 0} onClick={() => onChange(items.map((i) => i.key))}>
              Deselect all
            </button>
          </div>
          <ul className="pick-list share-picker__list" aria-label={label}>
            {items.map((i) => {
              const ticked = !off.includes(i.key);
              return (
                <li key={i.key}>
                  <button type="button" role="checkbox" aria-checked={ticked} className={`pick-row ${ticked ? 'is-on' : ''}`} onClick={() => onChange(ticked ? [...off, i.key] : off.filter((k) => k !== i.key))} onKeyDown={enterRuns(onEnter)}>
                    <span className="pick-row__tick" aria-hidden>
                      {ticked && <Check size={14} strokeWidth={3} />}
                    </span>
                    <span className="pick-row__text">
                      <span className="pick-row__title">{i.title}</span>
                      {i.detail && <span className="pick-row__detail">{i.detail}</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

/** The code in its groups of five. It can be selected, and breaks between groups only. */
function CodeText({ code }: { code: string }) {
  const groups = code.split('-');
  return (
    <p className="share-code" aria-label="Your code">
      {groups.map((g, i) => (
        <span key={i}>
          {g}
          {i < groups.length - 1 && '-'}
          <wbr />
        </span>
      ))}
    </p>
  );
}

/** The keys of a setup by name, with the tracker sign-ins a setup from ROVE 0.3.1 or a backup can still hold. */
function keyNames(c: ShareContents, profiles: ProfileContents[]): string[] {
  return [...c.keys.map((k) => k.label), ...profiles.filter((p) => p.signIn).map((p) => `${owned(p.name)} ${p.signIn} sign-in`)];
}

const serverName = (s: ShareContents['servers'][number]) => (s.signedIn ? s.label : `${s.label}, without the sign-in`);

/** What went into a code or a file, as plain rows. */
function Contents({ contents }: { contents: ShareContents }) {
  const has = (p: SharePart) => contents.parts.includes(p);
  const asProfiles = has('profiles');
  const rows: [string, string][] = [];
  if (has('addons')) rows.push(['Addons', `${contents.addons.length}: ${some(contents.addons.map((a) => a.name))}`]);
  const whose = (text: (p: ProfileContents) => string | null) =>
    contents.profiles
      .map((p) => [p, text(p)] as const)
      .filter(([, t]) => t)
      .map(([p, t]) => (contents.profiles.length > 1 ? `${p.name}: ${t}` : t))
      .join('. ');
  if (has('collections')) rows.push(['Collections and lists', whose((p) => (p.collections + p.lists ? collectionsAndLists(p.collections, p.lists) : null))]);
  if (has('home')) rows.push(['Home layout', contents.profiles.length > 1 ? listed(contents.profiles.filter((p) => p.homeRows !== null).map((p) => owned(p.name))) : 'Included']);
  if (has('settings')) rows.push(['Settings', whose((p) => (p.settings.length ? listed(p.settings.map((g) => GROUP_NAMES[g].toLowerCase())) : null))]);
  if (contents.profiles.length) rows.push([asProfiles ? (contents.profiles.length === 1 ? 'Profile' : 'Profiles') : 'From', asProfiles ? listed(contents.profiles.map((p) => p.name)) : `${contents.profiles[0].name}, without the profile itself`]);
  rows.push(['API keys', has('keys') ? listed(keyNames(contents, contents.profiles)) : 'Not included']);
  if (has('servers')) rows.push(['Media servers', listed(contents.servers.map(serverName))]);
  return (
    <dl className="share-facts">
      {rows.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** What is ticked in the window that shares. For the long lists it is what is NOT ticked, so everything starts ticked. */
interface Ticks {
  addons: boolean;
  addonsOff: string[];
  collections: boolean;
  collectionsOff: string[];
  home: boolean;
  settings: SettingsGroup[];
  profiles: string[];
  keys: KeyName[];
  servers: string[];
  serverSignIns: boolean;
}

/** What a friend needs to get the same Home. Settings, profiles, keys and servers are for the sender to add. */
const STARTING_TICKS: Ticks = { addons: true, addonsOff: [], collections: true, collectionsOff: [], home: true, settings: [], profiles: [], keys: [], servers: [], serverSignIns: false };

export function CreateCodeDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  // What this PC has to share, in names and counts. The ticks start the same way every time the
  // window opens: nothing about an earlier choice is remembered.
  const [pc, setPc] = useState<ShareContents | null>(null);
  const [ticks, setTicks] = useState<Ticks>(STARTING_TICKS);
  const [made, setMade] = useState<CreatedShare | null>(null);
  const [byCode, setByCode] = useState(false);
  const [busy, setBusy] = useState<'making' | 'saving' | 'stopping' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  useStepFocus(made ? 'made' : byCode ? 'send' : pc ? 'choose' : 'reading', open);

  useEffect(() => {
    if (!open) {
      abort.current?.abort();
      setPc(null);
      setTicks(STARTING_TICKS);
      setMade(null);
      setByCode(false);
      setBusy(null);
      setError(null);
      return;
    }
    let alive = true;
    describeThisPc().then(
      (found) => alive && setPc(found),
      () => alive && setError('What is saved on this PC could not be read, so there is nothing to tick. Close this window and try again, or restart ROVE.'),
    );
    return () => {
      alive = false;
    };
  }, [open]);

  // The profile that is open, and the profiles whose things the ticks are about.
  const openProfile = pc?.profiles.find((p) => p.id === pc.from) ?? pc?.profiles[0];
  const covered = useMemo(() => (pc && ticks.profiles.length ? pc.profiles.filter((p) => ticks.profiles.includes(p.id)) : openProfile ? [openProfile] : []), [pc, ticks.profiles, openProfile]);
  // Their collections and lists, each once: two profiles with the same collection tick it together.
  const items = useMemo(() => {
    const seen = new Map<string, ShareItem>();
    for (const p of covered) for (const i of p.items) if (!seen.has(i.key)) seen.set(i.key, i);
    return [...seen.values()];
  }, [covered]);

  const addonsOn = pc ? pc.addons.filter((a) => ticks.addons && !ticks.addonsOff.includes(a.id)) : [];
  const itemsOn = items.filter((i) => ticks.collections && !ticks.collectionsOff.includes(i.key));
  const groupsHere = SETTINGS_GROUPS.filter((g) => covered.some((p) => p.settings.includes(g)));
  const groupsOn = ticks.settings.filter((g) => groupsHere.includes(g));
  const keysOn = pc ? pc.keys.filter((k) => ticks.keys.includes(k.name)) : [];
  const serversOn = pc ? pc.servers.filter((s) => ticks.servers.includes(s.id)) : [];
  const hasLayout = covered.some((p) => p.homeRows !== null);
  const from = covered.length === 1 ? covered[0].name : 'the ticked profiles';
  const several = (pc?.profiles.length ?? 0) > 1;
  const fromOne = several && covered.length === 1 ? `, from ${covered[0].name}` : '';
  // With a key or a server sign-in in it, a code is kept for a day.
  const withSecrets = keysOn.length > 0 || (serversOn.length > 0 && ticks.serverSignIns);
  const anything = addonsOn.length > 0 || itemsOn.length > 0 || (ticks.home && hasLayout) || groupsOn.length > 0 || ticks.profiles.length > 0 || keysOn.length > 0 || serversOn.length > 0;
  const choice: ShareChoice = {
    addons: pc && addonsOn.length === pc.addons.length ? 'all' : addonsOn.map((a) => a.id),
    collections: itemsOn.length === items.length && itemsOn.length > 0 ? 'all' : itemsOn.map((i) => i.key),
    home: ticks.home && hasLayout,
    settings: groupsOn,
    profiles: ticks.profiles,
    keys: keysOn.map((k) => k.name),
    servers: serversOn.map((s) => s.id),
    serverSignIns: ticks.serverSignIns && serversOn.length > 0,
  };
  const tick = (patch: Partial<Ticks>) => {
    setTicks((t) => ({ ...t, ...patch }));
    setError(null);
  };

  const make = async () => {
    if (busy || !pc || !anything) return;
    const control = new AbortController();
    abort.current = control;
    setBusy('making');
    setError(null);
    try {
      const share = await createShare(choice, control.signal);
      if (!control.signal.aborted) setMade(share);
    } catch (e) {
      if (!control.signal.aborted) setError(shareMessage(e));
    } finally {
      if (!control.signal.aborted) setBusy(null);
    }
  };

  const save = async () => {
    if (busy || !pc || !anything) return;
    setBusy('saving');
    setError(null);
    try {
      const { saved } = await saveShareFile(choice);
      if (saved) {
        toast.success('Setup saved. A friend opens the file in ROVE under Settings → Data → Use a code → From a file.');
        onClose();
      }
    } catch (e) {
      setError(e instanceof ShareError ? e.message : 'The file could not be saved.');
    } finally {
      setBusy(null);
    }
  };

  const stop = async () => {
    if (!made) return;
    setBusy('stopping');
    setError(null);
    try {
      await stopSharing(made);
      toast.success('The copy was deleted. That code no longer works.');
      onClose();
    } catch (e) {
      setError(shareMessage(e));
      setBusy(null);
    }
  };

  if (byCode) return <SendByCode open={open} choice={choice} onBack={() => setByCode(false)} onClose={onClose} />;

  if (made) {
    const secrets = made.contents.parts.includes('keys') || made.contents.servers.some((s) => s.signedIn);
    return (
      <Dialog
        open={open}
        onClose={() => !busy && onClose()}
        title="Your code"
        width={560}
        footer={
          <>
            <Button variant="primary" disabled={!!busy} onClick={onClose}>
              Done
            </Button>
            {made.deleteToken && (
              <Button variant="ghost" busy={busy === 'stopping'} onClick={() => void stop()}>
                Stop sharing
              </Button>
            )}
          </>
        }
      >
        <CodeText code={made.code} />
        <div className="share-actions">
          <Button variant="secondary" icon={<Copy size={16} />} data-step-focus onClick={() => void navigator.clipboard?.writeText(made.code).then(() => toast.success('Code copied'))}>
            Copy code
          </Button>
        </div>
        <p className="dialog__text">
          Give this code to the person you are sharing with. They enter it in ROVE under Settings → Data → Use a code, or on the first screen of a new install, and tick what to take from it.
        </p>
        <p className="dialog__text">
          The encrypted copy is kept at {made.host.name} until {until(made.expiresAt)}, then deleted, and the code stops working. Only someone with the code can read it
          {secrets ? ', and whoever has it gets the keys and sign-ins in it until then: give it only to someone you trust.' : '.'}
        </p>
        <Contents contents={made.contents} />
        {made.deleteToken && <p className="share-small">Stop sharing deletes the copy now. It can only be done from this window, so close it once you are sure.</p>}
        {error && <p className="field__error">{error}</p>}
      </Dialog>
    );
  }

  // What the ticked collections and lists are read from that does not go with them.
  const sharedAddons = new Set(addonsOn.map((a) => a.id));
  const sharedServers = new Set(serversOn.map((s) => s.id));
  const needAddon = itemsOn.filter((i) => i.reads.addons.some((id) => !sharedAddons.has(id)));
  const missingAddons = unique(needAddon.flatMap((i) => i.reads.addons.filter((id) => !sharedAddons.has(id)))).map((id) => pc?.addons.find((a) => a.id === id)?.name ?? id);
  const needServer = itemsOn.filter((i) => i.reads.servers.some((id) => !sharedServers.has(id)));
  const needMdblist = itemsOn.filter((i) => i.reads.mdblist);
  const ownLists = itemsOn.filter((i) => i.reads.own);
  const enter = () => void make();

  return (
    <Dialog
      open={open}
      onClose={() => !busy && onClose()}
      title="Share your setup"
      width={620}
      footer={
        <>
          <Button variant="ghost" disabled={!!busy} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="secondary" icon={<FileDown size={16} />} busy={busy === 'saving'} disabled={!pc || !anything || busy === 'making'} onClick={() => void save()}>
            Save as a file…
          </Button>
          <Button variant="secondary" disabled={!pc || !anything || !!busy} onClick={() => setByCode(true)}>
            Send with a code
          </Button>
          <Button variant="primary" busy={busy === 'making'} disabled={!pc || !anything || busy === 'saving'} onClick={() => void make()}>
            Create code
          </Button>
          {pc && !anything && <span className="dialog__count">Tick at least one thing to share.</span>}
        </>
      }
    >
      <p className="dialog__text">Tick what a friend should get. Nothing leaves this PC until you choose one of the buttons below.</p>
      {pc && (
        <>
          <div className="share-choices" role="group" aria-label="What to share">
            <Choice
              title="Addons"
              holds={ticks.addons ? `${addonsOn.length} of ${count(pc.addons.length, 'addon')}${addonsOn.length ? `: ${some(addonsOn.map((a) => a.name))}` : ''}` : `${count(pc.addons.length, 'addon')}: ${some(pc.addons.map((a) => a.name))}`}
              checked={ticks.addons}
              onChange={(v) => tick({ addons: v })}
              off={pc.addons.length ? null : 'No addons are installed.'}
              onEnter={enter}
            >
              {ticks.addons && pc.addons.length > 1 && <Picker label="Which addons" items={pc.addons.map((a) => ({ key: a.id, title: a.name }))} off={ticks.addonsOff} onChange={(off) => tick({ addonsOff: off })} onEnter={enter} />}
              {addonsOn.length > 0 && <p>Links are shared as they are. A link can carry that addon’s configuration, keys included, whether or not API keys are ticked below.</p>}
            </Choice>
            <Choice
              title="Collections and lists"
              holds={`${ticks.collections ? `${itemsOn.length} of ${items.length}: ` : ''}${collectionsAndLists((ticks.collections ? itemsOn : items).filter((i) => i.key.startsWith('collection_')).length, (ticks.collections ? itemsOn : items).filter((i) => i.key.startsWith('list_')).length)}${fromOne}`}
              checked={ticks.collections}
              onChange={(v) => tick({ collections: v })}
              off={items.length ? null : `There are no collections or lists in ${from}.`}
              onEnter={enter}
            >
              {ticks.collections && items.length > 1 && <Picker label="Which collections and lists" items={items} off={ticks.collectionsOff} onChange={(off) => tick({ collectionsOff: off })} onEnter={enter} />}
              {needAddon.length > 0 && (
                <p>
                  {needAddon.length} of them {needAddon.length === 1 ? 'uses' : 'use'} catalogs from {some(missingAddons)}, which {missingAddons.length === 1 ? 'is' : 'are'} not ticked. A friend who does not have {missingAddons.length === 1 ? 'that addon' : 'those addons'} is told so, and sees
                  nothing from {missingAddons.length === 1 ? 'it' : 'them'}.
                </p>
              )}
              {ownLists.length > 0 && (
                <p>
                  {ownLists.length} of them {isAre(ownLists.length)} your own watchlist or lists. A friend sees their own there, not yours.
                </p>
              )}
              {needMdblist.length > 0 && !keysOn.some((k) => k.name === 'mdblist') && (
                <p>
                  {needMdblist.length} of them {isAre(needMdblist.length)} read from MDBList, which needs an MDBList key on the friend’s PC.
                </p>
              )}
              {needServer.length > 0 && (
                <p>
                  {needServer.length} of them {needServer.length === 1 ? 'comes' : 'come'} from a media server that is not ticked, and {needServer.length === 1 ? 'shows' : 'show'} only where that server is connected.
                </p>
              )}
            </Choice>
            <Choice title="Home layout" holds={`Which rows show, in what order and under what names${fromOne}`} checked={ticks.home} onChange={(v) => tick({ home: v })} off={hasLayout ? null : `Home has not been laid out in ${from} yet.`} onEnter={enter}>
              {ticks.home && hasLayout && <p>It carries the rows of what is ticked here, and ROVE’s own rows such as Continue Watching. A row of something that is not ticked is left out.</p>}
            </Choice>
            <Choice
              title="Settings"
              holds={groupsOn.length ? `${listed(groupsOn.map((g) => GROUP_NAMES[g]))}${fromOne}` : `Playback, subtitles, sources and appearance, each by itself${fromOne}`}
              checked={groupsOn.length > 0}
              onChange={(v) => tick({ settings: v ? groupsHere : [] })}
              off={groupsHere.length ? null : `Nothing has been changed from the defaults in ${from}.`}
              onEnter={enter}
            >
              {groupsOn.length > 0 && <SubTicks label="Which settings" items={groupsHere.map((g) => ({ id: g, name: GROUP_NAMES[g] }))} ticked={groupsOn} onChange={(ids) => tick({ settings: ids as SettingsGroup[] })} onEnter={enter} />}
              {groupsOn.includes('sources') && <p>The external player is never shared: it is a program’s path on this PC.</p>}
            </Choice>
            <Choice
              title={several ? 'Profiles' : 'Profile'}
              holds={
                ticks.profiles.length
                  ? `${count(covered.length, 'profile')}: ${listed(covered.map((p) => p.name))}`
                  : `Not shared. What is ticked comes from ${openProfile?.name ?? 'the open profile'}${several ? ', the profile that is open' : ''}, without the profile itself`
              }
              checked={ticks.profiles.length > 0}
              onChange={(v) => tick({ profiles: v ? pc.profiles.map((p) => p.id) : [] })}
              onEnter={enter}
            >
              {ticks.profiles.length > 0 && several && (
                <SubTicks label="Which profiles" items={pc.profiles.map((p) => ({ id: p.id, name: p.name, tag: p.id === pc.from ? 'open now' : null }))} ticked={ticks.profiles} onChange={(ids) => tick({ profiles: ids })} onEnter={enter} />
              )}
              {ticks.profiles.length > 0 && <p>A friend can add {covered.length === 1 ? 'it as a profile' : 'them as profiles'} of their own: name, colour, picture and the Kids setting, with what is ticked above. A PIN is never shared.</p>}
            </Choice>
            <Choice
              title="API keys"
              holds={keysOn.length ? listed(keysOn.map((k) => k.label)) : `${count(pc.keys.length, 'key')} saved: ${listed(pc.keys.map((k) => k.label))}`}
              checked={keysOn.length > 0}
              onChange={(v) => tick({ keys: v ? pc.keys.map((k) => k.name) : [] })}
              off={pc.keys.length ? null : 'No API key is saved on this PC.'}
              onEnter={enter}
            >
              {keysOn.length > 0 && pc.keys.length > 1 && <SubTicks label="Which keys" items={pc.keys.map((k) => ({ id: k.name, name: k.label }))} ticked={ticks.keys} onChange={(ids) => tick({ keys: KEY_NAMES.filter((k) => ids.includes(k)) })} onEnter={enter} />}
              {keysOn.length > 0 && <p className="is-warn">Whoever has the code or the file can use {keysOn.length === 1 ? 'this key' : 'these keys'} as you. Give it only to someone you trust. A code with a key in it lasts one day.</p>}
              <p>Tracker sign-ins (Trakt, Simkl, MDBList, PublicMetaDB) are never shared: a friend connects their own in Settings → Accounts.</p>
            </Choice>
            <Choice
              title="Media servers"
              holds={serversOn.length ? listed(serversOn.map((s) => s.label)) : `${count(pc.servers.length, 'server')} connected: ${listed(pc.servers.map((s) => s.label))}`}
              checked={serversOn.length > 0}
              onChange={(v) => tick({ servers: v ? pc.servers.map((s) => s.id) : [], serverSignIns: false })}
              off={pc.servers.length ? null : 'No media server is connected.'}
              onEnter={enter}
            >
              {serversOn.length > 0 && pc.servers.length > 1 && <SubTicks label="Which servers" items={pc.servers.map((s) => ({ id: s.id, name: s.label }))} ticked={ticks.servers} onChange={(ids) => tick({ servers: ids })} onEnter={enter} />}
              {serversOn.length > 0 && (
                <>
                  <label className="check-row share-signin">
                    <Switch checked={ticks.serverSignIns} onChange={(v) => tick({ serverSignIns: v })} label={`Include your sign-in to ${serversOn.length === 1 ? 'this server' : 'these servers'}`} />
                    <span>Include your sign-in to {serversOn.length === 1 ? 'this server' : 'these servers'}</span>
                  </label>
                  {ticks.serverSignIns ? (
                    <p className="is-warn">Whoever has the code or the file is signed in to {serversOn.length === 1 ? 'this server' : 'these servers'} as you. Give it only to someone you trust. A code with a sign-in in it lasts one day.</p>
                  ) : (
                    <p>Without it, {serversOn.length === 1 ? 'the server arrives' : 'the servers arrive'} by name and address, switched off, and the friend signs in with an account of their own.</p>
                  )}
                </>
              )}
            </Choice>
          </div>
          <dl className="share-facts">
            <div>
              <dt>Never shared</dt>
              <dd>{NEVER_SHARED}</dd>
            </div>
            <div>
              <dt>With a code</dt>
              <dd>
                ROVE encrypts a copy on this PC and keeps it at {MAIN_HOST.name}, a public service that holds text it cannot read ({SPARE_HOST.name} if that one does not answer), for {withSecrets ? 'one day' : 'up to a week'}. The key is only in the code.
              </dd>
            </div>
            <div>
              <dt>Send with a code</dt>
              <dd>Type the 8-character code another device shows under Use a code: a PC, Mac, iPhone, iPad or Apple TV. The setup goes straight to it.</dd>
            </div>
            <div>
              <dt>As a file</dt>
              <dd>The same things in a file you send yourself. Nothing is uploaded, and the file is not encrypted: anyone who has it can read it.</dd>
            </div>
          </dl>
        </>
      )}
      {error && <p className="field__error">{error}</p>}
    </Dialog>
  );
}

// ---------- Sending to a device that shows a short code ----------

/** "7KQ2M9XD" typed so far, with the hyphen put in as it is typed. */
const typedShort = (text: string) => {
  const chars = text
    .toUpperCase()
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
    .replace(/[^0-9A-HJKMNP-TV-Z]/g, '')
    .slice(0, SHORT_CODE_LENGTH);
  return chars.length > 4 ? showShortCode(chars) : chars;
};

const PROGRESS: Record<SendProgress['kind'], (device: string) => string> = {
  looking: () => 'Looking for the device showing that code…',
  found: (d) => `Found ${d}. Encrypting the setup…`,
  sent: (d) => `Sent. Waiting for ${d} to open it…`,
};

/**
 * Sends what is ticked to the device showing a short code (lib/setupCode.ts): another PC, or a
 * Mac, iPhone, iPad or Apple TV. The long code goes inside the exchange, sealed; the copy it
 * points at is deleted as soon as the other device says it has the setup.
 */
function SendByCode({ open, choice, onBack, onClose }: { open: boolean; choice: ShareChoice; onBack: () => void; onClose: () => void }) {
  const [text, setText] = useState('');
  const [progress, setProgress] = useState<SendProgress | null>(null);
  const [done, setDone] = useState<SendOutcome<CreatedShare> | null>(null);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  const sending = !!progress && !done;
  const code = readShortCode(text);

  const send = async () => {
    if (sending || !code) return;
    const control = new AbortController();
    abort.current = control;
    setError(null);
    setDone(null);
    setProgress({ kind: 'looking' });
    try {
      const out = await sendWithCode({ typed: code, name: THIS_DEVICE, make: (signal) => createShare(choice, signal), discard: (m) => stopSharing(m), onProgress: setProgress, signal: control.signal });
      if (control.signal.aborted) return;
      if (out.kind === 'failed') {
        setError(out.message);
        setProgress(null);
      } else setDone(out);
    } catch (e) {
      if (control.signal.aborted) return;
      setError(e instanceof SendCodeError ? e.message : shareMessage(e));
      setProgress(null);
    }
  };

  const stop = async () => {
    if (done?.kind !== 'noAnswer') return;
    setStopping(true);
    try {
      await stopSharing(done.made);
      toast.success('The copy was deleted.');
      onClose();
    } catch (e) {
      setError(shareMessage(e));
      setStopping(false);
    }
  };

  if (done?.kind === 'received') {
    return (
      <Dialog open={open} onClose={onClose} title={`Sent to ${done.device}`} width={560} footer={<Button variant="primary" data-step-focus onClick={onClose}>Done</Button>}>
        <p className="dialog__text">{done.device} has the setup and shows what is in it. The copy used to send it is deleted.</p>
        <Contents contents={done.made.contents} />
      </Dialog>
    );
  }

  if (done?.kind === 'noAnswer') {
    return (
      <Dialog
        open={open}
        onClose={() => !stopping && onClose()}
        title={`${done.device} did not answer`}
        width={560}
        footer={
          <>
            <Button variant="primary" disabled={stopping} data-step-focus onClick={onClose}>
              Done
            </Button>
            {done.made.deleteToken && (
              <Button variant="ghost" busy={stopping} onClick={() => void stop()}>
                Stop sharing
              </Button>
            )}
          </>
        }
      >
        <p className="dialog__text">
          The setup was sent, but {done.device} did not say it opened it. It may still: the encrypted copy is kept at {done.made.host.name} until {until(done.made.expiresAt)}. Stop sharing deletes it now.
        </p>
        {error && <p className="field__error">{error}</p>}
      </Dialog>
    );
  }

  return (
    <Dialog
      open={open}
      onClose={() => !sending && onClose()}
      title="Send with a code"
      width={520}
      footer={
        <>
          <Button variant="ghost" disabled={sending} onClick={onBack}>
            Back
          </Button>
          <Button variant="primary" busy={sending} disabled={!code} onClick={() => void send()}>
            Send
          </Button>
        </>
      }
    >
      <p className="dialog__text">On the other device, open Use a code. Type the code it shows.</p>
      <input
        data-step-focus
        className={`share-entry share-entry--short ${error ? 'has-error' : ''}`}
        value={text}
        disabled={sending}
        spellCheck={false}
        autoComplete="off"
        aria-label="Code the other device shows"
        aria-invalid={!!error}
        placeholder="XXXX-XXXX"
        onChange={(e) => {
          setText(typedShort(e.target.value));
          setError(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            void send();
          }
        }}
      />
      {error ? <p className="field__error">{error}</p> : <p className="field__hint">{progress ? PROGRESS[progress.kind]('device' in progress ? progress.device : '') : `${SHORT_CODE_LENGTH} letters and digits.`}</p>}
    </Dialog>
  );
}

// ---------- Showing a short code, for a device to send to ----------

type Waiting =
  | { kind: 'starting' }
  | { kind: 'offline' }
  | { kind: 'waiting'; offer: Offer; note?: string }
  | { kind: 'opening'; from: string }
  | { kind: 'expired' }
  | { kind: 'failed'; message: string };

const mmss = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * Shows a short code and waits for a device to send a setup to it. `take` fetches and opens the
 * long code that arrives, as typing it would, and says how that went; the sender is told.
 */
function ShortCodeWait({ take }: { take: (longCode: string) => Promise<DoneResult> }) {
  const [gen, setGen] = useState(0);
  const [state, setState] = useState<Waiting>({ kind: 'starting' });
  const [now, setNow] = useState(Date.now());
  const note = useRef<string | undefined>(undefined);
  const takeRef = useRef(take);
  takeRef.current = take;

  useEffect(() => {
    const control = new AbortController();
    let offer: Offer | null = null;
    let finished = false;
    setState({ kind: 'starting' });
    (async () => {
      try {
        offer = await postOffer(THIS_DEVICE, undefined, control.signal);
      } catch {
        if (!control.signal.aborted) setState({ kind: 'offline' });
        return;
      }
      if (control.signal.aborted) return;
      setState({ kind: 'waiting', offer, note: note.current });
      note.current = undefined;
      const got = await waitForAnswer(offer, undefined, control.signal);
      if (!got) return;
      finished = true;
      if (got.kind === 'expired') setState({ kind: 'expired' });
      else if (got.kind === 'refused') {
        note.current = 'That code didn’t match. Here is a new one.';
        setGen((g) => g + 1);
      } else if (got.kind === 'notASetup') setState({ kind: 'failed', message: `${got.from} sent something that is not a setup this ROVE can use. It may need updating.` });
      else {
        setState({ kind: 'opening', from: got.from });
        const result = await takeRef.current(got.longCode);
        await sendDone(offer, got.keys, result);
        if (result !== 'received' && !control.signal.aborted) setState({ kind: 'failed', message: '' });
      }
    })();
    return () => {
      control.abort();
      if (offer && !finished) void closeOffer(offer);
    };
  }, [gen]);

  useEffect(() => {
    if (state.kind !== 'waiting') return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [state.kind]);

  const again = (
    <Button variant="secondary" data-step-focus onClick={() => setGen((g) => g + 1)}>
      New code
    </Button>
  );

  if (state.kind === 'offline') {
    return (
      <>
        <p className="field__error">No internet. The code needs ntfy.sh to reach the other device.</p>
        <div className="share-actions">
          <Button variant="secondary" data-step-focus onClick={() => setGen((g) => g + 1)}>
            Try again
          </Button>
        </div>
      </>
    );
  }
  if (state.kind === 'expired' || state.kind === 'failed') {
    return (
      <>
        {state.kind === 'expired' ? <p className="dialog__text">The code ran out.</p> : state.message && <p className="field__error">{state.message}</p>}
        <div className="share-actions">{again}</div>
      </>
    );
  }
  const offer = state.kind === 'waiting' ? state.offer : null;
  return (
    <>
      <p className="share-code share-code--short" aria-label="Your code">
        {offer ? showShortCode(offer.code) : '····-····'}
      </p>
      {state.kind === 'waiting' && state.note && <p className="field__error">{state.note}</p>}
      <p className="dialog__text">
        {state.kind === 'opening' ? `Got it from ${state.from}. Opening…` : offer ? `Waiting for the other device. Good for ${mmss(offer.until - now)}.` : 'Getting a code…'}
      </p>
      <p className="share-small">On the other device, open Share your setup, choose what to send, choose Send with a code and type this code.</p>
      {state.kind !== 'opening' && <div className="share-actions">{again}</div>}
    </>
  );
}

// ---------- Taking a code or a file ----------

/** The ticks a setup starts with on this PC. A first start takes everything in it; a setup that is in use adds what makes the same Home, and nothing that signs in or replaces. */
function startingTake(c: ShareContents, firstRun: boolean): TakeChoice {
  const has = (p: SharePart) => c.parts.includes(p);
  if (firstRun) return { mode: 'replace', addons: has('addons'), collections: has('collections'), home: has('home'), settings: has('settings') ? [...SETTINGS_GROUPS] : [], profiles: has('profiles') ? c.profiles.map((p) => p.id) : [], from: null, keys: has('keys'), servers: has('servers') };
  return { mode: 'add', addons: has('addons'), collections: has('collections'), home: has('home'), settings: [], profiles: [], from: null, keys: false, servers: false };
}

/** What was done, for the message after it. */
function doneText(r: ShareReport): string {
  const bits: string[] = [];
  if (r.addons?.added.length) bits.push(count(r.addons.added.length, 'addon'));
  if (r.collections && r.collections.added + r.collections.addedLists) bits.push(collectionsAndLists(r.collections.added, r.collections.addedLists));
  if (r.profiles?.taken.length) bits.push(count(r.profiles.taken.length, 'profile'));
  if (r.servers?.added.length) bits.push(count(r.servers.added.length, 'media server'));
  if (r.keys?.taken.length) bits.push(count(r.keys.taken.length, 'key', 'keys'));
  if (r.settings?.length) bits.push('settings');
  if (!bits.length && r.home?.rows) bits.push('the Home layout');
  return `${r.mode === 'add' ? 'Added' : 'In place'}: ${listed(bits) || 'the shared setup'}. Reloading…`;
}

/**
 * Takes a code or a setup file, opens it, shows what is inside with a tick on each part, and asks
 * how to use it: added to what is here, or in place of it. Adding removes nothing, so it happens
 * on one press; replacing first says what goes and asks again. `firstRun` is the setup screen of
 * a new install, where there is nothing yet to keep: what is ticked is simply used (unless addons
 * were already added there, which are then kept or replaced by choice like anywhere else).
 */
export function UseCodeDialog({ open, onClose, firstRun }: { open: boolean; onClose: () => void; firstRun?: boolean }) {
  const [text, setText] = useState('');
  // A short code shown here for another device to send to, or a long code typed in.
  const [via, setVia] = useState<'short' | 'long'>('short');
  const [share, setShare] = useState<FetchedShare | null>(null);
  const [pc, setPc] = useState<ThisPc | null>(null);
  const [take, setTake] = useState<TakeChoice | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<'fetching' | 'reading' | 'applying' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const file = useRef<HTMLInputElement>(null);
  useStepFocus(confirming ? 'confirm' : share ? 'choose' : 'enter', open);

  const back = () => {
    setShare(null);
    setPc(null);
    setTake(null);
    setConfirming(false);
    setError(null);
  };

  useEffect(() => {
    if (open) return;
    abort.current?.abort();
    setText('');
    setVia('short');
    setBusy(null);
    back();
  }, [open]);

  /** Opens a setup, from a code or from a file, and reads what is here so each part can say what taking it would do. Returns what went wrong, if anything. */
  const openIt = async (how: 'fetching' | 'reading', get: (signal: AbortSignal) => Promise<FetchedShare>): Promise<unknown> => {
    const control = new AbortController();
    abort.current = control;
    setBusy(how);
    setError(null);
    try {
      const got = await get(control.signal);
      const here = await readThisPc();
      if (control.signal.aborted) return null;
      setShare(got);
      setPc(here);
      setTake(startingTake(got.contents, !!firstRun && here.addons.length === 0));
      return null;
    } catch (e) {
      if (!control.signal.aborted) setError(shareMessage(e));
      return e ?? new Error('failed');
    } finally {
      if (!control.signal.aborted) setBusy(null);
    }
  };
  const fetchIt = () => openIt('fetching', (signal) => fetchShare(text, signal));
  /** The long code another device sent to the short code shown here, and what to tell that device. */
  const takeSent = async (longCode: string): Promise<DoneResult> => {
    const e = await openIt('fetching', (signal) => fetchShare(longCode, signal));
    if (!e) return 'received';
    // Nobody typed it, so a message about mistyping would mislead.
    if (e instanceof ShareCodeError) setError('What arrived could not be opened. Send it again, or update ROVE on both devices.');
    return e instanceof ShareError && (e.problem === 'network' || e.problem === 'gone' || e.problem === 'refused') ? 'fetch' : 'notASetup';
  };
  const readFile = (f: File) =>
    openIt('reading', async () => {
      if (f.size > MAX_SETUP_BYTES) throw new ShareError('too-large', 'That file is larger than a ROVE setup can be, so it was not opened.');
      return readShareFile(await f.text());
    });

  const plan = useMemo(() => (share && pc && take ? planShare(share.setup, take, pc) : null), [share, pc, take]);
  // The same with the Home layout ticked, to know whether ticking it would place anything.
  const planWithHome = useMemo(() => (share && pc && take ? (take.home ? plan : planShare(share.setup, { ...take, home: true }, pc)) : null), [share, pc, take, plan]);

  const apply = async () => {
    if (!share || !take || busy) return;
    setBusy('applying');
    try {
      toast.success(doneText(await applyShare(share.setup, take)));
      window.setTimeout(() => location.reload(), 900);
    } catch (e) {
      setBusy(null);
      setConfirming(false);
      // Reading this PC failed before anything was written; anything else may have stopped part of the way.
      setError(e instanceof ShareError ? e.message : 'The setup could not be put in place. Some of it may have been written: use it again, or restart ROVE.');
    }
  };

  if (share && pc && take && plan) {
    const c = share.contents;
    const r = plan.report;
    const has = (p: SharePart) => c.parts.includes(p);
    const add = take.mode === 'add';
    // A first start has nothing to keep, unless addons were added on the setup screen before the code: then it is asked like any other PC.
    const fresh = !!firstRun && pc.addons.length === 0;
    const sender = c.sharedBy;
    const theirs = sender ? owned(sender) : 'the sender’s';
    const made = c.createdAt ? new Date(c.createdAt).toLocaleDateString(undefined, { dateStyle: 'medium' }) : null;
    const asProfiles = has('profiles') ? c.profiles.filter((p) => take.profiles.includes(p.id)) : [];
    // With no profiles taken, one profile's things go into the open one: the one that shared, unless another is chosen.
    const source = c.profiles.find((p) => p.id === take.from) ?? c.profiles.find((p) => p.id === c.from) ?? c.profiles[0];
    const about = asProfiles.length ? asProfiles : source ? [source] : [];
    const here = r.into;
    const tick = (patch: Partial<TakeChoice>) => {
      setTake((t) => t && { ...t, ...patch });
      setError(null);
    };
    const perProfile = (say: (p: ProfileContents) => string | null) =>
      about
        .map((p) => [p, say(p)] as const)
        .filter(([, t]) => t)
        .map(([p, t]) => (about.length > 1 ? `${p.name}: ${t}` : c.profiles.length > 1 || !asProfiles.length ? `${t} from ${p.name}` : t))
        .join('. ');
    const groupsThere = SETTINGS_GROUPS.filter((g) => about.some((p) => p.settings.includes(g)));
    const groupsOn = take.settings.filter((g) => groupsThere.includes(g));
    const ticked = (take.addons && has('addons')) || (take.collections && has('collections')) || (take.home && has('home')) || (groupsOn.length > 0 && has('settings')) || asProfiles.length > 0 || (take.keys && has('keys')) || (take.servers && has('servers'));
    const changes = plan.writes.length > 0;
    const next = () => {
      if (busy || !changes) return;
      if (add || fresh) void apply();
      else setConfirming(true);
    };

    if (confirming) {
      const goes: string[] = [];
      if (r.addons) {
        const { going, relinked } = r.addons;
        goes.push(
          `Your addons. ${count(pc.addons.length, 'addon')} here now, ${r.addons.added.length} in the setup.${going.length ? ` ${some(going)} ${isAre(going.length)} not in it and ${going.length === 1 ? 'goes' : 'go'}.` : ''}${
            relinked.length ? ` ${some(relinked)} ${relinked.length === 1 ? 'is' : 'are'} in it with ${theirs} link, which replaces yours and the configuration in it.` : ''
          }`,
        );
      }
      if (r.profiles) {
        const going = r.profiles.going;
        goes.push(
          `Your profiles, with ${listed(r.profiles.taken)}. ${
            going.length
              ? `${listed(going)} ${isAre(going.length)} not in this setup: ${going.length === 1 ? 'that profile goes' : 'those profiles go'}, and ${going.length === 1 ? 'its' : 'their'} watch history is no longer shown.`
              : 'The same profiles are here now, and their watch history is kept.'
          }`,
        );
      }
      if (r.collections && !r.profiles) goes.push(`${owned(here)} collections and lists: ${collectionsAndLists(r.collections.going, r.collections.goingLists)} here now, replaced with ${collectionsAndLists(r.collections.added, r.collections.addedLists)}.`);
      if (r.home && !r.profiles) goes.push(`${owned(here)} Home layout: which rows show, their order and their names.`);
      if (r.settings && !r.profiles) goes.push(`${owned(here)} settings for ${listed(r.settings.map((g) => GROUP_NAMES[g].toLowerCase()))}. The external player set on this PC stays.`);
      if (r.profiles && (r.collections || r.home || r.settings)) goes.push(`In a profile that is here under the same id, its ${listed([r.collections ? 'collections and lists' : '', r.home ? 'Home layout' : '', r.settings ? 'ticked settings' : ''].filter(Boolean))}.`);
      if (r.keys?.taken.length) goes.push(`Your own ${listed(r.keys.taken)}, where you have ${r.keys.taken.length === 1 ? 'one' : 'them'}.`);
      if (r.servers) goes.push(`Your media servers${r.servers.going.length ? `: ${listed(r.servers.going)} ${r.servers.going.length === 1 ? 'goes' : 'go'}` : ''}. In the setup: ${listed([...r.servers.added, ...r.servers.already])}.`);
      return (
        <Dialog
          open={open}
          // Closing this question goes back to the ticks, not out of the setup.
          onClose={() => !busy && setConfirming(false)}
          title="Replace this with the shared setup?"
          width={520}
          footer={
            <>
              <Button variant="ghost" disabled={!!busy} data-step-focus onClick={() => setConfirming(false)}>
                Back
              </Button>
              <Button variant="danger" busy={busy === 'applying'} onClick={() => void apply()}>
                Replace my setup
              </Button>
            </>
          }
        >
          <p className="dialog__text">These are replaced on this PC with what is in the setup:</p>
          <ul className="share-goes">
            {goes.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <p className="dialog__text">What you did not tick stays as it is, and watch history on this PC is kept. This cannot be undone, so back up first (Settings → Data → Back up) if you may want the setup you have now.</p>
        </Dialog>
      );
    }

    const missing = SHARE_PARTS.filter((p) => !has(p));
    const names = c.addons.map((a) => a.name);
    const ownLinks = r.addons?.already.filter((a) => a.ownLink).map((a) => a.name) ?? [];
    const addonsLine = !r.addons
      ? null
      : !add
        ? fresh
          ? null
          : `They replace the ${count(pc.addons.length, 'addon')} here.`
        : [
            r.addons.added.length ? `${r.addons.added.length === names.length ? (names.length === 1 ? 'It is new here' : 'All are new here') : `${some(r.addons.added)} ${isAre(r.addons.added.length)} new here`}.` : 'You have all of them already, so nothing is added.',
            ownLinks.length ? `${some(ownLinks)} ${ownLinks.length === 1 ? 'stays' : 'stay'} as you set ${ownLinks.length === 1 ? 'it' : 'them'} up.` : '',
          ]
            .filter(Boolean)
            .join(' ');
    const k = r.collections;
    const had = k ? k.already + k.alreadyLists : 0;
    const collectionsLine = !k
      ? null
      : asProfiles.length
        ? 'Each profile comes with its own.'
        : add
          ? k.added + k.addedLists
            ? `${collectionsAndLists(k.added, k.addedLists)} ${isAre(k.added + k.addedLists)} new and will be added to ${here}.${had ? ` ${had} you have already: yours ${isAre(had)} left as ${had === 1 ? 'it is' : 'they are'}.` : ''}`
            : `${here} has all of them already, so nothing is added. Yours are left as they are.`
          : fresh
            ? null
            : `They replace the ${collectionsAndLists(k.going, k.goingLists)} in ${here}.`;
    // Added to a Home in use, a layout only has the new rows to place: with none, there is nothing for it to do.
    const rowsIfTicked = add && !asProfiles.length && has('home') ? (planWithHome?.report.home?.rows ?? 0) : 1;
    const homeOff = rowsIfTicked ? null : 'Nothing to place: added to what you have, a layout only arranges the rows that are new.';
    const homeLine = !r.home
      ? null
      : asProfiles.length
        ? 'Each profile comes with its own layout.'
        : add
          ? `${r.home.rows === 1 ? 'The new row goes' : `The ${r.home.rows} new rows go`} under Continue Watching in ${theirs} order, shown or hidden as there. Your own rows keep their order.`
          : `${fresh ? 'Home' : `${owned(here)} Home`} is laid out as ${theirs}. Rows it does not mention go to the end.`;
    const settingsOff = has('settings') && add && !asProfiles.length ? `Adding leaves your settings as they are. Choose “Replace my setup” to take ${theirs}.` : null;
    const keysAll = keyNames(c, about);
    const room = r.profiles?.noRoom ?? [];
    const signIns = r.keys?.taken.filter((t) => t.includes('sign-in')) ?? [];

    return (
      <Dialog
        open={open}
        onClose={() => !busy && onClose()}
        title={sender ? `A setup from ${sender}` : 'A shared setup'}
        width={620}
        footer={
          <>
            <Button variant="ghost" disabled={!!busy} onClick={back}>
              Back
            </Button>
            <Button variant="primary" busy={busy === 'applying'} disabled={!changes} onClick={next}>
              {fresh ? 'Use what is ticked' : add ? 'Add to my setup' : 'Replace…'}
            </Button>
            {!changes && <span className="dialog__count">{ticked ? 'Everything ticked is here already.' : 'Tick at least one thing to take.'}</span>}
          </>
        }
      >
        <p className="dialog__text">
          {sender ? `Shared by ${sender}` : 'A shared ROVE setup'}
          {made ? `, made ${made}` : ''}. {share.host ? `It came from ${share.host.name} and was decrypted on this PC.` : 'It was opened from a file on this PC.'} Tick what to take from it: nothing here changes until you choose the button below.
        </p>
        {!fresh && (
          <div className="share-mode">
            <Segmented<ApplyMode>
              label="How to use it"
              value={take.mode}
              options={[
                { value: 'add', label: 'Add to what I have' },
                { value: 'replace', label: 'Replace my setup' },
              ]}
              onChange={(mode) => tick({ mode })}
            />
            <p className="share-mode__says">
              {add
                ? 'What is new is added beside what you have. Nothing of yours is removed or changed: your addons, collections, profiles, settings and watch history stay.'
                : 'Each thing you tick takes the place of yours. What you leave unticked stays. You are shown what goes and asked again before anything does.'}
            </p>
          </div>
        )}
        <div className="share-choices" role="group" aria-label="What to take">
          {has('addons') && (
            <Choice title="Addons" holds={`${count(names.length, 'addon')}: ${some(names)}`} checked={take.addons} onChange={(v) => tick({ addons: v })} onEnter={next}>
              {take.addons && addonsLine && <p>{addonsLine}</p>}
              {take.addons && <p>A link comes as {sender ?? 'the sender'} set it up, with whatever configuration and keys are in it.</p>}
            </Choice>
          )}
          {has('collections') && (
            <Choice title="Collections and lists" holds={perProfile((p) => (p.collections + p.lists ? collectionsAndLists(p.collections, p.lists) : null)) || 'None in the profiles that are ticked'} checked={take.collections} onChange={(v) => tick({ collections: v })} onEnter={next}>
              {take.collections && collectionsLine && <p>{collectionsLine}</p>}
              {take.collections &&
                r.notes.map((n) => (
                  <p key={n.kind} className="is-warn">
                    {noteText(n, sender)}
                  </p>
                ))}
            </Choice>
          )}
          {has('home') && (
            <Choice title="Home layout" holds="Which rows show, in what order and under what names" checked={take.home} onChange={(v) => tick({ home: v })} off={homeOff} onEnter={next}>
              {take.home && !homeOff && homeLine && <p>{homeLine}</p>}
            </Choice>
          )}
          {has('settings') && (
            <Choice title="Settings" holds={listed(groupsThere.map((g) => GROUP_NAMES[g])) || 'None in the profiles that are ticked'} checked={groupsOn.length > 0} onChange={(v) => tick({ settings: v ? groupsThere : [] })} off={settingsOff ?? (groupsThere.length ? null : 'None for the profiles that are ticked.')} onEnter={next}>
              {groupsOn.length > 0 && !settingsOff && groupsThere.length > 1 && <SubTicks label="Which settings" items={groupsThere.map((g) => ({ id: g, name: GROUP_NAMES[g] }))} ticked={groupsOn} onChange={(ids) => tick({ settings: ids as SettingsGroup[] })} onEnter={next} />}
              {groupsOn.length > 0 && !settingsOff && (
                <p>{asProfiles.length ? 'Each profile comes with its own.' : fresh ? 'Used in place of the defaults.' : `They replace ${owned(here)} for what is ticked: the rest of ${owned(here)} settings, and the external player set on this PC, stay.`}</p>
              )}
            </Choice>
          )}
          {has('profiles') && (
            <Choice title={c.profiles.length === 1 ? 'Profile' : 'Profiles'} holds={`${count(c.profiles.length, 'profile')}: ${listed(c.profiles.map((p) => p.name))}`} checked={take.profiles.length > 0} onChange={(v) => tick({ profiles: v ? c.profiles.map((p) => p.id) : [] })} onEnter={next}>
              {take.profiles.length > 0 && c.profiles.length > 1 && <SubTicks label="Which profiles" items={c.profiles.map((p) => ({ id: p.id, name: p.name }))} ticked={take.profiles} onChange={(ids) => tick({ profiles: ids })} onEnter={next} />}
              {asProfiles.length > 0 ? (
                <>
                  <p>
                    {fresh
                      ? `ROVE starts with ${asProfiles.length === 1 ? 'this profile' : 'these profiles'} instead of the empty one it has now.`
                      : add
                        ? `Added beside yours as ${asProfiles.length === 1 ? 'a new profile' : 'new profiles'}. Collections, Home layout and settings then go into ${asProfiles.length === 1 ? 'it' : 'them'}, not into ${here}.`
                        : `Your profiles are replaced by ${asProfiles.length === 1 ? 'this one' : 'these'}. Collections, Home layout and settings then go into ${asProfiles.length === 1 ? 'it' : 'them'}.`}{' '}
                    A PIN never comes with a setup.
                  </p>
                  {room.length > 0 && (
                    <p className="is-warn">
                      There is room for {count(asProfiles.length - room.length, 'more profile')} on this PC, so {listed(room)} {isAre(room.length)} left out.
                    </p>
                  )}
                  {(r.profiles?.sameName.length ?? 0) > 0 && <p>You already have a profile named {listed(r.profiles!.sameName)}. Another one is added.</p>}
                </>
              ) : (
                <p>Not taken: collections, Home layout and settings go into {fresh ? 'the profile ROVE starts with' : `${here}, the profile that is open`}.</p>
              )}
            </Choice>
          )}
          {has('keys') && (
            <Choice title="API keys" holds={listed(keysAll) || 'For profiles that are not ticked'} checked={take.keys} onChange={(v) => tick({ keys: v })} onEnter={next}>
              {take.keys && (
                <p>
                  {add && !fresh ? 'Taken only where you have none. ' : ''}
                  {r.keys?.taken.length ? `Taken: ${listed(r.keys.taken)}.` : 'Nothing is taken.'}
                  {r.keys?.kept.length ? ` Yours ${r.keys.kept.length === 1 ? 'stays' : 'stay'}: ${listed(r.keys.kept)}.` : ''}
                </p>
              )}
              {take.keys && signIns.length > 0 && <p className="is-warn">With a tracker sign-in from {sender ?? 'someone else'}, what is watched here is recorded on their account.</p>}
            </Choice>
          )}
          {has('servers') && (
            <Choice title="Media servers" holds={listed(c.servers.map(serverName))} checked={take.servers} onChange={(v) => tick({ servers: v })} onEnter={next}>
              {take.servers && r.servers && (
                <>
                  <p>
                    {r.servers.added.length ? `${add ? 'Added' : fresh ? 'Connected' : 'In place of the media servers here'}: ${listed(r.servers.added)}.` : 'Nothing is added.'}
                    {r.servers.already.length ? ` ${listed(r.servers.already)} ${isAre(r.servers.already.length)} here already and ${r.servers.already.length === 1 ? 'stays' : 'stay'} as ${r.servers.already.length === 1 ? 'it is' : 'they are'}.` : ''}
                  </p>
                  {r.servers.signIn.length > 0 && (
                    <p>
                      {listed(r.servers.signIn)} {r.servers.signIn.length === 1 ? 'comes' : 'come'} without a sign-in and {r.servers.signIn.length === 1 ? 'is' : 'are'} listed switched off. Sign in under Settings → Media servers → Add a server, at the same address, and it takes that place.
                    </p>
                  )}
                  {r.servers.added.length > r.servers.signIn.length && <p className="is-warn">Where a sign-in comes with a server, this PC is signed in to it as {sender ?? 'the sender'}.</p>}
                </>
              )}
            </Choice>
          )}
        </div>
        {!asProfiles.length && c.profiles.length > 1 && (has('collections') || has('home') || has('settings')) && (
          <div className="share-from">
            <span>Take collections, Home layout and settings from</span>
            <Select label="Whose collections, Home layout and settings" value={source?.id ?? ''} options={c.profiles.map((p) => ({ value: p.id, label: p.name }))} onChange={(id) => tick({ from: id })} />
          </div>
        )}
        {missing.length > 0 && <p className="share-small">Not in this setup: {listed(missing.map((p) => PART_NAMES[p]))}.</p>}
        {error && <p className="field__error">{error}</p>}
      </Dialog>
    );
  }

  const typed = tidyCode(text).length;
  const fileInput = <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => (e.target.files?.[0] && void readFile(e.target.files[0]), (e.target.value = ''))} />;

  if (via === 'short') {
    return (
      <Dialog
        open={open}
        onClose={() => !busy && onClose()}
        title="Get a setup from another device"
        width={520}
        footer={
          <>
            <Button variant="ghost" disabled={!!busy} onClick={onClose}>
              Cancel
            </Button>
            <Button variant="secondary" icon={<FileUp size={16} />} busy={busy === 'reading'} disabled={busy === 'fetching'} onClick={() => file.current?.click()}>
              From a file…
            </Button>
            <Button variant="secondary" disabled={!!busy} onClick={() => (setVia('long'), setError(null))}>
              Have a longer code?
            </Button>
          </>
        }
      >
        {error && <p className="field__error">{error}</p>}
        <ShortCodeWait take={takeSent} />
        {fileInput}
      </Dialog>
    );
  }

  return (
    <Dialog
      open={open}
      onClose={() => !busy && onClose()}
      title="Use a code"
      width={520}
      footer={
        <>
          <Button variant="ghost" disabled={!!busy} onClick={() => (setVia('short'), setError(null))}>
            Back
          </Button>
          <Button variant="secondary" icon={<FileUp size={16} />} busy={busy === 'reading'} disabled={busy === 'fetching'} onClick={() => file.current?.click()}>
            From a file…
          </Button>
          <Button variant="primary" busy={busy === 'fetching'} disabled={!typed || busy === 'reading'} onClick={() => void fetchIt()}>
            Continue
          </Button>
        </>
      }
    >
      <p className="dialog__text">
        Enter the code a friend made in their ROVE (Settings → Data → Create a code), or choose From a file for a setup they saved and sent. You see what is in it and tick what to take before anything on this PC changes.
      </p>
      <textarea
        data-step-focus
        className={`share-entry ${error ? 'has-error' : ''}`}
        rows={3}
        value={text}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="characters"
        aria-label="Code"
        aria-invalid={!!error}
        placeholder={groupCode('X'.repeat(15)) + '-…'}
        onChange={(e) => {
          setText(e.target.value);
          setError(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (typed && !busy) void fetchIt();
          }
        }}
      />
      {fileInput}
      {error ? (
        <p className="field__error">{error}</p>
      ) : (
        <p className="field__hint">{typed ? `${typed} of ${CODE_LENGTH} letters and digits. Capitals, spaces and hyphens do not matter.` : `${CODE_LENGTH} letters and digits. Capitals, spaces and hyphens do not matter.`}</p>
      )}
    </Dialog>
  );
}
