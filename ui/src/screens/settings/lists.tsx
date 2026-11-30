// Settings → Accounts → Lists and syncing: where the watchlist and the favourites are kept
// besides this PC, what happens to a show that is dropped, and when the tracker is asked for
// news. What each tracker can hold comes from tracking/destinations.ts.

import { useMemo } from 'react';
import { Send } from 'lucide-react';
import { navigate } from '../../nav/router';
import { useHistory } from '../../state/history';
import { useKeys } from '../../state/keys';
import { useSettings } from '../../state/settings';
import { favouritesChoices, favouritesTarget, TRACKER_LISTS, watchlistChoices, watchlistTarget, type FavouritesSetting, type ListContext, type ListTarget, type SyncEvery, type WatchlistSetting } from '../../tracking/destinations';
import { changeListPlace, sendListToPlace, trackerName, useTracker } from '../../tracking/sync';
import { Button, Segmented, Select } from '../../ui/controls';
import { toast } from '../../ui/toast';
import { count } from './format';
import { Group, SettingLink, SettingRow } from './parts';

const placeName = (t: ListTarget) => (t.kind === 'tracker' ? trackerName(t.id) : t.kind === 'mdblist-key' ? 'MDBList' : 'this PC');

export function ListsCard() {
  const tracker = useTracker((s) => s.account?.provider ?? null);
  const listNote = useTracker((s) => s.listNote);
  const mdblistKey = useKeys((s) => s.mdblistApiKey);
  const tracking = useSettings((s) => s.settings.tracking);
  const set = useSettings((s) => s.set);
  const library = useHistory((s) => s.library);
  const favourites = useHistory((s) => s.favourites);
  const dropped = useHistory((s) => s.dropped);
  const ctx: ListContext = useMemo(() => ({ tracker, mdblistKey }), [tracker, mdblistKey]);

  const watchlistAt = watchlistTarget(tracking.watchlist, ctx);
  const favouritesAt = favouritesTarget(tracking.favourites, ctx);
  const wChoices = watchlistChoices(ctx);
  const fChoices = favouritesChoices(ctx);
  const wChosen = wChoices.find((c) => c.value === tracking.watchlist) ?? wChoices[0];
  const fChosen = fChoices.find((c) => c.value === tracking.favourites) ?? fChoices[0];
  const onlyHere = (all: Record<string, { synced?: boolean }>) => Object.values(all).filter((i) => !i.synced).length;
  const watchlistHere = watchlistAt.kind === 'device' ? 0 : onlyHere(library);
  const favouritesHere = favouritesAt.kind === 'device' ? 0 : onlyHere(favourites);
  const droppedCount = Object.keys(dropped).length;

  const send = (list: 'watchlist' | 'favourites', to: ListTarget) => {
    const n = sendListToPlace(list);
    if (n) toast.success(`${count(n, 'title')} queued for ${placeName(to)}. ${tracking.syncEvery === 'manual' ? 'They go with your next Sync now.' : 'They are sent one at a time; this can take a moment.'}`);
    else toast.info('Nothing is waiting: every title is already there, or already queued.');
  };

  // Said only when a choice cannot work as it stands, or when it holds something back.
  const watchlistHint = wChosen.unavailable ? `${wChosen.unavailable} Until then it stays on this PC.` : listNote || undefined;
  const favouritesHint =
    tracking.favourites === 'tracker' && favouritesAt.kind !== 'tracker' ? fChosen.unavailable : tracker && !TRACKER_LISTS[tracker].favourites ? `${trackerName(tracker)} has no favourites list.` : undefined;

  return (
    <Group
      id="accounts.lists"
      title="Lists and syncing"
      note={
        <>
          Lists are always kept on this PC too. Changing where moves nothing; use Send for titles only here.
          {!mdblistKey && tracker !== 'mdblist' && (
            <>
              {' '}
              For a watchlist on MDBList, add an <SettingLink to="metadata.mdblistKey">MDBList key</SettingLink>.
            </>
          )}
        </>
      }
    >
      <SettingRow
        id="tracking.syncEvery"
        hint={tracker && tracking.syncEvery === 'manual' ? 'Nothing syncs until you press Sync now.' : undefined}
        disabled={!tracker && watchlistAt.kind !== 'mdblist-key' && 'No tracker is connected.'}
      >
        <Select<SyncEvery>
          label="Sync"
          value={tracking.syncEvery}
          onChange={(v) => set('tracking', { syncEvery: v })}
          options={[
            { value: 'open', label: 'When ROVE opens' },
            { value: '15', label: 'Every 15 minutes' },
            { value: '30', label: 'Every 30 minutes' },
            { value: '60', label: 'Every hour' },
            { value: 'manual', label: 'Only when asked' },
          ]}
        />
      </SettingRow>

      <SettingRow id="tracking.watchlist" hint={watchlistHint}>
        {watchlistHere > 0 && (
          <Button variant="secondary" size="sm" icon={<Send size={15} />} onClick={() => send('watchlist', watchlistAt)} title={`Adds them to your watchlist on ${placeName(watchlistAt)}. Nothing is removed anywhere.`}>
            Send {count(watchlistHere, 'title')}
          </Button>
        )}
        <Select<WatchlistSetting>
          label="Watchlist"
          value={tracking.watchlist}
          onChange={(v) => v !== tracking.watchlist && changeListPlace('watchlist', v)}
          // What cannot be chosen now is not offered; what is chosen stays listed.
          options={wChoices.filter((c) => !c.unavailable || c.value === tracking.watchlist).map((c) => ({ value: c.value, label: c.value === 'device' ? c.label : `This PC and ${c.label}` }))}
        />
      </SettingRow>

      <SettingRow id="tracking.favourites" hint={favouritesHint}>
        {favouritesHere > 0 && (
          <Button variant="secondary" size="sm" icon={<Send size={15} />} onClick={() => send('favourites', favouritesAt)} title={`Adds them to your favourites on ${placeName(favouritesAt)}. Nothing is removed anywhere.`}>
            Send {count(favouritesHere, 'favourite')}
          </Button>
        )}
        <Segmented<FavouritesSetting>
          label="Favourites"
          value={tracking.favourites}
          onChange={(v) => v !== tracking.favourites && changeListPlace('favourites', v)}
          // What cannot hold favourites is not offered; a choice made earlier stays listed.
          options={fChoices.filter((c) => !c.unavailable || c.value === tracking.favourites).map((c) => ({ value: c.value, label: c.value === 'device' ? c.label : `This PC and ${c.label}` }))}
        />
      </SettingRow>

      <SettingRow id="accounts.dropped">
        <Button variant="secondary" size="sm" disabled={!droppedCount} onClick={() => navigate({ name: 'library', tab: 'dropped' })}>
          {droppedCount ? `View ${count(droppedCount, 'show')}` : 'View'}
        </Button>
      </SettingRow>
    </Group>
  );
}
