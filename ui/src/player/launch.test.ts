import { beforeEach, describe, expect, it, vi } from 'vitest';

// What a Continue Watching card does when it is pressed. Everything the launch would go on to
// do (ids, metadata, the session) is stood in for: the question here is only "play, or open the page?".
const navigate = vi.fn();
const play = vi.fn(async () => undefined);

vi.mock('../nav/router', () => ({ navigate }));
vi.mock('./session', () => ({ play, usePlayback: { getState: () => ({ session: null, finding: null }), setState: vi.fn() } }));
vi.mock('../lib/native', () => ({
  docs: { read: vi.fn(async () => null), write: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) },
  secrets: { read: vi.fn(async () => null), write: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) },
  debouncedWriter: () => ({ save: () => undefined, flush: async () => undefined }),
}));
vi.mock('../addons/client', () => ({ addonsFor: () => [{}], fetchMeta: vi.fn(async () => null), fetchStreams: vi.fn(async () => []) }));
vi.mock('../data/hooks', () => ({ episodeGuide: () => ({ main: [], seasons: [] }), episodesOf: () => [] }));
vi.mock('../library/continue', () => ({ seriesPosition: () => null, upNext: () => null }));
vi.mock('../servers', () => ({ serversFor: () => [] }));
vi.mock('../state/history', () => ({ useHistory: { getState: () => ({ progress: {}, watched: {} }) } }));
vi.mock('../tracking/idmap', () => ({
  alternateId: vi.fn(async () => null),
  canonicalId: vi.fn(async (id: string) => id),
  canonicalNow: (id: string) => id,
  tmdbFor: vi.fn(async () => null),
}));
vi.mock('../ui/toast', () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }));

const { continueOpensPage, playContinue } = await import('./launch');
const { useSettings, DEFAULT_SETTINGS } = await import('../state/settings');

const film = { metaId: 'tt0111161', type: 'movie' as const, name: 'A Film' };
const episode = { metaId: 'tt0903747', type: 'series' as const, season: 2, episode: 5, name: 'A Show' };
const settle = () => new Promise((r) => setTimeout(r, 0));

/** As if a click were being handled whose target is (or is not) inside a menu item. */
function during(target: 'menu' | 'card' | null, run: () => void) {
  class FakeElement {
    constructor(private inMenu: boolean) {}
    closest(selector: string) {
      return this.inMenu && selector === '[role="menuitem"]' ? this : null;
    }
  }
  vi.stubGlobal('Element', FakeElement);
  vi.stubGlobal('window', { event: target ? { target: new FakeElement(target === 'menu') } : undefined });
  try {
    run();
  } finally {
    vi.unstubAllGlobals();
  }
}

beforeEach(() => {
  navigate.mockClear();
  play.mockClear();
  useSettings.setState({ settings: structuredClone(DEFAULT_SETTINGS) });
});

describe('a Continue Watching card', () => {
  it('plays at once by default, as it always has', async () => {
    expect(DEFAULT_SETTINGS.playback.continuePlays).toBe(true);
    expect(continueOpensPage(film)).toBe(false);
    await playContinue(film);
    await playContinue(episode);
    expect(navigate).not.toHaveBeenCalled();
    expect(play).toHaveBeenCalledTimes(2);
    expect(play.mock.calls.map((c) => (c as unknown as [{ metaId: string; season?: number; episode?: number }])[0])).toMatchObject([{ metaId: 'tt0111161' }, { metaId: 'tt0903747', season: 2, episode: 5 }]);
  });

  it('opens the title’s page instead when the setting says so, at the episode’s season', async () => {
    useSettings.getState().set('playback', { continuePlays: false });
    void playContinue(film);
    void playContinue(episode);
    await settle();
    expect(play).not.toHaveBeenCalled();
    expect(navigate.mock.calls.map((c) => c[0])).toEqual([
      { name: 'title', type: 'movie', id: 'tt0111161', season: undefined },
      { name: 'title', type: 'series', id: 'tt0903747', season: 2 },
    ]);
  });

  it('still plays when Play is chosen from the card’s menu, or asked for outright', async () => {
    useSettings.getState().set('playback', { continuePlays: false });
    during('menu', () => expect(continueOpensPage(film)).toBe(false));
    during('card', () => expect(continueOpensPage(film)).toBe(true));
    during(null, () => expect(continueOpensPage(film)).toBe(true));
    navigate.mockClear();
    expect(continueOpensPage(film, { play: true })).toBe(false);
    void playContinue(film, { play: true });
    await settle();
    expect(navigate).not.toHaveBeenCalled();
    expect(play).toHaveBeenCalledTimes(1);
  });
});
