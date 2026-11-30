import { beforeEach, describe, expect, it } from 'vitest';
import { afterNewVideo, dueByClock, minutesLeft, sleepLabel, stopsAtEnd, useSleep, type SleepTimer } from './sleep';
import { atEndOfFile, countsDown } from './upnext';

const MIN = 60_000;
const sleep = () => useSleep.getState();

beforeEach(() => sleep().reset());

describe('sleep timer: after this episode', () => {
  it('stops when the video ends and lets nothing start by itself before that', () => {
    sleep().set({ kind: 'video' }, 'tt1:1:1');
    expect(stopsAtEnd(sleep().timer)).toBe(true);
    // The next-episode card does not count down into the next episode.
    expect(countsDown({ autoPlayNext: true, nextCountdownSec: 10, nextWaitForEnd: false }, { manual: false, sleepHolds: stopsAtEnd(sleep().timer) })).toBe(false);
    // And the end of the file stops, though an episode is queued and auto-play is on.
    expect(atEndOfFile({ reachedEnd: true, sleepStops: stopsAtEnd(sleep().timer), hasNext: true, autoPlayNext: true, suggestions: true })).toBe('sleep');
    sleep().fire('end');
    expect(sleep()).toMatchObject({ timer: { kind: 'off' }, fired: 'end' });
  });

  it('moves with the person to an episode they start themselves', () => {
    sleep().set({ kind: 'video' }, 'tt1:1:1');
    sleep().playing('tt1:1:2');
    expect(sleep().timer).toEqual({ kind: 'video' });
  });

  it('is not used up by another source of the same video', () => {
    sleep().set({ kind: 'episodes', left: 1 }, 'tt1:1:1');
    sleep().playing('tt1:1:1');
    expect(sleep().timer).toEqual({ kind: 'episodes', left: 1 });
  });
});

describe('sleep timer: after N more episodes', () => {
  it('counts each episode that starts and stops after the last of them', () => {
    sleep().set({ kind: 'episodes', left: 2 }, 'tt1:1:1');
    expect(stopsAtEnd(sleep().timer)).toBe(false);
    expect(atEndOfFile({ reachedEnd: true, sleepStops: stopsAtEnd(sleep().timer), hasNext: true, autoPlayNext: true, suggestions: false })).toBe('next');
    sleep().playing('tt1:1:2');
    expect(sleep().timer).toEqual({ kind: 'episodes', left: 1 });
    expect(stopsAtEnd(sleep().timer)).toBe(false);
    sleep().playing('tt1:1:3');
    // The second of the two more: this is the one to stop after.
    expect(sleep().timer).toEqual({ kind: 'video' });
    expect(atEndOfFile({ reachedEnd: true, sleepStops: stopsAtEnd(sleep().timer), hasNext: true, autoPlayNext: true, suggestions: false })).toBe('sleep');
  });

  it('counts down one at a time as a plain rule', () => {
    expect(afterNewVideo({ kind: 'episodes', left: 3 })).toEqual({ kind: 'episodes', left: 2 });
    expect(afterNewVideo({ kind: 'episodes', left: 1 })).toEqual({ kind: 'video' });
    expect(afterNewVideo({ kind: 'off' })).toEqual({ kind: 'off' });
    const clock: SleepTimer = { kind: 'minutes', until: 5, minutes: 30 };
    expect(afterNewVideo(clock)).toBe(clock);
  });
});

describe('sleep timer: after N minutes', () => {
  const t: SleepTimer = { kind: 'minutes', until: 1_000_000 + 30 * MIN, minutes: 30 };

  it('is due when the time is up, wherever the video is, and not a moment before', () => {
    expect(dueByClock(t, 1_000_000)).toBe(false);
    expect(dueByClock(t, 1_000_000 + 30 * MIN - 1)).toBe(false);
    expect(dueByClock(t, 1_000_000 + 30 * MIN)).toBe(true);
    expect(dueByClock({ kind: 'video' }, Number.MAX_SAFE_INTEGER)).toBe(false);
    expect(dueByClock({ kind: 'off' }, Number.MAX_SAFE_INTEGER)).toBe(false);
  });

  it('runs on through episodes, and does not hold the next episode back', () => {
    sleep().set(t, 'tt1:1:1');
    sleep().playing('tt1:1:2');
    expect(sleep().timer).toEqual(t);
    expect(stopsAtEnd(sleep().timer)).toBe(false);
  });

  it('says how long is left, in whole minutes', () => {
    expect(minutesLeft(t, 1_000_000)).toBe(30);
    expect(minutesLeft(t, 1_000_000 + 1)).toBe(30);
    expect(minutesLeft(t, 1_000_000 + 29 * MIN + 30_000)).toBe(1);
    expect(sleepLabel(t, 1_000_000 + 10 * MIN, true)).toBe('Stops in 20 min');
  });
});

describe('sleep timer: set, shown, cancelled', () => {
  it('names what it will do', () => {
    expect(sleepLabel({ kind: 'off' }, 0, true)).toBe('');
    expect(sleepLabel({ kind: 'video' }, 0, true)).toBe('Stops after this episode');
    expect(sleepLabel({ kind: 'video' }, 0, false)).toBe('Stops when this ends');
    expect(sleepLabel({ kind: 'episodes', left: 1 }, 0, true)).toBe('Stops after the next episode');
    expect(sleepLabel({ kind: 'episodes', left: 3 }, 0, true)).toBe('Stops after 3 more episodes');
  });

  it('cancels cleanly: nothing is due, nothing is held, nothing is left to answer', () => {
    sleep().set({ kind: 'minutes', until: 10, minutes: 15 }, 'tt1');
    sleep().cancel();
    expect(sleep()).toMatchObject({ timer: { kind: 'off' }, fired: null });
    expect(dueByClock(sleep().timer, 1e15)).toBe(false);
    expect(stopsAtEnd(sleep().timer)).toBe(false);
  });

  it('fires once, and the notice is gone when the person answers or another video starts', () => {
    sleep().set({ kind: 'minutes', until: 10, minutes: 15 }, 'tt1');
    sleep().fire('time');
    expect(sleep()).toMatchObject({ timer: { kind: 'off' }, fired: 'time' });
    expect(dueByClock(sleep().timer, 1e15)).toBe(false);
    sleep().clearFired();
    expect(sleep().fired).toBeNull();
    sleep().fire('end');
    sleep().playing('tt2');
    expect(sleep().fired).toBeNull();
  });

  it('is gone when the player closes, and setting a new one replaces the old', () => {
    sleep().set({ kind: 'episodes', left: 2 }, 'tt1:1:1');
    sleep().set({ kind: 'video' }, 'tt1:1:1');
    expect(sleep().timer).toEqual({ kind: 'video' });
    sleep().reset();
    expect(sleep()).toMatchObject({ timer: { kind: 'off' }, fired: null, videoId: null });
  });
});
