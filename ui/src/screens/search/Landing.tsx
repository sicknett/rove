// Search before anything is typed: what was searched for lately, what is trending, a browse
// area that leads into Discover (genres, decades and themes, for movies or for shows), and
// people in the news.
//
// Two requests (trending titles, trending people), both kept for hours. The browse area asks
// TMDB for nothing: genres, decades and themes are lists in the app (shared/genres.ts,
// shared/themes.ts). A theme tile shows one small picture from TMDB's image host, loaded when
// the tile comes near the screen: about 15 KB each, 42 at most (every movie theme scrolled past).

import { useState } from 'react';
import { Brush, Camera, Clock, Compass, Drama, Fingerprint, Ghost, Heart, Landmark, Laugh, Mountain, Music, Newspaper, Rocket, Search as SearchIcon, Shield, Siren, Smile, Swords, Tv, Users, WandSparkles, X, Zap } from 'lucide-react';
import { Row, RowRetry } from '../../media/Row';
import { navigate } from '../../nav/router';
import { Button, Empty, Segmented } from '../../ui/controls';
import { discoverRoute } from '../discover/filters';
import { DecadeTile, PeopleSkeleton, PersonCard, PreviewCard, ThemeTile, Tile } from '../shared/cards';
import { genresOf, type Kind } from '../shared/genres';
import { hitKey, hitPreview, kidSafe } from '../shared/hits';
import { decadeFilters, decadesUntil, themeFilters, themesFor } from '../shared/themes';
import { useTrending } from './data';

const GENRE_ICON: Record<number, typeof Swords> = {
  28: Swords,
  12: Compass,
  16: Brush,
  35: Laugh,
  80: Siren,
  99: Camera,
  18: Drama,
  10751: Users,
  14: WandSparkles,
  36: Landmark,
  27: Ghost,
  10402: Music,
  9648: Fingerprint,
  10749: Heart,
  878: Rocket,
  53: Zap,
  10752: Shield,
  37: Mountain,
  10759: Swords,
  10762: Smile,
  10763: Newspaper,
  10764: Tv,
  10765: Rocket,
  10768: Shield,
};

/** Genres nobody browses by: a TV movie is a format, and talk and soap are daily programmes. */
const NOT_TILES = new Set([10770, 10766, 10767]);

interface Props {
  /** Search is the screen on show, with nothing typed: only then is anything asked for. */
  active: boolean;
  hasKey: boolean;
  /** Something can be searched at all: a TMDB key, or an addon or server with search. */
  canSearch: boolean;
  kids: boolean;
  recent: string[];
  onPick: (text: string) => void;
  onRemove: (text: string) => void;
  onClear: () => void;
}

/**
 * Movies or Shows, as last chosen in the browse area. Kept for as long as the app runs: the page
 * is taken down while a search is typed, and comes back as it was left.
 */
let lastKind: Kind = 'movie';

/** A decade's colour: from the cool of this one to the sepia of the oldest. */
const decadeHue = (i: number) => Math.max(24, 204 - i * 30);

export function Landing({ active, hasKey, canSearch, kids, recent, onPick, onRemove, onClear }: Props) {
  const [kind, setKindState] = useState<Kind>(lastKind);
  const setKind = (k: Kind) => ((lastKind = k), setKindState(k));
  const { titles, people } = useTrending(active && hasKey);
  // /trending cannot be asked for family titles only, so a Kids profile sees the ones that are.
  const trending = (titles.data ?? []).filter((h) => h.poster && (!kids || kidSafe(h)));
  const genres = genresOf(kind).filter((g) => !NOT_TILES.has(g.id));
  const decades = decadesUntil(new Date().getFullYear());
  // A Kids profile: only the themes whose titles are still a good page once Discover keeps them to family ones.
  const themes = themesFor(kind, kids);

  return (
    <>
      {recent.length > 0 && (
        <section className="recent-searches">
          <header className="section-head">
            <h2 className="eyebrow">Recent searches</h2>
            <button className="row__more" onClick={onClear}>
              Clear all
            </button>
          </header>
          <div className="chips">
            {recent.map((r) => (
              <span key={r} className="chip chip--split">
                <button data-nav className="chip__main" title={r} onClick={() => onPick(r)}>
                  <Clock size={13} /> <span className="chip__text">{r}</span>
                </button>
                <button className="chip__x" aria-label={`Remove ${r} from recent searches`} title="Remove" onClick={() => onRemove(r)}>
                  <X size={13} />
                </button>
              </span>
            ))}
          </div>
        </section>
      )}

      {!hasKey && (
        <Empty
          icon={<SearchIcon size={36} />}
          title={canSearch ? 'Search your addons by name' : 'Nothing can search yet'}
          action={
            <Button variant="secondary" onClick={() => navigate({ name: 'settings', section: canSearch ? 'accounts' : 'addons' })}>
              {canSearch ? 'Open Accounts' : 'Open Addons'}
            </Button>
          }
        >
          {canSearch
            ? 'Trending titles, people, genres and the best match come from TMDB, and there is no TMDB key. Add one in Settings → Accounts to get the rest of this page.'
            : 'Add a metadata addon with search (AIOMetadata can) in Settings → Addons, or a TMDB key in Settings → Accounts.'}
        </Empty>
      )}

      {hasKey && (titles.isLoading || titles.isError || trending.length > 0) && (
        <Row title="Trending now" loading={titles.isLoading}>
          {titles.isError && <RowRetry onRetry={() => void titles.refetch()}>Trending did not load.</RowRetry>}
          {trending.map((h) => (
            <PreviewCard key={hitKey(h)} m={hitPreview(h)} />
          ))}
        </Row>
      )}

      {hasKey && (
        // One area, one switch: genres, decades and themes are all of movies or all of shows. The
        // short lists come first, so a genre is where it always was; the themes, which are the
        // long grid, run on below them. Every tile opens its own page of Discover.
        <section className="search-block browse">
          <header className="section-head">
            <h2 className="row__title">Browse</h2>
            <Segmented
              label="Browse movies or shows"
              value={kind}
              onChange={setKind}
              options={[
                { value: 'movie', label: 'Movies' },
                { value: 'tv', label: 'Shows' },
              ]}
            />
          </header>

          <h3 className="eyebrow">Genres</h3>
          <div className="tiles">
            {genres.map((g, i) => {
              const Icon = GENRE_ICON[g.id] ?? Compass;
              // The golden angle between neighbours: no two tiles side by side share a colour.
              return <Tile key={g.id} name={g.name} hue={Math.round((i * 137.5 + 150) % 360)} icon={<Icon size={18} />} onClick={() => navigate(discoverRoute({ kind: kind === 'tv' ? 'tv' : undefined, genres: [g.id] }))} />;
            })}
          </div>

          <h3 className="eyebrow">Decades</h3>
          <div className="decades">
            {decades.map((d, i) => (
              <DecadeTile key={d} decade={d} hue={decadeHue(i)} onClick={() => navigate(discoverRoute(decadeFilters(d, kind)))} />
            ))}
          </div>

          {themes.length > 0 && (
            <>
              <h3 className="eyebrow">Themes</h3>
              <div className="themes">
                {themes.map((t) => (
                  // Keyed by kind as well: a theme's picture for shows is another one.
                  <ThemeTile key={`${kind}:${t.id}`} name={t.name} about={t.about} hue={t.hue} art={t[kind]?.art} onClick={() => navigate(discoverRoute(themeFilters(t, kind)))} />
                ))}
              </div>
            </>
          )}
        </section>
      )}

      {hasKey && !kids && (people.isLoading || (people.data?.length ?? 0) > 0) && (
        <Row title="Popular people this week">
          {people.isLoading && <PeopleSkeleton />}
          {(people.data ?? []).map((p) => (
            <PersonCard key={p.id} person={p} />
          ))}
        </Row>
      )}
    </>
  );
}
