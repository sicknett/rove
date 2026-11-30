// What Settings → Appearance changes about cards and previews: how long a poster waits before it
// opens, whether a trailer starts with sound, and the badge on a Continue Watching card.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/native', () => ({
  docs: { read: async () => null, write: async () => undefined, remove: async () => undefined },
  secrets: { read: async () => null, write: async () => undefined, remove: async () => undefined },
  debouncedWriter: () => ({ save: () => undefined, flush: async () => undefined }),
}));

const listeners = new Map<string, (e: { clientX: number }) => void>();
vi.stubGlobal('window', {
  setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
  clearTimeout: (t: number) => clearTimeout(t),
  matchMedia: () => ({ matches: false }),
  addEventListener: (type: string, fn: (e: { clientX: number }) => void) => void listeners.set(type, fn),
  removeEventListener: (type: string) => void listeners.delete(type),
});

const { armPreview, disarmPreview, DWELL_CHOICES, DWELL_MS, dwellMs } = await import('./preview');
const { forgetTrailerSound, rememberTrailerSound, soundAtStart, trailerStartsWithSound } = await import('./trailerSound');
const { airsLabel, episodeStatus, leftLabel, leftTitle } = await import('./episodesLeft');
const { DEFAULT_SETTINGS, useSettings } = await import('../state/settings');
type EpisodeRef = import('../library/episodes').EpisodeRef;

type Appearance = typeof DEFAULT_SETTINGS.appearance;
const appearance = (patch: Partial<Appearance>) => useSettings.setState({ settings: { ...DEFAULT_SETTINGS, appearance: { ...DEFAULT_SETTINGS.appearance, ...patch } } });

function poster() {
  const p = { hovered: true, x: 100, y: 200, isConnected: true, matches: () => p.hovered, getBoundingClientRect: () => ({ left: p.x, top: p.y }) };
  return p;
}
const asElement = (p: ReturnType<typeof poster>) => p as unknown as HTMLElement;

beforeEach(() => {
  vi.useFakeTimers();
  useSettings.setState({ settings: structuredClone(DEFAULT_SETTINGS) });
  forgetTrailerSound();
});
afterEach(() => {
  disarmPreview();
  vi.useRealTimers();
});

describe('how long a poster waits before it opens', () => {
  it('is half a second unless Settings says longer, and only one of the waits offered', () => {
    expect(dwellMs()).toBe(DWELL_MS);
    expect(DWELL_CHOICES).toEqual([0.5, 1, 2, 3]);
    for (const s of DWELL_CHOICES) {
      appearance({ previewDelay: s });
      expect(dwellMs()).toBe(s * 1000);
    }
    // A value saved by hand that is none of them: the shortest, not a preview that never opens.
    appearance({ previewDelay: 60 as never });
    expect(dwellMs()).toBe(DWELL_MS);
  });

  it('opens after the wait chosen, and not a moment before', () => {
    for (const s of DWELL_CHOICES) {
      appearance({ previewDelay: s });
      const open = vi.fn();
      armPreview(asElement(poster()), 150, open);
      vi.advanceTimersByTime(s * 1000 - 1);
      expect(open, `${s} s`).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(open, `${s} s`).toHaveBeenCalledTimes(1);
      disarmPreview();
    }
  });

  it('still wants the poster at rest at the end of a long wait: one that moved in the last quarter second waits on', () => {
    appearance({ previewDelay: 2 });
    const open = vi.fn();
    const warm = vi.fn();
    const p = poster();
    armPreview(asElement(p), 150, open, warm);
    // The picture is asked for at the first look, a quarter of a second before the card can open.
    vi.advanceTimersByTime(1749);
    expect(warm).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(warm).toHaveBeenCalledTimes(1);
    // The row scrolls under the pointer just then.
    p.x += 40;
    vi.advanceTimersByTime(250);
    expect(open).not.toHaveBeenCalled();
    vi.advanceTimersByTime(250);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('opens nothing for a pointer that left during the wait', () => {
    appearance({ previewDelay: 3 });
    const open = vi.fn();
    armPreview(asElement(poster()), 150, open);
    vi.advanceTimersByTime(2900);
    disarmPreview();
    vi.advanceTimersByTime(5000);
    expect(open).not.toHaveBeenCalled();
  });
});

describe('whether a trailer starts with sound', () => {
  it('starts muted unless Settings says otherwise', () => {
    expect(DEFAULT_SETTINGS.appearance.trailersMuted).toBe(true);
    expect(trailerStartsWithSound()).toBe(false);
    appearance({ trailersMuted: false });
    expect(trailerStartsWithSound()).toBe(true);
  });

  it('keeps the speaker button’s choice for the trailers that follow, either way', () => {
    rememberTrailerSound(true);
    expect(trailerStartsWithSound()).toBe(true);
    rememberTrailerSound(false);
    expect(trailerStartsWithSound()).toBe(false);
    appearance({ trailersMuted: false });
    forgetTrailerSound();
    rememberTrailerSound(false);
    expect(trailerStartsWithSound()).toBe(false);
  });

  it('goes back to the setting when the setting is changed, and when ROVE starts again', () => {
    rememberTrailerSound(true);
    // With the setting as it was when the button was pressed, the button's choice stands.
    appearance({ trailersMuted: true });
    expect(trailerStartsWithSound()).toBe(true);
    // With the setting changed, the setting speaks: a choice made under the other one is not carried over.
    appearance({ trailersMuted: false });
    expect(trailerStartsWithSound()).toBe(true);
    rememberTrailerSound(false);
    appearance({ trailersMuted: true });
    expect(trailerStartsWithSound()).toBe(false);
    forgetTrailerSound();
    expect(trailerStartsWithSound()).toBe(false);
    // The rule itself: the button's choice counts only under the setting it was made under.
    expect(soundAtStart(true, null)).toBe(false);
    expect(soundAtStart(false, null)).toBe(true);
    expect(soundAtStart(true, { sound: true, whileMuted: true })).toBe(true);
    expect(soundAtStart(true, { sound: true, whileMuted: false })).toBe(false);
    expect(soundAtStart(false, { sound: false, whileMuted: true })).toBe(true);
  });
});

describe('episodes left on a Continue Watching card', () => {
  const NOW = new Date(2026, 10, 30, 12).getTime();
  const day = (offset: number) => {
    const d = new Date(NOW + offset * 86400000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const ep = (season: number, episode: number, released: string | undefined, extra: Partial<EpisodeRef> = {}): EpisodeRef => ({ id: `tt1:${season}:${episode}`, season, episode, released, ...extra });
  /** Two seasons of four; the second is airing: its third episode is next week's, its fourth has no date yet beyond that. */
  const guide: EpisodeRef[] = [
    ep(0, 1, day(-300)),
    ep(1, 1, day(-400)),
    ep(1, 2, day(-393)),
    ep(1, 3, day(-386)),
    ep(1, 4, day(-379)),
    ep(1, 101, day(-370), { extra: true, title: 'Behind the scenes' }),
    ep(2, 1, day(-14)),
    ep(2, 2, day(-7)),
    ep(2, 3, day(7)),
    ep(2, 4, day(14)),
  ];
  const marked = (...codes: string[]) => (s: number, e: number) => codes.includes(`${s}:${e}`);

  it('counts the aired episodes from the card’s own on, and no special or extra', () => {
    // On S1 E2 with nothing after it watched: E2, E3, E4 of the first season and the two of the second that are out.
    expect(episodeStatus(guide, { season: 1, episode: 2 }, marked('1:1'), NOW)).toEqual({ left: 5 });
    // On the newest episode that is out: one left.
    expect(episodeStatus(guide, { season: 2, episode: 2 }, marked('1:1', '1:2', '1:3', '1:4', '2:1'), NOW)).toEqual({ left: 1 });
  });

  it('does not count what comes before the card’s episode, nor a later one already watched', () => {
    // Started with season 2: the first season is not "left".
    expect(episodeStatus(guide, { season: 2, episode: 1 }, marked(), NOW)).toEqual({ left: 2 });
    // S1 E4 was watched out of order.
    expect(episodeStatus(guide, { season: 1, episode: 2 }, marked('1:1', '1:4'), NOW)).toEqual({ left: 4 });
  });

  it('counts every aired episode from here on while a show is being watched again', () => {
    // The card's own episode carries a mark from the first time round: the marks after it are from then too.
    const first = marked('1:1', '1:2', '1:3', '1:4', '2:1', '2:2');
    expect(episodeStatus(guide, { season: 1, episode: 3 }, first, NOW)).toEqual({ left: 4 });
  });

  it('says when the episode airs for a card that waits for one, and counts nothing', () => {
    const s = episodeStatus(guide, { season: 2, episode: 3 }, marked('2:1', '2:2'), NOW)!;
    expect(s.left).toBe(0);
    expect(new Date(s.airsAt!).getDate()).toBe(new Date(NOW + 7 * 86400000).getDate());
  });

  it('counts an episode with no air date as aired, as "what comes next" does', () => {
    const undated = [ep(1, 1, undefined), ep(1, 2, undefined), ep(1, 3, undefined)];
    expect(episodeStatus(undated, { season: 1, episode: 2 }, marked('1:1'), NOW)).toEqual({ left: 2 });
  });

  it('says nothing when it cannot be told', () => {
    const none = marked();
    expect(episodeStatus(undefined, { season: 1, episode: 1 }, none, NOW)).toBeNull();
    expect(episodeStatus([], { season: 1, episode: 1 }, none, NOW)).toBeNull();
    // A film's card, or a show's card that names no episode.
    expect(episodeStatus(guide, {}, none, NOW)).toBeNull();
    // An episode the guide does not have, a special, an extra: none is part of the running order.
    expect(episodeStatus(guide, { season: 3, episode: 1 }, none, NOW)).toBeNull();
    expect(episodeStatus(guide, { season: 0, episode: 1 }, none, NOW)).toBeNull();
    expect(episodeStatus(guide, { season: 1, episode: 101 }, none, NOW)).toBeNull();
  });

  it('words the badge shortly, and in full for a screen reader', () => {
    expect(leftLabel(5)).toBe('5 left');
    expect(leftLabel(1)).toBe('1 left');
    expect(leftTitle(5)).toBe('5 aired episodes left to watch');
    expect(leftTitle(1)).toBe('1 aired episode left to watch');
  });

  it('names the day an episode airs the way a person would', () => {
    const at = (offset: number) => new Date(NOW + offset * 86400000).getTime();
    expect(airsLabel(at(0), NOW, 'en-US')).toBe('Airs today');
    expect(airsLabel(at(1), NOW, 'en-US')).toBe('Airs tomorrow');
    // 30 November 2026 is a Monday: four days on is Friday.
    expect(airsLabel(at(4), NOW, 'en-US')).toBe('Airs Friday');
    expect(airsLabel(at(12), NOW, 'en-US')).toMatch(/^Airs (December 12|12 December)$/);
  });
});
