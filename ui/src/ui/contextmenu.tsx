// Right-click menus at the pointer, shared by every card.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import type { MenuItem } from './controls';

interface CtxState {
  open: { x: number; y: number; items: (MenuItem | 'divider')[] } | null;
  show: (x: number, y: number, items: (MenuItem | 'divider')[]) => void;
  close: () => void;
}

export const useContextMenu = create<CtxState>((set) => ({
  open: null,
  show: (x, y, items) => set({ open: { x, y, items } }),
  close: () => set({ open: null }),
}));

export function openContextMenu(e: React.MouseEvent, items: (MenuItem | 'divider')[]) {
  e.preventDefault();
  e.stopPropagation();
  useContextMenu.getState().show(e.clientX, e.clientY, items);
}

/** The window's edge is kept this far from a menu. */
const EDGE = 8;

/**
 * Where a menu of `width` by `height` opened at (`x`, `y`) is drawn in a window of `viewWidth` by
 * `viewHeight`: at the pointer, moved back in from the right and bottom edges when it would cross
 * them, and never past the left or top edge (a menu wider or taller than the window starts there).
 */
export function placeMenu(x: number, y: number, width: number, height: number, viewWidth: number, viewHeight: number): { left: number; top: number } {
  return {
    left: Math.max(EDGE, Math.min(x, viewWidth - width - EDGE)),
    top: Math.max(EDGE, Math.min(y, viewHeight - height - EDGE)),
  };
}

/**
 * The item the keyboard moves to from item `from` of `count` (those that can be chosen; -1 when
 * none of them has the keyboard yet): the next or the one before, going round at the ends, or the
 * first or last. Null for a key that moves nothing, or with nothing to move to.
 */
export function menuStep(key: string, from: number, count: number): number | null {
  if (count <= 0) return null;
  if (key === 'ArrowDown') return from < 0 ? 0 : (from + 1) % count;
  if (key === 'ArrowUp') return from < 0 ? count - 1 : (from - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

export function ContextMenuHost() {
  const open = useContextMenu((s) => s.open);
  const close = useContextMenu((s) => s.close);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    if (!open || !ref.current) return setPos(null);
    // Its laid-out size, not its box on screen: it is drawn a little smaller while it pops in.
    setPos(placeMenu(open.x, open.y, ref.current.offsetWidth, ref.current.offsetHeight, window.innerWidth, window.innerHeight));
  }, [open]);

  // The menu takes the keyboard once it is placed (it cannot while it is still hidden): the first
  // item that can be chosen (the first may be switched off: "Move up" on the top row), else the
  // menu itself, so the arrow keys always reach it.
  const taken = useRef(false);
  useEffect(() => {
    if (!open || !pos || taken.current) return;
    taken.current = true;
    (ref.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? ref.current)?.focus();
  }, [open, pos]);

  useEffect(() => {
    if (!open) return;
    taken.current = false;
    const menu = ref.current;
    // What had the keyboard before the menu took it gets it back when the menu goes, unless the
    // user has put it somewhere else meanwhile (a click outside, a choice that opened a dialog).
    const before = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', close);
    window.addEventListener('wheel', close, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('wheel', close);
      const now = document.activeElement;
      if (before?.isConnected && (!now || now === document.body || !!menu?.contains(now))) before.focus({ preventScroll: true });
    };
  }, [open, close]);

  if (!open) return null;
  return createPortal(
    <div
      ref={ref}
      className="popover popover--menu popover--context"
      role="menu"
      tabIndex={-1}
      style={{ left: pos?.left ?? open.x, top: pos?.top ?? open.y, visibility: pos ? 'visible' : 'hidden', outline: 'none' }}
      onKeyDown={(e) => {
        // Tab leaves a menu: it closes, and the keyboard goes back to where it was.
        if (e.key === 'Tab') {
          e.preventDefault();
          return close();
        }
        const items = [...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? [])];
        const to = menuStep(e.key, items.indexOf(document.activeElement as HTMLElement), items.length);
        if (to === null) return;
        e.preventDefault();
        items[to]?.focus();
      }}
    >
      {open.items.map((it, i) =>
        it === 'divider' ? (
          <div key={i} className="popover__divider" />
        ) : (
          <button
            key={i}
            role="menuitem"
            disabled={it.disabled}
            className={`popover__item ${it.danger ? 'is-danger' : ''}`}
            onClick={() => {
              close();
              it.onSelect();
            }}
          >
            <span className="popover__icon">{it.icon}</span>
            <span className="popover__text">{it.label}</span>
          </button>
        ),
      )}
    </div>,
    document.body,
  );
}
