// The rows and rules added after the first set: what is on the person's streaming services, films
// like a show (and the reverse), Worth a rewatch, film series in their order in Top picks, a
// one-off's quieter voice, a one-genre lane that draws on the profile's own titles, and the
// language in a source's name.

import { describe, expect, it, vi } from 'vitest';

const language = vi.hoisted(() => ({ now: 'en-US' }));
vi.mock('../meta/tmdb', () => ({ tmdb: vi.fn(), DEFAULT_TMDB_LANGUAGE: 'en-US', tmdbLanguage: () => language.now }));

import type { FactEntry, Lane, TitleFacts } from './profile';
import { filmsOfSeries, laneTitle, ONE_OFF_FLOOR, typicality } from './profile';
import { blendPicks, firstPartsFirst, type Blended, type Candidate } from './rank';
import { crossAlike, crossSeed, recipeFor, restOfSeries, REWATCH_ROW, rowLabel, seedSorts, SMART, type RecipeContext, type SavedSeed, type SavedTaste } from './recipes';
import { rewatchPicks, REWATCH_AFTER_DAYS } from './rewatch';
import { matchServices, mergeServices, readServices, serviceNames, SERVICES_MAX, SERVICES_PER_DAY, servicesToday, toggleService, type Service } from './services';
import { collectionSource, discoverSource, personSource, seedSource, sourceName, trendingSource, type SeedBundle } from './sources';
import { genresAcross } from './taste';

const DAY = 24 * 3600 * 1000;
const TODAY = '2026-11-25';
const NOW = Date.UTC(2026, 10, 25, 12);

const seed = (kind: 'movie' | 'tv', id: number, weight: number, extra: Partial<SavedSeed> = {}): SavedSeed => ({ key: `tt${id}`, kind, id, name: `Seed ${id}`, weight, depth: 1, at: NOW - DAY, watched: true, ...extra });
const taste = (seeds: SavedSeed[], extra: Partial<SavedTaste> = {}): SavedTaste => ({ at: 0, fingerprint: 'x', seeds, genres: [], languages: [], ...extra });
const ctxOf = (extra: Partial<RecipeContext> = {}): RecipeContext => ({ taste: null, because: [], kids: false, today: TODAY, profile: 'p1', ...extra });
const c = (id: number, extra: Partial<Candidate> = {}): Candidate => ({ id, kind: 'tv', name: `T${id}`, poster: '/p.jpg', backdrop: '/b.jpg', rating: 7.4, votes: 900, popularity: 10, genres: [], date: '2020-01-01', ...extra });
const m = (id: number, extra: Partial<Candidate> = {}) => c(id, { kind: 'movie', ...extra });
const ids = (items: Candidate[]) => items.map((x) => x.id);
const bundle = (kind: 'movie' | 'tv', id: number, extra: Partial<SeedBundle> = {}): SeedBundle => ({ kind, id, genres: [], recs: [], similar: [], facts: { genres: [] }, ...extra });
const keys = (key: string, ctx: RecipeContext, wide = false) => recipeFor(key)!.plan(ctx, wide)?.map((s) => s.key) ?? null;
const build = (key: string, ctx: RecipeContext, data: unknown[]) => recipeFor(key)!.build(ctx, data, false);
const params = (sourceKey: string) => Object.fromEntries(sourceKey.replace(/^discover:(movie|tv):/, '').split('&').map((p) => p.split('=') as [string, string]));

const NETFLIX: Service = { id: 8, name: 'Netflix' };
const MAX: Service = { id: 1899, name: 'Max' };
const HULU: Service = { id: 15, name: 'Hulu' };
const MUBI: Service = { id: 11, name: 'MUBI' };

// ---------- The person's streaming services ----------

describe('the streaming services a person has', () => {
  it('are read back without what is malformed, and without repeats', () => {
    expect(readServices([NETFLIX, { id: 8, name: 'Netflix again' }, { id: 'x', name: 'Bad' }, { id: 9 }, null, { id: 15, name: ' Hulu ' }])).toEqual([NETFLIX, HULU]);
    expect(readServices(undefined)).toEqual([]);
    expect(readServices('netflix')).toEqual([]);
  });

  it('are picked from one list of the country’s services, the biggest first, each once', () => {
    const films = [{ provider_id: 8, provider_name: 'Netflix' }, { provider_id: 11, provider_name: 'MUBI' }, { provider_id: 15, provider_name: 'Hulu' }];
    const shows = [{ provider_id: 15, provider_name: 'Hulu' }, { provider_id: 8, provider_name: 'Netflix' }, { provider_id: 1899, provider_name: 'Max' }];
    // Hulu is first for shows: its better place counts. Netflix, first for films, ties with it and comes after by name.
    expect(mergeServices(films, shows).map((s) => s.name)).toEqual(['Hulu', 'Netflix', 'MUBI', 'Max']);
    expect(mergeServices(undefined, undefined)).toEqual([]);
  });

  it('are found by any words of their name, whatever the case and the accents', () => {
    const all: Service[] = [NETFLIX, { id: 2, name: 'Apple TV' }, { id: 350, name: 'Apple TV+' }, { id: 381, name: 'Canal+' }, { id: 5, name: 'Télé Québec' }, { id: 6, name: 'Pineapple Play' }];
    expect(matchServices(all, '')).toEqual(all);
    // Names that start with what was typed come first.
    expect(matchServices(all, 'apple').map((s) => s.name)).toEqual(['Apple TV', 'Apple TV+', 'Pineapple Play']);
    expect(matchServices(all, 'TV apple').map((s) => s.name)).toEqual(['Apple TV', 'Apple TV+']);
    expect(matchServices(all, 'tele quebec').map((s) => s.name)).toEqual(['Télé Québec']);
    expect(matchServices(all, 'disney')).toEqual([]);
  });

  it('are put in and taken out one at a time, up to a limit', () => {
    expect(toggleService([], NETFLIX)).toEqual([NETFLIX]);
    expect(toggleService([NETFLIX, HULU], NETFLIX)).toEqual([HULU]);
    const many = Array.from({ length: SERVICES_MAX }, (_, i) => ({ id: 100 + i, name: `S${i}` }));
    expect(toggleService(many, NETFLIX)).toEqual(many);
    expect(toggleService(many, many[0])).toHaveLength(SERVICES_MAX - 1);
  });

  it('take turns: a day each at the front, a few with a say each day', () => {
    const four = [NETFLIX, MAX, HULU, MUBI];
    const days = ['2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29'].map((d) => servicesToday(four, d));
    for (const d of days) expect(d).toHaveLength(SERVICES_PER_DAY);
    // Four days, four different services at the front; the fifth day is the first again.
    expect(new Set(days.slice(0, 4).map((d) => d[0].id)).size).toBe(4);
    expect(days[4]).toEqual(days[0]);
    expect(servicesToday([NETFLIX], TODAY)).toEqual([NETFLIX]);
    expect(servicesToday([], TODAY)).toEqual([]);
    expect(servicesToday(undefined, TODAY)).toEqual([]);
  });

  it('are named in a sentence', () => {
    expect(serviceNames(['Netflix'])).toBe('Netflix');
    expect(serviceNames(['Netflix', 'Max'])).toBe('Netflix and Max');
    expect(serviceNames(['Netflix', 'Max', 'Hulu', 'Max'])).toBe('Netflix, Max and Hulu');
  });
});

describe('the rows about those services', () => {
  const none = ctxOf({ region: 'GB' });
  const one = ctxOf({ services: [NETFLIX], region: 'GB' });
  const three = ctxOf({ services: [NETFLIX, MAX, HULU], region: 'GB' });

  it('do not exist while no service is chosen, or without a country to look in', () => {
    for (const key of [SMART.servicesNew, SMART.servicesPopular]) {
      expect(keys(key, none), key).toBeNull();
      expect(keys(key, ctxOf({ services: [NETFLIX] })), key).toBeNull();
      expect(build(key, none, [[m(1)], [c(2)]]), key).toEqual([]);
    }
    // Settings still lists them, under a name that needs no service.
    expect(rowLabel(SMART.servicesNew, none).title).toBe('New on your services');
    expect(rowLabel(SMART.servicesPopular, none).title).toBe('Popular on your services');
  });

  it('"New on …" asks for what came out lately on today’s service, in the person’s country, as part of having the service', () => {
    const first = servicesToday([NETFLIX, MAX, HULU], TODAY)[0];
    expect(rowLabel(SMART.servicesNew, three).title).toBe(`New on ${first.name}`);
    const [movie, tv] = keys(SMART.servicesNew, three)!;
    expect(movie).toMatch(/^discover:movie:/);
    expect(tv).toMatch(/^discover:tv:/);
    expect(params(movie)).toMatchObject({ watch_region: 'GB', with_watch_providers: String(first.id), with_watch_monetization_types: 'flatrate|free|ads', 'primary_release_date.gte': '2025-11-25', 'primary_release_date.lte': TODAY, sort_by: 'popularity.desc' });
    expect(params(tv)).toMatchObject({ watch_region: 'GB', with_watch_providers: String(first.id), 'first_air_date.gte': '2026-06-28', 'first_air_date.lte': TODAY });
    // Two requests, whatever the number of services chosen.
    expect(keys(SMART.servicesNew, three)).toHaveLength(2);
    expect(keys(SMART.servicesNew, one)).toHaveLength(2);
  });

  it('says of every title which service it is on, and nothing about playing it there', () => {
    const built = build(SMART.servicesNew, one, [[m(1), m(2)], [c(3)]]);
    expect(ids(built).sort()).toEqual([1, 2, 3]);
    for (const x of built) expect(x.why).toBe('On Netflix');
    for (const key of [SMART.servicesNew, SMART.servicesPopular]) {
      const { title, detail } = rowLabel(key, one);
      expect(`${title} ${detail}`).not.toMatch(/\b(play|stream|watch) (it |them )?(on|from|with) (netflix|your services|the service)/i);
      expect(detail).toContain('ROVE still plays from your addons and servers');
    }
  });

  it('"Popular on your services" asks each of today’s services by itself, so a title can name its own', () => {
    const today = servicesToday([NETFLIX, MAX, HULU], TODAY);
    const planned = keys(SMART.servicesPopular, three)!;
    expect(planned).toHaveLength(2 * SERVICES_PER_DAY);
    expect(planned.map((k) => params(k).with_watch_providers)).toEqual(today.flatMap((s) => [String(s.id), String(s.id)]));
    // A title on two of them says both; one in a language the profile never watches is left out.
    const both = m(10);
    const data = [[both, m(11)], [c(12)], [both, m(13, { lang: 'tr' })], [], [m(14)], []];
    const ctx = { ...three, taste: taste([seed('movie', 1, 1)], { languages: ['en'] }) };
    const built = build(SMART.servicesPopular, ctx, data);
    expect(ids(built).sort()).toEqual([10, 11, 12, 14]);
    expect(built.find((x) => x.id === 10)!.why).toBe(`On ${today[0].name} and ${today[1].name}`);
    expect(built.find((x) => x.id === 12)!.why).toBe(`On ${today[0].name}`);
    expect(built.find((x) => x.id === 14)!.why).toBe(`On ${today[2].name}`);
    expect(rowLabel(SMART.servicesPopular, one).title).toBe('Popular on Netflix');
    expect(rowLabel(SMART.servicesPopular, three).title).toBe('Popular on your services');
  });

  it('are in the profile’s order: what fits the genres it watches leads', () => {
    const horror = taste([seed('movie', 1, 1)], { genres: [{ kind: 'movie', id: 27, name: 'Horror', score: 2 }] });
    const fits = m(1, { genres: [27] });
    const other = [m(2, { genres: [10749] }), m(3, { genres: [10749] }), m(4, { genres: [10402] })];
    for (const day of ['2026-11-25', '2026-11-26', '2026-11-27']) {
      const ctx = ctxOf({ services: [NETFLIX], region: 'US', taste: horror, today: day });
      expect(build(SMART.servicesPopular, ctx, [[...other, fits], []])[0].id).toBe(1);
      expect(build(SMART.servicesNew, ctx, [[...other, fits], []])[0].id).toBe(1);
    }
  });

  it('for a Kids profile keep to family titles', () => {
    const kid = ctxOf({ services: [NETFLIX], region: 'US', kids: true });
    for (const key of [SMART.servicesNew, SMART.servicesPopular]) {
      const [movie, tv] = keys(key, kid)!;
      expect(params(movie).with_genres).toBe('10751');
      expect(params(movie)['certification.lte']).toBe('PG');
      expect(params(tv).with_genres).toBe('10762');
    }
  });
});

// ---------- Films like a show, shows like a film ----------

describe('films like the show that was binged, and the reverse', () => {
  const show = seed('tv', 95396, 1, { name: 'Severance', depth: 1.1, genres: [18, 9648, 10765], keywords: [1, 2, 3, 4] });
  const film = seed('movie', 4348, 0.9, { name: 'Pride & Prejudice', at: NOW - 3 * DAY, genres: [18, 10749], keywords: [5, 6, 7] });
  const both = ctxOf({ taste: taste([show, film]) });

  it('reads a title’s genres as the other type numbers them', () => {
    expect(genresAcross('movie', [18, 9648, 10765])).toEqual([18, 9648, 878, 14]);
    expect(genresAcross('movie', [10759])).toEqual([28, 12]);
    expect(genresAcross('tv', [28, 12, 878])).toEqual([10759, 10765]);
    // Horror and Romance exist for films only.
    expect(genresAcross('tv', [27, 10749])).toEqual([]);
  });

  it('is about the show most recently binged, and the film most recently watched', () => {
    expect(crossSeed(both, 'tv')?.name).toBe('Severance');
    expect(crossSeed(both, 'movie')?.name).toBe('Pride & Prejudice');
    expect(rowLabel(SMART.crossMovies, both).title).toBe('Movies like Severance');
    expect(rowLabel(SMART.crossShows, both).title).toBe('Shows like Pride & Prejudice');
    const newer = seed('tv', 2, 0.9, { name: 'Newer', depth: 1, at: NOW, genres: [35], keywords: [1, 2, 3] });
    expect(crossSeed(ctxOf({ taste: taste([show, newer]) }), 'tv')?.name).toBe('Newer');
  });

  it('has no row for a show only tried, one watched long ago, or one that cannot be matched', () => {
    const none = (s: SavedSeed, from: 'movie' | 'tv' = 'tv') => {
      const ctx = ctxOf({ taste: taste([s]) });
      expect(crossSeed(ctx, from), s.name).toBeUndefined();
      expect(keys(from === 'tv' ? SMART.crossMovies : SMART.crossShows, ctx), s.name).toBeNull();
    };
    none({ ...show, name: 'Two episodes', depth: 0.5 });
    none({ ...show, name: 'Last spring', at: NOW - 200 * DAY });
    none({ ...show, name: 'On the watchlist', watched: false });
    none({ ...show, name: 'No keywords', keywords: [1] });
    none({ ...show, name: 'Saved by an older build', genres: undefined, keywords: undefined });
    // A horror film has no genre among shows to be matched by: a row from its keywords alone would be about anything.
    none({ ...film, name: 'Horror only', genres: [27] }, 'movie');
    none({ ...film, name: 'Mostly unmatched', genres: [27, 53, 28] }, 'movie');
    expect(rowLabel(SMART.crossMovies, ctxOf()).title).toBe('Movies like a show you binged');
  });

  it('asks for titles of the other type about the same things and of its genres, above the profile’s floor', () => {
    const planned = keys(SMART.crossMovies, both)!;
    expect(planned).toHaveLength(2);
    expect(planned.every((k) => k.startsWith('discover:movie:'))).toBe(true);
    expect(params(planned[0])).toMatchObject({ with_keywords: '1|2|3|4', with_genres: '18|9648|878|14', page: '1', 'vote_count.gte': '150', 'vote_average.gte': '6.0' });
    expect(params(planned[1]).page).toBe('2');
    expect(keys(SMART.crossMovies, both, true)).toHaveLength(3);
    expect(keys(SMART.crossShows, both)!.every((k) => k.startsWith('discover:tv:'))).toBe(true);
  });

  it('keeps what is close in kind, closest first, and says which title it is like', () => {
    expect(crossAlike({ genres: [18, 9648] }, [18, 9648, 878, 14])).toBeCloseTo(0.5);
    expect(crossAlike({ genres: [28, 80, 53] }, [18, 9648, 878, 14])).toBe(0);
    const close = m(1, { genres: [9648, 878] });
    const closer = m(2, { genres: [18, 9648, 878] });
    const far = m(3, { genres: [28, 878, 80, 53, 12] });
    const unreleased = m(4, { genres: [18, 9648, 878, 14], date: '2027-05-01' });
    const built = build(SMART.crossMovies, both, [[far, close, unreleased], [closer]]);
    expect(ids(built)).toEqual([2, 1]);
    for (const x of built) expect(x.why).toBe('Because you watched Severance');
  });
});

// ---------- Worth a rewatch ----------

describe('worth a rewatch', () => {
  const long = REWATCH_AFTER_DAYS + 30;
  const film = (id: string, daysAgo: number, plays?: number) => ({ key: id, metaId: id, type: 'movie' as const, at: NOW - daysAgo * DAY, ...(plays ? { plays } : {}) });
  const eps = (id: string, count: number, daysAgo: number, plays?: number) => Array.from({ length: count }, (_, i) => ({ key: `${id}:1:${i + 1}`, metaId: id, type: 'series' as const, season: 1, episode: i + 1, at: NOW - daysAgo * DAY, ...(plays ? { plays } : {}) }));
  const fav = (metaId: string, type: 'movie' | 'series') => ({ metaId, type, addedAt: 0 });
  const history = (watched: (ReturnType<typeof film> | ReturnType<typeof eps>[number])[], extra: { favourites?: ReturnType<typeof fav>[]; progress?: { metaId: string; type: 'movie' | 'series'; updatedAt: number }[]; dropped?: string[] } = {}) => ({
    watched: Object.fromEntries(watched.map((w) => [w.key, w])),
    favourites: Object.fromEntries((extra.favourites ?? []).map((f) => [f.metaId, f])),
    progress: Object.fromEntries((extra.progress ?? []).map((p) => [p.metaId, { key: p.metaId, positionS: 10, durationS: 100, ...p }])),
    dropped: Object.fromEntries((extra.dropped ?? []).map((id) => [id, { metaId: id, type: 'series' as const, at: 0 }])),
  });
  const picked = (h: ReturnType<typeof history>) => rewatchPicks(h as never, NOW, 'p1:2026-11-25').map((p) => p.metaId);

  it('offers favourites and titles watched more than once, finished a year ago or longer', () => {
    const h = history([film('tt1', long, 3), film('tt2', long), film('tt3', long), film('tt4', 30, 2), ...eps('tt5', 8, long, 2), ...eps('tt6', 8, long)], { favourites: [fav('tt2', 'movie'), fav('tt6', 'series')] });
    // tt3 was watched once and is no favourite; tt4 was rewatched a month ago.
    expect(picked(h).sort()).toEqual(['tt1', 'tt2', 'tt5', 'tt6']);
    const why = Object.fromEntries(rewatchPicks(h as never, NOW).map((p) => [p.metaId, p.why]));
    const year = new Date(NOW - long * DAY).getFullYear();
    expect(why.tt1).toBe(`You watched it 3 times · last in ${year}`);
    expect(why.tt2).toBe(`One of your favourites · last in ${year}`);
    expect(why.tt5).toBe(`You went back to it more than once · last in ${year}`);
  });

  it('puts what the history speaks for most first: a favourite seen again, then favourites, then repeats', () => {
    const h = history([film('tt1', long, 2), film('tt2', long), film('tt3', long, 2), film('tt4', long, 5)], { favourites: [fav('tt2', 'movie'), fav('tt3', 'movie')] });
    const order = picked(h);
    expect(order[0]).toBe('tt3');
    expect(order.indexOf('tt4')).toBeLessThan(order.indexOf('tt1'));
    expect(rewatchPicks(h as never, NOW).find((p) => p.metaId === 'tt3')!.why).toMatch(/^A favourite you watched twice/);
    // Among equals the order is the day's: the same today, and the row does not open on the same title every day.
    const equals = history([1, 2, 3, 4, 5, 6, 7, 8].map((n) => film(`tt${n}`, long, 2)));
    const first = (day: string) => rewatchPicks(equals as never, NOW, `p1:${day}`)[0].metaId;
    expect(first('2026-11-25')).toBe(first('2026-11-25'));
    expect(new Set(['2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30'].map(first)).size).toBeGreaterThan(1);
  });

  it('leaves out what is being watched now, what was dropped, and a show that was only started', () => {
    const watched = [film('tt1', long, 2), ...eps('tt2', 8, long, 2), ...eps('tt3', 3, long, 2), ...eps('tt4', 8, long, 2)];
    const h = history(watched, { progress: [{ metaId: 'tt1', type: 'movie', updatedAt: NOW - 2 * DAY }], dropped: ['tt2'], favourites: [fav('tt3', 'series')] });
    expect(picked(h)).toEqual(['tt4']);
    // A resume point from before it was finished says nothing.
    const old = history(watched.slice(0, 1), { progress: [{ metaId: 'tt1', type: 'movie', updatedAt: NOW - (long + 100) * DAY }] });
    expect(picked(old)).toEqual(['tt1']);
  });

  it('has no row with too few such titles', () => {
    expect(REWATCH_ROW.min).toBeGreaterThanOrEqual(6);
    expect(rewatchPicks(history([film('tt1', long), film('tt2', 10, 4)]) as never, NOW)).toEqual([]);
    expect(rowLabel(REWATCH_ROW.key, ctxOf()).title).toBe('Worth a rewatch');
    expect(recipeFor(REWATCH_ROW.key)).toBeUndefined();
  });
});

// ---------- Film series in their order ----------

describe('a film series in Top picks', () => {
  const part = (id: number, year: number) => m(id, { name: `Part ${id}`, date: `${year}-06-01` });
  const parts = [part(1, 2010), part(2, 2013), part(3, 2016), part(4, 2030)];
  const blended = (...items: Candidate[]): Blended[] => items.map((x, i) => ({ c: x, seeds: [i] }));
  const partsOf = (x: Candidate) => (x.kind === 'movie' && x.id <= 4 ? parts : undefined);

  it('does not lead with a sequel when the earlier film has not been seen: the first unseen part stands in', () => {
    const out = firstPartsFirst(blended(parts[2], c(50), parts[1]), partsOf, () => false, TODAY);
    // The third film gives its place to the first; the second, further down, is the same series again and is dropped.
    expect(out.map((e) => e.c.id)).toEqual([1, 50]);
    // It keeps the place and the seeds (the reason) of the film it stands in for.
    expect(out[0].seeds).toEqual([0]);
  });

  it('offers the next part to someone who has seen the earlier ones', () => {
    const seen = (x: Candidate) => x.id === 1 || x.id === 2;
    expect(firstPartsFirst(blended(parts[2]), partsOf, seen, TODAY).map((e) => e.c.id)).toEqual([3]);
    expect(firstPartsFirst(blended(parts[0]), partsOf, seen, TODAY).map((e) => e.c.id)).toEqual([3]);
  });

  it('leaves alone a series seen whole, a film whose series is not known, and a part that is not out', () => {
    expect(firstPartsFirst(blended(parts[2]), partsOf, () => true, TODAY).map((e) => e.c.id)).toEqual([3]);
    expect(firstPartsFirst(blended(m(77), c(1)), partsOf, () => false, TODAY).map((e) => e.c.id)).toEqual([77, 1]);
    // The fourth film is only announced: it is not swapped for anything, and nothing is swapped for it.
    expect(firstPartsFirst(blended(parts[3]), partsOf, () => false, TODAY).map((e) => e.c.id)).toEqual([4]);
    expect(firstPartsFirst(blended(parts[2]), partsOf, (x) => x.id <= 3, TODAY).map((e) => e.c.id)).toEqual([3]);
  });

  it('is applied to Top picks and to the day’s pick, from the series the engine found', () => {
    const seeds = [seed('movie', 603, 1), seed('tv', 1396, 0.9)];
    const ctx = ctxOf({ taste: taste(seeds), seriesOf: (id) => (id <= 4 ? 900 : 0), leadSeries: [900], watchedFilm: () => false });
    // After the seeds come the series' films.
    expect(keys(SMART.topPicks, ctx)).toEqual(['seed:movie:603', 'seed:tv:1396', 'collection:900']);
    expect(keys(SMART.spotlight, ctx)).toEqual(['seed:movie:603', 'seed:tv:1396', 'collection:900']);
    const data = [bundle('movie', 603, { recs: [parts[2], m(60)] }), bundle('tv', 1396, { recs: [c(70)] }), parts];
    const picks = build(SMART.topPicks, ctx, data);
    expect(ids(picks)).toContain(1);
    expect(ids(picks)).not.toContain(3);
    expect(picks.find((x) => x.id === 1)!.why).toBe('Because you watched Seed 603');
    // Someone who has seen the first two is offered the third.
    const seen = build(SMART.topPicks, { ...ctx, watchedFilm: (id) => id === 1 || id === 2 }, data);
    expect(ids(seen)).toContain(3);
    // Without a series found, the list is as the seeds gave it.
    expect(ids(build(SMART.topPicks, { ...ctx, leadSeries: [], seriesOf: undefined }, data.slice(0, 2)))).toContain(3);
  });

  it('names a series in a sentence whatever language TMDB named it in', () => {
    expect(filmsOfSeries(3, 'The Purge Collection')).toBe('the 3 The Purge films');
    expect(filmsOfSeries(3, 'The Purge - Filmreihe')).toBe('the 3 films in The Purge - Filmreihe');
    const three = [part(1, 2010), part(2, 2013), part(3, 2016)];
    expect(restOfSeries(three, [1], 'The Purge', TODAY)[0].why).toBe('You watched 1 of the 3 The Purge films');
    expect(restOfSeries(three, [1], 'The Purge - Filmreihe', TODAY, 'The Purge - Filmreihe')[0].why).toBe('You watched 1 of the 3 films in The Purge - Filmreihe');
  });
});

// ---------- One-offs ----------

describe('a one-off in the history', () => {
  const HORROR = [{ id: 27, name: 'Horror' }, { id: 53, name: 'Thriller' }];
  const FAMILY = [{ id: 16, name: 'Animation' }, { id: 10751, name: 'Family' }, { id: 35, name: 'Comedy' }];
  const entry = (id: number, genres: TitleFacts['genres'], extra: Partial<FactEntry> = {}, facts: Partial<TitleFacts> = {}): FactEntry => ({ kind: 'movie', id, weight: 1, at: 0, depth: 1, facts: { genres, language: 'en', ...facts }, ...extra });
  /** Twenty horror thrillers and two holiday specials watched at Christmas. */
  const thrillers = Array.from({ length: 20 }, (_, i) => entry(100 + i, HORROR));
  const specials = [entry(1, FAMILY), entry(2, FAMILY)];

  it('counts for a fraction: two holiday specials among twenty thrillers are not what the profile watches', () => {
    const fit = typicality([...thrillers, ...specials]);
    for (const t of thrillers) expect(fit.get(`movie:${t.id}`)).toBe(1);
    for (const s of specials) {
      expect(fit.get(`movie:${s.id}`)!).toBeLessThan(0.5);
      expect(fit.get(`movie:${s.id}`)!).toBeGreaterThanOrEqual(ONE_OFF_FLOOR);
    }
    // With no company at all it is down to the floor.
    expect(typicality([...thrillers, specials[0]]).get('movie:1')).toBe(ONE_OFF_FLOOR);
  });

  it('is no block list: the same titles count in full for someone who watches that sort of thing', () => {
    const family = Array.from({ length: 12 }, (_, i) => entry(200 + i, FAMILY));
    const fit = typicality([...family, ...specials, ...thrillers.slice(0, 6)]);
    for (const s of specials) expect(fit.get(`movie:${s.id}`)).toBe(1);
    // A second interest speaks in proportion to its share, and is never silenced: four comedies
    // beside sixty thrillers count for more than a one-off would, and for less than a thriller.
    const sixty = Array.from({ length: 60 }, (_, i) => entry(800 + i, HORROR));
    const comedies = Array.from({ length: 4 }, (_, i) => entry(900 + i, [{ id: 35, name: 'Comedy' }]));
    const second = typicality([...sixty, ...comedies, entry(999, [{ id: 37, name: 'Western' }])]);
    for (const x of comedies) {
      expect(second.get(`movie:${x.id}`)!).toBeGreaterThan(second.get('movie:999')!);
      expect(second.get(`movie:${x.id}`)!).toBeLessThan(0.5);
    }
    expect(second.get('movie:999')).toBe(ONE_OFF_FLOOR);
    // As much company as the profile's middle title has is enough to count in full.
    const even = typicality([...thrillers.slice(0, 5), ...Array.from({ length: 5 }, (_, i) => entry(950 + i, [{ id: 35, name: 'Comedy' }]))]);
    for (const v of even.values()) expect(v).toBe(1);
  });

  it('leaves a small or a varied history alone: there is no "usual" to stand out from', () => {
    const varied = [entry(1, HORROR), entry(2, FAMILY), entry(3, [{ id: 37, name: 'Western' }]), entry(4, [{ id: 99, name: 'Documentary' }]), entry(5, [{ id: 10749, name: 'Romance' }])];
    for (const v of typicality(varied).values()) expect(v).toBe(1);
    expect(typicality([]).size).toBe(0);
    // A title whose genres are not known is not judged.
    expect(typicality([...thrillers, entry(9, [])]).has('movie:9')).toBe(false);
  });

  it('speaks for itself when it was watched at length or again, however alone it stands', () => {
    const binge = entry(300, [{ id: 16, name: 'Animation' }, { id: 10759, name: 'Action & Adventure' }], { kind: 'tv', depth: 1.3 }, { language: 'ja' });
    const seenAgain = entry(301, [{ id: 10402, name: 'Music' }], { depth: 1.25 });
    const tried = entry(302, [{ id: 37, name: 'Western' }], { depth: 1 });
    const fit = typicality([...thrillers, binge, seenAgain, tried]);
    expect(fit.get('tv:300')).toBe(1);
    expect(fit.get('movie:301')!).toBeGreaterThan(0.7);
    expect(fit.get('movie:302')).toBe(ONE_OFF_FLOOR);
  });

  it('counts the films of one series, and shows of the same kind, as company; anime and cartoons are not each other’s', () => {
    // Four films of one series whose genres differ from film to film: they are company for each other all the same.
    const saga = [[14], [12], [10752], [36]].map(([g], n) => entry(400 + n, [{ id: g, name: 'A genre' }], {}, { collection: { id: 9, name: 'Saga Collection' } }));
    const alone = entry(450, [{ id: 10402, name: 'Music' }]);
    const fit = typicality([...thrillers, ...saga, alone]);
    // Three others of the series against the nineteen a thriller has.
    for (const s of saga) expect(fit.get(`movie:${s.id}`)).toBeCloseTo(ONE_OFF_FLOOR + (1 - ONE_OFF_FLOOR) * (3 / 19), 2);
    expect(fit.get('movie:450')).toBe(ONE_OFF_FLOOR);
    // A crime show is company for a crime film: the two types number some genres differently, and they are read as one.
    const crime = [entry(500, [{ id: 80, name: 'Crime' }, { id: 18, name: 'Drama' }]), entry(501, [{ id: 80, name: 'Crime' }, { id: 18, name: 'Drama' }], { kind: 'tv' })];
    const mixed = typicality([...Array.from({ length: 6 }, (_, i) => entry(600 + i, [{ id: 80, name: 'Crime' }, { id: 18, name: 'Drama' }], { kind: 'tv' })), ...crime]);
    expect(mixed.get('movie:500')).toBe(1);
    const anime = Array.from({ length: 8 }, (_, i) => entry(700 + i, [{ id: 16, name: 'Animation' }, { id: 35, name: 'Comedy' }], { kind: 'tv' }, { language: 'ja' }));
    const cartoon = entry(1, [{ id: 16, name: 'Animation' }, { id: 35, name: 'Comedy' }], { kind: 'tv' });
    expect(typicality([...anime, cartoon]).get('tv:1')).toBe(ONE_OFF_FLOOR);
  });

  it('speaks more quietly in Top picks: what the one-offs point to does not lead the row', () => {
    // Two recent specials (strong by recency) and four thrillers watched over the last months.
    const quiet = (fit: number | undefined) => [seed('movie', 1, 1, { fit }), seed('movie', 2, 0.95, { fit }), seed('movie', 10, 0.6), seed('movie', 11, 0.55), seed('movie', 12, 0.5), seed('movie', 13, 0.45)];
    const recs = (from: number) => Array.from({ length: 12 }, (_, i) => m(from + i));
    const data = [bundle('movie', 1, { recs: recs(1000) }), bundle('movie', 2, { recs: recs(2000) }), bundle('movie', 10, { recs: recs(3000) }), bundle('movie', 11, { recs: recs(4000) }), bundle('movie', 12, { recs: recs(5000) }), bundle('movie', 13, { recs: recs(6000) })];
    const fromSpecials = (items: Candidate[]) => items.slice(0, 10).filter((x) => x.id < 3000).length;
    const before = build(SMART.topPicks, ctxOf({ taste: taste(quiet(undefined)) }), data);
    const after = build(SMART.topPicks, ctxOf({ taste: taste(quiet(0.25)) }), data);
    expect(fromSpecials(before)).toBeGreaterThanOrEqual(5);
    expect(fromSpecials(after)).toBe(0);
    // They are quieter, not gone: the list still has them further down.
    expect(after.some((x) => x.id < 3000)).toBe(true);
  });
});

describe('two seeds of one sort', () => {
  const recs = (from: number, n = 12) => Array.from({ length: n }, (_, i) => m(from + i));
  /** Both cartoons recommend film 1; the thriller and the drama each recommend their own. */
  const shared = m(1);
  const sources = (group: boolean) => [
    { weight: 0.5, items: [shared, ...recs(1000)], ...(group ? { group: 0 } : {}) },
    { weight: 0.5, items: [shared, ...recs(2000)], ...(group ? { group: 0 } : {}) },
    { weight: 1, items: recs(3000) },
    { weight: 0.9, items: recs(4000) },
  ];
  const place = (list: Blended[]) => list.findIndex((e) => e.c.id === 1);

  it('are one witness where they agree: what both point to is not lifted over what a stronger seed points to', () => {
    // Counted as two separate witnesses, the title both cartoons recommend leads the list.
    expect(place(blendPicks(sources(false)))).toBe(0);
    // As one, it comes after what the two stronger seeds recommend first.
    const one = blendPicks(sources(true));
    expect(place(one)).toBeGreaterThan(3);
    // It is still said to come from both.
    expect(one[place(one)].seeds.sort()).toEqual([0, 1]);
  });

  it('are told by their genres, type by type', () => {
    const cartoons = [{ kind: 'movie' as const, genres: [16, 10751, 10770, 35] }, { kind: 'movie' as const, genres: [16, 10770, 10751] }];
    expect(seedSorts([...cartoons, { kind: 'movie', genres: [27, 53] }, { kind: 'tv', genres: [16, 10751] }, { kind: 'movie', genres: undefined }, { kind: 'movie', genres: [53, 27] }])).toEqual([0, 0, 2, 3, 4, 2]);
  });

  it('agreeing seeds of different sorts still add up', () => {
    const both = m(7);
    const list = blendPicks([
      { weight: 1, items: [m(100), both], group: 0 },
      { weight: 0.9, items: [m(200), both], group: 1 },
    ]);
    expect(list[0].c.id).toBe(7);
  });
});

// ---------- A lane of one genre ----------

describe('a lane of one genre alone', () => {
  const comedy: Lane = { kind: 'tv', genres: [{ id: 35, name: 'Comedy' }], score: 1, examples: ['The Office'] };
  const pair: Lane = { kind: 'movie', genres: [{ id: 27, name: 'Horror' }, { id: 53, name: 'Thriller' }], score: 2, examples: [] };
  const seeds = [seed('tv', 1, 1, { name: 'The Office', genres: [35] }), seed('tv', 2, 0.8, { name: 'Crime show', genres: [80, 18] }), seed('movie', 3, 0.7, { name: 'A comedy film', genres: [35] }), seed('tv', 4, 0.6, { name: 'Listed, not watched', genres: [35], watched: false })];
  const ctx = ctxOf({ taste: taste(seeds, { lanes: [comedy, pair] }) });

  it('also reads what the profile’s own titles of that genre and type point to, and asks for nothing new', () => {
    const planned = keys(SMART.genre1, ctx)!;
    // Two pages of TMDB's list of the genre, then the comedy show that was watched: an answer Top picks has already.
    expect(planned.slice(0, 2).every((k) => k.startsWith('discover:tv:'))).toBe(true);
    expect(planned.slice(2)).toEqual(['seed:tv:1']);
    expect(keys(SMART.topPicks, ctx)).toContain('seed:tv:1');
    // A lane of two genres is specific enough as it is.
    expect(keys(SMART.genre2, ctx)).toHaveLength(2);
  });

  it('leads with those titles, held to the lane’s genre and the profile’s floors, and fills the row from the genre’s list', () => {
    const own = bundle('tv', 1, {
      recs: [c(10, { genres: [35] }), c(11, { genres: [80] }), c(12, { genres: [35, 16] }), c(13, { genres: [35], votes: 3 }), m(14, { genres: [35] })],
      similar: [c(15, { genres: [35] }), c(16, { genres: [35], votes: 30 })],
    });
    const general = [c(20, { genres: [35] }), c(21, { genres: [35] }), c(10, { genres: [35] })];
    const built = build(SMART.genre1, ctx, [general, [], own]);
    // Not of the genre (11), animation (12), hardly seen (13, 16), a film (14): none of them. 10 is in both and comes once.
    expect(ids(built).slice(0, 2).sort()).toEqual([10, 15]);
    expect(ids(built).slice(2).sort()).toEqual([20, 21]);
    for (const x of built) expect(x.why).toBe('Because you watch comedy shows like The Office');
  });

  it('is worded from the genre’s number, so a name TMDB sent in another language does not show', () => {
    expect(laneTitle({ kind: 'tv', genres: [{ id: 35, name: 'Komödie' }] })).toBe('Comedy shows');
    expect(laneTitle({ kind: 'movie', genres: [{ id: 27, name: 'Horror' }, { id: 53, name: 'Suspense' }] })).toBe('Horror thriller movies');
    expect(laneTitle({ kind: 'movie', genres: [{ id: 99, name: 'Dokumentarfilm' }] })).toBe('Documentaries');
    // A genre ROVE has no word for keeps the name it came with.
    expect(laneTitle({ kind: 'movie', genres: [{ id: 424242, name: 'Something new' }] })).toBe('Something new movies');
  });
});

// ---------- The language in a source's name ----------

describe('the language of a list', () => {
  it('is part of every source’s name, so a list in one language is never shown for another', () => {
    const make = () => [seedSource('tv', 1396), collectionSource(304), personSource(52779), trendingSource('all', 2), discoverSource('movie', { sort_by: 'popularity.desc' })].map((s) => s.key);
    language.now = 'en-US';
    const english = make();
    language.now = 'de-DE';
    const german = make();
    language.now = 'en-US';
    expect(english).toEqual(['seed:tv:1396', 'collection:304', 'person:52779', 'trending:all:2', 'discover:movie:include_adult=false&page=1&sort_by=popularity.desc']);
    expect(german).toEqual(english.map((k) => `${k}@de-DE`));
    expect(new Set([...english, ...german]).size).toBe(10);
    // English is the bare name: what was saved before there was a choice is still found.
    expect(sourceName('seed:tv:1', 'en-US')).toBe('seed:tv:1');
    expect(sourceName('seed:tv:1', 'pt-BR')).toBe('seed:tv:1@pt-BR');
  });
});
