import { describe, expect, it, vi } from 'vitest';

// Nothing here asks TMDB for anything: the requests are only written out and read.
vi.mock('../../meta/tmdb', () => ({ tmdb: async () => ({ results: [] }), tmdbImage: () => undefined }));

const { discoverRequest } = await import('../../meta/tmdbSources');
const { sameRoute } = await import('../../nav/router');
const { sourceKey } = await import('../../state/collections');
const F = await import('../discover/filters');
const { genresOf, KID_GENRE } = await import('./genres');
const { decadeFilters, decadesUntil, FIRST_DECADE, KEYWORDS, keywordName, themeFilters, themesFor, THEMES } = await import('./themes');
type Kind = import('./genres').Kind;
type DiscoverFilters = import('../../nav/router').DiscoverFilters;

const KINDS: Kind[] = ['movie', 'tv'];

/** Every theme set there is: a theme, a kind, and the filters its tile opens. */
const sets = THEMES.flatMap((theme) => KINDS.filter((kind) => theme[kind]).map((kind) => ({ theme, kind, filters: themeFilters(theme, kind)!, label: `${theme.id} (${kind})` })));

/** The parameters TMDB's /discover knows among the ones the filters can write. */
const DISCOVER_PARAMS = new Set([
  'page',
  'sort_by',
  'with_genres',
  'without_genres',
  'with_keywords',
  'without_keywords',
  'primary_release_date.gte',
  'primary_release_date.lte',
  'first_air_date.gte',
  'first_air_date.lte',
  'vote_average.gte',
  'vote_count.gte',
  'with_runtime.lte',
  'with_original_language',
  'certification_country',
  'certification.lte',
]);

describe('the themes', () => {
  it('are a generous set for movies and for shows, each with a name of its own', () => {
    expect(themesFor('movie').length).toBeGreaterThanOrEqual(30);
    expect(themesFor('tv').length).toBeGreaterThanOrEqual(30);
    expect(themesFor('movie').length).toBeLessThanOrEqual(45);
    expect(themesFor('tv').length).toBeLessThanOrEqual(45);
    const unique = (values: string[]) => new Set(values.map((v) => v.toLowerCase())).size === values.length;
    expect(unique(THEMES.map((t) => t.id))).toBe(true);
    expect(unique(THEMES.map((t) => t.name))).toBe(true);
    expect(unique(THEMES.map((t) => t.about))).toBe(true);
    for (const t of THEMES) {
      expect(t.movie || t.tv, t.id).toBeTruthy();
      expect(t.name.trim().length, t.id).toBeGreaterThan(2);
      // A tile holds two lines of its name.
      expect(t.name.length, t.id).toBeLessThanOrEqual(24);
      expect(t.about.length, t.id).toBeLessThanOrEqual(30);
      expect(t.hue >= 0 && t.hue < 360, t.id).toBe(true);
    }
  });

  it('are each written the way Discover writes filters, so nothing of a theme is lost on the way there', () => {
    for (const { filters, label } of sets) {
      const written = F.normalize(filters);
      // Nothing dropped, nothing reordered: a genre the kind does not have, an unsorted list or a value out of range would be.
      expect(written, label).toEqual(JSON.parse(JSON.stringify(filters)));
      expect(F.isNarrowed(filters), label).toBe(true);
      // Every theme says how its titles are ordered and sets a floor under their score.
      expect(written.sort, label).toBe('votes');
      expect(written.rating, label).toBeGreaterThanOrEqual(6);
      // Where to watch is the user's to add.
      expect(written.providers, label).toBeUndefined();
    }
  });

  it('use only genres their kind has', () => {
    for (const { kind, filters, label } of sets) {
      const known = new Set(genresOf(kind).map((g) => g.id));
      for (const g of [...(filters.genres ?? []), ...(filters.notGenres ?? [])]) expect(known.has(g), `${label}: genre ${g}`).toBe(true);
    }
  });

  it('use only keywords that are listed with their TMDB names, and list none that is not used', () => {
    const used = new Set<number>();
    for (const { filters, label } of sets) {
      for (const k of [...(filters.keywords ?? []), ...(filters.notKeywords ?? [])]) {
        used.add(k);
        expect(keywordName(k), `${label}: keyword ${k}`).toBeTruthy();
      }
    }
    expect(Object.keys(KEYWORDS).map(Number).filter((k) => !used.has(k))).toEqual([]);
    for (const name of Object.values(KEYWORDS)) expect(name).toBe(name.trim().toLowerCase());
  });

  it('each stand for one valid /discover request of their kind', () => {
    for (const { kind, filters, label } of sets) {
      const { kind: asked, params } = discoverRequest(F.toSource(filters), 1);
      expect(asked, label).toBe(kind);
      for (const [name, value] of Object.entries(params)) {
        expect(DISCOVER_PARAMS.has(name), `${label}: ${name}`).toBe(true);
        expect(value, `${label}: ${name}`).toMatch(/^[\w.|,-]+$/);
      }
      expect(params.sort_by, label).toBe('vote_count.desc');
      // Dates belong to the kind: a film's release, a show's first episode.
      const dates = Object.keys(params).filter((p) => p.includes('date'));
      for (const d of dates) expect(d.startsWith(kind === 'tv' ? 'first_air_date' : 'primary_release_date'), `${label}: ${d}`).toBe(true);
      // Any one of a theme's keywords will do, and none of the ones it rules out.
      if (filters.keywords) expect(params.with_keywords, label).toBe(filters.keywords.join('|'));
      if (filters.notKeywords) expect(params.without_keywords, label).toBe(filters.notKeywords.join(','));
      if (filters.notGenres) expect(params.without_genres, label).toBe(filters.notGenres.join(','));
    }
  });

  it('are each a page of their own: no two tiles open the same filters, request or saved row', () => {
    for (const kind of KINDS) {
      const of = sets.filter((s) => s.kind === kind);
      const routes = of.map((s) => JSON.stringify(F.discoverRoute(s.filters)));
      expect(new Set(routes).size, kind).toBe(of.length);
      const requests = of.map((s) => JSON.stringify(discoverRequest(F.toSource(s.filters), 1).params));
      expect(new Set(requests).size, kind).toBe(of.length);
      const rows = of.map((s) => sourceKey(F.toSource(s.filters, { title: s.theme.name })));
      expect(new Set(rows).size, kind).toBe(of.length);
    }
    // And a theme's movies and its shows are two pages.
    for (const t of THEMES.filter((t) => t.movie && t.tv)) expect(sameRoute(F.discoverRoute(themeFilters(t, 'movie')), F.discoverRoute(themeFilters(t, 'tv'))), t.id).toBe(false);
  });

  it('are found again from the filters their tile opens, and from no decade or starting point', () => {
    for (const { theme, kind, filters, label } of sets) {
      expect(F.activeTheme(filters)?.id, label).toBe(theme.id);
      expect(F.browseTitle(filters), label).toBe(theme.name);
      expect(F.describe(filters), label).toBe(`${theme.name} · ${kind === 'tv' ? 'Shows' : 'Movies'}`);
      expect(F.activeDecade(filters), label).toBeUndefined();
      expect(F.activePreset(filters), label).toBeUndefined();
      // Through the route and back, as the page reads it.
      expect(F.activeTheme(F.normalize(JSON.parse(JSON.stringify(F.discoverRoute(filters))).filters))?.id, label).toBe(theme.id);
    }
  });

  it('show every part of themselves as a chip that can be taken away', () => {
    for (const { filters, label } of sets) {
      const chips = F.activeChips(filters);
      expect(chips.length, label).toBeGreaterThan(0);
      for (const c of chips) {
        // In words, never a bare number.
        expect(c.label, label).not.toMatch(/keyword \d|genre \d|Genre \d/);
        expect(F.sameFilters(c.without, filters), `${label}: ${c.label}`).toBe(false);
      }
      // Chip after chip, nothing is left but the order.
      let left: DiscoverFilters = F.normalize(filters);
      for (let i = 0; i < 20 && F.activeChips(left).length; i++) left = F.activeChips(left)[0].without;
      expect(F.isNarrowed({ ...left, sort: undefined }), label).toBe(false);
    }
  });

  it('carry a picture that is a TMDB image path, one per tile', () => {
    for (const kind of KINDS) {
      const art = themesFor(kind).map((t) => t[kind]!.art);
      for (const path of art) expect(path).toMatch(/^\/[A-Za-z0-9]+\.jpg$/);
      expect(new Set(art).size, kind).toBe(art.length);
    }
  });
});

describe('the themes a Kids profile is offered', () => {
  it('are some of the themes, for movies and for shows, and never one made of horror, crime or war', () => {
    const grownUp = new Set([27, 53, 80, 10752, 10768]);
    for (const kind of KINDS) {
      const kids = themesFor(kind, true);
      const all = themesFor(kind);
      expect(kids.length, kind).toBeGreaterThanOrEqual(4);
      expect(kids.length, kind).toBeLessThan(all.length);
      for (const t of kids) {
        expect(all.includes(t), t.id).toBe(true);
        for (const g of t[kind]!.filters.genres ?? []) expect(grownUp.has(g), `${t.id}: genre ${g}`).toBe(false);
      }
    }
    // A theme is only marked for a kind it exists for.
    for (const t of THEMES) for (const kind of t.kids ?? []) expect(t[kind], `${t.id} (${kind})`).toBeTruthy();
    // The order is the tiles' own, with the others left out.
    expect(themesFor('movie', true).map((t) => t.id)).toEqual(themesFor('movie').filter((t) => t.kids?.includes('movie')).map((t) => t.id));
  });

  it('are asked for inside what a Kids profile may see, and never rule that out', () => {
    for (const kind of KINDS) {
      for (const t of themesFor(kind, true)) {
        const { params } = discoverRequest(F.toSource(themeFilters(t, kind), { kids: true }), 1);
        const genres = params.with_genres.split(',').map(Number);
        expect(genres.includes(KID_GENRE[kind]), t.id).toBe(true);
        expect((params.without_genres ?? '').split(',').map(Number).includes(KID_GENRE[kind]), t.id).toBe(false);
        if (kind === 'movie') expect(params['certification.lte'], t.id).toBe('PG');
        // The theme itself is still asked for.
        if (t[kind]!.filters.keywords) expect(params.with_keywords, t.id).toBe(t[kind]!.filters.keywords!.join('|'));
      }
    }
  });
});

describe('decades', () => {
  it('run from this one back to the 1960s', () => {
    expect(decadesUntil(2026)).toEqual([2020, 2010, 2000, 1990, 1980, 1970, 1960]);
    expect(decadesUntil(2029)).toEqual(decadesUntil(2020));
    // A new decade gets its tile the year it starts.
    expect(decadesUntil(2030)[0]).toBe(2030);
    expect(decadesUntil(2030)).toHaveLength(8);
    expect(decadesUntil(1960)).toEqual([FIRST_DECADE]);
  });

  it('are each their ten years and no more, for movies and for shows', () => {
    for (const kind of KINDS) {
      for (const d of decadesUntil(2026)) {
        const f = F.normalize(decadeFilters(d, kind));
        expect([f.from, f.to]).toEqual([d, d + 9]);
        expect(F.whenLabel(f)).toBe(`${d}s`);
        const { params } = discoverRequest(F.toSource(f), 1);
        const date = kind === 'tv' ? 'first_air_date' : 'primary_release_date';
        expect(params[`${date}.gte`]).toBe(`${d}-01-01`);
        expect(params[`${date}.lte`]).toBe(`${d + 9}-12-31`);
        expect(params.sort_by).toBe('vote_count.desc');
        expect(F.activeDecade(f)).toBe(d);
        expect(F.activeTheme(f)).toBeUndefined();
      }
    }
    // Neighbouring decades share no year.
    const years = decadesUntil(2026).flatMap((d) => [d, d + 9]);
    expect(new Set(years).size).toBe(years.length);
  });
});
