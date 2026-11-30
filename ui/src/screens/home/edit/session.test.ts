import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../lib/native', () => ({
  docs: { read: async () => null, write: async () => undefined, remove: async () => undefined },
  secrets: { read: async () => null, write: async () => undefined, remove: async () => undefined },
  debouncedWriter: () => ({ save: () => undefined, flush: async () => undefined }),
}));

const { moveWithin, restoreItems } = await import('../../../state/homeLayout');
const { change, difference, endRun, enter, MAX_STEPS, undo } = await import('./session');
type RowPref = import('../../../state/homeLayout').RowPref;
type LayoutSnapshot = import('../../../state/homeLayout').LayoutSnapshot;

const layout = (...keys: string[]): LayoutSnapshot => ({ heroEnabled: true, items: keys.map((key, order) => ({ key, enabled: true, order })) });
const keys = (s: { items: RowPref[] }) => [...s.items].sort((a, b) => a.order - b.order).map((i) => i.key);
const patch = (s: LayoutSnapshot, key: string, p: Partial<RowPref>): LayoutSnapshot => ({ ...s, items: s.items.map((i) => (i.key === key ? { ...i, ...p } : i)) });
const move = (s: LayoutSnapshot, key: string, to: number): LayoutSnapshot => ({ ...s, items: moveWithin(s.items, key, to) });
/** What Undo does to the layout with a step. */
const back = (now: LayoutSnapshot, before: LayoutSnapshot): LayoutSnapshot => ({ heroEnabled: before.heroEnabled, items: restoreItems(now.items, before.items) });

describe('a sitting of editing Home', () => {
  it('begins with nothing to undo and nothing changed', () => {
    const start = layout('cw', 'a', 'b');
    const s = enter(start);
    expect(s.steps).toEqual([]);
    expect(undo(s).step).toBeNull();
    expect(difference(s, start).any).toBe(false);
  });

  it('takes changes back last first, down to how Home was', () => {
    const start = layout('cw', 'a', 'b', 'c');
    let s = enter(start);
    let now = start;

    s = change(s, { label: 'moved c', before: now });
    now = move(now, 'c', 1);
    s = change(s, { label: 'hid a', before: now });
    now = patch(now, 'a', { enabled: false });
    s = change(s, { label: 'renamed b', before: now });
    now = patch(now, 'b', { customTitle: 'Mine' });
    expect(keys(now)).toEqual(['cw', 'c', 'a', 'b']);
    expect(s.steps.map((x) => x.label)).toEqual(['moved c', 'hid a', 'renamed b']);

    let u = undo(s);
    expect(u.step?.label).toBe('renamed b');
    now = back(now, u.step!.before);
    expect(now.items.find((i) => i.key === 'b')?.customTitle).toBeUndefined();
    expect(now.items.find((i) => i.key === 'a')?.enabled).toBe(false);

    u = undo(u.session);
    now = back(now, u.step!.before);
    expect(now.items.find((i) => i.key === 'a')?.enabled).toBe(true);
    expect(keys(now)).toEqual(['cw', 'c', 'a', 'b']);

    u = undo(u.session);
    now = back(now, u.step!.before);
    expect(keys(now)).toEqual(['cw', 'a', 'b', 'c']);
    expect(u.session.steps).toEqual([]);
    expect(difference(u.session, now).any).toBe(false);
    expect(undo(u.session).step).toBeNull();
  });

  it('keeps its own copy of the layout: later changes do not rewrite what a step remembers', () => {
    const start = layout('cw', 'a');
    const s = change(enter(start), { label: 'hid a', before: start });
    start.items[1].enabled = false;
    expect(s.steps[0].before.items[1].enabled).toBe(true);
    expect(s.entered.items[1].enabled).toBe(true);
  });

  it('counts a row walked several places with the keyboard as one step', () => {
    const start = layout('cw', 'a', 'b', 'c', 'd');
    let s = enter(start);
    let now = start;
    for (const to of [3, 2, 1]) {
      s = change(s, { label: 'moved d', before: now, run: 'move:d' });
      now = move(now, 'd', to);
    }
    expect(keys(now)).toEqual(['cw', 'd', 'a', 'b', 'c']);
    expect(s.steps).toHaveLength(1);
    // One undo puts it back where it started, not one place down.
    expect(keys(back(now, undo(s).step!.before))).toEqual(['cw', 'a', 'b', 'c', 'd']);
  });

  it('starts a new step when the run is of another row, was ended, or something else came between', () => {
    const start = layout('cw', 'a', 'b');
    let s = change(enter(start), { label: 'moved a', before: start, run: 'move:a' });
    s = change(s, { label: 'moved b', before: start, run: 'move:b' });
    expect(s.steps).toHaveLength(2);
    s = change(endRun(s), { label: 'moved b', before: start, run: 'move:b' });
    expect(s.steps).toHaveLength(3);
    s = change(s, { label: 'hid b', before: start });
    s = change(s, { label: 'moved b', before: start, run: 'move:b' });
    expect(s.steps).toHaveLength(5);
    // A drag has no run: two drags of the same row are two steps.
    s = change(s, { label: 'moved b', before: start });
    s = change(s, { label: 'moved b', before: start });
    expect(s.steps).toHaveLength(7);
  });

  it('carries what a change did outside the layout, for the undo to put right', () => {
    const start = layout('cw', 'list_1');
    const row = { id: '1', title: 'Weekend', source: { provider: 'trakt', traktListId: 5 }, addedAt: 1 };
    const s = change(enter(start), { label: 'removed Weekend', before: start, aside: { kind: 'list-removed', row, index: 0 } });
    expect(undo(s).step?.aside).toEqual({ kind: 'list-removed', row, index: 0 });
  });

  it('does not grow without end', () => {
    const start = layout('cw', 'a');
    let s = enter(start);
    for (let i = 0; i < MAX_STEPS + 25; i++) s = change(s, { label: `step ${i}`, before: start });
    expect(s.steps).toHaveLength(MAX_STEPS);
    expect(s.steps[s.steps.length - 1].label).toBe(`step ${MAX_STEPS + 24}`);
    expect(s.steps[0].label).toBe('step 25');
  });
});

describe('undoing with rows that are new since', () => {
  it('keeps a row that arrived after the step, next to the row it follows now', () => {
    const before = layout('cw', 'a', 'b', 'c').items;
    // Since then: c was moved to the top, and a list was imported under Continue Watching.
    const now = layout('c', 'cw', 'list_new', 'a', 'b').items;
    expect(keys({ items: restoreItems(now, before) })).toEqual(['cw', 'list_new', 'a', 'b', 'c']);
  });

  it('puts a new row first when nothing it followed was there before', () => {
    const before = layout('a', 'b').items;
    const now = layout('new', 'b', 'a').items;
    expect(keys({ items: restoreItems(now, before) })).toEqual(['new', 'a', 'b']);
  });

  it('keeps several new rows together and in their order', () => {
    const before = layout('cw', 'a').items;
    const now = layout('cw', 'n1', 'n2', 'a', 'n3').items;
    expect(keys({ items: restoreItems(now, before) })).toEqual(['cw', 'n1', 'n2', 'a', 'n3']);
  });

  it('gives back names, switches and banner marks as they were, and leaves the new row its own', () => {
    const before: RowPref[] = [
      { key: 'a', enabled: true, order: 0, customTitle: 'Mine', hero: true },
      { key: 'b', enabled: false, order: 1 },
    ];
    const now: RowPref[] = [
      { key: 'a', enabled: false, order: 1 },
      { key: 'b', enabled: true, order: 0, customTitle: 'B' },
      { key: 'n', enabled: false, order: 2, customTitle: 'New' },
    ];
    expect(restoreItems(now, before)).toEqual([
      { key: 'a', enabled: true, order: 0, customTitle: 'Mine', hero: true },
      { key: 'n', enabled: false, order: 1, customTitle: 'New' },
      { key: 'b', enabled: false, order: 2 },
    ]);
  });

  it('brings back a row the layout forgot in between (a reset)', () => {
    const before = layout('cw', 'a', 'gone').items;
    const now = layout('cw', 'a').items;
    expect(keys({ items: restoreItems(now, before) })).toEqual(['cw', 'a', 'gone']);
  });
});

describe('what Done says changed', () => {
  const start = layout('cw', 'a', 'b', 'c', 'd');

  it('counts the rows that were picked up, not the ones that shuffled along', () => {
    const s = enter(start);
    // d to the top: one row moved, though four have a new number.
    expect(difference(s, move(start, 'd', 0)).moved).toBe(1);
    // Two rows swapped ends.
    expect(difference(s, move(move(start, 'd', 0), 'cw', 4)).moved).toBe(2);
  });

  it('counts hidden, shown again, renamed, banner and added rows', () => {
    const s = enter(patch(start, 'b', { enabled: false }));
    let now = patch(start, 'a', { enabled: false });
    now = patch(now, 'c', { customTitle: 'Films' });
    now = patch(now, 'd', { hero: true, shape: 'numbered' });
    now = { ...now, items: [...now.items, { key: 'list_x', enabled: true, order: 5 }] };
    expect(difference(s, now)).toEqual({ moved: 0, shown: 1, hidden: 1, renamed: 1, added: 1, banner: 1, styled: 1, any: true });
  });

  it('sees nothing when every change was taken back', () => {
    const s = enter(start);
    const there = patch(move(start, 'c', 0), 'a', { customTitle: 'X' });
    const backAgain = patch(move(there, 'c', 3), 'a', { customTitle: undefined });
    expect(difference(s, backAgain).any).toBe(false);
  });

  it('notices the banner switched off, which is not a row', () => {
    expect(difference(enter(start), { ...start, heroEnabled: false }).any).toBe(true);
  });
});
