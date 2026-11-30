import { describe, expect, it } from 'vitest';
import {
  namesEpisode,
  parseSubdlAccount,
  parseSubdlSearch,
  subdlAccountRequest,
  subdlError,
  subdlFileUrl,
  subdlHeaderLimits,
  subdlLanguageOut,
  subdlLanguages,
  subdlNothingFound,
  subdlSearchRequest,
} from './subdl';
import type { SubtitleQuery } from './types';

const q = (patch: Partial<SubtitleQuery> = {}): SubtitleQuery => ({ type: 'movie', languages: ['en'], ...patch });

// The example answer on SubDL's classic API page (read 2026-11-30): a season pack with its files listed.
const PACK = {
  status: true,
  results: [{ imdb_id: 'tt1375666', tmdb_id: 27205, type: 'tv', name: 'Some Show', sd_id: 123456, year: 2010 }],
  subtitles: [
    {
      release_name: 'Season Pack',
      name: 'Season.Pack.zip',
      url: '/subtitle/3197651-3213944.zip',
      season: 1,
      episode: 1,
      framerate: 2,
      fps: '23.976',
      hi: false,
      episode_from: 1,
      episode_end: 10,
      full_season: true,
      unpack_files: [
        { file_n_id: 'file123', name: 'Episode.One.srt', release_name: 'Episode One', season: 1, episode: 1, language: 'EN', hi: false, format: 'srt', size: 12345, md5: 'example-md5', url: '/subtitle/parent_n_id/file123' },
        { file_n_id: 'file124', name: 'Episode.Two.srt', release_name: 'Episode Two', season: 1, episode: 2, language: 'EN', hi: true, format: 'srt', size: 12345, url: '/subtitle/parent_n_id/file124' },
        { file_n_id: 'file125', name: 'cover.jpg', season: 1, episode: 2, format: 'jpg', url: '/subtitle/parent_n_id/file125' },
      ],
    },
  ],
};

// Whole archives, the way the search answers when the files inside are not listed.
const FILMS = {
  status: true,
  subtitles: [
    { release_name: 'Inception.2010.1080p.BluRay.x264-GRP', name: 'SUBDL.com::inception.zip', lang: 'english', language: 'EN', author: 'someone', url: '/subtitle/100-200.zip', hi: true, n_id: 'abc123' },
    { release_name: 'Inception.2010.WEB-DL', name: 'x.zip', lang: 'brazillian portuguese', language: 'BR_PT', url: '/subtitle/100-201.zip', hi: false },
    { release_name: 'Inception.2010.Forced', name: 'x.zip', language: 'ZH_BG', url: 'https://dl.subdl.com/subtitle/100-202.zip' },
    { release_name: 'On another host', language: 'EN', url: 'https://evil.example/subtitle/1.zip' },
    { release_name: 'No address', language: 'EN' },
  ],
};

describe('SubDL requests', () => {
  it('carries the person’s key in a header, never in the address', () => {
    const req = subdlSearchRequest(q({ imdbId: 'tt1375666' }), 'my-subdl-key')!;
    expect(req.headers).toEqual({ Accept: 'application/json', Authorization: 'Bearer my-subdl-key' });
    expect(req.url).not.toContain('my-subdl-key');
    expect(subdlAccountRequest('my-subdl-key')).toEqual({ url: 'https://api.subdl.com/api/v2/me', headers: { Accept: 'application/json', Authorization: 'Bearer my-subdl-key' } });
  });

  it('searches a film by IMDb id, or by TMDB id with its type', () => {
    expect(subdlSearchRequest(q({ imdbId: 'tt1375666', tmdbId: 27205, languages: ['en', 'fr'] }), 'k')!.url).toBe('https://api.subdl.com/api/v2/subtitles/search?imdb_id=tt1375666&type=movie&languages=EN,FR&subs_per_page=30');
    expect(subdlSearchRequest(q({ tmdbId: 27205 }), 'k')!.url).toBe('https://api.subdl.com/api/v2/subtitles/search?tmdb_id=27205&type=movie&languages=EN&subs_per_page=30');
  });

  it('searches an episode with its season and episode', () => {
    expect(subdlSearchRequest(q({ type: 'series', imdbId: 'tt0903747', season: 5, episode: 14 }), 'k')!.url).toBe('https://api.subdl.com/api/v2/subtitles/search?imdb_id=tt0903747&type=tv&season=5&episode=14&languages=EN&subs_per_page=30');
  });

  it('falls back to the file’s name, then the title', () => {
    expect(subdlSearchRequest(q({ filename: 'Breaking Bad S05E14.mkv', name: 'Breaking Bad' }), 'k')!.url).toContain('file_name=Breaking%20Bad%20S05E14.mkv');
    expect(subdlSearchRequest(q({ name: 'Breaking Bad' }), 'k')!.url).toContain('film_name=Breaking%20Bad');
    expect(subdlSearchRequest(q({}), 'k')).toBeNull();
  });

  it('asks for a language with kinds in both', () => {
    expect(subdlLanguages(['pt-BR', 'en'])).toEqual(['PT', 'BR_PT', 'EN']);
    expect(subdlLanguages(['zh-Hant'])).toEqual(['ZH', 'ZH_BG']);
    expect(subdlLanguages(['es-419'])).toEqual(['ES']);
  });
});

describe('SubDL answers', () => {
  it('takes the episode’s own file out of a season pack', () => {
    const r = parseSubdlSearch(PACK, { type: 'series', season: 1, episode: 2 });
    expect(r).toEqual([
      {
        source: 'subdl',
        id: 'file124',
        language: 'en',
        release: 'Episode Two',
        hearingImpaired: true,
        forced: false,
        hashMatch: false,
        machine: false,
        uploader: undefined,
        get: { kind: 'subdl', url: 'https://dl.subdl.com/subtitle/parent_n_id/file124', nId: undefined },
      },
    ]);
    expect(parseSubdlSearch(PACK, { type: 'series', season: 1, episode: 1 }).map((x) => x.id)).toEqual(['file123']);
    // An episode the pack does not cover, or another season.
    expect(parseSubdlSearch(PACK, { type: 'series', season: 1, episode: 11 })).toEqual([]);
    expect(parseSubdlSearch(PACK, { type: 'series', season: 2, episode: 1 })).toEqual([]);
  });

  it('reads whole archives, with the language from its code or its name', () => {
    const r = parseSubdlSearch(FILMS, { type: 'movie' });
    expect(r.map((x) => [x.id, x.language, x.hearingImpaired, x.forced])).toEqual([
      ['abc123', 'en', true, false],
      ['https://dl.subdl.com/subtitle/100-201.zip', 'pt-BR', false, false],
      ['https://dl.subdl.com/subtitle/100-202.zip', 'zh-Hant', false, true],
    ]);
    expect(r[0]).toMatchObject({ release: 'Inception.2010.1080p.BluRay.x264-GRP', uploader: 'someone', get: { kind: 'subdl', url: 'https://dl.subdl.com/subtitle/100-200.zip', nId: 'abc123' } });
  });

  it('leaves out single subtitles for another episode, and marks a pack that has to be opened', () => {
    const body = {
      subtitles: [
        { release_name: 'Show.S01E03.WEB', language: 'EN', url: '/subtitle/1-1.zip', season: 1, episode: 3 },
        { release_name: 'Show.S01E04.WEB', language: 'EN', url: '/subtitle/1-2.zip', season: 1, episode: 4 },
        { release_name: 'Show.S01.Complete', language: 'EN', url: '/subtitle/1-3.zip', season: 1, full_season: true },
        { release_name: 'Show.S02.Complete', language: 'EN', url: '/subtitle/1-4.zip', season: 2, full_season: true },
      ],
    };
    const r = parseSubdlSearch(body, { type: 'series', season: 1, episode: 4 });
    expect(r.map((x) => [x.release, x.pack])).toEqual([
      ['Show.S01E04.WEB', undefined],
      ['Show.S01.Complete', true],
    ]);
  });

  it('reads nothing from an answer that is not one', () => {
    expect(parseSubdlSearch(null, { type: 'movie' })).toEqual([]);
    expect(parseSubdlSearch({ status: true, subtitles: 'x' }, { type: 'movie' })).toEqual([]);
    expect(parseSubdlSearch({ subtitles: [null, 4, {}] }, { type: 'movie' })).toEqual([]);
  });

  it('only fetches files from SubDL’s own hosts', () => {
    expect(subdlFileUrl('/subtitle/1-2.zip')).toBe('https://dl.subdl.com/subtitle/1-2.zip');
    expect(subdlFileUrl('https://dl.subdl.com/subtitle/a/b')).toBe('https://dl.subdl.com/subtitle/a/b');
    for (const bad of ['//evil.example/x.zip', 'https://evil.example/x.zip', 'http://dl.subdl.com/x.zip', 'file:///C:/x.srt', 'javascript:alert(1)', '', undefined]) expect(subdlFileUrl(bad), String(bad)).toBeNull();
  });

  it('writes languages the way the settings do', () => {
    expect(subdlLanguageOut('EN')).toBe('en');
    expect(subdlLanguageOut('BR_PT')).toBe('pt-BR');
    expect(subdlLanguageOut('ZH_BG')).toBe('zh-Hant');
    expect(subdlLanguageOut('ZH')).toBe('zh');
    expect(subdlLanguageOut('english')).toBe('en');
    expect(subdlLanguageOut('farsi_persian')).toBe('fa');
    expect(subdlLanguageOut('')).toBe('und');
    expect(subdlLanguageOut(undefined)).toBe('und');
  });

  it('tells which file of a pack is the episode', () => {
    expect(namesEpisode('Show.S01E05.1080p.WEB.srt', 1, 5)).toBe(true);
    expect(namesEpisode('Show.S01E05.1080p.WEB.srt', 1, 6)).toBe(false);
    expect(namesEpisode('Show.S01E15.srt', 1, 1)).toBe(false);
    expect(namesEpisode('Show.S02E05.srt', 1, 5)).toBe(false);
    expect(namesEpisode('show 1x05.srt', 1, 5)).toBe(true);
    expect(namesEpisode('[Group] Show - 05 [1080p][AAC 5.1].ass', 1, 5)).toBe(true);
    // "5.1" sound and "1080p" are not episode numbers.
    expect(namesEpisode('[Group] Show - 05 [1080p][AAC 5.1].ass', 1, 1)).toBe(false);
    expect(namesEpisode('[Group] Show - 12 [1080p].ass', 1, 1)).toBe(false);
    expect(namesEpisode('Show Episode 7.srt', 1, 7)).toBe(true);
    expect(namesEpisode('Show.E07.srt', undefined, 7)).toBe(true);
  });
});

describe('SubDL’s allowance and errors', () => {
  // The example answer of GET /api/v2/me on the developer page.
  const ME = {
    plan: { is_pro: false, name: 'Free' },
    usage: { search: { used: 12, limit: 2000, remaining: 1988, period: 'day' }, downloads: { used: 3, limit: 50, remaining: 47, period: 'day' }, ai: { translations: { eligible: false } } },
    upgrade_url: 'https://subdl.com/pro',
  };

  it('reads the plan and what is left today', () => {
    expect(parseSubdlAccount(200, ME, 9)).toEqual({ plan: 'Free', searchesLeft: 1988, searchesPerDay: 2000, downloadsLeft: 47, downloadsPerDay: 50, at: 9 });
    expect(() => parseSubdlAccount(200, { hello: 1 })).toThrow('does not understand');
  });

  it('reads the rate-limit headers every answer carries', () => {
    expect(subdlHeaderLimits({ 'x-ratelimit-limit': '2000', 'x-ratelimit-remaining': '1987', 'x-ratelimit-reset': '3600' }, 1000)).toEqual({ searchesLeft: 1987, searchesPerDay: 2000, resetsAt: 3601000, at: 1000 });
    expect(subdlHeaderLimits({ 'x-ratelimit-remaining': '5', 'x-ratelimit-reset': '1790000000' }, 1000)).toMatchObject({ searchesLeft: 5, resetsAt: 1790000000000 });
    expect(subdlHeaderLimits({})).toEqual({});
  });

  it('says what went wrong in a sentence', () => {
    const problem = (status: number, body: unknown) => [subdlError(status, body).problem, subdlError(status, body).message];
    expect(problem(401, { error: { code: 'unauthorized', message: 'Invalid API key.' } })).toEqual(['refused', 'SubDL did not accept that API key.']);
    expect(problem(403, { status: false, error: 'Invalid api key' })[0]).toBe('refused');
    expect(() => parseSubdlAccount(401, { error: { code: 'unauthorized' } })).toThrow('did not accept that API key');
    expect(problem(429, { error: { code: 'quota_exceeded', message: 'Daily request quota exceeded.', docs_url: 'https://subdl.com/developers#errors' } })).toEqual(['limit', 'You have used today’s SubDL allowance. It starts again tomorrow.']);
    expect(problem(429, { error: { code: 'rate_limit', message: 'Slow down' } })[0]).toBe('busy');
    expect(problem(402, { error: { code: 'pro_required' } })[0]).toBe('refused');
    expect(problem(503, 'down')).toEqual(['unavailable', 'SubDL is not answering properly right now.']);
    expect(problem(418, {})[1]).toContain('(418)');
    for (const status of [401, 402, 403, 429, 500]) expect(subdlError(status, { error: 'my-subdl-key https://api.subdl.com/x' }).message).not.toMatch(/my-subdl-key|https?:/);
  });

  it('knows "nothing found" from a real failure', () => {
    expect(subdlNothingFound(200, { status: false, error: "can't find movie or tv" })).toBe(true);
    expect(subdlNothingFound(404, { error: { code: 'not_found', message: 'No subtitles.' } })).toBe(true);
    expect(subdlNothingFound(404, '')).toBe(true);
    expect(subdlNothingFound(401, { error: { code: 'unauthorized', message: 'Invalid API key.' } })).toBe(false);
    expect(subdlNothingFound(200, { status: true, subtitles: [] })).toBe(false);
  });
});
