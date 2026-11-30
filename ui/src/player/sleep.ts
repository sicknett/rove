// The sleep timer: stop when this video ends, after so many more episodes, or after so many
// minutes. It belongs to one sitting in the player and is gone when the player closes. The
// rules are plain functions; the player does what they say (pause, save, leave nothing to start
// by itself).

import { create } from 'zustand';

export type SleepTimer =
  | { kind: 'off' }
  /** Stop when the video now playing reaches its end. */
  | { kind: 'video' }
  /** Play this many more episodes after the one playing, and stop when the last of them ends. */
  | { kind: 'episodes'; left: number }
  /** Stop at this time (ms since 1970), wherever the video is. */
  | { kind: 'minutes'; until: number; minutes: number };

export const SLEEP_MINUTES = [15, 30, 45, 60, 90, 120];
export const SLEEP_EPISODES = [1, 2, 3];

/** Playback stops when the video now playing ends, so nothing may follow it by itself. */
export function stopsAtEnd(t: SleepTimer): boolean {
  return t.kind === 'video';
}

/**
 * The timer after another video has started (the next episode, or one the person picked):
 * one of the episodes it was counting has begun. The last of them is the one to stop after.
 */
export function afterNewVideo(t: SleepTimer): SleepTimer {
  if (t.kind !== 'episodes') return t;
  return t.left <= 1 ? { kind: 'video' } : { kind: 'episodes', left: t.left - 1 };
}

/** Whether a timer set in minutes has run out. */
export function dueByClock(t: SleepTimer, now: number): boolean {
  return t.kind === 'minutes' && now >= t.until;
}

/** Whole minutes left on a timer set in minutes, never less than one while it runs. */
export function minutesLeft(t: SleepTimer, now: number): number {
  return t.kind === 'minutes' ? Math.max(1, Math.ceil((t.until - now) / 60000)) : 0;
}

/** The short line shown while a timer is set. `series`: an episode is playing, not a film. */
export function sleepLabel(t: SleepTimer, now: number, series: boolean): string {
  switch (t.kind) {
    case 'off':
      return '';
    case 'video':
      return series ? 'Stops after this episode' : 'Stops when this ends';
    case 'episodes':
      return t.left === 1 ? 'Stops after the next episode' : `Stops after ${t.left} more episodes`;
    case 'minutes':
      return `Stops in ${minutesLeft(t, now)} min`;
  }
}

/** Why playback was stopped: the minutes ran out, or the video the timer waited for ended. */
export type SleepFired = 'time' | 'end';

interface SleepState {
  timer: SleepTimer;
  /** Set when the timer has stopped playback, until the person answers or moves on. */
  fired: SleepFired | null;
  /** The video the timer last counted, so another source of the same video is not counted as an episode. */
  videoId: string | null;
  set: (timer: SleepTimer, videoId: string | null) => void;
  cancel: () => void;
  /** A video is playing: tells the timer, which counts it when it is another one. */
  playing: (videoId: string) => void;
  /** The timer has done its work: it is off, and `fired` says why playback stopped. */
  fire: (why: SleepFired) => void;
  /** The person answered the notice (or pressed play): nothing is left of the timer. */
  clearFired: () => void;
  /** The player closed. */
  reset: () => void;
}

export const useSleep = create<SleepState>((set, get) => ({
  timer: { kind: 'off' },
  fired: null,
  videoId: null,
  set: (timer, videoId) => set({ timer, fired: null, videoId }),
  cancel: () => set({ timer: { kind: 'off' } }),
  playing: (videoId) => {
    const s = get();
    if (s.videoId === videoId) return;
    // Another video: whatever stopped the last one has been answered by starting this.
    set({ videoId, timer: s.videoId === null ? s.timer : afterNewVideo(s.timer), fired: null });
  },
  fire: (why) => set({ timer: { kind: 'off' }, fired: why }),
  clearFired: () => set({ fired: null }),
  reset: () => set({ timer: { kind: 'off' }, fired: null, videoId: null }),
}));

export const sleepTimerNow = () => useSleep.getState().timer;
