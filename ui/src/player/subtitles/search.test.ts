import { beforeEach, describe, expect, it, vi } from 'vitest';

// The page runs inside the shell here: its service (`/__api/…`) is played by `shell` below.
vi.mock('../../bridge', () => ({ inShell: true, mpv: { command: vi.fn(), set: vi.fn() }, send: vi.fn(), subscribe: () => () => undefined }));

const { DEFAULT_SETTINGS } = await import('../../state/settings');
const { loadSubtitleAccounts, limitsText, osAppKey, signInOs, testSource, useSubtitleAccounts } = await import('./accounts');
const { bestMatch, fetchSubtitle, forgetSearches, noteWebTrack, orderResults, queryFor, releaseFit, searchSubtitles, webTrack } = await import('./search');
const { osUserAgent } = await import('./opensubtitles');
type Settings = typeof DEFAULT_SETTINGS;
type SubtitleResult = import('./types').SubtitleResult;

const enc = new TextEncoder();
const SRT = '1\n00:00:01,000 --> 00:00:02,500\nWhere were you last night?\n';

/** A zip holding files as they are (stored, not deflated): enough for the archive path. */
function storedZip(files: { name: string; text: string }[]): Uint8Array {
  const u16 = (n: number) => [n & 255, (n >> 8) & 255];
  const u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
  const parts: number[] = [];
  const dir: number[] = [];
  for (const f of files) {
    const name = enc.encode(f.name);
    const data = enc.encode(f.text);
    const offset = parts.length;
    parts.push(...u32(0x04034b50), ...u16(20), ...u16(0x800), ...u16(0), ...u32(0), ...u32(0), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...name, ...data);
    dir.push(...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x800), ...u16(0), ...u32(0), ...u32(0), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset), ...name);
  }
  const start = parts.length;
  parts.push(...dir, ...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(dir.length), ...u32(start), ...u16(0));
  return new Uint8Array(parts);
}

interface Sent {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

/** The shell's service, as the page sees it: its fetch, its secrets, its downloads and its kept subtitles. */
const shell = {
  /** What the web answers, by address prefix. */
  web: [] as { match: string; status: number; body: unknown; headers?: Record<string, string> }[],
  /** Files on the web, for the byte downloads. */
  files: new Map<string, { status: number; bytes: Uint8Array }>(),
  sent: [] as Sent[],
  downloaded: [] as string[],
  kept: new Map<string, Uint8Array>(),
  secrets: new Map<string, unknown>(),
  cache: new Map<string, Uint8Array>(),
  reset() {
    this.web = [];
    this.files.clear();
    this.sent = [];
    this.downloaded = [];
    this.kept.clear();
    this.secrets.clear();
    this.cache.clear();
  },
};

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
  const url = String(input);
  const method = init.method ?? 'GET';
  if (url === '/__api/fetch') {
    const req = JSON.parse(String(init.body)) as Sent;
    shell.sent.push({ ...req, method: req.method ?? 'GET' });
    const hit = shell.web.find((w) => req.url.startsWith(w.match));
    if (!hit) return json({ error: `connection refused: ${req.url}` });
    return json({ status: hit.status, url: req.url, headers: hit.headers ?? {}, body: typeof hit.body === 'string' ? hit.body : JSON.stringify(hit.body) });
  }
  const secret = /^\/__api\/secret\/(.+)$/.exec(url);
  if (secret) {
    if (method === 'PUT') return (shell.secrets.set(secret[1], JSON.parse(String(init.body))), new Response(null, { status: 204 }));
    return shell.secrets.has(secret[1]) ? json(shell.secrets.get(secret[1])) : new Response('none', { status: 404 });
  }
  const cache = /^\/__api\/cache\/([^?]+)/.exec(url);
  if (cache) {
    if (method === 'POST') {
      const wanted = (JSON.parse(String(init.body)) as { url: string }).url;
      shell.downloaded.push(wanted);
      const file = shell.files.get(wanted);
      if (!file) return json({ error: 'connection refused' });
      if (file.status === 200) shell.cache.set(cache[1], file.bytes);
      return json({ status: file.status, url: wanted, headers: {}, size: file.bytes.length, gzip: false });
    }
    if (method === 'DELETE') return (shell.cache.delete(cache[1]), new Response(null, { status: 204 }));
    const bytes = shell.cache.get(cache[1]);
    return bytes ? new Response(bytes as BodyInit, { status: 200 }) : new Response('none', { status: 404 });
  }
  const kept = /^\/__api\/subtitle\/(.+)$/.exec(url);
  if (kept) {
    if (method === 'PUT') shell.kept.set(kept[1], new Uint8Array(init.body as ArrayBuffer));
    return shell.kept.has(kept[1]) ? json({ url: `http://127.0.0.1:5555/token/${kept[1]}` }) : json({ error: 'none' }, 404);
  }
  return new Response('unknown endpoint', { status: 404 });
});

const result = (patch: Partial<SubtitleResult> = {}): SubtitleResult => ({ source: 'opensubtitles', id: '1', language: 'en', release: 'Some.Release', hearingImpaired: false, forced: false, hashMatch: false, machine: false, get: { kind: 'opensubtitles', fileId: 1 }, ...patch });
const settings = (patch: Partial<Settings['languages']> = {}): Settings => ({ ...DEFAULT_SETTINGS, languages: { ...DEFAULT_SETTINGS.languages, subtitles: ['en'], ...patch } });

const OS_SEARCH = {
  data: [
    { attributes: { language: 'en', release: 'The.Film.2010.1080p.BluRay.x264-GRP', hearing_impaired: false, download_count: 900, files: [{ file_id: 11, file_name: 'a' }] } },
    { attributes: { language: 'en', release: 'The.Film.2010.720p.HDTV', hearing_impaired: true, download_count: 5000, files: [{ file_id: 12, file_name: 'b' }] } },
    { attributes: { language: 'fr', release: 'The.Film.2010.FRENCH.BluRay', files: [{ file_id: 13, file_name: 'c' }] } },
  ],
};
const SUBDL_SEARCH = {
  status: true,
  subtitles: [
    { release_name: 'The.Film.2010.WEB-DL', language: 'EN', url: '/subtitle/1-1.zip', n_id: 'n1' },
    { release_name: 'The.Film.2010.1080p.BluRay.x264-GRP', language: 'FR', url: '/subtitle/1-2.zip', n_id: 'n2' },
  ],
};

async function setUp(saved: unknown) {
  shell.secrets.set('subtitle-sources', saved);
  useSubtitleAccounts.setState({ loaded: true, saved: saved as never, limits: {} });
  await loadSubtitleAccounts();
}

beforeEach(() => {
  shell.reset();
  forgetSearches();
  useSubtitleAccounts.setState({ loaded: true, saved: {}, limits: {} });
});

describe('what a video is searched by', () => {
  const session = (target: object, hints: object = {}, meta: object | null = null) => ({ target: { type: 'movie', metaId: 'tt0133093', videoId: 'tt0133093', name: 'The Matrix', ...target }, stream: { behaviorHints: hints }, meta }) as never;

  it('a film: its IMDb id, and the file’s name and hash when the stream gave them', () => {
    expect(queryFor(session({ tmdbId: 603 }, { filename: 'The.Matrix.1999.mkv', videoHash: '8e245d9679d31e12' }), ['en', 'fr'])).toEqual({
      type: 'movie',
      imdbId: 'tt0133093',
      tmdbId: 603,
      season: undefined,
      episode: undefined,
      name: 'The Matrix',
      filename: 'The.Matrix.1999.mkv',
      videoHash: '8e245d9679d31e12',
      languages: ['en', 'fr'],
    });
  });

  it('an episode: the show’s id with the season and episode', () => {
    const q = queryFor(session({ type: 'series', metaId: 'tt0903747', videoId: 'tt0903747:5:14', season: 5, episode: 14 }), ['en']);
    expect(q).toMatchObject({ type: 'series', imdbId: 'tt0903747', season: 5, episode: 14 });
    // The numbers come from the video id when the target does not carry them.
    expect(queryFor(session({ type: 'series', metaId: 'tt0903747', videoId: 'tt0903747:2:3' }), ['en'])).toMatchObject({ season: 2, episode: 3 });
  });

  it('an anime catalog id: no IMDb id, the TMDB id found for it', () => {
    const q = queryFor(session({ type: 'series', metaId: 'kitsu:7442', videoId: 'kitsu:7442:5', episode: 5 }), ['en'], 1429);
    expect(q).toMatchObject({ type: 'series', imdbId: undefined, tmdbId: 1429, episode: 5 });
    expect(queryFor(session({ metaId: 'tmdb:603', videoId: 'tmdb:603' }, {}, { imdb_id: 'tt0133093' }), ['en']).imdbId).toBe('tt0133093');
  });
});

describe('one order for every source’s results', () => {
  const o: import('./search').Ordering = { languages: ['en', 'fr'], sources: ['opensubtitles', 'subdl'], type: 'standard', filename: 'The.Film.2010.1080p.BluRay.x264-GRP.mkv' };
  const list = [
    result({ id: 'fr-os', language: 'fr' }),
    result({ id: 'en-subdl', source: 'subdl', language: 'en' }),
    result({ id: 'en-os-hi', language: 'en', hearingImpaired: true }),
    result({ id: 'de-os', language: 'de' }),
    result({ id: 'en-os', language: 'en' }),
    result({ id: 'und', source: 'subdl', language: 'und' }),
  ];
  const ids = (r: SubtitleResult[]) => r.map((x) => x.id);

  it('the person’s languages first, in their order; then the sources in theirs', () => {
    expect(ids(orderResults(list, { ...o, sources: ['opensubtitles', 'subdl'] }))).toEqual(['en-os', 'en-os-hi', 'en-subdl', 'fr-os', 'de-os', 'und']);
    expect(ids(orderResults(list, { ...o, sources: ['subdl', 'opensubtitles'] }))).toEqual(['en-subdl', 'en-os', 'en-os-hi', 'fr-os', 'und', 'de-os']);
    expect(ids(orderResults(list, { ...o, languages: ['fr', 'en'] })).slice(0, 2)).toEqual(['fr-os', 'en-os']);
  });

  it('the kind of subtitles first inside a source', () => {
    expect(ids(orderResults(list, { ...o, type: 'sdh' })).slice(0, 2)).toEqual(['en-os-hi', 'en-os']);
    const withForced = [result({ id: 'full' }), result({ id: 'forced', forced: true })];
    expect(ids(orderResults(withForced, o))).toEqual(['full', 'forced']);
    expect(ids(orderResults(withForced, { ...o, type: 'forced' }))).toEqual(['forced', 'full']);
  });

  it('then a match by the file’s hash, written by a person, made for this release, most downloaded', () => {
    const r = [
      result({ id: 'popular', release: 'The.Film.2010.HDTV', downloads: 9000 }),
      result({ id: 'machine', release: 'The.Film.2010.1080p.BluRay.x264-GRP', machine: true }),
      result({ id: 'same-release', release: 'The.Film.2010.1080p.BluRay.x264-GRP', downloads: 3 }),
      result({ id: 'hash', release: 'whatever', hashMatch: true }),
      result({ id: 'same-kind', release: 'The.Film.2010.720p.BluRay-OTHER', downloads: 10 }),
    ];
    expect(ids(orderResults(r, o))).toEqual(['hash', 'same-release', 'same-kind', 'popular', 'machine']);
  });

  it('a language’s own regional kind before its other kind', () => {
    const r = [result({ id: 'pt-pt', language: 'pt-PT' }), result({ id: 'en', language: 'en' }), result({ id: 'pt-br', language: 'pt-BR' })];
    expect(ids(orderResults(r, { ...o, languages: ['pt-BR', 'en'] }))).toEqual(['pt-br', 'pt-pt', 'en']);
  });

  it('judges how well a release fits the file', () => {
    const file = 'The.Film.2010.Extended.1080p.BluRay.x264-GRP.mkv';
    expect(releaseFit(file, 'The.Film.2010.Extended.1080p.BluRay.x264-GRP')).toBeGreaterThan(releaseFit(file, 'The.Film.2010.Extended.720p.BluRay.x264-OTHER'));
    expect(releaseFit(file, 'The.Film.2010.Extended.BluRay')).toBeGreaterThan(releaseFit(file, 'The.Film.2010.Extended.WEB-DL'));
    expect(releaseFit(file, 'The.Film.2010.Extended.BluRay')).toBeGreaterThan(releaseFit(file, 'The.Film.2010.Theatrical.BluRay'));
    expect(releaseFit(undefined, 'anything')).toBe(0);
    expect(releaseFit('plain name.mkv', 'another plain name')).toBe(0);
  });

  it('auto-select takes the first good one in the first language that has any', () => {
    expect(bestMatch(orderResults(list, o), o)?.id).toBe('en-os');
    // The kind the person reads counts for more than which source comes first.
    const sdhFromSecond = [result({ id: 'os-plain' }), result({ id: 'subdl-sdh', source: 'subdl', hearingImpaired: true })];
    expect(bestMatch(orderResults(sdhFromSecond, { ...o, type: 'sdh' }), { ...o, type: 'sdh' })?.id).toBe('subdl-sdh');
    expect(bestMatch(orderResults(sdhFromSecond, o), o)?.id).toBe('os-plain');
    // The fallback language when the first has nothing; never a language that was not asked for.
    const frenchOnly = [result({ id: 'de', language: 'de' }), result({ id: 'fr', language: 'fr' })];
    expect(bestMatch(orderResults(frenchOnly, o), o)?.id).toBe('fr');
    expect(bestMatch(orderResults([result({ id: 'de', language: 'de' })], o), o)).toBeNull();
    // Never a machine translation, nor a forced-only file when full subtitles are wanted, nor the reverse.
    expect(bestMatch([result({ id: 'm', machine: true }), result({ id: 'f', forced: true })], o)).toBeNull();
    expect(bestMatch([result({ id: 'full' }), result({ id: 'f', forced: true })], { ...o, type: 'forced' })?.id).toBe('f');
    expect(bestMatch([], o)).toBeNull();
  });
});

describe('asking the sources together', () => {
  const q = { type: 'movie' as const, imdbId: 'tt1375666', languages: ['en', 'fr'], filename: 'The.Film.2010.1080p.BluRay.x264-GRP.mkv' };

  it('asks every source that is on and set up, with its own credentials, and merges the answers', async () => {
    await setUp({ opensubtitles: { appKey: 'os-app-key' }, subdl: { key: 'subdl-key' } });
    shell.web = [
      { match: 'https://api.opensubtitles.com/api/v1/subtitles', status: 200, body: OS_SEARCH },
      { match: 'https://api.subdl.com/api/v2/subtitles/search', status: 200, body: SUBDL_SEARCH, headers: { 'x-ratelimit-limit': '2000', 'x-ratelimit-remaining': '1999' } },
    ];
    const out = await searchSubtitles(q, settings({ subtitles: ['en', 'fr'] }));
    expect(out.asked).toEqual(['opensubtitles', 'subdl']);
    expect(out.problems).toEqual([]);
    // English first (OpenSubtitles before SubDL, the plain track before the SDH one), then French.
    expect(out.results.map((r) => `${r.source}:${r.language}:${r.release}`)).toEqual([
      'opensubtitles:en:The.Film.2010.1080p.BluRay.x264-GRP',
      'opensubtitles:en:The.Film.2010.720p.HDTV',
      'subdl:en:The.Film.2010.WEB-DL',
      'opensubtitles:fr:The.Film.2010.FRENCH.BluRay',
      'subdl:fr:The.Film.2010.1080p.BluRay.x264-GRP',
    ]);
    const os = shell.sent.find((s) => s.url.includes('opensubtitles'))!;
    expect(os.headers).toMatchObject({ 'Api-Key': osAppKey(), 'User-Agent': osUserAgent() });
    expect(os.url).toBe('https://api.opensubtitles.com/api/v1/subtitles?imdb_id=1375666&languages=en,fr');
    const subdl = shell.sent.find((s) => s.url.includes('subdl'))!;
    expect(subdl.headers.Authorization).toBe('Bearer subdl-key');
    // No key is ever in an address.
    for (const s of shell.sent) expect(s.url).not.toMatch(/os-app-key|subdl-key/);
    expect(useSubtitleAccounts.getState().limits.subdl).toMatchObject({ searchesLeft: 1999, searchesPerDay: 2000 });
    // The person's order of sources is the order within a language.
    forgetSearches();
    const flipped = await searchSubtitles(q, settings({ subtitles: ['en', 'fr'], onlineSources: [{ id: 'subdl', on: true }, { id: 'opensubtitles', on: true }] }));
    expect(flipped.results[0]).toMatchObject({ source: 'subdl', language: 'en' });
  });

  it('keeps one source’s results when the other fails, and says what failed', async () => {
    await setUp({ opensubtitles: { appKey: 'os-app-key' }, subdl: { key: 'subdl-key' } });
    shell.web = [
      { match: 'https://api.opensubtitles.com/api/v1/subtitles', status: 403, body: { message: 'You cannot consume this service' } },
      { match: 'https://api.subdl.com/', status: 200, body: SUBDL_SEARCH },
    ];
    const out = await searchSubtitles(q, settings({ subtitles: ['en', 'fr'] }));
    expect(out.results.map((r) => r.source)).toEqual(['subdl', 'subdl']);
    expect(out.problems).toEqual([{ source: 'opensubtitles', message: 'OpenSubtitles refused ROVE’s application key.' }]);
  });

  it('says so plainly when a source cannot be reached, without the address', async () => {
    await setUp({ subdl: { key: 'subdl-key' } });
    const out = await searchSubtitles(q, settings({ onlineSources: [{ id: 'subdl', on: true }] }));
    expect(out.problems).toEqual([{ source: 'subdl', message: 'SubDL could not be reached. Check the connection and try again.' }]);
  });

  it('skips sources that are off or not set up, and names the ones still to set up', async () => {
    await setUp({ subdl: { key: 'subdl-key' } });
    shell.web = [{ match: 'https://api.subdl.com/', status: 200, body: { status: false, error: "can't find movie or tv" } }];
    const out = await searchSubtitles(q, settings());
    expect(out.results).toEqual([]);
    expect(out.problems).toEqual([]);
    if (!osAppKey()) {
      expect(out.asked).toEqual(['subdl']);
      expect(out.notSetUp).toEqual(['opensubtitles']);
    }
    forgetSearches();
    shell.sent = [];
    const off = await searchSubtitles(q, settings({ onlineSources: [{ id: 'opensubtitles', on: false }, { id: 'subdl', on: false }] }));
    expect(off.asked).toEqual([]);
    expect(shell.sent).toEqual([]);
  });

  it('does not ask again for the same video within twenty minutes', async () => {
    await setUp({ subdl: { key: 'subdl-key' } });
    shell.web = [{ match: 'https://api.subdl.com/', status: 200, body: SUBDL_SEARCH }];
    const only = settings({ onlineSources: [{ id: 'subdl', on: true }] });
    await searchSubtitles(q, only);
    await searchSubtitles(q, only);
    expect(shell.sent.length).toBe(1);
    await searchSubtitles({ ...q, imdbId: 'tt0000001' }, only);
    expect(shell.sent.length).toBe(2);
  });

  it('shows SubDL’s daily limit as a limit', async () => {
    await setUp({ subdl: { key: 'subdl-key' } });
    shell.web = [{ match: 'https://api.subdl.com/', status: 429, body: { error: { code: 'quota_exceeded', message: 'Daily request quota exceeded.' } } }];
    const out = await searchSubtitles(q, settings({ onlineSources: [{ id: 'subdl', on: true }] }));
    expect(out.problems[0].message).toBe('You have used today’s SubDL allowance. It starts again tomorrow.');
    expect(useSubtitleAccounts.getState().limits.subdl?.searchesLeft).toBe(0);
  });
});

describe('from a result to a file the player can load', () => {
  it('takes a SubDL subtitle out of its zip and hands it to the shell', async () => {
    shell.files.set('https://dl.subdl.com/subtitle/1-1.zip', { status: 200, bytes: storedZip([{ name: 'readme.txt', text: 'hi' }, { name: 'The.Film.2010.WEB-DL.srt', text: SRT }]) });
    const r = result({ source: 'subdl', id: 'n1', get: { kind: 'subdl', url: 'https://dl.subdl.com/subtitle/1-1.zip', nId: 'n1' } });
    const url = await fetchSubtitle(r);
    expect(url).toBe('http://127.0.0.1:5555/token/subdl-n1.srt');
    expect(new TextDecoder().decode(shell.kept.get('subdl-n1.srt'))).toBe(SRT);
    // Nothing is left behind in the download cache.
    expect(shell.cache.size).toBe(0);
    // Picked again: the kept file is used, and nothing is downloaded.
    shell.downloaded = [];
    expect(await fetchSubtitle(r)).toBe(url);
    expect(shell.downloaded).toEqual([]);
  });

  it('takes the episode out of a season pack, and keeps it apart from the pack’s other episodes', async () => {
    const pack = storedZip([
      { name: 'Show.S01E01.srt', text: 'one' },
      { name: 'Show.S01E02.srt', text: 'two' },
    ]);
    shell.files.set('https://dl.subdl.com/subtitle/9-9.zip', { status: 200, bytes: pack });
    const r = result({ source: 'subdl', id: 'pack', pack: true, get: { kind: 'subdl', url: 'https://dl.subdl.com/subtitle/9-9.zip' } });
    expect(await fetchSubtitle(r, { season: 1, episode: 2 })).toBe('http://127.0.0.1:5555/token/subdl-pack-s1e2.srt');
    expect(new TextDecoder().decode(shell.kept.get('subdl-pack-s1e2.srt'))).toBe('two');
    await expect(fetchSubtitle(r, { season: 1, episode: 7 })).rejects.toThrow('no subtitle for this episode');
  });

  it('keeps a raw file as it came, named by what it is', async () => {
    shell.files.set('https://dl.subdl.com/subtitle/n/f1', { status: 200, bytes: enc.encode('[Script Info]\nTitle: styled\n') });
    const r = result({ source: 'subdl', id: 'f1', get: { kind: 'subdl', url: 'https://dl.subdl.com/subtitle/n/f1' } });
    expect(await fetchSubtitle(r)).toBe('http://127.0.0.1:5555/token/subdl-f1.ass');
  });

  it('asks OpenSubtitles for a link as the signed-in person, notes what is left, and keeps the file', async () => {
    const token = `x.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }))}.y`;
    await setUp({ opensubtitles: { appKey: 'os-app-key', username: 'someone', password: 'pw', token, host: 'api.opensubtitles.com' } });
    shell.web = [{ match: 'https://api.opensubtitles.com/api/v1/download', status: 200, body: { link: 'https://www.opensubtitles.com/download/ABC/subfile/the.film.srt', file_name: 'the.film.srt', requests: 3, remaining: 17, reset_time_utc: '2026-12-01T00:00:00.000Z' } }];
    shell.files.set('https://www.opensubtitles.com/download/ABC/subfile/the.film.srt', { status: 200, bytes: enc.encode(SRT) });
    const url = await fetchSubtitle(result({ id: '11', get: { kind: 'opensubtitles', fileId: 11 } }));
    expect(url).toBe('http://127.0.0.1:5555/token/opensubtitles-11.srt');
    const sent = shell.sent[0];
    expect(sent).toMatchObject({ method: 'POST', body: '{"file_id":11}' });
    expect(sent.headers).toMatchObject({ 'Api-Key': osAppKey(), Authorization: `Bearer ${token}` });
    expect(useSubtitleAccounts.getState().limits.opensubtitles).toMatchObject({ downloadsLeft: 17, resetsAt: Date.parse('2026-12-01T00:00:00.000Z') });
    expect(limitsText('opensubtitles', useSubtitleAccounts.getState().limits.opensubtitles, true)).toBe('17 downloads left today');
  });

  it('says when the day’s OpenSubtitles downloads are used up, and remembers that', async () => {
    await setUp({ opensubtitles: { appKey: 'os-app-key' } });
    shell.web = [{ match: 'https://api.opensubtitles.com/api/v1/download', status: 406, body: { requests: 6, remaining: -1, message: 'You have downloaded your allowed 5 subtitles for 24h.', reset_time_utc: '2026-12-01T06:00:00.000Z' } }];
    await expect(fetchSubtitle(result({ id: '12', get: { kind: 'opensubtitles', fileId: 12 } }))).rejects.toThrow('You have used today’s OpenSubtitles downloads.');
    expect(useSubtitleAccounts.getState().limits.opensubtitles?.downloadsLeft).toBe(0);
    expect(shell.kept.size).toBe(0);
  });

  it('refuses what is not a subtitle', async () => {
    shell.files.set('https://dl.subdl.com/subtitle/h', { status: 200, bytes: enc.encode('<!DOCTYPE html><html><body>Blocked</body></html>') });
    await expect(fetchSubtitle(result({ source: 'subdl', id: 'h', get: { kind: 'subdl', url: 'https://dl.subdl.com/subtitle/h' } }))).rejects.toThrow('not a subtitle');
    shell.files.set('https://dl.subdl.com/subtitle/r', { status: 200, bytes: new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00, 1, 2]) });
    await expect(fetchSubtitle(result({ source: 'subdl', id: 'r', get: { kind: 'subdl', url: 'https://dl.subdl.com/subtitle/r' } }))).rejects.toThrow('RAR');
    shell.files.set('https://dl.subdl.com/subtitle/l', { status: 429, bytes: new Uint8Array() });
    await expect(fetchSubtitle(result({ source: 'subdl', id: 'l', get: { kind: 'subdl', url: 'https://dl.subdl.com/subtitle/l' } }))).rejects.toThrow('will not hand out more files');
    await expect(fetchSubtitle(result({ source: 'subdl', id: 'gone', get: { kind: 'subdl', url: 'https://dl.subdl.com/subtitle/gone' } }))).rejects.toThrow('could not be reached');
    expect(shell.kept.size).toBe(0);
  });

  it('knows which tracks it added', () => {
    const r = result({ id: 'w' });
    noteWebTrack('http://127.0.0.1:5555/token/opensubtitles-w.srt', r);
    expect(webTrack({ id: 4, type: 'sub', external: true, 'external-filename': 'http://127.0.0.1:5555/token/opensubtitles-w.srt' } as never)).toBe(r);
    expect(webTrack({ id: 5, type: 'sub', external: true, 'external-filename': 'https://addon.example/sub.srt' } as never)).toBeUndefined();
    expect(webTrack({ id: 6, type: 'sub' })).toBeUndefined();
  });
});

describe('signing in and testing a source', () => {
  it('signs in to OpenSubtitles, keeps the session with the secrets, and reports the allowance', async () => {
    await setUp({ opensubtitles: { appKey: 'os-app-key' } });
    const token = `x.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 86400 }))}.y`;
    shell.web = [
      { match: 'https://api.opensubtitles.com/api/v1/login', status: 200, body: { user: { allowed_downloads: 20, level: 'Sub leecher', vip: false }, base_url: 'api.opensubtitles.com', token, status: 200 } },
      { match: 'https://api.opensubtitles.com/api/v1/infos/formats', status: 200, body: { data: { output_formats: ['srt'] } } },
      { match: 'https://api.opensubtitles.com/api/v1/infos/user', status: 200, body: { data: { allowed_downloads: 20, level: 'Sub leecher', vip: false, downloads_count: 2, remaining_downloads: 18 } } },
    ];
    await signInOs(' someone ', 'pw');
    expect(shell.sent[0]).toMatchObject({ url: 'https://api.opensubtitles.com/api/v1/login', method: 'POST', body: JSON.stringify({ username: 'someone', password: 'pw' }) });
    expect(shell.secrets.get('subtitle-sources')).toMatchObject({ opensubtitles: { username: 'someone', token, host: 'api.opensubtitles.com', allowed: 20 } });
    expect(await testSource('opensubtitles')).toBe('Signed in to OpenSubtitles as someone. 18 downloads left today of 20.');
  });

  it('refuses a wrong password with a sentence, and saves nothing', async () => {
    await setUp({ opensubtitles: { appKey: 'os-app-key' } });
    shell.web = [{ match: 'https://api.opensubtitles.com/api/v1/login', status: 401, body: { message: 'Error, invalid username/password', status: 401 } }];
    await expect(signInOs('someone', 'wrong')).rejects.toThrow('OpenSubtitles did not accept that user name and password.');
    expect(shell.secrets.get('subtitle-sources')).toEqual({ opensubtitles: { appKey: 'os-app-key' } });
  });

  it('tests a SubDL key and says what is left', async () => {
    await setUp({ subdl: { key: 'subdl-key' } });
    shell.web = [{ match: 'https://api.subdl.com/api/v2/me', status: 200, body: { plan: { is_pro: false, name: 'Free' }, usage: { search: { limit: 2000, remaining: 1988 }, downloads: { limit: 50, remaining: 1 } } } }];
    expect(await testSource('subdl')).toBe('SubDL accepts the key (Free plan). 1,988 searches and 1 download left today.');
    shell.web = [{ match: 'https://api.subdl.com/api/v2/me', status: 401, body: { error: { code: 'unauthorized', message: 'Invalid API key.' } } }];
    await expect(testSource('subdl')).rejects.toThrow('SubDL did not accept that API key.');
  });

  it('says what is left in words', () => {
    expect(limitsText('opensubtitles', undefined, false)).toBe('5 downloads a day without a sign-in');
    expect(limitsText('opensubtitles', undefined, true)).toBeNull();
    expect(limitsText('opensubtitles', { downloadsLeft: 1, downloadsPerDay: 20, at: 0 }, true)).toBe('1 download left today of 20');
    expect(limitsText('opensubtitles', { downloadsPerDay: 1000, at: 0 }, true)).toBe('1,000 downloads a day');
    expect(limitsText('subdl', { searchesLeft: 1, at: 0 }, true)).toBe('1 search left today');
    expect(limitsText('subdl', undefined, true)).toBeNull();
  });
});
