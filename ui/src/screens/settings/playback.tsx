// Settings → Playback: what Play does, which picture quality is picked, how episodes follow each
// other, what gets skipped and what happens when a title ends; and under Advanced the rarely
// touched parts (source rules, your own source order, saved links, the loading screen, another
// player, decoding).

import { useRef, useState } from 'react';
import { provides } from '../../addons/client';
import { useAddons } from '../../addons/store';
import { hasTmdb } from '../../meta/tmdb';
import { COUNTDOWNS, countdownLength } from '../../player/upnext';
import { useServers } from '../../servers/store';
import { activeRules, inPersonOrder, kindsInOrder, SORT_RULES } from '../../sources/order';
import { isValidRegex } from '../../sources/select';
import { useSettings, type AutoPlayMode, type ProviderKind, type ResolutionCap, type SkipMode, type SortRule } from '../../state/settings';
import { Segmented, Select, Slider, Switch, TextField } from '../../ui/controls';
import '../home/edit/edit.css';
import { Grip } from '../home/edit/Grip';
import { moved } from '../home/edit/reorder';
import { glide, useDragReorder } from '../home/edit/useDragReorder';
import { count, waitChoice, waitChoices } from './format';
import { Advanced, Group, SettingLink, SettingRow, useSettingsNav } from './parts';

const SKIP_OPTIONS: { value: SkipMode; label: string }[] = [
  { value: 'button', label: 'Button' },
  { value: 'auto', label: 'Automatic' },
  { value: 'off', label: 'Off' },
];

const RESOLUTIONS: { value: ResolutionCap; label: string }[] = [
  { value: 'any', label: 'Highest' },
  { value: '4K', label: '4K' },
  { value: '1080p', label: '1080p' },
  { value: '720p', label: '720p' },
  { value: '480p', label: '480p' },
];

const LIMITS = [0, 3, 5, 10, 20, 50];

const seconds = (v: number) => `${v} s`;

interface Line {
  id: string;
  name: string;
  detail?: string;
  control?: React.ReactNode;
}

/**
 * Lines to put in an order: drag a line by its handle, press the handle for top, up, down and
 * bottom, or with the keyboard on it Alt+Up and Alt+Down. The same handle and the same drag as
 * the rows of Home.
 */
function OrderList({ label, lines, onMove }: { label: string; lines: Line[]; onMove: (from: number, to: number) => void }) {
  const list = useRef<HTMLUListElement>(null);
  const drag = useDragReorder({ list, onDrop: (key, to) => onMove(lines.findIndex((l) => l.id === key), to) });
  return (
    <ul className="source-list order-list" ref={list} aria-label={label}>
      {lines.map((l, i) => (
        <li key={l.id} className="source-list__item" data-bar={l.id}>
          <Grip name={l.name} index={i} count={lines.length} onGrab={(e) => drag.onPointerDown(e, l.id)} onMove={(to) => glide(list.current, () => onMove(i, to))} />
          <span className="source-list__text">
            <span>{l.name}</span>
            {l.detail && <span className="source-list__kind">{l.detail}</span>}
          </span>
          {l.control}
        </li>
      ))}
    </ul>
  );
}

export function PlaybackSection() {
  const p = useSettings((s) => s.settings.playback);
  const src = useSettings((s) => s.settings.sources);
  const set = useSettings((s) => s.set);
  const addons = useAddons((s) => s.addons);
  const servers = useServers((s) => s.servers);
  const { go } = useSettingsNav();

  // The rule is saved only while it is a valid expression; what is being typed lives here.
  const [rule, setRule] = useState(src.regex);
  const [savedRule, setSavedRule] = useState(src.regex);
  if (src.regex !== savedRule) {
    // Changed from elsewhere (a reset, or its undo): show that.
    setSavedRule(src.regex);
    if (src.regex !== rule) setRule(src.regex);
  }
  const ruleOk = isValidRegex(rule);
  const wait = waitChoice(src.pickerTimeoutSec);
  const waitOptions = waitChoices(wait);

  // "First" is the first source in whichever order is in use, of those no quality choice sets aside.
  const first = src.customOrder ? 'the first source in your own order' : 'the first source your addons list';
  const sourceHint: Record<AutoPlayMode, string> = {
    binge: src.preferBingeGroup ? `Plays the same release as the last episode when there is one, and otherwise ${first}.` : `Plays ${first}. (“Stay with the same release” is off under Advanced.)`,
    first: `Always plays ${first}.`,
    regex: src.regex.trim() ? `Plays the first source that fits your rule, ${src.regex.trim()}. When none does, the source list opens.` : 'There is no rule yet, so the source list opens every time. Write one under Advanced.',
    off: 'The source list opens every time, and you pick.',
  };
  const resumeHint = { resume: 'Play picks up where you stopped.', ask: 'Play asks whether to pick up where you stopped or start over.', start: 'Play always starts from the beginning.' }[p.resume];
  // Episodes follow each other by themselves through the countdown, or through credits skipped automatically.
  const chains = p.autoPlayNext || p.skipCredits === 'auto';
  const choosesQuality = src.maxResolution !== 'any' || src.preferHdr || src.avoidDolbyVision;
  const startingNote = src.customOrder
    ? 'Sources are listed in your own order (under Advanced), so “first” means the first in that order.'
    : 'Sources keep the order your stream addon gives them (AIOStreams sorts on its server), so “first” means the addon’s own top pick.';

  // The countdown lengths on offer, with one saved from elsewhere (an older version, a backup) kept in view.
  const countdown = countdownLength(p.nextCountdownSec);
  const countdowns = (COUNTDOWNS.includes(countdown) ? COUNTDOWNS : [...COUNTDOWNS, countdown].sort((a, b) => a - b)).map((v) => ({ value: v, label: seconds(v) }));
  const tmdb = hasTmdb();
  const needsTmdb = !tmdb && (
    <>
      Needs a TMDB key. <SettingLink to="accounts.tmdb">Add one under Accounts</SettingLink>
    </>
  );

  // ----- Your own source order -----
  const off = !src.customOrder && 'Switch on “Use my own source order” to change this.';
  const streamAddons = addons.filter((a) => a.manifest.resources.some((r) => (typeof r === 'string' ? r : r.name) === 'stream'));
  const kinds = kindsInOrder(src.kindOrder);
  const kindLines: Line[] = kinds.map((k) => (k === 'servers' ? { id: k, name: 'Media servers', detail: servers.length ? `${count(servers.length, 'server')} connected` : 'None connected' } : { id: k, name: 'Addons', detail: count(streamAddons.length, 'stream addon') }));
  const ids: Record<ProviderKind, string[]> = {
    servers: inPersonOrder(servers.map((s) => `server:${s.id}`), src.providerOrder),
    addons: inPersonOrder(streamAddons.map((a) => a.manifest.id), src.providerOrder),
  };
  const providerLine = (id: string): Line => {
    const server = servers.find((s) => `server:${s.id}` === id);
    if (server) return { id, name: server.name, detail: server.enabled ? 'Media server' : 'Media server · switched off' };
    const addon = streamAddons.find((a) => a.manifest.id === id);
    return { id, name: addon?.manifest.name ?? id, detail: addon && addon.enabled && provides(addon, 'stream') ? 'Addon' : 'Addon · its streams are switched off' };
  };
  const moveProvider = (kind: ProviderKind, from: number, to: number) => {
    const next = { ...ids, [kind]: moved(ids[kind], from, to) };
    // Saved whole, both kinds, so the order of one never depends on what was saved before.
    set('sources', { providerOrder: [...next.servers, ...next.addons] });
  };
  // "Provider order" is always one of the rules: left out, it would still settle every tie.
  const saved = activeRules(src.sortRules);
  const inUse: SortRule[] = saved.includes('provider') ? saved : [...saved, 'provider'];
  const notInUse = SORT_RULES.filter((r) => !inUse.includes(r.key));
  const ruleInfo = (key: SortRule) => SORT_RULES.find((r) => r.key === key)!;
  const setRules = (rules: SortRule[]) => set('sources', { sortRules: rules });
  const ruleLines: Line[] = inUse.map((key) => ({
    id: key,
    name: ruleInfo(key).label,
    detail: ruleInfo(key).hint,
    control: key === 'provider' ? undefined : <Switch checked onChange={() => setRules(inUse.filter((r) => r !== key))} label={`Sort by: ${ruleInfo(key).label}`} />,
  }));
  // Larger first and smaller first cannot both apply: switching one on switches the other off.
  const other: Partial<Record<SortRule, SortRule>> = { sizeDesc: 'sizeAsc', sizeAsc: 'sizeDesc' };
  const providerCount = ids.servers.length + ids.addons.length;

  return (
    <>
      <Group title="Starting" note={startingNote}>
        <SettingRow id="playback.resume" hint={resumeHint}>
          <Segmented
            label="A title you stopped partway"
            value={p.resume}
            onChange={(v) => set('playback', { resume: v })}
            options={[
              { value: 'resume', label: 'Resume' },
              { value: 'ask', label: 'Ask' },
              { value: 'start', label: 'Start over' },
            ]}
          />
        </SettingRow>
        <SettingRow id="playback.continuePlays">
          <Switch checked={p.continuePlays} onChange={(v) => set('playback', { continuePlays: v })} label="Play at once from Continue Watching" />
        </SettingRow>
        <SettingRow id="sources.autoPlay" hint={sourceHint[src.autoPlay] + (choosesQuality && src.autoPlay !== 'off' ? ' Your picture-quality choices below come first.' : '')}>
          <Segmented<AutoPlayMode>
            label="Choosing the source"
            value={src.autoPlay}
            onChange={(v) => {
              set('sources', { autoPlay: v });
              // The rule itself is under Advanced: with none written yet, go straight to it.
              if (v === 'regex' && !src.regex.trim()) go('sources.regex');
            }}
            options={[
              { value: 'binge', label: 'Best match' },
              { value: 'first', label: 'First source' },
              { value: 'regex', label: 'My rule' },
              { value: 'off', label: 'Ask me' },
            ]}
          />
        </SettingRow>
      </Group>

      <Group
        title="Picture quality"
        note="ROVE goes by what each source says about itself in its name (2160p, HDR, DV and the like) and does not open the file to check. A source that says nothing is left where it is, and one that is named wrongly is believed."
      >
        <SettingRow id="sources.maxResolution">
          <Segmented<ResolutionCap> label="Highest resolution to pick" value={src.maxResolution} options={RESOLUTIONS} onChange={(v) => set('sources', { maxResolution: v })} />
        </SettingRow>
        <SettingRow id="sources.preferHdr">
          <Switch checked={src.preferHdr} onChange={(v) => set('sources', { preferHdr: v })} label="Prefer HDR when available" />
        </SettingRow>
        <SettingRow id="sources.avoidDolbyVision">
          <Switch checked={src.avoidDolbyVision} onChange={(v) => set('sources', { avoidDolbyVision: v })} label="Never use Dolby Vision" />
        </SettingRow>
      </Group>

      <Group title="Episodes">
        <SettingRow id="playback.autoPlayNext" hint={p.nextWaitForEnd ? 'When this episode has played to its end. Off shows the next episode and waits for you.' : undefined}>
          <Switch checked={p.autoPlayNext} onChange={(v) => set('playback', { autoPlayNext: v })} label="Play the next episode automatically" />
        </SettingRow>
        <SettingRow id="playback.nextWaitForEnd" disabled={!p.autoPlayNext && 'Only matters while the next episode plays automatically.'}>
          <Switch checked={p.nextWaitForEnd} onChange={(v) => set('playback', { nextWaitForEnd: v })} label="Wait for the episode to end" />
        </SettingRow>
        <SettingRow
          id="playback.nextCountdownSec"
          disabled={(!p.autoPlayNext && 'Only counts down while the next episode plays automatically.') || (p.nextWaitForEnd && 'No countdown while the next episode waits for this one to end.')}
        >
          <Segmented label="Countdown before the next episode" value={countdown} options={countdowns} onChange={(v) => set('playback', { nextCountdownSec: v })} />
        </SettingRow>
        <SettingRow id="playback.stillWatchingAfter" disabled={!chains && 'Nothing to count: episodes only start by themselves with the switch above on, or with Credits set to Automatic.'}>
          <Segmented
            label="Ask “Are you still watching?”"
            value={p.stillWatchingAfter}
            onChange={(v) => set('playback', { stillWatchingAfter: v })}
            options={[
              { value: 2, label: 'After 2' },
              { value: 3, label: 'After 3' },
              { value: 5, label: 'After 5' },
              { value: 0, label: 'Never' },
            ]}
          />
        </SettingRow>
        <SettingRow id="playback.sleepTimer" />
      </Group>

      <Group
        title="Skipping"
        note="Button offers “Skip” for you to press (or the S key); Automatic jumps without asking. The times come from the file’s chapters and from community data (TheIntroDB, IntroDB, PublicMetaDB, AniSkip), so not every title has them."
      >
        <SettingRow id="playback.skipIntro" hint={false}>
          <Segmented label="Intros" value={p.skipIntro} options={SKIP_OPTIONS} onChange={(v) => set('playback', { skipIntro: v })} />
        </SettingRow>
        <SettingRow id="playback.skipRecap" hint={false}>
          <Segmented label="Recaps" value={p.skipRecap} options={SKIP_OPTIONS} onChange={(v) => set('playback', { skipRecap: v })} />
        </SettingRow>
        <SettingRow
          id="playback.skipCredits"
          hint={
            p.skipCredits === 'auto' && p.autoPlayNext && p.nextWaitForEnd
              ? 'With “Wait for the episode to end” on, an episode with another one after it plays through its credits. Automatic still skips the credits of a film and of a last episode.'
              : undefined
          }
        >
          <Segmented label="Credits" value={p.skipCredits} options={SKIP_OPTIONS} onChange={(v) => set('playback', { skipCredits: v })} />
        </SettingRow>
      </Group>

      <Group title="When a title ends">
        <SettingRow id="playback.creditsSceneAlert" disabled={needsTmdb}>
          <Switch checked={p.creditsSceneAlert} onChange={(v) => set('playback', { creditsSceneAlert: v })} label="Say when a film has a scene in its credits" />
        </SettingRow>
        <SettingRow id="playback.endSuggestions" disabled={needsTmdb}>
          <Switch checked={p.endSuggestions} onChange={(v) => set('playback', { endSuggestions: v })} label="Suggest what to watch next" />
        </SettingRow>
      </Group>

      <Group title="Controls">
        <SettingRow id="playback.seekStepSec">
          <Segmented
            label="Skip back and forward by"
            value={p.seekStepSec}
            onChange={(v) => set('playback', { seekStepSec: v })}
            options={[
              { value: 5, label: '5 s' },
              { value: 10, label: '10 s' },
              { value: 15, label: '15 s' },
              { value: 30, label: '30 s' },
            ]}
          />
        </SettingRow>
      </Group>

      <Advanced section="playback" contains="Source rule, waiting for addons and saved links, your own source order, next-episode timing, the loading screen, another player, hardware decoding">
        <Group title="Sources">
          <SettingRow
            id="sources.preferBingeGroup"
            disabled={(src.autoPlay === 'first' || src.autoPlay === 'off') && `Not used while “Choosing the source” is ${src.autoPlay === 'first' ? 'First source' : 'Ask me'}.`}
          >
            <Switch checked={src.preferBingeGroup} onChange={(v) => set('sources', { preferBingeGroup: v })} label="Stay with the same release between episodes" />
          </SettingRow>
          <SettingRow id="sources.regex" stacked disabled={src.autoPlay !== 'regex' && 'Used when “Choosing the source” is My rule. What you wrote is kept.'}>
            <TextField
              value={rule}
              onChange={(v) => {
                setRule(v);
                if (isValidRegex(v)) {
                  setSavedRule(v);
                  set('sources', { regex: v });
                }
              }}
              error={ruleOk ? null : 'That is not a valid expression, so the last valid one is still in use.'}
              placeholder="1080p|2160p"
              aria-label="Your rule"
            />
          </SettingRow>
          <SettingRow id="sources.pickerTimeoutSec" disabled={src.autoPlay === 'off' && 'Not used while “Choosing the source” is Ask me: the list opens at once.'}>
            <Select label="Wait for slower addons" value={wait} options={waitOptions} onChange={(v) => set('sources', { pickerTimeoutSec: v })} />
          </SettingRow>
          <SettingRow id="sources.reuseLinkHours">
            <Select
              label="Reuse a link that worked for"
              value={src.reuseLinkHours}
              options={[
                { value: 0, label: 'Never' },
                { value: 1, label: '1 hour' },
                { value: 3, label: '3 hours' },
                { value: 6, label: '6 hours' },
                { value: 12, label: '12 hours' },
              ]}
              onChange={(v) => set('sources', { reuseLinkHours: v })}
            />
          </SettingRow>
        </Group>

        <Group
          title="Your own source order"
          note={
            src.customOrder && inUse[0] !== 'provider'
              ? 'With a rule above “Provider order”, any provider may hold the source that comes first, so Play waits for all of them, for as long as “Wait for slower addons” allows, before it picks.'
              : undefined
          }
        >
          <SettingRow id="sources.customOrder">
            <Switch checked={src.customOrder} onChange={(v) => set('sources', { customOrder: v })} label="Use my own source order" />
          </SettingRow>
          <SettingRow id="sources.kindOrder" stacked disabled={off || (servers.length === 0 && 'You have no media server connected, so there is only one kind.')}>
            <OrderList label="Kinds of provider" lines={kindLines} onMove={(from, to) => set('sources', { kindOrder: moved(kinds, from, to) })} />
          </SettingRow>
          <SettingRow id="sources.providerOrder" stacked disabled={off || (providerCount < 2 && 'You have one provider, so there is nothing to put in order.')}>
            <div className="order-kinds">
              {kinds
                .filter((k) => ids[k].length > 0)
                .map((k) => (
                  <div key={k} className="order-kinds__kind">
                    <span className="order-kinds__name">{k === 'servers' ? 'Media servers' : 'Addons'}</span>
                    <OrderList label={k === 'servers' ? 'Media servers, in order' : 'Addons, in order'} lines={ids[k].map(providerLine)} onMove={(from, to) => moveProvider(k, from, to)} />
                  </div>
                ))}
            </div>
          </SettingRow>
          <SettingRow id="sources.sortRules" stacked disabled={off}>
            <div className="order-kinds">
              <OrderList label="Sort rules in use, most important first" lines={ruleLines} onMove={(from, to) => setRules(moved(inUse, from, to))} />
              {notInUse.length > 0 && (
                <ul className="source-list order-list order-list--off" aria-label="Sort rules not in use">
                  {notInUse.map((r) => (
                    <li key={r.key} className="source-list__item">
                      <span className="source-list__text">
                        <span>{r.label}</span>
                        <span className="source-list__kind">{r.hint}</span>
                      </span>
                      <Switch checked={false} onChange={() => setRules([...inUse.filter((x) => x !== other[r.key]), r.key])} label={`Sort by: ${r.label}`} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </SettingRow>
          <SettingRow id="sources.perProviderLimit" disabled={off}>
            <Select
              label="Sources from one provider"
              value={src.perProviderLimit}
              options={(LIMITS.includes(src.perProviderLimit) ? LIMITS : [...LIMITS, src.perProviderLimit].sort((a, b) => a - b)).map((v) => ({ value: v, label: v === 0 ? 'All of them' : `The first ${v}` }))}
              onChange={(v) => set('sources', { perProviderLimit: v })}
            />
          </SettingRow>
        </Group>

        <Group title="Episodes">
          <SettingRow id="playback.nextLeadSec">
            <Slider value={p.nextLeadSec} min={10} max={120} step={5} onChange={(v) => set('playback', { nextLeadSec: v })} label="Show the next episode this long before the end, in seconds" format={seconds} />
          </SettingRow>
        </Group>
        <Group title="Player">
          <SettingRow id="playback.loadingStatus">
            <Switch checked={p.loadingStatus} onChange={(v) => set('playback', { loadingStatus: v })} label="Say what is happening while a stream opens" />
          </SettingRow>
          <SettingRow id="sources.externalPlayer" stacked>
            <TextField value={src.externalPlayer} onChange={(v) => set('sources', { externalPlayer: v })} placeholder="Path to the player’s .exe" aria-label="External player" />
          </SettingRow>
          <SettingRow id="playback.hwdec">
            <Switch checked={p.hwdec !== 'no'} onChange={(v) => set('playback', { hwdec: v ? 'auto-safe' : 'no' })} label="Hardware decoding" />
          </SettingRow>
        </Group>
      </Advanced>
    </>
  );
}
