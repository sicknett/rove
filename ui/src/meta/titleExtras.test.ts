import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/native', () => ({
  nativeFetch: vi.fn(async () => {
    throw new Error('no network in tests');
  }),
  docs: { read: async () => null, write: async () => undefined, remove: async () => undefined },
  secrets: { read: async () => null, write: async () => undefined, remove: async () => undefined },
  debouncedWriter: () => ({ save: () => undefined, flush: async () => undefined }),
  NetworkError: class extends Error {},
}));

const X = await import('./titleExtras');
type TmdbDetails = import('./tmdb').TmdbDetails;

const p = (provider_id: number, provider_name: string, display_priority: number) => ({ provider_id, provider_name, display_priority, logo_path: `/${provider_id}.jpg` });

/** TMDB's `/movie/{id}/watch/providers` answer, cut down to three countries. Made up. */
const PROVIDERS = {
  US: {
    link: 'https://www.themoviedb.org/movie/438631-dune/watch?locale=US',
    flatrate: [p(1899, 'Max', 9), p(8, 'Netflix', 1), p(8, 'Netflix', 1)],
    rent: [p(2, 'Apple TV', 4), p(10, 'Amazon Video', 5)],
    buy: [p(10, 'Amazon Video', 5), p(2, 'Apple TV', 4)],
  },
  GB: {
    link: 'https://www.themoviedb.org/movie/438631-dune/watch?locale=GB',
    flatrate: [p(39, 'Now TV', 3)],
    ads: [p(103, 'All 4', 12)],
    free: [p(538, 'Plex', 20)],
    rent: [p(2, 'Apple TV', 4)],
    buy: [p(3, 'Google Play Movies', 6)],
  },
  DE: { link: 'https://example.org/not-tmdb' },
};

describe('where to watch, by country', () => {
  it('gives the services of the country asked for, biggest first, each once', () => {
    const us = X.selectProviders(PROVIDERS, 'US');
    expect(us.region).toBe('US');
    expect(us.ways.map((w) => [w.way, w.services.map((s) => s.name)])).toEqual([
      ['stream', ['Netflix', 'Max']],
      ['rent', ['Apple TV', 'Amazon Video']],
      ['buy', ['Apple TV', 'Amazon Video']],
    ]);
    expect(us.ways[0].services[0]).toEqual({ id: 8, name: 'Netflix', logo: 'https://image.tmdb.org/t/p/w92/8.jpg' });
    expect(us.link).toBe('https://www.themoviedb.org/movie/438631-dune/watch?locale=US');
    // Renting and buying name the same services there: the page says them once.
    expect(X.sameServices(us.ways[1].services, us.ways[2].services)).toBe(true);
  });

  it('gives another country its own, in a fixed order of ways', () => {
    const gb = X.selectProviders(PROVIDERS, 'gb');
    expect(gb.ways.map((w) => w.way)).toEqual(['stream', 'free', 'ads', 'rent', 'buy']);
    expect(gb.ways.map((w) => X.WATCH_WAY_LABEL[w.way])).toEqual(['Stream', 'Free', 'Free with ads', 'Rent', 'Buy']);
    expect(X.sameServices(gb.ways[3].services, gb.ways[4].services)).toBe(false);
  });

  it('leaves out a service sold as a channel inside another, unless that is all there is', () => {
    const listed = { US: { flatrate: [p(1899, 'Max', 9), p(1825, 'Max Amazon Channel', 10), p(2, 'Apple TV Plus', 2), p(633, 'Paramount+ Roku Premium Channel', 30)], rent: [p(582, 'Paramount+ Amazon Channel', 12)] } };
    const us = X.selectProviders(listed, 'US');
    expect(us.ways[0].services.map((s) => s.name)).toEqual(['Apple TV Plus', 'Max']);
    expect(us.ways[1].services.map((s) => s.name)).toEqual(['Paramount+ Amazon Channel']);
  });

  it('has nothing for a country that is not listed, or lists nothing', () => {
    expect(X.selectProviders(PROVIDERS, 'JP')).toEqual({ region: 'JP', ways: [], link: undefined });
    // Only TMDB's own page is kept as a link.
    expect(X.selectProviders(PROVIDERS, 'DE')).toEqual({ region: 'DE', ways: [], link: undefined });
    expect(X.selectProviders(null, 'US').ways).toEqual([]);
    expect(X.selectProviders({ US: { flatrate: [{ provider_name: 'No id' } as never, { provider_id: 5 } as never] } }, 'US').ways).toEqual([]);
  });
});

describe('reviews', () => {
  const long = 'A careful, patient film that trusts its audience to sit with silence. '.repeat(3);

  it('keeps the first few with something to read, as plain text', () => {
    const raw = [
      { id: 'a', author: 'Ada', created_at: '2021-10-25T09:12:00.000Z', content: `**Stunning.** ${long}\r\n\r\n\r\n\r\n_Go see it_ on the <b>biggest</b> screen.`, author_details: { rating: 9 } },
      { id: 'b', author: '', created_at: '', content: long, author_details: { username: 'grace', rating: null } },
      { id: 'c', author: 'Short', content: 'Meh.' },
      { id: 'd', author: 'Dee', content: long, author_details: { rating: 11 } },
      { id: 'e', author: 'Eve', content: long },
      { id: 'f', author: 'Fay', content: long },
    ];
    const picked = X.pickReviews(raw, 4);
    expect(picked.map((r) => r.author)).toEqual(['Ada', 'grace', 'Dee', 'Eve']);
    expect(picked[0].text.startsWith('Stunning. A careful')).toBe(true);
    expect(picked[0].text.endsWith('\n\nGo see it on the biggest screen.')).toBe(true);
    expect(picked[0].rating).toBe(9);
    expect(picked[0].at).toBe(Date.parse('2021-10-25T09:12:00.000Z'));
    // No date, no rating, a rating out of range: none shown.
    expect(Number.isNaN(picked[1].at)).toBe(true);
    expect(picked[1].rating).toBeUndefined();
    expect(picked[2].rating).toBeUndefined();
  });

  it('is empty when there are none', () => {
    expect(X.pickReviews([])).toEqual([]);
    expect(X.pickReviews(null)).toEqual([]);
    expect(X.pickReviews([{ author: 'x', content: 'ok' }])).toEqual([]);
  });

  it('leaves ordinary punctuation alone', () => {
    expect(X.reviewText('2 * 3 = 6, snake_case_name, and a*b')).toBe('2 * 3 = 6, snake_case_name, and a*b');
  });
});

describe('a title’s videos', () => {
  const v = (key: string, type: string, name: string, extra: object = {}) => ({ key, site: 'YouTube', type, name, official: true, iso_639_1: 'en', ...extra });
  const details = {
    id: 1,
    videos: {
      results: [
        v('feat0000001', 'Featurette', 'Sound of the desert'),
        v('clip0000001', 'Clip', 'The gom jabbar'),
        v('teas0000001', 'Teaser', 'Teaser'),
        v('trailfr0001', 'Trailer', 'Bande-annonce', { iso_639_1: 'fr' }),
        v('trailfan001', 'Trailer', 'Fan cut', { official: false }),
        v('trail000001', 'Trailer', 'Official Trailer'),
        v('trail000001', 'Trailer', 'Official Trailer (again)'),
        v('bts00000001', 'Behind the Scenes', 'On set'),
        v('vimeo000001', 'Trailer', 'On Vimeo', { site: 'Vimeo' }),
        v('bad key!', 'Trailer', 'Broken'),
      ],
    },
  } as TmdbDetails;

  it('lists trailers, teasers, clips and featurettes from YouTube, trailers first', () => {
    const list = X.pickVideos(details);
    expect(list.map((x) => `${x.kind}: ${x.name}`)).toEqual(['Trailer: Official Trailer', 'Trailer: Bande-annonce', 'Trailer: Fan cut', 'Teaser: Teaser', 'Clip: The gom jabbar', 'Featurette: Sound of the desert']);
    expect(list[0]).toEqual({ key: 'trail000001', name: 'Official Trailer', kind: 'Trailer', thumbnail: 'https://i.ytimg.com/vi/trail000001/mqdefault.jpg' });
    expect(X.pickVideos(details, 2)).toHaveLength(2);
  });

  it('is empty for a title with none', () => {
    expect(X.pickVideos(null)).toEqual([]);
    expect(X.pickVideos({ id: 1 } as TmdbDetails)).toEqual([]);
  });
});

describe('the rest of a film series', () => {
  const parts = [
    { id: 3, title: 'The Return', release_date: '2003-12-17', poster_path: '/3.jpg', vote_average: 8.5 },
    { id: 1, title: 'The Fellowship', release_date: '2001-12-19', poster_path: '/1.jpg', backdrop_path: '/1b.jpg', vote_average: 8.4 },
    { id: 9, title: 'Announced, undated', release_date: '' },
    { id: 2, title: 'The Towers', release_date: '2002-12-18', poster_path: null, vote_average: 0 },
    { id: 2, title: 'The Towers (listed twice)', release_date: '2002-12-18' },
    { id: 8, title: 'Next year', release_date: '2099-01-01' },
    { title: 'No id' },
  ];

  it('lists the other films in the order they came out, the undated last', () => {
    const others = X.otherParts(parts, 2, () => false);
    expect(others.map((x) => x.name)).toEqual(['The Fellowship', 'The Return', 'Next year', 'Announced, undated']);
    expect(others[0]).toEqual({ tmdbId: 1, name: 'The Fellowship', released: '2001-12-19', year: '2001', poster: 'https://image.tmdb.org/t/p/w342/1.jpg', background: 'https://image.tmdb.org/t/p/w1280/1b.jpg', rating: 8.4, watched: false });
    expect(others[3]).toMatchObject({ tmdbId: 9, released: undefined, year: undefined, poster: undefined });
  });

  it('marks the ones watched', () => {
    const watched = new Set([1, 2]);
    const others = X.otherParts(parts, 3, (id) => watched.has(id));
    expect(others.map((x) => [x.name, x.watched])).toEqual([
      ['The Fellowship', true],
      ['The Towers', true],
      ['Next year', false],
      ['Announced, undated', false],
    ]);
  });

  it('is empty for a series of one, and reads the series a film belongs to', () => {
    expect(X.otherParts([{ id: 5, title: 'Alone', release_date: '2020-01-01' }], 5, () => true)).toEqual([]);
    expect(X.otherParts(null, 5, () => true)).toEqual([]);
    expect(X.collectionOf({ id: 1, belongs_to_collection: { id: 119, name: ' The Lord of the Rings Collection ' } } as unknown as TmdbDetails)).toEqual({ id: 119, name: 'The Lord of the Rings Collection' });
    expect(X.collectionOf({ id: 1, belongs_to_collection: null } as unknown as TmdbDetails)).toBeNull();
    expect(X.collectionOf(null)).toBeNull();
  });
});
