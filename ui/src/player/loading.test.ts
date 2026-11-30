import { beforeEach, describe, expect, it } from 'vitest';
import { askingLine, FINDING_SHOWS_AFTER_MS, loadStatus, OPENING_SHOWS_AFTER_MS, resetLoading, showLoading, type LoadInput } from './loading';
import type { PlayTarget } from './session';

const film: PlayTarget = { type: 'movie', metaId: 'tt1', videoId: 'tt1', name: 'A Film' };
const other: PlayTarget = { type: 'series', metaId: 'tt2', videoId: 'tt2:1:2', season: 1, episode: 2, name: 'A Show' };
const idle = { loading: false, started: false, pausedForCache: false, cacheBuffering: 100, error: null };
const input = (p: Partial<LoadInput>): LoadInput => ({ finding: null, asking: null, session: null, player: idle, ...p });

describe('the loading status, phase by phase', () => {
  it('says the title is being looked up while a launch is prepared', () => {
    const s = loadStatus(input({ finding: { ...film, videoId: 'pending:movie:tt1:play' } }));
    expect(s).toMatchObject({ phase: 'preparing', text: 'Getting the title’s details' });
  });

  it('counts the providers that have answered while sources are found', () => {
    const asking = { videoId: 'tt1', total: 5, answered: 0, servers: 0, found: 0 };
    expect(loadStatus(input({ finding: film, asking }))).toMatchObject({ phase: 'finding', text: 'Finding sources · 0 of 5 addons answered' });
    const three = loadStatus(input({ finding: film, asking: { ...asking, answered: 3, found: 12 } }))!;
    expect(three.text).toBe('Finding sources · 3 of 5 addons answered');
    // The line moves with the answers, and never back.
    expect(three.progress).toBeGreaterThan(loadStatus(input({ finding: film, asking }))!.progress);
    expect(askingLine({ videoId: 'x', total: 1, answered: 0, servers: 0, found: 0 })).toBe('Finding sources · 0 of 1 addon answered');
    expect(askingLine({ videoId: 'x', total: 3, answered: 1, servers: 1, found: 0 })).toBe('Finding sources · 1 of 3 addons and servers answered');
    expect(askingLine({ videoId: 'x', total: 1, answered: 0, servers: 1, found: 0 })).toBe('Finding sources · 0 of 1 server answered');
    // A count that belongs to another video's search is not this one's.
    expect(loadStatus(input({ finding: film, asking: { ...asking, videoId: 'tt9', answered: 4 } }))!.text).toBe('Finding sources');
  });

  it('says the stream is opening until mpv has loaded it, then that playback is starting', () => {
    const session = { target: film };
    expect(loadStatus(input({ session, player: { ...idle, loading: true } }))).toMatchObject({ phase: 'opening', text: 'Opening the stream' });
    expect(loadStatus(input({ session, player: idle }))).toMatchObject({ phase: 'opening', text: 'Starting playback' });
  });

  it('gives mpv’s own figure while it fills its cache before the first frame', () => {
    const s = loadStatus(input({ session: { target: film }, player: { ...idle, pausedForCache: true, cacheBuffering: 40.4 } }));
    expect(s).toMatchObject({ phase: 'buffering', text: 'Buffering 40%' });
    expect(loadStatus(input({ session: { target: film }, player: { ...idle, pausedForCache: true, cacheBuffering: 140 } }))!.text).toBe('Buffering 100%');
  });

  it('is over the moment the first frame is shown, whatever else is true', () => {
    const session = { target: film };
    expect(loadStatus(input({ session, player: { ...idle, started: true } }))).toBeNull();
    // Buffering in the middle of a video is the small spinner's business, not this screen's.
    expect(loadStatus(input({ session, player: { ...idle, started: true, pausedForCache: true, cacheBuffering: 10 } }))).toBeNull();
    expect(loadStatus(input({ session, player: { ...idle, started: true, loading: false }, asking: { videoId: 'tt1', total: 3, answered: 1, servers: 0, found: 4 } }))).toBeNull();
  });

  it('gives way to the error panel, and to nothing at all when nothing is loading', () => {
    expect(loadStatus(input({ session: { target: film }, player: { ...idle, loading: false, error: 'This stream could not be played.' } }))).toBeNull();
    expect(loadStatus(input({}))).toBeNull();
  });

  it('does not cover a video that is playing while the next one is found', () => {
    const playing = { ...idle, started: true };
    expect(loadStatus(input({ session: { target: film }, finding: other, player: playing }))).toBeNull();
    expect(loadStatus(input({ session: { target: film }, finding: { ...other, videoId: 'pending:series:tt2:1:2:play' }, player: playing }))).toBeNull();
    // The same video being found again (its link had expired): nothing is playing, so it shows.
    expect(loadStatus(input({ session: { target: film }, finding: film, player: { ...idle, error: 'loading failed' } }))).toMatchObject({ phase: 'finding' });
  });
});

describe('when the loading screen is on screen', () => {
  beforeEach(resetLoading);
  const opening = loadStatus(input({ session: { target: film }, player: { ...idle, loading: true } }))!;
  const finding = loadStatus(input({ finding: film }))!;

  it('never shows for a stream that opens at once', () => {
    expect(showLoading(opening, 1000)).toBe(false);
    expect(showLoading(opening, 1000 + OPENING_SHOWS_AFTER_MS - 1)).toBe(false);
    // The first frame arrived: nothing was ever shown.
    expect(showLoading(null, 1300)).toBe(false);
    // The next video starts its own count.
    expect(showLoading(opening, 5000)).toBe(false);
    expect(showLoading(opening, 5000 + OPENING_SHOWS_AFTER_MS)).toBe(true);
  });

  it('never shows for sources answered from memory, and shows soon when they are really asked for', () => {
    expect(showLoading(finding, 0)).toBe(false);
    expect(showLoading(null, 40)).toBe(false);
    expect(showLoading(finding, 100)).toBe(false);
    expect(showLoading(finding, 100 + FINDING_SHOWS_AFTER_MS)).toBe(true);
  });

  it('stays up from finding through opening, and goes the instant playback starts', () => {
    expect(showLoading(finding, 0)).toBe(false);
    expect(showLoading(finding, 200)).toBe(true);
    // The stream is chosen: the same screen carries on, with no wait of its own.
    expect(showLoading(opening, 210)).toBe(true);
    expect(showLoading(opening, 2000)).toBe(true);
    expect(showLoading(null, 2001)).toBe(false);
    // And it does not come back by itself.
    expect(showLoading(null, 9000)).toBe(false);
  });

  it('counts the wait from when loading began, not from each stage', () => {
    // Sources answered from memory in 20 ms; the stream then takes a while to open.
    expect(showLoading(finding, 0)).toBe(false);
    expect(showLoading(opening, 20)).toBe(false);
    expect(showLoading(opening, OPENING_SHOWS_AFTER_MS)).toBe(true);
  });
});
