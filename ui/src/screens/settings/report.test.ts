import { describe, expect, it, vi } from 'vitest';

vi.mock('../../bridge', () => ({ inShell: false }));

const { buildReport, lastLines, readableTimes, readLogTail, REPORT_LOG_LINES, REPORT_NOTICE, reportFileName, scrubLine, scrubLog, windowsName } = await import('./report');

describe('what is taken out of a log line', () => {
  it('cuts an address down to its scheme and host: no path, no query, no sign-in', () => {
    expect(scrubLine('mpv[ffmpeg] https: Failed to open https://cdn.debrid.example/dl/9f8a7b6c5d4e/Movie.2024.2160p.mkv?token=abc123&expires=1')).toBe('mpv[ffmpeg] https: Failed to open https://cdn.debrid.example/[removed]');
    expect(scrubLine('opening http://user:hunter2@plex.home.example:32400/library/parts/1/file.mkv')).toBe('opening http://plex.home.example/[removed]');
    // An addon link carries its configuration, keys included, in its path.
    expect(scrubLine('page: addon https://aiostreams.example/eyJhcGlLZXkiOiJzZWNyZXQifQ/manifest.json did not answer')).toBe('page: addon https://aiostreams.example/[removed] did not answer');
    // A bare host has nothing to remove; it says which service a line is about.
    expect(scrubLine('page http://rove.localhost/ (files from web)')).toBe('page http://rove.localhost/[removed] (files from web)');
    expect(scrubLine('could not reach https://api.trakt.tv')).toBe('could not reach https://api.trakt.tv');
  });

  it('removes an address by number altogether, in an address or on its own', () => {
    expect(scrubLine('GET http://203.0.113.7:8096/Videos/55/stream.mkv?api_key=abcd')).toBe('GET http://[address]/[removed]');
    expect(scrubLine('connected to 192.168.1.20:32400 after 40 ms')).toBe('connected to [address] after 40 ms');
    expect(scrubLine('rtsp://[2001:db8::1]:554/live')).toBe('rtsp://[address]/[removed]');
  });

  it('removes the value of anything named like a key, a token or a password', () => {
    expect(scrubLine('request failed: api_key=1a2b3c4d5e6f status=401')).toBe('request failed: api_key=[removed] status=401');
    expect(scrubLine('tracker {"access_token":"abc.def.ghi","expires_in":86400}')).toBe('tracker {"access_token":[removed],"expires_in":86400}');
    expect(scrubLine('sign-in password: hunter2')).toBe('sign-in password: [removed]');
    expect(scrubLine("refresh_token = 'zzzz-yyyy'; next")).toBe('refresh_token = [removed]; next');
    expect(scrubLine('X-Api-Key: QWERTY12345')).toBe('X-Api-Key: [removed]');
    expect(scrubLine('apikey=K&limit=100')).toBe('apikey=[removed]&limit=100');
    expect(scrubLine('Authorization: Bearer abcdefghijklmnop')).not.toMatch(/abcdefghijklmnop/);
    expect(scrubLine('sent header Bearer abcdefghijklmnop to host')).toBe('sent header Bearer [removed] to host');
    expect(scrubLine('device_code: 8c1f user_code: ABCD1234')).toBe('device_code: [removed] user_code: [removed]');
  });

  it('removes what is a key by its shape, whatever it is called', () => {
    // A TMDB or MDBList key (32 hex), a hash.
    expect(scrubLine('using 0123456789abcdef0123456789abcdef for lookups')).toBe('using [removed] for lookups');
    // A JSON Web Token.
    expect(scrubLine('got eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U back')).toBe('got [removed] back');
    // PublicMetaDB's keys, and the usual "sk-" kind.
    expect(scrubLine('key pm-AbCdEf0123456789xyz rejected')).toBe('key [removed] rejected');
    expect(scrubLine('assistant sk-ant-api03-AAAAAAAAAAAAAAAAAAAA refused')).toBe('assistant [removed] refused');
    // A long run of base64.
    expect(scrubLine('blob QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVowMTIzNDU2Nzg5YWJjZGVm== end')).toBe('blob [removed] end');
  });

  it('removes who the PC belongs to: the user folder and e-mail addresses', () => {
    // A user name with a space in it goes whole.
    expect(scrubLine('libmpv C:\\Users\\Jane Doe\\AppData\\Local\\ROVE\\mpv\\libmpv-2.dll (client API 2.4)')).toBe('libmpv C:\\Users\\[user]\\AppData\\Local\\ROVE\\mpv\\libmpv-2.dll (client API 2.4)');
    expect(scrubLine('files from C:/Users/jane/AppData/Local/ROVE/web')).toBe('files from C:/Users/[user]/AppData/Local/ROVE/web');
    expect(scrubLine('signed in as jane.doe@example.com')).toBe('signed in as [email]');
  });

  it('leaves an ordinary line as it is', () => {
    for (const line of [
      '1764500000.123 INFO  ROVE 0.3.1 starting',
      '1764500012.500 INFO  player: file-loaded',
      '1764500090.001 WARN  mpv[ao/wasapi] There are no playback devices available',
      '1764500100.250 INFO  video window shown (window keeps children clear: true)',
      '1764500120.000 ERROR playback failed: unrecognized file format',
      '1764500130.000 INFO  audio output is back (wasapi)',
      '1764500140.000 WARN  refused command Some("run")',
    ]) {
      expect(scrubLine(line)).toBe(line);
    }
  });

  it('scrubs every line of a log and keeps the lines apart', () => {
    const log = ['a https://x.example/secret/path', 'b token=abc', 'c plain'].join('\r\n');
    expect(scrubLog(log)).toBe(['a https://x.example/[removed]', 'b token=[removed]', 'c plain'].join('\n'));
  });
});

describe('the report', () => {
  it('carries the last few hundred lines, not the whole log', () => {
    const log = Array.from({ length: 1000 }, (_, i) => `line ${i + 1}`).join('\n') + '\n\n';
    const tail = lastLines(log).split('\n');
    expect(tail).toHaveLength(REPORT_LOG_LINES);
    expect(tail[0]).toBe(`line ${1000 - REPORT_LOG_LINES + 1}`);
    expect(tail.at(-1)).toBe('line 1000');
    expect(lastLines('one\n\ntwo\n', 5)).toBe('one\ntwo');
  });

  it('turns the log\'s seconds into times a person can read', () => {
    expect(readableTimes('1764500000.123 INFO  ROVE 0.3.1 starting')).toBe('2025-11-30 10:53:20Z INFO  ROVE 0.3.1 starting');
    // Only at the start of a line: a number inside a message is left alone.
    expect(readableTimes('x 1764500000.123 y')).toBe('x 1764500000.123 y');
  });

  it('says the version, the system, and to read it first, and holds no secret from the log', () => {
    const text = buildReport({
      appVersion: '0.3.1',
      windows: 'Windows 11 (platform version 19.0.0)',
      at: Date.UTC(2026, 10, 30, 12, 0, 0),
      log: '1764500000.123 INFO  ROVE 0.3.1 starting\n1764500001.000 ERROR mpv[ffmpeg] Failed to open https://cdn.example/dl/abc/movie.mkv?token=SECRETVALUE\n',
    });
    const lines = text.split('\n');
    expect(lines[0]).toBe('ROVE report, made 2026-11-30 12:00:00Z');
    expect(lines[1]).toBe(REPORT_NOTICE);
    expect(text).toContain('ROVE version: 0.3.1');
    expect(text).toContain('Windows: Windows 11 (platform version 19.0.0)');
    expect(text).toContain('Log, last 2 lines (times in UTC):');
    expect(text).toContain('Failed to open https://cdn.example/[removed]');
    expect(text).not.toMatch(/SECRETVALUE|movie\.mkv|dl\/abc/);
  });

  it('says so when there is no log to read, or it could not be read', () => {
    const base = { appVersion: '0.3.1', windows: 'Windows 10 or 11 (NT 10.0)', at: 0 };
    expect(buildReport({ ...base, log: null })).toMatch(/Log: not available here/);
    expect(buildReport({ ...base, log: null, logError: 'the log could not be read (500)' })).toMatch(/Log: the log could not be read \(500\)/);
    expect(buildReport({ ...base, log: '' })).toMatch(/\(the log is empty\)/);
  });

  it('has no log outside the app, and asks nobody for one', async () => {
    await expect(readLogTail()).resolves.toBeNull();
  });

  it('is saved under a name with its day', () => {
    expect(reportFileName(Date.UTC(2026, 10, 30, 23, 0))).toBe('ROVE report 2026-11-30.txt');
  });
});

describe('the Windows version', () => {
  it('tells Windows 11 from 10 by the platform version', () => {
    expect(windowsName('19.0.0', '')).toBe('Windows 11 (platform version 19.0.0)');
    expect(windowsName('13.0.0', '')).toBe('Windows 11 (platform version 13.0.0)');
    expect(windowsName('10.0.0', '')).toBe('Windows 10 (platform version 10.0.0)');
  });

  it('falls back on the user agent, which cannot tell the two apart, and says so', () => {
    expect(windowsName(undefined, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36')).toBe('Windows 10 or 11 (NT 10.0)');
    expect(windowsName(undefined, 'Mozilla/5.0 (X11; Linux x86_64)')).toBe('not Windows, or not known');
  });
});
