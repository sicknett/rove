import { describe, expect, it } from 'vitest';
import {
  OS_HOST,
  osDownloadRequest,
  osError,
  osHost,
  osLanguageOut,
  osLanguages,
  osLoginRequest,
  osSearchRequest,
  osUserAgent,
  osUserRequest,
  parseOsDownload,
  parseOsLogin,
  parseOsSearch,
  parseOsUser,
  tokenExpiry,
  tokenRejected,
} from './opensubtitles';
import { SourceError, type SubtitleQuery } from './types';

// Answers as OpenSubtitles documents them (the examples on its Search, Download, Login, User
// informations and Error codes pages, read 2026-11-30), cut down to what is used.
const SEARCH = {
  total_pages: 1,
  total_count: 4,
  per_page: 50,
  page: 1,
  data: [
    {
      id: '8520224',
      type: 'subtitle',
      attributes: {
        subtitle_id: '8520224',
        language: 'fr',
        download_count: 147,
        hearing_impaired: false,
        hd: false,
        fps: 0,
        from_trusted: false,
        foreign_parts_only: false,
        ai_translated: false,
        machine_translated: false,
        release: 'Desperate Housewives S01E05 Come In, Stranger (VO+STFR&EN)_track4',
        uploader: { uploader_id: null, name: 'Anonymous', rank: 'anonymous' },
        feature_details: { feature_id: 805, feature_type: 'Episode', season_number: 1, episode_number: 5, parent_imdb_id: 410975 },
        files: [{ file_id: 9443515, cd_number: 1, file_name: 'Desperate Housewives S01E05 Come In_ Stranger (VO+STFR.EN)_track4_fre' }],
      },
    },
    {
      id: '1252961',
      type: 'subtitle',
      attributes: {
        language: 'pt-BR',
        download_count: 3622,
        hearing_impaired: true,
        foreign_parts_only: false,
        ai_translated: false,
        machine_translated: false,
        moviehash_match: true,
        release: '',
        uploader: { name: 'someone' },
        files: [{ file_id: 1337, cd_number: 1, file_name: 'desperate.housewives.s01e05.hdtv.srt' }],
      },
    },
    // Two files: an old two-CD rip, which fits no single video.
    { id: '3', type: 'subtitle', attributes: { language: 'en', release: 'Two CDs', files: [{ file_id: 1 }, { file_id: 2 }] } },
    // Machine translated, forced, simplified Chinese.
    { id: '4', type: 'subtitle', attributes: { language: 'zh-CN', release: 'Forced one', foreign_parts_only: true, ai_translated: true, files: [{ file_id: 77 }] } },
    // No file at all.
    { id: '5', type: 'subtitle', attributes: { language: 'en', release: 'Empty', files: [] } },
  ],
};

const q = (patch: Partial<SubtitleQuery> = {}): SubtitleQuery => ({ type: 'movie', languages: ['en'], ...patch });
const auth = { appKey: 'app-key-for-tests' };

describe('OpenSubtitles requests', () => {
  it('names the app, carries its key, and a signed-in person’s token', () => {
    const req = osSearchRequest(q({ imdbId: 'tt0133093' }), auth)!;
    expect(req.headers).toMatchObject({ 'Api-Key': 'app-key-for-tests', 'User-Agent': osUserAgent(), Accept: '*/*' });
    expect(osUserAgent()).toMatch(/^ROVE v\d/);
    expect(req.headers.Authorization).toBeUndefined();
    expect(osSearchRequest(q({ imdbId: 'tt0133093' }), { ...auth, token: 'jwt' })!.headers.Authorization).toBe('Bearer jwt');
    // The key is in a header, never in the address.
    expect(req.url).not.toContain('app-key');
  });

  it('searches a film by IMDb id without "tt" or leading zeroes, parameters sorted', () => {
    expect(osSearchRequest(q({ imdbId: 'tt0133093', tmdbId: 603, languages: ['fr', 'en'] }), auth)!.url).toBe(`https://${OS_HOST}/api/v1/subtitles?imdb_id=133093&languages=en,fr`);
    expect(osSearchRequest(q({ tmdbId: 603 }), auth)!.url).toBe(`https://${OS_HOST}/api/v1/subtitles?languages=en&tmdb_id=603`);
  });

  it('searches an episode by the show’s id with its season and episode', () => {
    const url = osSearchRequest(q({ type: 'series', imdbId: 'tt0410975', season: 1, episode: 5 }), auth)!.url;
    expect(url).toBe(`https://${OS_HOST}/api/v1/subtitles?episode_number=5&languages=en&parent_imdb_id=410975&season_number=1`);
    expect(osSearchRequest(q({ type: 'series', tmdbId: 693, season: 2, episode: 10 }), auth)!.url).toContain('parent_tmdb_id=693');
  });

  it('sends the file’s hash along when the stream gave one', () => {
    const url = osSearchRequest(q({ imdbId: 'tt0133093', videoHash: '8E245D9679D31E12' }), auth)!.url;
    expect(url).toContain('moviehash=8e245d9679d31e12');
    expect(osSearchRequest(q({ imdbId: 'tt0133093', videoHash: 'not-a-hash' }), auth)!.url).not.toContain('moviehash');
  });

  it('falls back to the file’s name, then the title, in lowercase with + for spaces', () => {
    expect(osSearchRequest(q({ filename: 'The.Matrix.1999.1080p.BluRay.x264-GRP.mkv', name: 'The Matrix' }), auth)!.url).toContain('query=the.matrix.1999.1080p.bluray.x264-grp');
    expect(osSearchRequest(q({ name: 'The Matrix' }), auth)!.url).toContain('query=the+matrix');
    expect(osSearchRequest(q({}), auth)).toBeNull();
  });

  it('asks for a language with kinds in both, sorted', () => {
    expect(osLanguages(['pt-BR', 'en'])).toEqual(['en', 'pt-br', 'pt-pt']);
    expect(osLanguages(['zh-Hant'])).toEqual(['zh-cn', 'zh-tw']);
    expect(osLanguages(['es-419', 'fr-CA'])).toEqual(['es', 'fr']);
    expect(osLanguages([])).toEqual([]);
    expect(osSearchRequest(q({ imdbId: 'tt1', languages: [] }), auth)!.url).not.toContain('languages');
  });

  it('goes to the host a sign-in returned only when it is OpenSubtitles’ own', () => {
    expect(osHost('vip-api.opensubtitles.com')).toBe('vip-api.opensubtitles.com');
    expect(osHost('evil.example')).toBe(OS_HOST);
    expect(osHost('api.opensubtitles.com.evil.example')).toBe(OS_HOST);
    expect(osHost(undefined)).toBe(OS_HOST);
    expect(osSearchRequest(q({ imdbId: 'tt1' }), { ...auth, host: 'vip-api.opensubtitles.com' })!.url).toMatch(/^https:\/\/vip-api\.opensubtitles\.com\//);
    expect(osUserRequest({ ...auth, token: 't', host: 'evil.example' }).url).toBe(`https://${OS_HOST}/api/v1/infos/user`);
  });

  it('signs in and asks for a download as documented', () => {
    const login = osLoginRequest('k', 'someone', 'secret');
    expect(login).toMatchObject({ url: `https://${OS_HOST}/api/v1/login`, method: 'POST', body: JSON.stringify({ username: 'someone', password: 'secret' }) });
    expect(login.headers['Content-Type']).toBe('application/json');
    const dl = osDownloadRequest(9443515, { ...auth, token: 'jwt' });
    expect(dl).toMatchObject({ url: `https://${OS_HOST}/api/v1/download`, method: 'POST', body: '{"file_id":9443515}' });
    expect(dl.headers).toMatchObject({ 'Api-Key': 'app-key-for-tests', Authorization: 'Bearer jwt' });
  });
});

describe('OpenSubtitles answers', () => {
  it('reads search results, leaving out what cannot be used', () => {
    const r = parseOsSearch(SEARCH);
    expect(r.map((x) => x.id)).toEqual(['9443515', '1337', '77']);
    expect(r[0]).toEqual({
      source: 'opensubtitles',
      id: '9443515',
      language: 'fr',
      release: 'Desperate Housewives S01E05 Come In, Stranger (VO+STFR&EN)_track4',
      hearingImpaired: false,
      forced: false,
      hashMatch: false,
      machine: false,
      downloads: 147,
      uploader: 'Anonymous',
      get: { kind: 'opensubtitles', fileId: 9443515 },
    });
    // No release name: the file's name. The hash match and the flags come through.
    expect(r[1]).toMatchObject({ language: 'pt-BR', release: 'desperate.housewives.s01e05.hdtv.srt', hearingImpaired: true, hashMatch: true });
    expect(r[2]).toMatchObject({ language: 'zh-Hans', forced: true, machine: true });
  });

  it('reads nothing from an answer that is not one', () => {
    expect(parseOsSearch(null)).toEqual([]);
    expect(parseOsSearch('<html>')).toEqual([]);
    expect(parseOsSearch({ data: 'x' })).toEqual([]);
    expect(parseOsSearch({ data: [null, 3, { attributes: null }] })).toEqual([]);
  });

  it('writes languages the way the settings do', () => {
    expect(osLanguageOut('pt-BR')).toBe('pt-BR');
    expect(osLanguageOut('pt-pt')).toBe('pt-PT');
    expect(osLanguageOut('zh-TW')).toBe('zh-Hant');
    expect(osLanguageOut('ze')).toBe('zh');
    expect(osLanguageOut('en')).toBe('en');
    expect(osLanguageOut(undefined)).toBe('und');
  });

  it('reads a sign-in', () => {
    const token = `x.${btoa(JSON.stringify({ iss: 'a', exp: 1604358000 }))}.y`;
    const s = parseOsLogin(200, { user: { allowed_downloads: 100, level: 'Sub leecher', user_id: 66, vip: false }, base_url: 'api.opensubtitles.com', token, status: 200 });
    expect(s).toEqual({ token, host: 'api.opensubtitles.com', allowed: 100, level: 'Sub leecher', vip: false });
    expect(tokenExpiry(token)).toBe(1604358000000);
    expect(tokenExpiry('garbage')).toBeUndefined();
    expect(tokenExpiry(undefined)).toBeUndefined();
  });

  it('reads the day’s allowance', () => {
    const u = parseOsUser(200, { data: { allowed_downloads: 100, level: 'Sub leecher', user_id: 66, vip: false, downloads_count: 1, remaining_downloads: 99 } }, 5);
    expect(u).toEqual({ downloadsPerDay: 100, downloadsLeft: 99, level: 'Sub leecher', vip: false, at: 5 });
  });

  it('reads a download link and what is left', () => {
    const d = parseOsDownload(200, {
      link: 'https://www.opensubtitles.com/download/A184A5EA/subfile/castle.rock.s01e03.webrip.x264-tbs.ettv.-eng.ro.srt',
      file_name: 'castle.rock.s01e03.webrip.x264-tbs.ettv.-eng.ro.srt',
      requests: 3,
      remaining: 97,
      message: 'Your quota will be renewed in 07 hours and 30 minutes (2022-04-08 13:03:16 UTC) ',
      reset_time: '07 hours and 30 minutes',
      reset_time_utc: '2022-04-08T13:03:16.000Z',
    });
    expect(d.link).toMatch(/^https:\/\/www\.opensubtitles\.com\/download\//);
    expect(d.fileName).toBe('castle.rock.s01e03.webrip.x264-tbs.ettv.-eng.ro.srt');
    expect(d.limits).toEqual({ downloadsLeft: 97, resetsAt: Date.parse('2022-04-08T13:03:16.000Z') });
  });

  it('refuses a download link that is not on OpenSubtitles', () => {
    for (const link of ['http://www.opensubtitles.com/download/x', 'https://evil.example/download/x.srt', 'https://opensubtitles.com.evil.example/x', 'file:///C:/x.srt', '']) {
      expect(() => parseOsDownload(200, { link, remaining: 5 }), link).toThrow(SourceError);
    }
  });
});

describe('OpenSubtitles errors, as its Error codes page lists them', () => {
  const problem = (status: number, body: unknown, what: Parameters<typeof osError>[2] = 'download') => {
    const e = osError(status, body, what);
    return [e.problem, e.message];
  };

  it('a wrong user name or password', () => {
    expect(problem(401, { message: 'Error, invalid username/password', status: 401 }, 'login')).toEqual(['refused', 'OpenSubtitles did not accept that user name and password.']);
    expect(() => parseOsLogin(401, { message: 'Error, invalid username/password', status: 401 })).toThrow('did not accept that user name');
  });

  it('a wrong application key, or a name it does not accept', () => {
    expect(problem(403, { message: 'You cannot consume this service' }, 'search')).toEqual(['refused', 'OpenSubtitles refused ROVE’s application key.']);
    expect(problem(403, '403 User-Agent header is wrong; set it to YOUR App name with version eg: MyApp v1.2.3', 'search')[1]).toBe('OpenSubtitles did not accept how ROVE names itself.');
  });

  it('the day’s downloads used up, with when they come back', () => {
    const e = osError(
      406,
      { requests: 21, remaining: -1, message: 'You have downloaded your allowed 20 subtitles for 24h.Your quota will be renewed in 23 hours and 57 minutes (2022-01-30 06:00:53 UTC) ', reset_time: '23 hours and 57 minutes', reset_time_utc: '2022-01-30T06:00:53.000Z' },
      'download',
    );
    expect(e.problem).toBe('limit');
    expect(e.message).toMatch(/^You have used today’s OpenSubtitles downloads\. More from .+\.$/);
    expect(e.limits).toMatchObject({ downloadsLeft: 0, resetsAt: Date.parse('2022-01-30T06:00:53.000Z') });
  });

  it('a sign-in that has run out, which signing in again can mend', () => {
    expect(tokenRejected(osError(406, { message: 'invalid token' }, 'download'))).toBe(true);
    expect(tokenRejected(osError(401, {}, 'user'))).toBe(true);
    expect(tokenRejected(osError(500, { message: 'invalid' }, 'search'))).toBe(true);
    // A refused password is not that: it must not be tried again.
    expect(tokenRejected(osError(401, {}, 'login'))).toBe(false);
    expect(tokenRejected(osError(403, {}, 'search'))).toBe(false);
    expect(tokenRejected(new Error('x'))).toBe(false);
  });

  it('a file that is gone, a link that ran out, too many requests, a server error', () => {
    expect(problem(406, { message: 'Invalid file_id', status: 406 })).toEqual(['unavailable', 'OpenSubtitles no longer has that file.']);
    expect(problem(410, 'Error 410 - Invalid or expired link')[0]).toBe('unavailable');
    expect(problem(429, { message: 'Throttle limit reached. Retry later.', status: 429 })).toEqual(['busy', 'OpenSubtitles is asking ROVE to slow down. Try again in a moment.']);
    expect(problem(502, '<html>Bad gateway</html>', 'search')).toEqual(['unavailable', 'OpenSubtitles is not answering properly right now.']);
    expect(problem(418, {}, 'search')[1]).toContain('(418)');
  });

  it('never repeats a key, a token or an address in what it says', () => {
    for (const status of [401, 403, 406, 410, 429, 500, 502]) {
      const e = osError(status, { message: 'app-key-for-tests Bearer jwt https://api.opensubtitles.com/api/v1/download' }, 'download');
      expect(e.message).not.toMatch(/app-key|jwt|https?:/);
    }
  });
});
