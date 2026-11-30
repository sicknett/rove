// The parts of a title page below its buttons that are not episodes: About, Where to watch, the
// rest of a film series, and Reviews. Each one that needs a request of its own asks only when
// it is about to be seen (and never while it is switched off in Settings → Metadata), and holds
// its place while it waits so the page below it does not jump.

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Meta } from '../../addons/types';
import type { Enriched } from '../../data/hooks';
import { PosterCard } from '../../media/cards';
import { Row, useNearViewport } from '../../media/Row';
import { regionName, useWatchRegion } from '../../meta/region';
import { collectionOf, collectionParts, type CollectionRef, otherParts, sameServices, selectProviders, titleProviders, titleReviews, WATCH_WAY_LABEL, type Review, type WatchService } from '../../meta/titleExtras';
import type { TmdbKind } from '../../meta/tmdb';
import { navigate } from '../../nav/router';
import { useHistory } from '../../state/history';
import { canonicalNow, metaIdFor } from '../../tracking/idmap';
import { Skeleton } from '../../ui/controls';
import { Img } from '../../ui/Img';
import { useTmdbKeyId } from '../shared/parts';

const DAY = 24 * 3600 * 1000;

// ---------- About ----------

/** The description and the facts about a title. Everything in it comes with the page itself. */
export function About({ meta, tm }: { meta: Meta; tm: Enriched | undefined }) {
  const overview = meta.description ?? tm?.details?.overview;
  const tagline = tm?.details?.tagline;
  const crew = tm?.details?.credits?.crew ?? [];
  const directors = crew.filter((c) => c.job === 'Director').map((c) => c.name);
  const writers = crew.filter((c) => c.job === 'Screenplay' || c.job === 'Writer' || c.job === 'Creator').map((c) => c.name);
  const facts: [string, string | undefined][] = [
    ['Directed by', (directors.length ? directors : Array.isArray(meta.director) ? meta.director : meta.director ? [meta.director] : []).slice(0, 3).join(', ') || undefined],
    ['Written by', [...new Set(writers.length ? writers : meta.writer ?? [])].slice(0, 3).join(', ') || undefined],
    ['Released', tm?.details?.release_date ?? tm?.details?.first_air_date ?? meta.released?.slice(0, 10)],
    ['Status', tm?.details?.status],
    ['Country', meta.country],
    ['Language', meta.language],
    ['Awards', meta.awards],
  ];
  const shown = facts.filter(([, v]) => v);
  if (!overview && !tagline && !shown.length) return null;
  return (
    <section className="tsec tabout" aria-label="About">
      <h2 className="row__title">About</h2>
      {tagline && <p className="tabout__tagline">{tagline}</p>}
      {overview && <p className="tabout__overview">{overview}</p>}
      {shown.length > 0 && (
        <dl className="facts__list tabout__facts">
          {shown.map(([k, v]) => (
            <div key={k} className="facts__item">
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

// ---------- Where to watch ----------

/** At most this many services are named for one way of watching; the rest are counted. */
const SERVICES_SHOWN = 6;

function Services({ label, services }: { label: string; services: WatchService[] }) {
  const rest = services.length - SERVICES_SHOWN;
  return (
    <div className="wtw__way">
      <dt className="wtw__label">{label}</dt>
      <dd className="wtw__services">
        {services.slice(0, SERVICES_SHOWN).map((s) => (
          <span key={s.id} className="wtw__service">
            <Img src={s.logo} alt="" className="wtw__logo" />
            {s.name}
          </span>
        ))}
        {rest > 0 && <span className="wtw__more">and {rest} more</span>}
      </dd>
    </div>
  );
}

/**
 * The services a title is on in the person's country. Information, not a way to play: nothing
 * here is a button except the country, which opens its setting. TMDB's terms ask that this data
 * be credited to JustWatch, and it is, on the section itself.
 */
export function WhereToWatch(props: { kind: TmdbKind | undefined; tmdbId: number | undefined; pending: boolean; active: boolean }) {
  const keyId = useTmdbKeyId();
  // No TMDB key, or TMDB does not know the title: there is nothing to ask and nothing to hold a place for.
  if (!keyId || (!props.pending && !props.tmdbId)) return null;
  return <WhereToWatchSection {...props} keyId={keyId} />;
}

function WhereToWatchSection({ kind, tmdbId, active, keyId }: { kind: TmdbKind | undefined; tmdbId: number | undefined; active: boolean; keyId: string }) {
  const region = useWatchRegion();
  const [ref, near] = useNearViewport<HTMLElement>('500px');
  const q = useQuery({
    queryKey: ['title-providers', kind, tmdbId, keyId],
    queryFn: ({ signal }) => titleProviders(kind!, tmdbId!, signal),
    enabled: near && active && !!kind && !!tmdbId,
    staleTime: DAY,
    gcTime: DAY,
  });
  const options = q.data ? selectProviders(q.data, region) : null;
  const rent = options?.ways.find((w) => w.way === 'rent');
  const buy = options?.ways.find((w) => w.way === 'buy');
  const merged = rent && buy && sameServices(rent.services, buy.services);
  const country = regionName(region);
  return (
    <section className="tsec wtw" aria-label="Where to watch" ref={ref}>
      <header className="tsec__head">
        <h2 className="row__title">Where to watch</h2>
        <button type="button" className="tsec__aside" onClick={() => navigate({ name: 'settings', section: 'metadata' })} title="Change the country in Settings → Metadata">
          in {country}
        </button>
      </header>
      <div className="wtw__body">
        {options ? (
          options.ways.length ? (
            <dl className="wtw__ways">
              {options.ways
                .filter((w) => !(merged && w.way === 'buy'))
                .map((w) => (
                  <Services key={w.way} label={merged && w.way === 'rent' ? 'Rent or buy' : WATCH_WAY_LABEL[w.way]} services={w.services} />
                ))}
            </dl>
          ) : (
            <p className="tsec__quiet">Not on a streaming service, to rent or to buy in {country} right now.</p>
          )
        ) : q.isError ? (
          <p className="tsec__quiet">Where to watch could not be loaded.</p>
        ) : (
          <Skeleton className="wtw__wait" />
        )}
      </div>
      <p className="tsec__credit">Availability data from JustWatch.</p>
    </section>
  );
}

// ---------- The rest of a film series ----------

/** A long series (a studio's whole catalogue filed as one) is shown up to this many films. */
const PARTS_SHOWN = 40;

/**
 * The other films of the series this film belongs to, in the order they came out, with a tick on
 * the ones watched. The row holds its place from the moment the film is known to be part of a
 * series; the list of parts is asked for when the row comes near.
 */
export function FilmSeries({ tm, active }: { tm: Enriched | undefined; active: boolean }) {
  const collection = collectionOf(tm?.details);
  const keyId = useTmdbKeyId();
  if (!collection || !keyId) return null;
  return <FilmSeriesRow collection={collection} tmdbId={tm?.tmdbId} active={active} keyId={keyId} />;
}

function FilmSeriesRow({ collection, tmdbId, active, keyId }: { collection: CollectionRef; tmdbId: number | undefined; active: boolean; keyId: string }) {
  const [ref, near] = useNearViewport<HTMLDivElement>('500px');
  const watched = useHistory((s) => s.watched);
  const q = useQuery({
    queryKey: ['film-series', collection.id, keyId],
    queryFn: async ({ signal }) => {
      const parts = (await collectionParts(collection.id, signal)).slice(0, PARTS_SHOWN);
      // History keeps a film under its IMDb id: learn each part's, a few at a time, so its
      // watched tick and its page are the same ones as everywhere else. A part that does not map
      // keeps its `tmdb:` id.
      const ids = new Map<number, string>();
      let next = 0;
      const worker = async () => {
        while (next < parts.length) {
          const p = parts[next++];
          if (typeof p.id === 'number') ids.set(p.id, await metaIdFor(p.id, 'movie').catch(() => `tmdb:${p.id}`));
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, parts.length) }, worker));
      return { parts, ids: Object.fromEntries(ids) as Record<number, string> };
    },
    enabled: near && active,
    staleTime: 7 * DAY,
    gcTime: DAY,
  });
  // The films history has a watched mark for under their TMDB number, whatever id the mark is kept under.
  const watchedNumbers = useMemo(() => new Set(Object.values(watched).flatMap((w) => (w.type === 'movie' && w.tmdbId ? [w.tmdbId] : []))), [watched]);
  const metaIdOf = (n: number) => q.data?.ids[n] ?? canonicalNow(`tmdb:${n}`, 'movie');
  // Watched under the id history uses for it, or under any entry that carries its TMDB number.
  const isWatched = (n: number) => !!watched[metaIdOf(n)] || watchedNumbers.has(n);
  const parts = q.data ? otherParts(q.data.parts, tmdbId, isWatched) : [];
  // A "series" of one film, or one that could not be read: no row.
  if (q.isError || (q.data && !parts.length)) return null;
  const seen = parts.filter((p) => p.watched).length;
  return (
    <div ref={ref}>
      <Row title={collection.name} loading={!q.data} action={parts.length ? <span className="row__count">{seen ? `${seen} of ${parts.length} watched` : `${parts.length} more ${parts.length === 1 ? 'film' : 'films'}`}</span> : undefined}>
        {parts.map((p) => (
          <PosterCard
            key={p.tmdbId}
            subtitle={p.year ? undefined : 'No date yet'}
            title={{ metaId: metaIdOf(p.tmdbId), type: 'movie', name: p.name, poster: p.poster, background: p.background, year: p.year, rating: p.rating ? p.rating.toFixed(1) : undefined }}
          />
        ))}
      </Row>
    </div>
  );
}

// ---------- Reviews ----------

/** A review longer than this is folded, with a way to read all of it. */
const FOLD_OVER = 420;

function ReviewItem({ review }: { review: Review }) {
  const [open, setOpen] = useState(false);
  const long = review.text.length > FOLD_OVER || review.text.split('\n').length > 4;
  const date = Number.isFinite(review.at) ? new Date(review.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : undefined;
  return (
    <article className="review">
      <header className="review__head">
        <span className="review__author">{review.author}</span>
        {date && <span>{date}</span>}
        {review.rating !== undefined && <span>rated it {Number.isInteger(review.rating) ? review.rating : review.rating.toFixed(1)} out of 10</span>}
      </header>
      <p className={`review__text ${long && !open ? 'is-folded' : ''}`}>{review.text}</p>
      {long && (
        <button type="button" className="review__more" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? 'Show less' : 'Read all of it'}
        </button>
      )}
    </article>
  );
}

/**
 * A few reviews by TMDB members. Far down the page: asked for when the place they would take
 * comes near, and drawn (fading in) only when there are any.
 */
export function Reviews({ kind, tmdbId, active }: { kind: TmdbKind | undefined; tmdbId: number | undefined; active: boolean }) {
  const keyId = useTmdbKeyId();
  if (!keyId || !kind || !tmdbId) return null;
  return <ReviewsSection kind={kind} tmdbId={tmdbId} active={active} keyId={keyId} />;
}

function ReviewsSection({ kind, tmdbId, active, keyId }: { kind: TmdbKind; tmdbId: number; active: boolean; keyId: string }) {
  const [ref, near] = useNearViewport<HTMLDivElement>('500px');
  const q = useQuery({
    queryKey: ['title-reviews', kind, tmdbId, keyId],
    queryFn: ({ signal }) => titleReviews(kind, tmdbId, signal),
    enabled: near && active,
    staleTime: DAY,
    gcTime: DAY,
  });
  const reviews = q.data ?? [];
  return (
    <div ref={ref} className="tsec__anchor">
      {reviews.length > 0 && (
        <section className="tsec reviews" aria-label="Reviews">
          <header className="tsec__head">
            <h2 className="row__title">Reviews</h2>
            <span className="tsec__aside tsec__aside--plain">from TMDB members</span>
          </header>
          <div className="reviews__list">
            {reviews.map((r) => (
              <ReviewItem key={r.id} review={r} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
