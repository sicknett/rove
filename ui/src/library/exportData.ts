// "Export my tracking data": everything a profile's history document holds about what was
// watched and kept, as one JSON file a person can read, keep, or carry to another app. No keys,
// no sign-ins, no addon links: nothing in it opens an account. The first field says what each
// part is, so the file explains itself.

import type { DroppedShow, HistoryDoc, LibraryItem, ProgressEntry, WatchedEntry } from '../state/history';

export const EXPORT_FORMAT = 'rove-tracking-export';

type MediaType = 'movie' | 'series';

interface TitleRef {
  /** The id ROVE keeps the title under: its IMDb id (`tt…`) when known, else `tmdb:<number>`. */
  id: string;
  type: MediaType;
  tmdb?: number;
  name?: string;
  year?: string;
}

export interface TrackingExport {
  format: typeof EXPORT_FORMAT;
  version: 1;
  /** What each part of the file is, in words. */
  about: Record<string, string>;
  exportedAt: string;
  app: string;
  profile?: string;
  counts: { watched: number; resume: number; watchlist: number; favourites: number; dropped: number; rewatches: number };
  watched: (TitleRef & { season?: number; episode?: number; watchedAt: string | null; plays?: number })[];
  resume: (TitleRef & { season?: number; episode?: number; episodeTitle?: string; positionSeconds: number; durationSeconds: number; percent: number; estimated?: boolean; updatedAt: string | null })[];
  watchlist: (TitleRef & { addedAt: string | null })[];
  favourites: (TitleRef & { addedAt: string | null })[];
  dropped: (TitleRef & { droppedAt: string | null })[];
  rewatches: (TitleRef & { season?: number; episode?: number; plays: number; lastWatchedAt: string | null })[];
}

export const EXPORT_ABOUT: TrackingExport['about'] = {
  file: 'A copy of one ROVE profile’s tracking data, made by Settings → Data → Export my tracking data. It holds no API keys, sign-ins or addon links.',
  ids: 'Every title has "id" (an IMDb id such as tt0903747 when ROVE knows it, otherwise tmdb:<number>), "type" (movie or series) and, when known, "tmdb" (its TMDB number), "name" and "year". Times are ISO 8601 in UTC; null means the time is not known.',
  watched: 'Everything marked watched: one entry per film and per episode ("season" and "episode"), with when it was last watched and, when it was watched more than once, how many times ("plays").',
  resume: 'Titles stopped partway: where to carry on, in seconds, and the length of the video. "estimated": true means a tracker gave only a percentage, so the seconds are approximate.',
  watchlist: 'The watchlist, newest first.',
  favourites: 'Titles marked as favourites, newest first.',
  dropped: 'Shows the profile stopped watching ("Stop watching this show"), most recently dropped first. Their watched history is still under "watched".',
  rewatches: 'The entries of "watched" that were watched more than once, on their own for convenience.',
};

const iso = (ms: number | undefined) => (ms && Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null);

type Cards = HistoryDoc['cards'];

/** The title's name and year, from the entry itself or from the card remembered for it. */
function titleOf(e: { metaId: string; type: MediaType; tmdbId?: number; name?: string; year?: string }, cards: Cards): TitleRef {
  const card = cards[e.metaId] ?? cards[`${e.metaId}@${e.type}`];
  const out: TitleRef = { id: e.metaId, type: e.type };
  if (e.tmdbId) out.tmdb = e.tmdbId;
  const name = e.name ?? card?.name;
  const year = e.year ?? card?.year;
  if (name) out.name = name;
  if (year) out.year = year;
  return out;
}

const episodeOf = (e: { season?: number; episode?: number }) => (e.season !== undefined && e.episode !== undefined ? { season: e.season, episode: e.episode } : {});

export interface ExportInput {
  progress: Record<string, ProgressEntry>;
  watched: Record<string, WatchedEntry>;
  library: Record<string, LibraryItem>;
  favourites: Record<string, LibraryItem>;
  dropped: Record<string, DroppedShow>;
  cards: Cards;
}

/** The export for a profile's history as it is now. Only what is listed here goes in: nothing is copied wholesale. */
export function buildExport(h: ExportInput, opts: { now?: number; app?: string; profile?: string } = {}): TrackingExport {
  const watched = Object.values(h.watched)
    .sort((a, b) => b.at - a.at)
    .map((w) => ({ ...titleOf(w, h.cards), ...episodeOf(w), watchedAt: iso(w.at), ...(w.plays && w.plays > 1 ? { plays: w.plays } : {}) }));
  const resume = Object.values(h.progress)
    .filter((p) => p.durationS > 0)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((p) => ({
      ...titleOf(p, h.cards),
      ...episodeOf(p),
      ...(p.episodeTitle ? { episodeTitle: p.episodeTitle } : {}),
      positionSeconds: Math.round(p.positionS),
      durationSeconds: Math.round(p.durationS),
      percent: Math.round((p.positionS / p.durationS) * 1000) / 10,
      ...(p.estimated ? { estimated: true } : {}),
      updatedAt: iso(p.updatedAt),
    }));
  const listed = (all: Record<string, LibraryItem>) =>
    Object.values(all)
      .sort((a, b) => b.addedAt - a.addedAt)
      .map((l) => ({ ...titleOf(l, h.cards), addedAt: iso(l.addedAt) }));
  const dropped = Object.values(h.dropped)
    .sort((a, b) => b.at - a.at)
    .map((d) => ({ ...titleOf(d, h.cards), droppedAt: iso(d.at) }));
  const rewatches = Object.values(h.watched)
    .filter((w) => (w.plays ?? 1) > 1)
    .sort((a, b) => b.at - a.at)
    .map((w) => ({ ...titleOf(w, h.cards), ...episodeOf(w), plays: w.plays!, lastWatchedAt: iso(w.at) }));
  const watchlist = listed(h.library);
  const favourites = listed(h.favourites);
  return {
    format: EXPORT_FORMAT,
    version: 1,
    about: EXPORT_ABOUT,
    exportedAt: new Date(opts.now ?? Date.now()).toISOString(),
    app: opts.app ?? 'ROVE',
    ...(opts.profile ? { profile: opts.profile } : {}),
    counts: { watched: watched.length, resume: resume.length, watchlist: watchlist.length, favourites: favourites.length, dropped: dropped.length, rewatches: rewatches.length },
    watched,
    resume,
    watchlist,
    favourites,
    dropped,
    rewatches,
  };
}

/** The file's name: the day it was made, and the profile when there is more than one to tell apart. */
export function exportFileName(now: number, profile?: string): string {
  const day = new Date(now).toISOString().slice(0, 10);
  // Without what Windows does not allow in a file name.
  const who = profile ? ` ${profile.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim()}` : '';
  return `ROVE tracking data${who} ${day}.json`;
}
