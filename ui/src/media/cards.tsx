import { tmdbResized } from '../meta/tmdb';
import { memo, useContext, useRef, useState } from 'react';
import { Check, Play, Server, Star } from 'lucide-react';
import { Img } from '../ui/Img';
import { ProgressLine, type MenuItem } from '../ui/controls';
import { navigate } from '../nav/router';
import { openContextMenu } from '../ui/contextmenu';
import { titleMenu, type CardTitle } from './actions';
import { useHistory } from '../state/history';
import { useSettings } from '../state/settings';
import { useInWatchlist } from '../library/watchlist';
import { useOnServer } from '../servers/library';
import { canonicalNow } from '../tracking/idmap';
import { formatTime } from '../format';
import { playTitle } from '../player/launch';
import { CardPreview, type CardPreviewProps, type PreviewPhase } from './CardPreview';
import { RowContext } from './Row';
import { armPreview, disarmPreview, previewArt, previewsOn } from './preview';
import { posterCaption } from './caption';
import { airsLabel, leftLabel, leftTitle } from './episodesLeft';
import { useEpisodeStatus } from './useEpisodeStatus';
import './cards.css';

function Monogram({ name }: { name?: string }) {
  return (
    <span className="card__monogram" aria-hidden>
      {name?.trim()?.[0]?.toUpperCase() ?? '?'}
    </span>
  );
}

/**
 * The mark on a poster of a title one of the person's media servers has. Drawn only with the mark
 * switched on (Settings → Media servers): the card itself reads that one switch, and only then
 * is the servers' library looked at, here, for the card's title.
 */
function ServerBadge({ metaId, type }: { metaId: string; type: string }) {
  if (!useOnServer(metaId, type)) return null;
  return (
    <span className="card__badge card__badge--server" title="On your server">
      <Server size={12} />
    </span>
  );
}

/**
 * On a Continue Watching card of a show: how many aired episodes are left to watch, or the day
 * the episode it waits for airs. Drawn only where it can be told from what is already in memory
 * (useEpisodeStatus); `airsAt` is for a caller that knows the day itself.
 */
function EpisodeBadge({ metaId, season, episode, airsAt }: { metaId: string; season?: number; episode?: number; airsAt?: number }) {
  const status = useEpisodeStatus(metaId, season, episode, true);
  const airs = airsAt ?? status?.airsAt;
  if (airs !== undefined && airs > Date.now()) return <span className="card__left card__left--airs">{airsLabel(airs, Date.now())}</span>;
  if (!status || status.left < 1) return null;
  return (
    <span className="card__left" title={leftTitle(status.left)} aria-label={leftTitle(status.left)}>
      {leftLabel(status.left)}
    </span>
  );
}

/** Whether a Continue Watching card gets the badge: a show's card with an episode to count from, and the switch on. */
function useEpisodeBadge(title: CardTitle, continueKey: string | undefined, season: number | undefined, airsAt: number | undefined): boolean {
  const on = useSettings((s) => s.settings.appearance.episodesLeft);
  if (!continueKey || title.type !== 'series') return false;
  // The day an episode airs is told whatever the switch says: a card that cannot be played has to say why.
  return airsAt !== undefined || (on && season !== undefined);
}

/** What the card hands its preview; the rest (the card, its row, where it is) `usePreview` knows. */
type PreviewOf = Pick<CardPreviewProps, 'why' | 'art' | 'progress' | 'onPlay' | 'onOpen'>;

/**
 * A card's hover preview (CardPreview): the card's part of it. The pointer resting on the card's
 * picture opens it (preview.ts says when); leaving the card, or pressing, closes it. Not for a
 * touch, nor with a button held (a drag passing over), nor with previews off or motion reduced.
 * Focus does not open it: that would fire all along a row being tabbed through.
 *
 * A card at rest pays two pieces of state for this and nothing else: no listener, no effect, no
 * store. Everything else is in the preview, which only the card being looked at has.
 */
export function usePreview(title: CardTitle, kind: 'poster' | 'wide', warmArt?: string) {
  const row = useContext(RowContext);
  const root = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<PreviewPhase>('closed');
  // Where on the screen the pointer was when the preview opened: a row keeps the card under it.
  const [openedAt, setOpenedAt] = useState(0);
  const widens = !!row && kind === 'poster';
  const arm = (e: React.PointerEvent<HTMLElement>) => {
    if (phase === 'open' || e.pointerType === 'touch' || e.buttons || !previewsOn()) return;
    armPreview(
      e.currentTarget,
      e.clientX,
      (pointerX) => {
        setOpenedAt(pointerX);
        setPhase('open');
      },
      () => {
        const art = warmArt ?? previewArt(title.background);
        if (art) new Image().src = art;
        setPhase((p) => (p === 'closed' ? 'warm' : p));
      },
      undefined,
      () => setPhase((p) => (p === 'warm' ? 'closed' : p)),
    );
  };
  const leave = () => {
    disarmPreview();
    setPhase((p) => (p === 'open' ? 'closing' : p));
  };
  const shown = phase === 'open' || phase === 'closing';
  return {
    /** For the card's own class: how it is drawn while its preview is out. */
    className: !shown ? '' : widens ? ` card--preview${phase === 'open' ? ' is-expanded' : ''}` : ` card--float${phase === 'open' ? ' is-open' : ''}`,
    card: { ref: root, onPointerLeave: leave },
    frame: { onPointerEnter: arm, onPointerLeave: disarmPreview, onPointerDown: disarmPreview },
    preview: (p: PreviewOf) =>
      phase !== 'closed' && <CardPreview {...p} title={title} card={root} row={row} kind={kind} phase={phase} pointerX={openedAt} onState={setPhase} />,
  };
}

interface PosterProps {
  title: CardTitle & { rating?: string | number };
  /** 0..1 */
  progress?: number;
  onPlay?: () => void;
  /** The line under the name. Without it the year shows there. */
  subtitle?: string;
  /**
   * Set for a Continue Watching card (its history key): the poster then plays instead of opening
   * the title page (the name below still opens it), and the menu offers Remove and Mark watched.
   */
  continueKey?: string;
  season?: number;
  episode?: number;
  /** More entries for the card's menu, after the usual ones (a recommendation's "Not interested"). Asked for when the menu opens. */
  menuExtra?: () => (MenuItem | 'divider')[];
  /**
   * Why the title is in this row, as one short line ("Because you watched Severance"): shown in
   * the preview the card opens into. It costs a card at rest nothing.
   */
  why?: string;
  /** A Continue Watching card that waits for an episode: when it airs. The card then opens the title instead of playing. */
  airsAt?: number;
}

/**
 * A 2:3 poster with title below; watched tick and progress when known. When the pointer rests on
 * it, it opens into a preview with the title's trailer: in a row it widens in place, elsewhere (a
 * grid) the preview floats over it (usePreview). Not with the setting off or motion reduced.
 */
export const PosterCard = memo(function PosterCard({ title, progress, onPlay, subtitle, continueKey, season, episode, menuExtra, why, airsAt }: PosterProps) {
  const preview = usePreview(title, 'poster');
  // History keeps a title under its IMDb id when that is known; a card may carry its `tmdb:` id.
  const watched = useHistory((s) => title.type === 'movie' && !!s.watched[canonicalNow(title.metaId, 'movie')]);
  const inList = useInWatchlist(title.metaId, title.type);
  // One read of a switch; the servers' library is only consulted (in ServerBadge) while it is on.
  const serverMark = useSettings((s) => s.settings.servers.badge);
  const showRatings = useSettings((s) => s.settings.appearance.showRatings);
  // Each a switch in Settings → Appearance. A change of either draws the cards again; a card at rest does nothing for them.
  const showTitles = useSettings((s) => s.settings.appearance.showTitles);
  const showYear = useSettings((s) => s.settings.appearance.showYear);
  const badge = useEpisodeBadge(title, continueKey, season, airsAt);
  const rating = Number(title.rating);
  const open = () => navigate({ name: 'title', type: title.type, id: title.metaId });
  // An episode that has not aired cannot be played: its card opens the show.
  const waits = airsAt !== undefined && airsAt > Date.now();
  const plays = !!continueKey && !!onPlay && !waits;
  // What stands under the poster (caption.ts). With no line at all the card has no caption, and its row closes up (cards.css).
  const caption = posterCaption({ showTitles, showYear, name: title.name, year: title.year, subtitle, plays });
  const lines = caption.lines;
  return (
    <div
      {...preview.card}
      className={`card card--poster${lines < 2 ? ` card--lines-${lines}` : ''}${preview.className}`}
      onContextMenu={(e) => openContextMenu(e, [...titleMenu(title, { onPlay: waits ? undefined : onPlay, continueKey, season, episode }), ...(menuExtra?.() ?? [])])}
    >
      <button className="card__frame" onClick={plays ? onPlay : open} aria-label={plays ? `Play ${title.name ?? ''} ${subtitle ?? ''}` : title.name} {...preview.frame}>
        <Img src={title.poster} alt="" className="card__img" fallback={<Monogram name={title.name} />} />
        <span className="card__shine" aria-hidden />
        {watched && (
          <span className="card__badge card__badge--watched" title="Watched">
            <Check size={13} strokeWidth={3} />
          </span>
        )}
        {inList && !watched && <span className="card__badge card__badge--list" title="On your Watchlist" />}
        {serverMark && <ServerBadge metaId={title.metaId} type={title.type} />}
        {showRatings && rating > 0 && (
          <span className="card__rating">
            <Star size={11} fill="currentColor" strokeWidth={0} /> {rating.toFixed(1)}
          </span>
        )}
        {badge && <EpisodeBadge metaId={title.metaId} season={season} episode={episode} airsAt={airsAt} />}
        {progress !== undefined && progress > 0 && (
          <span className="card__progress">
            <ProgressLine value={progress} />
          </span>
        )}
      </button>
      {/* Over the frame, not in it: it has buttons of its own. In a row a click on the picture still reaches the frame; a floating one passes it on. */}
      {preview.preview({ why, onPlay: waits ? undefined : (onPlay ?? (() => void playTitle(title.type, title.metaId, title))), onOpen: (plays && onPlay) || open })}
      {lines > 0 && (
        <div className="card__caption">
          {caption.name &&
            (caption.link === 'name' ? (
              <button className="card__name card__name--link" onClick={open} title={title.name}>
                {caption.name}
              </button>
            ) : (
              <span className="card__name" title={title.name}>
                {caption.name}
              </span>
            ))}
          {caption.sub &&
            (caption.link === 'sub' ? (
              // The one line left is the way to the title's page (the poster plays).
              <button className="card__sub card__name--link" onClick={open} title={title.name ?? subtitle}>
                {caption.sub}
              </button>
            ) : (
              <span className="card__sub" title={subtitle}>
                {caption.sub}
              </span>
            ))}
        </div>
      )}
    </div>
  );
});

interface WideProps {
  title: CardTitle;
  image?: string;
  subtitle?: string;
  progress?: number;
  remainingS?: number;
  continueKey?: string;
  season?: number;
  episode?: number;
  onPlay: () => void;
  /** The card waits for an episode: when it airs. It then opens the title instead of playing. */
  airsAt?: number;
}

/**
 * A 16:9 card for Continue Watching: art, logo or name, what's next, progress. Resting on it opens
 * a preview a little larger than the card, over it, with the trailer; its Play plays what the card
 * plays (the episode it shows).
 */
export const WideCard = memo(function WideCard({ title, image, subtitle, progress, remainingS, continueKey, season, episode, onPlay, airsAt }: WideProps) {
  const open = () => navigate({ name: 'title', type: title.type, id: title.metaId });
  const art = tmdbResized(image ?? title.background ?? title.poster, 'w780');
  const preview = usePreview(title, 'wide', art);
  const showTitles = useSettings((s) => s.settings.appearance.showTitles);
  const badge = useEpisodeBadge(title, continueKey, season, airsAt);
  const waits = airsAt !== undefined && airsAt > Date.now();
  // The picture carries the name (its logo, or the name in words): with names under posters off, the line under it goes too.
  const named = showTitles || !title.name;
  const sub = [title.name ? subtitle : undefined, remainingS !== undefined && remainingS > 0 ? formatRemaining(remainingS) : undefined].filter(Boolean).join(' · ');
  return (
    <div {...preview.card} className={`card card--wide${named ? '' : ' card--lines-1'}${preview.className}`} onContextMenu={(e) => openContextMenu(e, titleMenu(title, { onPlay: waits ? undefined : onPlay, continueKey, season, episode }))}>
      <button className="card__frame" onClick={waits ? open : onPlay} aria-label={waits ? `${title.name ?? ''} ${subtitle ?? ''}` : `Play ${title.name ?? ''} ${subtitle ?? ''}`} {...preview.frame}>
        <Img src={art} alt="" className="card__img" fallback={<Monogram name={title.name} />} />
        <span className="card__scrim" aria-hidden />
        <span className="card__wide-text">
          {title.logo ? <Img src={title.logo} alt={title.name} className="card__logo" fallback={<span className="card__wide-name">{title.name}</span>} /> : <span className="card__wide-name">{title.name}</span>}
        </span>
        {!waits && (
          <span className="card__play" aria-hidden>
            <Play size={20} fill="currentColor" strokeWidth={0} />
          </span>
        )}
        {badge && <EpisodeBadge metaId={title.metaId} season={season} episode={episode} airsAt={airsAt} />}
        {progress !== undefined && progress > 0 && (
          <span className="card__progress">
            <ProgressLine value={progress} />
          </span>
        )}
      </button>
      {preview.preview({ art, why: sub || undefined, progress, onPlay: waits ? undefined : onPlay, onOpen: waits ? open : onPlay })}
      <div className="card__caption card__caption--wide">
        {named ? (
          <>
            <button className="card__name card__name--link" onClick={open} title={title.name}>
              {title.name ?? subtitle}
            </button>
            <span className="card__sub">{sub}</span>
          </>
        ) : (
          // The one line left is the way to the title's page (the picture plays).
          <button className="card__sub card__name--link" onClick={open} title={title.name}>
            {sub || title.name}
          </button>
        )}
      </div>
    </div>
  );
});

/**
 * A card as a place in a numbered row (a Top 10): the card, with its place as a large numeral
 * beside it. Two figures for every place, so the row keeps one rhythm; the padding nought is
 * dimmed. The numeral is drawn before the card (styles.css `.rank__num`), and the row scrolls and
 * snaps by this wrapper. Give the row `className="row--top10"`.
 */
export function Ranked({ rank, children }: { rank: number; children: React.ReactNode }) {
  return (
    <div className="rank" role="group" aria-label={`Number ${rank}`}>
      {children}
      <span className="rank__num" aria-hidden>
        {rank < 10 && <span className="rank__zero">0</span>}
        {rank}
      </span>
    </div>
  );
}

interface FeatureProps {
  title: CardTitle;
  /** Why it is featured ("Season 3 is out", "You watched 2 of the 3 films"): the line under the picture. */
  why?: string;
  menuExtra?: () => (MenuItem | 'divider')[];
}

/**
 * A 16:9 card for a row that features a few titles with a reason each (a new season, the next
 * film of a series): the backdrop with the name on it, and the reason below. It opens the title.
 */
export const FeatureCard = memo(function FeatureCard({ title, why, menuExtra }: FeatureProps) {
  const open = () => navigate({ name: 'title', type: title.type, id: title.metaId });
  const art = tmdbResized(title.background ?? title.poster, 'w780');
  const preview = usePreview(title, 'wide', art);
  const showYear = useSettings((s) => s.settings.appearance.showYear);
  const year = showYear && title.year ? String(title.year).slice(0, 9) : undefined;
  const lines = (why ? 1 : 0) + (year ? 1 : 0);
  return (
    <div {...preview.card} className={`card card--wide card--feature${lines < 2 ? ` card--lines-${lines}` : ''}${preview.className}`} onContextMenu={(e) => openContextMenu(e, [...titleMenu(title, {}), ...(menuExtra?.() ?? [])])}>
      <button className="card__frame" onClick={open} aria-label={why ? `${title.name ?? ''}. ${why}` : title.name} {...preview.frame}>
        <Img src={art} alt="" className="card__img" fallback={<Monogram name={title.name} />} />
        <span className="card__scrim" aria-hidden />
        <span className="card__wide-text">
          <span className="card__wide-name">{title.name}</span>
        </span>
      </button>
      {preview.preview({ art, why, onPlay: () => void playTitle(title.type, title.metaId, title), onOpen: open })}
      {lines > 0 && (
        <div className="card__caption card__caption--wide">
          {why && (
            <span className="card__why" title={why}>
              {why}
            </span>
          )}
          {year && <span className="card__sub">{year}</span>}
        </div>
      )}
    </div>
  );
});

export function formatRemaining(s: number) {
  if (s < 60) return 'Almost done';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min left`;
  return `${Math.floor(m / 60)} h ${m % 60} min left`;
}

export { formatTime };
