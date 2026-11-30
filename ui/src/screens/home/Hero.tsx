import { useEffect, useMemo, useRef, useState } from 'react';
import { Info, Play, Plus, Check, Star, Volume2, VolumeX } from 'lucide-react';
import type { MetaPreview } from '../../addons/types';
import { Button, IconButton } from '../../ui/controls';
import { Img } from '../../ui/Img';
import { navigate, useScreen } from '../../nav/router';
import { asMediaType, useTmdb } from '../../data/hooks';
import { useSettings } from '../../state/settings';
import { toggleWatchlist, useInWatchlist } from '../../library/watchlist';
import { playTitle } from '../../player/launch';
import { TrailerFrame, useImdbTrailer, useSoloTrailer, type TrailerSound } from '../../media/TrailerFrame';
import { imdbIdOf } from '../../meta/imdbTrailer';
import { heroCast, initials } from './heroCast';
import './hero.css';

const ROTATE_MS = 9000;
/** How long a title has been showing before its trailer starts by itself. */
const TRAILER_AUTO_MS = 2500;
/** How long the pointer rests on the banner before its trailer starts, when trailers wait for that. */
const TRAILER_HOVER_MS = 900;

/** A title in the banner. `why` is the reason it was chosen for this profile, when it was ("Season 3 is out"). */
export type HeroItem = MetaPreview & { why?: string };

/**
 * How the banner is drawn: edge to edge behind the top of the window (`full`), or as a rounded
 * card set in from the window's edges (`card`), with everything of it inside the card: the
 * picture, the trailer (cut to the same corners), the text, the dots and the sound control.
 */
export type HeroVariant = 'full' | 'card';

/**
 * The featured banner at the top of Home. It behaves the way streaming services' billboards do:
 * a title's art shows first, then its trailer fades in over it, the description steps aside and
 * the logo shrinks while it plays, and when the trailer ends the banner moves to the next title.
 */
export function Hero({ items, variant = 'full' }: { items: HeroItem[]; variant?: HeroVariant }) {
  const featured = useMemo(() => items.filter((i) => i.background || i.poster).slice(0, 8), [items]);
  const [index, setIndex] = useState(0);
  // Other titles (the day's picks arrived, or the rows that feed the banner changed): it starts
  // again from the first of them.
  const lineup = featured.map((m) => m.id).join('|');
  useEffect(() => setIndex(0), [lineup]);
  const [hovered, setHovered] = useState(false);
  // A trailer is loading or playing: the banner waits for it instead of rotating away.
  const [trailer, setTrailer] = useState(false);
  const section = useRef<HTMLElement>(null);
  const [inView, setInView] = useState(true);
  // Home stays mounted behind other screens and under the player: the banner rests there, and
  // forgets the pointer (it gets no "leave" once it is hidden).
  const { active } = useScreen();
  useEffect(() => {
    if (!active) setHovered(false);
  }, [active]);
  // Scrolled out of sight, a trailer stops (and the banner does not rotate unseen).
  const hasItems = featured.length > 0;
  useEffect(() => {
    const el = section.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => setInView(entries.some((e) => e.intersectionRatio >= 0.45)), { threshold: [0, 0.45, 1] });
    io.observe(el);
    return () => io.disconnect();
  }, [hasItems]);

  // A window that is minimised or covered reports nothing through the observer above: the
  // banner rests then too, or it would play trailer after trailer (with sound) to nobody.
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible');
  useEffect(() => {
    const seen = () => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', seen);
    return () => document.removeEventListener('visibilitychange', seen);
  }, []);
  // The title showing has a trailer about to start by itself: the dot fills for that wait, not
  // for a rotation that will not happen.
  const [trailerDue, setTrailerDue] = useState(false);

  const live = active && inView && visible;
  const paused = hovered || !live || trailer;
  const count = featured.length;
  /** The title showing. One place for the slides and the dots, so both agree when the list gets shorter. */
  const at = count ? index % count : 0;
  const current = featured[at];

  useEffect(() => {
    if (paused || count < 2) return;
    const t = window.setTimeout(() => setIndex((i) => (i + 1) % count), ROTATE_MS);
    return () => window.clearTimeout(t);
  }, [index, paused, count]);

  if (!current) return <div className="hero hero--empty" />;
  return (
    <section ref={section} className={`hero hero--${variant}`} onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)} aria-roledescription="carousel" aria-label="Featured">
      {featured.map((m, i) => (
        <HeroSlide
          key={m.id}
          meta={m}
          active={i === at}
          // Only the title showing and its neighbours hold their big picture; the rest wait their turn.
          near={count < 3 || [0, 1, count - 1].includes((i - at + count) % count)}
          live={live}
          hovered={hovered && active}
          onTrailer={setTrailer}
          onTrailerDue={setTrailerDue}
          onTrailerEnd={() => count > 1 && setIndex((n) => (n + 1) % count)}
        />
      ))}
      {count > 1 && (
        <div className="hero__dots" role="tablist">
          {featured.map((m, i) => (
            <button key={m.id} role="tab" aria-selected={i === at} aria-label={m.name} className={`hero__dot ${i === at ? 'is-on' : ''}`} onClick={() => setIndex(i)}>
              {i === at && !paused && <span className="hero__dot-fill" style={{ animationDuration: `${trailerDue ? TRAILER_AUTO_MS : ROTATE_MS}ms` }} />}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

/** The banner's sound controls, bottom right while a trailer shows: a volume slider that opens out, and the mute button. */
function HeroSound({ sound, volume, toggleSound, changeVolume }: TrailerSound) {
  return (
    <div className="hero__sound">
      <input className="hero__volume" type="range" min={0} max={100} step={1} value={sound ? volume : 0} aria-label="Trailer volume" onChange={(e) => changeVolume(Number(e.target.value))} />
      <IconButton label={sound ? 'Mute the trailer' : 'Turn the trailer sound on'} size="lg" className="ibtn--glass" onClick={toggleSound}>
        {sound ? <Volume2 size={20} /> : <VolumeX size={20} />}
      </IconButton>
    </div>
  );
}

interface SlideProps {
  meta: HeroItem;
  active: boolean;
  near: boolean;
  /** Home is the screen in front and the banner is in view. */
  live: boolean;
  hovered: boolean;
  onTrailer: (on: boolean) => void;
  /** This title, while it shows, has a trailer that will start by itself (or no longer has). */
  onTrailerDue: (due: boolean) => void;
  onTrailerEnd: () => void;
}

function HeroSlide({ meta, active, near, live, hovered, onTrailer, onTrailerDue, onTrailerEnd }: SlideProps) {
  const type = asMediaType(meta.type);
  const tmdb = useTmdb(meta.type, active ? meta.id : undefined);
  const trailersOn = useSettings((s) => s.settings.appearance.heroTrailers);
  const start = useSettings((s) => s.settings.appearance.heroTrailerStart);
  const inList = useInWatchlist(meta.id, type);
  const [showTrailer, setShowTrailer] = useState(false);
  // The trailer's picture is on screen (not just loading): the text makes room for it.
  const [playing, setPlaying] = useState(false);
  // One trailer per showing of a title: after it has ended it does not start again by itself.
  const [played, setPlayed] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const trailerId = tmdb.data?.trailer;
  // IMDb's own file of the trailer comes first (TrailerFrame), YouTube's when IMDb has none. Asked
  // for the title on show while it shows, so the answer is in before its trailer is due.
  const imdbOn = useSettings((s) => s.settings.appearance.trailerSource) !== 'youtube';
  const imdbId = imdbOn ? imdbIdOf(meta.id, tmdb.data?.details?.external_ids?.imdb_id) : undefined;
  const imdbTrailer = useImdbTrailer(active ? imdbId : undefined, 'banner');
  const hasTrailer = !!trailerId || !!imdbTrailer;
  // A poster's hover preview is playing its own trailer: the banner's waits, as when out of sight.
  const waiting = useSoloTrailer() || !live;

  useEffect(() => {
    if (!active) setPlayed(false);
  }, [active]);

  // The trailer starts by itself after a moment on the title, or only when the pointer rests on
  // the banner, as Settings says. It stops when the banner is left, scrolled away or covered.
  useEffect(() => {
    window.clearTimeout(timer.current);
    const allowed = active && trailersOn && hasTrailer && (start === 'auto' ? !played : hovered);
    if (!allowed) {
      setShowTrailer(false);
      setPlaying(false);
      return;
    }
    // One that is already there stays (paused while the banner is out of sight); building it up
    // and tearing it down while the page scrolls is what makes scrolling stutter.
    if (showTrailer || !live) return;
    timer.current = window.setTimeout(() => setShowTrailer(true), start === 'auto' ? TRAILER_AUTO_MS : TRAILER_HOVER_MS);
    return () => window.clearTimeout(timer.current);
  }, [active, live, hovered, trailersOn, hasTrailer, start, played, showTrailer]);

  // The banner waits for a trailer that is loading or playing.
  useEffect(() => {
    if (!active) return;
    onTrailer(showTrailer);
    return () => onTrailer(false);
  }, [active, showTrailer, onTrailer]);

  // And knows when one is about to start by itself.
  const due = active && trailersOn && hasTrailer && start === 'auto' && !played;
  useEffect(() => {
    if (!active) return;
    onTrailerDue(due);
    return () => onTrailerDue(false);
  }, [active, due, onTrailerDue]);

  const background = tmdb.data?.backdrop ?? meta.background ?? meta.poster;
  const logo = meta.logo ?? tmdb.data?.logo;
  const rating = Number(meta.imdbRating);
  const year = meta.releaseInfo ?? (meta.year ? String(meta.year) : undefined);
  const genres = (meta.genres ?? tmdb.data?.details?.genres?.map((g) => g.name) ?? []).slice(0, 3);
  const overview = meta.description ?? tmdb.data?.details?.overview;
  // Who is in it: from the credits that came with the one request made for the title on show.
  // A slide that is not showing has asked for nothing, and names nobody.
  const cast = useMemo(() => (active ? heroCast(tmdb.data?.details) : []), [active, tmdb.data]);
  const card = { metaId: meta.id, type, name: meta.name, poster: meta.poster, background: meta.background, logo, year };

  return (
    <div className={`hero__slide ${active ? 'is-active' : ''} ${playing && !waiting ? 'is-playing' : ''}`} aria-hidden={!active} inert={!active}>
      {near && <Img src={background} alt="" className="hero__backdrop" loading="eager" />}
      {active && showTrailer && hasTrailer && (
        // The shared frame gives up on a trailer that never starts (onEnded), and the banner moves along.
        <TrailerFrame
          id={trailerId}
          imdbId={imdbId}
          size="banner"
          name={meta.name}
          paused={waiting}
          className="hero__trailer"
          controls={(sound) => <HeroSound {...sound} />}
          onShown={() => setPlaying(true)}
          onEnded={() => {
            setPlayed(true);
            setShowTrailer(false);
            setPlaying(false);
            onTrailerEnd();
          }}
        />
      )}
      <div className="hero__shade" />
      <div className="hero__content">
        {meta.why && <div className="hero__why">{meta.why}</div>}
        {logo ?<Img src={logo} alt={meta.name} className="hero__logo" loading="eager" fallback={<h1 className="hero__title">{meta.name}</h1>} /> : <h1 className="hero__title">{meta.name}</h1>}
        <div className="hero__meta">
          {rating > 0 && (
            <span className="hero__rating">
              <Star size={13} fill="currentColor" strokeWidth={0} /> {rating.toFixed(1)}
            </span>
          )}
          {year && <span>{year}</span>}
          {tmdb.data?.certification && <span className="tag">{tmdb.data.certification}</span>}
          {genres.map((g) => (
            <span key={g}>{g}</span>
          ))}
        </div>
        {overview && <p className="hero__overview">{overview}</p>}
        {/* Its place is held while TMDB is asked, so the text above does not jump when the names arrive. */}
        {(cast.length > 0 || (active && tmdb.isLoading)) && (
          <ul className="hero__cast" aria-label="Cast">
            {cast.map((p) => (
              <li key={p.id} className="hero__person">
                <Img
                  src={p.face}
                  alt=""
                  className="hero__face"
                  loading="eager"
                  fallback={
                    <span className="hero__face hero__face--none" aria-hidden>
                      {initials(p.name)}
                    </span>
                  }
                />
                <span className="hero__person-name">{p.name}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="hero__actions">
          <Button variant="primary" size="lg" icon={<Play size={18} fill="currentColor" strokeWidth={0} />} onClick={() => void playTitle(type, meta.id, card)}>
            Play
          </Button>
          <Button variant="secondary" size="lg" icon={<Info size={18} />} onClick={() => navigate({ name: 'title', type, id: meta.id })}>
            Details
          </Button>
          <IconButton label={inList ? 'Remove from Watchlist' : 'Add to Watchlist'} size="lg" className="ibtn--glass" active={inList} onClick={() => void toggleWatchlist(card)}>
            {inList ? <Check size={20} /> : <Plus size={20} />}
          </IconButton>
        </div>
      </div>
    </div>
  );
}
