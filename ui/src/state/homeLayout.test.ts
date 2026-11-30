import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/native', () => ({
  docs: { read: async () => null, write: async () => undefined, remove: async () => undefined },
  secrets: { read: async () => null, write: async () => undefined, remove: async () => undefined },
  debouncedWriter: () => ({ save: () => undefined, flush: async () => undefined }),
}));

const { alternate, CONTINUE_KEY, DEFAULT_ROW_LENGTH, FAVOURITES_KEY, inOrder, moveWithin, placeNew, restoreItems, stepIndex, UPCOMING_KEY, useHomeLayout, validRowLength } = await import('./homeLayout');
type RowPref = import('./homeLayout').RowPref;

const items = (...ks: string[]): RowPref[] => ks.map((key, order) => ({ key, enabled: true, order }));
const order = (list: RowPref[]) => inOrder(list).map((i) => i.key);

const keys = () =>
  [...useHomeLayout.getState().items].sort((a, b) => a.order - b.order).map((i) => i.key);

beforeEach(() => useHomeLayout.setState({ loaded: true, heroEnabled: true, items: [], heroStyle: 'full', heroSecondary: 'none', rowLength: DEFAULT_ROW_LENGTH }));

describe('Home layout', () => {
  it('puts Continue Watching first, then pinned collections, then the rest', () => {
    useHomeLayout.getState().ensure(['a:movie:top', CONTINUE_KEY, 'collection_x'], ['collection_x']);
    expect(keys()).toEqual([CONTINUE_KEY, 'collection_x', 'a:movie:top']);
  });

  it('resets to every row that exists, switched on, in the default order', () => {
    const layout = useHomeLayout.getState();
    layout.ensure([CONTINUE_KEY, 'a:movie:top', 'collection_x'], ['collection_x']);
    layout.setRow('a:movie:top', { enabled: false, customTitle: 'Mine' });
    layout.moveRow('a:movie:top', 0, keys());
    layout.setHeroEnabled(false);

    layout.reset([CONTINUE_KEY, 'a:movie:top', 'collection_x'], ['collection_x']);
    const now = useHomeLayout.getState();
    // Not an empty Home: the rows are back at once.
    expect(keys()).toEqual([CONTINUE_KEY, 'collection_x', 'a:movie:top']);
    expect(now.items.every((i) => i.enabled && !i.customTitle)).toBe(true);
    expect(now.heroEnabled).toBe(true);
  });
});

describe('moving a row', () => {
  it('puts it at the place asked for among every row', () => {
    expect(order(moveWithin(items('cw', 'a', 'b', 'c'), 'c', 0))).toEqual(['c', 'cw', 'a', 'b']);
    expect(order(moveWithin(items('cw', 'a', 'b', 'c'), 'cw', 2))).toEqual(['a', 'b', 'cw', 'c']);
  });

  it('reads the order from the numbers, not from how the rows happen to be stored', () => {
    const stored: RowPref[] = [
      { key: 'b', enabled: true, order: 2 },
      { key: 'cw', enabled: true, order: 0 },
      { key: 'a', enabled: true, order: 1 },
    ];
    const out = moveWithin(stored, 'b', 0);
    expect(order(out)).toEqual(['b', 'cw', 'a']);
    expect(inOrder(out).map((i) => i.order)).toEqual([0, 1, 2]);
  });

  it('stops at the ends', () => {
    expect(order(moveWithin(items('a', 'b', 'c'), 'a', 99))).toEqual(['b', 'c', 'a']);
    expect(order(moveWithin(items('a', 'b', 'c'), 'c', -5))).toEqual(['c', 'a', 'b']);
  });

  it('changes nothing, and hands back the same list, when the row is where it was asked to go or is not there', () => {
    const list = items('a', 'b', 'c');
    expect(moveWithin(list, 'b', 1)).toBe(list);
    expect(moveWithin(list, 'nope', 0)).toBe(list);
    expect(moveWithin(list, 'b', 0, ['a', 'c'])).toBe(list);
  });

  it('counts places among the rows that are listed, and leaves the others where they are', () => {
    // `x` is a row of an addon that is switched off for now: not in the list the person sees.
    const list = items('cw', 'a', 'x', 'b', 'c');
    const listed = ['cw', 'a', 'b', 'c'];
    expect(order(moveWithin(list, 'c', 1, listed))).toEqual(['cw', 'c', 'x', 'a', 'b']);
    expect(order(moveWithin(list, 'cw', 3, listed))).toEqual(['a', 'b', 'x', 'c', 'cw']);
    // It still holds the third place of five, so it is where it was when its addon comes back.
    expect(inOrder(moveWithin(list, 'a', 3, listed)).findIndex((i) => i.key === 'x')).toBe(2);
  });

  it('keeps names, switches and banner marks with their rows', () => {
    const list: RowPref[] = [
      { key: 'a', enabled: false, order: 0, customTitle: 'Mine' },
      { key: 'b', enabled: true, order: 1, hero: true },
    ];
    expect(moveWithin(list, 'b', 0)).toEqual([
      { key: 'b', enabled: true, order: 0, hero: true },
      { key: 'a', enabled: false, order: 1, customTitle: 'Mine' },
    ]);
  });

  it('is what the store does, and unlisted rows keep their places there too', () => {
    useHomeLayout.setState({ items: items('cw', 'a', 'x', 'b') });
    useHomeLayout.getState().moveRow('b', 0, ['cw', 'a', 'b']);
    expect(keys()).toEqual(['b', 'cw', 'x', 'a']);
  });
});

describe('one step up or down on Home', () => {
  const listed = ['cw', 'a', 'off', 'empty', 'b', 'c'];
  // `off` is switched off and `empty` has nothing to show: neither is drawn.
  const drawn = ['cw', 'a', 'b', 'c'];

  it('goes past rows that are not drawn, to the nearest one that is', () => {
    expect(stepIndex(listed, drawn, 'b', -1)).toBe(1);
    expect(stepIndex(listed, drawn, 'a', 1)).toBe(4);
    // And the move itself lands the row on the other side of that neighbour.
    expect(order(moveWithin(items(...listed), 'b', stepIndex(listed, drawn, 'b', -1)!))).toEqual(['cw', 'b', 'a', 'off', 'empty', 'c']);
    expect(order(moveWithin(items(...listed), 'a', stepIndex(listed, drawn, 'a', 1)!))).toEqual(['cw', 'off', 'empty', 'b', 'a', 'c']);
  });

  it('has nowhere to go from the first or the last drawn row', () => {
    expect(stepIndex(listed, drawn, 'cw', -1)).toBeNull();
    expect(stepIndex(listed, drawn, 'c', 1)).toBeNull();
    // Rows that are not drawn above the first drawn one are not somewhere to go either.
    expect(stepIndex(['off', 'a', 'b'], ['a', 'b'], 'a', -1)).toBeNull();
  });

  it('answers for a row it does not know', () => {
    expect(stepIndex(listed, drawn, 'nope', 1)).toBeNull();
  });
});

describe('putting an earlier layout back', () => {
  it('restores order, names and switches, and the banner switch', () => {
    const layout = useHomeLayout.getState();
    layout.ensure([CONTINUE_KEY, 'a:movie:top', 'collection_x']);
    const before = { items: useHomeLayout.getState().items, heroEnabled: true };
    layout.setRow('a:movie:top', { enabled: false, customTitle: 'Mine' });
    layout.moveRow('collection_x', 0, keys());
    layout.setHeroEnabled(false);

    useHomeLayout.getState().restore(before);
    const now = useHomeLayout.getState();
    expect(keys()).toEqual([CONTINUE_KEY, 'a:movie:top', 'collection_x']);
    expect(now.items.find((i) => i.key === 'a:movie:top')).toMatchObject({ enabled: true });
    expect(now.items.find((i) => i.key === 'a:movie:top')?.customTitle).toBeUndefined();
    expect(now.heroEnabled).toBe(true);
  });

  it('undoes a reset', () => {
    const layout = useHomeLayout.getState();
    layout.ensure([CONTINUE_KEY, 'a', 'b']);
    layout.setRow('b', { enabled: false, customTitle: 'B side' });
    layout.moveRow('b', 0, keys());
    const before = { items: useHomeLayout.getState().items, heroEnabled: useHomeLayout.getState().heroEnabled };
    layout.reset([CONTINUE_KEY, 'a', 'b']);
    expect(keys()).toEqual([CONTINUE_KEY, 'a', 'b']);

    useHomeLayout.getState().restore(before);
    expect(keys()).toEqual(['b', CONTINUE_KEY, 'a']);
    expect(useHomeLayout.getState().items.find((i) => i.key === 'b')).toMatchObject({ enabled: false, customTitle: 'B side' });
  });

  it('keeps a row that has appeared since, where it is now', () => {
    const before = items('cw', 'a', 'b');
    const now = items('b', 'cw', 'list_new', 'a');
    expect(order(restoreItems(now, before))).toEqual(['cw', 'list_new', 'a', 'b']);
  });
});

describe('rows that appear later', () => {
  it('join at the end, or right under Continue Watching when pinned, without disturbing an arranged Home', () => {
    const layout = useHomeLayout.getState();
    layout.ensure([CONTINUE_KEY, 'a', 'b']);
    layout.moveRow('b', 0, keys());
    layout.ensure([CONTINUE_KEY, 'a', 'b', 'late', 'list_1'], ['list_1']);
    expect(keys()).toEqual(['b', CONTINUE_KEY, 'list_1', 'a', 'late']);
  });
});

describe('a row\'s own style', () => {
  it('stays with the row when it is moved, hidden or renamed, and goes when the layout is reset', () => {
    const layout = useHomeLayout.getState();
    layout.ensure([CONTINUE_KEY, 'a', 'b']);
    layout.setRow('b', { shape: 'numbered' });
    layout.moveRow('b', 0, keys());
    layout.setRow('b', { enabled: false, customTitle: 'Top ten' });
    expect(useHomeLayout.getState().items.find((i) => i.key === 'b')).toMatchObject({ shape: 'numbered', order: 0 });
    // Back to the usual look: no style of its own.
    layout.setRow('b', { shape: undefined });
    expect(useHomeLayout.getState().items.find((i) => i.key === 'b')?.shape).toBeUndefined();
    layout.setRow('a', { shape: 'wide' });
    layout.reset([CONTINUE_KEY, 'a', 'b']);
    expect(useHomeLayout.getState().items.every((i) => i.shape === undefined)).toBe(true);
  });

  it('comes back with an undo', () => {
    const layout = useHomeLayout.getState();
    layout.ensure([CONTINUE_KEY, 'a']);
    layout.setRow('a', { shape: 'wide' });
    const before = { items: useHomeLayout.getState().items, heroEnabled: true };
    layout.setRow('a', { shape: 'numbered' });
    useHomeLayout.getState().restore(before);
    expect(useHomeLayout.getState().items.find((i) => i.key === 'a')?.shape).toBe('wide');
  });
});

describe('the banner\'s style, its second source and the row length', () => {
  it('start as a full-width banner with one source and rows of twenty', () => {
    const s = useHomeLayout.getState();
    expect([s.heroStyle, s.heroSecondary, s.rowLength]).toEqual(['full', 'none', 20]);
  });

  it('are kept apart from the rows: arranging, resetting and undoing leave them alone', () => {
    const layout = useHomeLayout.getState();
    layout.ensure([CONTINUE_KEY, 'a']);
    layout.setHeroStyle('card');
    layout.setHeroSecondary('watchlist');
    layout.setRowLength(30);
    const before = { items: useHomeLayout.getState().items, heroEnabled: true };
    layout.moveRow('a', 0, keys());
    layout.reset([CONTINUE_KEY, 'a']);
    useHomeLayout.getState().restore(before);
    const s = useHomeLayout.getState();
    expect([s.heroStyle, s.heroSecondary, s.rowLength]).toEqual(['card', 'watchlist', 30]);
  });

  it('takes only a row length that is offered', () => {
    expect([10, 20, 30, 50].map(validRowLength)).toEqual([10, 20, 30, 50]);
    expect([0, 7, 1000, -1, NaN, '30', null, undefined].map(validRowLength)).toEqual(Array(8).fill(20));
    useHomeLayout.getState().setRowLength(12);
    expect(useHomeLayout.getState().rowLength).toBe(20);
  });
});

describe('two banner sources taking turns', () => {
  const list = (...ids: string[]) => ids.map((id) => ({ id }));
  const ids = (out: { id: string }[]) => out.map((x) => x.id);

  it('alternates, starting with the first source', () => {
    expect(ids(alternate(list('a1', 'a2', 'a3'), list('b1', 'b2', 'b3')))).toEqual(['a1', 'b1', 'a2', 'b2', 'a3', 'b3']);
  });

  it('carries on with the longer list when one runs out', () => {
    expect(ids(alternate(list('a1'), list('b1', 'b2', 'b3')))).toEqual(['a1', 'b1', 'b2', 'b3']);
    expect(ids(alternate(list('a1', 'a2', 'a3'), list('b1')))).toEqual(['a1', 'b1', 'a2', 'a3']);
  });

  it('shows a title once when both sources have it', () => {
    expect(ids(alternate(list('x', 'a2'), list('b1', 'x')))).toEqual(['x', 'b1', 'a2']);
  });

  it('is the other list when one is empty, and stops at the most the banner shows', () => {
    expect(ids(alternate([], list('b1', 'b2')))).toEqual(['b1', 'b2']);
    expect(ids(alternate(list('a1'), []))).toEqual(['a1']);
    const many = (p: string) => list(...Array.from({ length: 10 }, (_, i) => `${p}${i}`));
    expect(alternate(many('a'), many('b'))).toHaveLength(8);
    expect(ids(alternate(many('a'), many('b'), 3))).toEqual(['a0', 'b0', 'a1']);
  });
});

describe('pinned rows that appear later', () => {
  const S = ['smart_a', 'smart_b', 'smart_c', 'smart_d', 'smart_e'];
  const all = (smart: string[]) => [CONTINUE_KEY, 'for_you', ...smart, 'cat:movie:top', 'cat:series:top'];
  const pinned = (smart: string[]) => ['for_you', ...smart];
  const layout = () => useHomeLayout.getState();

  it('stand in their intended order on a Home laid out for the first time', () => {
    layout().ensure(all(S), pinned(S));
    expect(keys()).toEqual([CONTINUE_KEY, 'for_you', ...S, 'cat:movie:top', 'cat:series:top']);
  });

  it('join an existing Home beside their neighbours: in the middle, and at the end of their family', () => {
    layout().ensure(all(['smart_a', 'smart_c']), pinned(['smart_a', 'smart_c']));
    expect(keys()).toEqual([CONTINUE_KEY, 'for_you', 'smart_a', 'smart_c', 'cat:movie:top', 'cat:series:top']);
    // Three more arrive: one between the two that are there, two after the last of them.
    layout().ensure(all(S), pinned(S));
    expect(keys()).toEqual([CONTINUE_KEY, 'for_you', ...S, 'cat:movie:top', 'cat:series:top']);
    expect(layout().items.every((i) => i.enabled)).toBe(true);
  });

  it('follow a neighbour to wherever the person moved it, and move nothing that was arranged', () => {
    layout().ensure(all(['smart_a', 'smart_c']), pinned(['smart_a', 'smart_c']));
    // The person puts smart_c above everything and smart_a at the very end.
    layout().moveRow('smart_c', 0, keys());
    layout().moveRow('smart_a', keys().length - 1, keys());
    expect(keys()).toEqual(['smart_c', CONTINUE_KEY, 'for_you', 'cat:movie:top', 'cat:series:top', 'smart_a']);
    layout().ensure(all(S), pinned(S));
    // smart_b follows smart_a (its nearest neighbour before it); smart_d and smart_e follow smart_c.
    expect(keys()).toEqual(['smart_c', 'smart_d', 'smart_e', CONTINUE_KEY, 'for_you', 'cat:movie:top', 'cat:series:top', 'smart_a', 'smart_b']);
  });

  it('go right under Continue Watching when no neighbour before them has a place', () => {
    layout().ensure([CONTINUE_KEY, 'cat:movie:top', 'cat:series:top']);
    layout().moveRow('cat:series:top', 0, keys());
    layout().ensure(all(S), pinned(S));
    expect(keys()).toEqual(['cat:series:top', CONTINUE_KEY, 'for_you', ...S, 'cat:movie:top']);
  });

  it('place Upcoming under Continue Watching on a Home that had neither it nor the rows after it', () => {
    layout().ensure(all(['smart_a']), pinned(['smart_a']));
    layout().ensure([CONTINUE_KEY, UPCOMING_KEY, 'for_you', 'smart_a', 'cat:movie:top', 'cat:series:top'], [UPCOMING_KEY, 'for_you', 'smart_a']);
    expect(keys()).toEqual([CONTINUE_KEY, UPCOMING_KEY, 'for_you', 'smart_a', 'cat:movie:top', 'cat:series:top']);
  });

  it('work out the same places without the store', () => {
    const before = items(CONTINUE_KEY, 'smart_a', 'x', 'smart_c');
    const added: RowPref[] = ['smart_b', 'smart_d', 'late'].map((key) => ({ key, enabled: true, order: 0 }));
    expect(order(placeNew(before, added, S))).toEqual([CONTINUE_KEY, 'smart_a', 'smart_b', 'x', 'smart_c', 'smart_d', 'late']);
    // Numbered afresh, and the layout handed in is not changed.
    expect(placeNew(before, added, S).map((i) => i.order)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(order(before)).toEqual([CONTINUE_KEY, 'smart_a', 'x', 'smart_c']);
  });
});

describe('the rows made from what the profile watches and keeps', () => {
  it('leave the banner the catalog rows it had without them, and never feed it', () => {
    const layout = useHomeLayout.getState();
    const starred = () => useHomeLayout.getState().items.filter((i) => i.hero).map((i) => i.key);
    layout.ensure([CONTINUE_KEY, 'cat:movie:top', 'cat:series:top']);
    const without = starred();
    expect(without).not.toEqual([]);
    useHomeLayout.setState({ items: [] });
    layout.ensure([CONTINUE_KEY, UPCOMING_KEY, FAVOURITES_KEY, 'cat:movie:top', 'cat:series:top'], [UPCOMING_KEY]);
    expect(starred()).toEqual(without);
  });

  it('start with Upcoming on and the favourites row off, also after a reset', () => {
    const layout = useHomeLayout.getState();
    const all = [CONTINUE_KEY, UPCOMING_KEY, FAVOURITES_KEY, 'cat:movie:top'];
    const on = (key: string) => useHomeLayout.getState().items.find((i) => i.key === key)?.enabled;
    layout.ensure(all, [UPCOMING_KEY]);
    expect([on(UPCOMING_KEY), on(FAVOURITES_KEY)]).toEqual([true, false]);
    layout.setRow(FAVOURITES_KEY, { enabled: true });
    layout.reset(all, [UPCOMING_KEY]);
    expect([on(UPCOMING_KEY), on(FAVOURITES_KEY)]).toEqual([true, false]);
    expect(keys()).toEqual([CONTINUE_KEY, UPCOMING_KEY, FAVOURITES_KEY, 'cat:movie:top']);
  });
});
