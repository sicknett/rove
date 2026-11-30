import { describe, expect, it, vi } from 'vitest';

const store = new Map<string, unknown>();
vi.mock('./native', () => {
  const kind = (k: string) => ({
    read: async (n: string) => (store.has(`${k}:${n}`) ? structuredClone(store.get(`${k}:${n}`)) : null),
    write: async (n: string, v: unknown) => void store.set(`${k}:${n}`, structuredClone(v)),
    remove: async (n: string) => void store.delete(`${k}:${n}`),
  });
  return { docs: kind('doc'), secrets: kind('secret'), freezeWrites: () => undefined, debouncedWriter: () => ({ save() {}, flush: async () => undefined }) };
});
vi.mock('../state/flushAll', () => ({ flushAll: async () => undefined }));

import { makeBackup, readBackup, restoreBackup } from './backup';

describe('ROVE backup', () => {
  it('round-trips addons, profiles and per-profile settings; keys only when asked', async () => {
    store.set('secret:addons', { addons: [{ url: 'https://a.example/manifest.json', enabled: true, manifest: { id: 'a', name: 'A', version: '1', types: [], resources: [], catalogs: [] }, addedAt: 1 }] });
    store.set('doc:profiles', { profiles: [{ id: 'p1', name: 'Me', color: '#fff', createdAt: 1 }] });
    store.set('doc:settings-p1', { audio: { delayMs: 150 } });
    store.set('doc:home-p1', { heroEnabled: false, items: [] });
    store.set('secret:pmdb-p1', { apiKey: 'pm-secret' });
    store.set('secret:keys', { tmdbApiKey: 'tmdb-secret' });

    const without = await makeBackup(false);
    expect(JSON.stringify(without)).not.toContain('secret');
    const withKeys = readBackup(JSON.stringify(await makeBackup(true)));

    store.clear();
    const summary = await restoreBackup(withKeys);
    expect(summary).toEqual({ addons: 1, profiles: 1, keys: true });
    expect(store.get('doc:settings-p1')).toEqual({ audio: { delayMs: 150 } });
    expect(store.get('doc:home-p1')).toEqual({ heroEnabled: false, items: [] });
    expect(store.get('secret:pmdb-p1')).toEqual({ apiKey: 'pm-secret' });
    expect(store.get('secret:keys')).toEqual({ tmdbApiKey: 'tmdb-secret' });
    expect(store.get('doc:onboarded')).toBe(true);
  });

  it('refuses files that are not backups', () => {
    expect(() => readBackup('{"hello":1}')).toThrow('not a ROVE backup');
    // The ticked parts of a setup, saved as a file to share (share.ts): restoring one would put a
    // part in the place of everything, so Restore says where it is opened instead.
    const part = JSON.stringify({ format: 'rove-share', version: 1, parts: ['addons'], createdAt: '', addons: [], profiles: { profiles: [] }, perProfile: {} });
    expect(() => readBackup(part)).toThrow('part of a setup, not a backup. Open it under Share your setup → Use a code → From a file.');
  });

  it('restores a full backup exactly as before: every document it holds, and nothing it does not', async () => {
    store.clear();
    // A backup file as ROVE has always written them, with sign-ins and keys.
    const file = {
      format: 'rove-backup',
      version: 1,
      createdAt: '2026-11-20T10:00:00.000Z',
      addons: [{ url: 'https://a.example/manifest.json', enabled: true, manifest: { id: 'a', name: 'A', version: '1', types: [], resources: [], catalogs: [] }, addedAt: 1 }],
      profiles: { profiles: [{ id: 'p1', name: 'Me', color: '#fff', pin: '1234', createdAt: 1 }, { id: 'p2', name: 'Two', color: '#000', createdAt: 2 }], autoOpenLast: false },
      perProfile: {
        p1: { settings: { sources: { externalPlayer: 'C:\\vlc.exe' } }, home: { heroEnabled: true, items: [] }, collections: { collections: [] }, tracks: { tt1: { audioLang: 'eng' } }, searches: ['x'], tracker: { provider: 'trakt', accessToken: 't' } },
        p2: { pmdbKey: 'pm' },
      },
      keys: { tmdbApiKey: 'tmdb', mdblistApiKey: null, ai: null },
      servers: { version: 1, servers: [{ id: 's1', kind: 'jellyfin', name: 'J', url: 'https://j.example', token: 'tok', enabled: true, addedAt: 1 }] },
    };
    store.set('secret:keys', { mdblistApiKey: 'mine' });
    store.set('doc:history-p1', { kept: true });
    const summary = await restoreBackup(readBackup(JSON.stringify(file)));
    expect(summary).toEqual({ addons: 1, profiles: 2, keys: true });
    expect(Object.fromEntries(store)).toEqual({
      'secret:addons': { version: 1, addons: file.addons },
      'doc:profiles': { profiles: file.profiles.profiles, lastActiveId: 'p1', autoOpenLast: false },
      'doc:settings-p1': file.perProfile.p1.settings,
      'doc:home-p1': file.perProfile.p1.home,
      'doc:collections-p1': file.perProfile.p1.collections,
      'doc:tracks-p1': file.perProfile.p1.tracks,
      'doc:searches-p1': file.perProfile.p1.searches,
      'secret:tracker-p1': file.perProfile.p1.tracker,
      'secret:pmdb-p2': { apiKey: 'pm' },
      'secret:keys': { mdblistApiKey: 'mine', tmdbApiKey: 'tmdb' },
      'secret:servers': file.servers,
      'doc:history-p1': { kept: true },
      'doc:onboarded': true,
    });
  });

  it("carries a profile's own lists and the subtitle keys in a saved file, never in a share", async () => {
    store.clear();
    store.set('secret:addons', { addons: [] });
    store.set('doc:profiles', { profiles: [{ id: 'p1', name: 'Me', color: '#fff', createdAt: 1 }] });
    store.set('doc:history-p1', {
      version: 1,
      progress: { 'tt1:1:1': { positionS: 600, durationS: 2400 } },
      watched: { 'tt1:1:1': { metaId: 'tt1' } },
      library: { 'movie:tt2': { metaId: 'tt2', type: 'movie', addedAt: 5 } },
      favourites: { 'movie:tt3': { metaId: 'tt3', type: 'movie', addedAt: 6 } },
      dropped: {},
    });
    store.set('secret:subtitle-sources', { subdl: { key: 'sd-secret' } });

    // A setup shared with a code (share.ts) is built from the plain backup: none of it there.
    const plain = await makeBackup(true);
    expect(plain.perProfile.p1.lists).toBeUndefined();
    expect(plain.subtitleSources).toBeUndefined();

    const file = readBackup(JSON.stringify(await makeBackup(true, true)));
    expect(file.perProfile.p1.lists).toEqual({ library: { 'movie:tt2': { metaId: 'tt2', type: 'movie', addedAt: 5 } }, favourites: { 'movie:tt3': { metaId: 'tt3', type: 'movie', addedAt: 6 } } });
    expect(file.subtitleSources).toEqual({ subdl: { key: 'sd-secret' } });
    // Watch history itself stays out: the tracker carries it.
    expect(JSON.stringify(file)).not.toContain('positionS');
    // Without the keys, no subtitle keys either.
    expect((await makeBackup(false, true)).subtitleSources).toBeUndefined();

    // Restored on a PC that has its own watchlist and history: added beside them, nothing lost.
    store.clear();
    store.set('doc:history-p1', { version: 1, progress: { x: 1 }, watched: { y: 1 }, library: { 'series:tt9': { metaId: 'tt9', type: 'series', addedAt: 9 } }, outbox: [] });
    await restoreBackup(file);
    const h = store.get('doc:history-p1') as Record<string, Record<string, unknown>>;
    expect(Object.keys(h.library).sort()).toEqual(['movie:tt2', 'series:tt9']);
    expect(Object.keys(h.favourites)).toEqual(['movie:tt3']);
    expect(h.progress).toEqual({ x: 1 });
    expect(h.watched).toEqual({ y: 1 });
    expect(store.get('secret:subtitle-sources')).toEqual({ subdl: { key: 'sd-secret' } });
  });
});
