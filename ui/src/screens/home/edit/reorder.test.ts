import { describe, expect, it } from 'vitest';
import { autoScrollSpeed, clampTop, dropIndex, gapOf, moved, shiftFor, type Slot } from './reorder';

/** Five rows of 60 with 6 between them: tops at 0, 66, 132, 198, 264. */
const five: Slot[] = Array.from({ length: 5 }, (_, i) => ({ top: i * 66, height: 60 }));

describe('where a dragged row lands', () => {
  it('stays where it is until it has passed the middle of a neighbour', () => {
    expect(dropIndex(five, 2, 132)).toBe(2);
    // Its bottom edge (top + 60) has to pass the middle of the row below: 198 + 30.
    expect(dropIndex(five, 2, 132 + 35)).toBe(2);
    expect(dropIndex(five, 2, 132 + 37)).toBe(3);
    // Its top edge has to pass the middle of the row above: 66 + 30.
    expect(dropIndex(five, 2, 132 - 35)).toBe(2);
    expect(dropIndex(five, 2, 132 - 37)).toBe(1);
  });

  it('goes as far as it is dragged, to either end', () => {
    expect(dropIndex(five, 0, 264)).toBe(4);
    expect(dropIndex(five, 4, 0)).toBe(0);
    expect(dropIndex(five, 4, -500)).toBe(0);
    expect(dropIndex(five, 0, 5000)).toBe(4);
    expect(dropIndex(five, 1, 200)).toBe(3);
  });

  it('swaps a short row with a tall one at the tall one\'s middle', () => {
    const mixed: Slot[] = [
      { top: 0, height: 40 },
      { top: 46, height: 120 },
      { top: 172, height: 40 },
    ];
    // The short first row: its bottom must pass 46 + 60 = 106.
    expect(dropIndex(mixed, 0, 60)).toBe(0);
    expect(dropIndex(mixed, 0, 70)).toBe(1);
    // The short last row going up: its top must pass 106.
    expect(dropIndex(mixed, 2, 110)).toBe(2);
    expect(dropIndex(mixed, 2, 100)).toBe(1);
  });

  it('answers for a list of one, and for a place that does not exist', () => {
    expect(dropIndex([{ top: 0, height: 60 }], 0, 300)).toBe(0);
    expect(dropIndex(five, 9, 0)).toBe(9);
  });
});

describe('how the other rows step aside', () => {
  it('moves the rows between up when the held row goes down, and the other way round', () => {
    expect([0, 1, 2, 3, 4].map((i) => shiftFor(i, 1, 3))).toEqual([0, 0, -1, -1, 0]);
    expect([0, 1, 2, 3, 4].map((i) => shiftFor(i, 3, 0))).toEqual([1, 1, 1, 0, 0]);
  });

  it('moves nothing while the held row is over its own place', () => {
    expect([0, 1, 2, 3, 4].map((i) => shiftFor(i, 2, 2))).toEqual([0, 0, 0, 0, 0]);
  });

  it('leaves the list as the drop will, whatever the move', () => {
    // Shifting by the held row's height and the gap puts every row where the new order has it.
    const extent = 60 + gapOf(five);
    for (let from = 0; from < 5; from++)
      for (let to = 0; to < 5; to++) {
        const order = moved([0, 1, 2, 3, 4], from, to);
        for (let i = 0; i < 5; i++) if (i !== from) expect(five[i].top + shiftFor(i, from, to) * extent).toBe(order.indexOf(i) * 66);
      }
  });
});

describe('the limits of a drag', () => {
  it('keeps the held row between the first place and the last', () => {
    expect(clampTop(five, 2, -40)).toBe(0);
    expect(clampTop(five, 2, 9000)).toBe(264);
    expect(clampTop(five, 2, 150)).toBe(150);
  });

  it('measures the gap between rows, and none in a list of one', () => {
    expect(gapOf(five)).toBe(6);
    expect(gapOf([{ top: 0, height: 60 }])).toBe(0);
  });
});

describe('scrolling while a row is held', () => {
  it('does nothing in the middle of the list', () => {
    expect(autoScrollSpeed(400, 100, 800)).toBe(0);
    expect(autoScrollSpeed(184, 100, 800)).toBe(0);
    expect(autoScrollSpeed(716, 100, 800)).toBe(0);
  });

  it('scrolls up near the top and down near the bottom, faster the nearer', () => {
    const slow = autoScrollSpeed(170, 100, 800);
    const fast = autoScrollSpeed(110, 100, 800);
    expect(slow).toBeLessThan(0);
    expect(fast).toBeLessThan(slow);
    expect(autoScrollSpeed(730, 100, 800)).toBeGreaterThan(0);
    expect(autoScrollSpeed(790, 100, 800)).toBeGreaterThan(autoScrollSpeed(730, 100, 800));
  });

  it('is at full speed on the edge and past it, and never faster', () => {
    expect(autoScrollSpeed(100, 100, 800)).toBe(-22);
    expect(autoScrollSpeed(-300, 100, 800)).toBe(-22);
    expect(autoScrollSpeed(800, 100, 800)).toBe(22);
    expect(autoScrollSpeed(2000, 100, 800)).toBe(22);
  });

  it('still leaves a middle to rest in when very little of the list can be seen', () => {
    expect(autoScrollSpeed(150, 100, 200)).toBe(0);
    expect(autoScrollSpeed(105, 100, 200)).toBeLessThan(0);
    expect(autoScrollSpeed(195, 100, 200)).toBeGreaterThan(0);
  });
});

describe('moving an item in a list', () => {
  it('puts it at the place asked for', () => {
    expect(moved(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(moved(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moved(['a', 'b', 'c', 'd'], 1, 99)).toEqual(['a', 'c', 'd', 'b']);
  });

  it('hands back the same list when nothing moves', () => {
    const list = ['a', 'b'];
    expect(moved(list, 1, 1)).toBe(list);
    expect(moved(list, 5, 0)).toBe(list);
  });
});
