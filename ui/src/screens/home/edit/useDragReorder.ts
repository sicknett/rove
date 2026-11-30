// Dragging a row of the editor to a new place with the pointer. While a row is held, nothing is
// laid out again: the held row follows the pointer and the others step aside with transforms
// alone. The order changes once, when the row is let go.

import { useCallback, useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { autoScrollSpeed, clampTop, dropIndex, gapOf, shiftFor, type Slot } from './reorder';

/** Each row of the list carries its key here. */
const BAR = '[data-bar]';
/** The pointer has to travel this far before a press becomes a drag: a click stays a click. */
const SLOP = 4;

const bars = (list: HTMLElement) => [...list.querySelectorAll<HTMLElement>(BAR)];

/**
 * Makes `change` (which puts the rows in a new order, or takes one away) and lets every row
 * glide from where it was to where it now belongs, instead of jumping there. Whatever had the
 * keyboard keeps it: a row that the page moves in its list would otherwise drop it. `settle`
 * runs with the rows in their new places and nothing in motion yet: the moment to scroll one
 * into view.
 */
export function glide(list: HTMLElement | null, change: () => void, settle?: () => void) {
  if (!list) return change(), settle?.();
  const origin = () => list.getBoundingClientRect().top;
  const o = origin();
  const before = new Map(bars(list).map((el) => [el.dataset.bar!, el.getBoundingClientRect().top - o]));
  const focused = document.activeElement instanceof HTMLElement && list.contains(document.activeElement) ? document.activeElement : null;
  flushSync(change);
  const now = bars(list);
  for (const el of now) {
    el.style.transition = 'none';
    el.style.transform = '';
  }
  if (focused && focused.isConnected && document.activeElement !== focused) focused.focus({ preventScroll: true });
  settle?.();
  const o2 = origin();
  const moves = now.map((el) => ({ el, dy: (before.get(el.dataset.bar!) ?? NaN) - (el.getBoundingClientRect().top - o2) })).filter((m) => Math.abs(m.dy) > 0.5);
  for (const m of moves) m.el.style.transform = `translate3d(0, ${m.dy}px, 0)`;
  // Read once so the places above are where the glide starts from.
  void list.offsetHeight;
  for (const el of now) {
    el.style.transition = '';
    el.style.transform = '';
  }
}

interface Held {
  key: string;
  from: number;
  to: number;
  els: HTMLElement[];
  slots: Slot[];
  shifts: number[];
  extent: number;
  startY: number;
  y: number;
  startScroll: number;
  scroller: HTMLElement;
  lifted: boolean;
  frame: number;
}

interface Options {
  list: React.RefObject<HTMLElement | null>;
  /** Puts `key` at place `to` among the rows of the list. Called once, when the row is let go somewhere new. */
  onDrop: (key: string, to: number) => void;
  /** Said to screen readers and anything else that follows along. */
  onPickUp?: (key: string) => void;
  onCancel?: (key: string) => void;
  /** The top of what can be seen of the list, in the window: below a bar that stays put above it. */
  viewTop?: () => number;
}

export function useDragReorder({ list, onDrop, onPickUp, onCancel, viewTop }: Options) {
  const held = useRef<Held | null>(null);
  const latest = useRef({ onDrop, onPickUp, onCancel, viewTop });
  latest.current = { onDrop, onPickUp, onCancel, viewTop };
  const stop = useRef<() => void>(() => undefined);

  /** Where everything should be drawn for the pointer's place now. */
  const place = useCallback(() => {
    const d = held.current;
    if (!d || !d.lifted) return;
    const top = clampTop(d.slots, d.from, d.slots[d.from].top + (d.y - d.startY) + (d.scroller.scrollTop - d.startScroll));
    d.els[d.from].style.transform = `translate3d(0, ${top - d.slots[d.from].top}px, 0)`;
    const to = dropIndex(d.slots, d.from, top);
    if (to === d.to && d.shifts.length) return;
    d.to = to;
    d.els.forEach((el, i) => {
      if (i === d.from) return;
      const shift = shiftFor(i, d.from, to) * d.extent;
      if (d.shifts[i] === shift) return;
      d.shifts[i] = shift;
      el.style.transform = shift ? `translate3d(0, ${shift}px, 0)` : '';
    });
  }, []);

  const finish = useCallback(
    (drop: boolean) => {
      const d = held.current;
      stop.current();
      if (!d) return;
      held.current = null;
      cancelAnimationFrame(d.frame);
      if (!d.lifted) return;
      const el = d.els[d.from];
      if (list.current) delete list.current.dataset.dragging;
      // The click that ends a drag belongs to the drag: it does not also press what is under it.
      const swallow = (e: MouseEvent) => (e.stopPropagation(), e.preventDefault());
      window.addEventListener('click', swallow, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener('click', swallow, true), 0);
      const moved = drop && d.to !== d.from;
      glide(list.current, () => {
        if (moved) latest.current.onDrop(d.key, d.to);
      });
      if (!moved) latest.current.onCancel?.(d.key);
      // It stays above its neighbours until it has settled into its place.
      window.setTimeout(() => delete el.dataset.lifted, 220);
    },
    [list],
  );

  useEffect(() => () => finish(false), [finish]);

  const onPointerDown = useCallback(
    (e: React.PointerEvent, key: string) => {
      if (held.current || (e.pointerType === 'mouse' && e.button !== 0)) return;
      const root = list.current;
      if (!root) return;
      const els = bars(root);
      const from = els.findIndex((el) => el.dataset.bar === key);
      // What scrolls the list: the screen it is on, or the dialog or sheet it is in.
      const scroller = root.closest<HTMLElement>('.screen, .dialog__body, .sheet__body') ?? (document.scrollingElement as HTMLElement | null);
      if (from < 0 || !scroller) return;
      const d: Held = { key, from, to: from, els, slots: [], shifts: [], extent: 0, startY: e.clientY, y: e.clientY, startScroll: scroller.scrollTop, scroller, lifted: false, frame: 0 };
      held.current = d;

      const lift = () => {
        d.lifted = true;
        d.slots = els.map((el) => {
          const r = el.getBoundingClientRect();
          return { top: r.top + scroller.scrollTop, height: r.height };
        });
        d.extent = d.slots[from].height + gapOf(d.slots);
        // As data, not classes: the page writes the classes and would wipe these when it draws again.
        root.dataset.dragging = '';
        els[from].dataset.lifted = '';
        latest.current.onPickUp?.(key);
        const tick = () => {
          const view = scroller.getBoundingClientRect();
          const speed = autoScrollSpeed(d.y, Math.max(view.top, latest.current.viewTop?.() ?? view.top), view.bottom);
          if (speed) {
            const was = scroller.scrollTop;
            scroller.scrollTop = was + speed;
            if (scroller.scrollTop !== was) place();
          }
          d.frame = requestAnimationFrame(tick);
        };
        d.frame = requestAnimationFrame(tick);
      };

      const move = (ev: PointerEvent) => {
        d.y = ev.clientY;
        if (!d.lifted) {
          if (Math.abs(d.y - d.startY) < SLOP) return;
          lift();
        }
        ev.preventDefault();
        place();
      };
      const up = () => finish(true);
      const cancel = () => finish(false);
      const key_ = (ev: KeyboardEvent) => {
        if (ev.key !== 'Escape') return;
        ev.stopPropagation();
        ev.preventDefault();
        finish(false);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', cancel);
      window.addEventListener('blur', cancel);
      window.addEventListener('keydown', key_, true);
      stop.current = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', cancel);
        window.removeEventListener('blur', cancel);
        window.removeEventListener('keydown', key_, true);
        stop.current = () => undefined;
      };
    },
    [finish, list, place],
  );

  return { onPointerDown };
}
