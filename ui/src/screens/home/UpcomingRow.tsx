// Home's Upcoming row: the next episode of each show being watched that is about to air, and
// (when the profile asks for it) what is about to come out from its watchlist. One row for both
// "what is coming" and "what airs this week": how far it looks ahead is a setting, and with a
// week chosen it is called Airing this week. Nothing is drawn when nothing is coming.
//
// The cards are this row's own (a day, a show, an episode): they ask for nothing themselves. All
// of it comes from the one lookup the Calendar uses (library/useFollowed).

import { memo } from 'react';
import { titleKey } from '../../addons/ids';
import { useHistory } from '../../state/history';
import { navigate } from '../../nav/router';
import { titleMenu } from '../../media/actions';
import { usePreview } from '../../media/cards';
import { Row } from '../../media/Row';
import { tmdbResized } from '../../meta/tmdb';
import { dayWord, episodeCode, type UpcomingItem } from '../../library/upcoming';
import { useClock } from '../../library/continueRow';
import { useUpcoming } from '../../library/useFollowed';
import type { MenuItem } from '../../ui/controls';
import { openContextMenu } from '../../ui/contextmenu';
import { Img } from '../../ui/Img';
import './upcoming.css';

type RowMenu = (MenuItem | 'divider')[];

/** "9:00 PM" when the episode has a real time of day, in this PC's own format. Nothing for a date alone. */
const airClock = (item: Pick<UpcomingItem, 'at' | 'hasClock'>) => (item.hasClock ? new Date(item.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : undefined);

/**
 * The card's picture: the first of these that loads. An episode that has not aired often has no
 * still yet (its address answers "not found"), so the show's backdrop stands in, then its poster.
 */
function Picture({ sources, name }: { sources: (string | undefined)[]; name: string }) {
  const [src, ...rest] = sources.filter((s): s is string => !!s);
  const monogram = <span className="card__monogram">{name?.trim()?.[0]?.toUpperCase() ?? '?'}</span>;
  if (!src) return monogram;
  return <Img src={tmdbResized(src, 'w780')} alt="" className="card__img" fallback={rest.length ? <Picture sources={rest} name={name} /> : monogram} />;
}

const UpcomingCard = memo(function UpcomingCard({ item, now }: { item: UpcomingItem; now: number }) {
  // The backdrop remembered for the title (the one its other cards show) before the metadata addon's own.
  const remembered = useHistory((s) => s.cards[titleKey(item.metaId, item.type)]);
  const title = { metaId: item.metaId, type: item.type, name: item.name, poster: remembered?.poster ?? item.poster, background: remembered?.background ?? item.background };
  const open = () => navigate({ name: 'title', type: item.type, id: item.metaId, season: item.season });
  const day = dayWord(item.at, now);
  const code = episodeCode(item);
  const time = airClock(item);
  const what = item.kind === 'film' ? 'Film' : [code, item.episodeTitle].filter(Boolean).join(' · ');
  // The preview opens on the show's backdrop (an episode that has not aired often has no still yet), with nothing to play.
  const art = tmdbResized(title.background ?? item.background ?? item.still, 'w780');
  const preview = usePreview(title, 'wide', art);
  return (
    <div {...preview.card} className={`card card--wide upcard${preview.className}`} onContextMenu={(e) => openContextMenu(e, titleMenu(title))}>
      <button className="card__frame" onClick={open} aria-label={`${item.name}, ${what}, ${day}${time ? ` at ${time}` : ''}`} {...preview.frame}>
        <Picture sources={[item.still, title.background, item.background, title.poster]} name={item.name} />
        <span className="card__scrim" aria-hidden />
        <span className={`upcard__day${day === 'Today' ? ' is-today' : ''}`}>
          {day}
          {time && <span className="upcard__time">{time}</span>}
        </span>
        <span className="card__wide-text">
          <span className="card__wide-name">{item.name}</span>
        </span>
      </button>
      {preview.preview({ art, why: [day, time, what].filter(Boolean).join(' · '), onOpen: open })}
      <div className="card__caption card__caption--wide">
        <button className="card__name card__name--link" onClick={open} title={item.name}>
          {item.name}
        </button>
        <span className="card__sub">{what}</span>
      </div>
    </div>
  );
});

export function UpcomingRow({ title, menu }: { title: string; menu: () => RowMenu }) {
  const now = useClock();
  const { items } = useUpcoming(true, now);
  if (!items.length) return null;
  return (
    <Row
      title={title}
      menu={menu}
      shape="wide"
      className="row--upcoming"
      action={
        <button className="row__more" onClick={() => navigate({ name: 'calendar' })}>
          Calendar
        </button>
      }
    >
      {items.map((item) => (
        <UpcomingCard key={item.key} item={item} now={now} />
      ))}
    </Row>
  );
}
