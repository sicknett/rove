// "From your favourites": the titles the profile marked as favourites, newest first, as a row on
// Home. It is not on Home until it is added (Add a row lists it), and draws nothing while there
// are no favourites.

import { useMemo } from 'react';
import { useCardArt, withCard } from '../../library/cardArt';
import { favouritesList } from '../../library/favourites';
import { PosterCard } from '../../media/cards';
import { Row } from '../../media/Row';
import { navigate } from '../../nav/router';
import { useHistory } from '../../state/history';
import type { MenuItem } from '../../ui/controls';

type RowMenu = (MenuItem | 'divider')[];

/** The row shows this many; "See all" opens the Library's Favourites, which has every one. */
const ROW_LIMIT = 30;

export function FavouritesRow({ title, menu }: { title: string; menu: () => RowMenu }) {
  const favourites = useHistory((s) => s.favourites);
  const cards = useHistory((s) => s.cards);
  // A favourite a tracker sent may have no art of its own: the remembered card completes it.
  const items = useMemo(
    () =>
      favouritesList(favourites)
        .slice(0, ROW_LIMIT)
        .map((i) => withCard(i, cards)),
    [favourites, cards],
  );
  useCardArt(items);
  if (!items.length) return null;
  return (
    <Row
      title={title}
      menu={menu}
      action={
        <button className="row__more" onClick={() => navigate({ name: 'library', tab: 'favourites' })}>
          See all
        </button>
      }
    >
      {items.map((i) => (
        <PosterCard key={`${i.type}:${i.metaId}`} title={{ metaId: i.metaId, type: i.type, name: i.name, poster: i.poster, background: i.background, logo: i.logo, year: i.year }} />
      ))}
    </Row>
  );
}
