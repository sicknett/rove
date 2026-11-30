// What to offer when a film or a series ends: a few of TMDB's recommendations for the title
// that just played, without anything the profile has already watched or is in the middle of.
// One request, when the ending is near. The choosing is kept apart from the fetching, so it is
// tested by itself.

import type { TmdbKind, TmdbTitleHit } from '../meta/tmdb';
import type { MediaType } from '../state/history';

export interface Suggestion {
  type: MediaType;
  tmdbId: number;
  /** The id Play is asked with; the launch moves it to the title's history id. */
  metaId: string;
  name: string;
  year?: string;
  /** TMDB image paths (not whole links). */
  posterPath?: string;
  backdropPath?: string;
}

export const SUGGESTION_COUNT = 3;

/** TMDB's family and kids genres, for a Kids profile. */
const KID_GENRES = [10751, 10762];

export interface PickOptions {
  /** The kind TMDB was asked about, for results that do not say their own. */
  kind: TmdbKind;
  /** The title that just played: never suggested back. */
  self: number;
  /** Whether the profile has watched, or is watching, this title. */
  seen: (type: MediaType, tmdbId: number) => boolean;
  /** Today as YYYY-MM-DD: a title not out yet cannot be played. */
  today: string;
  kids?: boolean;
  count?: number;
}

/** The first few recommendations that can be offered, in TMDB's order. */
export function pickSuggestions(recs: TmdbTitleHit[], o: PickOptions): Suggestion[] {
  const out: Suggestion[] = [];
  const taken = new Set<string>();
  for (const r of recs) {
    if (!r || typeof r.id !== 'number') continue;
    const kind: TmdbKind = r.media_type === 'movie' || r.media_type === 'tv' ? r.media_type : o.kind;
    const type: MediaType = kind === 'movie' ? 'movie' : 'series';
    const name = (kind === 'movie' ? r.title ?? r.name : r.name ?? r.title)?.trim();
    const date = kind === 'movie' ? r.release_date : r.first_air_date;
    const key = `${type}:${r.id}`;
    if (!name || taken.has(key) || (r.id === o.self && kind === o.kind)) continue;
    // Something to show for it, and something to play: no art, or not out yet, is neither.
    if (!r.backdrop_path && !r.poster_path) continue;
    if (!date || date > o.today) continue;
    if (r.adult) continue;
    if (o.kids && !(r.genre_ids ?? []).some((g) => KID_GENRES.includes(g))) continue;
    if (o.seen(type, r.id)) continue;
    taken.add(key);
    out.push({ type, tmdbId: r.id, metaId: `tmdb:${r.id}`, name, year: date.slice(0, 4), posterPath: r.poster_path ?? undefined, backdropPath: r.backdrop_path ?? undefined });
    if (out.length >= (o.count ?? SUGGESTION_COUNT)) break;
  }
  return out;
}

interface Marked {
  metaId: string;
  type: MediaType;
  tmdbId?: number;
}

/**
 * "Has this profile watched it, or started it?", from its history. A film counts when it is
 * marked watched or has a resume point; a show when any episode of it is. History keeps titles
 * under their IMDb id where it knows one, so `historyId` gives the id a TMDB number is kept under.
 */
export function seenIn(history: { watched: Record<string, Marked>; progress: Record<string, Marked> }, historyId: (type: MediaType, tmdbId: number) => string): (type: MediaType, tmdbId: number) => boolean {
  const byId = new Set<string>();
  const byNumber = new Set<string>();
  for (const e of [...Object.values(history.watched), ...Object.values(history.progress)]) {
    byId.add(`${e.type}:${e.metaId}`);
    if (typeof e.tmdbId === 'number') byNumber.add(`${e.type}:${e.tmdbId}`);
  }
  return (type, tmdbId) => byNumber.has(`${type}:${tmdbId}`) || byId.has(`${type}:tmdb:${tmdbId}`) || byId.has(`${type}:${historyId(type, tmdbId)}`);
}

/** The reason line over the suggestions. */
export function becauseLine(name: string | undefined): string {
  return name?.trim() ? `Because you watched ${name.trim()}` : 'Watch next';
}

/**
 * Where the suggestions may first appear, in seconds: with the credits, as the next-episode card
 * does (`endingAt`), but never over a scene during or after the credits. `mayHaveScene`: one is
 * marked, or nobody could say (credits.ts `CreditsAnswer`); then they wait for the very end of
 * the file (Infinity here; the end of the file brings them up).
 */
export function suggestionsFrom(endingAt: number, mayHaveScene: boolean): number {
  return mayHaveScene ? Infinity : endingAt;
}

export interface ShowInput {
  /** Switched on, and nothing else is queued (a film, or an episode nothing follows). */
  wanted: boolean;
  /** There are some to show. */
  ready: boolean;
  /** The person sent them away for this video. */
  dismissed: boolean;
  /** A sleep timer has stopped playback: its notice is all that shows. */
  sleepStopped: boolean;
  /** The file has ended and is held on its last frame. */
  atEnd: boolean;
  /** The video has reached `suggestionsFrom(…)`. */
  pastStart: boolean;
}

/** Whether the suggestions are on screen. */
export function suggestionsShow(i: ShowInput): boolean {
  return i.wanted && i.ready && !i.dismissed && !i.sleepStopped && (i.atEnd || i.pastStart);
}

/** How long before the ending the one request is made: early enough to be there in time. */
export const SUGGESTIONS_LEAD_SEC = 120;
/** At the end of the file with the suggestions up and nobody choosing, the player closes after this long. */
export const SUGGESTIONS_LINGER_MS = 3 * 60 * 1000;
/** How long the end of the file waits for suggestions that are still on their way. */
export const SUGGESTIONS_WAIT_MS = 2500;
