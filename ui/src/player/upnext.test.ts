import { describe, expect, it } from 'vitest';
import { endingStart } from './skips';
import { atEndOfFile, cardEyebrow, cardPhase, countdownLength, countdownTick, countsDown, creditsPlayOut, mayMoveOnByItself, type CardPhase, type NextSettings } from './upnext';

const countdown: NextSettings = { autoPlayNext: true, nextCountdownSec: 10, nextWaitForEnd: false };
const waitForEnd: NextSettings = { ...countdown, nextWaitForEnd: true };
const offerOnly: NextSettings = { ...countdown, autoPlayNext: false };
const free = { manual: false, sleepHolds: false };

/**
 * An episode of 1,500 s played from `from` a second at a time, as the player's two timers
 * would see it. Returns when the card showed and when (if ever) the countdown started the next
 * episode, both as positions in the video.
 */
function watch(s: NextSettings, opts: { from: number; at: number; dur?: number; pausedBetween?: [number, number]; sleepHolds?: boolean }) {
  const dur = opts.dur ?? 1500;
  let phase: CardPhase = 'hidden';
  let left = countdownLength(s.nextCountdownSec);
  let shownAt: number | null = null;
  let startedAt: number | null = null;
  for (let pos = opts.from; pos <= dur && startedAt === null; pos++) {
    const eof = pos >= dur;
    const pause = !!opts.pausedBetween && pos >= opts.pausedBetween[0] && pos < opts.pausedBetween[1];
    const before = phase;
    phase = cardPhase(phase, { pos, dur, loading: false, eof, at: opts.at }, s.autoPlayNext);
    if (before === 'hidden' && phase === 'shown') {
      shownAt = pos;
      left = countdownLength(s.nextCountdownSec);
      continue;
    }
    if (phase === 'shown' && countsDown(s, { manual: false, sleepHolds: !!opts.sleepHolds })) {
      left = countdownTick(left, { pause, eof });
      if (left <= 0) startedAt = pos;
    }
  }
  return { shownAt, startedAt, left };
}

describe('up next, counting down at the credits', () => {
  it('shows the card where the credits start and starts the next episode when the count runs out', () => {
    const at = endingStart([{ kind: 'credits', start: 1400, end: null, source: 'chapters' }], 1500, 35);
    expect(at).toBe(1400);
    expect(watch(countdown, { from: 1300, at })).toMatchObject({ shownAt: 1400, startedAt: 1410 });
    expect(watch({ ...countdown, nextCountdownSec: 5 }, { from: 1300, at })).toMatchObject({ shownAt: 1400, startedAt: 1405 });
    expect(watch({ ...countdown, nextCountdownSec: 30 }, { from: 1300, at })).toMatchObject({ shownAt: 1400, startedAt: 1430 });
  });

  it('uses the lead time when no credits are marked', () => {
    const at = endingStart([], 1500, 35);
    expect(at).toBe(1465);
    expect(watch({ ...countdown, nextCountdownSec: 15 }, { from: 1400, at })).toMatchObject({ shownAt: 1465, startedAt: 1480 });
  });

  it('holds the count while the video is paused', () => {
    expect(watch(countdown, { from: 1390, at: 1400, pausedBetween: [1403, 1420] })).toMatchObject({ shownAt: 1400, startedAt: 1427 });
  });

  it('keeps a saved countdown within sensible bounds', () => {
    expect([5, 10, 15, 30].map(countdownLength)).toEqual([5, 10, 15, 30]);
    expect(countdownLength(8)).toBe(8);
    expect(countdownLength(0)).toBe(3);
    expect(countdownLength(999)).toBe(60);
    expect(countdownLength(Number.NaN)).toBe(10);
  });
});

describe('up next, waiting for the episode to end', () => {
  it('shows the card at the credits as before, and never starts the next episode from it', () => {
    const run = watch(waitForEnd, { from: 1300, at: 1400 });
    expect(run).toMatchObject({ shownAt: 1400, startedAt: null });
    // The count has not moved: there is none in this mode.
    expect(run.left).toBe(10);
    expect(countsDown(waitForEnd, free)).toBe(false);
    expect(cardEyebrow(waitForEnd, { manual: false, left: 10 })).toBe('Next episode, when this one ends');
  });

  it('starts the next episode only when the file reaches its end', () => {
    const end = { reachedEnd: true, sleepStops: false, hasNext: true, suggestions: false };
    expect(atEndOfFile({ ...end, autoPlayNext: true })).toBe('next');
    // With auto-play off the card offers it in either mode.
    expect(atEndOfFile({ ...end, autoPlayNext: false })).toBe('offer-next');
  });
});

describe('the next-episode card', () => {
  it('only offers when auto-play is off, when starting came to nothing, or while a sleep timer waits', () => {
    expect(countsDown(countdown, free)).toBe(true);
    expect(countsDown(offerOnly, free)).toBe(false);
    expect(countsDown(countdown, { manual: true, sleepHolds: false })).toBe(false);
    expect(countsDown(countdown, { manual: false, sleepHolds: true })).toBe(false);
    expect(watch(countdown, { from: 1390, at: 1400, sleepHolds: true }).startedAt).toBeNull();
    expect(cardEyebrow(countdown, { manual: false, left: 7 })).toBe('Next episode in 7');
    expect(cardEyebrow(countdown, { manual: false, left: -1 })).toBe('Next episode in 0');
    expect(cardEyebrow(offerOnly, { manual: false, left: 7 })).toBe('Next episode');
    expect(cardEyebrow(countdown, { manual: true, left: 7 })).toBe('Next episode');
  });

  it('goes away when the person seeks back out of the ending, and starts over next time', () => {
    const t = { dur: 1500, loading: false, eof: false, at: 1400 };
    expect(cardPhase('shown', { ...t, pos: 1396 }, true)).toBe('shown');
    expect(cardPhase('shown', { ...t, pos: 1394 }, true)).toBe('hidden');
    expect(cardPhase('dismissed', { ...t, pos: 1000 }, true)).toBe('hidden');
    expect(cardPhase('hidden', { ...t, pos: 1400 }, true)).toBe('shown');
  });

  it('stays away once dismissed, except at the very end when nothing else would move on', () => {
    const t = { dur: 1500, loading: false, at: 1400 };
    expect(cardPhase('dismissed', { ...t, pos: 1450, eof: false }, false)).toBe('dismissed');
    expect(cardPhase('dismissed', { ...t, pos: 1500, eof: true }, true)).toBe('dismissed');
    expect(cardPhase('dismissed', { ...t, pos: 1500, eof: true }, false)).toBe('shown');
  });

  it('does nothing while the length is unknown or a file is loading', () => {
    expect(cardPhase('hidden', { pos: 50, dur: 0, loading: false, eof: false, at: -35 }, true)).toBe('hidden');
    expect(cardPhase('hidden', { pos: 1450, dur: 1500, loading: true, eof: false, at: 1400 }, true)).toBe('hidden');
  });
});

describe('credits set to skip by themselves', () => {
  const none = { scene: false, scenePending: false, hasNext: false, waitForEnd: false, sleepHolds: false };

  it('are skipped as before when nothing speaks against it', () => {
    expect(creditsPlayOut(none)).toBe(false);
    expect(creditsPlayOut({ ...none, hasNext: true })).toBe(false);
    // "Wait for the end" and a sleep timer are about the next episode: a film's credits are still skipped.
    expect(creditsPlayOut({ ...none, waitForEnd: true })).toBe(false);
    expect(creditsPlayOut({ ...none, sleepHolds: true })).toBe(false);
  });

  it('play out over a scene during or after them, and while nobody knows yet', () => {
    expect(creditsPlayOut({ ...none, scene: true })).toBe(true);
    expect(creditsPlayOut({ ...none, scenePending: true })).toBe(true);
  });

  it('play out on an episode when the next one waits for this one to end', () => {
    expect(creditsPlayOut({ ...none, hasNext: true, waitForEnd: true })).toBe(true);
    expect(creditsPlayOut({ ...none, hasNext: true, sleepHolds: true })).toBe(true);
  });
});

describe('the end of the file', () => {
  const end = { reachedEnd: true, sleepStops: false, hasNext: false, autoPlayNext: true, suggestions: false };

  it('is a broken stream when the data ran out short of the length, whatever else is set', () => {
    expect(atEndOfFile({ ...end, reachedEnd: false, hasNext: true, sleepStops: true, suggestions: true })).toBe('broke');
  });

  it('stops for a sleep timer before anything can start by itself', () => {
    expect(atEndOfFile({ ...end, sleepStops: true, hasNext: true })).toBe('sleep');
    expect(atEndOfFile({ ...end, sleepStops: true, suggestions: true })).toBe('sleep');
  });

  it('offers suggestions only when nothing else is queued', () => {
    expect(atEndOfFile({ ...end, suggestions: true })).toBe('suggest');
    expect(atEndOfFile({ ...end, suggestions: true, hasNext: true })).toBe('next');
    expect(atEndOfFile({ ...end, suggestions: true, hasNext: true, autoPlayNext: false })).toBe('offer-next');
  });

  it('goes back to the page when there is nothing to offer', () => {
    expect(atEndOfFile(end)).toBe('leave');
  });
});

describe('moving on by itself', () => {
  it('is allowed from a video watched to its ending, its credits or its end', () => {
    expect(mayMoveOnByItself(1430, 1500)).toBe(true);
    expect(mayMoveOnByItself(1500, 1500)).toBe(true);
    expect(mayMoveOnByItself(2580, 2700)).toBe(true);
  });

  it('never carries over into the episode that has just started', () => {
    // Asked for, not loaded: the player reads no length yet.
    expect(mayMoveOnByItself(0, 0)).toBe(false);
    // Resumed part-way: the start position is known before the length.
    expect(mayMoveOnByItself(612, 0)).toBe(false);
    // Loaded and playing its first minutes.
    expect(mayMoveOnByItself(4, 1500)).toBe(false);
    expect(mayMoveOnByItself(300, 1500)).toBe(false);
  });
});
