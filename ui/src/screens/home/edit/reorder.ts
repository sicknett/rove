// The sums behind dragging a row to a new place: where it would land, how far the others step
// aside, and how fast the page scrolls when the pointer nears its edge. No page, no React.

/** One row's place in the list, measured once when the drag starts. */
export interface Slot {
  top: number;
  height: number;
}

/**
 * Where the dragged row would land if it were let go now. `top` is the dragged row's own top
 * edge, in the same measure as the slots. A neighbour gives way once the dragged row's leading
 * edge has passed that neighbour's middle, so rows of different heights swap at the same feel.
 */
export function dropIndex(slots: Slot[], from: number, top: number): number {
  const dragged = slots[from];
  if (!dragged) return from;
  const bottom = top + dragged.height;
  let to = from;
  for (let i = from + 1; i < slots.length; i++) if (bottom > slots[i].top + slots[i].height / 2) to = i;
  if (to !== from) return to;
  for (let i = from - 1; i >= 0; i--) if (top < slots[i].top + slots[i].height / 2) to = i;
  return to;
}

/**
 * Which way row `index` steps aside while the row from place `from` hovers over place `to`:
 * -1 up, 1 down, 0 where it is. Each steps by the dragged row's height and the gap.
 */
export function shiftFor(index: number, from: number, to: number): -1 | 0 | 1 {
  if (index === from) return 0;
  if (from < to && index > from && index <= to) return -1;
  if (to < from && index >= to && index < from) return 1;
  return 0;
}

/** The space between two rows, from their measured places. 0 for a list of one. */
export function gapOf(slots: Slot[]): number {
  return slots.length > 1 ? Math.max(0, slots[1].top - (slots[0].top + slots[0].height)) : 0;
}

/** How far the dragged row may travel: no higher than the first place, no lower than the last. */
export function clampTop(slots: Slot[], from: number, top: number): number {
  if (!slots.length || !slots[from]) return top;
  const last = slots[slots.length - 1];
  return Math.max(slots[0].top, Math.min(last.top + last.height - slots[from].height, top));
}

/**
 * Pixels to scroll this frame while a row is dragged with the pointer at `y`, between the
 * `top` and `bottom` edges of what can be seen of the list. Nothing in the middle; faster the
 * nearer the edge, and at full speed on it and beyond.
 */
export function autoScrollSpeed(y: number, top: number, bottom: number, edge = 84, max = 22): number {
  const reach = Math.max(1, Math.min(edge, (bottom - top) / 3));
  if (y < top + reach) return -Math.ceil(max * Math.min(1, (top + reach - y) / reach) ** 2);
  if (y > bottom - reach) return Math.ceil(max * Math.min(1, (y - (bottom - reach)) / reach) ** 2);
  return 0;
}

/** `list` with the item at `from` moved to `to`. */
export function moved<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || from >= list.length) return list;
  const out = [...list];
  const [item] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(out.length, to)), 0, item);
  return out;
}
