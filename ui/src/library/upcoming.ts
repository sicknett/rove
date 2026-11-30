// What is about to air for the shows a profile follows, and what is about to come out from its
// watchlist: the sums behind Home's Upcoming row, the Calendar's list of shows, the air date on
// a Continue Watching card and the new-episode notification. No page, no React, no requests:
// the shows' metadata is handed in (library/useFollowed.ts fetches it once for all of them).

import type { MediaType } from '../state/history';
import { airTime, hasAirClock } from './continue';
import type { EpisodeRef } from './episodes';

export const DAY = 24 * 3600 * 1000;

// ---------- Days ----------

/** The calendar day a moment falls on, somewhere: year, month (0 to 11) and day of the month. */
export type Zone = (ms: number) => { y: number; m: number; d: number };

/** This PC's own time zone, summer time included. */
export const localZone: Zone = (ms) => {
  const x = new Date(ms);
  return { y: x.getFullYear(), m: x.getMonth(), d: x.getDate() };
};

/** A zone a fixed number of minutes east of UTC (negative: west). For checking the sums anywhere. */
export const fixedZone =
  (offsetMinutes: number): Zone =>
  (ms) => {
    const x = new Date(ms + offsetMinutes * 60000);
    return { y: x.getUTCFullYear(), m: x.getUTCMonth(), d: x.getUTCDate() };
  };

const dayNumber = (ms: number, zone: Zone) => {
  const { y, m, d } = zone(ms);
  return Math.round(Date.UTC(y, m, d) / DAY);
};

/**
 * Whole calendar days from the day of `now` to the day of `at`: 0 today, 1 tomorrow, -1
 * yesterday. By the calendar, not by hours: at 23:59 something airing at 00:01 is tomorrow, and
 * a day with 23 or 25 hours in it is still one day.
 */
export function daysAhead(at: number, now: number, zone: Zone = localZone): number {
  return dayNumber(at, zone) - dayNumber(now, zone);
}

/**
 * The day something airs, the way a person would say it: Today, Tomorrow, the name of the day
 * for the rest of the coming week, a date after that (with the year when it is another year).
 */
export function dayWord(at: number, now: number, zone: Zone = localZone, locale?: string): string {
  const ahead = daysAhead(at, now, zone);
  if (ahead === 0) return 'Today';
  if (ahead === 1) return 'Tomorrow';
  if (ahead === -1) return 'Yesterday';
  // Named from the calendar day itself, so the name is the same whatever zone this runs in.
  const day = zone(at);
  const noon = Date.UTC(day.y, day.m, day.d, 12);
  if (ahead >= 2 && ahead <= 6) return new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(noon);
  const sameYear = day.y === zone(now).y;
  return new Intl.DateTimeFormat(locale, sameYear ? { day: 'numeric', month: 'long', timeZone: 'UTC' } : { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(noon);
}

/** Whether `at` falls in the days looked at: today and the `days - 1` after it. 0 days is no limit ahead. */
export function inDays(at: number, now: number, days: number, zone: Zone = localZone): boolean {
  const ahead = daysAhead(at, now, zone);
  return ahead >= 0 && (days <= 0 || ahead < days);
}

// ---------- The shows that are followed ----------

export interface FollowedShow {
  id: string;
  /** Something of it was watched or started. */
  watching: boolean;
  /** It is on the watchlist. */
  listed: boolean;
  /** The latest sign of interest: a watch, a position saved, or being put on the list. */
  at: number;
}

interface Activity {
  watched: Record<string, { metaId: string; type: MediaType; at: number }>;
  progress: Record<string, { metaId: string; type: MediaType; updatedAt: number }>;
  library: Record<string, { metaId: string; type: MediaType; addedAt: number }>;
  /** Shows the profile stopped watching (state/history `dropped`), by title key. */
  dropped?: Record<string, { metaId: string }>;
}

/** The Calendar and the Upcoming row ask about this many shows at most, the most recent first. */
export const FOLLOW_LIMIT = 60;

/**
 * The shows a profile follows: every show with something watched or started, and every show on
 * the watchlist, most recent interest first. A dropped show is not followed.
 */
export function followedShows({ watched, progress, library, dropped = {} }: Activity, limit = FOLLOW_LIMIT): FollowedShow[] {
  const gone = new Set(Object.values(dropped).map((d) => d.metaId));
  const shows = new Map<string, FollowedShow>();
  const note = (id: string, at: number, how: 'watching' | 'listed') => {
    if (gone.has(id)) return;
    const s = shows.get(id) ?? { id, watching: false, listed: false, at: 0 };
    s[how] = true;
    s.at = Math.max(s.at, at || 0);
    shows.set(id, s);
  };
  for (const w of Object.values(watched)) if (w.type === 'series') note(w.metaId, w.at, 'watching');
  for (const p of Object.values(progress)) if (p.type === 'series') note(p.metaId, p.updatedAt, 'watching');
  for (const l of Object.values(library)) if (l.type === 'series') note(l.metaId, l.addedAt, 'listed');
  return [...shows.values()].sort((a, b) => b.at - a.at).slice(0, limit);
}

// ---------- What is about to air ----------

export interface UpcomingItem {
  /** Unique in a row. */
  key: string;
  kind: 'episode' | 'film';
  metaId: string;
  type: MediaType;
  name: string;
  /** When it airs or comes out, as a time on this PC. */
  at: number;
  /** `at` carries a real time of day, not only a day. */
  hasClock: boolean;
  season?: number;
  episode?: number;
  /** The last episode airing that same day, when several do (a season released at once). */
  through?: number;
  episodeTitle?: string;
  /** The episode's still. */
  still?: string;
  background?: string;
  poster?: string;
  /** The show is on the watchlist and nothing of it has been watched. */
  listedOnly?: boolean;
}

export interface ShowGuide {
  id: string;
  name: string;
  poster?: string;
  background?: string;
  /** The running order (library/episodes `main`): no specials, no extras. */
  episodes: EpisodeRef[];
  listedOnly?: boolean;
}

export interface UpcomingOptions {
  now: number;
  /** How many days are looked at, today included. 0 is no limit. */
  days: number;
  /** Whether an episode is marked watched. */
  watched?: (metaId: string, season: number, episode: number) => boolean;
  zone?: Zone;
}

/**
 * One card per show: its next episode still to air (or airing today) that has not been watched,
 * when that falls in the days looked at. Episodes of the same season airing that same day are
 * told on the one card (`through`). Soonest first.
 */
export function upcomingEpisodes(shows: ShowGuide[], { now, days, watched, zone = localZone }: UpcomingOptions): UpcomingItem[] {
  const out: UpcomingItem[] = [];
  for (const show of shows) {
    let first: { ep: EpisodeRef; at: number } | null = null;
    let through: number | undefined;
    for (const ep of show.episodes) {
      const at = airTime(ep.released);
      if (!Number.isFinite(at) || daysAhead(at, now, zone) < 0) continue;
      if (watched?.(show.id, ep.season, ep.episode)) continue;
      if (!first) {
        first = { ep, at };
        continue;
      }
      // The running order is by number, not by date: an earlier air date further on wins.
      if (at < first.at) {
        first = { ep, at };
        through = undefined;
      } else if (ep.season === first.ep.season && daysAhead(at, first.at, zone) === 0 && ep.episode > (through ?? first.ep.episode)) through = ep.episode;
    }
    if (!first || !inDays(first.at, now, days, zone)) continue;
    out.push({
      key: `ep:${show.id}:${first.ep.season}:${first.ep.episode}`,
      kind: 'episode',
      metaId: show.id,
      type: 'series',
      name: show.name,
      at: first.at,
      hasClock: hasAirClock(first.ep.released),
      season: first.ep.season,
      episode: first.ep.episode,
      through,
      episodeTitle: through === undefined ? first.ep.title : undefined,
      still: first.ep.thumbnail,
      background: show.background,
      poster: show.poster,
      listedOnly: show.listedOnly || undefined,
    });
  }
  return out.sort((a, b) => a.at - b.at || a.name.localeCompare(b.name));
}

/** "S2 E5", or "S2 E1–8" for a run airing the same day. Empty for a film. */
export function episodeCode(i: Pick<UpcomingItem, 'season' | 'episode' | 'through'>): string {
  if (i.season === undefined || i.episode === undefined) return '';
  return `S${i.season} E${i.episode}${i.through !== undefined ? `–${i.through}` : ''}`;
}

// ---------- Films from the watchlist ----------

/** What TMDB says about when a film comes out (meta/tmdb `details` with `release_dates`). */
export interface FilmDates {
  release_date?: string | null;
  release_dates?: { results?: { iso_3166_1: string; release_dates: { type: number; release_date?: string | null }[] }[] } | null;
}

/** TMDB's kinds of release: 2 and 3 are cinemas (limited, then wide); 4 digital, 5 disc, 6 television. */
const CINEMA = [3, 2];
const HOME = [4, 5, 6];

const earliest = (dates: { type: number; release_date?: string | null }[] | undefined, kinds: number[]): string | null => {
  let best: string | null = null;
  for (const d of dates ?? []) {
    const day = d.release_date?.slice(0, 10);
    if (!day || !kinds.includes(d.type) || !/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    if (!best || day < best) best = day;
  }
  return best;
};

/**
 * The day a film counts as out (`YYYY-MM-DD`), or null when TMDB has no such date yet. In
 * cinemas: the release in `region`, else the film's main release date. At home: the first
 * digital, disc or television release in `region`, else in the United States; with neither
 * announced there is no day to show, and the film is not listed as upcoming.
 */
export function filmReleaseDay(d: FilmDates | null | undefined, kind: 'cinema' | 'digital', region = 'US'): string | null {
  if (!d) return null;
  const inRegion = (r: string) => d.release_dates?.results?.find((x) => x.iso_3166_1 === r)?.release_dates;
  if (kind === 'cinema') return earliest(inRegion(region), CINEMA) ?? (/^\d{4}-\d{2}-\d{2}/.test(d.release_date ?? '') ? d.release_date!.slice(0, 10) : null);
  return earliest(inRegion(region), HOME) ?? (region === 'US' ? null : earliest(inRegion('US'), HOME));
}

export interface FilmGuide {
  metaId: string;
  name: string;
  poster?: string;
  background?: string;
  /** `YYYY-MM-DD`, or null when not known. */
  day: string | null;
}

/** Watchlist films coming out in the days looked at, soonest first. */
export function upcomingFilms(films: FilmGuide[], { now, days, zone = localZone }: UpcomingOptions): UpcomingItem[] {
  const out: UpcomingItem[] = [];
  for (const f of films) {
    const at = airTime(f.day);
    if (!Number.isFinite(at) || !inDays(at, now, days, zone)) continue;
    out.push({ key: `film:${f.metaId}`, kind: 'film', metaId: f.metaId, type: 'movie', name: f.name, at, hasClock: false, background: f.background, poster: f.poster });
  }
  return out.sort((a, b) => a.at - b.at || a.name.localeCompare(b.name));
}

/** Episodes and films as one row, soonest first, `limit` at most. */
export function upcomingRow(episodes: UpcomingItem[], films: UpcomingItem[], limit = 40): UpcomingItem[] {
  return [...episodes, ...films].sort((a, b) => a.at - b.at || a.name.localeCompare(b.name)).slice(0, limit);
}

// ---------- New-episode notifications ----------

/**
 * The episodes to tell the person about now: of shows being watched (not ones only on the
 * watchlist), aired since `since` and not later than `now`, and not told about before. An
 * episode known only by its day airs, as far as this goes, when that day starts here.
 */
export function dueAlerts(items: UpcomingItem[], opts: { now: number; since: number; told: ReadonlySet<string> }): UpcomingItem[] {
  return items.filter((i) => i.kind === 'episode' && !i.listedOnly && i.at <= opts.now && i.at > opts.since && !opts.told.has(i.key));
}

/** A notification as the shell shows it (shell/src/notify.rs): a title, one line, and what it is about. */
export interface EpisodeAlert {
  title: string;
  text: string;
  /** Handed back when the notification is clicked: `series:<id>:<season>`. */
  about: string;
}

/**
 * What the notification for an episode says. An episode known by its hour "has aired"; one known
 * only by its day "airs today", since all that is known at the start of that day is the day.
 */
export function episodeAlert(i: UpcomingItem): EpisodeAlert {
  const what = [episodeCode(i), i.episodeTitle].filter(Boolean).join(' · ');
  return { title: i.name, text: `${what || 'A new episode'} ${i.hasClock ? 'has aired' : 'airs today'}`, about: `series:${i.metaId}:${i.season ?? ''}` };
}

/**
 * The title a clicked notification was about, from what the shell hands back. Null for anything
 * that is not one of ours: the text comes from outside the page.
 */
export function alertTarget(about: unknown): { type: 'series'; id: string; season?: number } | null {
  if (typeof about !== 'string' || about.length > 200) return null;
  // The id may hold colons of its own (`tmdb:1396`): the season is what follows the last one.
  const m = /^series:(.+):(\d*)$/.exec(about);
  if (!m || !/^[\w:.-]+$/.test(m[1])) return null;
  return { type: 'series', id: m[1], season: m[2] ? Number(m[2]) : undefined };
}
