// How one video follows another: when the next-episode card shows, whether it counts down,
// and what happens when the file reaches its end. Kept free of the page and of mpv, so every
// rule here is tested by itself; the player feeds it what it sees and does what it says.

export type CardPhase = 'hidden' | 'shown' | 'dismissed';

export interface NextSettings {
  autoPlayNext: boolean;
  nextCountdownSec: number;
  /** The next episode starts only when this one has run to its end. */
  nextWaitForEnd: boolean;
}

/** The countdown lengths Settings offers. */
export const COUNTDOWNS = [5, 10, 15, 30];

/** A saved countdown as a length the card can use: whole seconds, 3 at the least, 60 at the most. */
export function countdownLength(saved: number): number {
  return Number.isFinite(saved) ? Math.max(3, Math.min(60, Math.round(saved))) : 10;
}

export interface CardTick {
  /** Where the video is, and how long it is. */
  pos: number;
  dur: number;
  loading: boolean;
  eof: boolean;
  /** Where the ending begins (skips.ts `endingStart`). */
  at: number;
}

/**
 * The card's state after looking at the player once.
 * `movesOn`: the next episode will start by itself (auto-play is on and has not come to nothing).
 */
export function cardPhase(phase: CardPhase, t: CardTick, movesOn: boolean): CardPhase {
  if (!(t.dur > 0) || t.loading) return phase;
  if (phase === 'hidden') return t.pos >= t.at ? 'shown' : 'hidden';
  // Seeking back out of the ending takes the card away; next time it starts over.
  if (t.pos < t.at - 5) return 'hidden';
  // At the very end nothing else moves on: if the card only offers, it has to be there.
  if (t.eof && phase === 'dismissed' && !movesOn) return 'shown';
  return phase;
}

/**
 * Whether the card counts down to the next episode. It does not when the person only wants it
 * offered, when the episode is to run to its end first, when starting it has already come to
 * nothing once, or while a sleep timer is waiting for this episode to end.
 */
export function countsDown(s: NextSettings, o: { manual: boolean; sleepHolds: boolean }): boolean {
  return s.autoPlayNext && !s.nextWaitForEnd && !o.manual && !o.sleepHolds;
}

/** The seconds left after one more second. A paused video holds the count, except at its end, where mpv pauses by itself. */
export function countdownTick(left: number, player: { pause: boolean; eof: boolean }): number {
  return player.pause && !player.eof ? left : left - 1;
}

/** The line over the next episode's name. */
export function cardEyebrow(s: NextSettings, o: { manual: boolean; left: number }): string {
  if (!s.autoPlayNext || o.manual) return 'Next episode';
  if (s.nextWaitForEnd) return 'Next episode, when this one ends';
  return `Next episode in ${Math.max(0, o.left)}`;
}

export interface CreditsHold {
  /** A scene is marked during or after this film's credits. */
  scene: boolean;
  /** Whether there is one has been asked and not answered yet. */
  scenePending: boolean;
  /** Another episode follows this one. */
  hasNext: boolean;
  /** "Wait for the episode to end" is on. */
  waitForEnd: boolean;
  /** A sleep timer stops after this video, or has just stopped it. */
  sleepHolds: boolean;
}

/**
 * Whether credits that are set to be skipped automatically are left to play instead: over a
 * scene in or after them (or while nobody knows yet), and on an episode whose skipped credits
 * would start the next one when that is to wait for this one's end. Pressing Skip still skips.
 */
export function creditsPlayOut(i: CreditsHold): boolean {
  return i.scene || i.scenePending || (i.hasNext && (i.waitForEnd || i.sleepHolds));
}

export type EndAction =
  /** The data ran out well short of the length: the stream broke off. */
  | 'broke'
  /** A sleep timer was waiting for this video to end. */
  | 'sleep'
  /** Start the next episode. */
  | 'next'
  /** Leave the next-episode card up: it only offers. */
  | 'offer-next'
  /** Stay on the last frame with things to watch next. */
  | 'suggest'
  /** Back to where the person came from. */
  | 'leave';

export interface EndInput {
  /** The file ended at its end, not short of it (skips.ts `reachedEnd`). */
  reachedEnd: boolean;
  /** A sleep timer says playback stops when this video ends. */
  sleepStops: boolean;
  hasNext: boolean;
  autoPlayNext: boolean;
  /** Suggestions are switched on, there are some (or they are still on their way), and they were not dismissed. */
  suggestions: boolean;
}

/**
 * What follows the end of the file. mpv holds the last frame there, paused, so something has to
 * be chosen. The sleep timer comes before everything else: nothing starts by itself past it.
 */
/**
 * Whether something that moves on by itself (the countdown, the end of the file, credits skipped
 * by the setting) may start the next episode from the video playing now. Only once that video
 * has really been watched into its second half: a trigger left over from the episode before
 * (the countdown that has just run out, an end-of-file report arriving late) must never carry
 * on into the one after, which is what skipped an episode. `pos` and `dur` are the player's
 * settled position for this video (`knownPosition`), which reads no length until it has loaded.
 */
export function mayMoveOnByItself(pos: number, dur: number): boolean {
  return dur > 0 && pos >= dur * 0.5;
}

export function atEndOfFile(i: EndInput): EndAction {
  if (!i.reachedEnd) return 'broke';
  if (i.sleepStops) return 'sleep';
  if (i.hasNext) return i.autoPlayNext ? 'next' : 'offer-next';
  return i.suggestions ? 'suggest' : 'leave';
}
