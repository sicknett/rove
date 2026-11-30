// The line of scores under a title: IMDb, Rotten Tomatoes critics and audience, Metacritic, TMDB,
// Letterboxd, Trakt and MyAnimeList, each in its own site's form, in the order and with the
// sources the person chose in Settings → Metadata. They come through MDBList with the person's
// own key (meta/ratings.ts): one request for a title, kept for days. Without a key this draws
// nothing, and the page shows the one score it always has.
//
// The marks beside the scores are plain names in the page's own type, and for the two Rotten
// Tomatoes scores a small tomato and a popcorn box drawn here. No service's logo is used.

import { useQuery } from '@tanstack/react-query';
import { Star } from 'lucide-react';
import { isImdbId, parseId } from '../../addons/ids';
import { send } from '../../bridge';
import type { Enriched } from '../../data/hooks';
import { mdblistKey } from '../../lists/providers';
import { fetchRatings, formatVotes, ratingLink, ratingsRequest, RATINGS_FRESH_MS, RATING_SOURCES, shownRatings, type RatingSourceId, type RatingsRef } from '../../meta/ratings';
import { useKeys, tmdbKeyId } from '../../state/keys';
import { useSettings } from '../../state/settings';
import { useTracker } from '../../tracking/sync';
import './title.css';

/** The MDBList key ratings are read with (lists/providers `mdblistKey`), kept current as accounts and keys change. */
export function useMdblistKey(): string | null {
  // Subscribed to both places a key can live, so the page follows a key being added or removed.
  useTracker((s) => (s.account?.provider === 'mdblist' ? s.account.apiKey : null));
  useKeys((s) => s.mdblistApiKey);
  return mdblistKey();
}

/** A tomato, drawn for this page: a round fruit with a stalk and two leaves. */
function TomatoMark() {
  return (
    <svg viewBox="0 0 18 18" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <ellipse cx="9" cy="11" rx="6.2" ry="5.4" fill="currentColor" stroke="none" />
      <path d="M9 5.6V2.4M9 5.4 6 3.6M9 5.4l3-1.8" />
    </svg>
  );
}

/** A box of popcorn, drawn for this page: a tapered tub with a heaped top. */
function PopcornMark() {
  return (
    <svg viewBox="0 0 18 18" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4.4 8.6 5.8 16.2h6.4l1.4-7.6z" />
      <path d="M7.8 8.8l.4 7.2M10.2 8.8l-.4 7.2" strokeWidth="1.1" />
      <circle cx="5.9" cy="6.2" r="2.1" fill="currentColor" stroke="none" />
      <circle cx="9" cy="4.8" r="2.5" fill="currentColor" stroke="none" />
      <circle cx="12.1" cy="6.2" r="2.1" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** The mark that stands beside a source's score. */
export function RatingMark({ source }: { source: RatingSourceId }) {
  const s = RATING_SOURCES[source];
  if (source === 'tomatoes' || source === 'audience') {
    return (
      <span className="rating__mark rating__mark--drawn" role="img" aria-label={s.name}>
        {source === 'tomatoes' ? <TomatoMark /> : <PopcornMark />}
      </span>
    );
  }
  return <span className="rating__mark">{s.mark}</span>;
}

interface Props {
  /** The id the page was opened with. */
  id: string;
  kind: 'movie' | 'series';
  tm: Enriched | undefined;
  /** TMDB has answered, failed, or is not being asked: the title's ids are as known as they will be. */
  tmdbSettled: boolean;
  /** The one score the page has without MDBList, out of 10. */
  fallback?: number;
  /** The page is on show. */
  active: boolean;
}

/**
 * The ratings line. Its height is kept from the first draw, with the page's own score in it
 * until the others arrive, so nothing below it moves when they do.
 */
export function Ratings({ id, kind, tm, tmdbSettled, fallback, active }: Props) {
  const key = useMdblistKey();
  const order = useSettings((s) => s.settings.metadata.ratingOrder);
  const off = useSettings((s) => s.settings.metadata.ratingsOff);
  const links = useSettings((s) => s.settings.metadata.ratingLinks);

  const base = parseId(id).base;
  const pageImdb = isImdbId(base) ? base : undefined;
  const imdb = pageImdb ?? tm?.details?.external_ids?.imdb_id ?? undefined;
  const ref: RatingsRef = { kind: kind === 'movie' ? 'movie' : 'tv', imdb: imdb && isImdbId(imdb) ? imdb : undefined, tmdb: tm?.tmdbId };
  // An IMDb id is all MDBList needs; any other id waits for TMDB to say which title it is.
  const req = pageImdb || tmdbSettled ? ratingsRequest(ref) : null;

  const q = useQuery({
    // The key's fingerprint, never the key: answers one key was refused are asked again with another.
    queryKey: ['ratings', req?.cacheKey, key ? tmdbKeyId(key) : 'none'],
    queryFn: ({ signal }) => fetchRatings(key!, ref, signal),
    enabled: !!key && !!req && active,
    staleTime: RATINGS_FRESH_MS,
    gcTime: RATINGS_FRESH_MS,
    refetchOnReconnect: false,
    retry: false,
  });

  if (!key) return null;
  const shown = shownRatings(q.data, order, off);
  const ids = { kind: ref.kind, imdb: ref.imdb ?? q.data?.ids.imdb, tmdb: ref.tmdb ?? q.data?.ids.tmdb, mal: q.data?.ids.mal };
  const own = fallback && fallback > 0 ? fallback : undefined;
  // Nothing to show at all, and nothing still on its way: no empty band under the title.
  const coming = q.isLoading || (!req && !tmdbSettled);
  if (!shown.length && !own && !coming) return null;

  return (
    <div className="ratings" role="group" aria-label="Ratings">
      {shown.length
        ? shown.map((r) => {
            const s = RATING_SOURCES[r.source];
            const what = `${s.name}: ${r.text}${s.form === 'percent' ? '' : ` ${s.about}`}${r.votes ? `, from ${formatVotes(r.votes)} ratings` : ''}`;
            const link = links ? ratingLink(r.source, ids, r.url) : undefined;
            const body = (
              <>
                <RatingMark source={r.source} />
                <span className="rating__score">{r.text}</span>
              </>
            );
            return link ? (
              <button key={r.source} type="button" className="rating rating--link" title={`${what}. Opens ${s.name} in your browser.`} onClick={() => send({ t: 'open-external', url: link })}>
                {body}
              </button>
            ) : (
              <span key={r.source} className="rating" title={what}>
                {body}
              </span>
            );
          })
        : own && (
            <span className="rating title__rating">
              <Star size={14} fill="currentColor" strokeWidth={0} /> {own.toFixed(1)}
            </span>
          )}
    </div>
  );
}
