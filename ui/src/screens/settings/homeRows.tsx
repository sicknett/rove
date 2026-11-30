// Settings → Home layout: the rows that come from what the profile watches. How many titles
// Continue Watching shows and whether it keeps shows that wait for an episode; the Upcoming row
// (on or off, how far it looks ahead, whether the watchlist counts, when a film counts as out);
// and whether titles that are not out yet are kept off Home.

import { UPCOMING_KEY, useHomeLayout } from '../../state/homeLayout';
import { BUILT_IN_TMDB_KEY, useKeys } from '../../state/keys';
import { useSettings, type Settings } from '../../state/settings';
import { Segmented, Switch } from '../../ui/controls';
import { CONTINUE_ALL } from '../../library/continue';
import { upcomingTitle } from '../home/edit/rows';
import { Group, SettingLink, SettingRow } from './parts';

type HomeRows = Settings['homeRows'];

const AHEAD_HINT: Record<HomeRows['upcomingDays'], string> = {
  7: 'Today and the six days after it. With a week chosen the row is called Airing this week.',
  14: 'Today and the thirteen days after it.',
  30: 'The next thirty days.',
  0: 'Everything that has a date, however far off. Shows are listed by their next episode, so a show back next year is at the end.',
};

export function HomeRowOptions() {
  const rows = useSettings((s) => s.settings.homeRows);
  const set = useSettings((s) => s.set);
  const change = (patch: Partial<HomeRows>) => set('homeRows', patch);
  // The Upcoming row is a row like any other: its switch is its place in the layout, the same
  // one the list of rows below and Home's own editor show.
  const upcoming = useHomeLayout((s) => s.items.find((i) => i.key === UPCOMING_KEY));
  const setRow = useHomeLayout((s) => s.setRow);
  const upcomingOn = upcoming?.enabled ?? true;
  const upcomingOff = !upcomingOn && 'The Upcoming row is off.';
  const hasTmdbKey = useKeys((s) => !!(s.tmdbApiKey ?? BUILT_IN_TMDB_KEY));
  const name = upcoming?.customTitle || upcomingTitle(rows.upcomingDays);

  return (
    <>
      <Group title="Continue Watching">
        <SettingRow id="homeRows.continueLimit" hint={rows.continueLimit === 0 ? `Everything in progress, up to ${CONTINUE_ALL} on Home. The Library’s Continue Watching has the rest.` : `The ${rows.continueLimit} most recent. The Library’s Continue Watching has all of them.`}>
          <Segmented<HomeRows['continueLimit']>
            label="Continue Watching shows"
            value={rows.continueLimit}
            onChange={(v) => change({ continueLimit: v })}
            options={[
              { value: 0, label: 'All' },
              { value: 10, label: '10' },
              { value: 20, label: '20' },
              { value: 30, label: '30' },
            ]}
          />
        </SettingRow>
        <SettingRow id="homeRows.continueAirDates">
          <Switch checked={rows.continueAirDates} onChange={(v) => change({ continueAirDates: v })} label="Keep shows that are waiting for an episode" />
        </SettingRow>
      </Group>

      <Group title="Upcoming" note="One row for what is coming: the next episode of each show you are watching, with the day it airs. It shows nothing, not even its name, on a day when nothing is coming. Move or rename it in the list of rows below.">
        <SettingRow id="home.upcoming" label={`Show ${name} on Home`}>
          <Switch checked={upcomingOn} disabled={!upcoming} onChange={(v) => setRow(UPCOMING_KEY, { enabled: v })} label={`Show ${name} on Home`} />
        </SettingRow>
        <SettingRow id="homeRows.upcomingDays" hint={AHEAD_HINT[rows.upcomingDays]} disabled={upcomingOff}>
          <Segmented<HomeRows['upcomingDays']>
            label="Look ahead"
            value={rows.upcomingDays}
            onChange={(v) => change({ upcomingDays: v })}
            options={[
              { value: 7, label: 'A week' },
              { value: 14, label: 'Two weeks' },
              { value: 30, label: 'A month' },
              { value: 0, label: 'No limit' },
            ]}
          />
        </SettingRow>
        <SettingRow id="homeRows.upcomingWatchlist" disabled={upcomingOff}>
          <Switch checked={rows.upcomingWatchlist} onChange={(v) => change({ upcomingWatchlist: v })} label="Include my watchlist" />
        </SettingRow>
        <SettingRow
          id="homeRows.filmRelease"
          disabled={
            upcomingOff ||
            (!rows.upcomingWatchlist && 'Films come from your watchlist, which is not included.') ||
            (!hasTmdbKey && (
              <>
                Release dates of films come from TMDB, and there is no TMDB key. Add one under <SettingLink to="accounts.tmdb">Accounts</SettingLink>.
              </>
            ))
          }
        >
          <Segmented<HomeRows['filmRelease']>
            label="A film counts as out"
            value={rows.filmRelease}
            onChange={(v) => change({ filmRelease: v })}
            options={[
              { value: 'cinema', label: 'In cinemas' },
              { value: 'digital', label: 'At home' },
            ]}
          />
        </SettingRow>
      </Group>

      <Group title="Releases">
        <SettingRow id="homeRows.hideUnreleased">
          <Switch checked={rows.hideUnreleased} onChange={(v) => change({ hideUnreleased: v })} label="Hide what is not out yet" />
        </SettingRow>
      </Group>
    </>
  );
}
