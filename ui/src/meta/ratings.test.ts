import { beforeEach, describe, expect, it, vi } from 'vitest';

// What goes out to MDBList, and what it answers. No network, and no key but a made-up one.
const requests: string[] = [];
let answer: (url: string) => { status: number; headers?: Record<string, string>; body: string } | Error = () => ({ status: 404, body: '' });
const saved = new Map<string, unknown>();

vi.mock('../lib/native', () => ({
  nativeFetch: vi.fn(async (req: { url: string }) => {
    requests.push(req.url);
    const a = answer(req.url);
    if (a instanceof Error) throw a;
    return { status: a.status, url: req.url, headers: a.headers ?? {}, body: a.body };
  }),
  docs: {
    read: vi.fn(async (name: string) => saved.get(name) ?? null),
    write: vi.fn(async (name: string, value: unknown) => void saved.set(name, JSON.parse(JSON.stringify(value)))),
    remove: vi.fn(async () => undefined),
  },
  secrets: { read: async () => null, write: async () => undefined, remove: async () => undefined },
  debouncedWriter: () => ({ save: () => undefined, flush: async () => undefined }),
  NetworkError: class extends Error {},
}));

const R = await import('./ratings');
const { DEFAULT_SETTINGS } = await import('../state/settings');

/**
 * An MDBList "media info" answer for a film. Written by hand from the fields MDBList's API
 * reference names and the ones its clients read (`ratings[].source/value/score/votes/url`,
 * `ids`), with made-up numbers. It is not a recording of a live answer.
 */
const DUNE = {
  title: 'Dune',
  year: 2021,
  type: 'movie',
  ids: { imdb: 'tt1160419', trakt: 287071, tmdb: 438631, mal: null },
  score: 82,
  ratings: [
    { source: 'imdb', value: 8.0, score: 80, votes: 981234, url: 'https://www.imdb.com/title/tt1160419' },
    { source: 'metacritic', value: 74, score: 74, votes: 67, url: 'https://www.metacritic.com/movie/dune-part-one' },
    { source: 'metacriticuser', value: 7.9, score: 79, votes: 3100, url: null },
    { source: 'trakt', value: 80, score: 80, votes: 70123, url: 'https://trakt.tv/movies/dune-2021' },
    { source: 'tomatoes', value: 83, score: 83, votes: 512, url: 'https://www.rottentomatoes.com/m/dune_2021' },
    { source: 'popcorn', value: 90, score: 90, votes: 10000, url: null },
    { source: 'tmdb', value: 78, score: 78, votes: 13456, url: null },
    { source: 'letterboxd', value: 3.9, score: 78, votes: 2400000, url: 'https://letterboxd.com/film/dune-2021/' },
    { source: 'rogerebert', value: 3.5, score: 70, votes: null, url: null },
    { source: 'myanimelist', value: null, score: null, votes: null, url: null },
  ],
};

const texts = (found: ReturnType<typeof R.parseMdblistRatings>, order?: string[], off?: string[]) => R.shownRatings(found, order, off).map((r) => `${r.source} ${r.text}`);

beforeEach(() => {
  requests.length = 0;
  saved.clear();
  answer = () => ({ status: 404, body: '' });
  R.resetRatingsForTests();
});

describe('reading an MDBList answer', () => {
  it('takes each source it shows, in its own scale, and leaves the rest', () => {
    const found = R.parseMdblistRatings(DUNE);
    expect(found.ratings.map((r) => [r.source, r.value])).toEqual([
      ['imdb', 8],
      ['metacritic', 74],
      ['trakt', 80],
      ['tomatoes', 83],
      ['audience', 90],
      ['tmdb', 78],
      ['letterboxd', 3.9],
    ]);
    // Votes and whole addresses are kept; a missing address is not.
    expect(found.ratings[0]).toEqual({ source: 'imdb', value: 8, votes: 981234, url: 'https://www.imdb.com/title/tt1160419' });
    expect(found.ratings.find((r) => r.source === 'audience')).toEqual({ source: 'audience', value: 90, votes: 10000 });
    expect(found.ids).toEqual({ imdb: 'tt1160419', tmdb: 438631 });
  });

  it('leaves a source with no score out, however "none" is written', () => {
    const none = [null, undefined, '', 'N/A', 0, '0', -1];
    for (const value of none) expect(R.parseMdblistRatings({ ratings: [{ source: 'imdb', value, score: null, votes: null }] }).ratings, String(value)).toEqual([]);
    // A critics' score of nought that people voted for is a real score.
    expect(R.parseMdblistRatings({ ratings: [{ source: 'tomatoes', value: 0, score: 0, votes: 31 }] }).ratings).toEqual([{ source: 'tomatoes', value: 0, votes: 31 }]);
  });

  it('reads numbers sent as text, and a value sent in another scale', () => {
    const found = R.parseMdblistRatings({
      ratings: [
        { source: 'imdb', value: '7.8', score: '78', votes: '120000' },
        // Out of 100 where the source counts to 10, and the other way round: `score` settles it.
        { source: 'tmdb', value: 8.4, score: 84 },
        { source: 'trakt', value: 8.5, score: 85 },
        { source: 'mal', value: 852, score: 85 },
        // No value at all: the score out of 100 stands in.
        { source: 'letterboxd', value: null, score: 76 },
        { source: 'metacritic', score: 81 },
      ],
    });
    expect(texts(found)).toEqual(['imdb 7.8', 'metacritic 81', 'tmdb 84%', 'letterboxd 3.8', 'trakt 85%']);
    expect(found.ratings[0].votes).toBe(120000);
    // 852 fits no scale: left out, not shown as nonsense.
    expect(found.ratings.some((r) => r.source === 'mal')).toBe(false);
    // Without a score to settle it, a number past the source's own scale is taken as out of 100.
    expect(R.nativeValue(10, 84, null)).toBeCloseTo(8.4);
    expect(R.nativeValue(5, 7.8, null)).toBeCloseTo(3.9);
    expect(R.nativeValue(5, 3.9, null)).toBeCloseTo(3.9);
    expect(R.nativeValue(100, 8, 8)).toBe(8);
  });

  it('knows the audience score and MyAnimeList under each name they go by', () => {
    for (const source of ['popcorn', 'audience', 'tomatoesaudience', 'Popcorn']) expect(R.parseMdblistRatings({ ratings: [{ source, value: 88, score: 88 }] }).ratings[0]?.source, source).toBe('audience');
    for (const source of ['myanimelist', 'mal']) expect(R.parseMdblistRatings({ ratings: [{ source, value: 8.52, score: 85 }] }).ratings[0]?.source, source).toBe('mal');
    // Listed twice: the first stands.
    expect(R.parseMdblistRatings({ ratings: [{ source: 'popcorn', value: 88 }, { source: 'audience', value: 12 }] }).ratings).toHaveLength(1);
  });

  it('survives anything that is not an answer', () => {
    for (const raw of [null, undefined, 'nope', 42, [], { ratings: 'x' }, { ratings: [null, 3, 'a', {}] }, { error: 'Not found' }]) expect(R.parseMdblistRatings(raw)).toEqual({ ratings: [], ids: {} });
  });
});

describe('how a score is written', () => {
  it('uses each source’s own form', () => {
    expect(R.formatRating('imdb', 7.84)).toBe('7.8');
    expect(R.formatRating('imdb', 8)).toBe('8.0');
    expect(R.formatRating('tomatoes', 93)).toBe('93%');
    expect(R.formatRating('audience', 87.6)).toBe('88%');
    expect(R.formatRating('metacritic', 81)).toBe('81');
    expect(R.formatRating('tmdb', 78.4)).toBe('78%');
    expect(R.formatRating('letterboxd', 3.94)).toBe('3.9');
    expect(R.formatRating('trakt', 82)).toBe('82%');
    expect(R.formatRating('mal', 8.52)).toBe('8.52');
    expect(R.formatRating('mal', 8.5)).toBe('8.5');
    expect(R.formatRating('mal', 8)).toBe('8.0');
  });

  it('shortens vote counts', () => {
    expect(R.formatVotes(812)).toBe('812');
    expect(R.formatVotes(45300)).toBe('45K');
    expect(R.formatVotes(1234567)).toBe('1.2M');
    expect(R.formatVotes(2000000)).toBe('2M');
    expect(R.formatVotes(24000000)).toBe('24M');
  });
});

describe('the order and the switches', () => {
  const found = R.parseMdblistRatings(DUNE);

  it('shows the sources in the default order until one is set', () => {
    expect(texts(found)).toEqual(['imdb 8.0', 'tomatoes 83%', 'audience 90%', 'metacritic 74', 'tmdb 78%', 'letterboxd 3.9', 'trakt 80%']);
    // The settings' default is that same order.
    expect(DEFAULT_SETTINGS.metadata.ratingOrder).toEqual(R.DEFAULT_RATING_ORDER);
    expect(Object.keys(R.RATING_SOURCES).sort()).toEqual([...R.DEFAULT_RATING_ORDER].sort());
  });

  it('follows the person’s order, and puts a source they never placed after it', () => {
    expect(texts(found, ['letterboxd', 'tomatoes', 'imdb'])).toEqual(['letterboxd 3.9', 'tomatoes 83%', 'imdb 8.0', 'audience 90%', 'metacritic 74', 'tmdb 78%', 'trakt 80%']);
    expect(R.ratingOrder(['trakt', 'nonsense', 'trakt', 7, 'imdb'])).toEqual(['trakt', 'imdb', 'tomatoes', 'audience', 'metacritic', 'tmdb', 'letterboxd', 'mal']);
    expect(R.ratingOrder(null)).toEqual(R.DEFAULT_RATING_ORDER);
  });

  it('leaves out the sources that are switched off, and the ones with no score', () => {
    expect(texts(found, undefined, ['tomatoes', 'audience', 'trakt'])).toEqual(['imdb 8.0', 'metacritic 74', 'tmdb 78%', 'letterboxd 3.9']);
    // MyAnimeList has nothing for this film: it is not there, on or off.
    expect(texts(found).some((t) => t.startsWith('mal'))).toBe(false);
    expect(texts(found, undefined, R.DEFAULT_RATING_ORDER)).toEqual([]);
    expect(R.shownRatings(null, undefined, undefined)).toEqual([]);
  });
});

describe('links to a rating’s own site', () => {
  const movie = { kind: 'movie' as const, imdb: 'tt1160419', tmdb: 438631 };

  it('are made from the ids at hand', () => {
    expect(R.ratingLink('imdb', movie)).toBe('https://www.imdb.com/title/tt1160419/');
    expect(R.ratingLink('tmdb', movie)).toBe('https://www.themoviedb.org/movie/438631');
    expect(R.ratingLink('tmdb', { kind: 'tv', tmdb: 1396 })).toBe('https://www.themoviedb.org/tv/1396');
    expect(R.ratingLink('trakt', movie)).toBe('https://trakt.tv/search/imdb/tt1160419');
    expect(R.ratingLink('letterboxd', movie)).toBe('https://letterboxd.com/tmdb/438631');
    expect(R.ratingLink('letterboxd', { kind: 'movie', imdb: 'tt1160419' })).toBe('https://letterboxd.com/imdb/tt1160419');
    expect(R.ratingLink('mal', { kind: 'tv', mal: 5114 })).toBe('https://myanimelist.net/anime/5114');
  });

  it('are left out when there is no id to make them from', () => {
    expect(R.ratingLink('imdb', { kind: 'movie', tmdb: 1 })).toBeUndefined();
    expect(R.ratingLink('imdb', { kind: 'movie', imdb: 'tmdb:1' })).toBeUndefined();
    expect(R.ratingLink('tmdb', { kind: 'movie', imdb: 'tt1' })).toBeUndefined();
    expect(R.ratingLink('trakt', { kind: 'movie', tmdb: 1 })).toBeUndefined();
    // Letterboxd finds films by id, not shows.
    expect(R.ratingLink('letterboxd', { kind: 'tv', imdb: 'tt0903747', tmdb: 1396 })).toBeUndefined();
    expect(R.ratingLink('mal', { kind: 'tv', imdb: 'tt0903747' })).toBeUndefined();
    // Rotten Tomatoes and Metacritic have no address by id at all.
    expect(R.ratingLink('tomatoes', movie)).toBeUndefined();
    expect(R.ratingLink('audience', movie)).toBeUndefined();
    expect(R.ratingLink('metacritic', movie)).toBeUndefined();
  });

  it('use the address MDBList sent only when it is a secure one on that site', () => {
    expect(R.ratingLink('tomatoes', movie, 'https://www.rottentomatoes.com/m/dune_2021')).toBe('https://www.rottentomatoes.com/m/dune_2021');
    expect(R.ratingLink('metacritic', movie, 'https://www.metacritic.com/movie/dune-part-one')).toBe('https://www.metacritic.com/movie/dune-part-one');
    expect(R.ratingLink('letterboxd', { kind: 'tv' }, 'https://letterboxd.com/film/some-miniseries/')).toBe('https://letterboxd.com/film/some-miniseries/');
    for (const bad of ['http://www.rottentomatoes.com/m/dune_2021', 'https://rottentomatoes.com.example.org/m/x', 'https://example.org/?to=rottentomatoes.com', 'javascript:alert(1)', 'dune_2021', '/m/dune_2021']) {
      expect(R.ratingLink('tomatoes', movie, bad), bad).toBeUndefined();
    }
    // An address on the wrong site falls back to the one made from the id.
    expect(R.ratingLink('trakt', movie, 'https://example.org/trakt')).toBe('https://trakt.tv/search/imdb/tt1160419');
  });
});

describe('asking MDBList', () => {
  const ref = { kind: 'movie' as const, imdb: 'tt1160419', tmdb: 438631 };

  it('asks by IMDb id when there is one, else by TMDB id, as a movie or a show', () => {
    expect(R.ratingsRequest(ref)).toEqual({ path: '/imdb/movie/tt1160419', cacheKey: 'movie:tt1160419' });
    expect(R.ratingsRequest({ kind: 'tv', tmdb: 1396 })).toEqual({ path: '/tmdb/show/1396', cacheKey: 'show:tmdb:1396' });
    expect(R.ratingsRequest({ kind: 'tv', imdb: 'kitsu:1', tmdb: 1396 })?.path).toBe('/tmdb/show/1396');
    expect(R.ratingsRequest({ kind: 'movie' })).toBeNull();
  });

  it('sends one request for a title, then answers from what it kept', async () => {
    answer = () => ({ status: 200, body: JSON.stringify(DUNE) });
    const [a, b] = await Promise.all([R.fetchRatings('k3y', ref), R.fetchRatings('k3y', ref)]);
    expect(requests).toEqual(['https://api.mdblist.com/imdb/movie/tt1160419?apikey=k3y']);
    expect(a).toBe(b);
    expect(texts(a!)[0]).toBe('imdb 8.0');
    await R.fetchRatings('k3y', ref);
    expect(R.ratingsRequestCount()).toBe(1);
    expect(await R.keptRatings(ref)).toEqual(a);
  });

  it('keeps the answer for days across a restart, and asks again once it is old', async () => {
    vi.useFakeTimers();
    try {
      answer = () => ({ status: 200, body: JSON.stringify(DUNE) });
      await R.fetchRatings('k3y', ref);
      await vi.advanceTimersByTimeAsync(2000);
      expect(Object.keys((saved.get('ratings') as { titles: object }).titles)).toEqual(['movie:tt1160419']);
      // ROVE is closed and opened again three days later: nothing is asked.
      R.resetRatingsForTests();
      vi.setSystemTime(Date.now() + 3 * 24 * 3600 * 1000);
      expect(texts((await R.fetchRatings('k3y', ref))!)).toHaveLength(7);
      expect(R.ratingsRequestCount()).toBe(0);
      // Past four days it is asked for once more.
      vi.setSystemTime(Date.now() + 2 * 24 * 3600 * 1000);
      await R.fetchRatings('k3y', ref);
      expect(R.ratingsRequestCount()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('remembers a title MDBList does not know, for a day', async () => {
    answer = () => ({ status: 404, body: '{"error":"Not found"}' });
    expect(await R.fetchRatings('k3y', ref)).toBeNull();
    expect(await R.fetchRatings('k3y', ref)).toBeNull();
    expect(requests).toHaveLength(1);
    expect(await R.keptRatings(ref)).toBeNull();
    expect(await R.keptRatings(ref, Date.now() + 25 * 3600 * 1000)).toBeUndefined();
  });

  it('says so when the key is refused, and never puts the key in what it says', async () => {
    answer = () => ({ status: 401, body: '{"error":"Authentication required."}' });
    const e = await R.fetchRatings('s3cr3t-k3y', ref).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(R.RatingsError);
    expect((e as InstanceType<typeof R.RatingsError>).kind).toBe('key');
    expect(String((e as Error).message)).not.toContain('s3cr3t');
    // A refusal is not remembered as "no ratings": another key asks again.
    answer = () => new Error('connect failed https://api.mdblist.com/imdb/movie/tt1160419?apikey=s3cr3t-k3y');
    const down = await R.fetchRatings('s3cr3t-k3y', ref).catch((x: unknown) => x);
    expect((down as InstanceType<typeof R.RatingsError>).kind).toBe('unreachable');
    expect(String((down as Error).message)).not.toContain('s3cr3t');
    expect(requests).toHaveLength(2);
  });

  it('stops asking when MDBList says the limit is reached, until the time it gives', async () => {
    vi.useFakeTimers();
    try {
      answer = () => ({ status: 429, headers: { 'retry-after': '120' }, body: '{"error":"API rate limit exceeded!"}' });
      const first = await R.fetchRatings('k3y', ref).catch((x: unknown) => x);
      expect((first as InstanceType<typeof R.RatingsError>).kind).toBe('limit');
      // Another title, a minute later: not even asked.
      vi.setSystemTime(Date.now() + 60 * 1000);
      await R.fetchRatings('k3y', { kind: 'tv', tmdb: 1396 }).catch(() => undefined);
      expect(requests).toHaveLength(1);
      // After the wait it is asked again.
      vi.setSystemTime(Date.now() + 61 * 1000);
      answer = () => ({ status: 200, body: JSON.stringify(DUNE) });
      await R.fetchRatings('k3y', ref);
      expect(requests).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives back an old answer when a new one cannot be had', async () => {
    vi.useFakeTimers();
    try {
      answer = () => ({ status: 200, body: JSON.stringify(DUNE) });
      await R.fetchRatings('k3y', ref);
      vi.setSystemTime(Date.now() + 6 * 24 * 3600 * 1000);
      answer = () => ({ status: 503, body: '' });
      expect(texts((await R.fetchRatings('k3y', ref))!)).toHaveLength(7);
      expect(requests).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks nothing without a key or an id', async () => {
    expect(await R.fetchRatings('', ref)).toBeNull();
    expect(await R.fetchRatings('k3y', { kind: 'movie' })).toBeNull();
    expect(requests).toEqual([]);
  });
});
