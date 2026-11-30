// Settings → Home: everything about Home on one page. The banner, the rows in general, the
// Continue Watching and Upcoming rows, the streaming services Home may have rows for, and at the
// bottom the same list of rows Home shows when it is being edited (screens/home/edit).

import { CONTINUE_ALL } from '../../library/continue';
import { regionName, useWatchRegion } from '../../meta/region';
import { useRecs } from '../../recs/engine';
import { useHiddenCount } from '../../recs/hooks';
import { ServicesPicker } from '../../recs/ServicesPicker';
import { ROW_LENGTHS, UPCOMING_KEY, useHomeLayout, type HeroSecondary, type HeroStyle } from '../../state/homeLayout';
import { BUILT_IN_TMDB_KEY, useKeys } from '../../state/keys';
import { useSettings, type Settings } from '../../state/settings';
import { Button, Segmented, Select, Switch } from '../../ui/controls';
import { RowsEditor } from '../home/edit/RowsEditor';
import { upcomingTitle } from '../home/edit/rows';
import { Group, SettingLink, SettingRow } from './parts';

type HeroSource = Settings['appearance']['heroSource'];
type HomeRows = Settings['homeRows'];

export function HomeSection() {
  const heroEnabled = useHomeLayout((s) => s.heroEnabled);
  const setHeroEnabled = useHomeLayout((s) => s.setHeroEnabled);
  const appearance = useSettings((s) => s.settings.appearance);
  const continuePlays = useSettings((s) => s.settings.playback.continuePlays);
  const rows = useSettings((s) => s.settings.homeRows);
  const starred = useHomeLayout((s) => s.items.filter((i) => i.hero && i.enabled).length);
  const heroStyle = useHomeLayout((s) => s.heroStyle);
  const heroSecondary = useHomeLayout((s) => s.heroSecondary);
  const rowLength = useHomeLayout((s) => s.rowLength);
  const layout = useHomeLayout.getState();
  // The Upcoming row is a row like any other: it is switched on and off in the list of rows.
  const upcoming = useHomeLayout((s) => s.items.find((i) => i.key === UPCOMING_KEY));
  const upcomingOff = upcoming && !upcoming.enabled && 'The Upcoming row is off in Rows on Home.';
  // The second source is never the first one again.
  const second = heroSecondary === appearance.heroSource ? 'none' : heroSecondary;
  const set = useSettings((s) => s.set);
  const change = (patch: Partial<HomeRows>) => set('homeRows', patch);
  const hiddenCount = useHiddenCount();
  const hasTmdbKey = useKeys((s) => !!(s.tmdbApiKey ?? BUILT_IN_TMDB_KEY));
  const region = useWatchRegion();

  // The banner is switched in two places that are kept the same: the Home layout and the appearance settings.
  const bannerOn = heroEnabled && appearance.heroEnabled;
  const bannerOff = !bannerOn && 'The banner is off.';
  const needsTmdb = !hasTmdbKey && (
    <>
      Needs a <SettingLink to="accounts.tmdb">TMDB key</SettingLink>.
    </>
  );

  return (
    <>
      <Group title="Banner" note={`Starred rows fill in when the banner has nothing to show (${starred ? `${starred} starred` : 'none starred, so the first row'}).`}>
        <SettingRow id="appearance.heroEnabled">
          <Switch checked={bannerOn} onChange={(v) => (setHeroEnabled(v), set('appearance', { heroEnabled: v }))} label="Show banner" />
        </SettingRow>
        <SettingRow id="appearance.heroSource" disabled={bannerOff}>
          <Select<HeroSource>
            label="Banner shows"
            value={appearance.heroSource}
            onChange={(v) => set('appearance', { heroSource: v })}
            options={[
              { value: 'auto', label: 'Picks for you' },
              { value: 'continue', label: 'Continue Watching' },
              { value: 'watchlist', label: 'Watchlist' },
            ]}
          />
        </SettingRow>
        <SettingRow id="home.heroSecondary" disabled={bannerOff}>
          <Select<HeroSecondary>
            label="Mix in"
            value={second}
            onChange={(v) => layout.setHeroSecondary(v)}
            options={[
              { value: 'none', label: 'Nothing' },
              { value: 'rows', label: 'Starred rows' },
              ...(appearance.heroSource === 'continue' ? [] : [{ value: 'continue' as const, label: 'Continue Watching' }]),
              ...(appearance.heroSource === 'watchlist' ? [] : [{ value: 'watchlist' as const, label: 'Watchlist' }]),
            ]}
          />
        </SettingRow>
        <SettingRow id="home.heroStyle" disabled={bannerOff}>
          <Segmented<HeroStyle>
            label="Banner style"
            value={heroStyle}
            onChange={(v) => layout.setHeroStyle(v)}
            options={[
              { value: 'full', label: 'Full width' },
              { value: 'card', label: 'Card' },
            ]}
          />
        </SettingRow>
        <SettingRow id="appearance.heroTrailers" disabled={bannerOff || needsTmdb}>
          <Switch checked={appearance.heroTrailers} onChange={(v) => set('appearance', { heroTrailers: v })} label="Banner trailers" />
        </SettingRow>
        <SettingRow id="appearance.heroTrailerStart" disabled={bannerOff || needsTmdb || (!appearance.heroTrailers && 'Banner trailers are off.')}>
          <Segmented
            label="Trailers start"
            value={appearance.heroTrailerStart}
            onChange={(v) => set('appearance', { heroTrailerStart: v })}
            options={[
              { value: 'auto', label: 'By themselves' },
              { value: 'hover', label: 'On hover' },
            ]}
          />
        </SettingRow>
      </Group>

      <Group title="Rows">
        <SettingRow id="home.rowLength">
          <Segmented label="Row length" value={rowLength} onChange={(n) => layout.setRowLength(n)} options={ROW_LENGTHS.map((n) => ({ value: n, label: String(n) }))} />
        </SettingRow>
        <SettingRow id="appearance.smartRows" disabled={needsTmdb}>
          <Switch checked={appearance.smartRows} onChange={(v) => set('appearance', { smartRows: v })} label="Rows made for you" />
        </SettingRow>
        {/* Always drawn, so a search for it lands on something. */}
        <SettingRow id="home.notInterested" hint={hiddenCount > 0 ? `${hiddenCount === 1 ? '1 title is' : `${hiddenCount} titles are`} hidden from the rows made for you.` : 'Nothing hidden.'}>
          <Button variant="secondary" size="sm" disabled={hiddenCount === 0} onClick={() => useRecs.getState().clearHidden()}>
            Allow again
          </Button>
        </SettingRow>
        <SettingRow id="homeRows.hideUnreleased">
          <Switch checked={rows.hideUnreleased} onChange={(v) => change({ hideUnreleased: v })} label="Hide unreleased titles" />
        </SettingRow>
      </Group>

      <Group title="Continue Watching">
        <SettingRow id="homeRows.continueLimit" hint={rows.continueLimit === 0 ? `Up to ${CONTINUE_ALL}. The Library has the rest.` : undefined}>
          <Segmented<HomeRows['continueLimit']>
            label="Titles shown"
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
          <Switch checked={rows.continueAirDates} onChange={(v) => change({ continueAirDates: v })} label="Keep caught-up shows" />
        </SettingRow>
        <SettingRow id="appearance.landscapeContinueWatching">
          <Switch checked={appearance.landscapeContinueWatching} onChange={(v) => set('appearance', { landscapeContinueWatching: v })} label="Wide cards" />
        </SettingRow>
        <SettingRow id="appearance.episodesLeft">
          <Switch checked={appearance.episodesLeft} onChange={(v) => set('appearance', { episodesLeft: v })} label="Episodes left" />
        </SettingRow>
        <SettingRow id="playback.continuePlays">
          <Switch checked={continuePlays} onChange={(v) => set('playback', { continuePlays: v })} label="Play at once" />
        </SettingRow>
      </Group>

      <Group title="Upcoming">
        <SettingRow id="homeRows.upcomingDays" hint={rows.upcomingDays === 7 ? `The row is called ${upcoming?.customTitle || upcomingTitle(7)}.` : undefined} disabled={upcomingOff}>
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
          <Switch checked={rows.upcomingWatchlist} onChange={(v) => change({ upcomingWatchlist: v })} label="Include watchlist" />
        </SettingRow>
        <SettingRow id="homeRows.filmRelease" disabled={upcomingOff || (!rows.upcomingWatchlist && 'Needs Include watchlist.') || needsTmdb}>
          <Segmented<HomeRows['filmRelease']>
            label="Films count from"
            value={rows.filmRelease}
            onChange={(v) => change({ filmRelease: v })}
            options={[
              { value: 'cinema', label: 'Cinema release' },
              { value: 'digital', label: 'Home release' },
            ]}
          />
        </SettingRow>
      </Group>

      <Group
        title="Streaming services"
        note={
          <>
            Adds rows of what is new and popular on them in {regionName(region)} (<SettingLink to="metadata.region">change</SettingLink>). Play still uses your addons and servers.
          </>
        }
      >
        <SettingRow id="homeRows.services" stacked>
          <ServicesPicker />
        </SettingRow>
      </Group>

      {/* The same editor Home opens on itself, with the same dragging and the same keys. */}
      <section className="s-group" data-setting="home.rows">
        <RowsEditor variant="settings" />
        <p className="s-group__note">A starred row feeds the banner.</p>
      </section>
    </>
  );
}
