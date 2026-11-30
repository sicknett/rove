import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InstalledAddon, SourcedStream } from '../addons/types';

// What the page sends to the shell, in order, and a way to speak as the shell.
const sent: (string | number | boolean)[][] = [];
let shell: ((m: unknown) => void) | null = null;

vi.mock('../bridge', () => ({
  inShell: false,
  send: vi.fn(),
  subscribe: (fn: (m: unknown) => void) => ((shell = fn), () => undefined),
  mpv: {
    command: (...args: (string | number)[]) => void sent.push(['command', ...args]),
    set: (name: string, value: string | number | boolean) => void sent.push(['set', name, value]),
  },
  appWindow: { fullscreen: vi.fn() },
}));
vi.mock('../lib/native', () => ({
  NetworkError: class extends Error {},
  nativeFetch: vi.fn(async () => {
    throw new Error('no network in tests');
  }),
  docs: { read: vi.fn(async () => null), write: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) },
  secrets: { read: vi.fn(async () => null), write: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) },
  debouncedWriter: () => ({ save: () => undefined, flush: async () => undefined }),
}));
vi.mock('../ui/toast', () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }));
vi.mock('../servers', () => ({ serversFor: () => [] }));

// Two stream addons, in the user's order; each answers when the test lets it.
const addon = (id: string): InstalledAddon => ({ url: `https://${id}.example/manifest.json`, enabled: true, addedAt: 0, manifest: { id, name: id.toUpperCase(), version: '1', types: ['movie', 'series'], resources: ['stream'], catalogs: [] } });
const addons = [addon('one'), addon('two')];
type Answer = (addon: InstalledAddon, streams: SourcedStream[] | null, error?: unknown) => void;
let asked: { id: string; answer: Answer; signal?: AbortSignal; done: () => void }[] = [];

vi.mock('../addons/store', () => ({ useAddons: { getState: () => ({ addons }) } }));
vi.mock('../addons/client', () => ({
  addonsFor: () => addons,
  streamAddonCount: () => addons.length,
  resourceUrl: (a: InstalledAddon, resource: string, type: string, id: string) => `${a.url}/${resource}/${type}/${id}.json`,
  fetchStreams: (_type: string, id: string, onAddon: Answer, signal?: AbortSignal) =>
    new Promise<SourcedStream[]>((resolve) => {
      asked.push({ id, answer: onAddon, signal, done: () => resolve([]) });
    }),
}));

vi.stubGlobal('window', globalThis);

const { cancelFinding, chooseStream, openSwitcher, play, startStream, streamStarted, usePlayback } = await import('./session');
const { getPlayerState, knownPosition, startListening } = await import('./store');
const { loadStatus } = await import('./loading');
const { useSettings, DEFAULT_SETTINGS } = await import('../state/settings');
type PlayTarget = import('./session').PlayTarget;

startListening();
const event = (name: string, extra: object = {}) => shell!({ t: 'event', name, ...extra });
const props = (v: Record<string, unknown>) => shell!({ t: 'props', v });
const tick = () => new Promise((r) => setTimeout(r, 0));

const stream = (addonId: string, rank: number, extra: Partial<SourcedStream> = {}): SourcedStream => ({ url: `https://cdn.example/${addonId}-${rank}.mkv`, name: `${addonId} ${rank}`, addonId, addonName: addonId.toUpperCase(), rank, ...extra });
let n = 0;
/** A different video each time: links remembered by one test are not found by the next. */
const episode = (): PlayTarget => ({ type: 'series', metaId: 'tt1', videoId: `tt1:1:${++n}`, season: 1, episode: n, name: 'Show' });
const loads = () => sent.filter((s) => s[0] === 'command' && s[1] === 'loadfile');

beforeEach(() => {
  sent.length = 0;
  asked = [];
  usePlayback.setState({ session: null, picker: null, resumePrompt: null, finding: null });
  useSettings.setState({ settings: structuredClone(DEFAULT_SETTINGS) });
});

describe('starting a stream', () => {
  it('asks for the load before it unpauses, so a video held at its end cannot pause the next one', () => {
    startStream(episode(), stream('one', 0), 0);
    const load = sent.findIndex((s) => s[0] === 'command' && s[1] === 'loadfile');
    const unpause = sent.findIndex((s) => s[0] === 'set' && s[1] === 'pause' && s[2] === false);
    expect(load).toBeGreaterThanOrEqual(0);
    expect(unpause).toBeGreaterThan(load);
    // Nothing pauses or unpauses before the load either.
    expect(sent.slice(0, load).some((s) => s[1] === 'pause')).toBe(false);
  });

  it('starts where it was asked to, by time or by share of the video', () => {
    startStream(episode(), stream('one', 0), 754.26);
    expect(loads()[0]).toEqual(['command', 'loadfile', 'https://cdn.example/one-0.mkv', 'replace', -1, 'start=754.3']);
    startStream({ ...episode(), startPercent: 41.5 }, stream('one', 0), 1100);
    expect(loads()[1].slice(4)).toEqual([-1, 'start=41.50%']);
    // From the beginning: no start option at all.
    startStream(episode(), stream('one', 0), 0);
    expect(loads()[2]).toHaveLength(4);
  });
});

describe('finding a source', () => {
  it('plays the first addon’s top source without waiting for a slower addon behind it', async () => {
    const target = episode();
    const done = play(target);
    await tick();
    expect(usePlayback.getState().finding).toMatchObject({ videoId: target.videoId });
    asked[0].answer(addons[0], [stream('one', 0), stream('one', 1)]);
    await done;
    expect(usePlayback.getState().session).toMatchObject({ stream: { addonId: 'one', rank: 0 } });
    expect(usePlayback.getState().finding).toBeNull();
    // The slower addon still fills the list for switching.
    asked[0].answer(addons[1], [stream('two', 0)]);
    expect(usePlayback.getState().session!.streams.map((s) => `${s.addonId}${s.rank}`)).toEqual(['one0', 'one1', 'two0']);
    expect(loads()).toHaveLength(1);
  });

  it('opens the list, with what failed, when no addon has anything', async () => {
    const done = play(episode());
    await tick();
    asked[0].answer(addons[0], null, new Error('timed out'));
    asked[0].answer(addons[1], []);
    await done;
    const picker = usePlayback.getState().picker!;
    expect(picker).toMatchObject({ streams: [], pending: 0, errors: ['ONE did not answer.'] });
    expect(usePlayback.getState().finding).toBeNull();
    expect(loads()).toHaveLength(0);
  });

  it('asks instead of playing when the setting says always ask', async () => {
    useSettings.getState().set('sources', { autoPlay: 'off' });
    void play(episode());
    await tick();
    asked[0].answer(addons[0], [stream('one', 0)]);
    expect(usePlayback.getState().picker).toMatchObject({ pending: 1, streams: [{ addonId: 'one' }] });
    expect(usePlayback.getState().session).toBeNull();
  });

  it('starts a link that worked recently at once, and only one that has shown a picture is remembered', async () => {
    const target = episode();
    // The first start fails before a frame: nothing to reuse.
    startStream(target, stream('one', 0), 0);
    event('start-file');
    event('end-file', { reason: 'error', error: 'loading failed' });
    sent.length = 0;
    const first = play(target);
    await tick();
    expect(loads()).toHaveLength(0);
    asked[0].answer(addons[0], [stream('one', 3)]);
    asked[0].answer(addons[1], []);
    asked[0].done();
    await first;
    // This one plays: from now on it is the link Play goes back to.
    event('start-file');
    event('playback-restart');
    streamStarted(usePlayback.getState().session!.id);
    sent.length = 0;
    usePlayback.setState({ session: null });
    await play(target);
    expect(loads()[0][2]).toBe('https://cdn.example/one-3.mkv');
    expect(usePlayback.getState().session).toMatchObject({ reused: true });
  });
});

describe('switching source', () => {
  it('keeps the position, and keeps it when the new source fails', async () => {
    const target = episode();
    startStream(target, stream('one', 0), 0, null, [stream('one', 0), stream('one', 1), stream('one', 2)]);
    event('start-file');
    event('file-loaded');
    event('playback-restart');
    props({ 'time-pos': 1234.5, duration: 2700 });

    openSwitcher();
    await tick();
    chooseStream(stream('one', 1));
    expect(loads().at(-1)!.slice(2)).toEqual(['https://cdn.example/one-1.mkv', 'replace', -1, 'start=1234.5']);

    // The old file winds down, the new one fails to open: mpv now reports no position at all.
    event('end-file', { reason: 'stop' });
    event('start-file');
    props({ 'time-pos': null, duration: null });
    event('end-file', { reason: 'error', error: 'loading failed' });
    expect(knownPosition().pos).toBe(1234.5);

    // "Try another source" starts the next one from the same place, not from 0.
    openSwitcher();
    await tick();
    expect(usePlayback.getState().picker).toMatchObject({ switching: true, startAt: 1234.5 });
    chooseStream(stream('one', 2));
    expect(loads().at(-1)!.slice(2)).toEqual(['https://cdn.example/one-2.mkv', 'replace', -1, 'start=1234.5']);
  });
});

describe('the count of who has answered', () => {
  it('follows the providers as they answer and is gone when all have, or the search is cancelled', async () => {
    const target = episode();
    void play(target);
    await tick();
    expect(usePlayback.getState().asking).toEqual({ videoId: target.videoId, total: 2, answered: 0, servers: 0, found: 0 });
    // The second addon answers first: its source may still be displaced by the first addon's.
    asked[0].answer(addons[1], [stream('two', 0), stream('two', 1, { url: undefined })]);
    expect(usePlayback.getState().asking).toMatchObject({ answered: 1, total: 2, found: 1 });
    expect(usePlayback.getState().finding).toMatchObject({ videoId: target.videoId });
    expect(loadStatus({ ...usePlayback.getState(), player: getPlayerState() })).toMatchObject({ phase: 'finding', text: 'Finding sources · 1 of 2 addons answered' });
    asked[0].answer(addons[0], []);
    expect(usePlayback.getState().asking).toBeNull();
    expect(usePlayback.getState().session).toMatchObject({ stream: { addonId: 'two', rank: 0 } });
    // The stream is chosen and mpv has not shown a frame: the same screen now says so.
    expect(loadStatus({ ...usePlayback.getState(), player: getPlayerState() })).toMatchObject({ phase: 'opening', text: 'Opening the stream' });
    event('start-file');
    event('file-loaded');
    expect(loadStatus({ ...usePlayback.getState(), player: getPlayerState() })).toMatchObject({ text: 'Starting playback' });
    event('playback-restart');
    expect(loadStatus({ ...usePlayback.getState(), player: getPlayerState() })).toBeNull();

    void play(episode());
    await tick();
    expect(usePlayback.getState().asking).toMatchObject({ answered: 0 });
    cancelFinding();
    expect(usePlayback.getState()).toMatchObject({ asking: null, finding: null });
  });
});

describe('quality preferences when a source is chosen', () => {
  const uhd = (addonId: string, rank: number) => stream(addonId, rank, { name: `${addonId} 4K`, title: 'Film.2160p.WEB-DL.DV.HEVC' });
  const hd = (addonId: string, rank: number) => stream(addonId, rank, { name: `${addonId} 1080p`, title: 'Film.1080p.WEB-DL.x264' });

  it('passes over sources above the limit, and lists them below the rest for choosing by hand', async () => {
    useSettings.getState().set('sources', { maxResolution: '1080p' });
    const done = play(episode());
    await tick();
    asked[0].answer(addons[0], [uhd('one', 0), hd('one', 1)]);
    await done;
    expect(usePlayback.getState().session).toMatchObject({ stream: { addonId: 'one', rank: 1 } });
    expect(usePlayback.getState().session!.streams.map((s) => `${s.addonId}${s.rank}`)).toEqual(['one1', 'one0']);
  });

  it('opens the list when every source is set aside, and one of them can still be played', async () => {
    useSettings.getState().set('sources', { avoidDolbyVision: true });
    const done = play(episode());
    await tick();
    asked[0].answer(addons[0], [uhd('one', 0)]);
    asked[0].answer(addons[1], []);
    await done;
    expect(usePlayback.getState().session).toBeNull();
    expect(usePlayback.getState().picker).toMatchObject({ streams: [{ addonId: 'one', rank: 0 }], pending: 0 });
    chooseStream(usePlayback.getState().picker!.streams[0]);
    expect(loads()).toHaveLength(1);
  });

  it('waits for an HDR source from a slower addon when HDR is preferred', async () => {
    useSettings.getState().set('sources', { preferHdr: true });
    const done = play(episode());
    await tick();
    asked[0].answer(addons[0], [hd('one', 0)]);
    expect(usePlayback.getState().session).toBeNull();
    asked[0].answer(addons[1], [hd('two', 0), uhd('two', 1)]);
    await done;
    expect(usePlayback.getState().session).toMatchObject({ stream: { addonId: 'two', rank: 1 } });
  });
});

describe('my own source order', () => {
  it('asks the providers in the person’s order, so their first provider’s source plays', async () => {
    useSettings.getState().set('sources', { customOrder: true, providerOrder: ['two', 'one'] });
    const done = play(episode());
    await tick();
    // "one" answers first, but "two" now comes ahead of it and may still displace its source.
    asked[0].answer(addons[0], [stream('one', 0)]);
    expect(usePlayback.getState().session).toBeNull();
    asked[0].answer(addons[1], [stream('two', 0), stream('two', 1)]);
    await done;
    expect(usePlayback.getState().session).toMatchObject({ stream: { addonId: 'two', rank: 0 } });
    expect(usePlayback.getState().session!.streams.map((s) => `${s.addonId}${s.rank}`)).toEqual(['two0', 'two1', 'one0']);
  });

  it('sorts and caps the list, and plays the first source in that order', async () => {
    useSettings.getState().set('sources', { customOrder: true, sortRules: ['cached', 'provider'], perProviderLimit: 1 });
    const done = play(episode());
    await tick();
    asked[0].answer(addons[0], [stream('one', 0, { name: '[RD download] one' }), stream('one', 1, { name: '[RD+] one' })]);
    // A rule ahead of the provider: the other provider may hold the source that comes first.
    expect(usePlayback.getState().session).toBeNull();
    asked[0].answer(addons[1], [stream('two', 0, { name: '[RD+] two' })]);
    await done;
    expect(usePlayback.getState().session).toMatchObject({ stream: { addonId: 'one', rank: 1 } });
    expect(usePlayback.getState().session!.streams.map((s) => `${s.addonId}${s.rank}`)).toEqual(['one1', 'two0']);
  });

  it('leaves everything as it was while the switch is off, whatever is saved for it', async () => {
    useSettings.getState().set('sources', { customOrder: false, providerOrder: ['two', 'one'], sortRules: ['sizeAsc'], perProviderLimit: 1 });
    const done = play(episode());
    await tick();
    asked[0].answer(addons[0], [stream('one', 0), stream('one', 1)]);
    await done;
    expect(usePlayback.getState().session).toMatchObject({ stream: { addonId: 'one', rank: 0 } });
    asked[0].answer(addons[1], [stream('two', 0)]);
    expect(usePlayback.getState().session!.streams.map((s) => `${s.addonId}${s.rank}`)).toEqual(['one0', 'one1', 'two0']);
  });
});
