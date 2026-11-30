import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The request TMDB is sent is read off this stand-in. Everything else in the module is unused here.
const asked = vi.fn(async (_path: string, _params: Record<string, string>) => ({ results: [] }));
vi.mock('../../meta/tmdb', () => ({ tmdb: (path: string, params: Record<string, string>) => asked(path, params), tmdbImage: () => undefined }));

const { discoverRequest, fetchTmdbSource, resolveFilterValue } = await import('../../meta/tmdbSources');
const { sameRoute } = await import('../../nav/router');
const { sourceKey } = await import('../../state/collections');
const F = await import('./filters');
const T = await import('../shared/themes');
type DiscoverFilters = import('./filters').DiscoverFilters;
type TitleHit = import('../shared/hits').TitleHit;

const NOW = new Date(2026, 10, 25, 12).getTime();

beforeEach(() => {
  asked.mockClear();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe('the written form of a filter set', () => {
  it('is empty for everything, and keeps only what narrows', () => {
    expect(F.normalize(undefined)).toEqual({});
    expect(F.normalize({ genres: [], rating: 0, providers: [], sort: undefined })).toEqual({});
    expect(F.normalize({ kind: 'tv' })).toEqual({ kind: 'tv' });
  });

  it('writes the same filters the same way whatever order they were set in', () => {
    const a = F.normalize({ sort: 'rating', genres: [878, 35, 878], rating: 7, to: 1999, from: 1990 });
    const b = F.normalize({ from: 1990, to: 1999, rating: 7, genres: [35, 878], sort: 'rating' });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a).toEqual({ genres: [35, 878], from: 1990, to: 1999, rating: 7, sort: 'rating' });
    expect(Object.keys(a)).toEqual(['genres', 'from', 'to', 'rating', 'sort']);
  });

  it('drops what cannot apply', () => {
    // Horror is no show genre; a running time is a film's; providers need a country.
    expect(F.normalize({ kind: 'tv', genres: [27, 18], runtimeMax: 90 })).toEqual({ kind: 'tv', genres: [18] });
    expect(F.normalize({ providers: [8] })).toEqual({});
    expect(F.normalize({ providers: [337, 8], region: 'GB' })).toEqual({ providers: [8, 337], region: 'GB' });
    expect(F.normalize({ region: 'GB' })).toEqual({});
    expect(F.normalize({ language: 'Korean', rating: 11, from: 12 })).toEqual({});
  });

  it('puts a range the right way round, and lets "recent" stand in for years', () => {
    expect(F.normalize({ from: 1999, to: 1990 })).toEqual({ from: 1990, to: 1999 });
    expect(F.normalize({ runtimeMin: 120, runtimeMax: 90 })).toEqual({ runtimeMin: 90, runtimeMax: 120 });
    expect(F.normalize({ recent: 30, from: 1990, to: 1999 })).toEqual({ recent: 30 });
  });

  it('knows whether anything is set besides Movies or Shows', () => {
    expect(F.isNarrowed({ kind: 'tv' })).toBe(false);
    expect(F.isNarrowed({ kind: 'tv', sort: 'newest' })).toBe(true);
    expect(F.isNarrowed({ genres: [18] })).toBe(true);
    expect(F.isNarrowed({ keywords: [12377] })).toBe(true);
    expect(F.isNarrowed({ notGenres: [16] })).toBe(true);
  });

  it('writes keywords and what is ruled out in one way too, between the genres and the years', () => {
    const a = F.normalize({ rating: 6, notKeywords: [9715, 9715], keywordsAll: true, keywords: [186565, 12377], notGenres: [35, 16], genres: [27], from: 1980 });
    expect(a).toEqual({ genres: [27], notGenres: [16, 35], keywords: [12377, 186565], keywordsAll: true, notKeywords: [9715], from: 1980, rating: 6 });
    expect(Object.keys(a)).toEqual(['genres', 'notGenres', 'keywords', 'keywordsAll', 'notKeywords', 'from', 'rating']);
    expect(F.normalize({ keywords: [], notKeywords: [], notGenres: [], keywordsAll: true })).toEqual({});
  });

  it('keeps "all of them" only where it says something, and lets asking win over ruling out', () => {
    // One keyword is any and all at once: one written form, so one route and one saved row.
    expect(F.normalize({ keywords: [12377], keywordsAll: true })).toEqual({ keywords: [12377] });
    expect(F.sameFilters({ keywords: [12377], keywordsAll: true }, { keywords: [12377] })).toBe(true);
    expect(F.sameFilters({ keywords: [12377, 186565], keywordsAll: true }, { keywords: [12377, 186565] })).toBe(false);
    expect(F.normalize({ genres: [27], notGenres: [27, 16], keywords: [470], notKeywords: [470, 9715] })).toEqual({ genres: [27], notGenres: [16], keywords: [470], notKeywords: [9715] });
    // Horror is no show genre: it can be neither asked for nor ruled out there.
    expect(F.normalize({ kind: 'tv', notGenres: [27, 16], keywords: [3133] })).toEqual({ kind: 'tv', notGenres: [16], keywords: [3133] });
    expect(F.normalize({ keywords: ['x', -4, 0, 12.2] as unknown as number[] })).toEqual({ keywords: [12] });
  });
});

describe('filters and the route', () => {
  it('is the plain Discover route with nothing set', () => {
    expect(F.discoverRoute({})).toEqual({ name: 'discover' });
    expect(F.discoverRoute({ genres: [] })).toEqual({ name: 'discover' });
    expect(sameRoute(F.discoverRoute(undefined), { name: 'discover' })).toBe(true);
  });

  it('makes one route of one filter set, however it was arrived at', () => {
    const one = F.discoverRoute({ rating: 7, genres: [878, 35] });
    const other = F.discoverRoute({ genres: [35, 878], rating: 7 });
    expect(sameRoute(one, other)).toBe(true);
    expect(one).toEqual({ name: 'discover', filters: { genres: [35, 878], rating: 7 } });
  });

  it('gives the filters back from the route unchanged', () => {
    const set: DiscoverFilters = { kind: 'tv', genres: [18, 80], recent: 365, rating: 8, language: 'ko', providers: [8], region: 'US', sort: 'newest' };
    const route = F.discoverRoute(set);
    expect(F.normalize(route.filters)).toEqual(F.normalize(set));
    expect(sameRoute(F.discoverRoute(route.filters), route)).toBe(true);
  });

  it('carries the catalogs mode beside the filters, so each comes back as it was left', () => {
    const route = F.discoverRoute({ genres: [18] }, { mode: 'catalogs', type: 'movie', catalog: 'a:movie:top', genre: undefined });
    expect(route).toEqual({ name: 'discover', mode: 'catalogs', type: 'movie', catalog: 'a:movie:top', filters: { genres: [18] } });
    expect(Object.keys(route)).toEqual(['name', 'mode', 'type', 'catalog', 'filters']);
  });

  it('carries genres over when Movies becomes Shows and back', () => {
    // Action and Adventure are one show genre; Comedy is the same number; Horror has none.
    expect(F.withKind({ genres: [12, 27, 28, 35], runtimeMax: 90, rating: 7 }, 'tv')).toEqual({ kind: 'tv', genres: [35, 10759], rating: 7 });
    expect(F.withKind({ kind: 'tv', genres: [10759, 10765, 10764] }, 'movie')).toEqual({ genres: [28, 878] });
    expect(F.withKind({ genres: [35] }, 'movie')).toEqual({ genres: [35] });
  });

  it('carries keywords over as they are, and the genres ruled out like the ones asked for', () => {
    // Keywords are one list of numbers for movies and shows. Science Fiction becomes Sci-Fi & Fantasy; Horror has no show genre.
    expect(F.withKind({ genres: [35], notGenres: [16, 27, 878], keywords: [470, 5265], keywordsAll: true, notKeywords: [9715] }, 'tv')).toEqual({ kind: 'tv', genres: [35], notGenres: [16, 10765], keywords: [470, 5265], keywordsAll: true, notKeywords: [9715] });
  });

  it('gives keyword filters back from the route unchanged', () => {
    const sets: DiscoverFilters[] = [
      { keywords: [12377, 186565] },
      { keywords: [470, 5265], keywordsAll: true },
      { notKeywords: [9715] },
      { kind: 'tv', genres: [35], notGenres: [16, 10765], keywords: [193171], notKeywords: [6282, 210605], rating: 7, sort: 'votes' },
    ];
    for (const set of sets) {
      const route = F.discoverRoute(set);
      expect(route.filters).toEqual(set);
      expect(F.normalize(route.filters)).toEqual(F.normalize(set));
      expect(sameRoute(F.discoverRoute(route.filters), route)).toBe(true);
      // A route is kept as written text (history, and `sameRoute`): it survives that too.
      expect(F.normalize(JSON.parse(JSON.stringify(route)).filters)).toEqual(set);
    }
    // Any of them and all of them are two pages, not one.
    expect(sameRoute(F.discoverRoute({ keywords: [470, 5265] }), F.discoverRoute({ keywords: [5265, 470], keywordsAll: true }))).toBe(false);
    expect(sameRoute(F.discoverRoute({ keywords: [470, 5265] }), F.discoverRoute({ keywords: [5265, 470] }))).toBe(true);
  });
});

describe('the TMDB request a filter set stands for', () => {
  const params = (f: DiscoverFilters, opts = {}) => discoverRequest(F.toSource(f, opts), 1, NOW);

  it('asks for everything, most popular first, with nothing set', () => {
    expect(F.toSource({})).toEqual({ provider: 'tmdb', tmdbSourceType: 'DISCOVER', mediaType: 'MOVIE', sortBy: 'popularity.desc', filters: {} });
    expect(params({})).toEqual({ kind: 'movie', params: { page: '1', sort_by: 'popularity.desc' } });
    expect(params({ kind: 'tv' })).toEqual({ kind: 'tv', params: { page: '1', sort_by: 'popularity.desc' } });
  });

  it('maps every filter to TMDB’s own parameter for a film', () => {
    expect(params({ genres: [35, 878], from: 1990, to: 1999, rating: 7, runtimeMin: 60, runtimeMax: 90, language: 'en', providers: [8, 337], region: 'US', sort: 'votes' }).params).toEqual({
      page: '1',
      sort_by: 'vote_count.desc',
      with_genres: '35,878',
      'primary_release_date.gte': '1990-01-01',
      'primary_release_date.lte': '1999-12-31',
      'vote_average.gte': '7',
      'vote_count.gte': '50',
      'with_runtime.gte': '60',
      'with_runtime.lte': '90',
      with_original_language: 'en',
      watch_region: 'US',
      with_watch_providers: '8|337',
    });
  });

  it('uses the first air date for shows, and their own sort name', () => {
    expect(params({ kind: 'tv', genres: [18], from: 2020, sort: 'newest' })).toEqual({
      kind: 'tv',
      params: { page: '1', sort_by: 'first_air_date.desc', with_genres: '18', 'first_air_date.gte': '2020-01-01', 'first_air_date.lte': '2026-11-25', 'vote_count.gte': '10' },
    });
    expect(params({ sort: 'newest' }).params.sort_by).toBe('primary_release_date.desc');
  });

  it('asks for enough votes that a score means something', () => {
    expect(params({ sort: 'rating' }).params['vote_count.gte']).toBe('300');
    expect(params({ kind: 'tv', sort: 'rating' }).params['vote_count.gte']).toBe('150');
    expect(params({ rating: 8 }).params['vote_count.gte']).toBe('50');
    expect(params({}).params['vote_count.gte']).toBeUndefined();
    // A starting point's own range stands as it is.
    expect(params({ rating: 7.5, votesMin: 150, votesMax: 1500, sort: 'rating' }).params).toMatchObject({ 'vote_average.gte': '7.5', 'vote_count.gte': '150', 'vote_count.lte': '1500' });
  });

  it('keeps "recent" and the cut-off of "newest" relative to the day it is asked', () => {
    const source = F.toSource({ recent: 30 });
    expect(source.filters).toEqual({ releaseDateGte: 'today-30d', releaseDateLte: 'today' });
    expect(discoverRequest(source, 1, NOW).params).toMatchObject({ 'primary_release_date.gte': '2026-10-26', 'primary_release_date.lte': '2026-11-25' });
    // The same saved source, a month on.
    const later = new Date(2026, 11, 25, 12).getTime();
    expect(discoverRequest(source, 1, later).params).toMatchObject({ 'primary_release_date.gte': '2026-11-25', 'primary_release_date.lte': '2026-12-25' });
    // An upper year the user set is kept over the cut-off.
    expect(F.toSource({ sort: 'newest', to: 2010 }).filters).toMatchObject({ releaseDateLte: '2010-12-31' });
  });

  it('resolves dates written from today, and leaves everything else alone', () => {
    expect(resolveFilterValue('today', NOW)).toBe('2026-11-25');
    expect(resolveFilterValue('today-30d', NOW)).toBe('2026-10-26');
    expect(resolveFilterValue('today-365d', NOW)).toBe('2025-11-25');
    expect(resolveFilterValue('1999-12-31', NOW)).toBe('1999-12-31');
    expect(resolveFilterValue(7.5, NOW)).toBe('7.5');
    expect(resolveFilterValue('8|337', NOW)).toBe('8|337');
  });

  it('keeps a Kids profile to family titles', () => {
    expect(params({ genres: [16] }, { kids: true }).params).toMatchObject({ with_genres: '16,10751', certification_country: 'US', 'certification.lte': 'PG' });
    const shows = params({ kind: 'tv' }, { kids: true }).params;
    expect(shows.with_genres).toBe('10762');
    expect(shows['certification.lte']).toBeUndefined();
    // Keywords narrow a Kids profile's family titles further; they never widen them.
    expect(params({ keywords: [12616] }, { kids: true }).params).toMatchObject({ with_genres: '10751', with_keywords: '12616', 'certification.lte': 'PG' });
    // The genre a Kids profile is kept to is never also ruled out, which would leave nothing.
    const ruled = params({ kind: 'tv', notGenres: [16, 10762] }, { kids: true }).params;
    expect(ruled).toMatchObject({ with_genres: '10762', without_genres: '16' });
  });

  it('asks for keywords as TMDB reads them: a bar for any of them, a comma for all, a comma for none of them', () => {
    expect(params({ keywords: [12377, 186565] }).params).toEqual({ page: '1', sort_by: 'popularity.desc', with_keywords: '12377|186565' });
    expect(params({ keywords: [12377, 186565], keywordsAll: true }).params.with_keywords).toBe('12377,186565');
    expect(params({ keywords: [12377] }).params.with_keywords).toBe('12377');
    expect(params({ notKeywords: [9715, 246466] }).params).toEqual({ page: '1', sort_by: 'popularity.desc', without_keywords: '9715,246466' });
    expect(params({ notGenres: [16, 35] }).params).toEqual({ page: '1', sort_by: 'popularity.desc', without_genres: '16,35' });
    // The same names for shows, beside their own date and sort names.
    expect(params({ kind: 'tv', notGenres: [16], keywords: [470, 5265], notKeywords: [9715], from: 2010, rating: 7, sort: 'votes' })).toEqual({
      kind: 'tv',
      params: { page: '1', sort_by: 'vote_count.desc', without_genres: '16', with_keywords: '470|5265', without_keywords: '9715', 'first_air_date.gte': '2010-01-01', 'vote_average.gte': '7', 'vote_count.gte': '50' },
    });
    // In the source a row keeps, under the names collections use.
    expect(F.toSource({ genres: [27], notGenres: [16], keywords: [3133, 15032], notKeywords: [9715], sort: 'votes' }).filters).toEqual({ withGenres: '27', withoutGenres: '16', withKeywords: '3133|15032', withoutKeywords: '9715' });
  });

  it('is asked for by a Home row exactly as Discover asks for it', async () => {
    // What Discover counts and draws must be what the saved row shows: the same request, and
    // written the same way, since the answer cache is keyed by the parameters as written.
    const sets: DiscoverFilters[] = [
      {},
      { kind: 'tv', genres: [18, 80], rating: 8, sort: 'rating' },
      { genres: [35, 878], from: 1990, to: 1999, rating: 7, runtimeMin: 60, runtimeMax: 90, language: 'en', providers: [8, 337], region: 'US', sort: 'votes' },
      { recent: 30 },
      { kind: 'tv', sort: 'newest' },
      { keywords: [12377, 186565], notKeywords: [246466], notGenres: [16, 10751], rating: 6, sort: 'votes' },
      { keywords: [470, 5265], keywordsAll: true },
      { kind: 'tv', genres: [10765], notGenres: [16], keywords: [12554, 177912, 211227, 234213], rating: 6.5, sort: 'votes' },
      { keywords: [263548], runtimeMax: 40, rating: 7, language: 'en', providers: [8], region: 'GB', sort: 'votes' },
    ];
    for (const set of sets) {
      for (const kids of [false, true]) {
        asked.mockClear();
        const source = F.toSource(set, { title: 'A row', kids });
        // As the row is kept: written out and read back, the way a profile's rows are stored.
        const kept = JSON.parse(JSON.stringify(source));
        await fetchTmdbSource(kept, 3);
        const request = discoverRequest(source, 3);
        expect(asked).toHaveBeenCalledTimes(1);
        expect(asked.mock.calls[0][0]).toBe(`/discover/${request.kind}`);
        expect(JSON.stringify(asked.mock.calls[0][1])).toBe(JSON.stringify(request.params));
      }
    }
  });

  it('is one row for one filter set', () => {
    const key = (f: DiscoverFilters, title?: string) => sourceKey(F.toSource(f, { title }));
    expect(key({ genres: [878, 35], rating: 7 })).toBe(key({ rating: 7, genres: [35, 878] }));
    expect(key({ keywords: [186565, 12377], notKeywords: [9715] })).toBe(key({ notKeywords: [9715], keywords: [12377, 186565] }));
    // Any of two keywords and both of them are two rows; so are a keyword asked for and ruled out.
    expect(key({ keywords: [470, 5265] })).not.toBe(key({ keywords: [470, 5265], keywordsAll: true }));
    expect(key({ keywords: [470] })).not.toBe(key({ notKeywords: [470] }));
    expect(key({ keywords: [470] })).not.toBe(key({}));
    // The name is not part of what a row is.
    expect(key({ rating: 7 }, 'One name')).toBe(key({ rating: 7 }, 'Another'));
    expect(key({ rating: 7 })).not.toBe(key({ rating: 8 }));
    expect(key({ rating: 7 })).not.toBe(key({ kind: 'tv', rating: 7 }));
  });
});

describe('what the bar shows', () => {
  it('offers recent spans, the last two years, then decades', () => {
    const values = F.whenChoices(2026).map((c) => c.label);
    expect(values.slice(0, 7)).toEqual(['Any time', 'Last 30 days', 'Last 12 months', '2026', '2025', '2020s', '2010s']);
    expect(values[values.length - 1]).toBe('Before 1960');
  });

  it('shows the choice in force, and a choice of its own for a value none stands for', () => {
    const when = F.chosen(F.whenChoices(2026), { from: 1990, to: 1999 }, ['from', 'to', 'recent'], '1990s');
    expect(when.value).toBe('d1990');
    expect(F.chosen(F.whenChoices(2026), {}, ['from', 'to', 'recent'], undefined).value).toBe('any');
    const odd = F.chosen(F.RATING_CHOICES, { rating: 7.5 }, ['rating'], 'Rated 7.5+');
    expect(odd.value).toBe('own');
    expect(odd.choices.map((c) => c.label)).toEqual(['Any rating', 'Rated 7.5+', 'Rated 6+', 'Rated 7+', 'Rated 8+']);
    expect(odd.choices[1].set).toEqual({ rating: 7.5 });
  });

  it('says each filter in words', () => {
    expect(F.whenLabel({ from: 1990, to: 1999 })).toBe('1990s');
    expect(F.whenLabel({ from: 2000, to: 2015 })).toBe('2000–2015');
    expect(F.whenLabel({ from: 2026, to: 2026 })).toBe('2026');
    expect(F.whenLabel({ to: 1959 })).toBe('Before 1960');
    expect(F.whenLabel({ from: 2010 })).toBe('Since 2010');
    expect(F.whenLabel({ recent: 30 })).toBe('Last 30 days');
    expect(F.lengthLabel({ runtimeMin: 60, runtimeMax: 90 })).toBe('Under 90 min');
    expect(F.lengthLabel({ runtimeMin: 120 })).toBe('Over 2 hours');
    expect(F.votesLabel({ votesMin: 150, votesMax: 1500 })).toBe('Lesser known');
    expect(F.countLabel(1234, 'movie')).toBe('1,234 movies');
    expect(F.countLabel(1, 'tv')).toBe('1 show');
    expect(F.countLabel(20001, 'tv')).toBe('More than 20,000 shows');
  });

  it('lists the filters in force, each with the set that is left without it', () => {
    const chips = F.activeChips({ genres: [35, 878], from: 1990, to: 1999, rating: 7, providers: [8, 337], region: 'US', sort: 'rating' }, { provider: (id) => (id === 8 ? 'Netflix' : undefined) });
    expect(chips.map((c) => c.label)).toEqual(['Comedy', 'Science Fiction', '1990s', 'Rated 7+', 'Netflix', 'Provider 337']);
    expect(chips[0].without).toEqual({ genres: [878], from: 1990, to: 1999, rating: 7, providers: [8, 337], region: 'US', sort: 'rating' });
    expect(chips[2].without).toEqual({ genres: [35, 878], rating: 7, providers: [8, 337], region: 'US', sort: 'rating' });
    // The last provider takes its country with it.
    expect(F.activeChips({ providers: [8], region: 'US' })[0].without).toEqual({});
    expect(F.activeChips({ kind: 'tv', sort: 'newest' })).toEqual([]);
  });

  it('shows keywords and what is ruled out as chips, each of which widens the results when taken away', () => {
    const set: DiscoverFilters = { genres: [27], notGenres: [16, 35], keywords: [3133, 15032], notKeywords: [9715], rating: 6, sort: 'votes' };
    const chips = F.activeChips(set);
    expect(chips.map((c) => c.label)).toEqual(['Horror', 'Not Animation', 'Not Comedy', 'Tagged vampire or gothic horror', 'Not tagged superhero', 'Rated 6+']);
    // Any one of the keywords will do, so they are one condition: taking one keyword out would narrow the results.
    expect(chips[3].without).toEqual({ genres: [27], notGenres: [16, 35], notKeywords: [9715], rating: 6, sort: 'votes' });
    expect(chips[1].without).toEqual({ genres: [27], notGenres: [35], keywords: [3133, 15032], notKeywords: [9715], rating: 6, sort: 'votes' });
    expect(chips[4].without).toEqual({ genres: [27], notGenres: [16, 35], keywords: [3133, 15032], rating: 6, sort: 'votes' });
    // Every one of them is required: each is a condition of its own.
    const all = F.activeChips({ keywords: [470, 5265, 2106], keywordsAll: true }, { keyword: (id) => (id === 2106 ? 'cold war' : undefined) });
    expect(all.map((c) => c.label)).toEqual(['Tagged spy', 'Tagged cold war', 'Tagged espionage']);
    expect(all[0].without).toEqual({ keywords: [2106, 5265], keywordsAll: true });
    // The last but one leaves a single keyword, which needs no "all".
    expect(F.activeChips(all[0].without)[0].without).toEqual({ keywords: [5265] });
    // Taking every chip away, one after another, ends with nothing set.
    let left = F.normalize(set);
    for (let i = 0; i < 10 && F.activeChips(left).length; i++) left = F.activeChips(left)[0].without;
    expect(left).toEqual({ sort: 'votes' });
  });

  it('names the first keywords of a long list and keeps the rest for the tooltip, and a keyword it has no name for by its number', () => {
    const chip = F.activeChips({ keywords: [1394, 1405, 5049, 162861, 278700, 317728] })[0];
    expect(chip.label).toBe('Tagged gladiator, roman empire or 4 more');
    expect(chip.title).toBe('Tagged gladiator, roman empire, ancient rome, ancient greece, historical epic or sword and sandal');
    const short = F.activeChips({ keywords: [470, 5265, 10051] })[0];
    expect(short.label).toBe('Tagged spy, espionage or heist');
    expect(short.title).toBeUndefined();
    expect(F.activeChips({ keywords: [9999999] })[0].label).toBe('Tagged keyword 9999999');
    expect(F.activeChips({ notKeywords: [9999999] })[0].label).toBe('Not tagged keyword 9999999');
  });

  it('names a row after its filters', () => {
    expect(F.describe({})).toBe('Popular movies');
    expect(F.describe({ kind: 'tv', genres: [18, 80] })).toBe('Drama & Crime shows');
    expect(F.describe({ genres: [878], from: 1990, to: 1999, rating: 7, providers: [8, 337], region: 'US', sort: 'rating' }, { provider: (id) => (id === 8 ? 'Netflix' : 'Disney Plus') })).toBe(
      'Top rated Science Fiction movies · 1990s · rated 7+ · on Netflix or Disney Plus',
    );
    expect(F.describe({ recent: 30 })).toBe('New this month · Movies');
    expect(F.describe({ kind: 'tv', language: 'ko', sort: 'newest' })).toBe('New shows · in Korean');
    expect(F.describe({ genres: [27], notGenres: [16, 35], keywords: [3133, 15032], notKeywords: [9715] })).toBe('Horror movies · not Animation or Comedy · tagged vampire or gothic horror');
    expect(F.describe({ kind: 'tv', keywords: [470, 5265], keywordsAll: true, sort: 'rating' })).toBe('Top rated shows · tagged spy and espionage');
  });
});

describe('a theme or a decade opened from Search', () => {
  const { THEMES, themeFilters, decadeFilters } = T;
  const heists = THEMES.find((t) => t.id === 'heists')!;
  const zombies = THEMES.find((t) => t.id === 'zombies')!;

  it('is the page of that theme for as long as its filters are the theme’s', () => {
    const set = F.normalize(themeFilters(heists, 'movie'));
    expect(F.activeTheme(set)?.id).toBe('heists');
    expect(F.browseTitle(set)).toBe('The perfect score');
    // Where to watch and the order do not change which titles are meant.
    expect(F.activeTheme({ ...set, providers: [8], region: 'US' })?.id).toBe('heists');
    expect(F.activeTheme({ ...set, sort: undefined })?.id).toBe('heists');
    // Anything else does: a chip taken away, another year.
    for (const chip of F.activeChips(set)) expect(F.activeTheme(chip.without), chip.label).toBeUndefined();
    expect(F.activeTheme({ ...set, from: 2010 })).toBeUndefined();
    expect(F.activeTheme({})).toBeUndefined();
    expect(F.browseTitle({ genres: [80] })).toBeUndefined();
  });

  it('is the theme of its own kind: the same name leads to the shows’ set under Shows', () => {
    const movies = F.normalize(themeFilters(zombies, 'movie'));
    const shows = F.normalize(themeFilters(zombies, 'tv'));
    expect(F.activeTheme(movies)?.id).toBe('zombies');
    expect(F.activeTheme(shows)?.id).toBe('zombies');
    expect(shows.kind).toBe('tv');
    expect(sameRoute(F.discoverRoute(movies), F.discoverRoute(shows))).toBe(false);
    // A theme there is for movies alone has no page under Shows.
    expect(themeFilters(heists, 'tv')).toBeNull();
  });

  it('shows its filters as chips like any others', () => {
    expect(F.activeChips(themeFilters(zombies, 'movie')!).map((c) => c.label)).toEqual(['Not Animation', 'Not Family', 'Tagged zombie or zombie apocalypse', 'Not tagged based on young adult novel', 'Rated 6+']);
  });

  it('names the row it is saved as after the theme, and asks for it as the page does', async () => {
    const set = themeFilters(heists, 'movie')!;
    expect(F.describe(set)).toBe('The perfect score · Movies');
    expect(F.describe({ ...set, providers: [8], region: 'US' }, { provider: () => 'Netflix' })).toBe('The perfect score · Movies · on Netflix');
    expect(F.describe(themeFilters(zombies, 'tv')!)).toBe('Undead rising · Shows');
    const source = F.toSource(set, { title: F.describe(set) });
    await fetchTmdbSource(JSON.parse(JSON.stringify(source)), 1);
    expect(asked.mock.calls[0][0]).toBe('/discover/movie');
    expect(asked.mock.calls[0][1]).toEqual({ page: '1', sort_by: 'vote_count.desc', with_genres: '80', with_keywords: '10051', 'vote_average.gte': '6.5', 'vote_count.gte': '50' });
    expect(JSON.stringify(asked.mock.calls[0][1])).toBe(JSON.stringify(discoverRequest(source, 1).params));
  });

  it('opens a decade as its ten years, the well regarded titles, the most voted first', () => {
    expect(F.normalize(decadeFilters(1980, 'movie'))).toEqual({ from: 1980, to: 1989, rating: 7, sort: 'votes' });
    expect(F.normalize(decadeFilters(2020, 'tv'))).toEqual({ kind: 'tv', from: 2020, to: 2029, rating: 7, sort: 'votes' });
    expect(discoverRequest(F.toSource(decadeFilters(1960, 'tv')), 1, NOW).params).toEqual({ page: '1', sort_by: 'vote_count.desc', 'first_air_date.gte': '1960-01-01', 'first_air_date.lte': '1969-12-31', 'vote_average.gte': '7', 'vote_count.gte': '50' });
    expect(F.activeChips(decadeFilters(1980, 'movie')).map((c) => c.label)).toEqual(['1980s', 'Rated 7+']);
    expect(F.activeDecade(decadeFilters(1980, 'movie'))).toBe(1980);
    expect(F.browseTitle(decadeFilters(1980, 'movie'))).toBe('The 1980s');
    expect(F.describe(decadeFilters(1980, 'tv'))).toBe('The 1980s · Shows');
    // The decade the Released control offers is the same years, so the control shows it chosen.
    expect(F.chosen(F.whenChoices(2026), decadeFilters(1980, 'movie'), ['from', 'to', 'recent'], undefined).value).toBe('d1980');
    // Other years, or a genre added, and it is a page of Discover like any other.
    expect(F.activeDecade({ from: 1980, to: 1989, rating: 7, genres: [27] })).toBeUndefined();
    expect(F.activeDecade({ from: 1985, to: 1994, rating: 7 })).toBeUndefined();
    expect(F.activeDecade({ from: 1950, to: 1959, rating: 7 })).toBeUndefined();
  });
});

describe('starting points', () => {
  it('are filters and nothing else, each valid for the kind it is offered for', () => {
    for (const kind of ['movie', 'tv'] as const) {
      for (const p of F.presetsFor(kind)) {
        const set = F.applyPreset({ kind: kind === 'tv' ? 'tv' : undefined }, p);
        expect(F.isNarrowed(set), `${p.id} for ${kind}`).toBe(true);
        expect(F.activePreset(set)?.id, `${p.id} for ${kind}`).toBe(p.id);
      }
    }
    expect(F.presetsFor('tv').some((p) => p.id === 'short')).toBe(false);
  });

  it('replace the other filters but keep Movies or Shows and where to watch', () => {
    const fresh = F.PRESETS.find((p) => p.id === 'fresh')!;
    const set = F.applyPreset({ kind: 'tv', genres: [18], rating: 8, providers: [8], region: 'GB' }, fresh);
    expect(set).toEqual({ kind: 'tv', recent: 30, providers: [8], region: 'GB' });
    expect(F.activePreset(set)?.id).toBe('fresh');
    expect(F.activePreset({ ...set, rating: 7 })).toBeUndefined();
    expect(F.activePreset({})).toBeUndefined();
  });
});

describe('the country for where to watch', () => {
  it('comes from the system languages, the first that names or implies one', () => {
    expect(F.defaultRegion(['en-GB', 'en'])).toBe('GB');
    expect(F.defaultRegion(['fr'])).toBe('FR');
    expect(F.defaultRegion(['es-419', 'pt-BR'])).toBe('BR');
    expect(F.defaultRegion([])).toBe('US');
    expect(F.defaultRegion(['not a tag'])).toBe('US');
  });
});

describe('surprise me', () => {
  const hit = (tmdbId: number, more: Partial<TitleHit> = {}): TitleHit => ({ tmdbId, kind: 'movie', type: 'movie', name: `T${tmdbId}`, rating: 7, votes: 500, popularity: 10, backdrop: '/b.jpg', genres: [], ...more });

  it('draws from the filters with a floor under them, most popular first', () => {
    expect(F.surpriseFilters({ genres: [27], sort: 'newest' })).toEqual({ genres: [27], rating: 6.5, votesMin: 200 });
    expect(F.surpriseFilters({ kind: 'tv', rating: 8 })).toEqual({ kind: 'tv', rating: 8, votesMin: 100 });
    // A set that asks for lesser known titles keeps its own range.
    expect(F.surpriseFilters({ rating: 7.5, votesMin: 150, votesMax: 1500 })).toEqual({ rating: 7.5, votesMin: 150, votesMax: 1500 });
  });

  it('picks a page within reach that has not been drawn from', () => {
    expect(F.surprisePage(3, new Set(), 0)).toBe(1);
    expect(F.surprisePage(3, new Set(), 0.99)).toBe(3);
    expect(F.surprisePage(3, new Set([1, 3]), 0.5)).toBe(2);
    expect(F.surprisePage(3, new Set([1, 2, 3]), 0.5)).toBeNull();
    expect(F.surprisePage(0, new Set(), 0.5)).toBeNull();
    // Never deeper than the best known two hundred.
    expect(F.surprisePage(500, new Set(), 0.999)).toBe(F.SURPRISE_PAGES);
  });

  it('shows each title once, and something unwatched while there is any', () => {
    const pool = [hit(1), hit(2), hit(3, { backdrop: undefined, poster: undefined })];
    const watched = (h: TitleHit) => h.tmdbId === 1;
    expect(F.pickSurprise(pool, new Set(), watched, 0)?.tmdbId).toBe(2);
    expect(F.pickSurprise(pool, new Set(), watched, 0.99)?.tmdbId).toBe(2);
    // Only the watched one is left: better that than nothing.
    expect(F.pickSurprise(pool, new Set([2]), watched, 0.5)?.tmdbId).toBe(1);
    // A title with no picture cannot be featured.
    expect(F.pickSurprise(pool, new Set([1, 2]), watched, 0.5)).toBeNull();
  });
});
