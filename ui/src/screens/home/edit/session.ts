// One sitting of editing Home: every change is made at once (Home is saved as it is edited, the
// way the rest of ROVE's settings are), and each one can be taken back, last first, down to how
// Home was when editing began. There is no separate Cancel: undoing everything is the same thing,
// and nothing is lost by leaving, because nothing was waiting to be saved.

import type { Collection, ListRow } from '../../../state/collections';
import type { LayoutSnapshot, RowPref } from '../../../state/homeLayout';

/** What a change did outside the layout, which taking it back has to undo as well. */
export type Aside =
  /** A list or saved search was taken off Home: it goes back where it was. */
  | { kind: 'list-removed'; row: ListRow; index: number }
  /** Rows were added (a catalog, a genre of one): they are taken off again. */
  | { kind: 'lists-added'; ids: string[] }
  /** A collection was made: it is deleted again. */
  | { kind: 'collection-added'; id: string }
  /** A collection was deleted: it is put back, folders and all. */
  | { kind: 'collection-removed'; collection: Collection }
  /** The rows made from history were switched on: they are switched off again. */
  | { kind: 'smart-rows-on' };

export interface EditStep {
  /** What was done, as the Undo button says it: "moved Popular · Movies". */
  label: string;
  /** The layout just before. */
  before: LayoutSnapshot;
  aside?: Aside;
  /**
   * Steps in a run that carry the same value are one step: a row walked up five places with the
   * keyboard goes back in one undo, to where it started.
   */
  run?: string;
}

export interface EditSession {
  /** Home as it was when editing began. */
  entered: LayoutSnapshot;
  /** Oldest first. */
  steps: EditStep[];
}

/** No sitting goes back further than this many changes. */
export const MAX_STEPS = 200;

const copy = (s: LayoutSnapshot): LayoutSnapshot => ({ heroEnabled: s.heroEnabled, items: s.items.map((i) => ({ ...i })) });

/** Editing begins. */
export function enter(now: LayoutSnapshot): EditSession {
  return { entered: copy(now), steps: [] };
}

/** A change was made; `step.before` is the layout it was made to. */
export function change(session: EditSession, step: EditStep): EditSession {
  const last = session.steps[session.steps.length - 1];
  // The run goes on: the step that began it already holds where everything was.
  if (step.run && last?.run === step.run) return session;
  const steps = [...session.steps, { ...step, before: copy(step.before) }];
  return { ...session, steps: steps.slice(-MAX_STEPS) };
}

/** Whatever happens next is a step of its own, even if it looks like more of the last one. */
export function endRun(session: EditSession): EditSession {
  const last = session.steps[session.steps.length - 1];
  if (!last?.run) return session;
  return { ...session, steps: [...session.steps.slice(0, -1), { ...last, run: undefined }] };
}

/** The last change, to take back, and the sitting without it. `step` is null when there is none. */
export function undo(session: EditSession): { session: EditSession; step: EditStep | null } {
  const step = session.steps[session.steps.length - 1] ?? null;
  return step ? { session: { ...session, steps: session.steps.slice(0, -1) }, step } : { session, step };
}

const same = (a: RowPref | undefined, b: RowPref) => !!a && a.enabled === b.enabled && (a.customTitle ?? '') === (b.customTitle ?? '') && !!a.hero === !!b.hero && a.shape === b.shape;

/**
 * What is different from when editing began, for the line Done leaves behind: how many rows
 * moved, were shown or hidden, renamed, added or drawn another way, and whether the banner's rows changed. All zero
 * when Home is as it was, however many changes were made and taken back on the way.
 */
export function difference(session: EditSession, now: LayoutSnapshot): { moved: number; shown: number; hidden: number; renamed: number; added: number; banner: number; styled: number; any: boolean } {
  const before = new Map(session.entered.items.map((i) => [i.key, i]));
  const order = (items: RowPref[]) => [...items].sort((a, b) => a.order - b.order).map((i) => i.key);
  const then = order(session.entered.items);
  const kept = new Set(order(now.items).filter((k) => before.has(k)));
  // Rows that are no longer where they were, relative to the rows that were there both times.
  const a = then.filter((k) => kept.has(k));
  const b = order(now.items).filter((k) => kept.has(k));
  const moved = displaced(a, b);
  let shown = 0;
  let hidden = 0;
  let renamed = 0;
  let added = 0;
  let banner = 0;
  let styled = 0;
  for (const item of now.items) {
    const was = before.get(item.key);
    if (!was) {
      added++;
      continue;
    }
    if (same(was, item)) continue;
    if (was.enabled !== item.enabled) item.enabled ? shown++ : hidden++;
    if ((was.customTitle ?? '') !== (item.customTitle ?? '')) renamed++;
    if (!!was.hero !== !!item.hero) banner++;
    if (was.shape !== item.shape) styled++;
  }
  const any = moved + shown + hidden + renamed + added + banner + styled > 0 || session.entered.heroEnabled !== now.heroEnabled;
  return { moved, shown, hidden, renamed, added, banner, styled, any };
}

/** The fewest rows that have to be picked up to turn order `a` into order `b` (both hold the same keys). */
function displaced(a: string[], b: string[]): number {
  const at = new Map(a.map((k, i) => [k, i]));
  const seq = b.map((k) => at.get(k) ?? -1).filter((n) => n >= 0);
  // The longest run that is already in order stays put; everything else moved.
  const tails: number[] = [];
  for (const n of seq) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tails[mid] < n) lo = mid + 1;
      else hi = mid;
    }
    tails[lo] = n;
  }
  return seq.length - tails.length;
}
