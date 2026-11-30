import { useEffect, useMemo, useState } from 'react';
import { Ban, Bookmark, BookmarkCheck, CheckCircle2, CircleSlash, Clapperboard, Clock, Heart, ListVideo, MoreHorizontal, Play, RotateCcw, Shuffle, Star } from 'lucide-react';
import { isImdbId, titleKey, watchKey } from '../../addons/ids';
import type { Meta } from '../../addons/types';
import { asMediaType, episodeGuide, useMeta, useTmdb } from '../../data/hooks';
import { useRelated } from '../../recs/hooks';
import { airTime, type EpisodeRef } from '../../library/continue';
import { byOrder, episodeKey, seasonLabel } from '../../library/episodes';
import { toggleWatchlist } from '../../library/watchlist';
import { dropShow, resumeShow, toggleFavourite, useIsDropped, useIsFavourite } from '../../library/favourites';
import { navigate, useNav, useScreen } from '../../nav/router';
import { pickEpisode, playEpisode, playMovie, resumePoint } from '../../player/launch';
import { pickVideos } from '../../meta/titleExtras';
import { hasAired, moviePlan, movieReleased, seriesPlan, specialsInUse, visibleSeasons } from './plan';
import { Ratings, useMdblistKey } from './Ratings';
import { About, FilmSeries, Reviews, WhereToWatch } from './sections';
import { nextShuffled } from './shuffle';
import { usePrefetchSources } from './usePrefetch';
import { SPOILER_CLASS, useSpoilers } from './useSpoilers';
import { Videos } from './Videos';
import './title.css';
import { useHistory } from '../../state/history';
import { useSettings } from '../../state/settings';
import { tmdbImage } from '../../meta/tmdb';
import { metaIdFor, tmdbFor, useCanonicalId } from '../../tracking/idmap';
import { useTracker } from '../../tracking/sync';
import { Button, Dialog, Empty, IconButton, Menu, ProgressLine, Select, Skeleton } from '../../ui/controls';
import { Img } from '../../ui/Img';
import { openContextMenu } from '../../ui/contextmenu';
import { toast } from '../../ui/toast';
import { Row } from '../../media/Row';
import { PosterCard } from '../../media/cards';
import { formatTime } from '../../format';

/** Seasons shown as tabs before they turn into a dropdown. */
const SEASON_TABS_MAX = 6;

function runtimeLabel(meta: Meta | null | undefined, tmdbRuntime?: number) {
  const mins = tmdbRuntime ?? (meta?.runtime ? parseInt(String(meta.runtime), 10) : NaN);
  if (!Number.isFinite(mins) || mins <= 0) return undefined;
  return mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${mins} min`;
}

export function Title({ type, id, season: initialSeason }: { type: string; id: string; season?: number }) {
  const mediaType = asMediaType(type);
  const replace = useNav((s) => s.replace);

  // A `tmdb:` id becomes the IMDb id when one maps, so history lines up with PublicMetaDB.
  useEffect(() => {
    if (!/^tmdb:\d+$/i.test(id)) return;
    let alive = true;
    void metaIdFor(Number(id.split(':')[1]), mediaType === 'movie' ? 'movie' : 'tv', useTracker.getState().apiKey).then((mapped) => {
      if (alive && mapped !== id && /^tt\d+$/.test(mapped)) replace({ name: 'title', type, id: mapped, season: initialSeason });
    });
    return () => {
      alive = false;
    };
  }, [id, type, mediaType, replace, initialSeason]);

  // The id everything about this title is kept under in history (resume point, watched marks,
  // watchlist): the IMDb id when it maps, whichever id the card that led here carried.
  const historyId = useCanonicalId(id, mediaType);

  // History from a tracker may still sit under this title's `tmdb:` id. Learning which TMDB
  // title an IMDb id is moves those entries here (the history store listens to the id map).
  useEffect(() => {
    if (isImdbId(id)) void tmdbFor(id, mediaType).catch(() => null);
  }, [id, mediaType]);

  const metaQ = useMeta(type, id);
  const tmdbQ = useTmdb(type, id);
  const meta = metaQ.data;
  const tm = tmdbQ.data;

  useEffect(() => {
    if (meta) useHistory.getState().rememberCard(historyId, mediaType, { name: meta.name, poster: meta.poster, background: meta.background, logo: meta.logo ?? tm?.logo, year: meta.releaseInfo });
  }, [meta, tm?.logo, historyId, mediaType]);

  // What the page shows below its buttons (Settings → Metadata), and whether it is the screen on show:
  // a part that is switched off, or a page waiting in history, asks for nothing.
  const screen = useScreen();
  const show = useSettings((s) => s.settings.metadata);
  const moreRatings = !!useMdblistKey();
  const videos = useMemo(() => pickVideos(tm?.details), [tm?.details]);

  if (metaQ.isLoading) return <TitleSkeleton />;
  if (!meta) {
    // An error is a metadata addon that did not answer; no error and no data is "nobody knows it".
    return (
      <div className="screen-pad">
        <Empty
          icon={<Clapperboard size={40} />}
          title="This title could not be loaded"
          action={
            metaQ.isError ? (
              <Button variant="primary" busy={metaQ.isFetching} onClick={() => void metaQ.refetch()}>
                Try again
              </Button>
            ) : undefined
          }
        >
          {metaQ.isError ? 'Your metadata addons did not answer. Check your connection, or Settings → Addons.' : 'None of your metadata addons know it. Check Settings → Addons.'}
        </Empty>
      </div>
    );
  }

  const background = tm?.backdrop ?? meta.background ?? meta.poster;
  const logo = meta.logo ?? tm?.logo;
  const rating = Number(meta.imdbRating ?? tm?.details?.vote_average);
  const year = meta.releaseInfo ?? (meta.year ? String(meta.year) : undefined);
  const genres = meta.genres?.length ? meta.genres : tm?.details?.genres?.map((g) => g.name) ?? [];
  const runtime = runtimeLabel(meta, tm?.details?.runtime ?? tm?.details?.episode_run_time?.[0]);
  const card = { metaId: historyId, type: mediaType, name: meta.name, poster: meta.poster, background: meta.background, logo, year };
  // TMDB has answered, failed, or is not asked at all: what it knows about the title is as known as it will be.
  const tmdbSettled = !tmdbQ.isLoading;
  // A film that is not out yet has no sources worth preparing (prefetch.ts).
  const release = { ready: tmdbSettled, released: movieReleased({ status: tm?.details?.status, tmdbDate: tm?.details?.release_date, addonDate: meta.released }, Date.now()) };

  return (
    <div className="title">
      <div className="title__backdrop">
        <Img src={background} alt="" className="title__backdrop-img" loading="eager" />
        <div className="title__backdrop-shade" />
      </div>
      <header className="title__head">
        {logo ? <Img src={logo} alt={meta.name} className="title__logo" loading="eager" fallback={<h1 className="title__name">{meta.name}</h1>} /> : <h1 className="title__name">{meta.name}</h1>}
        <div className="title__meta">
          {/* The page's one score, as always. With an MDBList key the ratings line below takes its place. */}
          {!moreRatings && rating > 0 && (
            <span className="title__rating">
              <Star size={14} fill="currentColor" strokeWidth={0} /> {rating.toFixed(1)}
            </span>
          )}
          {year && <span>{year}</span>}
          {runtime && <span>{runtime}</span>}
          {tm?.certification && <span className="tag">{tm.certification}</span>}
          {mediaType === 'series' && tm?.details?.number_of_seasons && <span>{tm.details.number_of_seasons} season{tm.details.number_of_seasons > 1 ? 's' : ''}</span>}
          {genres.slice(0, 4).map((g) => (
            <span key={g} className="title__genre">
              {g}
            </span>
          ))}
        </div>
        <Ratings id={id} kind={mediaType} tm={tm} tmdbSettled={tmdbSettled} fallback={rating > 0 ? rating : undefined} active={screen.active} />
        <TitleActions meta={meta} id={historyId} type={mediaType} card={card} trailer={tm?.trailer} release={release} />
      </header>

      {/* In this order: About, Where to watch, the episodes or the film's series, Videos, cast,
          Reviews, More like this. What comes late (anything from TMDB) arrives below the buttons,
          and each part that asks for something of its own holds its place or is far down. */}
      {show.showAbout && <About meta={meta} tm={tm} />}
      {show.showWhereToWatch && <WhereToWatch kind={tm?.kind} tmdbId={tm?.tmdbId} pending={!tmdbSettled} active={screen.active} />}

      {mediaType === 'series' ? <Episodes meta={meta} id={historyId} initialSeason={initialSeason} /> : <FilmSeries tm={tm} active={screen.active} />}

      {show.showVideos && <Videos videos={videos} name={meta.name} />}
      <Credits id={id} type={type} meta={meta} />
      {show.showReviews && <Reviews kind={tm?.kind} tmdbId={tm?.tmdbId} active={screen.active} />}
      <MoreLikeThis id={id} type={type} />
    </div>
  );
}

function TitleSkeleton() {
  return (
    <div className="title">
      <div className="title__backdrop">
        <Skeleton className="title__backdrop-img" />
      </div>
      <header className="title__head">
        <Skeleton style={{ width: 380, height: 110, borderRadius: 12 }} />
        <Skeleton style={{ width: 320, height: 18, marginTop: 24 }} />
        <Skeleton style={{ width: 620, height: 64, marginTop: 18 }} />
      </header>
    </div>
  );
}

/** `id` is the title's history id (see Title). */
function TitleActions({ meta, id, type, card, trailer, release }: { meta: Meta; id: string; type: 'movie' | 'series'; card: Parameters<typeof toggleWatchlist>[0]; trailer?: string; release: { ready: boolean; released: boolean } }) {
  const progress = useHistory((s) => s.progress);
  const watched = useHistory((s) => s.watched);
  const inList = useHistory((s) => !!s.library[titleKey(id, type)]);
  const isFav = useIsFavourite(id, type);
  const dropped = useIsDropped(id, type);
  // "Always start from the beginning" means Play never resumes, so it must not say it will.
  const resumes = useSettings((s) => s.settings.playback.resume !== 'start');
  const spoil = useSpoilers();
  const [trailerOpen, setTrailerOpen] = useState(false);

  // What the main button will do, in its own words (plan.ts): Play, Resume and what is left,
  // Rewatch once everything out so far is watched, or that the next thing is not out yet. Which
  // episode it is follows the same rule as the launch (pickEpisode, resumePoint), and the watched
  // marks are part of it: marking an episode moves on to the next.
  const plan = useMemo(() => {
    if (type === 'movie') return moviePlan({ resume: resumes ? resumePoint(progress, id) : null, watched: !!watched[id] });
    return seriesPlan({
      main: episodeGuide(meta).main,
      pick: pickEpisode(meta, id),
      resumeOf: (ep) => (resumes ? resumePoint(progress, id, ep.season, ep.episode) : null),
      watched: Object.values(watched).filter((w) => w.metaId === id && w.type === 'series'),
      now: Date.now(),
      hideTitles: spoil.hide && spoil.hideTitles,
    });
  }, [type, progress, watched, id, meta, resumes, spoil.hide, spoil.hideTitles]);

  // Sources ready before Play is pressed (prefetch.ts), for what Play or Resume would start. Not
  // for a rewatch: a page of something already watched is mostly opened for other reasons.
  usePrefetchSources({
    meta,
    id,
    type,
    card,
    ep: plan.ep,
    released: type === 'movie' ? release.released : !!plan.ep && hasAired(plan.ep, Date.now()),
    ready: (plan.kind === 'play' || plan.kind === 'resume') && (type === 'series' || release.ready),
  });

  const start = (choose = false, fromStart = false) => {
    // A rewatch starts from the top, whichever way it is started. The watched marks stay.
    const opts = { choose, fromStart: fromStart || plan.fromStart };
    if (type === 'movie') return void playMovie(meta, id, card, opts);
    // Not out yet: Play says when. Sources still asks, for whoever knows better than the date.
    if (plan.kind === 'unaired' && !choose) return void toast.info(`${plan.detail}.`);
    if (plan.ep) return void playEpisode(meta, id, plan.ep, opts);
    // A show whose metadata lists no episodes: say so instead of a button that does nothing.
    toast.info('This show has no episodes listed yet, so there is nothing to play.');
  };

  const movieWatched = type === 'movie' && !!watched[id];
  const h = useHistory.getState();

  return (
    <div className="title__actions">
      <Button
        variant="primary"
        size="lg"
        className={`title__play ${plan.kind === 'unaired' ? 'is-waiting' : ''}`}
        icon={plan.kind === 'rewatch' ? <RotateCcw size={19} /> : plan.kind === 'unaired' ? <Clock size={19} /> : <Play size={19} fill="currentColor" strokeWidth={0} />}
        aria-label={plan.spoken}
        onClick={() => start()}
      >
        <span className="title__play-text">
          <span>{plan.label}</span>
          {plan.detail && <span className="title__play-detail">{plan.detail}</span>}
        </span>
        {plan.progress !== undefined && (
          <span className="title__play-progress">
            <ProgressLine value={plan.progress} />
          </span>
        )}
      </Button>
      <Button variant="secondary" size="lg" icon={<ListVideo size={18} />} onClick={() => start(true)}>
        Sources
      </Button>
      {trailer && (
        <Button variant="secondary" size="lg" icon={<Clapperboard size={18} />} onClick={() => setTrailerOpen(true)}>
          Trailer
        </Button>
      )}
      <IconButton label={inList ? 'Remove from Watchlist' : 'Add to Watchlist'} size="lg" active={inList} className="ibtn--glass" onClick={() => void toggleWatchlist(card)}>
        {inList ? <BookmarkCheck size={20} /> : <Bookmark size={20} />}
      </IconButton>
      <IconButton label={isFav ? 'Remove from favourites' : 'Add to favourites'} size="lg" active={isFav} className="ibtn--glass" onClick={() => void toggleFavourite(card)}>
        <Heart size={20} fill={isFav ? 'currentColor' : 'none'} />
      </IconButton>
      <Menu
        trigger={(p) => (
          <IconButton label="More" size="lg" className="ibtn--glass" ref={p.ref} onClick={p.onClick} aria-expanded={p['aria-expanded']}>
            <MoreHorizontal size={20} />
          </IconButton>
        )}
        items={[
          ...(plan.progress !== undefined ? [{ label: 'Play from the beginning', icon: <RotateCcw size={16} />, onSelect: () => start(false, true) }] : []),
          ...(type === 'series' && plan.ep ? [{ label: 'Play a random episode', icon: <Shuffle size={16} />, onSelect: () => void playShuffled(meta, id) }] : []),
          type === 'movie'
            ? {
                label: movieWatched ? 'Mark as unwatched' : 'Mark as watched',
                icon: movieWatched ? <CircleSlash size={16} /> : <CheckCircle2 size={16} />,
                onSelect: () => (movieWatched ? h.unmarkWatched([{ metaId: id, type }]) : h.markWatched([{ metaId: id, type }])),
              }
            : {
                label: 'Mark every aired episode watched',
                icon: <CheckCircle2 size={16} />,
                onSelect: () => {
                  // The running order: a season's extras and the specials are not "every episode".
                  const eps = unwatchedOf(id, episodeGuide(meta).main.filter((e) => hasAired(e, Date.now())));
                  if (eps.length) h.markWatched(eps.map((e) => ({ metaId: id, type, season: e.season, episode: e.episode })));
                  toast.success(eps.length ? `${eps.length} episode${eps.length > 1 ? 's' : ''} marked watched` : 'Every aired episode is already marked watched');
                },
              },
          ...(type === 'series'
            ? [
                {
                  label: 'Mark every episode unwatched',
                  icon: <CircleSlash size={16} />,
                  onSelect: () => {
                    const eps = Object.values(useHistory.getState().watched).filter((w) => w.metaId === id);
                    h.unmarkWatched(eps.map((w) => ({ metaId: id, type, season: w.season, episode: w.episode, tmdbId: w.tmdbId })));
                    toast.success('Episodes marked unwatched');
                  },
                },
                // Not the same as removing it from Continue Watching: a dropped show stays away
                // when new episodes come, until it is played again or resumed here.
                dropped
                  ? { label: 'Resume watching this show', icon: <Play size={16} />, onSelect: () => resumeShow(card) }
                  : { label: 'Stop watching this show', icon: <Ban size={16} />, onSelect: () => void dropShow(card) },
              ]
            : []),
        ]}
      />
      <Dialog open={trailerOpen} onClose={() => setTrailerOpen(false)} title={`${meta.name} · Trailer`} width={1100}>
        {trailer && (
          <div className="trailer-frame">
            <iframe title="Trailer" src={`https://www.youtube-nocookie.com/embed/${trailer}?autoplay=1&rel=0&modestbranding=1`} allow="autoplay; encrypted-media; fullscreen" allowFullScreen />
          </div>
        )}
      </Dialog>
      {/* Caught up with a show that is still running: when the next episode comes. */}
      {plan.note && <p className="title__note">{plan.note}</p>}
    </div>
  );
}

/**
 * Shuffle: plays a random episode of the show that has aired, from its start. None comes round
 * again until every one has had its turn (shuffle.ts keeps the round, per show and per profile).
 * Specials and a season's extras are not part of it.
 */
async function playShuffled(meta: Meta, id: string) {
  const now = Date.now();
  const pool = episodeGuide(meta).main.filter((e) => hasAired(e, now));
  const slot = (e: EpisodeRef) => `${e.season}:${e.episode}`;
  const drawn = await nextShuffled(id, pool.map(slot));
  const ep = pool.find((e) => slot(e) === drawn);
  if (!ep) return void toast.info('This show has no aired episodes to shuffle yet.');
  void playEpisode(meta, id, ep, { fromStart: true });
}

/**
 * The episodes of `list` not marked watched yet. Marking several at once leaves the ones already
 * watched alone: their dates stay, and the tracker does not count another play of each.
 */
function unwatchedOf(id: string, list: EpisodeRef[]): EpisodeRef[] {
  const watched = useHistory.getState().watched;
  return list.filter((e) => !watched[watchKey(id, e.season, e.episode)]);
}

/** `id` is the title's history id (see Title). */
function Episodes({ meta, id, initialSeason }: { meta: Meta; id: string; initialSeason?: number }) {
  // One guide for the page (library/episodes): seasons in order with Specials last, each with
  // its episodes and, apart from them, the extras the data files in that season.
  const guide = useMemo(() => episodeGuide(meta), [meta]);
  const progress = useHistory((s) => s.progress);
  const watched = useHistory((s) => s.watched);
  // With "Show the Specials season" off, Specials are listed only for someone who has started
  // or watched one, or who came here for one (plan.ts).
  const showSpecials = useSettings((s) => s.settings.metadata.showSpecials);
  const seasons = useMemo(
    () => visibleSeasons(guide.seasons, { showSpecials, specialsInUse: !showSpecials && specialsInUse(id, progress, watched), asked: initialSeason }),
    [guide, showSpecials, id, progress, watched, initialSeason],
  );
  // "Hide episode spoilers": what of an unwatched episode is kept back (spoilers.ts).
  const spoil = useSpoilers();
  const pick = useMemo(() => pickEpisode(meta, id), [meta, id, progress, watched]); // eslint-disable-line react-hooks/exhaustive-deps
  const [season, setSeason] = useState<number | undefined>(initialSeason);
  const wanted = season ?? pick?.ep.season;
  const group = seasons.find((g) => g.season === wanted) ?? seasons.find((g) => g.season > 0) ?? seasons[0];
  const h = useHistory.getState();
  const now = Date.now();

  if (!group) return null;
  const current = group.season;

  // Over what has aired: a season still running is "watched" once every episode out so far is.
  // Its extras are not part of that.
  const aired = group.episodes.filter((e) => hasAired(e, now));
  const seasonWatched = aired.length > 0 && aired.every((e) => watched[watchKey(id, e.season, e.episode)]);

  const row = (e: EpisodeRef, i: number) => {
    const key = watchKey(id, e.season, e.episode);
    const p = progress[key];
    const isWatched = !!watched[key];
    // A calendar day in local time (see airTime), so it shows as the date the addon gave.
    const released = airTime(e.released);
    const upcoming = Number.isFinite(released) && released > now;
    const isNext = pick?.ep === e;
    const view = spoil.view(e, { watched: isWatched, started: !!p });
    const onPlay =() => (upcoming ? toast.info(`Airs ${new Date(released).toLocaleDateString()}`) : void playEpisode(meta, id, e));
    return (
      <article
        // The guide's key, never the addon's video id: an addon that lists a video twice would
        // otherwise leave rows of one season standing at the top of the next.
        key={episodeKey(e, i)}
        className={`episode ${isWatched ? 'is-watched' : ''} ${upcoming ? 'is-upcoming' : ''} ${isNext ? 'is-next' : ''}`}
        onContextMenu={(ev) =>
          openContextMenu(ev, [
            { label: 'Play', icon: <Play size={16} />, onSelect: onPlay, disabled: upcoming },
            { label: 'Play from the beginning', icon: <RotateCcw size={16} />, onSelect: () => void playEpisode(meta, id, e, { fromStart: true }), disabled: upcoming || !p },
            { label: 'Choose a source', icon: <ListVideo size={16} />, onSelect: () => void playEpisode(meta, id, e, { choose: true }), disabled: upcoming },
            'divider',
            isWatched
              ? { label: 'Mark as unwatched', icon: <CircleSlash size={16} />, onSelect: () => h.unmarkWatched([{ metaId: id, type: 'series', season: e.season, episode: e.episode }]) }
              : { label: 'Mark as watched', icon: <CheckCircle2 size={16} />, onSelect: () => h.markWatched([{ metaId: id, type: 'series', season: e.season, episode: e.episode }]) },
            {
              label: 'Mark watched up to here',
              icon: <CheckCircle2 size={16} />,
              onSelect: () => {
                // Every episode before it in the running order; an extra or a special adds itself.
                const before = guide.main.filter((x) => byOrder(x, e) <= 0);
                const upto = unwatchedOf(id, e.extra || e.season === 0 ? [...before, e] : before);
                if (upto.length) h.markWatched(upto.map((x) => ({ metaId: id, type: 'series', season: x.season, episode: x.episode })));
              },
            },
          ])
        }
      >
        <button className="episode__thumb" onClick={onPlay} aria-label={`Play episode ${e.episode}`}>
          <Img src={e.thumbnail} alt="" className={`episode__img ${view.blurStill ? SPOILER_CLASS : ''}`} fallback={<span className="episode__noimg">E{e.episode}</span>} />
          {!upcoming && (
            <span className="episode__play" aria-hidden>
              <Play size={18} fill="currentColor" strokeWidth={0} />
            </span>
          )}
          {isWatched && (
            <span className="episode__watched" title="Watched">
              <CheckCircle2 size={16} />
            </span>
          )}
          {p && (
            <span className="episode__progress">
              <ProgressLine value={p.positionS / p.durationS} />
            </span>
          )}
        </button>
        <div className="episode__text">
          <h3 className="episode__title">
            <span className="episode__num">{e.episode}.</span> {view.title}
          </h3>
          <p className="episode__meta">
            {Number.isFinite(released) && <span>{upcoming ? `Airs ${new Date(released).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}` : new Date(released).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</span>}
            {e.runtime !== undefined && <span>{Math.round(e.runtime)} min</span>}
            {p && (
              <span>
                <Clock size={12} /> {formatTime(p.durationS - p.positionS)} left
              </span>
            )}
          </p>
          {view.overview && <p className="episode__overview">{view.overview}</p>}
        </div>
      </article>
    );
  };

  return (
    <section className="episodes" aria-label="Episodes">
      <header className="episodes__head">
        {/* A few seasons fit as tabs; more than that would run off the page, so they become one picker. */}
        {seasons.length > SEASON_TABS_MAX ? (
          <Select value={current} label="Season" onChange={setSeason} options={seasons.map((g) => ({ value: g.season, label: seasonLabel(g.season) }))} />
        ) : (
          <div className="episodes__seasons" role="tablist" aria-label="Seasons">
            {seasons.map((g) => (
              <button key={g.season} role="tab" aria-selected={g.season === current} className={`chip ${g.season === current ? 'is-on' : ''}`} onClick={() => setSeason(g.season)}>
                {seasonLabel(g.season)}
              </button>
            ))}
          </div>
        )}
        <div className="episodes__tools">
          {guide.main.length > 1 && (
            <Button variant="ghost" size="sm" icon={<Shuffle size={16} />} title="Plays a random episode that has aired. None comes round again until every one has had its turn." onClick={() => void playShuffled(meta, id)}>
              Shuffle
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            icon={seasonWatched ? <CircleSlash size={16} /> : <CheckCircle2 size={16} />}
            onClick={() => {
              const items = (seasonWatched ? aired : unwatchedOf(id, aired)).map((e) => ({ metaId: id, type: 'series' as const, season: e.season, episode: e.episode }));
              if (!items.length) return;
              if (seasonWatched) h.unmarkWatched(items);
              else h.markWatched(items);
            }}
          >
            {seasonWatched ? 'Mark season unwatched' : 'Mark season watched'}
          </Button>
        </div>
      </header>
      {/* Keyed by season: another season's rows are new rows, never the old ones rearranged. */}
      <div className="episodes__grid" key={`s${current}`}>
        {group.episodes.map(row)}
      </div>
      {group.extras.length > 0 && (
        <>
          <h3 className="episodes__group">
            Extras <span className="episodes__group-count">{group.extras.length}</span>
          </h3>
          <div className="episodes__grid" key={`x${current}`}>
            {group.extras.map(row)}
          </div>
        </>
      )}
    </section>
  );
}

function Credits({ id, type, meta }: { id: string; type: string; meta: Meta }) {
  const tm = useTmdb(type, id).data;
  const cast = tm?.details?.credits?.cast?.slice(0, 20) ?? [];
  const fallback = !cast.length ? meta.app_extras?.cast ?? (meta.cast ?? []).map((name) => ({ name })) : [];
  if (!cast.length && !fallback.length) return null;
  return (
    <Row title="Cast">
      {cast.map((c) => (
        <button key={c.id} className="person" onClick={() => navigate({ name: 'person', id: c.id, label: c.name })}>
          <Img src={tmdbImage(c.profile_path, 'w185')} alt="" className="person__img" fallback={<span className="person__mono">{c.name[0]}</span>} />
          <span className="person__name">{c.name}</span>
          {c.character && <span className="person__role">{c.character}</span>}
        </button>
      ))}
      {fallback.map((c, i) => (
        <div key={i} className="person">
          <Img src={'photo' in c ? (c.photo as string | undefined) : undefined} alt="" className="person__img" fallback={<span className="person__mono">{c.name[0]}</span>} />
          <span className="person__name">{c.name}</span>
        </div>
      ))}
    </Row>
  );
}

function MoreLikeThis({ id, type }: { id: string; type: string }) {
  const tm = useTmdb(type, id).data;
  // What the profile's own taste says about these titles (recs/): the ones it dismissed are left
  // out here as on Home, and one that is also a pick of its own says so in its preview.
  const related = useRelated();
  const kind = tm?.kind === 'movie' ? 'movie' : 'series';
  const kindOf = (r: { media_type?: string }) => (r.media_type === 'tv' ? 'tv' : r.media_type === 'movie' ? 'movie' : kind === 'movie' ? 'movie' : 'tv');
  const recs = (tm?.details?.recommendations?.results ?? [])
    .filter((r) => r.poster_path && !related.dismissed(kindOf(r), r.id))
    .slice(0, 20);
  if (!recs.length) return null;
  return (
    <Row title="More like this">
      {recs.map((r: (typeof recs)[number] & { genre_ids?: number[]; original_language?: string }) => (
        <PosterCard
          key={r.id}
          why={related.why({ kind: kindOf(r), id: r.id, genres: r.genre_ids ?? [], lang: r.original_language })}
          title={{
            metaId: `tmdb:${r.id}`,
            type: r.media_type === 'tv' ? 'series' : r.media_type === 'movie' ? 'movie' : kind,
            name: r.title ?? r.name,
            poster: tmdbImage(r.poster_path, 'w342'),
            background: tmdbImage(r.backdrop_path, 'w1280'),
            year: (r.release_date ?? r.first_air_date)?.slice(0, 4),
            rating: r.vote_average ? r.vote_average.toFixed(1) : undefined,
          }}
        />
      ))}
    </Row>
  );
}
