import { beforeEach, describe, expect, it } from 'vitest';
import { CLEAR_ORDER, clearCache, clearEverythingCached, clearIdMap, clearLinks, clearRecommendations, clearResume, clearSearches, clearShuffle, clearText, readCounts, runClear, type ClearCounts, type ClearDeps, type ClearId } from './clearing';

// A profile's files in memory, and stand-ins for the stores that are cleared, each noting what was done to it.
let files: Map<string, unknown>;
let did: string[];
let state: { memory: number; cards: number; ids: number; resume: number; hiddenLoaded: number | null };

function deps(): ClearDeps {
  return {
    docs: {
      read: async <T>(name: string) => (files.has(name) ? (structuredClone(files.get(name)) as T) : null),
      write: async (name, value) => void (files.set(name, structuredClone(value)), did.push(`write ${name}`)),
      remove: async (name) => void (files.delete(name), did.push(`remove ${name}`)),
    },
    profileDoc: (base) => `${base}-p1`,
    memory: { count: () => state.memory, clear: () => void ((state.memory = 0), did.push('memory')) },
    ratings: { clear: async () => void did.push('ratings') },
    cards: { count: () => state.cards, clear: () => (did.push('cards'), ([state.cards] = [0, state.cards])[1]) },
    idmap: { count: () => state.ids, clear: async () => (did.push('idmap'), ([state.ids] = [0, state.ids])[1]) },
    recs: { hidden: () => state.hiddenLoaded, flush: () => void did.push('recs flush'), reload: async () => void did.push('recs reload') },
    links: { flush: async () => void did.push('links flush'), reload: async () => void did.push('links reload') },
    resume: { count: () => state.resume, clear: () => (did.push('resume'), ([state.resume] = [0, state.resume])[1]) },
    shuffle: { clear: async () => void (files.set('shuffle-p1', { version: 1, shows: {} }), did.push('shuffle')) },
    searchScreens: { close: () => void did.push('search closed') },
  };
}

beforeEach(() => {
  did = [];
  state = { memory: 40, cards: 300, ids: 120, resume: 7, hiddenLoaded: null };
  files = new Map<string, unknown>([
    ['recs-p1', { version: 1, taste: { fingerprint: 'x' }, because: { picks: [1] }, hidden: { 'movie:1': { at: 1, name: 'A' }, 'tv:2': { at: 2, name: 'B' } }, tmdbOf: { tt1: 1 }, facts: { a: 1 }, hero: { day: 'd' } }],
    ['recs-cache-p1', { version: 1, entries: { k: { at: 1, value: [] } } }],
    ['links-p1', { byVideo: { 'tt1:1:1': { at: 1 }, tt2: { at: 2 }, tt3: { at: 3 } }, bingeByTitle: { tt1: 'g' } }],
    ['shuffle-p1', { version: 1, shows: { tt1: { used: ['1:1', '1:4'], at: 5 }, tt2: { used: ['2:3'], at: 9 } } }],
    ['searches-p1', ['dune', 'heat', 'alien']],
    ['asks-p1', ['something funny']],
    // Another profile's, and things no clear button may touch.
    ['recs-p2', { hidden: { x: 1 } }],
    ['history-p1', { watched: { a: 1 } }],
    ['settings-p1', { appearance: {} }],
  ]);
});

const untouched = () => {
  expect(files.get('history-p1')).toEqual({ watched: { a: 1 } });
  expect(files.get('settings-p1')).toEqual({ appearance: {} });
  expect(files.get('recs-p2')).toEqual({ hidden: { x: 1 } });
};

describe('how much there is to clear', () => {
  it('is counted from the stores and the open profile\'s files', async () => {
    expect(await readCounts(deps())).toEqual({ cached: 40, pictures: 300, ids: 120, notInterested: 2, links: 3, resume: 7, shuffled: 2, searches: 3, asks: 1 } satisfies ClearCounts);
    // The rows are loaded: their own count is the one that is current.
    state.hiddenLoaded = 5;
    expect((await readCounts(deps())).notInterested).toBe(5);
  });

  it('is nothing for files that are not there or not what they should be', async () => {
    files = new Map<string, unknown>([['links-p1', 'broken'], ['searches-p1', { not: 'a list' }]]);
    state = { memory: 0, cards: 0, ids: 0, resume: 0, hiddenLoaded: null };
    expect(await readCounts(deps())).toEqual({ cached: 0, pictures: 0, ids: 0, notInterested: 0, links: 0, resume: 0, shuffled: 0, searches: 0, asks: 0 });
  });
});

describe('each clear action', () => {
  it('cached lists and artwork: what was fetched and the remembered names and pictures, nothing else', async () => {
    await clearCache(deps());
    expect(did).toEqual(['memory', 'ratings', 'cards']);
    expect([state.memory, state.cards]).toEqual([0, 0]);
    expect([state.ids, state.resume]).toEqual([120, 7]);
    expect(files.size).toBe(9);
    untouched();
  });

  it('the id map: only that', async () => {
    await clearIdMap(deps());
    expect(did).toEqual(['idmap']);
    expect(state.ids).toBe(0);
    expect(files.size).toBe(9);
  });

  it('recommendations and "Not interested": both files of this profile, saved first and loaded again after', async () => {
    await clearRecommendations(deps());
    expect(did).toEqual(['recs flush', 'remove recs-p1', 'remove recs-cache-p1', 'recs reload']);
    expect(files.has('recs-p1')).toBe(false);
    expect(files.has('recs-cache-p1')).toBe(false);
    untouched();
  });

  it('recommendations with "Not interested" kept: the list of those titles survives, the rest is emptied', async () => {
    await clearRecommendations(deps(), { keepNotInterested: true });
    expect(files.get('recs-p1')).toEqual({ version: 1, taste: null, because: null, hidden: { 'movie:1': { at: 1, name: 'A' }, 'tv:2': { at: 2, name: 'B' } }, tmdbOf: {}, facts: {}, hero: null });
    expect(files.has('recs-cache-p1')).toBe(false);
    expect(did.at(-1)).toBe('recs reload');
    // With none marked there is nothing to keep, and no file is written for it.
    files.set('recs-p1', { hidden: {} });
    await clearRecommendations(deps(), { keepNotInterested: true });
    expect(files.has('recs-p1')).toBe(false);
  });

  it('remembered links: emptied on disk after what was waiting is written, then read again', async () => {
    await clearLinks(deps());
    expect(did).toEqual(['links flush', 'write links-p1', 'links reload']);
    expect(files.get('links-p1')).toEqual({ byVideo: {}, bingeByTitle: {} });
    untouched();
  });

  it('resume points only: says how many went, and touches nothing on disk itself', async () => {
    expect(await clearResume(deps())).toBe(7);
    expect(did).toEqual(['resume']);
    expect(state.resume).toBe(0);
    expect(files.size).toBe(9);
  });

  it('shuffle history: the round of every show, and nothing that was watched', async () => {
    await clearShuffle(deps());
    expect(did).toEqual(['shuffle']);
    expect(files.get('shuffle-p1')).toEqual({ version: 1, shows: {} });
    expect(state.resume).toBe(7);
    untouched();
  });

  it('recent searches: the searches and the questions to the assistant, and a Search screen left open is closed', async () => {
    await clearSearches(deps());
    expect(files.get('searches-p1')).toEqual([]);
    expect(files.get('asks-p1')).toEqual([]);
    expect(did.at(-1)).toBe('search closed');
    untouched();
  });

  it('everything cached: the four caches, and none of what the person chose or did', async () => {
    await clearEverythingCached(deps());
    expect([state.memory, state.cards, state.ids]).toEqual([0, 0, 0]);
    expect(files.has('recs-cache-p1')).toBe(false);
    expect(files.get('links-p1')).toEqual({ byVideo: {}, bingeByTitle: {} });
    // Kept: Not interested, shuffle rounds, recent searches, resume points, history, settings.
    expect(did).not.toContain('shuffle');
    expect(Object.keys((files.get('shuffle-p1') as { shows: object }).shows)).toEqual(['tt1', 'tt2']);
    expect((files.get('recs-p1') as { hidden: object }).hidden).toEqual({ 'movie:1': { at: 1, name: 'A' }, 'tv:2': { at: 2, name: 'B' } });
    expect(files.get('searches-p1')).toEqual(['dune', 'heat', 'alien']);
    expect(files.get('asks-p1')).toEqual(['something funny']);
    expect(state.resume).toBe(7);
    expect(did).not.toContain('resume');
    expect(did).not.toContain('search closed');
    untouched();
  });

  it('runs the one asked for by its name', async () => {
    const ran: Record<ClearId, string> = { cache: 'memory', idmap: 'idmap', recs: 'recs reload', links: 'links reload', resume: 'resume', shuffle: 'shuffle', searches: 'search closed', all: 'links reload' };
    for (const id of CLEAR_ORDER) {
      did = [];
      await runClear(id, deps());
      expect(did, id).toContain(ran[id]);
    }
  });
});

describe('what each confirmation says', () => {
  const counts: ClearCounts = { cached: 40, pictures: 300, ids: 120, notInterested: 2, links: 3, resume: 7, shuffled: 2, searches: 3, asks: 1 };

  it('names exactly what goes, with its count, and ends in whole sentences', () => {
    for (const id of CLEAR_ORDER) {
      const t = clearText(id, counts, 'Trakt');
      expect(t.title.endsWith('?'), id).toBe(true);
      for (const s of [t.goes, t.after]) expect(/[.]$/.test(s), `${id}: ${s}`).toBe(true);
      expect(t.settingId.startsWith('data.'), id).toBe(true);
    }
    expect(clearText('links', counts, null).goes).toMatch(/^The 3 links /);
    expect(clearText('resume', counts, null).goes).toMatch(/^The 7 places /);
    expect(clearText('idmap', counts, null).count).toBe('120 titles matched');
    expect(clearText('searches', counts, null).count).toBe('3 searches · 1 question to the assistant');
    expect(clearText('searches', { ...counts, asks: 0 }, null).count).toBe('3 searches');
    expect(clearText('links', { ...counts, links: 1 }, null).count).toBe('1 link');
  });

  it('says whether a tracker brings it back: only resume points come back, and only with a tracker', () => {
    expect(clearText('resume', counts, 'Trakt').after).toMatch(/Trakt is not touched: at the next sync it brings back the positions it holds/);
    expect(clearText('resume', counts, null).after).toMatch(/No tracker is connected, so nothing brings these back/);
    for (const id of ['cache', 'recs', 'links', 'all'] as ClearId[]) expect(clearText(id, counts, 'Trakt').after, id).toMatch(/kept on a tracker/);
    expect(clearText('idmap', counts, 'Simkl').after).toMatch(/A tracker does not bring these back/);
    expect(clearText('searches', counts, 'Trakt').after).toMatch(/nothing brings them back/);
    expect(clearText('shuffle', counts, 'Trakt').after).toMatch(/nothing brings it back/);
    expect(clearText('shuffle', counts, null).goes).toMatch(/for 2 shows\.$/);
  });

  it('says what stays, for the one that clears the most', () => {
    const t = clearText('all', counts, null);
    for (const kept of ['watch history', 'resume points', 'watchlist', 'favourites', 'dropped shows', 'Not interested', 'shuffle history', 'recent searches']) expect(t.after).toContain(kept);
  });

  it('switches a button off when there is nothing for it to clear', () => {
    const none: ClearCounts = { cached: 0, pictures: 0, ids: 0, notInterested: 0, links: 0, resume: 0, shuffled: 0, searches: 0, asks: 0 };
    expect(CLEAR_ORDER.filter((id) => clearText(id, none, null).empty)).toEqual(['cache', 'idmap', 'links', 'resume', 'shuffle', 'searches']);
    expect(CLEAR_ORDER.filter((id) => clearText(id, counts, null).empty)).toEqual([]);
  });
});
