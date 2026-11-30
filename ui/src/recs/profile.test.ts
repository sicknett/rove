import { describe, expect, it } from 'vitest';
import { franchisesOf, genreLean, laneTitle, laneWords, newSeason, niceDate, peopleAffinity, seriesName, tasteLanes, tasteNorms, watchesFamily, type FactEntry, type Person, type TitleFacts } from './profile';
import type { Genre, GenreAffinity } from './taste';

const G: Record<string, Genre> = {
  horror: { id: 27, name: 'Horror' },
  thriller: { id: 53, name: 'Thriller' },
  action: { id: 28, name: 'Action' },
  adventure: { id: 12, name: 'Adventure' },
  crime: { id: 80, name: 'Crime' },
  drama: { id: 18, name: 'Drama' },
  comedy: { id: 35, name: 'Comedy' },
  mystery: { id: 9648, name: 'Mystery' },
  animation: { id: 16, name: 'Animation' },
  scifi: { id: 878, name: 'Science Fiction' },
  sff: { id: 10765, name: 'Sci-Fi & Fantasy' },
  aa: { id: 10759, name: 'Action & Adventure' },
  doc: { id: 99, name: 'Documentary' },
  family: { id: 10751, name: 'Family' },
};

let next = 1;
const entry = (kind: 'movie' | 'tv', name: string, genres: Genre[], weight = 1, facts: Partial<TitleFacts> = {}): FactEntry => ({ kind, id: next++, name, weight, at: next, facts: { genres, language: 'en', ...facts } });
const purge = { id: 256322, name: 'The Purge Collection' };

describe('the kinds of title a profile watches', () => {
  it('finds the pair of genres that repeats, and names it after its strongest titles', () => {
    const lanes = tasteLanes([
      entry('movie', 'Pearl', [G.horror, G.thriller], 0.9),
      entry('movie', 'Sinister', [G.horror, G.thriller], 0.4),
      entry('tv', 'Sons of Anarchy', [G.crime, G.drama], 0.8),
      entry('tv', 'The Day of the Jackal', [G.crime, G.drama], 0.6),
    ]);
    expect(lanes.map((l) => `${l.kind} ${laneWords(l)}`)).toEqual(['movie horror thriller', 'tv crime drama']);
    expect(lanes[0].examples).toEqual(['Pearl', 'Sinister']);
    expect(lanes[0].language).toBe('en');
  });

  it('needs two different works: one film, or five films of one series, is not a habit', () => {
    expect(tasteLanes([entry('movie', 'Pearl', [G.horror, G.thriller])])).toEqual([]);
    const series = ['Anarchy', 'Election Year', 'The First Purge', 'The Forever Purge'].map((n) => entry('movie', n, [G.horror, G.thriller, G.action], 1, { collection: purge }));
    expect(tasteLanes(series)).toEqual([]);
    // With one more film of that kind it is a habit, and the series is one of its two works.
    const lanes = tasteLanes([...series, entry('movie', 'Pearl', [G.horror, G.thriller], 0.5)]);
    expect(lanes.map(laneTitle)).toEqual(['Horror thriller movies']);
    expect(lanes[0].examples).toEqual(['The Purge', 'Pearl']);
  });

  it('gives no two rows of one type a genre in common', () => {
    const lanes = tasteLanes([
      entry('movie', 'A', [G.horror, G.thriller], 1),
      entry('movie', 'B', [G.horror, G.thriller], 1),
      entry('movie', 'C', [G.horror, G.mystery], 0.9),
      entry('movie', 'D', [G.horror, G.mystery], 0.9),
      entry('movie', 'E', [G.action, G.comedy], 0.5),
      entry('movie', 'F', [G.action, G.comedy], 0.5),
    ]);
    // Horror mysteries would be the horror row over again; action comedies are something else,
    // and so is mystery by itself.
    expect(lanes.map(laneTitle)).toEqual(['Horror thriller movies', 'Action comedy movies', 'Mystery movies']);
  });

  it('tells anime from other animation by its language, and keeps it in a lane of its own', () => {
    const lanes = tasteLanes([
      entry('tv', 'Frieren', [G.animation, G.aa, G.sff], 0.7, { language: 'ja' }),
      entry('tv', 'Fate/Zero', [G.animation, G.aa, G.sff], 0.6, { language: 'ja' }),
      entry('tv', 'Silo', [G.sff, G.drama], 0.5),
      entry('tv', 'Game of Thrones', [G.sff, G.drama], 0.9),
    ]);
    expect(lanes.map(laneTitle)).toEqual(['Anime series', 'Sci-fi & fantasy drama shows']);
    expect(lanes.find((l) => l.anime)).toMatchObject({ language: 'ja', examples: ['Frieren', 'Fate/Zero'] });
    // The anime did not count towards "animated action & adventure": that would be the same row again.
    expect(lanes.filter((l) => l.genres.some((g) => g.id === G.aa.id))).toEqual([]);
  });

  it('falls back to a single genre when no pair repeats', () => {
    const lanes = tasteLanes([entry('movie', 'A', [G.doc]), entry('movie', 'B', [G.doc])]);
    expect(lanes.map(laneTitle)).toEqual(['Documentaries']);
  });

  it('counts Drama and Comedy for less: they are on nearly everything', () => {
    const lanes = tasteLanes([
      entry('tv', 'A', [G.crime, G.drama, G.mystery], 1),
      entry('tv', 'B', [G.crime, G.drama, G.mystery], 1),
    ]);
    expect(laneWords(lanes[0])).toBe('crime mystery');
  });

  it('puts the lane in words the way people say it', () => {
    const words = (...genres: Genre[]) => laneWords({ genres });
    expect(words(G.thriller, G.horror)).toBe('horror thriller');
    expect(words(G.drama, G.comedy)).toBe('comedy drama');
    expect(words(G.comedy, G.action)).toBe('action comedy');
    expect(words(G.drama, G.thriller)).toBe('dramatic thriller');
    expect(words(G.horror, G.scifi)).toBe('sci-fi horror');
    expect(words(G.adventure, G.action)).toBe('action & adventure');
    expect(words(G.scifi)).toBe('sci-fi');
    expect(laneTitle({ kind: 'movie', genres: [G.animation], anime: true })).toBe('Anime movies');
    expect(laneTitle({ kind: 'tv', genres: [G.comedy] })).toBe('Comedy shows');
  });
});

describe('the people a profile returns to', () => {
  const p = (id: number, name: string, job: Person['job'] = 'cast'): Person => ({ id, name, job });

  it('wants someone behind two different works, and says which', () => {
    const people = peopleAffinity([
      entry('tv', 'American Horror Story', [G.drama], 0.8, { people: [p(1, 'Ryan Murphy', 'creator'), p(2, 'Evan Peters')] }),
      entry('tv', 'Monster', [G.crime], 0.5, { people: [p(1, 'Ryan Murphy', 'creator'), p(2, 'Evan Peters')] }),
      entry('movie', 'Pearl', [G.horror], 0.7, { people: [p(3, 'Mia Goth')] }),
    ]);
    // The creator shaped both more than one of their leads did.
    expect(people.map((x) => `${x.name} (${x.job})`)).toEqual(['Ryan Murphy (creator)', 'Evan Peters (cast)']);
    expect(people[0].works).toEqual(['American Horror Story', 'Monster']);
  });

  it('does not count the cast of a film series once per sequel', () => {
    const series = ['Anarchy', 'Election Year'].map((n) => entry('movie', n, [G.horror], 1, { collection: purge, people: [p(9, 'Frank Grillo')] }));
    expect(peopleAffinity(series)).toEqual([]);
  });
});

describe('film series', () => {
  it('lists the series the profile watched something of, with the films it saw', () => {
    const a = entry('movie', 'Ocean’s Eleven', [G.crime], 0.3, { collection: { id: 304, name: "Ocean's Collection" } });
    const b = entry('movie', 'Ocean’s Twelve', [G.crime], 0.3, { collection: { id: 304, name: "Ocean's Collection" } });
    const c = entry('movie', 'Anarchy', [G.horror], 0.9, { collection: purge });
    const series = franchisesOf([a, b, c, entry('movie', 'Pearl', [G.horror]), entry('tv', 'Silo', [G.drama])]);
    expect(series.map((f) => f.name)).toEqual(['The Purge', "Ocean's"]);
    expect(series[1].watched).toEqual([a.id, b.id]);
  });

  it('drops the word that only says it is a series', () => {
    expect(seriesName('The Purge Collection')).toBe('The Purge');
    expect(seriesName('The Lord of the Rings Collection')).toBe('The Lord of the Rings');
    expect(seriesName('Collection')).toBe('Collection');
  });
});

describe('what the profile’s titles are like', () => {
  it('takes the middle vote count and the lower-quarter rating, by type', () => {
    const films = [9000, 6900, 5600, 4300, 2800].map((votes, i) => entry('movie', `F${i}`, [G.horror], 1, { votes, rating: 6 + i * 0.2 }));
    expect(tasteNorms(films, 'movie')).toEqual({ votes: 5600, rating: 6.2 });
    expect(tasteNorms(films, 'tv')).toBeUndefined();
    expect(tasteNorms(films.slice(0, 2), 'movie')).toBeUndefined();
  });

  it('knows a profile that watches family titles from one that does not', () => {
    const a = (id: number, score: number): GenreAffinity => ({ kind: 'movie', id, name: String(id), score });
    expect(watchesFamily([a(27, 3), a(53, 2)])).toBe(false);
    expect(watchesFamily([a(27, 3), a(10751, 1)])).toBe(true);
    expect(watchesFamily([])).toBe(false);
  });
});

describe('how well a title fits the profile’s genres', () => {
  const affinities: GenreAffinity[] = [
    { kind: 'movie', id: 27, name: 'Horror', score: 2 },
    { kind: 'movie', id: 53, name: 'Thriller', score: 1 },
    { kind: 'tv', id: 10765, name: 'Sci-Fi & Fantasy', score: 1.5 },
  ];
  const lean = genreLean(affinities);

  it('is highest for the genres watched most, and low for ones never watched', () => {
    expect(lean({ kind: 'movie', genres: [27, 53] })).toBeCloseTo(0.75);
    expect(lean({ kind: 'movie', genres: [27] })).toBe(1);
    expect(lean({ kind: 'movie', genres: [10749] })).toBe(0);
  });

  it('carries a genre over to the other type at half strength', () => {
    // Horror films say something about horror shows; fantasy shows about fantasy films.
    expect(lean({ kind: 'tv', genres: [27] })).toBeGreaterThan(0);
    expect(lean({ kind: 'movie', genres: [14] })).toBeGreaterThan(0);
    expect(lean({ kind: 'movie', genres: [14] })).toBeLessThan(lean({ kind: 'movie', genres: [27] }));
  });

  it('is neither for nor against a title with no genres, or with no profile', () => {
    expect(lean({ kind: 'movie', genres: [] })).toBe(0.5);
    expect(genreLean([])({ kind: 'tv', genres: [18] })).toBe(0.5);
  });
});

describe('a new season', () => {
  const seasons = [
    { n: 1, date: '2024-03-01', episodes: 10 },
    { n: 2, date: '2026-09-24', episodes: 13 },
    { n: 3, date: '2027-02-01', episodes: 8 },
  ];

  it('is the next one after what was watched, out within the last few months', () => {
    expect(newSeason(seasons, 1, '2026-11-30')).toMatchObject({ n: 2 });
    // Already in it: nothing new, Continue Watching has the place.
    expect(newSeason(seasons, 2, '2026-11-30')).toBeNull();
    // Not out yet: it cannot be played.
    expect(newSeason(seasons, 2, '2027-01-15')).toBeNull();
    expect(newSeason(seasons, 2, '2027-02-01')).toMatchObject({ n: 3 });
  });

  it('is no longer news after four months, and is not offered to someone seasons behind', () => {
    expect(newSeason(seasons, 1, '2027-03-01')).toBeNull();
    expect(newSeason([...seasons, { n: 4, date: '2027-06-01', episodes: 8 }], 1, '2027-06-10')).toBeNull();
    expect(newSeason(seasons, undefined, '2026-11-30')).toBeNull();
    expect(newSeason([{ n: 2, episodes: 0 }], 1, '2026-11-30')).toBeNull();
  });

  it('writes its date out', () => {
    expect(niceDate('2026-09-24')).toBe('24 September');
    expect(niceDate('2026-01-05')).toBe('5 January');
  });
});
