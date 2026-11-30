// Settings → Accounts → Lists and syncing: where the watchlist and the favourites are kept
// besides this PC, what happens to a show that is dropped, and when the tracker is asked for
// news. What each tracker can hold comes from tracking/destinations.ts.

import { useMemo } from 'react';
import { Send } from 'lucide-react';
import { navigate } from '../../nav/router';
import { useHistory } from '../../state/history';
import { useKeys } from '../../state/keys';
import { useSettings } from '../../state/settings';
import { favouritesChoices, favouritesTarget, syncPlanLine, TRACKER_LISTS, watchlistChoices, watchlistTarget, type FavouritesSetting, type ListContext, type ListTarget, type SyncEvery, type WatchlistSetting } from '../../tracking/destinations';
import { changeListPlace, sendListToPlace, trackerName, useTracker } from '../../tracking/sync';
import { Button, Segmented, Select } from '../../ui/controls';
import { toast } from '../../ui/toast';
import { count } from './format';
import { Group, SettingLink, SettingRow } from './parts';

const placeName = (t: ListTarget) => (t.kind === 'tracker' ? trackerName(t.id) : t.kind === 'mdblist-key' ? 'MDBList' : 'this PC');

/** What moves and what does not when a list is kept somewhere else: said once, under the group. */
const MOVES =
  'Changing where a list is kept moves nothing by itself: the titles on it stay on this PC, and whatever the old place holds stays there. The new place’s own list is added to this one at the next sync. Titles that are only on this PC are sent only when you ask: a Send button appears beside the list when there are some.';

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

  return (
    <Group id="accounts.lists" title="Lists and syncing" note={`Your watchlist, your favourites and the shows you dropped are always kept on this PC. These choices say where else they go. ${MOVES}`}>
      <SettingRow
        id="tracking.syncEvery"
        hint={tracker ? syncPlanLine(tracking.syncEvery) : undefined}
        disabled={!tracker && watchlistAt.kind !== 'mdblist-key' && 'No tracker is connected, so there is nothing to sync with.'}
        stacked
      >
        <Segmented<SyncEvery>
          label="Sync with your tracker"
          value={tracking.syncEvery}
          onChange={(v) => set('tracking', { syncEvery: v })}
          options={[
            { value: 'open', label: 'When ROVE opens' },
            { value: '15', label: 'Every 15 min' },
            { value: '30', label: 'Every 30 min' },
            { value: '60', label: 'Hourly' },
            { value: 'manual', label: 'Only when asked' },
          ]}
        />
      </SettingRow>

      <SettingRow
        id="tracking.watchlist"
        hint={
          <>
            {wChosen.unavailable
              ? `${wChosen.unavailable} Meanwhile your watchlist is kept on this PC only, and changes to it wait here to be sent.`
              : watchlistAt.kind === 'device'
                ? 'Titles you add stay on this PC. Nothing is sent, and no service’s list is merged in.'
                : `Titles you add or remove are sent to ${placeName(watchlistAt)}, and what is on your watchlist there is added here.`}
            {wChoices.filter((c) => c.unavailable && c.value !== tracking.watchlist).map((c) => ` ${c.label}: ${c.unavailable}`)}
            {listNote ? ` ${listNote}` : ''}
          </>
        }
        stacked
      >
        <Select<WatchlistSetting>
          label="Watchlist is kept"
          value={tracking.watchlist}
          onChange={(v) => v !== tracking.watchlist && changeListPlace('watchlist', v)}
          // What cannot be chosen now is not offered (its reason is in the line above); what is chosen stays listed.
          options={wChoices.filter((c) => !c.unavailable || c.value === tracking.watchlist).map((c) => ({ value: c.value, label: c.value === 'device' ? c.label : `This PC and ${c.label}` }))}
        />
        {watchlistHere > 0 && (
          <Button variant="secondary" size="sm" icon={<Send size={15} />} onClick={() => send('watchlist', watchlistAt)} title={`Adds them to your watchlist on ${placeName(watchlistAt)}. Nothing is removed anywhere.`}>
            Send {count(watchlistHere, 'title')} that {watchlistHere === 1 ? 'is' : 'are'} only on this PC
          </Button>
        )}
      </SettingRow>

      <SettingRow
        id="tracking.favourites"
        hint={
          <>
            {favouritesAt.kind === 'tracker'
              ? `Titles you mark with the heart are sent to ${placeName(favouritesAt)}, and your favourites there are added here. ${TRACKER_LISTS[favouritesAt.id].favouritesNote}`
              : tracking.favourites === 'tracker'
                ? `${fChosen.unavailable ?? ''} Your favourites are kept on this PC only.`
                : tracker
                  ? TRACKER_LISTS[tracker].favourites
                    ? `Your favourites are kept on this PC only. ${trackerName(tracker)} can hold them too.`
                    : TRACKER_LISTS[tracker].favouritesNote
                  : 'Your favourites are kept on this PC only. Of the trackers ROVE works with, Trakt has a favourites list; Simkl, MDBList and PublicMetaDB do not have one ROVE can use.'}
          </>
        }
        stacked
      >
        <Segmented<FavouritesSetting> label="Favourites are kept" value={tracking.favourites} onChange={(v) => v !== tracking.favourites && changeListPlace('favourites', v)} // What cannot hold favourites is not offered (the line above says why); a choice made earlier stays listed.
          options={fChoices.filter((c) => !c.unavailable || c.value === tracking.favourites).map((c) => ({ value: c.value, label: c.value === 'device' ? c.label : `This PC and ${c.label}` }))}
        />
        {favouritesHere > 0 && (
          <Button variant="secondary" size="sm" icon={<Send size={15} />} onClick={() => send('favourites', favouritesAt)} title={`Adds them to your favourites on ${placeName(favouritesAt)}. Nothing is removed anywhere.`}>
            Send {count(favouritesHere, 'favourite')} that {favouritesHere === 1 ? 'is' : 'are'} only on this PC
          </Button>
        )}
      </SettingRow>

      <SettingRow
        id="accounts.dropped"
        hint={
          <>
            “Stop watching this show” keeps a show out of Continue Watching, Upcoming and the Calendar until you play it again. {tracker ? TRACKER_LISTS[tracker].droppedNote : 'No tracker is connected, so dropped shows are kept on this PC.'}{' '}
            {droppedCount ? (
              <>
                You have dropped {count(droppedCount, 'show')}: they are listed under <LibraryLink /> → Dropped.
              </>
            ) : (
              'You have not dropped any.'
            )}
          </>
        }
      />
      {!mdblistKey && tracker !== 'mdblist' && (
        <p className="s-seealso">
          To keep your watchlist on MDBList while another service tracks your history, add an MDBList key under <SettingLink to="metadata.mdblistKey">Metadata</SettingLink>.
        </p>
      )}
    </Group>
  );
}

/** A link to the Library, inside a sentence. */
function LibraryLink() {
  return (
    <button type="button" className="s-link" onClick={() => navigate({ name: 'library', tab: 'dropped' })}>
      Library
    </button>
  );
}
