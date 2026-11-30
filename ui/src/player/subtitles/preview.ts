// The Settings preview of the subtitle look, as numbers for a drawing. It is worked out from
// the same description the player's values come from (prefs.ts `subtitleLook`), so a choice
// cannot show one thing here and send another to mpv.

import { DEFAULT_SUBTITLE_FONT, subtitleFont } from '../../state/settings';
import { SOFT_BLUR_SIGMA, subtitleLook, type SubtitleStyle } from '../prefs';

/**
 * The faces offered: good subtitle fonts that come with Windows, so the player always has them.
 * `scale` is how large mpv draws the face against a web page at the same number: libass sizes a
 * font by its whole line height, a page by its em square. Measured for each face on frames from
 * the libmpv ROVE ships (cap height at `sub-font-size=400` over the page's at 400 px).
 */
export const SUBTITLE_FONTS: { value: string; label: string; detail?: string; css: string; scale: number }[] = [
  { value: DEFAULT_SUBTITLE_FONT, label: 'Segoe UI', detail: 'Clean, the Windows look', css: "'Segoe UI', sans-serif", scale: 0.752 },
  { value: 'Arial', label: 'Arial', detail: 'The classic subtitle face', css: 'Arial, sans-serif', scale: 0.893 },
  { value: 'Verdana', label: 'Verdana', detail: 'Wide and open, easy from the sofa', css: 'Verdana, sans-serif', scale: 0.82 },
  { value: 'Trebuchet MS', label: 'Trebuchet', detail: 'Friendly, a little rounder', css: "'Trebuchet MS', sans-serif", scale: 0.86 },
  { value: 'Bahnschrift', label: 'Bahnschrift', detail: 'Narrow and modern', css: 'Bahnschrift, sans-serif', scale: 0.82 },
  { value: 'Georgia', label: 'Georgia', detail: 'Serif, like a film print', css: 'Georgia, serif', scale: 0.87 },
  { value: 'Consolas', label: 'Consolas', detail: 'Typewriter spacing', css: 'Consolas, monospace', scale: 0.852 },
];

/** For a font saved from elsewhere, whose proportions are not known: about the middle of the others. */
const UNKNOWN_FONT_SCALE = 0.85;

/** The preview is drawn at half the size the player draws at a 720-high picture. */
export const PREVIEW_SCALE = 0.5;

export interface SubtitlePreview {
  fontFamily: string;
  fontWeight: number;
  /** In page pixels. */
  fontSize: number;
  fill: string;
  /** How far the bottom of the line sits above the bottom of the picture. */
  lift: number;
  /** The visible border: a stroke this wide, centred on the letters' edge (so twice the outline). */
  outline: { strokeWidth: number; color: string } | null;
  /** The copy behind: letters grown by the border, moved down and right. */
  shadow: { strokeWidth: number; offset: number; opacity: number } | null;
  /** Standard deviation of the blur on outline and shadow; 0 for hard edges. */
  blur: number;
  box: { pad: number; opacity: number } | null;
}

export function subtitlePreview(st: SubtitleStyle, scale = PREVIEW_SCALE): SubtitlePreview {
  const look = subtitleLook(st);
  const family = subtitleFont(st.font);
  const known = SUBTITLE_FONTS.find((f) => f.value === family);
  return {
    fontFamily: known?.css ?? `'${family.replace(/['\\]/g, '')}', sans-serif`,
    fontWeight: look.face.cssWeight,
    fontSize: look.size * scale * (known?.scale ?? UNKNOWN_FONT_SCALE),
    fill: look.color,
    lift: look.marginY * scale,
    outline: look.outline.visible && look.outline.size > 0 ? { strokeWidth: look.outline.size * 2 * scale, color: look.outline.color } : null,
    shadow: look.shadow ? { strokeWidth: look.outline.size * 2 * scale, offset: look.shadow.offset * scale, opacity: look.shadow.opacity } : null,
    blur: look.blur > 0 ? look.blur * SOFT_BLUR_SIGMA * scale : 0,
    // mpv's panel reaches past the line's own box by its padding and, when there is one, by the outline.
    box: look.box ? { pad: (look.box.pad + (look.outline.visible ? look.outline.size : 0)) * scale, opacity: look.box.opacity } : null,
  };
}
