// The language TMDB is asked in, and which trailer is played: the one place both are decided.

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/native', () => ({
  docs: { read: async () => null, write: async () => undefined, remove: async () => undefined },
  secrets: { read: async () => null, write: async () => undefined, remove: async () => undefined },
  debouncedWriter: () => ({ save: () => undefined, flush: async () => undefined }),
}));

/** Every request as it left: its address and the name its answer is kept under. */
const sent: { url: URL; cacheKey: string }[] = [];
vi.mock('../lib/http', () => ({
  HttpError: class extends Error {},
  getJson: vi.fn(async (url: string, opts: { cacheKey: string }) => {
    sent.push({ url: new URL(url), cacheKey: opts.cacheKey });
    return {};
  }),
}));

const { bestLogo, details, imageLanguages, images, pickTrailer, titleArt, tmdb, tmdbAsk, tmdbDetailsLanguage, tmdbLanguage, TMDB_LANGUAGES, trailerKey, trailerLanguage } = await import('./tmdb');
const { collectionParts, titleProviders, titleReviews } = await import('./titleExtras');
const { fetchTmdbChart, fetchTmdbSource } = await import('./tmdbSources');
const { DEFAULT_SETTINGS, useSettings } = await import('../state/settings');
const { useKeys } = await import('../state/keys');

type Video = NonNullable<Parameters<typeof pickTrailer>[0]>[number];

function choose(patch: { language?: string; trailerLanguage?: string }) {
  const s = structuredClone(DEFAULT_SETTINGS);
  if (patch.language !== undefined) s.metadata.language = patch.language;
  if (patch.trailerLanguage !== undefined) s.appearance.trailerLanguage = patch.trailerLanguage;
  useSettings.setState({ settings: s });
}

beforeEach(() => {
  sent.length = 0;
  useKeys.setState({ tmdbApiKey: 'test-key' });
  choose({});
});

describe('the language TMDB is asked in', () => {
  it('is English until another is chosen, and never something TMDB would not take', () => {
    expect(tmdbLanguage()).toBe('en-US');
    choose({ language: 'de-DE' });
    expect(tmdbLanguage()).toBe('de-DE');
    for (const bad of ['', 'german', 'DE', 'de_DE', '../x']) {
      choose({ language: bad });
      expect(tmdbLanguage(), bad).toBe('en-US');
    }
    // Every language offered is one it takes, and each is offered once.
    for (const l of TMDB_LANGUAGES) {
      choose({ language: l.value });
      expect(tmdbLanguage(), l.value).toBe(l.value);
    }
    expect(new Set(TMDB_LANGUAGES.map((l) => l.value)).size).toBe(TMDB_LANGUAGES.length);
  });

  it('goes out with every request, and names the saved answer, so two languages never share one', async () => {
    await tmdb('/movie/603', { append_to_response: 'credits' });
    choose({ language: 'fr-FR' });
    await tmdb('/movie/603', { append_to_response: 'credits' });
    await tmdbAsk('/search/movie', { query: 'matrix' });
    expect(sent.map((r) => r.url.searchParams.get('language'))).toEqual(['en-US', 'fr-FR', 'fr-FR']);
    expect(sent[0].cacheKey).not.toBe(sent[1].cacheKey);
    expect(sent[1].cacheKey).toContain('language=fr-FR');
    expect(sent[2].cacheKey).toContain('language=fr-FR');
    // The key the request is signed with is never part of the name an answer is kept under.
    for (const r of sent) expect(r.cacheKey).not.toContain('test-key');
  });

  it('is what every function that reads TMDB asks in, whichever file it lives in', async () => {
    choose({ language: 'es-ES' });
    // The title's details, its art, its pictures; where to watch, reviews, the rest of a film series; a chart, a list, a discover folder.
    await details('movie', 603);
    await titleArt('tv', 1396, { logo: true });
    await images('movie', 603);
    await titleProviders('movie', 603);
    await titleReviews('tv', 1396);
    await collectionParts(2344);
    await fetchTmdbChart({ provider: 'tmdb', tmdbSourceType: 'CHART', mediaType: 'movie', filters: { chart: 'popular' } } as never);
    await fetchTmdbSource({ provider: 'tmdb', tmdbSourceType: 'LIST', tmdbId: 1 } as never);
    await fetchTmdbSource({ provider: 'tmdb', tmdbSourceType: 'DISCOVER', mediaType: 'tv', filters: { withGenres: '18' } } as never);
    expect(sent).toHaveLength(9);
    for (const r of sent) {
      expect(r.url.searchParams.get('language'), r.url.pathname).toBe('es-ES');
      expect(r.cacheKey, r.url.pathname).toContain('language=es-ES');
    }
  });

  it('asks for artwork in that language, then English, then without words', async () => {
    expect(imageLanguages()).toBe('en,null');
    choose({ language: 'de-DE' });
    expect(imageLanguages()).toBe('de,en,null');
    await details('movie', 603);
    expect(sent[0].url.searchParams.get('include_image_language')).toBe('de,en,null');
    const logo = (iso: string | null, file: string, votes = 5) => ({ file_path: file, iso_639_1: iso, vote_average: votes, width: 500 });
    const logos = [logo('en', '/en.png', 9), logo(null, '/none.png', 9), logo('de', '/de.png', 1), logo('fr', '/fr.png', 10)];
    expect(bestLogo(logos)).toContain('/de.png');
    choose({ language: 'ja-JP' });
    expect(bestLogo(logos)).toContain('/en.png');
    expect(bestLogo(logos.slice(1, 2))).toContain('/none.png');
  });
});

describe('the trailer that is played', () => {
  const v = (key: string, extra: Partial<Video> = {}): Video => ({ key, site: 'YouTube', type: 'Trailer', name: key, official: true, iso_639_1: 'en', ...extra });

  it('is in the language asked for when the title has one, and in English when it has not', () => {
    const videos = [v('en-official'), v('de-fan', { iso_639_1: 'de', official: false }), v('de-official', { iso_639_1: 'de' }), v('fr', { iso_639_1: 'fr' })];
    expect(pickTrailer(videos, 'de')?.key).toBe('de-official');
    expect(pickTrailer(videos, 'en')?.key).toBe('en-official');
    // No Italian trailer: the English one, not whichever came first.
    expect(pickTrailer([v('fr', { iso_639_1: 'fr' }), ...videos], 'it')?.key).toBe('en-official');
    // Neither in the language nor in English: any trailer is better than none.
    expect(pickTrailer([v('ko', { iso_639_1: 'ko' })], 'de')?.key).toBe('ko');
  });

  it('is the studio’s own before a fan’s cut, in the same language', () => {
    const videos = [v('fan', { official: false }), v('official'), v('second-official')];
    expect(pickTrailer(videos, 'en')?.key).toBe('official');
    // A fan's cut in the language asked for still comes before the studio's in another: the language is what was asked for.
    expect(pickTrailer([v('en-official'), v('es-fan', { iso_639_1: 'es', official: false })], 'es')?.key).toBe('es-fan');
  });

  it('is a trailer before a teaser, and only something that plays on YouTube', () => {
    const videos = [v('teaser-de', { type: 'Teaser', iso_639_1: 'de' }), v('vimeo', { site: 'Vimeo' }), v('clip', { type: 'Clip' }), v('trailer-en')];
    expect(pickTrailer(videos, 'de')?.key).toBe('trailer-en');
    expect(pickTrailer([v('teaser-en', { type: 'Teaser' }), v('teaser-de', { type: 'Teaser', iso_639_1: 'de' })], 'de')?.key).toBe('teaser-de');
    expect(pickTrailer([v('clip', { type: 'Clip' }), v('vimeo', { site: 'Vimeo' })], 'en')).toBeUndefined();
    expect(pickTrailer(undefined, 'en')).toBeUndefined();
  });

  it('follows the setting, and the title is asked for its videos in that language as well', async () => {
    expect(trailerLanguage()).toBe('en');
    choose({ trailerLanguage: 'de' });
    expect(trailerLanguage()).toBe('de');
    const d = { id: 1, videos: { results: [v('en'), v('de', { iso_639_1: 'de' })] } };
    expect(trailerKey(d)).toBe('de');
    choose({ trailerLanguage: 'nonsense' });
    expect(trailerLanguage()).toBe('en');
    expect(trailerKey(d)).toBe('en');
    // TMDB lists only the videos in the language of the request unless told which others to add.
    choose({ language: 'fr-FR', trailerLanguage: 'de' });
    await details('tv', 1396);
    expect(sent[0].url.searchParams.get('include_video_language')).toBe('de,fr,en,null');
  });

  it('is part of what a title’s cached details are filed under, with the language of its words', () => {
    const english = tmdbDetailsLanguage();
    choose({ trailerLanguage: 'de' });
    const germanTrailer = tmdbDetailsLanguage();
    choose({ language: 'de-DE', trailerLanguage: 'de' });
    const german = tmdbDetailsLanguage();
    expect(new Set([english, germanTrailer, german]).size).toBe(3);
  });
});
