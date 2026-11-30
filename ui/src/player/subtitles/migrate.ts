// Subtitle and language settings as 0.3.1 and earlier saved them, read as the choices that
// replaced them. Runs on every load (state/settings mergeSettings), on the merged settings and
// the document they came from, and changes nothing in settings that already have today's shape.
//
//   languages.subtitleMode 'foreign'      -> 'auto' (the same rule under its new name)
//   languages.stripSdh true / false       -> subtitleType 'standard' (the only other choice then
//                                            was "no preference"; nobody could prefer SDH)
//   subtitleStyle.bold true / false       -> weight 'bold' / 'regular'
//   subtitleStyle.background 'shadow'     -> edge 'outline' + background 'shadow' at 60 %
//   subtitleStyle.background 'none'       -> edge 'outline' + background 'none'
//   subtitleStyle.background 'box'        -> edge 'none' + background 'box' at 70 % (the box
//                                            took the outline's place, and was that dark)
//   subtitleStyle.outlineSize 0           -> edge 'none' (0 used to remove the outline)

import type { Settings, SubtitleSourceId } from '../../state/settings';

/** The web sources ROVE knows, in the order a new profile starts with. */
export const SUBTITLE_SOURCE_IDS: SubtitleSourceId[] = ['opensubtitles', 'subdl'];

const DEFAULT_THICKNESS = 2.5;
export const THICKNESS_MIN = 0.5;
export const THICKNESS_MAX = 6;
export const DELAY_LIMIT_MS = 10000;

const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);
const clamp = (value: unknown, min: number, max: number, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback);

/** The saved list with unknown and repeated entries dropped and any source it lacks added at the end, switched on. */
export function tidySources(saved: unknown): Settings['languages']['onlineSources'] {
  const out: Settings['languages']['onlineSources'] = [];
  for (const entry of Array.isArray(saved) ? saved : []) {
    const id = (entry as { id?: unknown } | null)?.id as SubtitleSourceId;
    if (!SUBTITLE_SOURCE_IDS.includes(id) || out.some((s) => s.id === id)) continue;
    out.push({ id, on: (entry as { on?: unknown }).on !== false });
  }
  for (const id of SUBTITLE_SOURCE_IDS) if (!out.some((s) => s.id === id)) out.push({ id, on: true });
  return out;
}

export function migrateSubtitleSettings(out: Settings, stored: Partial<Settings> | null): void {
  const l = out.languages as Settings['languages'] & { stripSdh?: unknown };
  const savedLanguages = (stored?.languages ?? {}) as Record<string, unknown>;
  l.subtitleMode = savedLanguages.subtitleMode === 'foreign' ? 'auto' : oneOf(l.subtitleMode, ['off', 'forced', 'auto', 'always'], 'forced');
  l.subtitleType = oneOf(l.subtitleType, ['standard', 'sdh', 'forced'], 'standard');
  l.animeAudio = oneOf(l.animeAudio, ['original', 'dub'], 'dub');
  l.onlineSources = tidySources(l.onlineSources);
  l.onlineAuto = l.onlineAuto === true;
  if (!Array.isArray(l.audio)) l.audio = [];
  if (!Array.isArray(l.subtitles)) l.subtitles = [];
  delete l.stripSdh;

  const st = out.subtitleStyle as Settings['subtitleStyle'] & { bold?: unknown };
  const savedStyle = stored?.subtitleStyle as Record<string, unknown> | undefined;
  // A style saved before the edge was a choice of its own: the background and the outline width said it.
  const old = !!savedStyle && !('edge' in savedStyle);
  st.background = oneOf(st.background, ['none', 'shadow', 'box'], 'shadow');
  const hadOutline = typeof st.outlineSize === 'number' && st.outlineSize > 0;
  if (old) {
    st.edge = st.background === 'box' || !hadOutline ? 'none' : 'outline';
    if (!('backgroundOpacity' in savedStyle)) st.backgroundOpacity = st.background === 'box' ? 70 : 60;
    if (!('weight' in savedStyle)) st.weight = st.bold === true ? 'bold' : 'regular';
  }
  st.edge = oneOf(st.edge, ['none', 'outline', 'shadow', 'both'], 'outline');
  st.weight = oneOf(st.weight, ['regular', 'medium', 'bold'], 'regular');
  st.outlineSize = hadOutline ? clamp(st.outlineSize, THICKNESS_MIN, THICKNESS_MAX, DEFAULT_THICKNESS) : DEFAULT_THICKNESS;
  st.backgroundOpacity = Math.round(clamp(st.backgroundOpacity, 0, 100, 60));
  st.delayMs = Math.round(clamp(st.delayMs, -DELAY_LIMIT_MS, DELAY_LIMIT_MS, 0));
  st.keepStyling = st.keepStyling !== false;
  delete st.bold;
}
