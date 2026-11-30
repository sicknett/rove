// What the loading screen says while a stream opens, and when it may be on screen at all.
// Every line comes from something that has really happened: the launch being prepared, the
// providers that have answered (session.ts `asking`), and mpv's own events and properties
// (file loaded, first frame, paused for its cache). Nothing here is timed or guessed.

import type { Asking, PlayTarget } from './session';

export type LoadPhase = 'preparing' | 'finding' | 'opening' | 'buffering';

export interface LoadStatus {
  phase: LoadPhase;
  /** One line, true at this moment. */
  text: string;
  /** How far along the line is drawn, 0 to 1. It follows the stages, not a clock. */
  progress: number;
  /** What is loading. */
  target: PlayTarget;
}

export interface LoadInput {
  /** What sources are being found for (session.ts `finding`), if anything. */
  finding: PlayTarget | null;
  asking: Asking | null;
  /** What the player holds. */
  session: { target: PlayTarget } | null;
  player: { loading: boolean; started: boolean; pausedForCache: boolean; cacheBuffering: number; error: string | null };
}

/** "3 of 5 addons answered", naming media servers when some were asked too. */
export function askingLine(a: Asking): string {
  const who = a.servers === 0 ? (a.total === 1 ? 'addon' : 'addons') : a.servers === a.total ? (a.total === 1 ? 'server' : 'servers') : 'addons and servers';
  return `Finding sources · ${a.answered} of ${a.total} ${who} answered`;
}

/**
 * The status of whatever is on its way to the screen, or null when nothing is: something is
 * playing, a source failed (the error panel has the word), or the next video is being found
 * while this one still plays (a card in the player says that, not this screen).
 */
export function loadStatus(i: LoadInput): LoadStatus | null {
  const { finding, session, player } = i;
  if (finding && (!session || finding.videoId === session.target.videoId)) {
    // A launch still fetching the title's details and ids (launch.ts `prepare`).
    if (finding.videoId.startsWith('pending:')) return { phase: 'preparing', text: 'Getting the title’s details', progress: 0.05, target: finding };
    const a = i.asking && i.asking.videoId === finding.videoId && i.asking.total > 0 ? i.asking : null;
    if (!a) return { phase: 'finding', text: 'Finding sources', progress: 0.1, target: finding };
    return { phase: 'finding', text: askingLine(a), progress: 0.1 + 0.4 * Math.min(1, a.answered / a.total), target: finding };
  }
  if (!session || player.error || player.started) return null;
  if (player.loading) return { phase: 'opening', text: 'Opening the stream', progress: 0.6, target: session.target };
  // The file is open and its first frame has not been shown yet.
  if (player.pausedForCache) {
    const pct = Math.max(0, Math.min(100, Math.round(player.cacheBuffering)));
    return { phase: 'buffering', text: `Buffering ${pct}%`, progress: 0.7 + 0.3 * (pct / 100), target: session.target };
  }
  return { phase: 'opening', text: 'Starting playback', progress: 0.9, target: session.target };
}

/** A search or a launch shows after this long, so one answered from memory never flashes by. */
export const FINDING_SHOWS_AFTER_MS = 150;
/** A stream that is opening shows after this long: one that opens at once never shows the screen. */
export const OPENING_SHOWS_AFTER_MS = 600;

// Kept outside the components: the screen is drawn by the full-screen overlay until a stream
// is chosen and by the player from then on, and it has to stay up across that hand-over.
let since: number | null = null;
let shown = false;

/**
 * Whether the loading screen is on screen for this status at `now`. It comes up once loading
 * has gone on for a moment, stays up through every stage after that, and goes the instant
 * there is nothing loading: it is decided from the status alone, so it cannot outlast it.
 */
export function showLoading(status: LoadStatus | null, now: number): boolean {
  if (!status) {
    since = null;
    shown = false;
    return false;
  }
  since ??= now;
  if (!shown && now - since >= showsAfter(status.phase)) shown = true;
  return shown;
}

export function showsAfter(phase: LoadPhase): number {
  return phase === 'preparing' || phase === 'finding' ? FINDING_SHOWS_AFTER_MS : OPENING_SHOWS_AFTER_MS;
}

/** For tests: as if nothing had ever loaded. */
export function resetLoading() {
  since = null;
  shown = false;
}

/** When the loading now going on began, for whoever waits to show it. */
export function loadingSince(): number | null {
  return since;
}
