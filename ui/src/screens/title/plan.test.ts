import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The button's words are tested together with the rule that picks its episode (player/launch.ts
// `pickEpisode` and `resumePoint`), exactly as the title page puts the two together. Only what
// would reach outside the page is stood in for.
vi.mock('../../lib/native', () => ({
  NetworkError: class extends Error {},
  nativeFetch: vi.fn(async () => {
    throw new Error('no network in tests');
  }),
  docs: { read: vi.fn(async () => null), write: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) },
  secrets: { read: vi.fn(async () => null), write: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) },
  debouncedWriter: () => ({ save: () => undefined, flush: async () => undefined }),
}));
vi.mock('../../bridge', () => ({ inShell: false, send: vi.fn(), subscribe: () => () => undefined, mpv: { command: vi.fn(), set: vi.fn() }, appWindow: { fullscreen: vi.fn() } }));
vi.mock('../../ui/toast', () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }));
vi.mock('../../servers', () => ({ serversFor: () => [] }));
vi.stubGlobal('window', globalThis);

const { useHistory } = await import('../../state/history');
const { pickEpisode, resumePoint } = await import('../../player/launch');
const { episodeGuide } = await import('../../data/hooks');
const P = await import('./plan');
type Meta = import('../../addons/types').Meta;
type ProgressEntry = import('../../state/history').ProgressEntry;
type WatchedEntry = import('../../state/history').WatchedEntry;

const ID = 'tt0000001';
const DAY = 24 * 3600 * 1000;
const NOW = new Date(2026, 10, 30, 20, 0, 0).getTime();
const day = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const video = (season: number, episode: number, name: string, released: string) => ({ id: `${ID}:${season}:${episode}`, season, episode, name, released: `${released}T00:00:00.000Z` });

/** Two seasons, the last episode of the second still to air, and a special. */
const SHOW: Meta = {
  id: ID,
  type: 'series',
  name: 'The Show',
  videos: [
    video(1, 1, 'Pilot', '2025-01-01'),
    video(1, 2, 'Second', '2025-01-08'),
    video(1, 3, 'Finale', '2025-01-15'),
    video(2, 1, 'Return', '2026-11-01'),
    video(2, 2, 'Middle', '2026-11-08'),
    video(2, 3, 'Still to air', '2026-12-12'),
    video(0, 1, 'A special', '2025-06-01'),
  ],
} as Meta;
const FINISHED: Meta = { ...SHOW, videos: SHOW.videos!.filter((v) => !(v.season === 2 && v.episode === 3)) } as Meta;
const NOT_BEGUN: Meta = { id: ID, type: 'series', name: 'Next year', videos: [video(1, 1, 'First', '2027-03-01'), video(1, 2, 'Second', '2027-03-08')] } as Meta;

const mark = (season: number, episode: number, at: number, plays?: number): WatchedEntry => ({ key: `${ID}:${season}:${episode}`, metaId: ID, type: 'series', season, episode, at, plays });
const position = (season: number, episode: number, positionS: number, durationS: number, updatedAt: number, extra: Partial<ProgressEntry> = {}): ProgressEntry => ({
  key: `${ID}:${season}:${episode}`,
  metaId: ID,
  type: 'series',
  season,
  episode,
  positionS,
  durationS,
  updatedAt,
  ...extra,
});

function history(watched: WatchedEntry[], progress: ProgressEntry[] = []) {
  useHistory.setState({ watched: Object.fromEntries(watched.map((w) => [w.key, w])), progress: Object.fromEntries(progress.map((p) => [p.key, p])) });
}

/** The plan as the title page works it out. */
function planFor(meta: Meta, opts: { resumes?: boolean; hideTitles?: boolean } = {}) {
  const h = useHistory.getState();
  return P.seriesPlan({
    main: episodeGuide(meta).main,
    pick: pickEpisode(meta, ID),
    resumeOf: (ep) => (opts.resumes === false ? null : resumePoint(h.progress, ID, ep.season, ep.episode)),
    watched: Object.values(h.watched).filter((w) => w.metaId === ID && w.type === 'series'),
    now: Date.now(),
    hideTitles: opts.hideTitles,
    dateText: day,
  });
}

const code = (p: ReturnType<typeof planFor>) => (p.ep ? `S${p.ep.season} E${p.ep.episode}` : undefined);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  history([]);
});
afterEach(() => vi.useRealTimers());

describe('a show’s main button', () => {
  it('unwatched: plays the first episode and names it', () => {
    const p = planFor(SHOW);
    expect(p).toMatchObject({ kind: 'play', label: 'Play S1 E1', detail: 'Pilot', fromStart: false, spoken: 'Play S1 E1 · Pilot' });
    expect(p.progress).toBeUndefined();
    expect(p.note).toBeUndefined();
    expect(code(p)).toBe('S1 E1');
  });

  it('in progress: resumes that episode and says what is left', () => {
    history([mark(1, 1, NOW - 3 * DAY)], [position(1, 2, 1080, 1800, NOW - DAY)]);
    const p = planFor(SHOW);
    expect(p).toMatchObject({ kind: 'resume', label: 'Resume S1 E2', detail: '12 min left', fromStart: false, spoken: 'Resume S1 E2 · 12 min left' });
    expect(p.progress).toBeCloseTo(0.6);
    expect(code(p)).toBe('S1 E2');
  });

  it('next episode: after the one finished last', () => {
    history([mark(1, 1, NOW - 3 * DAY), mark(1, 2, NOW - 2 * DAY)]);
    const p = planFor(SHOW);
    expect(p).toMatchObject({ kind: 'play', label: 'Play S1 E3', detail: 'Finale', fromStart: false });
    expect(code(p)).toBe('S1 E3');
    // Across a season's end.
    history([mark(1, 1, NOW - 5 * DAY), mark(1, 2, NOW - 4 * DAY), mark(1, 3, NOW - 3 * DAY)]);
    expect(planFor(SHOW).label).toBe('Play S2 E1');
  });

  it('all watched: offers a rewatch from S1 E1, from the beginning', () => {
    history(FINISHED.videos!.filter((v) => v.season! > 0).map((v, i) => mark(v.season!, v.episode!, NOW - 10 * DAY + i * 1000)));
    const p = planFor(FINISHED);
    expect(p).toMatchObject({ kind: 'rewatch', label: 'Rewatch', detail: 'From S1 E1', fromStart: true, spoken: 'Rewatch · From S1 E1' });
    expect(p.note).toBeUndefined();
    expect(code(p)).toBe('S1 E1');
    // Nothing was unmarked to get there.
    expect(Object.keys(useHistory.getState().watched)).toHaveLength(5);
  });

  it('unaired next: a rewatch, with when the next episode airs beside it', () => {
    history([mark(1, 1, NOW - 9 * DAY), mark(1, 2, NOW - 8 * DAY), mark(1, 3, NOW - 7 * DAY), mark(2, 1, NOW - 6 * DAY), mark(2, 2, NOW - 5 * DAY)]);
    const p = planFor(SHOW);
    expect(p).toMatchObject({ kind: 'rewatch', label: 'Rewatch', detail: 'From S1 E1', fromStart: true, note: 'S2 E3 airs 2026-12-12' });
    expect(code(p)).toBe('S1 E1');
    // The day it airs it is simply the next episode.
    vi.setSystemTime(new Date(2026, 11, 12, 9, 0, 0));
    const out = planFor(SHOW);
    expect(out).toMatchObject({ kind: 'play', label: 'Play S2 E3', detail: 'Still to air' });
    expect(out.note).toBeUndefined();
  });

  it('a rewatch under way goes on to the next episode, not back to the start', () => {
    const first = [mark(1, 1, NOW - 90 * DAY), mark(1, 2, NOW - 89 * DAY), mark(1, 3, NOW - 88 * DAY), mark(2, 1, NOW - 20 * DAY), mark(2, 2, NOW - 19 * DAY)];
    history([...first.slice(1), mark(1, 1, NOW - DAY, 2)]);
    expect(planFor(FINISHED)).toMatchObject({ kind: 'play', label: 'Play S1 E2' });
    // And a position saved in it is resumed.
    history([...first.slice(1), mark(1, 1, NOW - DAY, 2)], [position(1, 2, 300, 1800, NOW - 3600 * 1000)]);
    expect(planFor(FINISHED)).toMatchObject({ kind: 'resume', label: 'Resume S1 E2', detail: '25 min left' });
  });

  it('is not a rewatch while aired episodes are unwatched, wherever the last mark sits', () => {
    // Only the finale of the newest season was watched: nothing follows it, but the show is not "all watched".
    history([mark(2, 2, NOW - DAY)]);
    expect(planFor(FINISHED)).toMatchObject({ kind: 'play', label: 'Play S1 E1' });
    // A watched special changes nothing.
    history([mark(0, 1, NOW - DAY)]);
    expect(planFor(SHOW)).toMatchObject({ kind: 'play', label: 'Play S1 E1' });
  });

  it('a show that has not begun: says when it does, and starts nothing by name', () => {
    const p = planFor(NOT_BEGUN);
    expect(p).toMatchObject({ kind: 'unaired', label: 'Not out yet', detail: 'S1 E1 airs 2027-03-01', fromStart: false });
    expect(code(p)).toBe('S1 E1');
  });

  it('never says Resume when the profile always starts from the beginning', () => {
    history([mark(1, 1, NOW - 3 * DAY)], [position(1, 2, 1080, 1800, NOW - DAY)]);
    expect(planFor(SHOW, { resumes: false })).toMatchObject({ kind: 'play', label: 'Play S1 E2', detail: 'Second' });
    // Nor within the last minute of an episode, where Play starts it over.
    history([], [position(1, 1, 1790, 1800, NOW - DAY)]);
    expect(planFor(SHOW)).toMatchObject({ kind: 'play', label: 'Play S1 E1' });
  });

  it('keeps an unwatched episode’s name back when names are hidden', () => {
    expect(planFor(SHOW, { hideTitles: true })).toMatchObject({ kind: 'play', label: 'Play S1 E1', detail: undefined, spoken: 'Play S1 E1' });
    // What is left of an episode in progress is no spoiler.
    history([], [position(1, 1, 600, 1800, NOW - DAY)]);
    expect(planFor(SHOW, { hideTitles: true })).toMatchObject({ label: 'Resume S1 E1', detail: '20 min left' });
    // A tracker's estimate has no minutes: the name stands in, unless names are hidden.
    history([], [position(1, 1, 600, 1800, NOW - DAY, { estimated: true })]);
    expect(planFor(SHOW)).toMatchObject({ label: 'Resume S1 E1', detail: 'Pilot' });
    expect(planFor(SHOW, { hideTitles: true })).toMatchObject({ label: 'Resume S1 E1', detail: undefined });
  });

  it('a show with no episodes listed: a plain Play with nothing to start', () => {
    const p = planFor({ id: ID, type: 'series', name: 'Empty' } as Meta);
    expect(p).toMatchObject({ kind: 'none', label: 'Play' });
    expect(p.ep).toBeUndefined();
  });
});

describe('a film’s main button', () => {
  const film = (positionS: number, durationS: number, extra: Partial<ProgressEntry> = {}): ProgressEntry => ({ key: ID, metaId: ID, type: 'movie', positionS, durationS, updatedAt: NOW, ...extra });

  it('unwatched: Play', () => {
    expect(P.moviePlan({ resume: null, watched: false })).toEqual({ kind: 'play', label: 'Play', fromStart: false, spoken: 'Play' });
  });

  it('in progress: Resume and what is left', () => {
    const p = P.moviePlan({ resume: film(3600, 7500), watched: false });
    expect(p).toMatchObject({ kind: 'resume', label: 'Resume', detail: '1 h 5 min left', fromStart: false, spoken: 'Resume · 1 h 5 min left' });
    expect(p.progress).toBeCloseTo(0.48);
    // A tracker's estimate: no minutes are claimed.
    expect(P.moviePlan({ resume: film(3600, 7500, { estimated: true }), watched: false })).toMatchObject({ label: 'Resume', detail: undefined, spoken: 'Resume' });
  });

  it('watched: Rewatch, from the beginning', () => {
    expect(P.moviePlan({ resume: null, watched: true })).toMatchObject({ kind: 'rewatch', label: 'Rewatch', detail: 'From the beginning', fromStart: true });
    // Being watched again and stopped partway: that is resumed.
    expect(P.moviePlan({ resume: film(600, 7200), watched: true })).toMatchObject({ kind: 'resume', label: 'Resume', fromStart: false });
  });

  it('words what is left the way Continue Watching does', () => {
    expect(P.remainingText(30)).toBe('Almost done');
    expect(P.remainingText(12 * 60)).toBe('12 min left');
    expect(P.remainingText(59.6 * 60)).toBe('1 h 0 min left');
    expect(P.remainingText(125 * 60)).toBe('2 h 5 min left');
  });

  it('is out unless its status or its date says otherwise', () => {
    expect(P.movieReleased({}, NOW)).toBe(true);
    expect(P.movieReleased({ status: 'Released', tmdbDate: '2021-10-22' }, NOW)).toBe(true);
    expect(P.movieReleased({ status: 'Post Production', tmdbDate: '2021-10-22' }, NOW)).toBe(false);
    expect(P.movieReleased({ status: 'Released', tmdbDate: '2027-05-01' }, NOW)).toBe(false);
    expect(P.movieReleased({ addonDate: '2027-05-01T00:00:00.000Z' }, NOW)).toBe(false);
    expect(P.movieReleased({ addonDate: '2020-05-01T00:00:00.000Z' }, NOW)).toBe(true);
    // TMDB's date is the one believed when both are there.
    expect(P.movieReleased({ tmdbDate: '2020-05-01', addonDate: '2027-05-01' }, NOW)).toBe(true);
  });
});

describe('the seasons a page lists', () => {
  const seasons = [{ season: 1 }, { season: 2 }, { season: 0 }];

  it('lists Specials while the setting is on', () => {
    expect(P.visibleSeasons(seasons, { showSpecials: true, specialsInUse: false })).toEqual(seasons);
  });

  it('leaves them out when it is off', () => {
    expect(P.visibleSeasons(seasons, { showSpecials: false, specialsInUse: false })).toEqual([{ season: 1 }, { season: 2 }]);
  });

  it('keeps them for someone with progress in them, or who came for one', () => {
    expect(P.visibleSeasons(seasons, { showSpecials: false, specialsInUse: true })).toEqual(seasons);
    expect(P.visibleSeasons(seasons, { showSpecials: false, specialsInUse: false, asked: 0 })).toEqual(seasons);
    expect(P.visibleSeasons(seasons, { showSpecials: false, specialsInUse: false, asked: 2 })).toHaveLength(2);
    // A show that is nothing but specials still has a page.
    expect(P.visibleSeasons([{ season: 0 }], { showSpecials: false, specialsInUse: false })).toEqual([{ season: 0 }]);
  });

  it('counts a saved position or a watched mark in season 0 as progress', () => {
    expect(P.specialsInUse(ID, {}, {})).toBe(false);
    expect(P.specialsInUse(ID, { a: { metaId: ID, season: 1 } }, { b: { metaId: 'tt9', season: 0 } })).toBe(false);
    expect(P.specialsInUse(ID, { a: { metaId: ID, season: 0 } }, {})).toBe(true);
    expect(P.specialsInUse(ID, {}, { b: { metaId: ID, season: 0 } })).toBe(true);
  });
});
