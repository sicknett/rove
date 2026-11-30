import { beforeEach, describe, expect, it, vi } from 'vitest';

// The language titles are asked for in (meta/tmdb): English unless a test sets another.
const language = vi.hoisted(() => ({ now: 'en-US' }));
vi.mock('../meta/tmdb', () => ({ tmdb: vi.fn(), DEFAULT_TMDB_LANGUAGE: 'en-US', tmdbLanguage: () => language.now }));

import { tmdb } from '../meta/tmdb';
import type { Lane, PersonAffinity } from './profile';
import type { Candidate } from './rank';
import { becauseOf, dayIndex, heroLineup, isoDay, lanesToday, laneWhy, personTitle, personWhy, recipeFor, relatedWhy, restOfSeries, rowLabel, SMART, SMART_KEYS, type RecipeContext, type SavedSeed, type SavedTaste } from './recipes';
import { collectionSource, discoverSource, factsOf, personSource, seedSource, toCandidate, trendingSource, type PersonCredits, type SeedBundle } from './sources';

const ask = vi.mocked(tmdb);
beforeEach(() => ask.mockReset());

const seed = (kind: 'movie' | 'tv', id: number, weight: number, extra: Partial<SavedSeed> = {}): SavedSeed => ({ key: `tt${id}`, kind, id, name: `Seed ${id}`, weight, depth: 1, at: 0, watched: true, ...extra });
const horror: Lane = { kind: 'movie', genres: [{ id: 27, name: 'Horror' }, { id: 53, name: 'Thriller' }], score: 2, language: 'en', examples: ['Pearl', 'Sinister'] };
const crime: Lane = { kind: 'tv', genres: [{ id: 18, name: 'Drama' }, { id: 80, name: 'Crime' }], score: 1.5, examples: ['Sons of Anarchy'] };
const anime: Lane = { kind: 'tv', genres: [{ id: 16, name: 'Animation' }], anime: true, language: 'ja', score: 1.2, examples: ['Frieren'] };
const comedy: Lane = { kind: 'tv', genres: [{ id: 35, name: 'Comedy' }], score: 1, examples: [] };
const murphy: PersonAffinity = { id: 52779, name: 'Ryan Murphy', job: 'creator', score: 2, works: ['American Horror Story', 'Monster'] };
const peters: PersonAffinity = { id: 55089, name: 'Evan Peters', job: 'cast', score: 1.5, works: ['American Horror Story', 'Monster'] };

/** A profile as an older build saved it: seeds, genres and languages, nothing more. */
const plain: SavedTaste = {
  at: 0,
  fingerprint: 'tt1396|tt603',
  seeds: [seed('tv', 1396, 1), seed('movie', 603, 0.8)],
  genres: [
    { kind: 'tv', id: 80, name: 'Crime', score: 1 },
    { kind: 'tv', id: 18, name: 'Drama', score: 0.6 },
    { kind: 'movie', id: 878, name: 'Science Fiction', score: 0.5 },
  ],
  languages: ['en'],
};
/** A profile with everything worked out from a history. */
const taste: SavedTaste = {
  ...plain,
  seeds: [seed('tv', 1396, 1, { name: 'Breaking Bad', season: 1 }), seed('movie', 603, 0.8, { name: 'The Matrix' }), seed('tv', 1413, 0.7, { name: 'American Horror Story', season: 12 })],
  lanes: [horror, crime, anime, comedy],
  people: [murphy, peters],
  franchises: [{ id: 304, name: "Ocean's", watched: [161, 163], score: 0.6, at: 0 }],
  norms: { movie: { votes: 5600, rating: 6.3 } },
};
const newUser: RecipeContext = { taste: null, because: [], kids: false, today: '2026-11-25', profile: 'p1' };
const older: RecipeContext = { ...newUser, taste: plain, because: [{ kind: 'tv', id: 1396, name: 'Breaking Bad' }] };
const regular: RecipeContext = { ...older, taste };

const keys = (key: string, ctx: RecipeContext, wide = false) => recipeFor(key)!.plan(ctx, wide)?.map((s) => s.key) ?? null;
/** The parameters a discover source asks with, read back from its key. */
const params = (sourceKey: string) => Object.fromEntries(sourceKey.replace(/^discover:(movie|tv):/, '').split('&').map((p) => p.split('=') as [string, string]));
const c = (id: number, extra: Partial<Candidate> = {}): Candidate => ({ id, kind: 'tv', name: `T${id}`, poster: '/p.jpg', backdrop: '/b.jpg', rating: 7, votes: 500, popularity: 10, genres: [], ...extra });
const m = (id: number, extra: Partial<Candidate> = {}) => c(id, { kind: 'movie', ...extra });
const ids = (items: Candidate[]) => items.map((x) => x.id);
const bundle = (kind: 'movie' | 'tv', id: number, extra: Partial<SeedBundle> = {}): SeedBundle => ({ kind, id, genres: [], recs: [], similar: [], facts: { genres: [] }, ...extra });
const build = (key: string, ctx: RecipeContext, data: unknown[]) => recipeFor(key)!.build(ctx, data, false);

describe('with no history at all', () => {
  it('has the general rows and none of the personal ones', () => {
    const exists = SMART_KEYS.filter((k) => recipeFor(k)).filter((k) => keys(k, newUser) !== null);
    expect(exists).toEqual([SMART.top10Movies, SMART.newReleases, SMART.top10Shows, SMART.trending]);
  });

  it('asks for trending and the two charts as they are', () => {
    // The charts show the head of the week's list: Trending reads on from there.
    expect(keys(SMART.trending, newUser)).toEqual(['trending:all:2', 'trending:all:3']);
    expect(keys(SMART.top10Movies, newUser)).toEqual(['trending:movie:1']);
    expect(keys(SMART.top10Shows, newUser)).toEqual(['trending:tv:1']);
    // "See all" on a chart reads on.
    expect(keys(SMART.top10Shows, newUser, true)).toEqual(['trending:tv:1', 'trending:tv:2']);
  });

  it('shows new releases without a genre or a language to hold them to', () => {
    const [movie, tv] = keys(SMART.newReleases, newUser)!.map(params);
    expect(movie.with_genres).toBeUndefined();
    expect(movie.with_original_language).toBeUndefined();
    expect(tv.with_genres).toBeUndefined();
    expect(rowLabel(SMART.newReleases, newUser).title).toBe('New releases');
  });
});

describe('the charts and what is trending', () => {
  it('keep a chart to what is out and has been seen', () => {
    const page = [m(1, { date: '2026-12-18', votes: 0 }), m(2, { date: '2026-10-01' }), m(3, { votes: 0 }), m(4)];
    const built = build(SMART.top10Movies, newUser, [page]);
    // A film a month away tops "trending" on its trailer, and cannot be watched.
    expect(ids(built)).toEqual([2, 4]);
    expect(built[0].why).toBe('In this week’s top movies');
  });

  it('keep Trending to what is out, seen by more than a handful, and in a language the profile watches', () => {
    const pages = [[m(1), m(2, { votes: 6 }), c(3, { lang: 'ko' }), c(4, { lang: 'en' }), m(5, { date: '2027-05-01' })], [m(1), m(6)]];
    expect(ids(build(SMART.trending, regular, pages))).toEqual([1, 4, 6]);
    // Without a profile there is no language to hold it to.
    expect(ids(build(SMART.trending, newUser, pages))).toEqual([1, 3, 4, 6]);
    expect(build(SMART.trending, newUser, pages)[0].why).toBe('Trending this week');
  });
});

describe('top picks', () => {
  it('asks once for every seed, and needs two seeds to blend', () => {
    expect(keys(SMART.topPicks, regular)).toEqual(['seed:tv:1396', 'seed:movie:603', 'seed:tv:1413']);
    expect(keys(SMART.topPicks, { ...regular, taste: { ...taste, seeds: taste.seeds.slice(0, 1) } })).toBeNull();
  });

  it('says which watched titles each pick comes from', () => {
    const shared = c(50);
    const data = [bundle('tv', 1396, { recs: [shared, c(51)] }), bundle('movie', 603, { recs: [m(60)] }), bundle('tv', 1413, { recs: [c(70), shared] })];
    const built = build(SMART.topPicks, regular, data);
    expect(built[0]).toMatchObject({ id: 50, why: 'Because you watched Breaking Bad and American Horror Story' });
    expect(built.find((x) => x.id === 60)!.why).toBe('Because you watched The Matrix');
    // The answers are cached: a reason is put on a copy, never on them.
    expect(shared.why).toBeUndefined();
  });

  it('counts nothing under the profile’s floor, and nothing in a language it does not watch', () => {
    // This profile's films have thousands of votes and are rated around 6.3: its floor is 280 votes and 5.9.
    const data = [bundle('tv', 1396, { recs: [c(1, { votes: 21 }), c(2), c(3, { lang: 'tr' })] }), bundle('movie', 603, { recs: [m(4, { votes: 270, rating: 6 }), m(5, { rating: 5.5, votes: 9000 }), m(6, { votes: 300, rating: 6 })] })];
    expect(ids(build(SMART.topPicks, regular, data)).sort()).toEqual([2, 6]);
  });

  it('does not let one type run on along the row', () => {
    const data = [bundle('tv', 1396, { recs: Array.from({ length: 8 }, (_, i) => c(100 + i)) }), bundle('movie', 603, { recs: Array.from({ length: 4 }, (_, i) => m(200 + i)) })];
    const kinds = build(SMART.topPicks, regular, data).map((x) => x.kind[0]).join('');
    expect(kinds).not.toMatch(/tttt|mmmm/);
  });
});

describe('the day’s one pick', () => {
  const data = [bundle('tv', 1396, { recs: Array.from({ length: 12 }, (_, i) => c(100 + i)) }), bundle('movie', 603, { recs: [m(200, { backdrop: undefined })] })];

  it('is one of the best few, the same all day and another tomorrow', () => {
    const today = build(SMART.spotlight, regular, data);
    expect(build(SMART.spotlight, regular, data)[0].id).toBe(today[0].id);
    expect(today).toHaveLength(8);
    // Over a fortnight it is not always the same title.
    const fortnight = Array.from({ length: 14 }, (_, i) => build(SMART.spotlight, { ...regular, today: `2026-11-${String(10 + i).padStart(2, '0')}` }, data)[0].id);
    expect(new Set(fortnight).size).toBeGreaterThan(3);
    expect(today[0].why).toBe('Because you watched Breaking Bad');
  });

  it('needs a backdrop: it is drawn large', () => {
    expect(ids(build(SMART.spotlight, regular, data))).not.toContain(200);
  });

  it('chooses before the ordinary rows, and draws nothing while it loads', () => {
    expect(recipeFor(SMART.spotlight)).toMatchObject({ claims: true, quiet: true, shape: 'spotlight', limit: 1, min: 1 });
  });
});

describe('"Because you watched"', () => {
  it('names the row after its title, and has no row without one', () => {
    expect(rowLabel(SMART.because1, regular).title).toBe('Because you watched Breaking Bad');
    expect(keys(SMART.because1, regular)).toEqual(['seed:tv:1396']);
    expect(keys(SMART.because2, regular)).toBeNull();
    expect(rowLabel(SMART.because2, regular).title).toBe('Because you watched… (second title)');
  });

  it('takes recommendations first, and similar titles only to fill', () => {
    const b = bundle('tv', 1396, { recs: [c(1), c(2)], similar: [c(2), c(3, { votes: 12 }), c(4, { votes: 90 })] });
    const built = build(SMART.because1, regular, [b]);
    // 2 is not repeated, and the similar title hardly anyone voted on is left out.
    expect(ids(built)).toEqual([1, 2, 4]);
    expect(built.every((x) => x.why === 'Because you watched Breaking Bad')).toBe(true);
    expect(build(SMART.because1, regular, [undefined])).toEqual([]);
  });

  it('leaves out the filler: recommendations hardly anyone has seen, or rated poorly', () => {
    const recs = [c(1, { votes: 21, rating: 6.4 }), c(2, { votes: 43, rating: 6.6 }), ...Array.from({ length: 9 }, (_, i) => c(10 + i, { rating: 7.3, votes: 680 })), c(30, { rating: 5.4, votes: 4000 })];
    expect(ids(build(SMART.because1, regular, [bundle('tv', 1396, { recs })]))).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18]);
  });

  it('says it in one line, for one title or two', () => {
    expect(becauseOf(['Pearl'])).toBe('Because you watched Pearl');
    expect(becauseOf(['Pearl', 'Pearl', undefined, 'X', 'Y'])).toBe('Because you watched Pearl and X');
    expect(becauseOf([undefined])).toBeUndefined();
  });
});

describe('the kinds of title the profile watches', () => {
  it('gives the strongest its row every day, and the others turns at the second and third', () => {
    const days = ['2026-11-25', '2026-11-26', '2026-11-27'].map((today) => lanesToday({ ...regular, today }).map((l) => rowLabelOf(l)));
    expect(days.every((d) => d[0] === 'Horror thriller movies' && d.length === 3)).toBe(true);
    // Three days, three different pairs after it.
    expect(new Set(days.map((d) => d.slice(1).join('|'))).size).toBe(3);
    expect(dayIndex('2026-11-26')).toBe(dayIndex('2026-11-25') + 1);
  });
  const rowLabelOf = (l: Lane) => rowLabel(SMART.genre1, { ...regular, taste: { ...taste, lanes: [l] } }).title;

  it('asks for both of a lane’s genres at once, in its language, above the profile’s floor', () => {
    expect(rowLabel(SMART.genre1, regular).title).toBe('Horror thriller movies');
    const pages = keys(SMART.genre1, regular)!;
    expect(pages).toHaveLength(2);
    expect(pages[0]).toMatch(/^discover:movie:/);
    // Family films and animation are kept out of a row that is about neither.
    expect(params(pages[0])).toMatchObject({ with_genres: '27,53', sort_by: 'popularity.desc', 'vote_average.gte': '6.3', 'vote_count.gte': '420', with_original_language: 'en', without_genres: '16,10751', include_adult: 'false', page: '1' });
    // The second page changes with the day: half of what the row draws on is new tomorrow.
    const second = (today: string) => Number(params(keys(SMART.genre1, { ...regular, today })![1]).page);
    expect(new Set(['2026-11-25', '2026-11-26', '2026-11-27'].map(second))).toEqual(new Set([2, 3, 4]));
  });

  it('keeps anime to Japanese animation, and animation out of everything else', () => {
    const only = (lane: Lane) => params(keys(SMART.genre1, { ...regular, taste: { ...taste, lanes: [lane] } })![0]);
    expect(only(anime)).toMatchObject({ with_genres: '16', with_original_language: 'ja', without_genres: '10762' });
    expect(rowLabel(SMART.genre1, { ...regular, taste: { ...taste, lanes: [anime] } }).title).toBe('Anime series');
    expect(only(crime).without_genres).toBe('16,10762');
    // A profile that watches family titles is not kept from them.
    const family: SavedTaste = { ...taste, lanes: [crime], genres: [...taste.genres, { kind: 'tv', id: 10762, name: 'Kids', score: 1 }] };
    expect(params(keys(SMART.genre1, { ...regular, taste: family })![0]).without_genres).toBe('16');
  });

  it('says why in the profile’s own titles', () => {
    expect(laneWhy(horror)).toBe('Because you watch horror thriller movies like Pearl');
    expect(laneWhy(anime)).toBe('Because you watch anime series like Frieren');
    expect(laneWhy(comedy)).toBe('Because you watch comedy shows');
    const built = build(SMART.genre1, regular, [[m(1), m(2)], [m(2), m(3)]]);
    expect(ids(built).sort()).toEqual([1, 2, 3]);
    expect(built[0].why).toBe('Because you watch horror thriller movies like Pearl');
  });

  it('makes do with single genres for a profile saved before lanes were worked out', () => {
    expect(rowLabel(SMART.genre1, older).title).toBe('Crime shows');
    expect(params(keys(SMART.genre1, older)![0])).toMatchObject({ with_genres: '80', 'vote_average.gte': '6.7', 'vote_count.gte': '75', with_original_language: 'en' });
    expect(keys(SMART.genre1, newUser)).toBeNull();
    expect(rowLabel(SMART.genre3, newUser).title).toBe('A kind of title you watch (third)');
  });

  it('has an acclaimed row in a genre of the other type than the first lane, so the two differ', () => {
    expect(rowLabel(SMART.acclaimed, regular).title).toBe('Critically acclaimed crime shows');
    const [first] = keys(SMART.acclaimed, regular)!.map(params);
    expect(first).toMatchObject({ sort_by: 'vote_average.desc', 'vote_average.gte': '8', 'vote_count.gte': '600', with_genres: '80', without_genres: '16,10762' });
    const built = build(SMART.acclaimed, regular, [[c(1, { rating: 8.9, votes: 16000 }), c(2, { rating: 8.1, votes: 900 })], []]);
    expect(built[0]).toMatchObject({ id: 1, why: 'Rated 8.9 by 16,000 people' });
  });

  it('looks for hidden gems where ratings are high and votes are few, in lanes with no row of their own today', () => {
    // Two lanes only: both have rows, and the gems are looked for in both.
    const two: RecipeContext = { ...regular, taste: { ...taste, lanes: [horror, crime] } };
    const [tv, movie] = keys(SMART.hiddenGems, two)!.map(params);
    expect(movie).toMatchObject({ sort_by: 'vote_count.desc', 'vote_average.gte': '7.1', 'vote_count.gte': '300', 'vote_count.lte': '4000', with_genres: '27,53', with_original_language: 'en', without_genres: '16,10751' });
    // Children's shows are not an adult profile's hidden gems.
    expect(tv).toMatchObject({ sort_by: 'vote_count.desc', 'vote_average.gte': '7.6', 'vote_count.gte': '80', 'vote_count.lte': '700', with_genres: '18,80', without_genres: '16,10762' });
    // Four lanes, three of them with rows today: the fourth is where the gems come from first.
    const shown = lanesToday(regular).map((l) => l.genres.map((g) => g.id).join(','));
    const spare = taste.lanes!.map((l) => l.genres.map((g) => g.id).join(',')).filter((g) => !shown.includes(g));
    expect(spare).toHaveLength(1);
    expect(keys(SMART.hiddenGems, regular)!.map(params)[0].with_genres).toBe(spare[0]);
    expect(keys(SMART.hiddenGems, regular)).toHaveLength(2);
    expect(keys(SMART.hiddenGems, newUser)).toBeNull();
    expect(build(SMART.hiddenGems, regular, [[m(1, { rating: 7.7 })], []])[0].why).toBe('Rated 7.7, and little seen');
  });
});

describe('new releases', () => {
  it('keeps to the last sixty days, the profile’s genres and a floor', () => {
    const [movieKey, tvKey] = keys(SMART.newReleases, older)!;
    expect(movieKey).toMatch(/^discover:movie:/);
    // Films by when they came out to watch at home. The shows' genres count for films at half strength.
    expect(params(movieKey)).toMatchObject({ sort_by: 'popularity.desc', region: 'US', with_release_type: '4|5', 'release_date.gte': '2026-09-26', 'release_date.lte': '2026-11-25', 'vote_count.gte': '30', 'vote_average.gte': '5.8', with_genres: '80|878|18', with_original_language: 'en' });
    expect(params(tvKey)).toMatchObject({ sort_by: 'popularity.desc', 'first_air_date.gte': '2026-09-26', 'first_air_date.lte': '2026-11-25', 'vote_count.gte': '10', 'vote_average.gte': '6', with_genres: '80|18|10765' });
    expect(rowLabel(SMART.newReleases, older).title).toBe('New releases you might like');
  });

  it('leads each type with what fits the profile’s genres, in turns', () => {
    const fits = c(1, { genres: [80] });
    const not = c(2, { genres: [10749] });
    const built = build(SMART.newReleases, older, [[m(10, { genres: [10402] }), m(11, { genres: [878] })], [not, fits]]);
    expect(ids(built)).toEqual([11, 1, 10, 2]);
    expect(built[0].why).toBe('New, and in genres you watch');
    expect(ids(build(SMART.newReleases, newUser, [[m(10), m(11)], [not, fits]]))).toEqual([10, 2, 11, 1]);
  });
});

describe('a new season of a show the profile watches', () => {
  const ahs = c(1413, { name: 'American Horror Story' });
  const seasons = [{ n: 12, date: '2023-09-20', episodes: 9 }, { n: 13, date: '2026-09-24', episodes: 13 }];

  it('reads the seeds it already has: nothing more is asked for', () => {
    expect(keys(SMART.newSeasons, regular)).toEqual(['seed:tv:1396', 'seed:tv:1413']);
    expect(keys(SMART.newSeasons, newUser)).toBeNull();
  });

  it('features the show again, although it is watched, and says which season and since when', () => {
    const built = build(SMART.newSeasons, regular, [bundle('tv', 1396, { self: c(1396), seasons: [{ n: 1, date: '2008-01-20', episodes: 7 }] }), bundle('tv', 1413, { self: ahs, seasons })]);
    expect(built).toEqual([{ ...ahs, why: 'Season 13 is out · since 24 September' }]);
    expect(recipeFor(SMART.newSeasons)).toMatchObject({ keepsKnown: true, claims: true, quiet: true, shape: 'wide', min: 1 });
  });

  it('says nothing once the season is old news, or when the show has no card', () => {
    const later: RecipeContext = { ...regular, today: '2027-03-01' };
    expect(build(SMART.newSeasons, later, [undefined, bundle('tv', 1413, { self: ahs, seasons })])).toEqual([]);
    expect(build(SMART.newSeasons, regular, [undefined, bundle('tv', 1413, { seasons })])).toEqual([]);
  });
});

describe('a film series the profile started', () => {
  const parts = [m(161, { name: 'Eleven', date: '2001-12-07' }), m(163, { name: 'Twelve', date: '2004-12-09' }), m(298, { name: 'Thirteen', date: '2007-06-05' }), m(999, { name: 'Fourteen', date: '2028-01-01' })];

  it('offers the films not seen, the one after the last watched first, and says how far the profile got', () => {
    const rest = restOfSeries(parts, [161, 163], "Ocean's", '2026-11-25');
    expect(ids(rest)).toEqual([298]);
    expect(rest[0].why).toBe("You watched 2 of the 3 Ocean's films");
    // Seen the second and third only: the third's sequel would come first, then the first film.
    expect(ids(restOfSeries([...parts, m(500, { date: '2010-01-01' })], [163, 298], 'X', '2026-11-25'))).toEqual([500, 161]);
  });

  it('has nothing for a series seen whole, or one none of whose films is recognised', () => {
    expect(restOfSeries(parts, [161, 163, 298], "Ocean's", '2026-11-25')).toEqual([]);
    expect(restOfSeries(parts, [5], "Ocean's", '2026-11-25')).toEqual([]);
  });

  it('asks for each series once, and takes them in turns', () => {
    const two: RecipeContext = { ...regular, taste: { ...taste, franchises: [...taste.franchises!, { id: 9, name: 'Night', watched: [1], score: 0.4, at: 0 }] } };
    expect(keys(SMART.franchise, two)).toEqual(['collection:304', 'collection:9']);
    expect(ids(build(SMART.franchise, two, [parts, [m(1, { date: '1999-01-01' }), m(2, { date: '2001-01-01' }), m(3, { date: '2003-01-01' })]]))).toEqual([298, 2, 3]);
    expect(keys(SMART.franchise, older)).toBeNull();
    expect(recipeFor(SMART.franchise)).toMatchObject({ claims: true, quiet: true, shape: 'wide', min: 2 });
    // A film the history has as watched counts, though the profile has not been told of it yet:
    // "2 of the 3", not "1 of the 3".
    const more: RecipeContext = { ...regular, taste: { ...taste, franchises: [{ id: 9, name: 'Night', watched: [1], score: 0.4, at: 0 }] }, watchedFilm: (id) => id === 2 };
    const built = build(SMART.franchise, more, [[m(1, { date: '1999-01-01' }), m(2, { date: '2001-01-01' }), m(3, { date: '2003-01-01' })]]);
    expect(built.map((x) => `${x.id}: ${x.why}`)).toEqual(['3: You watched 2 of the 3 Night films']);
  });
});

describe('someone the profile keeps watching', () => {
  it('names the row by what they did', () => {
    expect(personTitle(murphy)).toBe('From Ryan Murphy, creator of American Horror Story');
    expect(personTitle(peters)).toBe('More with Evan Peters');
    expect(personTitle({ name: 'Ti West', job: 'director', works: [] })).toBe('Directed by Ti West');
    expect(personWhy(murphy)).toBe('Ryan Murphy created American Horror Story and Monster');
    expect(personWhy(peters)).toBe('Evan Peters was in American Horror Story and Monster');
    expect(personWhy({ name: 'Ti West', job: 'director', works: ['Pearl'] })).toBe('Ti West directed Pearl');
  });

  it('gives the strongest few turns, a day each', () => {
    const titles = ['2026-11-25', '2026-11-26'].map((today) => rowLabel(SMART.person, { ...regular, today }).title);
    expect(new Set(titles)).toEqual(new Set(['From Ryan Murphy, creator of American Horror Story', 'More with Evan Peters']));
    expect(keys(SMART.person, older)).toBeNull();
    expect(rowLabel(SMART.person, older).title).toBe('More with someone you keep watching');
  });

  it('shows what they made first for a maker, best known first, and nothing obscure or unreleased', () => {
    const day = ['2026-11-25', '2026-11-26'].find((today) => rowLabel(SMART.person, { ...regular, today }).title.startsWith('From'))!;
    const credits: PersonCredits = { made: [c(1, { votes: 900, rating: 8 }), c(2, { votes: 9000, rating: 8.2 }), c(3, { votes: 4 }), c(4, { date: '2027-09-01' })], cast: [c(2), m(5, { votes: 400 })] };
    const built = build(SMART.person, { ...regular, today: day }, [credits]);
    expect(ids(built)).toEqual([2, 1, 5]);
    expect(built[0].why).toBe('Ryan Murphy created American Horror Story and Monster');
  });
});

describe('a title page’s "More like this"', () => {
  it('says when a title is also one of the profile’s own picks, or in a lane it watches', () => {
    const picks = new Set(['movie:7']);
    expect(relatedWhy({ kind: 'movie', id: 7, genres: [] }, taste, picks)).toBe('Also one of your top picks today');
    expect(relatedWhy({ kind: 'movie', id: 8, genres: [53, 27, 9648] }, taste, picks)).toBe('Because you watch horror thriller movies like Pearl');
    expect(relatedWhy({ kind: 'tv', id: 9, genres: [16], lang: 'ja' }, taste, picks)).toBe('Because you watch anime series like Frieren');
  });

  it('says nothing for a title that is there only for being alike', () => {
    expect(relatedWhy({ kind: 'movie', id: 8, genres: [27] }, taste, new Set())).toBeUndefined();
    // Animation in another language is not anime.
    expect(relatedWhy({ kind: 'tv', id: 9, genres: [16], lang: 'en' }, { ...taste, lanes: [anime] }, new Set())).toBeUndefined();
    expect(relatedWhy({ kind: 'tv', id: 9, genres: [80, 18] }, null, new Set())).toBeUndefined();
  });
});

describe('the banner', () => {
  const picks = Array.from({ length: 12 }, (_, i) => m(100 + i, { why: 'Because you watched Pearl' }));
  const fresh = Array.from({ length: 8 }, (_, i) => c(200 + i, { why: 'New, and in genres you watch' }));
  const trending = Array.from({ length: 8 }, (_, i) => m(300 + i, { why: 'Trending this week' }));
  const season = c(1413, { why: 'Season 13 is out · since 24 September' });

  it('leads with a new season of the profile’s show, then mixes its picks with what is new and trending', () => {
    const lineup = heroLineup({ seasons: [season], picks, fresh, trending }, 'p1:2026-11-30');
    expect(lineup).toHaveLength(7);
    expect(lineup[0]).toBe(season);
    const from = (x: Candidate) => (x.id === 1413 ? 'season' : x.id < 200 ? 'pick' : x.id < 300 ? 'fresh' : 'trending');
    expect(lineup.map(from)).toEqual(['season', 'pick', 'fresh', 'pick', 'trending', 'pick', 'fresh']);
    expect(lineup.every((x) => !!x.why)).toBe(true);
  });

  it('is the same all day, and another one tomorrow', () => {
    const a = ids(heroLineup({ seasons: [], picks, fresh, trending }, 'p1:2026-11-30'));
    expect(ids(heroLineup({ seasons: [], picks, fresh, trending }, 'p1:2026-11-30'))).toEqual(a);
    expect(ids(heroLineup({ seasons: [], picks, fresh, trending }, 'p1:2026-12-01'))).not.toEqual(a);
  });

  it('features nothing without a backdrop, and nothing twice', () => {
    const bare = m(100, { backdrop: undefined });
    const lineup = heroLineup({ seasons: [], picks: [bare, m(101), m(102)], fresh: [m(101)], trending: [] }, 's');
    expect(ids(lineup).sort()).toEqual([101, 102]);
  });
});

describe('for a Kids profile', () => {
  const kids: RecipeContext = { ...regular, kids: true };

  it('asks for family titles only', () => {
    const [movie, tv] = keys(SMART.newReleases, kids)!.map(params);
    expect(movie).toMatchObject({ with_genres: '10751', certification_country: 'US', 'certification.lte': 'PG' });
    expect(tv).toMatchObject({ with_genres: '10762' });
    expect(tv.without_genres).toBeUndefined();
    // The lane's own genres, and the Family genre as well.
    expect(params(keys(SMART.genre1, kids)![0])).toMatchObject({ with_genres: '27,53,10751', 'certification.lte': 'PG' });
    expect(params(keys(SMART.genre1, { ...older, kids: true })![0]).with_genres).toBe('80,10762');
  });

  it('takes the charts from discover, which can be filtered', () => {
    const [chart] = keys(SMART.top10Movies, kids)!;
    expect(chart).toMatch(/^discover:movie:/);
    expect(params(chart)).toMatchObject({ sort_by: 'popularity.desc', with_genres: '10751', 'certification.lte': 'PG' });
    expect(keys(SMART.trending, kids)!.every((k) => k.startsWith('discover:'))).toBe(true);
  });
});

describe('sources', () => {
  it('reads a seed in one request: its facts, recommendations and similar titles', async () => {
    ask.mockResolvedValueOnce({
      id: 1413,
      name: 'American Horror Story',
      original_language: 'en',
      poster_path: '/ahs.jpg',
      backdrop_path: '/ahs-b.jpg',
      first_air_date: '2011-10-05',
      vote_average: 8.1,
      vote_count: 6325,
      popularity: 120,
      genres: [{ id: 18, name: 'Drama' }, { id: 9648, name: 'Mystery' }],
      created_by: [{ id: 52779, name: 'Ryan Murphy' }],
      credits: { cast: [{ id: 2, name: 'Second', order: 1 }, { id: 1, name: 'First', order: 0 }, { id: 3, name: 'Third', order: 2 }, { id: 4, name: 'Fourth', order: 3 }, { id: 5, name: 'Fifth', order: 4 }], crew: [{ id: 9, name: 'An episode director', job: 'Director' }] },
      seasons: [{ season_number: 0, air_date: '2012-01-01', episode_count: 3 }, { season_number: 12, air_date: '2023-09-20', episode_count: 9 }, { season_number: 13, air_date: null, episode_count: 0 }],
      recommendations: { results: [{ id: 60059, name: 'Better Call Saul', media_type: 'tv', poster_path: '/a.jpg', vote_average: 8.7, vote_count: 5000, popularity: 90, genre_ids: [80, 18], first_air_date: '2015-02-08', original_language: 'en' }] },
      similar: { results: [{ id: 1, name: 'No poster' }, { id: 2, name: 'Adult', poster_path: '/b.jpg', adult: true }, { id: 3, name: 'Kept', poster_path: '/c.jpg' }] },
    });
    const b = await seedSource('tv', 1413).fetch();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][0]).toBe('/tv/1413');
    // Its keywords come with the same request: what a title of the other type is matched by.
    expect(ask.mock.calls[0][1]).toEqual({ append_to_response: 'credits,recommendations,similar,keywords' });
    expect(b).toMatchObject({ kind: 'tv', id: 1413, name: 'American Horror Story', language: 'en', genres: [{ id: 18, name: 'Drama' }, { id: 9648, name: 'Mystery' }] });
    expect(b.recs).toEqual([{ id: 60059, kind: 'tv', name: 'Better Call Saul', poster: '/a.jpg', backdrop: undefined, date: '2015-02-08', rating: 8.7, votes: 5000, popularity: 90, genres: [80, 18], lang: 'en' }]);
    expect(b.similar.map((s) => s.id)).toEqual([3]);
    // The creator, and the four leads in billing order; a show's episode directors are not who it is known by.
    expect(b.facts).toEqual({
      name: 'American Horror Story',
      genres: [{ id: 18, name: 'Drama' }, { id: 9648, name: 'Mystery' }],
      language: 'en',
      people: [{ id: 52779, name: 'Ryan Murphy', job: 'creator' }, { id: 1, name: 'First', job: 'cast' }, { id: 2, name: 'Second', job: 'cast' }, { id: 3, name: 'Third', job: 'cast' }, { id: 4, name: 'Fourth', job: 'cast' }],
      votes: 6325,
      rating: 8.1,
    });
    // The show itself as a card, and its seasons without the specials.
    expect(b.self).toMatchObject({ id: 1413, kind: 'tv', name: 'American Horror Story', poster: '/ahs.jpg', backdrop: '/ahs-b.jpg', genres: [18, 9648] });
    expect(b.seasons).toEqual([{ n: 12, date: '2023-09-20', episodes: 9 }, { n: 13, episodes: 0 }]);
  });

  it('keeps a film’s series and its director', () => {
    const facts = factsOf('movie', { id: 238636, title: 'The Purge: Anarchy', genres: [{ id: 27, name: 'Horror' }], belongs_to_collection: { id: 256322, name: 'The Purge Collection' }, credits: { cast: [{ id: 81685, name: 'Frank Grillo', order: 0 }], crew: [{ id: 53120, name: 'James DeMonaco', job: 'Director' }, { id: 7, name: 'A producer', job: 'Producer' }] } });
    expect(facts).toEqual({ name: 'The Purge: Anarchy', genres: [{ id: 27, name: 'Horror' }], collection: { id: 256322, name: 'The Purge Collection' }, people: [{ id: 53120, name: 'James DeMonaco', job: 'director' }, { id: 81685, name: 'Frank Grillo', job: 'cast' }] });
  });

  it('takes an id TMDB does not know as a seed with nothing to say', async () => {
    ask.mockResolvedValueOnce(null);
    expect(await seedSource('movie', 5).fetch()).toEqual({ kind: 'movie', id: 5, name: undefined, genres: [], language: undefined, recs: [], similar: [], facts: { genres: [] } });
  });

  it('does not read a seed saved in an older shape', () => {
    const { valid } = seedSource('movie', 5);
    expect(valid!({ kind: 'movie', id: 5, genres: [], recs: [], similar: [] })).toBe(false);
    expect(valid!(bundle('movie', 5))).toBe(true);
    expect(valid!(null)).toBe(false);
  });

  it('asks /trending for the week, and passes a failure on', async () => {
    ask.mockResolvedValueOnce({ results: [{ id: 7, title: 'Film', media_type: 'movie', poster_path: '/f.jpg' }, { id: 8, name: 'Someone', media_type: 'person' }, { id: 9, name: 'Show', media_type: 'tv', poster_path: '/s.jpg' }] });
    const list = await trendingSource('all', 2).fetch();
    expect(ask.mock.calls[0].slice(0, 2)).toEqual(['/trending/all/week', { page: '2' }]);
    expect(list.map((x) => `${x.kind}:${x.id}`)).toEqual(['movie:7', 'tv:9']);
    ask.mockRejectedValueOnce(new Error('HTTP 503'));
    await expect(trendingSource('movie').fetch()).rejects.toThrow('HTTP 503');
  });

  it('names a discover request the same whatever order its parameters come in', async () => {
    const a = discoverSource('movie', { sort_by: 'popularity.desc', with_genres: '80' });
    const b = discoverSource('movie', { with_genres: '80', sort_by: 'popularity.desc' });
    expect(a.key).toBe(b.key);
    expect(discoverSource('tv', { with_genres: '80', sort_by: 'popularity.desc' }).key).not.toBe(a.key);
    ask.mockResolvedValueOnce({ results: [] });
    await a.fetch();
    expect(ask.mock.calls[0].slice(0, 2)).toEqual(['/discover/movie', { include_adult: 'false', sort_by: 'popularity.desc', with_genres: '80', page: '1' }]);
  });

  it('reads a film series oldest first, the films with no date yet last', async () => {
    ask.mockResolvedValueOnce({ parts: [{ id: 3, title: 'Announced', poster_path: '/3.jpg' }, { id: 2, title: 'Second', poster_path: '/2.jpg', release_date: '2014-07-17' }, { id: 1, title: 'First', poster_path: '/1.jpg', release_date: '2013-05-31' }] });
    const parts = await collectionSource(256322).fetch();
    expect(ask.mock.calls[0][0]).toBe('/collection/256322');
    expect(parts.map((p) => `${p.kind}:${p.id}`)).toEqual(['movie:1', 'movie:2', 'movie:3']);
  });

  it('reads what a person is known for, without the small parts and the talk shows', async () => {
    const credit = (id: number, extra: object) => ({ id, poster_path: `/${id}.jpg`, ...extra });
    ask.mockResolvedValueOnce({
      cast: [
        credit(1, { media_type: 'movie', title: 'A lead', order: 1, character: 'Kit' }),
        credit(2, { media_type: 'movie', title: 'A cameo', order: 65, character: 'Quicksilver (uncredited)' }),
        credit(3, { media_type: 'tv', name: 'A regular', episode_count: 13, character: 'Tate' }),
        credit(3, { media_type: 'tv', name: 'A regular', episode_count: 10, character: 'Kyle' }),
        credit(4, { media_type: 'tv', name: 'A guest spot', episode_count: 1, character: 'Oliver' }),
        credit(5, { media_type: 'tv', name: 'A talk show', episode_count: 9, character: 'Self', genre_ids: [10767] }),
        credit(6, { media_type: 'movie', title: 'Far down the bill', order: 14, character: 'Todd' }),
      ],
      crew: [credit(7, { media_type: 'tv', name: 'Created', job: 'Creator' }), credit(8, { media_type: 'tv', name: 'Produced', job: 'Executive Producer' }), credit(9, { media_type: 'movie', title: 'Directed', job: 'Director' }), credit(10, { media_type: 'tv', name: 'An episode', job: 'Director' })],
    });
    const person = await personSource(55089).fetch();
    expect(ask.mock.calls[0][0]).toBe('/person/55089/combined_credits');
    expect(person.cast.map((x) => `${x.kind}:${x.id}`)).toEqual(['movie:1', 'tv:3']);
    expect(person.made.map((x) => `${x.kind}:${x.id}`)).toEqual(['tv:7', 'movie:9']);
  });

  it('makes no card of a person, or of a title without a name', () => {
    expect(toCandidate({ id: 1, media_type: 'person', name: 'A' }, 'movie')).toBeNull();
    expect(toCandidate({ id: 1, poster_path: '/p.jpg' }, 'movie')).toBeNull();
    expect(toCandidate({ id: 1, name: 'Show', poster_path: '/p.jpg' }, 'tv')).toMatchObject({ kind: 'tv', name: 'Show', rating: 0, votes: 0, genres: [] });
  });
});

describe('isoDay', () => {
  it('is the local date', () => {
    expect(isoDay(new Date(2026, 0, 5, 23, 59).getTime())).toBe('2026-01-05');
    expect(isoDay(new Date(2026, 11, 31, 0, 1).getTime())).toBe('2026-12-31');
  });
});
