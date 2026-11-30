// Settings → Appearance: the app's colour and motion, how posters look wherever they appear, and
// hover previews and trailers.

import { trailerLanguage, TMDB_LANGUAGES } from '../../meta/tmdb';
import { DWELL_CHOICES, dwellMs } from '../../media/preview';
import { useSettings, type Settings } from '../../state/settings';
import { Segmented, Select, Switch } from '../../ui/controls';
import { Group, SettingRow, Swatches, type SwatchOption } from './parts';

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
  const trailers = useSettings(() => trailerLanguage());
  const set = useSettings((x) => x.set);
  // Windows can ask every app to keep motion down; ROVE follows it whatever is chosen here.
  const windowsCalm = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const noPreview = a.reduceMotion ? 'Off while Reduce motion is on.' : windowsCalm ? 'Off: Windows is set to show fewer animations.' : null;
  return (
    <>
      <Group title="Look">
        <SettingRow id="appearance.accent">
          <Swatches label="Accent colour" large value={a.accent} options={ACCENTS} onChange={(v) => set('appearance', { accent: v })} />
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
      </Group>

      <Group title="Previews and trailers">
        <SettingRow id="appearance.hoverPreview" disabled={noPreview}>
          <Switch checked={a.hoverPreview} onChange={(v) => set('appearance', { hoverPreview: v })} label="Hover previews" />
        </SettingRow>
        <SettingRow id="appearance.previewDelay" disabled={noPreview ?? (a.hoverPreview ? undefined : 'Hover previews are off.')}>
          <Segmented label="Preview delay" value={dwellMs(a.previewDelay) / 1000} onChange={(v) => set('appearance', { previewDelay: v as Settings['appearance']['previewDelay'] })} options={DELAYS} />
        </SettingRow>
        <SettingRow id="appearance.trailersMuted">
          <Switch checked={a.trailersMuted} onChange={(v) => set('appearance', { trailersMuted: v })} label="Start trailers muted" />
        </SettingRow>
        <SettingRow id="appearance.trailerSource">
          <Segmented label="Trailers from" value={a.trailerSource} onChange={(v) => set('appearance', { trailerSource: v as Settings['appearance']['trailerSource'] })} options={[{ value: 'imdb', label: 'IMDb first' }, { value: 'youtube', label: 'YouTube only' }]} />
        </SettingRow>
        <SettingRow id="appearance.trailerLanguage">
          <Select label="Trailers in" value={trailers} options={TRAILER_LANGUAGES} onChange={(v) => set('appearance', { trailerLanguage: v })} />
        </SettingRow>
      </Group>
    </>
  );
}
