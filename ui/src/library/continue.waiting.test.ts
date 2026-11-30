import { describe, expect, it } from 'vitest';
import type { ProgressEntry, WatchedEntry } from '../state/history';
import { CONTINUE_ALL, continueCount, deriveContinue, waitingEpisodes, withWaiting, type EpisodeRef } from './continue';

const DAY = 24 * 3600 * 1000;
const NOW = new Date(2026, 10, 30, 20).getTime();
const iso = (at: number) => new Date(at).toISOString();
const ep = (season: number, episode: number, released: string | undefined, extra: Partial<EpisodeRef> = {}): EpisodeRef => ({ id: `tt1:${season}:${episode}`, season, episode, released, ...extra });
const watched = (metaId: string, season: number, episode: number, at: number): WatchedEntry => ({ key: `${metaId}:${season}:${episode}`, metaId, type: 'series', season, episode, at });
const marks = (...list: WatchedEntry[]) => Object.fromEntries(list.map((w) => [w.key, w]));
const MONTH = 30 * DAY;

describe('cards that wait for an episode', () => {
  const guide = [ep(1, 1, '2026-11-01'), ep(1, 2, '2026-11-08'), ep(1, 3, iso(NOW + 3 * DAY), { title: 'Three', thumbnail: 'still.jpg' }), ep(1, 4, iso(NOW + 10 * DAY))];
  const input = { progress: {}, dismissed: {}, episodes: new Map([['tt1', guide]]), now: NOW, withinMs: MONTH };

  it('are there for a show the viewer is up to date with, and say when the next one airs', () => {
    const w = marks(watched('tt1', 1, 1, 100), watched('tt1', 1, 2, 200));
    // Continue Watching has no card for it: there is nothing to play.
    expect(deriveContinue({ ...input, watched: w }).items).toEqual([]);
    const waiting = waitingEpisodes({ ...input, watched: w });
    expect(waiting).toEqual([expect.objectContaining({ kind: 'next', metaId: 'tt1', type: 'series', season: 1, episode: 3, episodeTitle: 'Three', still: 'still.jpg', at: 200, airsAt: NOW + 3 * DAY })]);
  });

  it('are not there while an aired episode is still to be watched: that one has its card', () => {
    const w = marks(watched('tt1', 1, 1, 100));
    expect(waitingEpisodes({ ...input, watched: w })).toEqual([]);
    expect(deriveContinue({ ...input, watched: w }).items.map((i) => [i.season, i.episode, i.airsAt])).toEqual([[1, 2, undefined]]);
  });

  it('are not there for a show on a long break, a finished one, or one with no date for what comes next', () => {
    const w = marks(watched('tt1', 1, 1, 100), watched('tt1', 1, 2, 200));
    const back = (released: string | undefined) => waitingEpisodes({ ...input, watched: w, episodes: new Map([['tt1', [ep(1, 1, '2026-11-01'), ep(1, 2, '2026-11-08'), ep(2, 1, released)]]]) });
    expect(back(iso(NOW + 29 * DAY))).toHaveLength(1);
    expect(back(iso(NOW + 31 * DAY))).toEqual([]);
    expect(back(undefined)).toEqual([]);
    expect(waitingEpisodes({ ...input, watched: w, episodes: new Map([['tt1', guide.slice(0, 2)]]) })).toEqual([]);
    // The episode list did not load: nothing is made up.
    expect(waitingEpisodes({ ...input, watched: w, episodes: new Map([['tt1', null]]) })).toEqual([]);
    expect(waitingEpisodes({ ...input, watched: w, episodes: new Map() })).toEqual([]);
  });

  it('stay away for a show removed from the row, or dropped, since it was last watched', () => {
    const w = marks(watched('tt1', 1, 1, 100), watched('tt1', 1, 2, 200));
    expect(waitingEpisodes({ ...input, watched: w, dismissed: { tt1: 300 } })).toEqual([]);
    // Removed before the last episode was watched: watching it brought the show back.
    expect(waitingEpisodes({ ...input, watched: w, dismissed: { tt1: 150 } })).toHaveLength(1);
  });

  it('give way to a resume point that is newer than the last finished episode', () => {
    const w = marks(watched('tt1', 1, 1, 100), watched('tt1', 1, 2, 200));
    const resume: ProgressEntry = { key: 'tt1:1:1', metaId: 'tt1', type: 'series', season: 1, episode: 1, positionS: 300, durationS: 2700, updatedAt: 250 };
    expect(waitingEpisodes({ ...input, watched: w, progress: { 'tt1:1:1': resume } })).toEqual([]);
    expect(waitingEpisodes({ ...input, watched: w, progress: { 'tt1:1:1': { ...resume, updatedAt: 150 } } })).toHaveLength(1);
  });

  it('stop waiting the moment the episode airs', () => {
    const w = marks(watched('tt1', 1, 1, 100), watched('tt1', 1, 2, 200));
    const later = NOW + 3 * DAY + 1000;
    expect(waitingEpisodes({ ...input, watched: w, now: later }).filter((i) => i.episode === 3)).toEqual([]);
    expect(deriveContinue({ ...input, watched: w, now: later }).items.map((i) => i.episode)).toEqual([3]);
  });
});

describe('Continue Watching with the waiting cards put in', () => {
  const card = (metaId: string, at: number, airsAt?: number) => ({ kind: 'next' as const, key: `${metaId}:1:1`, metaId, type: 'series' as const, at, airsAt });

  it('keeps everything in order of last activity', () => {
    const out = withWaiting([card('a', 300), card('b', 100)], [card('c', 200, 9), card('d', 50, 9)]);
    expect(out.map((i) => i.metaId)).toEqual(['a', 'c', 'b', 'd']);
  });

  it('never gives a title two cards, and is the list itself when nothing waits', () => {
    const items = [card('a', 300)];
    expect(withWaiting(items, [])).toBe(items);
    expect(withWaiting(items, [card('a', 300, 9)]).map((i) => i.airsAt)).toEqual([undefined]);
  });
});

describe('how many Continue Watching shows on Home', () => {
  it('is the number chosen, and for "all" as many as Home draws', () => {
    expect(continueCount(10)).toBe(10);
    expect(continueCount(20)).toBe(20);
    expect(continueCount(30)).toBe(30);
    expect(continueCount(0)).toBe(CONTINUE_ALL);
  });

  it('cuts the row there, newest first', () => {
    const progress = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`tt${i}`, { key: `tt${i}`, metaId: `tt${i}`, type: 'movie' as const, positionS: 600, durationS: 6000, updatedAt: i }]));
    const items = deriveContinue({ progress, watched: {}, dismissed: {}, episodes: new Map(), now: NOW }).items;
    expect(items).toHaveLength(25);
    expect(items.slice(0, continueCount(10)).map((i) => i.metaId)).toEqual(Array.from({ length: 10 }, (_, i) => `tt${24 - i}`));
    expect(items.slice(0, continueCount(0))).toHaveLength(25);
  });
});
