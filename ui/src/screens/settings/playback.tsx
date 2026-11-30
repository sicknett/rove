// Settings → Playback: what Play does, picture quality, how episodes follow each other, what gets
// skipped, what happens at the end, and the player's controls. The rarely touched parts (source
// rules, your own source order, another player, decoding) are under one Advanced at the bottom.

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
import { Advanced, Anchor, Group, SettingLink, SettingRow, useSettingsNav } from './parts';

const SKIP_OPTIONS: { value: SkipMode; label: string }[] = [
  { value: 'button', label: 'Button' },
  { value: 'auto', label: 'Automatic' },
  { value: 'off', label: 'Off' },
];

const RESOLUTIONS: { value: ResolutionCap; label: string }[] = [
  { value: 'any', label: 'Highest available' },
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
  const prefetch = useSettings((s) => s.settings.metadata.prefetchSources);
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

  // Said only where the choice cannot work as it stands.
  const sourceHint =
    src.autoPlay === 'regex' && !src.regex.trim() ? (
      <>
        No rule yet, so you pick each time. <SettingLink to="sources.regex">Write one under Advanced</SettingLink>.
      </>
    ) : undefined;
  // Episodes follow each other by themselves through the countdown, or through credits skipped automatically.
  const chains = p.autoPlayNext || p.skipCredits === 'auto';

  // The countdown lengths on offer, with one saved from elsewhere (an older version, a backup) kept in view.
  const countdown = countdownLength(p.nextCountdownSec);
  const countdowns = (COUNTDOWNS.includes(countdown) ? COUNTDOWNS : [...COUNTDOWNS, countdown].sort((a, b) => a - b)).map((v) => ({ value: v, label: seconds(v) }));
  const needsTmdb = !hasTmdb() && (
    <>
      Needs a <SettingLink to="accounts.tmdb">TMDB key</SettingLink>.
    </>
  );

  // ----- Your own source order -----
  const off = !src.customOrder && 'Turn on “Use my own order” first.';
  const streamAddons = addons.filter((a) => a.manifest.resources.some((r) => (typeof r === 'string' ? r : r.name) === 'stream'));
  const kinds = kindsInOrder(src.kindOrder);
  const kindLines: Line[] = kinds.map((k) => (k === 'servers' ? { id: k, name: 'Media servers', detail: servers.length ? `${count(servers.length, 'server')} connected` : 'None connected' } : { id: k, name: 'Addons', detail: count(streamAddons.length, 'stream addon') }));
  const ids: Record<ProviderKind, string[]> = {
    servers: inPersonOrder(servers.map((s) => `server:${s.id}`), src.providerOrder),
    addons: inPersonOrder(streamAddons.map((a) => a.manifest.id), src.providerOrder),
  };
  const providerLine = (id: string): Line => {
    const server = servers.find((s) => `server:${s.id}` === id);
    if (server) return { id, name: server.name, detail: server.enabled ? 'Media server' : 'Media server · off' };
    const addon = streamAddons.find((a) => a.manifest.id === id);
    return { id, name: addon?.manifest.name ?? id, detail: addon && addon.enabled && provides(addon, 'stream') ? 'Addon' : 'Addon · streams off' };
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
      <Group title="Starting">
        <SettingRow id="playback.resume">
          <Segmented
            label="Unfinished titles"
            value={p.resume}
            onChange={(v) => set('playback', { resume: v })}
            options={[
              { value: 'resume', label: 'Resume' },
              { value: 'ask', label: 'Ask' },
              { value: 'start', label: 'Start over' },
            ]}
          />
        </SettingRow>
        <SettingRow id="sources.autoPlay" hint={sourceHint}>
          <Segmented<AutoPlayMode>
            label="Source to play"
            value={src.autoPlay}
            onChange={(v) => {
              set('sources', { autoPlay: v });
              // The rule itself is under Advanced: with none written yet, go straight to it.
              if (v === 'regex' && !src.regex.trim()) go('sources.regex');
            }}
            options={[
              { value: 'binge', label: 'Best match' },
              { value: 'first', label: 'First' },
              { value: 'regex', label: 'My rule' },
              { value: 'off', label: 'Ask me' },
            ]}
          />
        </SettingRow>
        <SettingRow id="metadata.prefetchSources">
          <Switch checked={prefetch} onChange={(v) => set('metadata', { prefetchSources: v })} label="Prepare sources early" />
        </SettingRow>
      </Group>

      <Group title="Quality" note="Judged from each source’s name, such as 2160p, HDR or DV.">
        <SettingRow id="sources.maxResolution">
          <Select<ResolutionCap> label="Maximum resolution" value={src.maxResolution} options={RESOLUTIONS} onChange={(v) => set('sources', { maxResolution: v })} />
        </SettingRow>
        <SettingRow id="sources.preferHdr">
          <Switch checked={src.preferHdr} onChange={(v) => set('sources', { preferHdr: v })} label="Prefer HDR" />
        </SettingRow>
        <SettingRow id="sources.avoidDolbyVision">
          <Switch checked={src.avoidDolbyVision} onChange={(v) => set('sources', { avoidDolbyVision: v })} label="Avoid Dolby Vision" />
        </SettingRow>
      </Group>

      <Group
        title="Episodes"
        note={
          <Anchor id="playback.sleepTimer">
            The sleep timer is in the player, under More.
          </Anchor>
        }
      >
        <SettingRow id="playback.autoPlayNext">
          <Switch checked={p.autoPlayNext} onChange={(v) => set('playback', { autoPlayNext: v })} label="Autoplay next episode" />
        </SettingRow>
        <SettingRow id="playback.nextWaitForEnd" disabled={!p.autoPlayNext && 'Needs Autoplay next episode.'}>
          <Switch checked={p.nextWaitForEnd} onChange={(v) => set('playback', { nextWaitForEnd: v })} label="Wait for the end" />
        </SettingRow>
        <SettingRow id="playback.nextCountdownSec" disabled={(!p.autoPlayNext && 'Needs Autoplay next episode.') || (p.nextWaitForEnd && 'No countdown while waiting for the end.')}>
          <Segmented label="Countdown" value={countdown} options={countdowns} onChange={(v) => set('playback', { nextCountdownSec: v })} />
        </SettingRow>
        <SettingRow id="playback.stillWatchingAfter" disabled={!chains && 'Only when episodes play on their own.'}>
          <Segmented
            label="Ask “Still watching?”"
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
      </Group>

      <Group title="Skipping" note="Button offers Skip (or press S). Not every title has skip times.">
        <SettingRow id="playback.skipIntro">
          <Segmented label="Intros" value={p.skipIntro} options={SKIP_OPTIONS} onChange={(v) => set('playback', { skipIntro: v })} />
        </SettingRow>
        <SettingRow id="playback.skipRecap">
          <Segmented label="Recaps" value={p.skipRecap} options={SKIP_OPTIONS} onChange={(v) => set('playback', { skipRecap: v })} />
        </SettingRow>
        <SettingRow id="playback.skipCredits" hint={p.skipCredits === 'auto' && p.autoPlayNext && p.nextWaitForEnd ? 'Episodes play their credits while Wait for the end is on.' : undefined}>
          <Segmented label="Credits" value={p.skipCredits} options={SKIP_OPTIONS} onChange={(v) => set('playback', { skipCredits: v })} />
        </SettingRow>
      </Group>

      <Group title="Ending">
        <SettingRow id="playback.creditsSceneAlert" disabled={needsTmdb}>
          <Switch checked={p.creditsSceneAlert} onChange={(v) => set('playback', { creditsSceneAlert: v })} label="Credits scene alert" />
        </SettingRow>
        <SettingRow id="playback.endSuggestions" disabled={needsTmdb}>
          <Switch checked={p.endSuggestions} onChange={(v) => set('playback', { endSuggestions: v })} label="Suggestions" />
        </SettingRow>
      </Group>

      <Group title="Controls">
        <SettingRow id="playback.seekStepSec">
          <Segmented
            label="Jump distance"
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
        <SettingRow id="playback.loadingStatus">
          <Switch checked={p.loadingStatus} onChange={(v) => set('playback', { loadingStatus: v })} label="Loading details" />
        </SettingRow>
      </Group>

      <Advanced section="playback" contains="Source rules and order, external player, decoding">
        <Group title="Sources">
          <SettingRow id="sources.preferBingeGroup" disabled={(src.autoPlay === 'first' || src.autoPlay === 'off') && 'Only with Best match or My rule.'}>
            <Switch checked={src.preferBingeGroup} onChange={(v) => set('sources', { preferBingeGroup: v })} label="Keep the same release" />
          </SettingRow>
          <SettingRow id="sources.regex" stacked disabled={src.autoPlay !== 'regex' && 'Used when Source to play is My rule.'}>
            <TextField
              value={rule}
              onChange={(v) => {
                setRule(v);
                if (isValidRegex(v)) {
                  setSavedRule(v);
                  set('sources', { regex: v });
                }
              }}
              error={ruleOk ? null : 'Not a valid expression. The last valid one is still used.'}
              placeholder="1080p|2160p"
              aria-label="Your rule"
            />
          </SettingRow>
          <SettingRow id="sources.pickerTimeoutSec" disabled={src.autoPlay === 'off' && 'Not used with Ask me.'}>
            <Select label="Wait for slower addons" value={wait} options={waitOptions} onChange={(v) => set('sources', { pickerTimeoutSec: v })} />
          </SettingRow>
          <SettingRow id="sources.reuseLinkHours">
            <Select
              label="Reuse a working link"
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

        <Group title="Source order" note={src.customOrder && inUse[0] !== 'provider' ? 'With a rule above Provider order, Play waits for every addon before it picks.' : undefined}>
          <SettingRow id="sources.customOrder">
            <Switch checked={src.customOrder} onChange={(v) => set('sources', { customOrder: v })} label="Use my own order" />
          </SettingRow>
          <SettingRow id="sources.kindOrder" stacked disabled={off || (servers.length === 0 && 'No media server is connected.')}>
            <OrderList label="Provider types" lines={kindLines} onMove={(from, to) => set('sources', { kindOrder: moved(kinds, from, to) })} />
          </SettingRow>
          <SettingRow id="sources.providerOrder" stacked disabled={off || (providerCount < 2 && 'Only one provider.')}>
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
              label="Sources per provider"
              value={src.perProviderLimit}
              options={(LIMITS.includes(src.perProviderLimit) ? LIMITS : [...LIMITS, src.perProviderLimit].sort((a, b) => a - b)).map((v) => ({ value: v, label: v === 0 ? 'All' : `First ${v}` }))}
              onChange={(v) => set('sources', { perProviderLimit: v })}
            />
          </SettingRow>
        </Group>

        <Group title="Player">
          <SettingRow id="playback.nextLeadSec">
            <Slider value={p.nextLeadSec} min={10} max={120} step={5} onChange={(v) => set('playback', { nextLeadSec: v })} label="Next episode card, seconds before the end" format={seconds} />
          </SettingRow>
          <SettingRow id="sources.externalPlayer" stacked>
            <TextField value={src.externalPlayer} onChange={(v) => set('sources', { externalPlayer: v })} placeholder="C:\Program Files\VideoLAN\VLC\vlc.exe" aria-label="External player" />
          </SettingRow>
          <SettingRow id="playback.hwdec">
            <Switch checked={p.hwdec !== 'no'} onChange={(v) => set('playback', { hwdec: v ? 'auto-safe' : 'no' })} label="Hardware decoding" />
          </SettingRow>
        </Group>
      </Advanced>
    </>
  );
}
