// The first few posters of a row, small, so a row is recognisable in the editor at a glance.
// Only from what is already in memory: what Home fetched while its rows were on screen, the
// folder covers a collection carries, the history. A row nothing has loaded for yet shows empty
// frames; opening the editor asks no addon or service for anything.

import { memo, useMemo } from 'react';
import { useQueryClient, type InfiniteData } from '@tanstack/react-query';
import type { MetaPreview } from '../../../addons/types';
import { useForYou } from '../../../ai/forYou';
import { deriveContinue } from '../../../library/continue';
import { withCard } from '../../../library/cardArt';
import { tmdbImage } from '../../../meta/tmdb';
import { useRecs } from '../../../recs/engine';
import { WATCHLIST_ROW } from '../../../recs/recipes';
import { unstartedWatchlist } from '../../../recs/taste';
import { sourceKey } from '../../../state/collections';
import { useHistory } from '../../../state/history';
import { Img } from '../../../ui/Img';
import type { RowDef } from './rows';

/** How many pictures a strip holds at most. */
const COUNT = 5;

interface Tile {
  id: string;
  src?: string | null;
  wide?: boolean;
  /** Shown when there is no picture: a folder's emoji or first letter. */
  mark?: string;
}

const NO_EPISODES = new Map<string, null>();

function Tiles({ tiles }: { tiles: Tile[] }) {
  // Wide tiles take the room of two and a half posters: fewer of them fit.
  const room = tiles.some((t) => t.wide) ? 2 : COUNT;
  const shown = tiles.slice(0, room);
  return (
    <span className="hrow__strip" aria-hidden>
      {shown.map((t) => (
        <span key={t.id} className={`hrow__tile${t.wide ? ' hrow__tile--wide' : ''}`}>
          <Img src={t.src ?? undefined} className="hrow__tile-img" fallback={t.mark ? <span className="hrow__tile-mark">{t.mark}</span> : null} />
        </span>
      ))}
      {/* Empty frames keep every row's name starting at the same place. */}
      {!tiles.some((t) => t.wide) && Array.from({ length: COUNT - shown.length }, (_, i) => <span key={`e${i}`} className="hrow__tile is-empty" />)}
    </span>
  );
}

const posters = (items: Pick<MetaPreview, 'id' | 'poster'>[]): Tile[] =>
  items
    .filter((m) => m.poster)
    .slice(0, COUNT)
    .map((m) => ({ id: m.id, src: m.poster }));

/**
 * The first page some screen already fetched under a query key that starts with `prefix`, if
 * any. `whole` is the catalog as Home shows it: not one of its genres, which Discover may have
 * fetched under the same start of a key.
 */
function useCachedTitles(prefix: unknown[], whole = false): MetaPreview[] {
  const client = useQueryClient();
  const id = JSON.stringify(prefix);
  // Read once: the editor does not follow rows that load elsewhere while it is open.
  return useMemo(() => {
    for (const q of client.getQueryCache().findAll({ queryKey: prefix })) {
      const extra = q.queryKey[prefix.length];
      if (whole && extra && typeof extra === 'object' && Object.values(extra).some((v) => v !== undefined && v !== '')) continue;
      const items = (q.state.data as InfiniteData<{ items: MetaPreview[] }> | undefined)?.pages?.[0]?.items;
      if (items?.length) return items;
    }
    return [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, id]);
}

function ContinueStrip() {
  const progress = useHistory((s) => s.progress);
  const watched = useHistory((s) => s.watched);
  const dismissed = useHistory((s) => s.dismissed);
  const cards = useHistory((s) => s.cards);
  const tiles = useMemo(
    () =>
      deriveContinue({ progress, watched, dismissed, episodes: NO_EPISODES })
        .items.slice(0, COUNT * 2)
        .map((it) => {
          const p = progress[it.key];
          const card = withCard({ metaId: it.metaId, type: it.type, name: p?.name, poster: p?.poster }, cards, 'card');
          return { id: `${it.type}:${it.metaId}`, src: card.poster };
        })
        .filter((t) => t.src)
        .slice(0, COUNT),
    // Positions are saved every few seconds while something plays; which titles there are is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [Object.keys(progress).length, watched, dismissed, cards],
  );
  return <Tiles tiles={tiles} />;
}

function ForYouStrip() {
  const items = useForYou((s) => s.cache?.items);
  return <Tiles tiles={posters((items ?? []).map((c) => ({ id: c.metaId, poster: c.poster })))} />;
}

/**
 * The posters each row made from history last showed. A row's list is worked out only while the
 * row is on Home; with Home's rows put away for editing it has none, and the strip would be
 * empty for exactly the rows that were just on screen. So what they showed is kept from then.
 */
const lastShown = new Map<string, { from: BoardRow; tiles: Tile[] }>();
let lastShownFor: string | null = null;
type BoardRow = ReturnType<typeof useRecs.getState>['board'][string];

function remember(s: ReturnType<typeof useRecs.getState>) {
  if (s.profileId !== lastShownFor) {
    lastShown.clear();
    lastShownFor = s.profileId;
  }
  for (const [key, row] of Object.entries(s.board)) {
    if (!row.items.length || lastShown.get(key)?.from === row) continue;
    lastShown.set(key, { from: row, tiles: row.items.filter((c) => c.poster).slice(0, COUNT).map((c) => ({ id: `${c.kind}:${c.id}`, src: tmdbImage(c.poster, 'w342') })) });
  }
}
useRecs.subscribe(remember);

function SmartStrip({ rowKey }: { rowKey: string }) {
  // Drawn again when the row's list changes; the posters come from what was remembered of it.
  useRecs((s) => s.board[rowKey]);
  remember(useRecs.getState());
  return <Tiles tiles={lastShown.get(rowKey)?.tiles ?? NO_TILES} />;
}
const NO_TILES: Tile[] = [];

function WatchlistStrip() {
  const watched = useHistory((s) => s.watched);
  const progress = useHistory((s) => s.progress);
  const library = useHistory((s) => s.library);
  const cards = useHistory((s) => s.cards);
  const tiles = useMemo(
    () =>
      unstartedWatchlist({ watched, progress, library })
        .slice(0, COUNT * 2)
        .map((i) => ({ id: `${i.type}:${i.metaId}`, src: withCard(i, cards).poster }))
        .filter((t) => t.src)
        .slice(0, COUNT),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [watched, library, Object.keys(progress).length, cards],
  );
  return <Tiles tiles={tiles} />;
}

function CachedStrip({ prefix, whole }: { prefix: unknown[]; whole?: boolean }) {
  return <Tiles tiles={posters(useCachedTitles(prefix, whole))} />;
}

/** A small strip of what the row shows first. */
export const Strip = memo(function Strip({ row }: { row: RowDef }) {
  switch (row.kind) {
    case 'continue':
      return <ContinueStrip />;
    case 'for-you':
      return <ForYouStrip />;
    case 'smart':
      return row.key === WATCHLIST_ROW.key ? <WatchlistStrip /> : <SmartStrip rowKey={row.key} />;
    case 'catalog':
      return <CachedStrip prefix={['catalog', row.addon.manifest.id, row.catalog.type, row.catalog.id]} whole />;
    case 'list':
      return <CachedStrip prefix={['source', sourceKey(row.list.source)]} />;
    case 'collection': {
      const tiles = row.collection.folders.slice(0, COUNT).map<Tile>((f) => ({ id: f.id, src: f.coverImageUrl, wide: /landscape|wide/i.test(f.tileShape ?? ''), mark: f.coverEmoji ?? f.title[0] }));
      // One shape per strip: a mixed collection is drawn as posters, cropped.
      const wide = tiles.length > 0 && tiles.every((t) => t.wide);
      return <Tiles tiles={tiles.map((t) => ({ ...t, wide }))} />;
    }
  }
});
