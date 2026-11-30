// What the banner features when it is not left to the catalog rows: the profile's own picks of
// the day, or (the user's choice in Settings) Continue Watching or the watchlist.

import { useMemo, useRef } from 'react';
import { useContinueWatching } from '../../data/hooks';
import { useCardArt, withCard } from '../../library/cardArt';
import { releasedOnly, useHideUnreleased } from '../../library/released';
import { tmdbImage } from '../../meta/tmdb';
import { useHeroPicks } from '../../recs/hooks';
import { typeOf } from '../../recs/taste';
import { useHistory, type HistoryDoc } from '../../state/history';
import { useSettings } from '../../state/settings';
import { canonicalNow } from '../../tracking/idmap';
import type { HeroItem } from './Hero';

/** The banner rotates through this many titles. */
const HERO_TITLES = 8;
/** Watchlist entries looked at for it: some have no picture yet, and are passed over until they do. */
const WATCHLIST_LOOKED_AT = 12;

const NO_LIBRARY: HistoryDoc['library'] = {};
const NO_CARDS: HistoryDoc['cards'] = {};
const NO_ITEMS: HeroItem[] = [];

/** What of a title the banner draws: the same text for two lists means the banner would look the same. */
const sameAs = (items: HeroItem[]) => items.map((m) => `${m.type}:${m.id}:${m.name}:${m.poster ?? ''}:${m.background ?? ''}:${m.logo ?? ''}:${m.why ?? ''}`).join('|');

/** What the banner can feature besides the rows starred for it. `none` is nothing at all. */
export type PersonalHeroSource = 'auto' | 'continue' | 'watchlist' | 'none';

/**
 * Titles for the banner, or null when Home should take them from its rows. `from` is which of
 * the profile's own sources to read; left out, it is the one chosen in Settings ("The banner
 * features"). The banner may call this twice, for the source it features first and the one that
 * takes turns with it: only what the source named reads is looked at.
 *
 * With the "Automatic" choice the banner is made for the profile when its history gives it
 * something to feature: a new season of a show it watches, its top picks, new releases in its
 * genres and what is trending in them, each with a line saying why (recs/recipes heroLineup).
 * They are chosen once a day. Without a history, without a TMDB key, or with the rows made for
 * the profile switched off, there is nothing personal to feature and the banner follows the rows
 * as before. Continue Watching and the watchlist are the user's own picks and win over both.
 *
 * The list it gives back is the same array for as long as the banner would look the same: a
 * position saved every few seconds while something plays, or a card remembered for some other
 * title, changes nothing here and gives the banner nothing to do.
 */
export function usePersonalHeroItems(from?: PersonalHeroSource): HeroItem[] | null {
  const chosen = useSettings((s) => s.settings.appearance.heroSource);
  const source: PersonalHeroSource = from ?? chosen;
  // With a limit of none nothing is looked up for it.
  const { items: continuing } = useContinueWatching(source === 'continue' ? HERO_TITLES : 0);
  // The watchlist and the remembered cards are read only when the watchlist is what is featured.
  const library = useHistory((s) => (source === 'watchlist' ? s.library : NO_LIBRARY));
  const cards = useHistory((s) => (source === 'watchlist' ? s.cards : NO_CARDS));
  const picks = useHeroPicks(source === 'auto');
  // Titles that are not out yet are kept off the banner when Settings → Home layout says so.
  const hide = useHideUnreleased();

  // Newest first, each completed from its remembered card: an entry a tracker sent has no name
  // or art of its own (media/cards and the Library complete them the same way).
  const listed = useMemo(
    () =>
      Object.values(library)
        .sort((a, b) => b.addedAt - a.addedAt)
        .slice(0, WATCHLIST_LOOKED_AT)
        .map((l) => withCard(l, cards)),
    [library, cards],
  );
  // What is still missing is asked for; it lands in the cards, and the banner has it next time round.
  useCardArt(listed);

  const items = useMemo((): HeroItem[] => {
    if (source === 'continue') return continuing.filter((c) => c.name).map((c): HeroItem => ({ id: c.metaId, type: c.type, name: c.name!, poster: c.poster, background: c.background, logo: c.logo }));
    if (source === 'watchlist') {
      return listed
        .filter((l) => l.name && (l.background || l.poster))
        .slice(0, HERO_TITLES)
        .map((l): HeroItem => ({ id: l.metaId, type: l.type, name: l.name!, poster: l.poster, background: l.background, logo: l.logo, releaseInfo: l.year }));
    }
    if (source !== 'auto') return NO_ITEMS;
    return releasedOnly(picks, hide).map((c): HeroItem => {
      const type = typeOf(c.kind);
      return {
        // TMDB's id, or the IMDb id the id map knows now (what addons and history speak). Read
        // once per lineup: a slide does not change its identity while it is on show.
        id: canonicalNow(`tmdb:${c.id}`, type),
        type,
        name: c.name,
        poster: tmdbImage(c.poster, 'w342'),
        background: tmdbImage(c.backdrop, 'w1280'),
        releaseInfo: c.date?.slice(0, 4),
        imdbRating: c.rating > 0 ? c.rating.toFixed(1) : undefined,
        why: c.why,
      };
    });
  }, [source, continuing, listed, picks, hide]);

  // The same array while it holds the same titles with the same art.
  const kept = useRef<{ key: string; items: HeroItem[] }>({ key: '', items: NO_ITEMS });
  const key = sameAs(items);
  if (kept.current.key !== key) kept.current = { key, items };
  return kept.current.items.length ? kept.current.items : null;
}
