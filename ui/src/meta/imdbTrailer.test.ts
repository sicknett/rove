import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// What goes out to IMDb, and what it answers. No network: the answers are IMDb's own, recorded
// (imdbTrailer.fixtures.ts), or written here where a case needs one IMDb did not give.
interface Sent {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}
const sent: Sent[] = [];
let answer: (id: string) => { status: number; body: string } | Error = () => ({ status: 500, body: '' });

vi.mock('../lib/native', () => ({
  nativeFetch: vi.fn(async (req: Sent) => {
    sent.push(req);
    const id = (JSON.parse(req.body ?? '{}') as { variables?: { id?: string } }).variables?.id ?? '';
    const a = answer(id);
    if (a instanceof Error) throw a;
    return { status: a.status, url: req.url, headers: {}, body: a.body };
  }),
}));

const T = await import('./imdbTrailer');
const F = await import('./imdbTrailer.fixtures');

const recorded: Record<string, unknown> = { tt11280740: F.SEVERANCE, tt0111161: F.SHAWSHANK, tt0390384: F.PRIMER, tt99999999: F.UNKNOWN };
const fromRecordings = (id: string) => (recorded[id] ? { status: 200, body: JSON.stringify(recorded[id]) } : { status: 200, body: JSON.stringify(F.UNKNOWN) });

/** When the recordings were made: their files expire a day later. */
const severanceExpiry = T.urlExpiry(F.SEVERANCE.data.title.primaryVideos.edges[0].node.playbackURLs[0].url)!;
const RECORDED_AT = severanceExpiry - 24 * 3600 * 1000;
const HOUR = 3600 * 1000;

/** A made-up video in IMDb's shape. */
function node(id: string, kind: 'trailer' | 'clip', name: string, runtime: number, defs: string[], expires = Math.round((RECORDED_AT + 24 * HOUR) / 1000)) {
  return {
    node: {
      id,
      contentType: { id: `amzn1.imdb.video.contenttype.${kind}` },
      name: { value: name },
      runtime: { value: runtime },
      playbackURLs: defs.map((d) => ({ url: `https://imdb-video.media-imdb.com/${id}/${d}.mp4?Expires=${expires}&Signature=sig`, videoMimeType: 'MP4', videoDefinition: d })),
    },
  };
}
const answerWith = (...edges: ReturnType<typeof node>[]) => JSON.stringify({ data: { title: { primaryVideos: { edges } } } });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(RECORDED_AT);
  T.forgetAllImdbTrailers();
  sent.length = 0;
  answer = fromRecordings;
});
afterEach(() => vi.useRealTimers());

describe("reading IMDb's answer", () => {
  it("lists a title's videos in IMDb's order, with their MP4 files largest first", () => {
    const videos = T.parseImdbVideos(JSON.stringify(F.SEVERANCE))!;
    expect(videos).toHaveLength(8);
    expect(videos[0]).toMatchObject({ id: 'vi3510815001', trailer: true, name: 'Official Trailer - Season 2', runtime: 156 });
    // The HLS playlist is left out; "SD" and "480p" are the same size, kept once.
    expect(videos[0].files.map((f) => f.height)).toEqual([1080, 720, 480]);
    expect(videos[0].files.every((f) => f.url.startsWith('https://imdb-video.media-imdb.com/') && f.expiresAt === severanceExpiry)).toBe(true);
  });

  it('tells trailers from clips', () => {
    const videos = T.parseImdbVideos(JSON.stringify(F.SHAWSHANK))!;
    expect(videos.map((v) => v.trailer)).toEqual([true, false, false, false]);
    expect(videos[0].files.map((f) => f.height)).toEqual([480]);
  });

  it('an empty list for a title without videos, or one IMDb does not know', () => {
    expect(T.parseImdbVideos(JSON.stringify(F.UNKNOWN))).toEqual([]);
    expect(T.parseImdbVideos(JSON.stringify({ data: { title: null } }))).toEqual([]);
  });

  it('no answer at all when IMDb says what went wrong instead, or sends something else', () => {
    expect(T.parseImdbVideos(JSON.stringify({ errors: [{ message: 'Too many requests' }], data: null }))).toBeUndefined();
    expect(T.parseImdbVideos('<html>Service Unavailable</html>')).toBeUndefined();
    expect(T.parseImdbVideos('null')).toBeUndefined();
  });

  it("reads the title's widest picture and passes it to the trailer chosen", () => {
    expect(T.widestAspect([{ aspectRatio: '1.90 : 1' }, { aspectRatio: '2.39 : 1' }])).toBe(2.39);
    expect(T.widestAspect([{ aspectRatio: '1.85 : 1' }])).toBe(1.85);
    expect(T.widestAspect([{ aspectRatio: '16:9 HD' }, { aspectRatio: 7 }, { aspectRatio: '9.00 : 1' }])).toBeUndefined();
    expect(T.widestAspect(null)).toBeUndefined();
    const body = JSON.stringify({ data: { title: { technicalSpecifications: { aspectRatios: { items: [{ aspectRatio: '1.90 : 1' }, { aspectRatio: '2.39 : 1' }] } }, primaryVideos: { edges: [node('vi1', 'trailer', 'Trailer', 150, ['DEF_720p'])] } } } });
    expect(T.pickImdbTrailer(T.parseImdbVideos(body), 'card')).toMatchObject({ videoId: 'vi1', filmAspect: 2.39 });
    expect(T.pickImdbTrailer(T.parseImdbVideos(answerWith(node('vi1', 'trailer', 'Trailer', 150, ['DEF_720p']))), 'card')?.filmAspect).toBeUndefined();
  });

  it('reads the sizes IMDb names', () => {
    expect(['DEF_1080p', 'DEF_720p', 'DEF_480p', 'DEF_SD', 'DEF_240p', 'DEF_AUTO', 'DEF_4K', undefined].map(T.fileHeight)).toEqual([1080, 720, 480, 480, 240, 0, 2160, 0]);
  });

  it('reads when a signed address expires', () => {
    expect(T.urlExpiry('https://x/v.mp4?Expires=1796146088&Signature=s')).toBe(1796146088000);
    expect(T.urlExpiry('https://x/v.mp4?a=1&expires=1796146088000')).toBe(1796146088000);
    expect(T.urlExpiry('https://x/v.mp4')).toBeUndefined();
  });
});

describe('choosing the trailer and its file', () => {
  it("IMDb's first trailer, at 720p for a card and 1080p for the banner", () => {
    const videos = T.parseImdbVideos(JSON.stringify(F.SEVERANCE));
    expect(T.pickImdbTrailer(videos, 'card')).toMatchObject({ videoId: 'vi3510815001', height: 720 });
    expect(T.pickImdbTrailer(videos, 'banner')).toMatchObject({ videoId: 'vi3510815001', height: 1080 });
  });

  it('a trailer that only comes in SD, rather than none', () => {
    expect(T.pickImdbTrailer(T.parseImdbVideos(JSON.stringify(F.SHAWSHANK)), 'banner')).toMatchObject({ videoId: 'vi3877612057', height: 480 });
  });

  it('never a clip', () => {
    expect(T.pickImdbTrailer(T.parseImdbVideos(JSON.stringify(F.PRIMER)), 'card')).toBeUndefined();
  });

  it('the film before an advert for its release, HD before SD, and more than a short spot', () => {
    const videos = T.parseImdbVideos(
      answerWith(
        node('vi1000001', 'trailer', 'Get Tickets Now', 61, ['DEF_1080p']),
        node('vi1000002', 'trailer', 'Watch Now on Apple TV+', 31, ['DEF_1080p']),
        node('vi1000003', 'trailer', 'Official Trailer', 130, ['DEF_SD']),
        node('vi1000004', 'trailer', 'Teaser', 16, ['DEF_720p']),
        node('vi1000005', 'trailer', 'Final Trailer', 120, ['DEF_720p', 'DEF_1080p']),
      ),
    );
    expect(T.pickImdbTrailer(videos, 'card')?.videoId).toBe('vi1000005');
    // Without that one: HD before SD, though the HD one is short.
    expect(T.pickImdbTrailer(videos?.slice(0, 4), 'card')?.videoId).toBe('vi1000004');
    // Among adverts alone, still one of them rather than nothing.
    expect(T.pickImdbTrailer(videos?.slice(0, 2), 'card')?.videoId).toBe('vi1000001');
  });

  it('never 4K, and nearer 720p than 480p for a card', () => {
    const files = [2160, 1080, 480].map((height) => ({ url: `https://x/${height}.mp4`, height }));
    expect(T.pickFile(files, 'card')?.height).toBe(1080);
    expect(T.pickFile(files, 'banner')?.height).toBe(1080);
    expect(T.pickFile([{ url: 'https://x/4k.mp4', height: 2160 }], 'banner')).toBeUndefined();
    expect(T.pickFile([{ url: 'https://x/240.mp4', height: 240 }], 'card')).toBeUndefined();
  });
});

describe('the IMDb id', () => {
  it("is the title's own when it is one, else TMDB's", () => {
    expect(T.imdbIdOf('tt0111161')).toBe('tt0111161');
    expect(T.imdbIdOf('tt0903747:2:3')).toBe('tt0903747');
    expect(T.imdbIdOf('tmdb:1396', 'tt0903747')).toBe('tt0903747');
    expect(T.imdbIdOf('tmdb:1396', null)).toBeUndefined();
    expect(T.imdbIdOf('kitsu:1', 'nonsense')).toBeUndefined();
    expect(T.imdbIdOf(undefined)).toBeUndefined();
  });
});

describe('asking IMDb', () => {
  it('one POST to its GraphQL service with the id, naming the client, and nothing personal', async () => {
    await T.imdbTrailer('tt11280740', 'card');
    expect(sent).toHaveLength(1);
    const [req] = sent;
    expect(req.url).toBe('https://api.graphql.imdb.com/');
    expect(req.method).toBe('POST');
    expect(req.headers).toEqual({ 'content-type': 'application/json', accept: 'application/json', 'x-imdb-client-name': 'rove' });
    const body = JSON.parse(req.body!) as { query: string; variables: { id: string } };
    expect(body.variables).toEqual({ id: 'tt11280740' });
    expect(body.query).toContain('primaryVideos(first: 8)');
    expect(body.query).toContain('playbackURLs { url videoMimeType videoDefinition }');
  });

  it('asks once for a title, for every size, and for callers who ask at the same time', async () => {
    const [a, b] = await Promise.all([T.imdbTrailer('tt11280740', 'card'), T.imdbTrailer('tt11280740', 'banner')]);
    await T.imdbTrailer('tt11280740', 'card');
    expect(sent).toHaveLength(1);
    expect(a?.height).toBe(720);
    expect(b?.height).toBe(1080);
    expect(T.peekImdbTrailer('tt11280740', 'card')?.videoId).toBe('vi3510815001');
  });

  it('is not known before it is asked, and nothing is asked for what is not an IMDb id', async () => {
    expect(T.peekImdbTrailer('tt11280740', 'card')).toBeUndefined();
    expect(T.peekImdbTrailer('tmdb:1', 'card')).toBeNull();
    expect(await T.imdbTrailer('tmdb:1', 'card')).toBeNull();
    expect(await T.imdbTrailer(undefined, 'card')).toBeNull();
    expect(sent).toHaveLength(0);
  });

  it('keeps a found trailer for six hours, well inside the day its files work', async () => {
    await T.imdbTrailer('tt11280740', 'card');
    vi.setSystemTime(RECORDED_AT + 5.9 * HOUR);
    await T.imdbTrailer('tt11280740', 'card');
    expect(sent).toHaveLength(1);
    vi.setSystemTime(RECORDED_AT + 6.1 * HOUR);
    await T.imdbTrailer('tt11280740', 'card');
    expect(sent).toHaveLength(2);
  });

  it('asks again half an hour before the files expire, when that comes sooner', async () => {
    const soon = Math.round((RECORDED_AT + 2 * HOUR) / 1000);
    answer = () => ({ status: 200, body: answerWith(node('vi2000001', 'trailer', 'Official Trailer', 120, ['DEF_720p'], soon)) });
    await T.imdbTrailer('tt1234567', 'card');
    vi.setSystemTime(RECORDED_AT + 1.4 * HOUR);
    expect(T.peekImdbTrailer('tt1234567', 'card')?.videoId).toBe('vi2000001');
    vi.setSystemTime(RECORDED_AT + 1.6 * HOUR);
    expect(T.peekImdbTrailer('tt1234567', 'card')).toBeUndefined();
    await T.imdbTrailer('tt1234567', 'card');
    expect(sent).toHaveLength(2);
  });

  it('remembers a title without a trailer for half a day', async () => {
    expect(await T.imdbTrailer('tt0390384', 'card')).toBeNull();
    vi.setSystemTime(RECORDED_AT + 11 * HOUR);
    expect(await T.imdbTrailer('tt0390384', 'card')).toBeNull();
    expect(T.peekImdbTrailer('tt0390384', 'card')).toBeNull();
    expect(sent).toHaveLength(1);
    vi.setSystemTime(RECORDED_AT + 13 * HOUR);
    await T.imdbTrailer('tt0390384', 'card');
    expect(sent).toHaveLength(2);
  });

  it('a request that went wrong: null, and not asked again for two minutes', async () => {
    answer = () => new Error('timed out');
    expect(await T.imdbTrailer('tt11280740', 'card')).toBeNull();
    expect(await T.imdbTrailer('tt11280740', 'card')).toBeNull();
    expect(sent).toHaveLength(1);
    // Other titles are still asked.
    answer = fromRecordings;
    expect((await T.imdbTrailer('tt0111161', 'card'))?.height).toBe(480);
    vi.setSystemTime(RECORDED_AT + 3 * 60 * 1000);
    expect((await T.imdbTrailer('tt11280740', 'card'))?.height).toBe(720);
    expect(sent).toHaveLength(3);
  });

  it('turned away: IMDb is not asked about anything for a quarter of an hour', async () => {
    answer = () => ({ status: 429, body: '' });
    expect(await T.imdbTrailer('tt11280740', 'card')).toBeNull();
    answer = fromRecordings;
    expect(await T.imdbTrailer('tt0111161', 'card')).toBeNull();
    expect(T.peekImdbTrailer('tt0111161', 'card')).toBeNull();
    expect(sent).toHaveLength(1);
    vi.setSystemTime(RECORDED_AT + 16 * 60 * 1000);
    expect((await T.imdbTrailer('tt0111161', 'card'))?.height).toBe(480);
    expect(sent).toHaveLength(2);
  });

  it('an answer with errors in it counts as being turned away', async () => {
    answer = () => ({ status: 200, body: JSON.stringify({ errors: [{ message: 'Rate exceeded' }] }) });
    expect(await T.imdbTrailer('tt11280740', 'card')).toBeNull();
    answer = fromRecordings;
    expect(await T.imdbTrailer('tt0111161', 'card')).toBeNull();
    expect(sent).toHaveLength(1);
  });

  it('a file that would not play: the title is asked again next time', async () => {
    await T.imdbTrailer('tt11280740', 'card');
    T.forgetImdbTrailer('tt11280740');
    expect(T.peekImdbTrailer('tt11280740', 'card')).toBeUndefined();
    await T.imdbTrailer('tt11280740', 'card');
    expect(sent).toHaveLength(2);
  });
});
