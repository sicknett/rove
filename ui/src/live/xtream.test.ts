import { describe, expect, it } from 'vitest';
import {
  apiUrl, episodeUrl, fromBase64, liveUrl, loginFromUrl, movieUrl, normalizeServer, outputFor, readAccount, readCategories, readEpg, readEpisodes, readLiveStreams, readMovies, readShows, splitYear, timeshiftUrl, toFlag, toList, toNumber, xmltvUrl, zoneOffsetSec, XtreamError,
} from './xtream';

const login = { server: 'http://tv.example:8080', username: 'alice@mail.example', password: 'p&ss/w0rd' };
const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

describe('addresses', () => {
  it('builds the API, guide and stream addresses with the sign-in escaped', () => {
    expect(apiUrl(login)).toBe('http://tv.example:8080/player_api.php?username=alice%40mail.example&password=p%26ss%2Fw0rd');
    expect(apiUrl(login, 'get_short_epg', { stream_id: 12, limit: 6 })).toBe('http://tv.example:8080/player_api.php?username=alice%40mail.example&password=p%26ss%2Fw0rd&action=get_short_epg&stream_id=12&limit=6');
    expect(xmltvUrl(login)).toBe('http://tv.example:8080/xmltv.php?username=alice%40mail.example&password=p%26ss%2Fw0rd');
    expect(liveUrl(login, 101, 'ts')).toBe('http://tv.example:8080/live/alice%40mail.example/p%26ss%2Fw0rd/101.ts');
    expect(movieUrl(login, 9001, 'mkv')).toBe('http://tv.example:8080/movie/alice%40mail.example/p%26ss%2Fw0rd/9001.mkv');
    expect(episodeUrl(login, '7002', '')).toBe('http://tv.example:8080/series/alice%40mail.example/p%26ss%2Fw0rd/7002.mp4');
  });

  it('tidies what is typed as the server', () => {
    expect(normalizeServer(' tv.example:8080/ ')).toBe('http://tv.example:8080');
    expect(normalizeServer('https://tv.example/player_api.php?username=a&password=b')).toBe('https://tv.example');
    expect(normalizeServer('HTTP://TV.Example:80/c/')).toBe('http://tv.example');
    expect(normalizeServer('file:///C:/x')).toBe('');
    expect(normalizeServer('')).toBe('');
  });

  it('finds a sign-in in a pasted playlist link', () => {
    expect(loginFromUrl('http://tv.example:8080/get.php?username=alice&password=s3cret&type=m3u_plus&output=ts')).toEqual({ server: 'http://tv.example:8080', username: 'alice', password: 's3cret' });
    expect(loginFromUrl('https://tv.example/player_api.php?username=a%40b&password=c')).toEqual({ server: 'https://tv.example', username: 'a@b', password: 'c' });
    expect(loginFromUrl('https://lists.example/my.m3u?username=a&password=b')).toBeNull();
    expect(loginFromUrl('https://iptv-org.github.io/iptv/index.m3u')).toBeNull();
    expect(loginFromUrl('not an address')).toBeNull();
  });
});

describe('forgiving converters', () => {
  it('reads numbers, flags and lists however the panel wrote them', () => {
    expect([toNumber(5), toNumber('5'), toNumber(' 7.5 '), toNumber(''), toNumber(null), toNumber('x'), toNumber(Number.NaN)]).toEqual([5, 5, 7.5, undefined, undefined, undefined, undefined]);
    expect([toFlag(1), toFlag('1'), toFlag(true), toFlag('true'), toFlag(0), toFlag('0'), toFlag(''), toFlag(null), toFlag('false')]).toEqual([true, true, true, true, false, false, false, false, false]);
    expect(toList({ 0: 'a', 1: 'b' })).toEqual(['a', 'b']);
    expect(toList(null)).toEqual([]);
    expect(toList('x')).toEqual([]);
  });

  it('reads guide text that is base64, and leaves plain text alone', () => {
    expect(fromBase64(b64('Der Tatort: München – Folge 5'))).toBe('Der Tatort: München – Folge 5');
    expect(fromBase64(b64('أخبار المساء'))).toBe('أخبار المساء');
    expect(fromBase64('TmV3cyBhdCBUZW4=')).toBe('News at Ten');
    // Plain titles a few panels send. Some happen to be valid base64 of bytes that are not text.
    expect(fromBase64('News')).toBe('News');
    expect(fromBase64('Test')).toBe('Test');
    expect(fromBase64('Match of the Day')).toBe('Match of the Day');
    expect(fromBase64('')).toBe('');
    expect(fromBase64(null)).toBe('');
    expect(fromBase64(12)).toBe('12');
  });
});

// Shaped like real answers: numbers as text, a null expiry, 0/1 flags.
const AUTH = {
  user_info: {
    username: 'alice', password: 's3cret', message: '', auth: 1, status: 'Active', exp_date: '1798761600', is_trial: '0', active_cons: '0', created_at: '1700000000', max_connections: '2',
    allowed_output_formats: ['m3u8', 'ts', 'rtmp'],
  },
  server_info: { url: 'tv.example', port: '8080', https_port: '8443', server_protocol: 'http', rtmp_port: '8880', timezone: 'Europe/Lisbon', timestamp_now: 1796068800, time_now: '2026-11-30 20:00:00', process: true },
};

describe('the sign-in answer', () => {
  it('reads the account', () => {
    expect(readAccount(AUTH)).toEqual({ status: 'Active', expires: 1798761600, maxConnections: 2, formats: ['m3u8', 'ts', 'rtmp'], timezone: 'Europe/Lisbon', tzOffsetSec: 0 });
  });

  it('reads an account that never runs out, and a server on another clock', () => {
    const a = readAccount({ user_info: { ...AUTH.user_info, exp_date: null, auth: '1' }, server_info: { ...AUTH.server_info, timezone: 'Not/AZone', time_now: '2026-11-30 21:00:03' } });
    expect(a.expires).toBeUndefined();
    expect(a.tzOffsetSec).toBe(3600);
    // A zone name this PC does not know falls back to the measured offset.
    expect(zoneOffsetSec(a, 1796068800)).toBe(3600);
  });

  it('says why a sign-in cannot be used', () => {
    expect(() => readAccount({ user_info: { auth: 0 } })).toThrow(/did not accept/);
    expect(() => readAccount({ user_info: { ...AUTH.user_info, status: 'Expired' } })).toThrow(/run out/);
    expect(() => readAccount({ user_info: { ...AUTH.user_info, status: 'Banned' } })).toThrow(/banned/);
    expect(() => readAccount('<html>404</html>')).toThrow(XtreamError);
    expect(() => readAccount(null)).toThrow(/did not answer like an Xtream panel/);
  });

  it('asks for a container the account allows', () => {
    expect(outputFor({ formats: ['m3u8', 'ts'] })).toBe('ts');
    expect(outputFor({ formats: ['m3u8'] })).toBe('m3u8');
    expect(outputFor({ formats: ['m3u8'] }, 'ts')).toBe('m3u8');
    expect(outputFor({ formats: ['m3u8', 'ts'] }, 'm3u8')).toBe('m3u8');
    expect(outputFor(undefined)).toBe('ts');
    expect(outputFor({}, 'm3u8')).toBe('m3u8');
  });
});

const CATEGORIES = [
  { category_id: '12', category_name: 'UK | Entertainment', parent_id: 0 },
  { category_id: 7, category_name: 'Sports', parent_id: 0 },
  { category_id: '', category_name: 'Broken' },
];

const STREAMS = [
  { num: 1, name: 'UK: BBC One HD', stream_type: 'live', stream_id: 101, stream_icon: 'https://logos.example/bbc1.png', epg_channel_id: 'bbc1.uk', added: '1700000000', is_adult: '0', category_id: '12', category_ids: [12], custom_sid: '', tv_archive: 1, direct_source: '', tv_archive_duration: 7 },
  { num: '2', name: 'Sky Sports Main Event', stream_type: 'live', stream_id: '102', stream_icon: '', epg_channel_id: null, added: '1700000001', is_adult: 0, category_id: 7, category_ids: [7, 12], custom_sid: null, tv_archive: '0', direct_source: 'http://cdn.example/direct/102.m3u8', tv_archive_duration: '0' },
  { num: 3, name: 'Archive Without Days', stream_type: 'live', stream_id: 103, stream_icon: 'not a link', epg_channel_id: '', category_id: '99', tv_archive: '1', tv_archive_duration: null },
  { num: 4, name: 'Radio Two', stream_type: 'radio_streams', stream_id: 104, category_id: '7', tv_archive: 0, is_adult: '1' },
  { num: 5, name: 'Twice', stream_type: 'live', stream_id: 101, category_id: '7' },
  { name: 'No id' },
  null,
];

describe('channels', () => {
  const categories = readCategories(CATEGORIES);
  const channels = readLiveStreams(STREAMS, categories);

  it('reads categories with ids as text or numbers', () => {
    expect(categories).toEqual([{ id: '12', name: 'UK | Entertainment' }, { id: '7', name: 'Sports' }]);
    expect(readCategories({ 0: CATEGORIES[1] })).toEqual([{ id: '7', name: 'Sports' }]);
    expect(readCategories(null)).toEqual([]);
  });

  it('reads channels with numbers as text, flags as 0/1 and missing fields', () => {
    expect(channels).toEqual([
      { id: 'x101', sid: 101, name: 'UK: BBC One HD', groups: ['UK | Entertainment'], logo: 'https://logos.example/bbc1.png', num: 1, tvgId: 'bbc1.uk', catchup: { mode: 'xc', days: 7 } },
      { id: 'x102', sid: 102, name: 'Sky Sports Main Event', groups: ['Sports', 'UK | Entertainment'], num: 2, direct: 'http://cdn.example/direct/102.m3u8' },
      { id: 'x103', sid: 103, name: 'Archive Without Days', groups: [], num: 3 },
      { id: 'x104', sid: 104, name: 'Radio Two', groups: ['Sports'], num: 4, radio: true, adult: true },
    ]);
  });

  it('reads an answer that is not a list as no channels', () => {
    expect(readLiveStreams({ user_info: { auth: 0 } }, categories)).toEqual([]);
    expect(readLiveStreams(null, categories)).toEqual([]);
  });
});

describe('the guide for a channel', () => {
  const EPG = {
    epg_listings: [
      { id: '900', epg_id: '12', title: b64('The One Show'), lang: 'en', start: '2026-11-30 19:00:00', end: '2026-11-30 19:30:00', description: b64('Live magazine show.'), channel_id: 'bbc1.uk', start_timestamp: '1796065200', stop_timestamp: '1796067000', now_playing: 0, has_archive: 1 },
      { id: '901', epg_id: '12', title: b64('EastEnders'), lang: 'en', start: '2026-11-30 19:30:00', end: '2026-11-30 20:00:00', description: '', channel_id: 'bbc1.uk', start_timestamp: 1796067000, stop_timestamp: 1796068800, now_playing: 1, has_archive: 0 },
      { id: '901', title: b64('EastEnders (again)'), start_timestamp: 1796067000, stop_timestamp: 1796068800 },
      { id: '902', title: '', start_timestamp: 1796068800, stop_timestamp: 1796070600 },
      { id: '903', title: b64('Backwards'), start_timestamp: 1796070600, stop_timestamp: 1796070000 },
    ],
  };

  it('reads base64 titles, times as text or numbers, and drops what cannot be shown', () => {
    expect(readEpg(EPG)).toEqual([
      { start: 1796065200, stop: 1796067000, title: 'The One Show', desc: 'Live magazine show.', archived: true },
      { start: 1796067000, stop: 1796068800, title: 'EastEnders' },
    ]);
    expect(readEpg({ epg_listings: [] })).toEqual([]);
    expect(readEpg([])).toEqual([]);
    expect(readEpg(null)).toEqual([]);
  });

  it('reads local times when the panel gives no timestamps', () => {
    const old = { epg_listings: [{ title: b64('Telejornal'), start: '2026-07-01 20:00:00', end: '2026-07-01 21:00:00' }] };
    // Lisbon is an hour ahead of UTC in July.
    expect(readEpg(old, { timezone: 'Europe/Lisbon' })).toEqual([{ start: Date.parse('2026-07-01T19:00:00Z') / 1000, stop: Date.parse('2026-07-01T20:00:00Z') / 1000, title: 'Telejornal' }]);
    expect(readEpg(old, { tzOffsetSec: -18000 })[0].start).toBe(Date.parse('2026-07-02T01:00:00Z') / 1000);
  });
});

describe('catch-up addresses', () => {
  it('writes the start in the server’s own time, with the length in minutes', () => {
    const start = Date.parse('2026-07-01T19:00:00Z') / 1000;
    expect(timeshiftUrl(login, 101, start, 3600, { timezone: 'Europe/Lisbon' }, 'ts')).toBe('http://tv.example:8080/timeshift/alice%40mail.example/p%26ss%2Fw0rd/60/2026-07-01:20-00/101.ts');
    expect(timeshiftUrl(login, 101, start, 1750, { timezone: 'America/New_York' }, 'm3u8')).toBe('http://tv.example:8080/timeshift/alice%40mail.example/p%26ss%2Fw0rd/30/2026-07-01:15-00/101.m3u8');
    // In winter New York is five hours behind, and the date can be the day before.
    const winter = Date.parse('2026-12-01T02:30:00Z') / 1000;
    expect(timeshiftUrl(login, 5, winter, 60, { timezone: 'America/New_York' }, 'ts')).toContain('/1/2026-11-30:21-30/5.ts');
    expect(timeshiftUrl(login, 5, winter, 60, undefined, 'ts')).toContain('/2026-12-01:02-30/5.ts');
  });
});

describe('films and series', () => {
  const cats = readCategories([{ category_id: '3', category_name: 'Action' }]);

  it('reads films', () => {
    const movies = readMovies(
      [
        { num: 1, name: 'Heat (1995)', stream_type: 'movie', stream_id: 9001, stream_icon: 'https://img.example/heat.jpg', rating: '8.3', rating_5based: 4.2, added: '1700000000', category_id: '3', container_extension: 'mkv', custom_sid: '', direct_source: '', tmdb: '949' },
        { name: 'No Extension', stream_id: '9002', rating: 0, category_id: 44 },
        { name: '', stream_id: 9003 },
      ],
      cats,
    );
    expect(movies).toEqual([
      { id: 9001, name: 'Heat (1995)', ext: 'mkv', poster: 'https://img.example/heat.jpg', rating: 8.3, added: 1700000000, category: 'Action', tmdbId: 949, year: 1995 },
      { id: 9002, name: 'No Extension', ext: 'mp4' },
    ]);
  });

  it('reads series and their episodes, keyed by season or as lists', () => {
    expect(readShows([{ series_id: 55, name: 'Lost', cover: 'https://img.example/lost.jpg', plot: 'Plane crash.', genre: 'Drama', releaseDate: '2004-09-22', rating: '8', backdrop_path: ['https://img.example/lost-bg.jpg'], category_id: '3', tmdb: 4607 }], cats)).toEqual([
      { id: 55, name: 'Lost', poster: 'https://img.example/lost.jpg', backdrop: 'https://img.example/lost-bg.jpg', plot: 'Plane crash.', genre: 'Drama', rating: 8, year: 2004, category: 'Action', tmdbId: 4607 },
    ]);
    const info = {
      seasons: [],
      info: { name: 'Lost' },
      episodes: {
        '2': [{ id: '7101', episode_num: '1', title: 'Man of Science', container_extension: 'mkv', info: [], season: 2 }],
        '1': [
          { id: '7002', episode_num: 2, title: 'Pilot (2)', container_extension: 'mp4', info: { duration_secs: '2520', plot: 'More.', movie_image: 'https://img.example/s1e2.jpg' }, season: '1', direct_source: '' },
          { id: '7001', episode_num: 1, title: 'Pilot (1)', container_extension: 'mp4', info: { duration_secs: 2520 } },
        ],
      },
    };
    expect(readEpisodes(info)).toEqual([
      { id: '7001', season: 1, episode: 1, title: 'Pilot (1)', ext: 'mp4', durationSec: 2520 },
      { id: '7002', season: 1, episode: 2, title: 'Pilot (2)', ext: 'mp4', plot: 'More.', still: 'https://img.example/s1e2.jpg', durationSec: 2520 },
      { id: '7101', season: 2, episode: 1, title: 'Man of Science', ext: 'mkv' },
    ]);
    expect(readEpisodes({ episodes: [[{ id: 1, episode_num: 1, title: 'A', season: 1 }]] })).toEqual([{ id: '1', season: 1, episode: 1, title: 'A', ext: 'mp4' }]);
    expect(readEpisodes(null)).toEqual([]);
  });

  it('splits a year off a title', () => {
    expect(splitYear('Heat (1995)')).toEqual({ title: 'Heat', year: 1995 });
    expect(splitYear('Blade Runner 2049')).toEqual({ title: 'Blade Runner 2049' });
    expect(splitYear('Dune - 2021')).toEqual({ title: 'Dune', year: 2021 });
    expect(splitYear('1917')).toEqual({ title: '1917' });
    expect(splitYear('Alien')).toEqual({ title: 'Alien' });
  });
});
