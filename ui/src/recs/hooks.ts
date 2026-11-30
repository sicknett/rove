// What the screens read: which rows exist (for Home and Settings → Home layout), and what one
// row shows.

import { useEffect, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { titleKey } from '../addons/ids';
import { useCardArt } from '../data/hooks';
import { withCard } from '../library/cardArt';
import { useWatchRegion } from '../meta/region';
import { useScreen } from '../nav/router';
import { useHistory, type LibraryItem, type MediaType, type TitleCard } from '../state/history';
import { BUILT_IN_TMDB_KEY, useKeys } from '../state/keys';
import { useProfiles } from '../state/profiles';
import { useSettings } from '../state/settings';
import { useRecs, type BoardRow } from './engine';
import { candidateKey, type Candidate } from './rank';
import { isoDay, relatedWhy, REWATCH_ROW, rowLabel, SMART, SMART_KEYS, WATCHLIST_ROW, type RecipeContext } from './recipes';
import { rewatchPicks } from './rewatch';
import { readServices } from './services';
import { refKey, unstartedWatchlist, type Kind } from './taste';

export interface SmartRowDef {
  key: string;
  title: string;
  /** The line under the row's name in Settings → Home layout. */
  detail: string;
}

const NO_ROWS: SmartRowDef[] = [];

/** Whether the rows exist at all: switched on in Settings, and with a TMDB key to ask with. */
export function useSmartRowsOn(): boolean {
  const on = useSettings((s) => s.settings.appearance.smartRows);
  const tmdbKey = useKeys((s) => s.tmdbApiKey ?? BUILT_IN_TMDB_KEY);
  return on && !!tmdbKey;
}

/**
 * The rows made from the profile's history, in the order they first appear on Home, each under
 * its current name ("Because you watched Severance", "Crime shows for you"). Every row is
 * listed whether or not it has something to show today, so each keeps its place in the layout:
 * the layout is arranged once, when the rows first appear, and a row that turned up later would
 * land in the wrong place. Empty when the rows are switched off, or without a TMDB key.
 */
export function useSmartRowDefs(): SmartRowDef[] {
  const on = useSmartRowsOn();
  const profileId = useProfiles((s) => s.activeId);
  const kids = useProfiles((s) => !!s.profiles.find((p) => p.id === s.activeId)?.kids);
  const loaded = useRecs((s) => !!profileId && s.profileId === profileId);
  const taste = useRecs((s) => s.doc.taste);
  const because = useRecs((s) => s.doc.because);
  // The rows about the person's streaming services are named after them ("New on …").
  const services = useSettings((s) => s.settings.homeRows.services);
  const region = useWatchRegion();

  useEffect(() => {
    if (on && profileId) void useRecs.getState().load(profileId);
  }, [on, profileId]);

  return useMemo(() => {
    if (!on) return NO_ROWS;
    const ctx: RecipeContext = { taste: loaded ? taste : null, because: loaded ? because?.picks ?? [] : [], kids, today: isoDay(Date.now()), profile: profileId ?? undefined, services: readServices(services), region };
    return SMART_KEYS.map((key) => ({ key, ...rowLabel(key, ctx) }));
  }, [on, loaded, taste, because, kids, profileId, services, region]);
}

const NO_HERO: Candidate[] = [];

/**
 * The banner's titles when it features the profile's own picks (a new season of its show, top
 * picks, new releases in its genres), each with the reason it is there. Empty when `wanted` is
 * off, the rows made for the profile are off, or there is nothing personal to feature yet: the
 * banner then follows the rows starred for it.
 */
export function useHeroPicks(wanted: boolean): Candidate[] {
  const on = useSmartRowsOn() && wanted;
  const client = useQueryClient();
  const profileId = useProfiles((s) => s.activeId);
  const ready = useRecs((s) => !!profileId && s.profileId === profileId);
  const { active } = useScreen();

  useEffect(() => useRecs.getState().bind(client), [client]);

  useEffect(() => {
    if (on && profileId) void useRecs.getState().load(profileId);
  }, [on, profileId]);

  useEffect(() => {
    if (!ready || !on) return;
    useRecs.getState().wantHero(true);
    return () => useRecs.getState().wantHero(false);
  }, [on, ready]);

  // A Home with every row made for the profile switched off still has its banner: the visit is counted here too.
  useEffect(() => {
    if (ready && on && active) useRecs.getState().visit();
  }, [ready, on, active]);

  return useRecs((s) => (ready && on ? s.hero : NO_HERO));
}

/**
 * One row's state. `near` is whether the row has come near the screen: until then nothing is
 * asked for on its account. Undefined until the profile's saved recommendations have been read.
 */
export function useSmartRow(key: string, near: boolean): BoardRow | undefined {
  const client = useQueryClient();
  const profileId = useProfiles((s) => s.activeId);
  const ready = useRecs((s) => !!profileId && s.profileId === profileId);
  // Home stays mounted while other screens are open: what is due is refreshed when it comes
  // back on show, not while it waits in history.
  const { active } = useScreen();

  useEffect(() => useRecs.getState().bind(client), [client]);

  useEffect(() => {
    if (!ready) return;
    useRecs.getState().setNear(key, near);
    return () => useRecs.getState().setNear(key, false);
  }, [key, near, ready]);

  useEffect(() => {
    if (ready && near && active) useRecs.getState().visit();
  }, [ready, near, active]);

  return useRecs((s) => (ready ? s.board[key] : undefined));
}

/** A row's whole list, for "See all". Fetched while the page is open. */
export function useSmartList(key: string): BoardRow | undefined {
  const client = useQueryClient();
  const profileId = useProfiles((s) => s.activeId);
  const ready = useRecs((s) => !!profileId && s.profileId === profileId);
  const { active } = useScreen();

  useEffect(() => useRecs.getState().bind(client), [client]);

  useEffect(() => {
    if (profileId) void useRecs.getState().load(profileId);
  }, [profileId]);

  useEffect(() => {
    if (!ready) return;
    useRecs.getState().setOpen(key, true);
    return () => useRecs.getState().setOpen(key, false);
  }, [key, ready]);

  useEffect(() => {
    if (ready && active) useRecs.getState().visit();
  }, [ready, active]);

  return useRecs((s) => (ready ? s.full[key] : undefined));
}

export interface Related {
  /** Marked Not interested: left out of "More like this" as it is out of Home. */
  dismissed: (kind: Kind, id: number) => boolean;
  /** Why a title that is like the one on show also suits this profile, when it does. */
  why: (c: Pick<Candidate, 'kind' | 'id' | 'genres' | 'lang'>) => string | undefined;
}

const UNRELATED: Related = { dismissed: () => false, why: () => undefined };

/**
 * What the profile's taste says about the titles on a title page's "More like this": which it
 * dismissed, and which are also its own top picks or in a kind of title it watches. Nothing is
 * asked for: it reads what Home has already worked out, and says nothing where that is not known.
 */
export function useRelated(): Related {
  const on = useSmartRowsOn();
  const profileId = useProfiles((s) => s.activeId);
  const ready = useRecs((s) => !!profileId && s.profileId === profileId);
  const taste = useRecs((s) => s.doc.taste);
  const hidden = useRecs((s) => s.doc.hidden);
  const top = useRecs((s) => s.board[SMART.topPicks]);
  const spot = useRecs((s) => s.board[SMART.spotlight]);
  return useMemo(() => {
    if (!on || !ready) return UNRELATED;
    const picks = new Set([...(top?.items ?? []), ...(spot?.items ?? [])].map(candidateKey));
    return { dismissed: (kind, id) => !!hidden[refKey(kind, id)], why: (c) => relatedWhy(c, taste, picks) };
  }, [on, ready, taste, hidden, top, spot]);
}

/** How many titles were marked Not interested, for Settings. */
export function useHiddenCount(): number {
  const profileId = useProfiles((s) => s.activeId);
  return useRecs((s) => (!!profileId && s.profileId === profileId ? Object.keys(s.doc.hidden).length : 0));
}

type WatchlistCard = LibraryItem;
const NO_ITEMS: WatchlistCard[] = [];

/**
 * "From your watchlist": titles on the watchlist with nothing watched yet, newest first, with
 * the art remembered for them. Empty unless there are enough to make a row.
 */
export function useWatchlistRow(): WatchlistCard[] {
  const watched = useHistory((s) => s.watched);
  const progress = useHistory((s) => s.progress);
  const library = useHistory((s) => s.library);
  const cards = useHistory((s) => s.cards);
  // Positions are saved every few seconds while something plays; only which titles have one matters.
  const started = Object.keys(progress).length;
  const unstarted = useMemo(
    () => unstartedWatchlist({ watched, progress, library }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [watched, library, started],
  );
  const items = useMemo(() => {
    if (unstarted.length < WATCHLIST_ROW.min) return NO_ITEMS;
    return unstarted.slice(0, WATCHLIST_ROW.limit).map((i) => {
      // An item a tracker sent may have no art of its own: the remembered card completes it.
      const c = cards[titleKey(i.metaId, i.type)];
      return { ...i, name: i.name ?? c?.name, poster: i.poster ?? c?.poster, background: i.background ?? c?.background, year: i.year ?? c?.year };
    });
  }, [unstarted, cards]);
  useCardArt(items);
  return items;
}

export interface RewatchCard extends TitleCard {
  metaId: string;
  type: MediaType;
  tmdbId?: number;
  /** Why it is worth another look ("One of your favourites · last in 2023"). */
  why: string;
}

const NO_REWATCH: RewatchCard[] = [];

/**
 * "Worth a rewatch": favourites and titles watched more than once that were finished a year ago
 * or longer (rewatch.ts), with the art remembered for them. Read from the history alone; TMDB is
 * asked only for the art of a title that has none remembered. Empty unless there are enough to
 * make a row.
 */
export function useRewatchRow(): RewatchCard[] {
  const profileId = useProfiles((s) => s.activeId);
  const watched = useHistory((s) => s.watched);
  const progress = useHistory((s) => s.progress);
  const favourites = useHistory((s) => s.favourites);
  const dropped = useHistory((s) => s.dropped);
  const cards = useHistory((s) => s.cards);
  // Positions are saved every few seconds while something plays; only which titles have one matters.
  const started = Object.keys(progress).length;
  const today = isoDay(Date.now());
  const picks = useMemo(
    () => rewatchPicks({ watched, progress, favourites, dropped }, Date.now(), `${profileId ?? ''}:${today}`),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [watched, favourites, dropped, started, profileId, today],
  );
  const items = useMemo(() => {
    if (picks.length < REWATCH_ROW.min) return NO_REWATCH;
    return picks.slice(0, REWATCH_ROW.limit).map((p): RewatchCard => {
      // A favourite keeps the art it was added with; everything else has what was remembered for its card.
      const fav = favourites[titleKey(p.metaId, p.type)];
      return withCard({ metaId: p.metaId, type: p.type, tmdbId: p.tmdbId, why: p.why, name: fav?.name, poster: fav?.poster, background: fav?.background, logo: fav?.logo, year: fav?.year }, cards);
    });
  }, [picks, cards, favourites]);
  useCardArt(items);
  return items;
}
