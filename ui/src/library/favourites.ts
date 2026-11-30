// Favourites: a second list beside the watchlist, for titles the person wants to keep hold of.
// Kept per profile in its history document, and on the tracker too when Settings → Accounts says
// so and the tracker has such a list (tracking/destinations). Changes go there through the
// history outbox, like the watchlist's.
//
// Dropping a show ("Stop watching this show") lives here too: the other thing a person decides
// about a title that is neither watching it nor saving it for later.

import { titleKey, tmdbTitleNumber } from '../addons/ids';
import { useHistory, type DroppedShow, type LibraryItem, type MediaType } from '../state/history';
import { canonicalId, canonicalNow } from '../tracking/idmap';
import { toast } from '../ui/toast';
import type { CardTitle } from '../media/actions';

/** How long a toggle waits to learn a `tmdb:` card's IMDb id before going ahead with the id it has. */
const ID_WAIT_MS = 3000;

/**
 * Makes a title a favourite, or takes it off the list, and says so. True when it is a favourite
 * afterwards. The one action behind the heart on a title page, a card's menu and the Library.
 */
export async function toggleFavourite(t: CardTitle): Promise<boolean> {
  // Kept under the title's history id, so the same title from an IMDb card and from a TMDB one is one entry.
  const metaId = await canonicalId(t.metaId, t.type, { timeoutMs: ID_WAIT_MS });
  const added = useHistory.getState().toggleFavourite({ metaId, type: t.type, tmdbId: tmdbTitleNumber(t.metaId) ?? undefined, name: t.name, poster: t.poster, background: t.background, logo: t.logo, year: t.year });
  const name = t.name ?? 'Title';
  if (added) toast.success(`${name} added to your favourites`);
  // Taking one off is one click: the way back is on the same line.
  else toast.info(`${name} removed from your favourites`, { label: 'Undo', run: () => void useHistory.getState().toggleFavourite({ metaId, type: t.type, tmdbId: tmdbTitleNumber(t.metaId) ?? undefined, name: t.name, poster: t.poster, background: t.background, logo: t.logo, year: t.year }) });
  return added;
}

/** Whether a title is a favourite, whichever of its ids the card carries. */
export function useIsFavourite(metaId: string, type: MediaType): boolean {
  return useHistory((s) => !!s.favourites[titleKey(canonicalNow(metaId, type), type)]);
}

/** The favourites, newest first. */
export function favouritesList(favourites: Record<string, LibraryItem>): LibraryItem[] {
  return Object.values(favourites).sort((a, b) => b.addedAt - a.addedAt);
}

// ---------- Dropped shows ----------

/**
 * "Stop watching this show": it leaves Continue Watching, Upcoming and the Calendar, and stays
 * out when new episodes air, until it is played again or taken up again. Nothing of its history
 * is removed. Only a show can be dropped.
 */
export async function dropShow(t: CardTitle): Promise<void> {
  if (t.type !== 'series') return;
  const metaId = await canonicalId(t.metaId, 'series', { timeoutMs: ID_WAIT_MS });
  useHistory.getState().dropShow({ metaId, tmdbId: tmdbTitleNumber(t.metaId) ?? undefined, name: t.name, poster: t.poster, background: t.background, logo: t.logo, year: t.year });
  toast.info(`You stopped watching ${t.name ?? 'this show'}. It stays out of Continue Watching and Upcoming until you play it again.`, { label: 'Undo', run: () => void useHistory.getState().resumeShow(metaId) });
}

/** "Resume watching": takes a dropped show up again. */
export function resumeShow(t: Pick<CardTitle, 'metaId' | 'name'>): void {
  if (useHistory.getState().resumeShow(t.metaId)) toast.success(`${t.name ?? 'The show'} is back in Continue Watching and Upcoming`);
}

/** Whether a show is dropped, whichever of its ids the card carries. */
export function useIsDropped(metaId: string, type: MediaType): boolean {
  return useHistory((s) => type === 'series' && !!s.dropped[titleKey(canonicalNow(metaId, 'series'), 'series')]);
}

/** The same, read once (a menu that is being built). */
export function isDropped(metaId: string, type: MediaType): boolean {
  return type === 'series' && !!useHistory.getState().dropped[titleKey(canonicalNow(metaId, 'series'), 'series')];
}

/** The dropped shows, most recently dropped first. */
export function droppedList(dropped: Record<string, DroppedShow>): DroppedShow[] {
  return Object.values(dropped).sort((a, b) => b.at - a.at);
}
