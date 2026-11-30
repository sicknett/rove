// A check against the real services, with a made-up setup. It is skipped unless asked for,
// because it uploads to them:
//
//   ROVE_SHARE_LIVE=1 npx vitest run src/lib/share.live.test.ts
//
// Each copy it uploads is deleted again before the test ends. privatebin.net takes one upload a
// minute from an address, so running this twice in a row fails there the second time.

import { describe, expect, it, vi } from 'vitest';

const store = new Map<string, unknown>();
const sizes: { url: string; sent: number; received: number }[] = [];

vi.mock('./native', () => {
  const kind = (k: string) => ({
    read: async (n: string) => (store.has(`${k}:${n}`) ? structuredClone(store.get(`${k}:${n}`)) : null),
    write: async (n: string, v: unknown) => void store.set(`${k}:${n}`, structuredClone(v)),
    remove: async (n: string) => void store.delete(`${k}:${n}`),
  });
  // What the shell's fetch does for the page: text out, text back, redirects followed.
  const nativeFetch = async (req: { url: string; method?: string; headers?: Record<string, string>; body?: string }) => {
    const res = await fetch(req.url, { method: req.method ?? 'GET', headers: req.headers, body: req.body });
    const body = await res.text();
    sizes.push({ url: req.url, sent: req.body?.length ?? 0, received: body.length });
    return { status: res.status, url: res.url, headers: {}, body };
  };
  return { docs: kind('doc'), secrets: kind('secret'), nativeFetch, freezeWrites: () => undefined, debouncedWriter: () => ({ save() {}, flush: async () => undefined }) };
});
vi.mock('../state/flushAll', () => ({ flushAll: async () => undefined }));

import { createShare, everything, fetchShare, makeShareBackup, SETTINGS_GROUPS, SHARE_HOSTS, ShareError, stopSharing, type CreatedShare, type ShareChoice, type ShareHost } from './share';
import { applyShare } from './shareApply';
import { randomBytes, toBase64 } from './shareSeal';
import { useProfiles } from '../state/profiles';

const word = (n: number) => toBase64(randomBytes(n)).replace(/[+/=]/g, 'x');

/** Made-up collections about as large as the ones ROVE ships with: 1.6 MB of JSON. */
function madeUpCollections() {
  const collections: unknown[] = [];
  let size = 0;
  while (size < 1_600_000) {
    const c = {
      id: `collection-${word(9)}`,
      title: `Collection ${collections.length}`,
      viewMode: 'TABBED_GRID',
      folders: Array.from({ length: 12 }, (_, f) => ({
        id: `folder-${word(9)}`,
        title: `Folder ${f}`,
        tileShape: 'POSTER',
        coverImageUrl: `https://images.example/t/p/w500/${word(20)}.jpg`,
        heroBackdropUrl: `https://images.example/t/p/original/${word(20)}.jpg`,
        sources: [{ provider: 'tmdb', tmdbSourceType: 'DISCOVER', mediaType: 'movie', sortBy: 'popularity.desc', filters: { with_genres: String(f), with_companies: word(4) } }],
      })),
    };
    collections.push(c);
    size += JSON.stringify(c).length;
  }
  return collections;
}

function madeUpPc() {
  store.clear();
  store.set('secret:addons', {
    addons: Array.from({ length: 6 }, (_, i) => ({
      url: `https://addon${i}.example/${word(24)}/manifest.json`,
      enabled: true,
      manifest: { id: `example.addon${i}`, name: `Example ${i}`, version: '1.0.0', types: ['movie', 'series'], resources: ['catalog', 'meta', 'stream'], catalogs: Array.from({ length: 30 }, (_, c) => ({ type: 'movie', id: `cat-${c}`, name: `Catalog ${c}` })) },
      addedAt: 1 + i,
    })),
  });
  const profiles = [
    { id: 'p1', name: 'Test Person', color: '#9eb7a4', createdAt: 1, image: `data:image/jpeg;base64,${toBase64(randomBytes(24_000))}` },
    { id: 'p2', name: 'Second', color: '#cbb48f', createdAt: 2 },
  ];
  store.set('doc:profiles', { profiles, autoOpenLast: true });
  store.set('doc:settings-p1', { audio: { delayMs: 150 }, appearance: { accent: 'sage' } });
  store.set('doc:home-p1', { heroEnabled: true, items: Array.from({ length: 40 }, (_, i) => ({ key: `row-${i}`, enabled: true, order: i })) });
  store.set('doc:collections-p1', { collections: madeUpCollections(), lists: [] });
  store.set('doc:collections-p2', { collections: madeUpCollections().slice(0, 20), lists: [] });
  useProfiles.setState({ profiles, activeId: 'p1' });
}

/** Another made-up PC with a setup of its own, to add a shared one to. */
function anotherMadeUpPc() {
  store.clear();
  const profiles = [{ id: 'p1', name: 'Other Person', color: '#fff', createdAt: 1 }];
  store.set('secret:addons', { version: 1, addons: [{ url: 'https://own.example/manifest.json', enabled: true, manifest: { id: 'example.own', name: 'Own', version: '1', types: [], resources: [], catalogs: [] }, addedAt: 1 }] });
  store.set('doc:profiles', { profiles });
  store.set('doc:collections-p1', { collections: [{ id: 'own-collection', title: 'Own collection', folders: [] }], lists: [] });
  useProfiles.setState({ profiles, activeId: 'p1' });
}

const live = !!(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.ROVE_SHARE_LIVE;

/** Makes a code that only this service can take. */
async function createAt(host: ShareHost, choice: ShareChoice): Promise<CreatedShare> {
  const others = SHARE_HOSTS.filter((h) => h !== host).map((h) => [h, h.maxCipherChars] as const);
  sizes.length = 0;
  try {
    others.forEach(([h]) => (h.maxCipherChars = 0));
    return await createShare(choice);
  } finally {
    others.forEach(([h, max]) => (h.maxCipherChars = max));
  }
}

async function goneAfterwards(made: CreatedShare) {
  const after = await fetchShare(made.code).catch((e: unknown) => e);
  expect(after).toBeInstanceOf(ShareError);
  expect((after as ShareError).problem).toBe('gone');
}

describe.skipIf(!live)('sharing through the real services', () => {
  for (const host of SHARE_HOSTS) {
    it(
      `keeps, returns and deletes a part of a made-up setup at ${host.name}`,
      async () => {
        madeUpPc();
        // What the Create window starts with: addons, collections and Home layout of the open profile.
        const choice: ShareChoice = { addons: 'all', collections: 'all', home: true, settings: [], profiles: [], keys: [], servers: [], serverSignIns: false };
        const expected = JSON.parse(JSON.stringify(await makeShareBackup(choice)));
        const made = await createAt(host, choice);
        try {
          expect(made.host).toBe(host);
          const days = (made.expiresAt - Date.now()) / 86_400_000;
          console.log(`${host.name}: uploaded ${sizes[0].sent} characters for a part of a setup of ${JSON.stringify(expected).length}; the service keeps it ${days.toFixed(2)} days`);
          expect(sizes[0].sent).toBeLessThan(host.maxCipherChars);
          expect(days).toBeGreaterThan(host.keep.seconds / 86_400 - 0.01);
          expect(days).toBeLessThanOrEqual(host.keep.seconds / 86_400);

          // Another PC, with a setup of its own: the part is added to it.
          anotherMadeUpPc();
          const got = await fetchShare(made.code);
          expect(got.host).toBe(host);
          expect(got.setup).toEqual({ ...expected, createdAt: got.setup.createdAt });
          expect(got.contents).toMatchObject({ parts: ['addons', 'collections', 'home'], sharedBy: 'Test Person' });
          expect(got.contents.addons).toHaveLength(6);
          const report = await applyShare(got.setup, { mode: 'add', addons: true, collections: true, home: true, settings: [], profiles: [], from: null, keys: false, servers: false });
          expect(report.addons?.added).toHaveLength(6);
          const collections = (store.get('doc:collections-p1') as { collections: { id: string }[] }).collections;
          expect(collections[0].id).toBe('own-collection');
          expect(collections.slice(1)).toEqual(expected.perProfile.p1.collections.collections);
          expect((store.get('secret:addons') as { addons: unknown[] }).addons).toHaveLength(7);
          expect((store.get('doc:profiles') as { profiles: { name: string }[] }).profiles.map((p) => p.name)).toEqual(['Other Person']);
        } finally {
          await stopSharing(made);
        }
        await goneAfterwards(made);
      },
      120_000,
    );
  }

  it(
    `keeps, returns and deletes a whole made-up setup at ${SHARE_HOSTS[0].name}, in the form ROVE 0.3.1 reads`,
    async () => {
      // The first service takes one upload every ten seconds from an address.
      await new Promise((r) => setTimeout(r, 12_000));
      madeUpPc();
      const expected = JSON.parse(JSON.stringify(await makeShareBackup(everything(false))));
      const made = await createAt(SHARE_HOSTS[0], everything(false));
      try {
        store.clear();
        const got = await fetchShare(made.code);
        expect(got.setup).toEqual({ ...expected, createdAt: got.setup.createdAt });
        expect(got.contents.parts).toEqual(['addons', 'collections', 'home', 'settings', 'profiles']);
        await applyShare(got.setup, { mode: 'replace', addons: true, collections: true, home: true, settings: [...SETTINGS_GROUPS], profiles: ['p1', 'p2'], from: null, keys: true, servers: true });
        expect(store.get('doc:collections-p1')).toEqual(expected.perProfile.p1.collections);
        expect(store.get('secret:addons')).toEqual({ version: 1, addons: expected.addons });
        expect((store.get('doc:profiles') as { profiles: { name: string }[] }).profiles.map((p) => p.name)).toEqual(['Test Person', 'Second']);
      } finally {
        await stopSharing(made);
      }
      await goneAfterwards(made);
    },
    120_000,
  );
});
