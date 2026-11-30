// The shows a profile follows, with their episode lists: one data path for the Calendar, Home's
// Upcoming row, the Continue Watching cards that wait for an episode, and the new-episode
// notification. Each show's metadata is asked for once (the same request, under the same name,
// that Continue Watching makes for its next episodes), a few at a time, and kept for hours; no
// card asks for anything itself.

import { useEffect, useMemo, useRef } from 'react';
import { useQueries, type UseQueryResult } from '@tanstack/react-query';
import { fetchMeta } from '../addons/client';
import { parseId, titleKey } from '../addons/ids';
import { useAddons } from '../addons/store';
import type { Meta } from '../addons/types';
import { episodeGuide } from '../data/hooks';
import { details, hasTmdb, resolveTmdb } from '../meta/tmdb';
import { useWatchRegion } from '../meta/region';
import { useHistory, type MediaType } from '../state/history';
import { useSettings } from '../state/settings';
import { withCard } from './cardArt';
import { waitingEpisodes, type ContinueItem, type EpisodeRef } from './continue';
import { DAY, FOLLOW_LIMIT, filmReleaseDay, followedShows, upcomingEpisodes, upcomingFilms, upcomingRow, type FilmDates, type FilmGuide, type FollowedShow, type ShowGuide, type UpcomingItem } from './upcoming';

const HOUR = 3600 * 1000;

/** At most this many shows are asked about at a time, so a long history does not ask every metadata addon about sixty at once. */
const AT_A_TIME = 4;
let active = 0;
const waiting: (() => void)[] = [];

async function inTurn<T>(signal: AbortSignal, task: () => Promise<T>): Promise<T> {
  if (active >= AT_A_TIME) await new Promise<void>((go) => waiting.push(go));
  // Given up on while it waited (the screen closed): let the next one through.
  if (signal.aborted) {
    waiting.shift()?.();
    throw new DOMException('Aborted', 'AbortError');
  }
  active++;
  try {
    return await task();
  } finally {
    active--;
    waiting.shift()?.();
  }
}

export interface Followed {
  /** The shows followed, most recent interest first. Empty while `enabled` is off. */
  shows: FollowedShow[];
  /** One answer per show, in the same order. */
  queries: UseQueryResult<Meta | null>[];
  /** Asks again for shows that did not answer, and for answers older than they are kept for. */
  refetchDue: () => void;
}

/**
 * The followed shows and their metadata. With `enabled` off nothing is asked for: for a caller
 * whose row or setting is switched off.
 */
export function useFollowed(enabled = true): Followed {
  const watched = useHistory((s) => (enabled ? s.watched : null));
  const progress = useHistory((s) => (enabled ? s.progress : null));
  const library = useHistory((s) => (enabled ? s.library : null));
  const dropped = useHistory((s) => (enabled ? s.dropped : null));
  const addonsLoaded = useAddons((s) => s.loaded);

  // The same list while it holds the same shows: a position is saved every few seconds while
  // something plays, and that changes nothing here.
  const listKey = useMemo(
    () =>
      watched && progress && library
        ? followedShows({ watched, progress, library, dropped: dropped ?? {} }, FOLLOW_LIMIT)
            .map((s) => `${s.id}|${s.watching ? 1 : 0}${s.listed ? 1 : 0}`)
            .join('\n')
        : '',
    [watched, progress, library, dropped],
  );
  const shows = useMemo<FollowedShow[]>(
    () =>
      listKey
        ? listKey.split('\n').map((line) => {
            const [id, flags] = line.split('|');
            return { id, watching: flags[0] === '1', listed: flags[1] === '1', at: 0 };
          })
        : [],
    [listKey],
  );

  const queries = useQueries({
    queries: shows.map((s) => ({
      queryKey: ['meta', 'series', s.id, 'cw'],
      queryFn: ({ signal }: { signal: AbortSignal }) => inTurn(signal, () => fetchMeta('series', s.id, signal)),
      enabled: addonsLoaded,
      staleTime: 3 * HOUR,
      gcTime: 6 * HOUR,
    })),
  });

  const refetchDue = () => {
    for (const q of queries) if (q.isStale && !q.isFetching) void q.refetch();
  };

  // "No addon has this show" was true for the addons there were. Once the addons change (the
  // first metadata addon is added, one is switched back on), the shows that came back with
  // nothing are asked about again, instead of staying unknown for the hours an answer is kept.
  const addons = useAddons((s) => s.addons.map((a) => `${a.manifest.id}:${a.enabled ? 1 : 0}`).join(','));
  const askedWith = useRef(addons);
  useEffect(() => {
    if (askedWith.current === addons) return;
    askedWith.current = addons;
    for (const q of queries) if (q.isSuccess && !q.data && !q.isFetching) void q.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addons]);

  return { shows, queries, refetchDue };
}

/** What changes when any show's answer changes: for the lists worked out from them. */
const stamp = (queries: UseQueryResult<Meta | null>[]) => queries.map((q) => q.dataUpdatedAt).join(',');

/** The followed shows that answered, as the sums in library/upcoming want them. */
export function useShowGuides(followed: Followed): ShowGuide[] {
  const { shows, queries } = followed;
  return useMemo(
    () =>
      shows.flatMap((s, i) => {
        const m = queries[i]?.data;
        return m ? [{ id: s.id, name: m.name, poster: m.poster, background: m.background, episodes: episodeGuide(m).main, listedOnly: s.listed && !s.watching }] : [];
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shows, stamp(queries)],
  );
}

// ---------- Films on the watchlist ----------

/** Watchlist films looked up for a release date: the newest additions, and only ones that may still be to come. */
const FILMS_LOOKED_AT = 30;

/**
 * When the watchlist's films come out, by the profile's choice of cinema or home release. Only
 * films that could still be ahead are asked about (no year, or this year or later), from TMDB,
 * each once a day at most. Empty when `enabled` is off or there is no TMDB key.
 */
export function useFilmGuides(enabled: boolean): FilmGuide[] {
  const library = useHistory((s) => (enabled ? s.library : null));
  const cards = useHistory((s) => (enabled ? s.cards : null));
  const kind = useSettings((s) => s.settings.homeRows.filmRelease);
  const region = useWatchRegion();
  const canAsk = enabled && hasTmdb();

  const films = useMemo(() => {
    if (!library || !canAsk) return [];
    const thisYear = new Date().getFullYear();
    return Object.values(library)
      .filter((l) => l.type === 'movie')
      .map((l) => (cards ? withCard(l, cards) : l))
      .filter((l) => {
        const year = Number(/\d{4}/.exec(String(l.year ?? ''))?.[0]);
        return !Number.isFinite(year) || year >= thisYear;
      })
      .sort((a, b) => b.addedAt - a.addedAt)
      .slice(0, FILMS_LOOKED_AT);
  }, [library, cards, canAsk]);

  const queries = useQueries({
    queries: films.map((f) => ({
      queryKey: ['film-dates', f.metaId],
      queryFn: async ({ signal }: { signal: AbortSignal }): Promise<FilmDates | null> =>
        inTurn(signal, async () => {
          const id = f.tmdbId ?? (await resolveTmdb(parseId(f.metaId).base, 'movie'))?.id;
          return id ? ((await details('movie', id)) as FilmDates | null) : null;
        }),
      staleTime: 24 * HOUR,
      gcTime: 48 * HOUR,
    })),
  });

  return useMemo(
    () => films.map((f, i): FilmGuide => ({ metaId: f.metaId, name: f.name ?? '', poster: f.poster, background: f.background, day: filmReleaseDay(queries[i]?.data, kind, region) })).filter((f) => f.name),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [films, kind, region, queries.map((q) => q.dataUpdatedAt).join(',')],
  );
}

// ---------- The lists worked out from them ----------

/** A clock that moves on every ten minutes, so "Today" becomes "Yesterday" on a Home left open overnight. */
export const CLOCK_STEP_MS = 10 * 60 * 1000;

/**
 * Home's Upcoming row: the next episode of each followed show and, when the profile asks for it,
 * what is coming out from its watchlist, in the days it chose to look ahead. `now` is the
 * caller's clock.
 */
export function useUpcoming(enabled: boolean, now: number): { items: UpcomingItem[]; followed: Followed } {
  const days = useSettings((s) => s.settings.homeRows.upcomingDays);
  const withWatchlist = useSettings((s) => s.settings.homeRows.upcomingWatchlist);
  const followed = useFollowed(enabled);
  const guides = useShowGuides(followed);
  const films = useFilmGuides(enabled && withWatchlist);
  const watched = useHistory((s) => (enabled ? s.watched : null));
  const step = Math.floor(now / CLOCK_STEP_MS);
  const items = useMemo(() => {
    if (!enabled) return [];
    const seen = (id: string, season: number, episode: number) => !!watched?.[`${id}:${season}:${episode}`];
    const shows = withWatchlist ? guides : guides.filter((g) => !g.listedOnly);
    return upcomingRow(upcomingEpisodes(shows, { now, days, watched: seen }), upcomingFilms(films, { now, days }));
    // `step` stands for the clock: what is in the days looked at moves on with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, guides, films, watched, days, withWatchlist, step]);
  return { items, followed };
}

/** A Continue Watching card that waits for an episode, with the title's name and art. */
export type WaitingCard = ContinueItem & { name?: string; poster?: string; background?: string; logo?: string };

/** Only an episode airing within this long keeps its show in Continue Watching. */
export const WAITING_WITHIN_MS = 30 * DAY;

/**
 * The cards Continue Watching keeps for shows that are waiting for their next episode, when the
 * profile asked for air dates there. Empty otherwise, and nothing is asked for.
 */
export function useWaitingCards(enabled: boolean, now: number): WaitingCard[] {
  const followed = useFollowed(enabled);
  const progress = useHistory((s) => (enabled ? s.progress : null));
  const watched = useHistory((s) => (enabled ? s.watched : null));
  const dismissed = useHistory((s) => (enabled ? s.dismissed : null));
  const cards = useHistory((s) => (enabled ? s.cards : null));
  const step = Math.floor(now / CLOCK_STEP_MS);
  const { shows, queries } = followed;
  // Positions are saved every few seconds while something plays; only which shows have one matters here.
  const started = progress ? Object.values(progress).filter((p) => p.type === 'series').length : 0;
  return useMemo(() => {
    if (!enabled || !progress || !watched || !dismissed) return [];
    const episodes = new Map<string, EpisodeRef[] | null>();
    shows.forEach((s, i) => {
      const q = queries[i];
      if (q?.isSuccess) episodes.set(s.id, q.data ? episodeGuide(q.data).all : null);
    });
    return waitingEpisodes({ progress, watched, dismissed, episodes, now, withinMs: WAITING_WITHIN_MS }).map((it): WaitingCard => {
      const meta = queries[shows.findIndex((s) => s.id === it.metaId)]?.data;
      const type: MediaType = 'series';
      const card = cards?.[titleKey(it.metaId, type)];
      return { ...it, name: card?.name ?? meta?.name, poster: card?.poster ?? meta?.poster, background: card?.background ?? meta?.background, logo: card?.logo ?? meta?.logo };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, watched, dismissed, cards, started, shows, stamp(queries), step]);
}
