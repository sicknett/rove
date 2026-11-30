import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/native', () => ({
  docs: { read: async () => null, write: async () => undefined, remove: async () => undefined },
  secrets: { read: async () => null, write: async () => undefined, remove: async () => undefined },
  debouncedWriter: () => ({ save: () => undefined, flush: async () => undefined }),
}));

const { arrangeNav, declareNav, moveNav, openingEntry, openStartScreen, shortcutEntry, shownNav, switchNav } = await import('./entries');
const { useNav } = await import('./router');
const { DEFAULT_SETTINGS, useSettings } = await import('../state/settings');
type NavEntry = import('./entries').NavEntry;

const entry = (key: string): NavEntry => ({ key, label: key, route: { name: key } as NavEntry['route'] });
const BUILT = ['home', 'search', 'discover', 'library', 'calendar'].map(entry);
const keys = (list: { key: string }[]) => list.map((e) => e.key);
const shown = (entries: NavEntry[], order: string[], hidden: string[] = []) => keys(shownNav(entries, { order, hidden }));

describe('the navigation as it was arranged', () => {
  it('is the built-in order until something is changed', () => {
    expect(shown(BUILT, [])).toEqual(['home', 'search', 'discover', 'library', 'calendar']);
  });

  it('follows the saved order and leaves out what is switched off', () => {
    expect(shown(BUILT, ['library', 'home', 'calendar', 'search', 'discover'], ['discover'])).toEqual(['library', 'home', 'calendar', 'search']);
  });

  it('shows an entry it has never heard of at the end, switched on', () => {
    const withLive = [...BUILT.slice(0, 2), entry('live'), ...BUILT.slice(2)];
    const saved = ['library', 'home', 'search', 'discover', 'calendar'];
    expect(shown(withLive, saved, ['discover'])).toEqual(['library', 'home', 'search', 'calendar', 'live']);
    expect(arrangeNav(withLive, { order: saved, hidden: ['discover'] }).find((p) => p.entry.key === 'live')).toMatchObject({ on: true });
    // Two new ones keep the order they were declared in.
    expect(shown([...withLive, entry('sports')], saved)).toEqual(['library', 'home', 'search', 'discover', 'calendar', 'live', 'sports']);
  });

  it('passes over a saved name that has no entry in this build, and does not lose it', () => {
    const saved = ['live', 'library', 'home'];
    expect(shown(BUILT, saved)).toEqual(['library', 'home', 'search', 'discover', 'calendar']);
    // The entry comes back (a newer build): it is where it was put.
    expect(shown([...BUILT, entry('live')], saved)).toEqual(['live', 'library', 'home', 'search', 'discover', 'calendar']);
  });

  it('counts a name saved twice once', () => {
    expect(shown(BUILT, ['library', 'library', 'home'])).toEqual(['library', 'home', 'search', 'discover', 'calendar']);
  });

  it('always shows one entry, whatever was saved', () => {
    expect(shown(BUILT, [], keys(BUILT))).toEqual(['home']);
    expect(shown(BUILT, ['calendar'], keys(BUILT))).toEqual(['calendar']);
    expect(shown([], [], [])).toEqual([]);
  });
});

describe('moving an entry', () => {
  it('puts it at the place asked for among the entries that exist', () => {
    expect(moveNav(BUILT, { order: [], hidden: [] }, 'calendar', 0)).toEqual(['calendar', 'home', 'search', 'discover', 'library']);
    expect(moveNav(BUILT, { order: ['calendar', 'home', 'search', 'discover', 'library'], hidden: [] }, 'calendar', 2)).toEqual(['home', 'search', 'calendar', 'discover', 'library']);
    // Past either end stops at the end.
    expect(moveNav(BUILT, { order: [], hidden: [] }, 'home', 99)).toEqual(['search', 'discover', 'library', 'calendar', 'home']);
    expect(moveNav(BUILT, { order: [], hidden: [] }, 'library', -4)[0]).toBe('library');
  });

  it('counts a switched-off entry as a place: the list in Settings shows those too', () => {
    expect(moveNav(BUILT, { order: [], hidden: ['search'] }, 'discover', 1)).toEqual(['home', 'discover', 'search', 'library', 'calendar']);
  });

  it('writes an entry that was never named into the order once something is moved', () => {
    const withLive = [...BUILT, entry('live')];
    expect(moveNav(withLive, { order: ['library', 'home'], hidden: [] }, 'live', 0)).toEqual(['live', 'library', 'home', 'search', 'discover', 'calendar']);
  });

  it('keeps a saved name with no entry behind it after the entry it followed', () => {
    const saved = ['home', 'live', 'search', 'discover', 'library', 'calendar'];
    const next = moveNav(BUILT, { order: saved, hidden: [] }, 'calendar', 0);
    expect(next).toEqual(['calendar', 'home', 'live', 'search', 'discover', 'library']);
    expect(shown([...BUILT, entry('live')], next)).toEqual(['calendar', 'home', 'live', 'search', 'discover', 'library']);
    // One that came first stays first.
    expect(moveNav(BUILT, { order: ['live', 'home'], hidden: [] }, 'search', 0)).toEqual(['live', 'search', 'home', 'discover', 'library', 'calendar']);
  });

  it('changes nothing for a name that is not an entry', () => {
    const saved = ['library', 'home'];
    expect(moveNav(BUILT, { order: saved, hidden: [] }, 'nope', 0)).toBe(saved);
  });
});

describe('switching an entry off and on', () => {
  it('hides it and shows it again', () => {
    const hidden = switchNav(BUILT, { order: [], hidden: [] }, 'discover', false);
    expect(hidden).toEqual(['discover']);
    expect(switchNav(BUILT, { order: [], hidden }, 'discover', true)).toEqual([]);
  });

  it('refuses to switch off the last one that is on', () => {
    const hidden = ['search', 'discover', 'library', 'calendar'];
    expect(switchNav(BUILT, { order: [], hidden }, 'home', false)).toBe(hidden);
    // A name saved for an entry this build lacks does not count as one that is on.
    expect(switchNav(BUILT, { order: ['live'], hidden }, 'home', false)).toBe(hidden);
  });
});

describe('the screen ROVE opens on', () => {
  const prefs = { order: ['library', 'home', 'search', 'discover', 'calendar'], hidden: ['calendar'] };

  it('is the chosen one while it exists and is shown, else the first one shown', () => {
    expect(openingEntry(BUILT, prefs, 'search')?.key).toBe('search');
    // Switched off since, or from a build that had a screen this one lacks.
    expect(openingEntry(BUILT, prefs, 'calendar')?.key).toBe('library');
    expect(openingEntry(BUILT, prefs, 'live')?.key).toBe('library');
    expect(openingEntry([], prefs, 'home')).toBeNull();
  });

  it('takes the place of Home when a profile has just been opened, and never of where the person went', () => {
    declareNav(BUILT);
    const start = (general: Partial<(typeof DEFAULT_SETTINGS)['general']>) => {
      useSettings.setState({ settings: { ...structuredClone(DEFAULT_SETTINGS), general: { ...DEFAULT_SETTINGS.general, ...general } } });
      useNav.setState({ stack: [{ key: 7, route: { name: 'home' } }], index: 0 });
      openStartScreen();
      return useNav.getState();
    };
    expect(start({}).stack).toEqual([{ key: 7, route: { name: 'home' } }]);
    expect(start({ startScreen: 'library' }).stack).toEqual([{ key: 7, route: { name: 'library' } }]);
    // Home switched off and nothing chosen: the first entry shown.
    expect(start({ navHidden: ['home'] }).stack[0].route.name).toBe('search');
    // Already somewhere else: left alone.
    useNav.setState({ stack: [{ key: 1, route: { name: 'home' } }, { key: 2, route: { name: 'settings' } }], index: 1 });
    openStartScreen();
    expect(useNav.getState().stack).toHaveLength(2);
    expect(useNav.getState().index).toBe(1);
  });
});

describe('the number shortcuts', () => {
  it('follow the order the entries are shown in', () => {
    const list = shownNav(BUILT, { order: ['library', 'home', 'search', 'discover', 'calendar'], hidden: ['search'] });
    expect(shortcutEntry(list, '1')?.key).toBe('library');
    expect(shortcutEntry(list, '2')?.key).toBe('home');
    expect(shortcutEntry(list, '3')?.key).toBe('discover');
    expect(shortcutEntry(list, '4')?.key).toBe('calendar');
    // No fifth entry, and nothing for a key that is not 1 to 9.
    expect(shortcutEntry(list, '5')).toBeNull();
    expect(shortcutEntry(list, '0')).toBeNull();
    expect(shortcutEntry(list, 'a')).toBeNull();
  });
});
