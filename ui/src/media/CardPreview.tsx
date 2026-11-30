// What a card opens into when the pointer rests on it (cards.tsx decides when, usePreview): the
// title's backdrop, then its trailer over that, with its logo, a line of facts and the things to
// do with it.
//
// A poster in a row widens in place to a 16:9 picture of the same height, and the row makes room
// (RowHost). Anywhere else (a grid, a list's page) and for a wide card (Continue Watching, the
// feature rows, Upcoming) the preview floats over the card instead, without moving anything
// around it: a poster's opens to the same 16:9 picture centred on it, a wide card's grows a
// little. Either way it is kept inside the grid or the row.
//
// It exists for the one card being looked at only. It is made, hidden, a moment before the card
// opens ('warm'), so the trailer is already loading, unseen and unheard, when it does. Everything
// it needs (TMDB's answer, the trailer's frame, the listeners that close it when the page
// scrolls) starts here and goes when it closes.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, Info, Play, Plus, Volume2, VolumeX } from 'lucide-react';
import { useTmdb } from '../data/hooks';
import { toggleWatchlist, useInWatchlist } from '../library/watchlist';
import { navigate, useScreen } from '../nav/router';
import { Button, IconButton, ProgressLine } from '../ui/controls';
import type { CardTitle } from './actions';
import type { RowHost } from './Row';
import { useSettings } from '../state/settings';
import { imdbIdOf, imdbTrailer } from '../meta/imdbTrailer';
import { CLEAR_AFTER_PLAYING_MS, TrailerFrame, trailerFailedBefore, trailerToTry } from './TrailerFrame';
import { claimPreview, EXPAND_MS, EXPAND_RATIO, floatPlacement, floatSize, previewArt, previewFacts, type Bounds } from './preview';

/** Where a card's preview is: none, made ready out of sight, open, or on its way back to the card. */
export type PreviewPhase = 'closed' | 'warm' | 'open' | 'closing';

/** A preview's trailer that has not started by now is given up on: the backdrop stays. */
export const PREVIEW_GIVE_UP_MS = 8000;

export interface CardPreviewProps {
  title: CardTitle;
  /** The card: the element that widens (in a row), or that the preview floats over. */
  card: React.RefObject<HTMLDivElement | null>;
  /** The row a poster widens in. Without one (or for a wide card) the preview floats. */
  row: RowHost | null;
  kind: 'poster' | 'wide';
  phase: Exclude<PreviewPhase, 'closed'>;
  /** Where on the screen the pointer was when the card opened. */
  pointerX: number;
  /** One line under the title: why the title is here ("Because you watched Severance"), or the episode a Continue Watching card plays. */
  why?: string;
  /** The picture to open on (a wide card's own). Otherwise the title's backdrop. */
  art?: string;
  /** How far into it the person is (0..1), drawn along the foot. */
  progress?: number;
  /** What Play does. Without it there is no Play (an episode that has not aired). */
  onPlay?: () => void;
  /** A click on the picture of a floating preview: what a click on the card itself does. */
  onOpen: () => void;
  /** Moves the card on: 'closing' to start closing, 'closed' once it is only a card again. */
  onState: (phase: PreviewPhase) => void;
}

/**
 * A picture in the preview that fades in once it has loaded (`.img.is-ready`, as ui/Img does),
 * with what it is waiting for kept per address: a picture that is already in the cache when the
 * preview is made (it was asked for a moment before) is seen as loaded however early its load
 * event comes, and never stays hidden.
 */
function Still({ src, className, alt = '', fallback = null }: { src?: string; className: string; alt?: string; fallback?: React.ReactNode }) {
  const [ready, setReady] = useState<string>();
  const [broken, setBroken] = useState<string>();
  if (!src || broken === src) return <>{fallback}</>;
  return (
    <img
      src={src}
      alt={alt}
      draggable={false}
      decoding="async"
      className={`img${ready === src ? ' is-ready' : ''} ${className}`}
      ref={(el) => {
        if (el?.complete && el.naturalWidth > 0 && ready !== src) setReady(src);
      }}
      onLoad={() => setReady(src)}
      onError={() => setBroken(src)}
    />
  );
}

/** The edges a floating preview stays inside: the part of its row cards rest in, or its grid and the screen. */
function floatBounds(card: HTMLElement): Bounds {
  const scroller = card.closest('.row__scroller');
  if (scroller) {
    const r = scroller.getBoundingClientRect();
    const s = getComputedStyle(scroller);
    return { left: r.left + parseFloat(s.paddingLeft), right: r.left + scroller.clientWidth - parseFloat(s.paddingRight) };
  }
  const screen = card.closest('.screen');
  const across = (card.closest('.grid__row, .wide-grid, .ask-grid, .grid') ?? card.closest('.page-body') ?? screen ?? card).getBoundingClientRect();
  if (!screen) return { left: across.left, right: across.right };
  const s = screen.getBoundingClientRect();
  const bar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--titlebar-h')) || 0;
  return { left: across.left, right: across.right, top: s.top + bar + 8, bottom: s.bottom - 8 };
}

export function CardPreview({ title, card, row, kind, phase, pointerX, why, art, progress, onPlay, onOpen, onState }: CardPreviewProps) {
  const tmdb = useTmdb(title.type, title.metaId);
  const inList = useInWatchlist(title.metaId, title.type);
  const { active } = useScreen();
  const box = useRef<HTMLDivElement>(null);
  // One trailer per opening: one that ended, or never started, leaves the backdrop showing.
  const [trailerOver, setTrailerOver] = useState(false);
  const widens = !!row && kind === 'poster';
  const open = phase === 'open';
  const closing = phase === 'closing';

  // One preview at a time, app-wide.
  useEffect(() => (open ? claimPreview(() => onState('closing')) : undefined), [open, onState]);

  // A poster in a row: the row makes room (and keeps its arrows and snapping out of the way)
  // while it is open, and goes back as it closes. A card that was only made ready leaves the row be.
  const expanded = useRef(false);
  useLayoutEffect(() => {
    const el = card.current;
    if (!widens || !row || !el || phase === 'warm') return;
    if (closing) {
      if (expanded.current) row.settle('closing');
      return;
    }
    expanded.current = true;
    row.expand(el, parseFloat(getComputedStyle(el).getPropertyValue('--card-w')) * EXPAND_RATIO, pointerX);
  }, [widens, phase, closing, card, row, pointerX]);
  useEffect(
    () => () => {
      if (expanded.current) row?.settle('closed');
    },
    [row],
  );

  // A floating preview: where it opens from (the card's picture) and to, measured once it is made
  // and again as it opens. The grid row it lies in is lifted above the rows after it meanwhile.
  useLayoutEffect(() => {
    const el = card.current;
    const me = box.current;
    if (widens || !el || !me || closing) return;
    // The picture as laid out, not as drawn: under the pointer it is lifted and a little enlarged.
    const f = el.querySelector<HTMLElement>('.card__frame') ?? el;
    const at = el.getBoundingClientRect();
    const dx = f === el ? 0 : f.offsetLeft;
    const dy = f === el ? 0 : f.offsetTop;
    const frame = { left: at.left + dx, top: at.top + dy, width: f.offsetWidth, height: f.offsetHeight };
    const size = floatSize(kind, frame);
    const { x, y } = floatPlacement(frame, size, floatBounds(el));
    const set = (k: string, v: number) => me.style.setProperty(k, `${v}px`);
    set('--f0x', dx);
    set('--f0y', dy);
    set('--f0w', frame.width);
    set('--f0h', frame.height);
    set('--fx', dx + x);
    set('--fy', dy + y);
    set('--fw', size.width);
    set('--fh', size.height);
  }, [widens, kind, phase, closing, card]);
  useEffect(() => {
    const lift = card.current?.parentElement;
    if (widens || !open || !lift?.classList.contains('grid__row')) return;
    lift.style.zIndex = '3';
    return () => void (lift.style.zIndex = '');
  }, [widens, open, card]);

  // Closing takes as long as the card takes to go back.
  useEffect(() => {
    if (!closing) return;
    const t = window.setTimeout(() => onState('closed'), EXPAND_MS + 60);
    return () => window.clearTimeout(t);
  }, [closing, onState]);

  // The page scrolling takes the card from under the pointer, and no "leave" comes until the
  // pointer next moves: it closes at once instead (a floating one also when its row scrolls).
  // So does going behind another screen or the player (Play, Details, a click on the picture).
  useEffect(() => {
    if (!open) return;
    const scrollers = [card.current?.closest('.screen'), widens ? null : card.current?.closest('.row__scroller')].filter((s): s is Element => !!s);
    const close = () => onState('closing');
    scrollers.forEach((s) => s.addEventListener('scroll', close, { passive: true }));
    return () => scrollers.forEach((s) => s.removeEventListener('scroll', close));
  }, [open, widens, card, onState]);
  useEffect(() => {
    if (!active && !closing) onState(open ? 'closing' : 'closed');
  }, [active, open, closing, onState]);

  const picture = art ?? previewArt(title.background, tmdb.data);
  const logo = title.logo ?? tmdb.data?.logo;
  const facts = previewFacts(title, tmdb.data);
  const trailerId = tmdb.data?.trailer;
  // IMDb's own file of the trailer comes first (TrailerFrame), YouTube's when IMDb has none.
  const imdbOn = useSettings((s) => s.settings.appearance.trailerSource) !== 'youtube';
  const imdbId = imdbOn ? imdbIdOf(title.metaId, tmdb.data?.details?.external_ids?.imdb_id) : undefined;
  // IMDb is asked as soon as the preview is made, alongside TMDB, so its answer is in by the time the frame is.
  useEffect(() => void (imdbId && imdbTrailer(imdbId, 'card')), [imdbId]);
  const playable = !tmdb.isLoading && !closing && !trailerOver && trailerToTry(trailerId, imdbId);
  const name = <span className="preview__name">{title.name}</span>;
  const classes = ['preview', widens ? '' : 'preview--float', kind === 'wide' ? 'preview--wide' : '', `is-${phase}`].filter(Boolean).join(' ');

  return (
    <div
      ref={box}
      className={classes}
      // A floating preview lies over the card (and its neighbours): a click on its picture is the card's own.
      onClick={widens ? undefined : (e) => !(e.target as Element).closest('button') && onOpen()}
    >
      <Still src={picture} className="preview__art" />
      {playable && (
        <TrailerFrame
          key={`${imdbId ?? ''}|${trailerId ?? ''}`}
          id={trailerId && !trailerFailedBefore(trailerId) ? trailerId : undefined}
          imdbId={imdbId}
          size="card"
          name={title.name ?? ''}
          paused={false}
          solo={open}
          hold={phase === 'warm'}
          revealAfterMs={CLEAR_AFTER_PLAYING_MS}
          giveUpMs={PREVIEW_GIVE_UP_MS}
          endEarly
          className="preview__trailer"
          onEnded={() => setTrailerOver(true)}
          controls={({ sound, toggleSound }) => (
            <IconButton label={sound ? 'Mute the trailer' : 'Turn the trailer sound on'} size="sm" className="ibtn--glass preview__sound" onClick={toggleSound}>
              {sound ? <Volume2 size={16} /> : <VolumeX size={16} />}
            </IconButton>
          )}
        />
      )}
      <span className="preview__shade" aria-hidden />
      <div className="preview__body">
        {/* The logo and the facts come with TMDB's answer; they arrive together, not one by one. */}
        {!tmdb.isLoading && (
          <div className="preview__text">
            <Still src={logo} alt={title.name} className="preview__logo" fallback={name} />
            {why && (
              <div className="preview__why" title={why}>
                {why}
              </div>
            )}
            <div className="preview__facts">
              {facts.year && <span>{facts.year}</span>}
              {facts.certification && <span className="preview__cert">{facts.certification}</span>}
              {facts.length && <span>{facts.length}</span>}
              {facts.genres.length > 0 && <span className="preview__genres">{facts.genres.join(', ')}</span>}
            </div>
          </div>
        )}
        <div className="preview__actions">
          {onPlay && (
            <Button variant="primary" size="sm" icon={<Play size={14} fill="currentColor" strokeWidth={0} />} onClick={onPlay}>
              Play
            </Button>
          )}
          <IconButton label={inList ? 'Remove from Watchlist' : 'Add to Watchlist'} size="sm" className="ibtn--glass" active={inList} onClick={() => void toggleWatchlist(title)}>
            {inList ? <Check size={16} /> : <Plus size={16} />}
          </IconButton>
          <IconButton label="Details" size="sm" className="ibtn--glass" onClick={() => navigate({ name: 'title', type: title.type, id: title.metaId })}>
            <Info size={16} />
          </IconButton>
        </div>
      </div>
      {progress !== undefined && progress > 0 && (
        <span className="preview__progress">
          <ProgressLine value={progress} />
        </span>
      )}
    </div>
  );
}
