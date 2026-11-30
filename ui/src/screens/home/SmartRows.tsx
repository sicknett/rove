// Home's rows made from the profile's own history (recs/): Top picks, Because you watched,
// Trending, the numbered Top 10s, New releases, the rows for the kinds of title it watches, the
// people and film series it returns to, new seasons, films like a show it binged, what is on the
// streaming services it has, Hidden gems, Worth a rewatch and From your watchlist. Most
// are rows of poster cards; a few are drawn differently (wide cards with a reason each, one
// spotlighted title) so the page has a rhythm. What each shows is worked out in recs/engine.

import { memo, useCallback, useMemo, useState } from 'react';
import { ThumbsDown } from 'lucide-react';
import type { MetaPreview } from '../../addons/types';
import { useReleasedOnly } from '../../library/released';
import { PosterGrid } from '../../media/Grid';
import { Row, RowRetry, useNearViewport } from '../../media/Row';
import { FeatureCard, PosterCard, Ranked } from '../../media/cards';
import { useHomeLayout } from '../../state/homeLayout';
import { Spotlight } from './Spotlight';
import { tmdbImage } from '../../meta/tmdb';
import { navigate } from '../../nav/router';
import { useRecs } from '../../recs/engine';
import { useRewatchRow, useSmartList, useSmartRow, useWatchlistRow } from '../../recs/hooks';
import { candidateKey, type Candidate } from '../../recs/rank';
import { recipeFor, REWATCH_ROW, WATCHLIST_ROW } from '../../recs/recipes';
import { typeOf } from '../../recs/taste';
import { useServerCards } from '../../servers/library';
import { canonicalNow, useCanonicalId } from '../../tracking/idmap';
import { Button, Empty, type MenuItem } from '../../ui/controls';
import { toast } from '../../ui/toast';

type RowMenu = (MenuItem | 'divider')[];

/**
 * "See all" for these rows opens the catalog page under this addon id (screens/browse
 * CatalogPage hands it to SmartList): the rows have no addon, and this way they need no route
 * of their own.
 */
export const SMART_SOURCE = 'rove.smart';

/** The title leaves every row made for this profile, and stays out. The toast takes it back. */
function notInterested(c: Candidate) {
  useRecs.getState().hide(c);
  toast.info(`${c.name} will not be recommended again`, { label: 'Undo', run: () => useRecs.getState().unhide(candidateKey(c)) });
}

/**
 * A recommended title as a card: a poster, or with `wide` a backdrop with its reason under it.
 * `rank` draws a poster as a place in a Top 10. The reason the title is in the row goes with it,
 * for the preview a poster opens into.
 */
const SmartCard = memo(function SmartCard({ c, rank, wide }: { c: Candidate; rank?: number; wide?: boolean }) {
  const type = typeOf(c.kind);
  // TMDB's id for the title, or its IMDb id once the id map knows it (what addons and history speak).
  const metaId = useCanonicalId(`tmdb:${c.id}`, type);
  const title = useMemo(
    () => ({ metaId, type, name: c.name, poster: tmdbImage(c.poster, 'w342'), background: tmdbImage(c.backdrop, 'w1280'), year: c.date?.slice(0, 4), rating: c.rating > 0 ? c.rating.toFixed(1) : undefined }),
    [metaId, type, c],
  );
  const menuExtra = useCallback((): RowMenu => ['divider', { label: 'Not interested', icon: <ThumbsDown size={16} />, onSelect: () => notInterested(c) }], [c]);
  if (wide) return <FeatureCard title={title} why={c.why} menuExtra={menuExtra} />;
  const card = <PosterCard title={title} menuExtra={menuExtra} why={c.why} />;
  return rank === undefined ? card : <Ranked rank={rank}>{card}</Ranked>;
});

/**
 * How many of a row's titles are drawn: the row length set for Home at first, and that many more
 * each time the row is scrolled near its end (as Home's catalog and list rows do). The rows with
 * a number of their own (a Top 10, the rows of wide cards) draw what they have.
 */
function useRowLength(loaded: number, own: boolean) {
  const length = useHomeLayout((s) => s.rowLength);
  const [extra, setExtra] = useState(0);
  const shown = own ? loaded : length + extra;
  return { shown, onNearEnd: !own && shown < loaded ? () => setExtra((n) => n + length) : undefined };
}

const NO_TITLES: Candidate[] = [];

/** What "See all" on a Top 10 is called: the list behind it is longer than ten. */
const fullTitle = (title: string) => title.replace(/^Top 10 /, 'Top ');

export function SmartRow({ rowKey, title, menu }: { rowKey: string; title: string; menu: () => RowMenu }) {
  if (rowKey === WATCHLIST_ROW.key) return <WatchlistRow title={title} menu={menu} />;
  if (rowKey === REWATCH_ROW.key) return <RewatchRow title={title} menu={menu} />;
  return <RecipeRow rowKey={rowKey} title={title} menu={menu} />;
}

function RecipeRow({ rowKey, title, menu }: { rowKey: string; title: string; menu: () => RowMenu }) {
  const [ref, near] = useNearViewport<HTMLDivElement>();
  const row = useSmartRow(rowKey, near);
  // Without the titles that are not out yet, when Settings → Home layout says to leave those out.
  const items = useReleasedOnly(row?.items ?? NO_TITLES);
  const recipe = recipeFor(rowKey);
  const chart = !!recipe?.chart;
  const wide = recipe?.shape === 'wide';
  // A row that often has nothing to show waits until it has something: no heading and
  // placeholders that then go away again. Nor is there a heading over a row whose every title was left out.
  const drawn = !!row && row.status !== 'none' && !(recipe?.quiet && row.status !== 'ready') && !(row.status === 'ready' && !items.length);
  const { shown, onNearEnd } = useRowLength(items.length, chart || !!recipe?.shape);
  // The same element whatever the row shows: it is what tells that the row has come near the
  // screen. A row with nothing to show (no history for it, or too few titles) draws nothing in it.
  return (
    <div ref={ref}>
      {drawn && recipe?.shape === 'spotlight' && <Spotlight c={items[0]} title={title} menu={menu} near={near} onNotInterested={notInterested} />}
      {drawn && recipe?.shape !== 'spotlight' && (
        <Row
          title={title}
          menu={menu}
          shape={wide ? 'wide' : 'poster'}
          className={chart ? 'row--top10' : wide ? 'row--feature' : ''}
          loading={row.status === 'pending'}
          onNearEnd={onNearEnd}
          action={
            row.status === 'ready' ? (
              <button className="row__more" onClick={() => navigate({ name: 'catalog', addonId: SMART_SOURCE, type: 'all', catalogId: rowKey, title: chart ? fullTitle(title) : title })}>
                See all
              </button>
            ) : undefined
          }
        >
          {row.status === 'error' && <RowRetry onRetry={() => useRecs.getState().retry(rowKey)}>TMDB did not answer.</RowRetry>}
          {items.slice(0, shown).map((c, i) => (
            <SmartCard key={candidateKey(c)} c={c} rank={chart ? i + 1 : undefined} wide={wide} />
          ))}
        </Row>
      )}
    </div>
  );
}

/** The profile's own list, so its cards have the usual menu (Remove from Watchlist), not Not interested. */
function WatchlistRow({ title, menu }: { title: string; menu: () => RowMenu }) {
  // As the media-server switches leave them ("only my servers' content", the servers' own artwork).
  const items = useServerCards(useWatchlistRow());
  if (!items.length) return null;
  return (
    <Row title={title} menu={menu} action={<button className="row__more" onClick={() => navigate({ name: 'library', tab: 'watchlist' })}>See all</button>}>
      {items.map((i) => (
        <PosterCard key={`${i.type}:${i.metaId}`} title={{ metaId: i.metaId, type: i.type, name: i.name, poster: i.poster, background: i.background, logo: i.logo, year: i.year }} />
      ))}
    </Row>
  );
}

/**
 * The profile's own titles again: favourites and titles it watched more than once, long enough
 * ago to be worth another look. Wide cards, each with its reason under it. Nothing to dismiss
 * here: these are not suggestions from anywhere, and a title leaves when it is played.
 */
function RewatchRow({ title, menu }: { title: string; menu: () => RowMenu }) {
  const items = useServerCards(useRewatchRow());
  if (!items.length) return null;
  return (
    <Row title={title} menu={menu} shape="wide" className="row--feature">
      {items.map((i) => (
        <FeatureCard key={`${i.type}:${i.metaId}`} title={{ metaId: i.metaId, type: i.type, name: i.name, poster: i.poster, background: i.background, logo: i.logo, year: i.year }} why={i.why} />
      ))}
    </Row>
  );
}

/**
 * "See all": the row's whole list as a grid. Not cut to a row's length, and not thinned by what
 * other rows show (on Home a title goes to one row only; here the list stands alone). Titles
 * watched since, or marked Not interested, are left out as on Home.
 */
export function SmartList({ rowKey, title }: { rowKey: string; title?: string }) {
  const row = useSmartList(rowKey);
  const recipe = recipeFor(rowKey);
  const items = useMemo(
    (): MetaPreview[] =>
      (row?.items ?? []).map((c) => {
        const type = typeOf(c.kind);
        return { id: canonicalNow(`tmdb:${c.id}`, type), type, name: c.name, poster: tmdbImage(c.poster, 'w342'), background: tmdbImage(c.backdrop, 'w1280'), releaseInfo: c.date?.slice(0, 4), imdbRating: c.rating > 0 ? c.rating.toFixed(1) : undefined };
      }),
    [row],
  );
  return (
    <div className="screen-pad">
      <header className="page-head">
        <h1 className="page-title">{title ?? 'Made for you'}</h1>
        {recipe && <span className="page-sub">{recipe.personal ? 'Made for you from what you watch' : 'From TMDB'}</span>}
      </header>
      <div className="page-body">
        {!recipe ? (
          <Empty title="This row no longer exists" />
        ) : row?.status === 'error' ? (
          <Empty
            title="This did not load"
            action={
              <Button variant="secondary" onClick={() => useRecs.getState().retry(rowKey)}>
                Try again
              </Button>
            }
          >
            TMDB did not answer.
          </Empty>
        ) : row?.status === 'none' || (row?.status === 'ready' && !items.length) ? (
          <Empty title="Nothing here right now">This row has nothing new for you at the moment.</Empty>
        ) : (
          <PosterGrid items={items} loading={!row || row.status === 'pending'} />
        )}
      </div>
    </div>
  );
}
