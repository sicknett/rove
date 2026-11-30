import { describe, expect, it } from 'vitest';
import { menuStep, placeMenu } from './contextmenu';

describe('where a context menu is drawn', () => {
  it('opens at the pointer when it fits', () => {
    expect(placeMenu(300, 200, 220, 180, 1280, 800)).toEqual({ left: 300, top: 200 });
  });

  it('is moved back in from the right and bottom edges', () => {
    expect(placeMenu(1270, 790, 220, 180, 1280, 800)).toEqual({ left: 1280 - 220 - 8, top: 800 - 180 - 8 });
  });

  it('never starts past the left or top edge, even when it is larger than the window', () => {
    expect(placeMenu(100, 100, 400, 500, 320, 300)).toEqual({ left: 8, top: 8 });
    expect(placeMenu(-40, -40, 220, 180, 1280, 800)).toEqual({ left: 8, top: 8 });
  });
});

describe('moving through a menu with the keyboard', () => {
  it('goes down and up, round at the ends', () => {
    expect(menuStep('ArrowDown', 0, 3)).toBe(1);
    expect(menuStep('ArrowDown', 2, 3)).toBe(0);
    expect(menuStep('ArrowUp', 0, 3)).toBe(2);
    expect(menuStep('ArrowUp', 2, 3)).toBe(1);
  });

  it('starts at the first or last item when none has the keyboard yet', () => {
    expect(menuStep('ArrowDown', -1, 3)).toBe(0);
    expect(menuStep('ArrowUp', -1, 3)).toBe(2);
  });

  it('jumps to the ends with Home and End', () => {
    expect(menuStep('Home', 2, 3)).toBe(0);
    expect(menuStep('End', 0, 3)).toBe(2);
  });

  it('moves nothing for other keys, or with no item that can be chosen', () => {
    expect(menuStep('Enter', 1, 3)).toBeNull();
    expect(menuStep('a', 1, 3)).toBeNull();
    expect(menuStep('ArrowDown', -1, 0)).toBeNull();
  });
});
