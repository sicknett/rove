// Who the banner names under a title's description: the first few of its cast, each with a small
// round portrait. Read from the credits that came with the one request the banner makes for the
// title on show; nothing more is asked for.

import { tmdbImage, type TmdbDetails } from '../../meta/tmdb';

/** How many of a title's cast the banner names. */
export const HERO_CAST = 3;

export interface HeroPerson {
  id: number;
  name: string;
  /** A small portrait, when TMDB has one. */
  face?: string;
}

/**
 * The first few of a title's cast, in billing order, as TMDB's credits list them. Someone listed
 * twice (two parts in one film) is named once; an entry without a name is passed over.
 */
export function heroCast(d: TmdbDetails | null | undefined, count = HERO_CAST): HeroPerson[] {
  const out: HeroPerson[] = [];
  const cast = [...(d?.credits?.cast ?? [])].map((p, i) => ({ p, i })).sort((a, b) => (a.p.order ?? 999) - (b.p.order ?? 999) || a.i - b.i);
  for (const { p } of cast) {
    if (out.length >= count) break;
    if (!p?.name?.trim() || out.some((x) => x.id === p.id)) continue;
    out.push({ id: p.id, name: p.name.trim(), face: tmdbImage(p.profile_path, 'w185') });
  }
  return out;
}

/** "Pedro Pascal" -> "PP": what stands in for a portrait TMDB does not have. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? '') + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase();
}
