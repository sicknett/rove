// One title on its own among Home's rows: the day's pick, with its backdrop, the reason it was
// picked, a few facts and what to do with it. A change of pace between rows of posters.
//
// It is one picture and a few lines of text: nothing here moves or blurs while the page scrolls.

import { ThumbsDown, Check, Info, MoreHorizontal, Play, Plus, Star } from 'lucide-react';
import { useTmdb } from '../../data/hooks';
import { toggleWatchlist, useInWatchlist } from '../../library/watchlist';
import { titleMenu } from '../../media/actions';
import { formatRuntime } from '../../media/preview';
import { tmdbImage } from '../../meta/tmdb';
import { navigate } from '../../nav/router';
import { playTitle } from '../../player/launch';
import type { Candidate } from '../../recs/rank';
import { typeOf } from '../../recs/taste';
import { useCanonicalId } from '../../tracking/idmap';
import { openContextMenu, useContextMenu } from '../../ui/contextmenu';
import { Button, IconButton, type MenuItem } from '../../ui/controls';
import { Img } from '../../ui/Img';

type Menu = (MenuItem | 'divider')[];

interface Props {
  c: Candidate;
  /** The row's heading ("Today's pick for you"). */
  title: string;
  /** The row's own menu (move, hide). */
  menu: () => Menu;
  /** It has come near the screen: only then is TMDB asked for its logo and description. */
  near: boolean;
  onNotInterested: (c: Candidate) => void;
}

export function Spotlight({ c, title, menu, near, onNotInterested }: Props) {
  const type = typeOf(c.kind);
  // TMDB's id for the title, or its IMDb id once the id map knows it (what addons and history speak).
  const metaId = useCanonicalId(`tmdb:${c.id}`, type);
  // Asked under TMDB's own id, which does not change when the id map learns the other: one request.
  const tm = useTmdb(type, near ? `tmdb:${c.id}` : undefined).data;
  const inList = useInWatchlist(metaId, type);
  const year = c.date?.slice(0, 4);
  const card = { metaId, type, name: c.name, poster: tmdbImage(c.poster, 'w342'), background: tmdbImage(c.backdrop, 'w1280'), logo: tm?.logo, year };
  const d = tm?.details;
  const seasons = d?.number_of_seasons;
  const length = c.kind === 'movie' ? formatRuntime(d?.runtime) : seasons ? `${seasons} season${seasons === 1 ? '' : 's'}` : undefined;
  const genres = (d?.genres ?? []).slice(0, 3).map((g) => g.name);
  const open = () => navigate({ name: 'title', type, id: metaId });
  const name = <h3 className="spot__name">{c.name}</h3>;
  const cardMenu = (): Menu => [...titleMenu(card, { onPlay: () => void playTitle(type, metaId, card) }), 'divider', { label: 'Not interested', icon: <ThumbsDown size={16} />, onSelect: () => onNotInterested(c) }];

  return (
    <section className="row spot" aria-label={title}>
      <header className="row__head" onContextMenu={(e) => openContextMenu(e, menu())}>
        <h2 className="row__title">{title}</h2>
        <span className="row__tools">
          <button
            className="row__more row__menu"
            aria-label={`${title} row options`}
            title="Row options"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              useContextMenu.getState().show(r.left, r.bottom + 6, menu());
            }}
          >
            <MoreHorizontal size={18} />
          </button>
        </span>
      </header>
      <div className="spot__panel" onContextMenu={(e) => openContextMenu(e, cardMenu())}>
        <button className="spot__art" onClick={open} aria-label={`${c.name}: details`} tabIndex={-1}>
          <Img src={tmdbImage(c.backdrop, 'w1280')} alt="" className="spot__img" />
        </button>
        <span className="spot__shade" aria-hidden />
        <div className="spot__text">
          {c.why && <div className="spot__why">{c.why}</div>}
          {tm?.logo ? <Img src={tm.logo} alt={c.name} className="spot__logo" fallback={name} /> : name}
          <div className="spot__facts">
            {c.rating > 0 && (
              <span className="hero__rating">
                <Star size={13} fill="currentColor" strokeWidth={0} /> {c.rating.toFixed(1)}
              </span>
            )}
            {year && <span>{year}</span>}
            {tm?.certification && <span className="tag">{tm.certification}</span>}
            {length && <span>{length}</span>}
            {genres.length > 0 && <span className="spot__genres">{genres.join(', ')}</span>}
          </div>
          {d?.overview && <p className="spot__overview">{d.overview}</p>}
          <div className="spot__actions">
            <Button variant="primary" icon={<Play size={16} fill="currentColor" strokeWidth={0} />} onClick={() => void playTitle(type, metaId, card)}>
              Play
            </Button>
            <Button variant="secondary" icon={<Info size={16} />} onClick={open}>
              Details
            </Button>
            <IconButton label={inList ? 'Remove from Watchlist' : 'Add to Watchlist'} className="ibtn--glass" active={inList} onClick={() => void toggleWatchlist(card)}>
              {inList ? <Check size={18} /> : <Plus size={18} />}
            </IconButton>
          </div>
        </div>
      </div>
    </section>
  );
}
