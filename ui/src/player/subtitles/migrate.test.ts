import { describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/native', () => ({
  docs: { read: async () => null, write: async () => undefined, remove: async () => undefined },
  secrets: { read: async () => null, write: async () => undefined, remove: async () => undefined },
  debouncedWriter: () => ({ save: () => undefined, flush: async () => undefined }),
}));

const { DEFAULT_SETTINGS, mergeSettings } = await import('../../state/settings');
const { subtitleMpvProps } = await import('../prefs');
const { subtitlePreview, SUBTITLE_FONTS, PREVIEW_SCALE } = await import('./preview');
const { tidySources } = await import('./migrate');
type Settings = typeof DEFAULT_SETTINGS;

/** The subtitle and language settings exactly as 0.3.1 saved them (its defaults). */
const V031 = {
  languages: { audio: ['en'], subtitles: ['en'], subtitleMode: 'forced', stripSdh: false },
  subtitleStyle: { size: 46, color: '#F2F2F2', outlineColor: '#000000', outlineSize: 2.5, background: 'shadow', bold: false, marginY: 48, font: 'Segoe UI' },
};
const load = (languages: object = {}, subtitleStyle: object = {}) =>
  mergeSettings({ languages: { ...V031.languages, ...languages }, subtitleStyle: { ...V031.subtitleStyle, ...subtitleStyle } } as unknown as Partial<Settings>);

describe('settings saved by 0.3.1', () => {
  it('load as today’s defaults when they were 0.3.1’s defaults', () => {
    const s = load();
    expect(s.languages).toEqual(DEFAULT_SETTINGS.languages);
    expect(s.subtitleStyle).toEqual(DEFAULT_SETTINGS.subtitleStyle);
    expect(s).toEqual(DEFAULT_SETTINGS);
  });

  it('read each "turn subtitles on" value as the same rule', () => {
    expect(load({ subtitleMode: 'foreign' }).languages.subtitleMode).toBe('auto');
    expect(load({ subtitleMode: 'forced' }).languages.subtitleMode).toBe('forced');
    expect(load({ subtitleMode: 'always' }).languages.subtitleMode).toBe('always');
    expect(load({ subtitleMode: 'off' }).languages.subtitleMode).toBe('off');
    expect(load({ subtitleMode: 'nonsense' }).languages.subtitleMode).toBe('forced');
  });

  it('fold "prefer subtitles without sound descriptions" into the kind of subtitles', () => {
    for (const stripSdh of [true, false]) {
      const l = load({ stripSdh }).languages;
      expect(l.subtitleType).toBe('standard');
      expect(l).not.toHaveProperty('stripSdh');
    }
  });

  it('read the bold switch as a weight', () => {
    expect(load({}, { bold: true }).subtitleStyle.weight).toBe('bold');
    expect(load({}, { bold: false }).subtitleStyle.weight).toBe('regular');
    expect(load({}, { bold: true }).subtitleStyle).not.toHaveProperty('bold');
  });

  it('read "Shadow" as an outline with the soft shadow behind it, at the 60 % it was', () => {
    expect(load({}, { background: 'shadow' }).subtitleStyle).toMatchObject({ edge: 'outline', background: 'shadow', backgroundOpacity: 60, outlineSize: 2.5 });
  });

  it('read "Outline" as an outline with nothing behind', () => {
    expect(load({}, { background: 'none', outlineSize: 4 }).subtitleStyle).toMatchObject({ edge: 'outline', background: 'none', outlineSize: 4 });
  });

  it('read "Box" as a box at the 70 % it was, with no outline, as it was drawn', () => {
    const st = load({}, { background: 'box', outlineSize: 4 }).subtitleStyle;
    expect(st).toMatchObject({ edge: 'none', background: 'box', backgroundOpacity: 70, outlineSize: 4 });
    expect(Object.fromEntries(subtitleMpvProps(st))).toMatchObject({ 'sub-border-style': 'background-box', 'sub-border-size': 0, 'sub-back-color': '#B3000000' });
  });

  it('read an outline width of 0 as no edge, and put the thickness back to a usable one', () => {
    expect(load({}, { background: 'none', outlineSize: 0 }).subtitleStyle).toMatchObject({ edge: 'none', outlineSize: 2.5, background: 'none' });
    expect(load({}, { background: 'shadow', outlineSize: 0 }).subtitleStyle).toMatchObject({ edge: 'none', background: 'shadow' });
  });

  it('keep everything else that was chosen', () => {
    const s = load({ audio: ['ja', 'en'], subtitles: ['pt'] }, { size: 68, color: '#FFE873', outlineColor: '#0B1B3A', marginY: 100, font: 'Verdana' });
    expect(s.languages).toMatchObject({ audio: ['ja', 'en'], subtitles: ['pt'] });
    expect(s.subtitleStyle).toMatchObject({ size: 68, color: '#FFE873', outlineColor: '#0B1B3A', marginY: 100, font: 'Verdana' });
    // What 0.3.1 did not have starts at its default.
    expect(s.languages).toMatchObject({ animeAudio: 'dub', onlineAuto: false });
    expect(s.subtitleStyle).toMatchObject({ delayMs: 0, keepStyling: true });
  });

  it('load a partial document, as a shared setup writes one', () => {
    const s = mergeSettings({ subtitleStyle: { size: 60 } } as unknown as Partial<Settings>);
    expect(s.subtitleStyle).toEqual({ ...DEFAULT_SETTINGS.subtitleStyle, size: 60 });
    expect(mergeSettings({ languages: { audio: ['fr'] } } as unknown as Partial<Settings>).languages).toEqual({ ...DEFAULT_SETTINGS.languages, audio: ['fr'] });
  });
});

describe('settings saved by this version', () => {
  it('load back exactly as saved', () => {
    const saved: Settings = structuredClone(DEFAULT_SETTINGS);
    saved.languages = { audio: ['ja', 'en'], subtitles: ['pt-BR', 'en'], subtitleMode: 'auto', subtitleType: 'sdh', animeAudio: 'original', onlineSources: [{ id: 'subdl', on: true }, { id: 'opensubtitles', on: false }], onlineAuto: true };
    saved.subtitleStyle = { size: 56, color: '#FFFFFF', outlineColor: '#2B2B2B', outlineSize: 0.5, edge: 'both', background: 'box', backgroundOpacity: 0, weight: 'medium', marginY: 20, font: 'Georgia', delayMs: -250, keepStyling: false };
    const loaded = mergeSettings(JSON.parse(JSON.stringify(saved)) as Settings);
    expect(loaded).toEqual(saved);
    // And loading what was loaded changes nothing more.
    expect(mergeSettings(loaded)).toEqual(saved);
  });

  it('does not take a box with an outline for an old "Box"', () => {
    const st = mergeSettings({ subtitleStyle: { ...DEFAULT_SETTINGS.subtitleStyle, background: 'box', edge: 'outline' } }).subtitleStyle;
    expect(st.edge).toBe('outline');
  });

  it('puts values from elsewhere that make no sense back in range', () => {
    const s = mergeSettings({
      languages: { ...DEFAULT_SETTINGS.languages, subtitleType: 'x', animeAudio: 7, onlineAuto: 'yes', audio: 'en' },
      subtitleStyle: { ...DEFAULT_SETTINGS.subtitleStyle, edge: 'glow', weight: 900, outlineSize: 40, backgroundOpacity: 250, delayMs: 9e9, keepStyling: 0, background: 'fog' },
    } as unknown as Partial<Settings>);
    expect(s.languages).toMatchObject({ subtitleType: 'standard', animeAudio: 'dub', onlineAuto: false, audio: [] });
    expect(s.subtitleStyle).toMatchObject({ edge: 'outline', weight: 'regular', outlineSize: 6, backgroundOpacity: 100, delayMs: 10000, keepStyling: true, background: 'shadow' });
  });

  it('keeps the order of the sources, drops what it does not know, and adds a source it lacks', () => {
    expect(tidySources([{ id: 'subdl', on: false }, { id: 'opensubtitles', on: true }])).toEqual([{ id: 'subdl', on: false }, { id: 'opensubtitles', on: true }]);
    expect(tidySources([{ id: 'subdl', on: true }, { id: 'gone', on: true }, { id: 'subdl', on: false }, null, 'x'])).toEqual([{ id: 'subdl', on: true }, { id: 'opensubtitles', on: true }]);
    expect(tidySources(undefined)).toEqual(DEFAULT_SETTINGS.languages.onlineSources);
    expect(mergeSettings({ languages: { ...DEFAULT_SETTINGS.languages, onlineSources: [] } }).languages.onlineSources).toEqual(DEFAULT_SETTINGS.languages.onlineSources);
  });
});

describe('the preview, drawn from the same look the player is sent', () => {
  const style = (patch: Partial<Settings['subtitleStyle']> = {}) => ({ ...DEFAULT_SETTINGS.subtitleStyle, ...patch });

  it('draws at half the player’s scale, with the face at the size mpv gives it', () => {
    const p = subtitlePreview(style({ size: 46, marginY: 48 }));
    expect(PREVIEW_SCALE).toBe(0.5);
    // Segoe UI is drawn at 0.752 of a page's size for the same number.
    expect(p.fontSize).toBeCloseTo(46 * 0.5 * 0.752, 5);
    expect(p.lift).toBe(24);
    expect(p.fontFamily).toBe("'Segoe UI', sans-serif");
    expect(subtitlePreview(style({ font: 'Arial', size: 40 })).fontSize).toBeCloseTo(40 * 0.5 * 0.893, 5);
    // A font ROVE does not list still gets a size, and its own family.
    expect(subtitlePreview(style({ font: "Comic's Sans" })).fontFamily).toBe("'Comics Sans', sans-serif");
    for (const f of SUBTITLE_FONTS) expect(f.scale).toBeGreaterThan(0.7);
  });

  it('shows the weight the player draws: medium only where the face has one', () => {
    expect(subtitlePreview(style({ weight: 'medium' })).fontWeight).toBe(600);
    expect(subtitlePreview(style({ weight: 'medium', font: 'Arial' })).fontWeight).toBe(400);
    expect(subtitlePreview(style({ weight: 'bold', font: 'Arial' })).fontWeight).toBe(700);
  });

  it('shows the default: an outline, and a soft shadow down and to the right', () => {
    const p = subtitlePreview(style());
    // A stroke is centred on the letters' edge, so it is twice the outline to reach as far out.
    expect(p.outline).toEqual({ strokeWidth: 2.5, color: '#000000' });
    expect(p.shadow).toEqual({ strokeWidth: 2.5, offset: 1, opacity: 0.6 });
    // mpv's blur of 1 is a Gaussian of 2.08 px at full scale: half that here.
    expect(p.blur).toBeCloseTo(1.04, 5);
    expect(p.box).toBeNull();
  });

  it('shows every edge and background the way mpv is told to draw them', () => {
    const none = subtitlePreview(style({ edge: 'none', background: 'none' }));
    expect(none).toMatchObject({ outline: null, shadow: null, blur: 0, box: null });
    const hard = subtitlePreview(style({ edge: 'both', background: 'none', outlineSize: 4 }));
    expect(hard).toMatchObject({ outline: { strokeWidth: 4 }, shadow: { strokeWidth: 4, offset: 2, opacity: 1 }, blur: 0 });
    // A soft shadow with no outline: the shadow still spreads, and no outline is drawn.
    const halo = subtitlePreview(style({ edge: 'none', background: 'shadow', backgroundOpacity: 80 }));
    expect(halo.outline).toBeNull();
    expect(halo.shadow).toEqual({ strokeWidth: 2.5, offset: 1, opacity: 0.8 });
    expect(halo.blur).toBeGreaterThan(0);
    const box = subtitlePreview(style({ edge: 'both', background: 'box', backgroundOpacity: 70, outlineSize: 2 }));
    // The panel is padded by 4, and reaches out by the outline as well: (4 + 2) at half scale.
    expect(box).toMatchObject({ box: { pad: 3, opacity: 0.7 }, shadow: null, outline: { strokeWidth: 2 }, blur: 0 });
    expect(subtitlePreview(style({ edge: 'none', background: 'box' })).box).toEqual({ pad: 2, opacity: 0.6 });
  });
});
