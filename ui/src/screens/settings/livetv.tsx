// Settings → Live TV: the TV providers (shared by every profile) and how Live TV behaves for this
// profile: where it opens, how often channel lists and guides are read again, the buffer before
// a channel plays, and the frame-rate read-out for a channel that stutters.

import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, CalendarClock, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useNav, useScreen } from '../../nav/router';
import { useSettings } from '../../state/settings';
import { Button, Dialog, IconButton, Select, Switch } from '../../ui/controls';
import { toast } from '../../ui/toast';
import { providerHost, useProviders } from '../../live/providers';
import { clearChannels, clearGuide, hasGuideAddress, isReading, refreshChannels, refreshGuide, removeProvider, startLive } from '../../live/refresh';
import { failureText } from '../../live/source';
import { useLive } from '../../live/state';
import type { Provider } from '../../live/types';
import { ProviderDialog } from '../live/ProviderDialog';
import { ago } from './format';
import { Anchor, Group, SettingRow } from './parts';

const CHANNEL_HOURS = [
  { value: 6, label: 'Every 6 hours' },
  { value: 12, label: 'Every 12 hours' },
  { value: 24, label: 'Once a day' },
  { value: 72, label: 'Every 3 days' },
  { value: 168, label: 'Once a week' },
  { value: 0, label: 'Only when I ask' },
];
const GUIDE_HOURS = [
  { value: 4, label: 'Every 4 hours' },
  { value: 12, label: 'Every 12 hours' },
  { value: 24, label: 'Once a day' },
  { value: 48, label: 'Every 2 days' },
  { value: 0, label: 'Only when I ask' },
];
const BUFFERS = [
  { value: 0, label: 'As soon as possible' },
  { value: 1, label: '1 second' },
  { value: 2, label: '2 seconds' },
  { value: 4, label: '4 seconds' },
  { value: 8, label: '8 seconds' },
  { value: 15, label: '15 seconds' },
];

/** The choices, with a value saved elsewhere (a backup) added so the one in effect is always shown. */
const withValue = (list: { value: number; label: string }[], v: number, unit: string) => (list.some((o) => o.value === v) ? list : [...list, { value: v, label: `${v} ${unit}` }]);

export function LiveTvSection() {
  const { active } = useScreen();
  const s = useSettings((x) => x.settings.live);
  const set = useSettings((x) => x.set);
  const providers = useProviders((x) => x.providers);
  const loaded = useProviders((x) => x.loaded);
  const busy = useLive((x) => x.busy);
  const goTab = useNav((x) => x.goTab);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Provider | undefined>(undefined);
  const [removing, setRemoving] = useState<Provider | null>(null);

  useEffect(() => {
    if (active) void startLive();
  }, [active]);

  const readAll = async (what: 'channels' | 'guide') => {
    const list = providers.filter((p) => p.enabled && (what === 'channels' || hasGuideAddress(p)));
    if (!list.length) return toast.info(what === 'guide' ? 'No provider here has a guide that is read by address. Xtream providers fill the guide channel by channel.' : 'No provider is switched on.');
    const failed: string[] = [];
    for (const p of list) {
      try {
        if (what === 'channels') await refreshChannels(p.id);
        else await refreshGuide(p.id, true);
      } catch (e) {
        failed.push(`${p.name}: ${failureText(e)}`);
      }
    }
    if (failed.length) toast.error(failed.join(' '));
    else toast.success(what === 'channels' ? 'Channel lists read again' : 'Guides read again');
  };

  const clearAll = async (what: 'channels' | 'guide') => {
    for (const p of providers) await (what === 'channels' ? clearChannels(p.id) : clearGuide(p.id)).catch(() => undefined);
    toast.info(what === 'channels' ? 'Kept channel lists cleared. Live TV reads them again when it opens.' : 'Kept guides cleared. Live TV reads them again when it opens.');
  };

  return (
    <>
      <Group id="livetv.providers" title="Providers" note="Providers are shared by every profile on this PC. Favourites, groups, hidden channels and names are each profile’s own.">
        <div className="s-row s-row--actions">
          <Button variant="primary" size="sm" icon={<Plus size={15} />} onClick={() => setAdding(true)}>
            Add a provider
          </Button>
          {providers.length > 0 && (
            <Button variant="ghost" size="sm" onClick={() => goTab({ name: 'live' })}>
              Open Live TV
            </Button>
          )}
        </div>
        {providers.map((p, i) => (
          <ProviderRow key={p.id} p={p} index={i} total={providers.length} busy={busy[p.id]} onEdit={() => setEditing(p)} onRemove={() => setRemoving(p)} />
        ))}
        {loaded && !providers.length && <p className="s-empty">No TV provider yet. Add the M3U playlist address or the Xtream sign-in your provider gave you.</p>}
      </Group>

      <Group title="Opening">
        <SettingRow id="live.openTo">
          <Select
            label="Live TV opens on"
            value={s.openTo}
            onChange={(v) => set('live', { openTo: v })}
            options={[
              { value: 'last', label: 'The list open last time' },
              { value: 'favorites', label: 'Favourites' },
              { value: 'recent', label: 'Recently watched' },
            ]}
          />
        </SettingRow>
      </Group>

      <Group title="Keeping up to date">
        <SettingRow id="live.channelRefreshHours">
          <Select label="Read channel lists again" value={s.channelRefreshHours} onChange={(v) => set('live', { channelRefreshHours: v })} options={withValue(CHANNEL_HOURS, s.channelRefreshHours, 'hours')} />
        </SettingRow>
        <SettingRow id="live.guideRefreshHours">
          <Select label="Read guides again" value={s.guideRefreshHours} onChange={(v) => set('live', { guideRefreshHours: v })} options={withValue(GUIDE_HOURS, s.guideRefreshHours, 'hours')} />
        </SettingRow>
        <SettingRow id="livetv.refreshNow">
          <Button variant="secondary" size="sm" icon={<RefreshCw size={15} />} disabled={!providers.length} onClick={() => void readAll('channels')}>
            Channels
          </Button>
          <Button variant="secondary" size="sm" icon={<CalendarClock size={15} />} disabled={!providers.length} onClick={() => void readAll('guide')}>
            Guides
          </Button>
        </SettingRow>
        <SettingRow id="livetv.clear">
          <Anchor id="livetv.clearChannels">
            <Button variant="ghost" size="sm" disabled={!providers.length} onClick={() => void clearAll('channels')}>
              Clear channel lists
            </Button>
          </Anchor>
          <Anchor id="livetv.clearGuides">
            <Button variant="ghost" size="sm" disabled={!providers.length} onClick={() => void clearAll('guide')}>
              Clear guides
            </Button>
          </Anchor>
        </SettingRow>
      </Group>

      <Group title="Channel names">
        <SettingRow id="live.stripPrefixes">
          <Switch checked={s.stripPrefixes} onChange={(v) => set('live', { stripPrefixes: v })} label="Leave out country prefixes" />
        </SettingRow>
      </Group>

      <Group title="Watching">
        <SettingRow id="live.bufferSec">
          <Select label="Buffer before a channel plays" value={s.bufferSec} onChange={(v) => set('live', { bufferSec: v })} options={withValue(BUFFERS, s.bufferSec, 'seconds')} />
        </SettingRow>
        <SettingRow id="live.showFps">
          <Switch checked={s.showFps} onChange={(v) => set('live', { showFps: v })} label="Show the frame rate over a channel" />
        </SettingRow>
      </Group>

      <ProviderDialog open={adding || !!editing} edit={editing} onClose={() => (setAdding(false), setEditing(undefined))} />
      <Dialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        title={removing ? `Remove ${removing.name}?` : ''}
        width={460}
        footer={
          <>
            <span style={{ flex: 1 }} />
            <Button variant="ghost" onClick={() => setRemoving(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                const p = removing!;
                setRemoving(null);
                void removeProvider(p.id).then(() => toast.info(`${p.name} removed`));
              }}
            >
              Remove
            </Button>
          </>
        }
      >
        <p className="dialog__text">Its address or sign-in, its kept channels and guide go from this PC. This profile’s favourites, groups and names for its channels go too. To keep them, switch the provider off instead.</p>
      </Dialog>
    </>
  );
}

function ProviderRow({ p, index, total, busy, onEdit, onRemove }: { p: Provider; index: number; total: number; busy?: string; onEdit: () => void; onRemove: () => void }) {
  const { update, move } = useProviders.getState();
  const host = providerHost(useProviders((x) => x.secrets[p.id]));
  const reading = !!busy || isReading(p.id);
  const kind = p.kind === 'xtream' ? 'Xtream' : 'M3U playlist';
  const parts = [
    p.channelCount !== undefined ? `${p.channelCount.toLocaleString()} channel${p.channelCount === 1 ? '' : 's'}` : null,
    p.channelsAt ? `read ${ago(p.channelsAt)}` : null,
    p.kind === 'm3u' || p.fullGuide ? (p.guideAt ? `guide read ${ago(p.guideAt)}` : 'guide not read yet') : 'guide asked for channel by channel',
    p.account?.expires ? `account runs to ${new Date(p.account.expires * 1000).toLocaleDateString()}` : null,
  ].filter(Boolean);
  return (
    <div className={`addon ${p.enabled ? '' : 'is-off'}`}>
      <span className="addon__mono">{p.name.slice(0, 1).toUpperCase()}</span>
      <div className="addon__text">
        <div className="addon__title">
          <span className="addon__name">{p.name}</span>
          <span className="addon__version">{kind}</span>
          {host && <span className="addon__host">{host}</span>}
        </div>
        <p className="addon__desc">{busy ?? parts.join(' · ')}</p>
        {!reading && p.channelsError && <p className="addon__problem">Channels: {p.channelsError}</p>}
        {!reading && p.guideError && <p className="addon__problem">Guide: {p.guideError}</p>}
      </div>
      <div className="addon__actions">
        <Switch checked={p.enabled} onChange={(v) => update(p.id, { enabled: v })} label={`${p.name} switched on`} />
        <IconButton label="Move up" size="sm" disabled={index === 0} onClick={() => move(p.id, index - 1)}>
          <ArrowUp size={16} />
        </IconButton>
        <IconButton label="Move down" size="sm" disabled={index === total - 1} onClick={() => move(p.id, index + 1)}>
          <ArrowDown size={16} />
        </IconButton>
        <IconButton label="Read its channels and guide again" size="sm" disabled={reading} onClick={() => void refreshChannels(p.id).then(() => refreshGuide(p.id, true)).catch((e) => toast.error(`${p.name}: ${failureText(e)}`))}>
          <RefreshCw size={16} />
        </IconButton>
        <IconButton label="Change" size="sm" onClick={onEdit}>
          <Pencil size={16} />
        </IconButton>
        <IconButton label="Remove" size="sm" onClick={onRemove}>
          <Trash2 size={16} />
        </IconButton>
      </div>
    </div>
  );
}
