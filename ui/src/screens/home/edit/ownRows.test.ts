import { describe, expect, it, vi } from 'vitest';

// The two rows that come from what the profile watches and keeps (Upcoming and From your
// favourites), as the row editor and "Add a row" know them.

vi.mock('../../../lib/native', () => ({
  NetworkError: class extends Error {},
  nativeFetch: vi.fn(async () => ({ status: 404, url: '', headers: {}, body: '{}' })),
  docs: { read: vi.fn(async () => null), write: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) },
  secrets: { read: vi.fn(async () => null), write: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) },
  debouncedWriter: () => ({ save: () => undefined, flush: async () => undefined }),
  freezeWrites: () => undefined,
}));

const { describeRow, layoutKeys, pinnedKeys, placed, rowAbilities, rowLine, rowShapes, shapeOf, upcomingTitle } = await import('./rows');
const { addCandidates } = await import('./candidates');
const { FAVOURITES_KEY, UPCOMING_KEY, useHomeLayout } = await import('../../../state/homeLayout');
type RowDef = import('./rows').RowDef;

const cw: RowDef = { kind: 'continue', key: 'continue_watching', title: 'Continue Watching' };
const forYou: RowDef = { kind: 'for-you', key: 'for_you', title: 'For you', assistant: 'the assistant' };
const smart: RowDef = { kind: 'smart', key: 'smart_trending', title: 'Trending this week', detail: 'Popular on TMDB this week' };
const upcoming = (days: number, watchlist = true): RowDef => ({ kind: 'upcoming', key: UPCOMING_KEY, title: upcomingTitle(days), days, watchlist });
const favourites: RowDef = { kind: 'favourites', key: FAVOURITES_KEY, title: 'From your favourites' };

describe('the Upcoming row', () => {
  it('is one row whose name follows how far it looks ahead', () => {
    expect([7, 14, 30, 0].map(upcomingTitle)).toEqual(['Airing this week', 'Upcoming', 'Upcoming', 'Upcoming']);
    // One key whatever it is called: changing the setting renames the row, it does not make another.
    expect(new Set([7, 14, 30, 0].map((d) => upcoming(d).key)).size).toBe(1);
  });

  it('says what it shows, how far ahead, and that it is only drawn when something is coming', () => {
    expect(rowLine(upcoming(7))).toBe('From your history · episodes airing in the next seven days for shows you watch, and what is coming from your watchlist · shown only when something is coming');
    expect(describeRow(upcoming(30, false)).origin).toBe('episodes airing in the next month for shows you watch · shown only when something is coming');
    expect(describeRow(upcoming(0, false)).origin).toMatch(/^episodes airing in any day ahead /);
  });

  it('is a row like any other: movable, hideable, renamable, with one look and nothing to delete', () => {
    expect(rowShapes(upcoming(14))).toEqual([]);
    expect(shapeOf(upcoming(14), { shape: 'wide' })).toBeUndefined();
    expect(rowAbilities(upcoming(14))).toEqual({ banner: false, folders: false, remove: false });
    const rows = placed([cw, upcoming(14)], [
      { key: UPCOMING_KEY, enabled: false, order: 0, customTitle: 'Soon' },
      { key: 'continue_watching', enabled: true, order: 1 },
    ]);
    expect(rows.map((r) => [r.def.key, r.pref.enabled, r.pref.customTitle])).toEqual([
      [UPCOMING_KEY, false, 'Soon'],
      ['continue_watching', true, undefined],
    ]);
  });

  it('joins a Home near the top, ahead of the rows made for you', () => {
    expect(pinnedKeys([cw, upcoming(14), forYou, smart, favourites])).toEqual([UPCOMING_KEY, 'for_you', 'smart_trending']);
    expect(layoutKeys([cw, upcoming(14), favourites])).toEqual(expect.arrayContaining([UPCOMING_KEY, FAVOURITES_KEY]));
  });
});

describe('the favourites row', () => {
  it('says where its titles come from', () => {
    expect(rowLine(favourites)).toBe('From your lists · titles you marked as favourites, newest first · shown once you have some');
    expect(rowShapes(favourites)).toEqual([]);
    expect(rowAbilities(favourites)).toEqual({ banner: false, folders: false, remove: false });
  });

  it('is not on Home until it is added, and "Add a row" offers it', () => {
    useHomeLayout.setState({ loaded: true, items: [] });
    const defs = [cw, upcoming(14), smart, favourites];
    useHomeLayout.getState().ensure(layoutKeys(defs), pinnedKeys(defs));
    const rows = placed(defs, useHomeLayout.getState().items);
    expect(rows.map((r) => [r.def.key, r.pref.enabled])).toEqual([
      ['continue_watching', true],
      [UPCOMING_KEY, true],
      ['smart_trending', true],
      [FAVOURITES_KEY, false],
    ]);
    const groups = addCandidates({
      rows: rows.map((r) => ({ key: r.def.key, title: r.def.title, detail: rowLine(r.def), enabled: r.pref.enabled })),
      addons: [],
      listSources: [],
      smart: { on: true, tmdbKey: true },
      providers: [],
    });
    expect(groups[0]).toMatchObject({ id: 'hidden', items: [{ kind: 'show', key: FAVOURITES_KEY, title: 'From your favourites' }] });
    // Upcoming switched off is offered the same way, and comes back in its place.
    useHomeLayout.getState().setRow(UPCOMING_KEY, { enabled: false });
    const again = addCandidates({
      rows: placed(defs, useHomeLayout.getState().items).map((r) => ({ key: r.def.key, title: r.def.title, detail: rowLine(r.def), enabled: r.pref.enabled })),
      addons: [],
      listSources: [],
      smart: { on: true, tmdbKey: true },
      providers: [],
    });
    expect(again[0].items.map((i) => i.title)).toEqual(['Upcoming', 'From your favourites']);
  });
});
