// Settings → Appearance: the app's colour, where the navigation sits, motion, how posters look
// and behave wherever they appear, previews and trailers, the language of what TMDB says, and the
// streaming services the rows on Home may talk about.

import { useQueryClient } from '@tanstack/react-query';
import { regionName, useWatchRegion } from '../../meta/region';
import { TMDB_LANGUAGES, tmdbLanguage, trailerLanguage } from '../../meta/tmdb';
import { DWELL_CHOICES, dwellMs } from '../../media/preview';
import { ServicesPicker } from '../../recs/ServicesPicker';
import { useSettings, type Settings } from '../../state/settings';
import { Segmented, Select, Switch } from '../../ui/controls';
import { Group, SeeAlso, SettingLink, SettingRow, Swatches, type SwatchOption } from './parts';

const ACCENTS: SwatchOption<Settings['appearance']['accent']>[] = [
  { value: 'sage', color: '#9eb7a4', label: 'Sage' },
  { value: 'mist', color: '#9fb3c8', label: 'Mist' },
  { value: 'sand', color: '#cbb48f', label: 'Sand' },
  { value: 'rose', color: '#c99aa6', label: 'Rose' },
  { value: 'sky', color: '#8fc1e3', label: 'Sky' },
];

const DELAYS = DWELL_CHOICES.map((s) => ({ value: s, label: `${s} s` }));

/**
 * The languages a trailer can be asked for in: the languages titles can be shown in, each once
 * (a trailer is in German, not in the German of one country), by their two letters.
 */
const TRAILER_LANGUAGES = (() => {
  const seen = new Set<string>();
  const out: { value: string; label: string }[] = [];
  for (const l of TMDB_LANGUAGES) {
    const code = l.value.slice(0, 2);
    if (seen.has(code)) continue;
    seen.add(code);
    out.push({ value: code, label: l.label.replace(/ \(.*\)$/, '') });
  }
  return out;
})();

export function AppearanceSection() {
  const a = useSettings((x) => x.settings.appearance);
  // Read through the checks meta/tmdb makes, so a value saved by hand that TMDB would not take shows as what is really used.
  const language = useSettings(() => tmdbLanguage());
  const trailers = useSettings(() => trailerLanguage());
  const set = useSettings((x) => x.set);
  const region = useWatchRegion();
  const queries = useQueryClient();
  /**
   * Another language for what TMDB says. Every request made from now on is in it, and its saved
   * answer is filed under it (meta/tmdb). What screens are holding in memory from before is let
   * go, so nothing in the old language stays on show beside the new: all of it but what the
   * addons sent (their catalogs and title pages are in the addon's own language, and are not
   * asked for again on this account).
   */
  const changeLanguage = (language: string) => {
    if (language === tmdbLanguage()) return;
    set('metadata', { language });
    void queries.resetQueries({ predicate: (q) => q.queryKey[0] !== 'meta' && q.queryKey[0] !== 'catalog' });
  };
  // Windows can ask every app to keep motion down; ROVE follows it whatever is chosen here.
  const windowsCalm = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const noPreview = a.reduceMotion ? 'Off while Reduce motion is on.' : windowsCalm ? 'Off because Windows is set to show fewer animations.' : null;
  return (
    <>
      <Group title="App">
        <SettingRow id="appearance.accent">
          <Swatches label="Accent colour" large value={a.accent} options={ACCENTS} onChange={(v) => set('appearance', { accent: v })} />
        </SettingRow>
        <SettingRow id="appearance.navPosition">
          <Segmented
            label="Navigation"
            value={a.navPosition}
            onChange={(v) => set('appearance', { navPosition: v })}
            options={[
              { value: 'left', label: 'Left' },
              { value: 'top', label: 'Top' },
            ]}
          />
        </SettingRow>
        <SettingRow id="appearance.reduceMotion">
          <Switch checked={a.reduceMotion} onChange={(v) => set('appearance', { reduceMotion: v })} label="Reduce motion" />
        </SettingRow>
      </Group>

      <Group title="Posters">
        <SettingRow id="appearance.cardSize">
          <Segmented
            label="Poster size"
            value={a.cardSize}
            onChange={(v) => set('appearance', { cardSize: v })}
            options={[
              { value: 'small', label: 'Small' },
              { value: 'medium', label: 'Medium' },
              { value: 'large', label: 'Large' },
            ]}
          />
        </SettingRow>
        <SettingRow id="appearance.showTitles">
          <Switch checked={a.showTitles} onChange={(v) => set('appearance', { showTitles: v })} label="Titles under posters" />
        </SettingRow>
        <SettingRow id="appearance.showYear">
          <Switch checked={a.showYear} onChange={(v) => set('appearance', { showYear: v })} label="Release year under posters" />
        </SettingRow>
        <SettingRow id="appearance.showRatings">
          <Switch checked={a.showRatings} onChange={(v) => set('appearance', { showRatings: v })} label="Ratings on posters" />
        </SettingRow>
        <SettingRow id="appearance.episodesLeft">
          <Switch checked={a.episodesLeft} onChange={(v) => set('appearance', { episodesLeft: v })} label="Episodes left on Continue Watching" />
        </SettingRow>
      </Group>

      <Group title="Previews and trailers">
        <SettingRow id="appearance.hoverPreview" disabled={noPreview}>
          <Switch checked={a.hoverPreview} onChange={(v) => set('appearance', { hoverPreview: v })} label="Preview on hover" />
        </SettingRow>
        <SettingRow id="appearance.previewDelay" disabled={noPreview ?? (a.hoverPreview ? undefined : 'Preview on hover is off.')}>
          <Segmented label="Open a preview after" value={dwellMs(a.previewDelay) / 1000} onChange={(v) => set('appearance', { previewDelay: v as Settings['appearance']['previewDelay'] })} options={DELAYS} />
        </SettingRow>
        <SettingRow id="appearance.trailersMuted">
          <Switch checked={a.trailersMuted} onChange={(v) => set('appearance', { trailersMuted: v })} label="Start trailers muted" />
        </SettingRow>
        <SettingRow id="appearance.trailerLanguage">
          <Select label="Trailer language" value={trailers} options={TRAILER_LANGUAGES} onChange={(v) => set('appearance', { trailerLanguage: v })} />
        </SettingRow>
      </Group>

      <Group title="Language">
        <SettingRow id="metadata.language">
          <Select label="Titles and descriptions in" value={language} options={TMDB_LANGUAGES} onChange={changeLanguage} />
        </SettingRow>
      </Group>

      <Group
        title="Your streaming services"
        note={
          <>
            Looked up in {regionName(region)}, the country <SettingLink to="metadata.region">Where to watch</SettingLink> uses. With none chosen, Home has no rows about services.
          </>
        }
      >
        <SettingRow id="homeRows.services" stacked>
          <ServicesPicker />
        </SettingRow>
      </Group>

      <SeeAlso>
        The banner, its trailers and the rows on Home are under <SettingLink to="appearance.heroEnabled">Home layout</SettingLink>.
      </SeeAlso>
    </>
  );
}
