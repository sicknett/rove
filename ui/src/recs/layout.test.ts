// How the rows made from history join the Home layout (state/homeLayout).

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/native', () => ({
  docs: { read: async () => null, write: async () => undefined, remove: async () => undefined },
  secrets: { read: async () => null, write: async () => undefined, remove: async () => undefined },
  debouncedWriter: () => ({ save: () => undefined, flush: async () => undefined }),
}));
vi.mock('../meta/tmdb', () => ({ tmdb: vi.fn(), DEFAULT_TMDB_LANGUAGE: 'en-US', tmdbLanguage: () => 'en-US' }));

const { CONTINUE_KEY, FOR_YOU_KEY, isSmartKey, useHomeLayout } = await import('../state/homeLayout');
const { recipeFor, REWATCH_ROW, SMART, SMART_KEYS, WATCHLIST_ROW } = await import('./recipes');

const layout = () => useHomeLayout.getState();
const keys = () => [...layout().items].sort((a, b) => a.order - b.order).map((i) => i.key);

beforeEach(() => useHomeLayout.setState({ loaded: true, heroEnabled: true, items: [] }));

describe('the rows made for you, in the Home layout', () => {
  it('are all keyed the way the layout tells them apart', () => {
    expect(SMART_KEYS.every(isSmartKey)).toBe(true);
    expect(new Set(SMART_KEYS).size).toBe(SMART_KEYS.length);
    // Every key has a recipe, except the two rows read from the history alone: Worth a rewatch and the watchlist row.
    expect(SMART_KEYS.filter((k) => !recipeFor(k))).toEqual([REWATCH_ROW.key, WATCHLIST_ROW.key]);
  });

  it('first appear in an edited order: the most personal row first, then personal and general rows in turn', () => {
    expect(SMART_KEYS).toEqual([
      SMART.topPicks,
      SMART.newSeasons,
      SMART.because1,
      SMART.top10Movies,
      SMART.genre1,
      SMART.servicesNew,
      SMART.spotlight,
      SMART.because2,
      SMART.crossMovies,
      SMART.newReleases,
      SMART.franchise,
      SMART.genre2,
      SMART.top10Shows,
      SMART.person,
      SMART.servicesPopular,
      SMART.because3,
      SMART.rewatch,
      SMART.crossShows,
      SMART.trending,
      SMART.acclaimed,
      SMART.genre3,
      SMART.hiddenGems,
      SMART.watchlist,
    ]);
  });

  it('never put two rows of one sort next to each other', () => {
    // "Because you watched", the genre rows and the charts each come several times: never twice running.
    const sort = (key: string) => key.replace(/_\d+$/, '').replace(/top10_\w+/, 'top10');
    for (let i = 1; i < SMART_KEYS.length; i++) expect(sort(SMART_KEYS[i])).not.toBe(sort(SMART_KEYS[i - 1]));
    // Nor two rows that are not about the profile: a general row always has a personal one on each side.
    const general = (key: string) => recipeFor(key)?.personal === false;
    for (let i = 1; i < SMART_KEYS.length; i++) expect(general(SMART_KEYS[i]) && general(SMART_KEYS[i - 1])).toBe(false);
  });

  it('change shape every few rows, whichever of the rows that often have nothing to show are there', () => {
    const posters = (key: string) => key !== REWATCH_ROW.key && !recipeFor(key)?.chart && (recipeFor(key)?.shape ?? 'poster') === 'poster';
    const longestRun = (keys: string[]) => keys.reduce(([run, max], key) => (posters(key) ? [run + 1, Math.max(max, run + 1)] : [0, max]), [0, 0])[1];
    expect(longestRun(SMART_KEYS)).toBeLessThanOrEqual(3);
    // With no new season, no film series left unfinished and no one the profile returns to.
    expect(longestRun(SMART_KEYS.filter((key) => !recipeFor(key)?.quiet || key === SMART.spotlight))).toBeLessThanOrEqual(3);
    // The rows drawn differently: two numbered charts, one spotlighted title, three rows of wide cards.
    expect(SMART_KEYS.filter((key) => recipeFor(key)?.chart)).toHaveLength(2);
    expect(SMART_KEYS.filter((key) => recipeFor(key)?.shape === 'spotlight')).toEqual([SMART.spotlight]);
    expect(SMART_KEYS.filter((key) => recipeFor(key)?.shape === 'wide')).toEqual([SMART.newSeasons, SMART.servicesNew, SMART.franchise, SMART.acclaimed]);
    // And one more of wide cards that has no recipe: Worth a rewatch, each card with its reason (SmartRows).
    expect(SMART_KEYS.indexOf(REWATCH_ROW.key)).toBeGreaterThan(SMART_KEYS.indexOf(SMART.because3));
  });

  it('join a Home that is already laid out right after Continue Watching, in that order', () => {
    layout().ensure([CONTINUE_KEY, FOR_YOU_KEY, 'a:movie:top', 'a:series:top', 'collection_x']);
    layout().ensure([CONTINUE_KEY, FOR_YOU_KEY, ...SMART_KEYS, 'a:movie:top', 'a:series:top', 'collection_x'], SMART_KEYS);
    expect(keys()).toEqual([CONTINUE_KEY, ...SMART_KEYS, FOR_YOU_KEY, 'a:movie:top', 'a:series:top', 'collection_x']);
    expect(layout().items.filter((i) => isSmartKey(i.key)).every((i) => i.enabled)).toBe(true);
  });

  it('never feed the banner, and leave it the catalog rows it had without them', () => {
    const starred = () => layout().items.filter((i) => i.hero).map((i) => i.key);
    layout().ensure([CONTINUE_KEY, 'a:movie:top', 'a:series:top', 'a:movie:new']);
    const without = starred();
    expect(without).not.toEqual([]);

    useHomeLayout.setState({ items: [] });
    layout().ensure([CONTINUE_KEY, ...SMART_KEYS, 'a:movie:top', 'a:series:top', 'a:movie:new'], SMART_KEYS);
    expect(starred()).toEqual(without);
  });

  it('keep their place when they are switched off and on, and come back to the top on a reset', () => {
    const all = [CONTINUE_KEY, ...SMART_KEYS, 'a:movie:top'];
    layout().ensure(all, SMART_KEYS);
    layout().moveRow(SMART.hiddenGems, 1, keys());
    layout().setRow(SMART.trending, { enabled: false });
    expect(keys().slice(0, 3)).toEqual([CONTINUE_KEY, SMART.hiddenGems, SMART.topPicks]);
    // The rows going away (the master switch) and coming back changes nothing: they are not "new" again.
    layout().ensure([CONTINUE_KEY, 'a:movie:top']);
    layout().ensure(all, SMART_KEYS);
    expect(keys().slice(0, 3)).toEqual([CONTINUE_KEY, SMART.hiddenGems, SMART.topPicks]);
    expect(layout().items.find((i) => i.key === SMART.trending)!.enabled).toBe(false);

    layout().reset(all, SMART_KEYS);
    expect(keys()).toEqual([CONTINUE_KEY, ...SMART_KEYS, 'a:movie:top']);
  });
});
