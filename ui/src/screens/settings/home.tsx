// Settings → Home layout: what is a setting and not a place in the layout (the banner and what
// it shows, trailers, the switch for the rows made from history), and under those the same list
// of rows Home shows when it is being edited (screens/home/edit).

import { useRecs } from '../../recs/engine';
import { useHiddenCount } from '../../recs/hooks';
import { ROW_LENGTHS, useHomeLayout, type HeroSecondary, type HeroStyle } from '../../state/homeLayout';
import { BUILT_IN_TMDB_KEY, useKeys } from '../../state/keys';
import { useSettings, type Settings } from '../../state/settings';
import { Button, Segmented, Switch } from '../../ui/controls';
import { RowsEditor } from '../home/edit/RowsEditor';
import { Group, SeeAlso, SettingLink, SettingRow } from './parts';

type HeroSource = Settings['appearance']['heroSource'];

const SOURCE_HINT: Record<HeroSource, string> = {
  auto: 'Picks made for you from what you watch, chosen once a day. With no history to go on (or with the rows made for you off), titles from the rows starred in the list below, or from the first row when none is starred.',
  continue: 'What you are partway through. With nothing in progress, the starred rows fill in.',
  watchlist: 'The newest titles on your watchlist. While it is empty, the starred rows fill in.',
};

const SECOND_HINT: Record<HeroSecondary, string> = {
  none: 'The banner shows one source.',
  rows: 'Every other title comes from the rows starred in the list below.',
  continue: 'Every other title is something you are partway through.',
  watchlist: 'Every other title is from your watchlist, newest first.',
};

export function HomeSection() {
  const heroEnabled = useHomeLayout((s) => s.heroEnabled);
  const setHeroEnabled = useHomeLayout((s) => s.setHeroEnabled);
  const appearance = useSettings((s) => s.settings.appearance);
  const starred = useHomeLayout((s) => s.items.filter((i) => i.hero && i.enabled).length);
  const heroStyle = useHomeLayout((s) => s.heroStyle);
  const heroSecondary = useHomeLayout((s) => s.heroSecondary);
  const rowLength = useHomeLayout((s) => s.rowLength);
  const layout = useHomeLayout.getState();
  // The second source is never the first one again.
  const second = heroSecondary === appearance.heroSource ? 'none' : heroSecondary;
  const set = useSettings((s) => s.set);
  const hiddenCount = useHiddenCount();
  const hasTmdbKey = useKeys((s) => !!(s.tmdbApiKey ?? BUILT_IN_TMDB_KEY));

  // The banner is switched in two places that are kept the same: the Home layout and the appearance settings.
  const bannerOn = heroEnabled && appearance.heroEnabled;
  const bannerOff = !bannerOn && 'The banner is off.';
  const needsTmdb = (what: string) => (
    <>
      {what} come from TMDB, and there is no TMDB key. Add one under <SettingLink to="accounts.tmdb">Accounts</SettingLink>.
    </>
  );

  return (
    <>
      <Group title="Banner">
        <SettingRow id="appearance.heroEnabled">
          <Switch checked={bannerOn} onChange={(v) => (setHeroEnabled(v), set('appearance', { heroEnabled: v }))} label="Show the banner" />
        </SettingRow>
        <SettingRow id="appearance.heroSource" hint={SOURCE_HINT[appearance.heroSource]} disabled={bannerOff}>
          <Segmented<HeroSource>
            label="The banner features"
            value={appearance.heroSource}
            onChange={(v) => set('appearance', { heroSource: v })}
            options={[
              { value: 'auto', label: 'Automatic' },
              { value: 'continue', label: 'Continue Watching' },
              { value: 'watchlist', label: 'My watchlist' },
            ]}
          />
        </SettingRow>
        <SettingRow id="home.heroSecondary" hint={SECOND_HINT[second]} disabled={bannerOff}>
          <Segmented<HeroSecondary>
            label="The banner takes turns with"
            value={second}
            onChange={(v) => layout.setHeroSecondary(v)}
            options={[
              { value: 'none', label: 'Nothing' },
              { value: 'rows', label: 'Starred rows' },
              ...(appearance.heroSource === 'continue' ? [] : [{ value: 'continue' as const, label: 'Continue Watching' }]),
              ...(appearance.heroSource === 'watchlist' ? [] : [{ value: 'watchlist' as const, label: 'My watchlist' }]),
            ]}
          />
        </SettingRow>
        <SettingRow id="home.heroStyle" hint={heroStyle === 'card' ? 'A rounded card set in from the edges of the window, with the rows starting under it.' : 'Edge to edge behind the top of the window, with the first row rising over it.'} disabled={bannerOff}>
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
        <SettingRow id="appearance.heroTrailers" disabled={bannerOff || (!hasTmdbKey && needsTmdb('Trailers'))}>
          <Switch checked={appearance.heroTrailers} onChange={(v) => set('appearance', { heroTrailers: v })} label="Play trailers in the banner" />
        </SettingRow>
        <SettingRow id="appearance.heroTrailerStart" disabled={bannerOff || (!hasTmdbKey && needsTmdb('Trailers')) || (!appearance.heroTrailers && 'Banner trailers are off.')}>
          <Segmented
            label="Banner trailers start"
            value={appearance.heroTrailerStart}
            onChange={(v) => set('appearance', { heroTrailerStart: v })}
            options={[
              { value: 'auto', label: 'By themselves' },
              { value: 'hover', label: 'When pointed at' },
            ]}
          />
        </SettingRow>
      </Group>

      <Group title="Rows">
        <SettingRow id="home.rowLength">
          <Segmented label="Row length" value={rowLength} onChange={(n) => layout.setRowLength(n)} options={ROW_LENGTHS.map((n) => ({ value: n, label: String(n) }))} />
        </SettingRow>
        <SettingRow id="appearance.landscapeContinueWatching">
          <Switch checked={appearance.landscapeContinueWatching} onChange={(v) => set('appearance', { landscapeContinueWatching: v })} label="Wide Continue Watching cards" />
        </SettingRow>
        <SettingRow id="appearance.smartRows" disabled={!hasTmdbKey && needsTmdb('These rows')}>
          <Switch checked={appearance.smartRows} onChange={(v) => set('appearance', { smartRows: v })} label="Rows made for you" />
        </SettingRow>
        {/* Always drawn, so a search for it lands on something: with nothing hidden it says so. */}
        <SettingRow
          id="home.notInterested"
          hint={hiddenCount > 0 ? `${hiddenCount === 1 ? '1 title is' : `${hiddenCount} titles are`} kept out of the rows made for you because you marked ${hiddenCount === 1 ? 'it' : 'them'} Not interested.` : undefined}
          disabled={hiddenCount === 0 && 'Nothing hidden. A title you mark Not interested (right-click it in a row made for you) is kept out of those rows and counted here.'}
        >
          <Button variant="secondary" size="sm" disabled={hiddenCount === 0} onClick={() => useRecs.getState().clearHidden()}>
            {hiddenCount === 0 ? 'Allow again' : `Allow ${hiddenCount === 1 ? 'it' : 'them'} again`}
          </Button>
        </SettingRow>
      </Group>

      {/* The same editor Home opens on itself, with the same dragging and the same keys. */}
      <section className="s-group" data-setting="home.rows">
        <RowsEditor variant="settings" />
        <p className="s-group__note">
          Home shows the rows in this order. A star marks a row the banner takes titles from when it features starred rows ({starred ? `${starred} now` : 'none now, so it uses the first row'}; two at most works best). The same list opens on Home
          itself from any row’s menu.
        </p>
      </section>

      <SeeAlso>
        Poster size, ratings and hover previews are under <SettingLink to="appearance.cardSize">Appearance</SettingLink>.
      </SeeAlso>
    </>
  );
}
