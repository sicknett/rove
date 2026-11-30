import { beforeEach, describe, expect, it, vi } from 'vitest';

// The documents of one PC, and a stand-in for the services that hold shared copies. The stand-in
// answers the way a PrivateBin does: always HTTP 200, with `status` 0 or 1 in the JSON.
const store = new Map<string, unknown>();
interface Kept {
  body: { v: number; adata: unknown; ct: string; meta: { expire: string } };
  token: string;
}
const kept = new Map<string, Kept>();
const requests: { url: string; method: string; headers: Record<string, string>; body?: string }[] = [];
const service = {
  /** Hosts that refuse new copies, with what they say. */
  refuse: new Map<string, string>(),
  /** Changes an answer before it is returned. */
  tamper: null as null | ((answer: Record<string, unknown>, url: string) => unknown),
  /** Where answers claim to come from, when not the address that was asked. */
  answerFrom: null as string | null,
  offline: false,
  /** How long copies are said to have left, when not the period that was asked for. */
  ttl: null as number | null,
};
const PERIODS: Record<string, number> = { '1day': 86_400, '3day': 259_200, '1week': 604_800 };
let nextId = 1;

vi.mock('./native', () => {
  const kind = (k: string) => ({
    read: async (n: string) => (store.has(`${k}:${n}`) ? structuredClone(store.get(`${k}:${n}`)) : null),
    write: async (n: string, v: unknown) => void store.set(`${k}:${n}`, structuredClone(v)),
    remove: async (n: string) => void store.delete(`${k}:${n}`),
  });
  const nativeFetch = async (req: { url: string; method?: string; headers?: Record<string, string>; body?: string }) => {
    requests.push({ url: req.url, method: req.method ?? 'GET', headers: req.headers ?? {}, body: req.body });
    if (service.offline) throw new Error('dns error');
    const url = new URL(req.url);
    let answer: Record<string, unknown>;
    if (req.method === 'POST') {
      const body = JSON.parse(req.body ?? '{}');
      if (body.pasteid) {
        const k = `${url.origin}/${body.pasteid}`;
        if (kept.get(k)?.token === body.deletetoken) {
          kept.delete(k);
          answer = { status: 0, id: body.pasteid };
        } else answer = { status: 1, message: 'Wrong deletion token. Document was not deleted.' };
      } else if (service.refuse.has(url.host)) {
        answer = { status: 1, message: service.refuse.get(url.host) };
      } else {
        const id = (nextId++).toString(16).padStart(16, '0');
        const token = 'ab'.repeat(32);
        kept.set(`${url.origin}/${id}`, { body, token });
        answer = { status: 0, id, url: `/?${id}`, deletetoken: token };
      }
    } else {
      const found = kept.get(`${url.origin}/${url.search.slice(1)}`);
      answer = found ? { status: 0, id: url.search.slice(1), v: 2, adata: found.body.adata, ct: found.body.ct, meta: { time_to_live: service.ttl ?? PERIODS[found.body.meta.expire] }, comments: [] } : { status: 1, message: 'Document does not exist, has expired or has been deleted.' };
    }
    const changed = service.tamper ? service.tamper(answer, req.url) : answer;
    return { status: 200, url: service.answerFrom ?? req.url, headers: {}, body: typeof changed === 'string' ? changed : JSON.stringify(changed) };
  };
  return { docs: kind('doc'), secrets: kind('secret'), nativeFetch, freezeWrites: () => undefined, debouncedWriter: () => ({ save() {}, flush: async () => undefined }) };
});
vi.mock('../state/flushAll', () => ({ flushAll: async () => undefined }));

import { readBackup, restoreBackup } from './backup';
import { checkSharedBackup, createShare, describeSetup, describeThisPc, everything, fetchShare, makeShareBackup, makeShareText, MAX_ANSWER_CHARS, readSharedSetup, readShareFile, saveShareFile, SETTINGS_GROUPS, SHARE_HOSTS, ShareError, shareMessage, stopSharing, sealingKey, type ShareChoice, type SharedSetup } from './share';
import { applyShare, planShare, readThisPc, type TakeChoice } from './shareApply';
import { formatShareCode, parseShareCode } from './shareCode';
import { randomBytes, seal, SealError, toBase64 } from './shareSeal';
import { useProfiles } from '../state/profiles';

const [FIRST, SECOND] = SHARE_HOSTS;

/** The tracker sign-ins on this made-up PC. They are never in a shared setup, whatever is ticked. */
const TRACKERS = ['TRACKER-ACCESS-TOKEN', 'TRACKER-REFRESH-TOKEN', 'PMDB-API-KEY'];
/** The API keys, and the sign-in to the media server: in a setup only when ticked. */
const API_KEYS = ['TMDB-API-KEY', 'MDBLIST-API-KEY', 'AI-API-KEY'];
const SERVER_SIGN_IN = ['SERVER-ACCESS-TOKEN', 'SERVER-PASSWORD', 'SERVER-USER-ID', 'SERVER-CONNECT-KEY'];
/** Everything on this made-up PC that must never be in a setup shared without keys or sign-ins. */
const SECRETS = [...TRACKERS, ...API_KEYS, ...SERVER_SIGN_IN];
/** And what stays on the PC even when keys are shared. */
const PRIVATE = ['4821', 'a film I searched for', 'tt0111161', 'C:\\\\Users\\\\Someone\\\\player.exe', 'Someone'];

const HOME_P1 = {
  heroEnabled: false,
  items: [
    { key: 'continue_watching', enabled: true, order: 0 },
    { key: 'collection_c1', enabled: true, order: 1, customTitle: 'HOME-ROW-NAME' },
    { key: 'streams:movie:top', enabled: false, order: 2 },
  ],
};

/** Every part of a setup taken in place of what is here: what ROVE 0.3.1 did with a code. */
const takeAll = (setup: SharedSetup, mode: TakeChoice['mode'] = 'replace'): TakeChoice => ({ mode, addons: true, collections: true, home: true, settings: [...SETTINGS_GROUPS], profiles: setup.profiles.profiles.map((p) => p.id), from: null, keys: true, servers: true });
const NOTHING: ShareChoice = { addons: [], collections: [], home: false, settings: [], profiles: [], keys: [], servers: [], serverSignIns: false };
/** The ticks the Create window starts with: what a friend needs for the same Home, from the open profile. */
const HOME_ONLY: ShareChoice = { ...NOTHING, addons: 'all', collections: 'all', home: true };
/** How ROVE 0.3.1 read what a code's copy holds (its readBackup, copied here as it was): what it refuses, it answers with "made by a newer ROVE". */
const read031 = (text: string) => {
  const b = JSON.parse(text);
  if (b?.format !== 'rove-backup' || b.version !== 1 || !Array.isArray(b.addons) || !b.profiles?.profiles) throw new Error('This is not a ROVE backup.');
  return b;
};

function fillThisPc() {
  store.clear();
  store.set('secret:addons', {
    addons: [
      { url: 'https://streams.example/CONFIG-IN-LINK/manifest.json', enabled: true, manifest: { id: 'streams', name: 'Streams', version: '1', types: [], resources: [], catalogs: [] }, addedAt: 1 },
      { url: 'https://meta.example/manifest.json', enabled: false, disabledResources: ['catalog'], manifest: { id: 'meta', name: 'Meta', version: '2', types: [], resources: [], catalogs: [] }, addedAt: 2 },
    ],
  });
  store.set('doc:profiles', {
    profiles: [
      { id: 'p1', name: 'Sam', color: '#9eb7a4', pin: '4821', image: 'data:image/jpeg;base64,AAAA', createdAt: 1 },
      { id: 'pkids', name: 'Kids', color: '#cbb48f', kids: true, createdAt: 2 },
    ],
    lastActiveId: 'p1',
    autoOpenLast: false,
  });
  store.set('doc:settings-p1', { audio: { delayMs: 150 }, sources: { autoPlay: 'first', externalPlayer: 'C:\\Users\\Someone\\player.exe' }, subtitleStyle: { font: 'Verdana' }, appearance: { accent: 'rose' } });
  store.set('doc:home-p1', HOME_P1);
  store.set('doc:collections-p1', {
    collections: [
      { id: 'c1', title: 'Noir Nights', folders: [{ id: 'f1', title: 'Top', sources: [{ provider: 'addon', addonId: 'streams', type: 'movie', catalogId: 'top' }] }] },
      { id: 'c2', title: 'Space Operas', folders: [{ id: 'f1', title: 'All', sources: [{ provider: 'tmdb', tmdbSourceType: 'DISCOVER', mediaType: 'movie' }] }] },
    ],
    lists: [{ id: 'l1', title: 'Watch Later', source: { provider: 'trakt', traktKind: 'watchlist' }, addedAt: 5 }],
  });
  store.set('doc:collections-pkids', { collections: [{ id: 'c3', title: 'Cartoons', folders: [] }] });
  store.set('doc:searches-p1', ['a film I searched for']);
  store.set('doc:tracks-p1', { tt0111161: { audioLang: 'eng' } });
  store.set('doc:history-p1', { items: ['never part of a backup'] });
  store.set('secret:tracker-p1', { provider: 'trakt', accessToken: 'TRACKER-ACCESS-TOKEN', refreshToken: 'TRACKER-REFRESH-TOKEN' });
  store.set('secret:pmdb-pkids', { apiKey: 'PMDB-API-KEY' });
  store.set('secret:keys', { tmdbApiKey: 'TMDB-API-KEY', mdblistApiKey: 'MDBLIST-API-KEY', ai: { provider: 'openai', apiKey: 'AI-API-KEY', model: 'm' } });
  store.set('secret:servers', {
    version: 1,
    servers: [
      { id: 's1', kind: 'jellyfin', name: 'Jelly', url: 'https://jelly.example', token: 'SERVER-ACCESS-TOKEN', password: 'SERVER-PASSWORD', userId: 'SERVER-USER-ID', userName: 'SERVER-USER-NAME', localUrl: 'http://192.168.1.20:8096', connect: { userId: 'c1', accessKey: 'SERVER-CONNECT-KEY' }, profiles: ['p1'], enabled: true, addedAt: 3 },
      { id: 's2', kind: 'plex', name: 'Den', url: 'https://den.example:32400', token: 'SERVER-ACCESS-TOKEN-2', machineId: 'MACHINE', connections: [{ uri: 'https://den.example:32400', local: false, relay: false }], enabled: true, addedAt: 4 },
    ],
  });
  useProfiles.setState({ profiles: (store.get('doc:profiles') as { profiles: never[] }).profiles, activeId: 'p1' });
}

/** Another PC that already has a setup of its own, with Robin's profile open. */
function fillAnotherPc() {
  store.clear();
  store.set('secret:addons', { version: 1, addons: [{ url: 'https://old.example/manifest.json', enabled: true, manifest: { id: 'old', name: 'Old' }, addedAt: 1 }] });
  const profiles = [
    { id: 'p1', name: 'Me', color: '#fff', createdAt: 1 },
    { id: 'pmine', name: 'Robin', color: '#fff', createdAt: 2 },
  ];
  store.set('doc:profiles', { profiles, lastActiveId: 'pmine', autoOpenLast: true });
  store.set('doc:history-p1', { items: ['mine'] });
  store.set('secret:keys', { tmdbApiKey: 'MY-OWN-KEY' });
  useProfiles.setState({ profiles: profiles as never[], activeId: 'pmine' });
}

const snapshot = () => new Map([...store].map(([k, v]) => [k, structuredClone(v)]));

const problemOf = async (run: Promise<unknown>) => {
  try {
    await run;
    return null;
  } catch (e) {
    if (e instanceof ShareError || e instanceof SealError) return e.problem;
    throw e;
  }
};

/** Puts a text at the first service as a copy a code opens, the way any ROVE (or anyone) could have. */
async function put(text: string) {
  const secret = randomBytes(16);
  const sealed = await seal(text, await sealingKey(secret));
  const id = (nextId++).toString(16).padStart(16, '0');
  kept.set(`https://paste.unredacted.org/${id}`, { body: { v: 2, ...sealed, meta: { expire: '1week' } }, token: 't' });
  return formatShareCode({ host: 'A', id, key: secret });
}

beforeEach(() => {
  fillThisPc();
  kept.clear();
  requests.length = 0;
  service.refuse.clear();
  service.tamper = null;
  service.answerFrom = null;
  service.offline = false;
  service.ttl = null;
});

describe('what a code carries', () => {
  it('has no sign-in, no key and no personal traces when keys are off', async () => {
    const { text, setup } = await makeShareText(everything(false));
    for (const secret of [...SECRETS, ...PRIVATE]) expect(text, secret).not.toContain(secret);
    const b = readBackup(text);
    expect(b.keys).toBeUndefined();
    expect(b.servers).toBeUndefined();
    for (const entry of Object.values(b.perProfile)) {
      expect(entry.tracker).toBeUndefined();
      expect(entry.pmdbKey).toBeUndefined();
      expect(entry.searches).toBeUndefined();
      expect(entry.tracks).toBeUndefined();
    }
    expect(b.profiles.profiles.some((p) => 'pin' in p)).toBe(false);
    expect(setup.parts).toEqual(['addons', 'collections', 'home', 'settings', 'profiles']);
    // The setup itself is all there: it is still a backup, and restores as one.
    expect(b.addons.map((a) => a.url)).toEqual(['https://streams.example/CONFIG-IN-LINK/manifest.json', 'https://meta.example/manifest.json']);
    expect(b.profiles.profiles.map((p) => p.name)).toEqual(['Sam', 'Kids']);
    expect(b.perProfile.p1.settings).toEqual({ audio: { delayMs: 150 }, sources: { autoPlay: 'first' }, subtitleStyle: { font: 'Verdana' }, appearance: { accent: 'rose' } });
    expect(b.perProfile.p1.home).toEqual(HOME_P1);
    expect(b.sharedBy).toBe('Sam');
  });

  it('has the API keys and the server sign-ins when asked, never a tracker sign-in, and still not the personal traces', async () => {
    const { text, setup } = await makeShareText(everything(true));
    for (const secret of [...API_KEYS, ...SERVER_SIGN_IN]) expect(text, secret).toContain(secret);
    for (const never of [...TRACKERS, ...PRIVATE]) expect(text, never).not.toContain(never);
    expect(setup.parts).toEqual(['addons', 'collections', 'home', 'settings', 'profiles', 'keys', 'servers']);
    for (const entry of Object.values(setup.perProfile)) expect(Object.keys(entry)).toEqual(expect.not.arrayContaining(['tracker', 'pmdbKey']));
    // What the windows show of it: names and counts, and nothing that is a secret.
    const shown = describeSetup(setup);
    expect(shown).toMatchObject({
      addons: [{ id: 'streams', name: 'Streams' }, { id: 'meta', name: 'Meta' }],
      keys: [{ name: 'tmdb', label: 'TMDB key' }, { name: 'mdblist', label: 'MDBList key' }, { name: 'ai', label: 'AI assistant key' }],
      servers: [{ id: 's1', label: 'Jelly (jelly.example)', signedIn: true }, { id: 's2', label: 'Den (den.example:32400)', signedIn: true }],
      sharedBy: 'Sam',
      from: 'p1',
    });
    expect(shown.profiles).toMatchObject([
      { name: 'Sam', collections: 2, lists: 1, homeRows: 3, settings: ['playback', 'subtitles', 'sources', 'appearance'], signIn: null, uses: { addon: 1, addons: [{ id: 'streams', name: 'Streams' }], tmdb: 1, own: 1, mdblist: 0, server: 0 } },
      { name: 'Kids', collections: 1, lists: 0, homeRows: null, settings: [], signIn: null },
    ]);
    // Each collection and list by name, with what it is, for ticking them one by one.
    expect(shown.profiles[0].items).toEqual([
      { key: 'collection_c1', title: 'Noir Nights', detail: 'Collection · 1 folder', reads: { addons: ['streams'], servers: [], mdblist: false, own: false } },
      { key: 'collection_c2', title: 'Space Operas', detail: 'Collection · 1 folder', reads: { addons: [], servers: [], mdblist: false, own: false } },
      { key: 'list_l1', title: 'Watch Later', detail: 'List · Trakt', reads: { addons: [], servers: [], mdblist: false, own: true } },
    ]);
    for (const secret of [...SECRETS, 'CONFIG-IN-LINK']) expect(JSON.stringify(shown), secret).not.toContain(secret);
    // The same for the window where the ticks are made: everything this PC could share, by name.
    const here = await describeThisPc();
    expect(here).toEqual({ ...shown, createdAt: here.createdAt });
    for (const secret of [...SECRETS, 'CONFIG-IN-LINK']) expect(JSON.stringify(here), secret).not.toContain(secret);
  });

  it('does not sign a setup with the name every first profile has', async () => {
    useProfiles.setState({ profiles: [{ id: 'p1', name: 'Me', color: '#fff', createdAt: 1 }], activeId: 'p1' });
    expect((await makeShareBackup(everything(false))).sharedBy).toBeUndefined();
  });
});

describe('choosing what a code carries', () => {
  /** Text that is only in a setup when the part it belongs to is. */
  const MARKS = {
    addons: ['streams.example', 'CONFIG-IN-LINK', 'meta.example', '"disabledResources"'],
    collections: ['Noir Nights', 'Space Operas', 'Watch Later', '"folders"'],
    home: ['continue_watching', '"heroEnabled"'],
    settings: ['delayMs', 'autoPlay', 'Verdana', '"accent"'],
    /** The profiles themselves: the picture, and the profile that is not open. */
    profiles: ['data:image/jpeg', '"kids"', 'pkids', 'Cartoons', 'autoOpenLast'],
  };
  const BASE = ['addons', 'collections', 'home', 'settings'] as const;

  it('leaves out every part that is not ticked, in every combination', async () => {
    for (let bits = 0; bits < 32; bits++) {
      const on = (n: number) => !!(bits & (1 << n));
      const ticked = { addons: on(0), collections: on(1), home: on(2), settings: on(3) };
      const choice: ShareChoice = { ...NOTHING, addons: on(0) ? 'all' : [], collections: on(1) ? 'all' : [], home: on(2), settings: on(3) ? [...SETTINGS_GROUPS] : [], profiles: on(4) ? ['p1', 'pkids'] : [] };
      const { text, setup } = await makeShareText(choice);
      const label = JSON.stringify(choice);
      const holds = (mark: string, inside: boolean) => (inside ? expect(text, `${label}: ${mark}`).toContain(mark) : expect(text, `${label}: ${mark}`).not.toContain(mark));
      for (const part of BASE) {
        for (const mark of MARKS[part]) holds(mark, ticked[part]);
        expect(setup.parts.includes(part), `${label}: ${part}`).toBe(ticked[part]);
      }
      // A Home layout names rows: the row of a collection or an addon is in it only when that is shared too.
      holds('HOME-ROW-NAME', ticked.home && ticked.collections);
      holds('streams:movie:top', ticked.home && ticked.addons);
      // The profiles themselves, and anything of the profile that is not open, only when profiles are ticked.
      for (const mark of MARKS.profiles) holds(mark, on(4) && (mark !== 'Cartoons' || ticked.collections));
      expect(setup.parts.includes('profiles'), label).toBe(on(4));
      // Keys and servers are off: whatever else is ticked, no secret and no personal trace is in it.
      for (const secret of [...SECRETS, ...PRIVATE, 'jelly.example']) holds(secret, false);
      expect(setup.keys).toBeUndefined();
      expect(setup.servers).toBeUndefined();
      // Only all of it is a backup, the form ROVE 0.3.1 can use. A part of a setup is refused there.
      const whole = bits === 31;
      expect(JSON.parse(text).format, label).toBe(whole ? 'rove-backup' : 'rove-share');
      if (whole) expect(read031(text).addons).toHaveLength(2);
      else expect(() => read031(text), label).toThrow('not a ROVE backup');
      // And this ROVE reads back exactly what it made, whichever form it is in.
      if (setup.parts.length) expect(readSharedSetup(text), label).toEqual(JSON.parse(JSON.stringify(setup)));
      else expect(() => readSharedSetup(text), label).toThrow(ShareError);
    }
  });

  it('shares only the open profile’s things, without the profile, when no profile is ticked', async () => {
    const { text, setup } = await makeShareText(HOME_ONLY);
    expect(setup.parts).toEqual(['addons', 'collections', 'home']);
    // Its name and colour say whose things these are. Its picture, PIN and the other profile stay.
    expect(setup.profiles).toEqual({ profiles: [{ id: 'p1', name: 'Sam', color: '#9eb7a4', createdAt: 1 }] });
    expect(Object.keys(setup.perProfile)).toEqual(['p1']);
    expect(Object.keys(setup.perProfile.p1).sort()).toEqual(['collections', 'home']);
    expect(setup.from).toBe('p1');
    for (const gone of ['Kids', 'pkids', 'data:image', '4821', 'delayMs']) expect(text, gone).not.toContain(gone);
    // From another profile, it is that profile's things.
    useProfiles.setState({ activeId: 'pkids' });
    const kids = await makeShareBackup(HOME_ONLY);
    expect(kids.profiles.profiles.map((p) => p.name)).toEqual(['Kids']);
    expect(kids.sharedBy).toBe('Kids');
    expect(JSON.stringify(kids)).not.toContain('Noir Nights');
  });

  it('shares only the ticked profiles when some are', async () => {
    const setup = await makeShareBackup({ ...HOME_ONLY, profiles: ['pkids'] });
    expect(setup.parts).toEqual(['addons', 'collections', 'profiles']);
    expect(setup.profiles.profiles).toEqual([{ id: 'pkids', name: 'Kids', color: '#cbb48f', kids: true, createdAt: 2 }]);
    expect(Object.keys(setup.perProfile)).toEqual(['pkids']);
    // Sam shared it, but nothing of Sam's is in it.
    expect(setup.sharedBy).toBe('Sam');
    expect(setup.from).toBeUndefined();
    expect(JSON.stringify(setup)).not.toContain('Noir Nights');
  });

  it('shares only the addons that are ticked', async () => {
    const { text, setup } = await makeShareText({ ...HOME_ONLY, addons: ['meta'] });
    expect(setup.addons.map((a) => a.manifest.id)).toEqual(['meta']);
    for (const gone of ['streams.example', 'CONFIG-IN-LINK']) expect(text, gone).not.toContain(gone);
    // A collection that is shared reads from the addon that is not: the friend is told its name, and gets no link.
    expect(setup.needs).toEqual({ addons: [{ id: 'streams', name: 'Streams' }] });
    fillAnotherPc();
    const there = readSharedSetup(text);
    expect(there.needs).toEqual(setup.needs);
    expect(planShare(there, takeAll(there, 'add'), await readThisPc()).report.notes).toEqual([{ kind: 'addon', count: 1, names: ['Streams'] }, { kind: 'sign-in', count: 1 }]);
    fillThisPc();
    // Its row is not in the layout either; the rows of what is shared, and ROVE's own, are.
    expect((setup.perProfile.p1.home as typeof HOME_P1).items.map((i) => i.key)).toEqual(['continue_watching', 'collection_c1']);
    // An addon that is not installed cannot be ticked into a setup.
    expect((await makeShareBackup({ ...NOTHING, addons: ['meta', 'not-here'] })).addons.map((a) => a.manifest.id)).toEqual(['meta']);
    // With every addon the collections read from in it, there is nothing to name.
    expect((await makeShareBackup(HOME_ONLY)).needs).toBeUndefined();
    expect((await makeShareBackup({ ...HOME_ONLY, addons: [] })).needs).toEqual({ addons: [{ id: 'streams', name: 'Streams' }] });
  });

  it('shares only the collections and lists that are ticked', async () => {
    const { text, setup } = await makeShareText({ ...HOME_ONLY, collections: ['collection_c2', 'list_l1'] });
    const doc = setup.perProfile.p1.collections as { collections: { title: string }[]; lists: { title: string }[] };
    expect(doc.collections.map((c) => c.title)).toEqual(['Space Operas']);
    expect(doc.lists.map((l) => l.title)).toEqual(['Watch Later']);
    // The one that stays behind is nowhere in it: not its name, not its row on Home, not the name it has there.
    for (const gone of ['Noir Nights', 'collection_c1', 'HOME-ROW-NAME']) expect(text, gone).not.toContain(gone);
    expect((setup.perProfile.p1.home as typeof HOME_P1).items.map((i) => i.key)).toEqual(['continue_watching', 'streams:movie:top']);
    expect(describeSetup(setup).profiles[0]).toMatchObject({ collections: 1, lists: 1 });
    // Only a list.
    const one = await makeShareBackup({ ...NOTHING, collections: ['list_l1'] });
    expect(one.parts).toEqual(['collections']);
    expect(one.perProfile.p1.collections).toEqual({ collections: [], lists: [{ id: 'l1', title: 'Watch Later', source: { provider: 'trakt', traktKind: 'watchlist' }, addedAt: 5 }] });
    // Ticking every one of them by name is the same as ticking them all.
    expect((await makeShareText({ ...everything(false), collections: ['collection_c1', 'collection_c2', 'list_l1', 'collection_c3'] })).text).toContain('"format":"rove-backup"');
    expect((await makeShareText({ ...everything(false), collections: ['collection_c1', 'collection_c2', 'collection_c3'] })).text).toContain('"format":"rove-share"');
  });

  it('shares settings in groups, so one can go without the others', async () => {
    const pick = async (settings: ShareChoice['settings']) => (await makeShareBackup({ ...NOTHING, settings })).perProfile.p1?.settings;
    expect(await pick(['subtitles'])).toEqual({ subtitleStyle: { font: 'Verdana' } });
    expect(await pick(['playback'])).toEqual({ audio: { delayMs: 150 } });
    expect(await pick(['appearance', 'playback'])).toEqual({ audio: { delayMs: 150 }, appearance: { accent: 'rose' } });
    // Sources never with the external player, which is a path on this PC.
    expect(await pick(['sources'])).toEqual({ sources: { autoPlay: 'first' } });
    expect(await pick([...SETTINGS_GROUPS])).toEqual({ audio: { delayMs: 150 }, sources: { autoPlay: 'first' }, subtitleStyle: { font: 'Verdana' }, appearance: { accent: 'rose' } });
    expect(await pick([])).toBeUndefined();
    const subtitles = await makeShareBackup({ ...NOTHING, settings: ['subtitles'] });
    expect(subtitles.parts).toEqual(['settings']);
    expect(describeSetup(subtitles).profiles[0].settings).toEqual(['subtitles']);
    for (const other of ['delayMs', 'autoPlay', 'rose', 'player.exe']) expect(JSON.stringify(subtitles), other).not.toContain(other);
  });

  it('puts in only the API keys that are ticked, and never a tracker sign-in', async () => {
    const one = await makeShareText({ ...HOME_ONLY, keys: ['mdblist'] });
    expect(one.setup.keys).toEqual({ mdblistApiKey: 'MDBLIST-API-KEY' });
    for (const other of [...TRACKERS, 'TMDB-API-KEY', 'AI-API-KEY', ...SERVER_SIGN_IN, 'jelly.example']) expect(one.text, other).not.toContain(other);
    expect(one.setup.parts).toEqual(['addons', 'collections', 'home', 'keys']);
    const all = await makeShareText({ ...NOTHING, keys: ['tmdb', 'mdblist', 'ai'], profiles: ['p1', 'pkids'] });
    for (const key of API_KEYS) expect(all.text, key).toContain(key);
    for (const tracker of TRACKERS) expect(all.text, tracker).not.toContain(tracker);
    expect(all.setup.parts).toEqual(['profiles', 'keys']);
    // A key that is ticked but not saved here is simply not there.
    store.set('secret:keys', { tmdbApiKey: 'TMDB-API-KEY', mdblistApiKey: null, ai: null });
    expect((await makeShareBackup({ ...NOTHING, keys: ['mdblist'] })).parts).toEqual([]);
  });

  it('shares a media server by name and address, and the sign-in to it only when that is ticked too', async () => {
    const bare = await makeShareText({ ...HOME_ONLY, servers: ['s1'] });
    expect(bare.setup.servers).toEqual({ version: 1, servers: [{ id: 's1', kind: 'jellyfin', name: 'Jelly', url: 'https://jelly.example', localUrl: 'http://192.168.1.20:8096', token: '', enabled: false }] });
    for (const secret of [...SECRETS, 'SERVER-USER-NAME', 'den.example']) expect(bare.text, secret).not.toContain(secret);
    expect(bare.setup.parts).toEqual(['addons', 'collections', 'home', 'servers']);
    expect(describeSetup(bare.setup).servers).toEqual([{ id: 's1', label: 'Jelly (jelly.example)', signedIn: false }]);
    // A Plex server keeps what it is known by, so the friend's own sign-in to it finds it.
    const plex = await makeShareBackup({ ...NOTHING, servers: 'all' });
    expect(plex.servers?.servers[1]).toEqual({ id: 's2', kind: 'plex', name: 'Den', url: 'https://den.example:32400', token: '', enabled: false, machineId: 'MACHINE', connections: [{ uri: 'https://den.example:32400', local: false, relay: false }] });
    // With the sign-in: the server as it is saved here.
    const signedIn = await makeShareText({ ...HOME_ONLY, servers: ['s1'], serverSignIns: true });
    for (const secret of SERVER_SIGN_IN) expect(signedIn.text, secret).toContain(secret);
    for (const other of [...TRACKERS, ...API_KEYS, 'SERVER-ACCESS-TOKEN-2']) expect(signedIn.text, other).not.toContain(other);
    expect(describeSetup(signedIn.setup).servers).toEqual([{ id: 's1', label: 'Jelly (jelly.example)', signedIn: true }]);
    // Which of this PC's profiles use the sign-in is not part of it.
    expect(signedIn.setup.servers?.servers[0]).not.toHaveProperty('profiles');
    expect(readSharedSetup(JSON.stringify({ format: 'rove-share', version: 1, parts: ['servers'], createdAt: '', addons: [], profiles: { profiles: [] }, perProfile: {}, servers: { servers: [{ id: 'x', kind: 'emby', name: 'E', url: 'https://e.example', token: 't', profiles: ['p1'] }] } })).servers?.servers).toEqual([{ id: 'x', kind: 'emby', name: 'E', url: 'https://e.example', token: 't' }]);
    // The sign-in switch by itself shares nothing.
    expect((await makeShareBackup({ ...NOTHING, serverSignIns: true })).parts).toEqual([]);
    // A whole setup with a server that has no sign-in is not something 0.3.1 could use: it goes as a part.
    expect((await makeShareText({ ...everything(false), servers: 'all' })).text).toContain('"format":"rove-share"');
    expect((await makeShareText({ ...everything(false), servers: 'all', serverSignIns: true })).text).toContain('"format":"rove-backup"');
  });

  it('makes no code from nothing', async () => {
    expect((await makeShareBackup(NOTHING)).parts).toEqual([]);
    expect(await problemOf(createShare(NOTHING))).toBe('nothing');
    // Ticked, but this PC has none of it.
    store.delete('secret:addons');
    expect(await problemOf(createShare({ ...NOTHING, addons: 'all' }))).toBe('nothing');
    expect(requests).toHaveLength(0);
  });
});

describe('a file instead of a code', () => {
  /** A stand-in for the window's "save as" dialog, which keeps what was written. */
  const saving = (cancel = false) => {
    const written: { name?: string; data?: string } = {};
    vi.stubGlobal('window', {
      showSaveFilePicker: async (o: { suggestedName: string }) => {
        if (cancel) throw Object.assign(new Error('cancelled'), { name: 'AbortError' });
        written.name = o.suggestedName;
        return { createWritable: async () => ({ write: async (d: string) => void (written.data = d), close: async () => undefined }) };
      },
    });
    return written;
  };

  it('saves the ticked parts to a file that opens on another PC, and uploads nothing', async () => {
    const written = saving();
    const choice: ShareChoice = { ...HOME_ONLY, collections: ['collection_c2'], settings: ['subtitles'], keys: ['tmdb'] };
    const { saved, contents } = await saveShareFile(choice);
    vi.unstubAllGlobals();
    expect(saved).toBe(true);
    expect(written.name).toMatch(/^ROVE setup \d{4}-\d\d-\d\d\.json$/);
    expect(requests).toHaveLength(0);
    expect(kept.size).toBe(0);
    // It holds what a code for the same ticks would, and nothing else.
    const sealed = await makeShareText(choice);
    expect({ ...JSON.parse(written.data!), createdAt: '' }).toEqual({ ...JSON.parse(sealed.text), createdAt: '' });
    for (const gone of ['Noir Nights', ...TRACKERS, 'MDBLIST-API-KEY', ...SERVER_SIGN_IN, ...PRIVATE]) expect(written.data, gone).not.toContain(gone);
    expect(contents.parts).toEqual(['addons', 'collections', 'home', 'settings', 'keys']);

    fillAnotherPc();
    const before = snapshot();
    const got = readShareFile(written.data!);
    expect(got).toMatchObject({ host: null, expiresAt: null });
    expect(got.contents).toEqual(contents);
    expect(store).toEqual(before);
    const report = await applyShare(got.setup, takeAll(got.setup, 'add'));
    expect(report).toMatchObject({ addons: { added: ['Streams', 'Meta'] }, collections: { added: 1 }, keys: { taken: [], kept: ['TMDB key'] } });
    expect(report.settings).toBeUndefined();
    expect(store.get('secret:keys')).toEqual({ tmdbApiKey: 'MY-OWN-KEY' });
  });

  it('saves nothing when the person cancels, or when nothing is ticked', async () => {
    saving(true);
    expect((await saveShareFile(HOME_ONLY)).saved).toBe(false);
    expect(await problemOf(saveShareFile(NOTHING))).toBe('nothing');
    vi.unstubAllGlobals();
  });

  it('opens a whole setup saved as a file, and a backup, as everything', async () => {
    const written = saving();
    await saveShareFile(everything(false));
    vi.unstubAllGlobals();
    // With every part in it, the file is a backup like any other: Restore takes it too.
    expect(readBackup(written.data!).profiles.profiles.map((p) => p.name)).toEqual(['Sam', 'Kids']);
    expect(readShareFile(written.data!).setup.parts).toEqual(['addons', 'collections', 'home', 'settings', 'profiles']);
    // A backup made with Back up, sign-ins and keys in it: it opens, and what a setup must not set is taken out.
    const { makeBackup } = await import('./backup');
    const backup = readShareFile(JSON.stringify(await makeBackup(true), null, 2));
    expect(backup.setup.parts).toEqual(['addons', 'collections', 'home', 'settings', 'profiles', 'keys', 'servers']);
    expect(backup.contents.profiles.map((p) => p.signIn)).toEqual(['Trakt', 'PublicMetaDB']);
    for (const planted of PRIVATE) expect(JSON.stringify(backup.setup), planted).not.toContain(planted);
  });

  it('says so when a file is not a setup', async () => {
    for (const text of ['', 'not json', '{"hello":1}', JSON.stringify({ format: 'rove-share', version: 1, parts: [] })]) {
      const failed = (() => {
        try {
          return readShareFile(text);
        } catch (e) {
          return e;
        }
      })();
      expect(failed, text).toBeInstanceOf(ShareError);
      expect(shareMessage(failed), text).toContain('That file is not a setup this ROVE can use');
    }
  });
});

describe('making and using a code', () => {
  it('uploads only ciphertext, and the code opens it on another PC', async () => {
    const made = await createShare(everything(false));
    expect(made.host).toBe(FIRST);
    expect(made.code).toMatch(/^1A[0-9A-Z]{3}(-[0-9A-Z]{5}){8}$/);
    expect(made.contents).toMatchObject({ addons: [{ name: 'Streams' }, { name: 'Meta' }], parts: ['addons', 'collections', 'home', 'settings', 'profiles'], keys: [], servers: [] });
    expect(made.contents.profiles.map((p) => [p.name, p.collections])).toEqual([['Sam', 2], ['Kids', 1]]);
    // The service was told how long to keep it, and the code's end is what the service reports.
    expect(made.expiresAt - Date.now()).toBeGreaterThan(604_700 * 1000);
    expect(made.expiresAt - Date.now()).toBeLessThanOrEqual(604_800 * 1000);

    const upload = requests[0];
    expect(upload.method).toBe('POST');
    expect(upload.url).toBe('https://paste.unredacted.org/');
    expect(upload.headers['X-Requested-With']).toBe('JSONHttpRequest');
    const sent = JSON.parse(upload.body ?? '') as Record<string, unknown>;
    expect(Object.keys(sent).sort()).toEqual(['adata', 'ct', 'meta', 'v']);
    expect(sent.meta).toEqual({ expire: '1week' });
    // Nothing that left the PC says anything about the setup, or holds the key.
    const key = parseShareCode(made.code).key;
    const left = requests.map((r) => r.url + JSON.stringify(r.headers) + (r.body ?? '')).join('\n');
    for (const plain of ['streams.example', 'CONFIG-IN-LINK', '"profiles"', '"Sam"', 'rove-backup', toBase64(key), made.code]) expect(left, plain).not.toContain(plain);
    expect(left).not.toContain(Array.from(key, (b) => b.toString(16).padStart(2, '0')).join(''));

    // The other PC: a first start, with nothing saved but the profile every install begins with.
    const before = requests.length;
    store.clear();
    useProfiles.setState({ profiles: [{ id: 'p1', name: 'Me', color: '#fff', createdAt: 1 }], activeId: 'p1' });
    const got = await fetchShare(made.code.toLowerCase().replace(/-/g, ' '));
    expect(requests.slice(before).map((r) => `${r.method} ${r.url}`)).toEqual([`GET https://paste.unredacted.org/?${made.id}`]);
    expect(got.host).toBe(FIRST);
    expect(got.contents).toEqual(made.contents);
    expect(got.expiresAt).not.toBeNull();
    // Fetching changes nothing on the PC.
    expect(store.size).toBe(0);

    const report = await applyShare(got.setup, takeAll(got.setup));
    expect(report).toMatchObject({ mode: 'replace', addons: { added: ['Streams', 'Meta'] }, profiles: { taken: ['Sam', 'Kids'], going: [] }, settings: ['playback', 'subtitles', 'sources', 'appearance'] });
    expect(report.keys).toBeUndefined();
    expect((store.get('secret:addons') as { addons: { url: string }[] }).addons.map((a) => a.url)).toEqual(['https://streams.example/CONFIG-IN-LINK/manifest.json', 'https://meta.example/manifest.json']);
    expect((store.get('doc:profiles') as { profiles: { name: string }[] }).profiles.map((p) => p.name)).toEqual(['Sam', 'Kids']);
    expect(store.get('doc:home-p1')).toEqual(HOME_P1);
    expect((store.get('doc:collections-p1') as { collections: unknown[] }).collections).toHaveLength(2);
    expect(store.get('doc:onboarded')).toBe(true);
    expect([...store.keys()].filter((k) => /tracker|pmdb|keys|servers|searches|tracks|history/.test(k))).toEqual([]);
  });

  it('brings the API keys and server sign-ins across when they were included, for one day, and no tracker sign-in', async () => {
    const made = await createShare(everything(true));
    expect(JSON.parse(requests[0].body ?? '').meta).toEqual({ expire: '1day' });
    expect(made.contents.parts).toContain('keys');
    for (const r of requests) for (const secret of SECRETS) expect(r.body ?? '').not.toContain(secret);
    store.clear();
    const got = await fetchShare(made.code);
    await applyShare(got.setup, takeAll(got.setup));
    expect(store.get('secret:keys')).toEqual({ tmdbApiKey: 'TMDB-API-KEY', mdblistApiKey: 'MDBLIST-API-KEY', ai: { provider: 'openai', apiKey: 'AI-API-KEY', model: 'm' } });
    expect((store.get('secret:servers') as { servers: { token: string }[] }).servers.map((s) => s.token)).toEqual(['SERVER-ACCESS-TOKEN', 'SERVER-ACCESS-TOKEN-2']);
    expect([...store.keys()].filter((k) => /tracker|pmdb/.test(k))).toEqual([]);
  });

  it('keeps a code with a key or a sign-in in it for one day, and one without for a week', async () => {
    await createShare({ ...HOME_ONLY, keys: ['tmdb'] });
    await createShare({ ...HOME_ONLY, servers: 'all', serverSignIns: true });
    // A server without its sign-in is a name and an address: nothing in it opens anything.
    await createShare({ ...HOME_ONLY, servers: 'all' });
    await createShare(HOME_ONLY);
    const asked = requests.filter((r) => r.method === 'POST').map((r) => JSON.parse(r.body ?? '').meta.expire);
    expect(asked).toEqual(['1day', '1day', '1week', '1week']);
  });

  it('carries a part of a setup to another PC, and nothing else', async () => {
    const made = await createShare(HOME_ONLY);
    expect(made.contents.parts).toEqual(['addons', 'collections', 'home']);
    fillAnotherPc();
    const before = snapshot();
    const got = await fetchShare(made.code);
    expect(got.setup.parts).toEqual(['addons', 'collections', 'home']);
    expect(got.contents).toEqual(made.contents);
    expect(got.setup.profiles.profiles).toEqual([{ id: 'p1', name: 'Sam', color: '#9eb7a4', createdAt: 1 }]);
    expect(store).toEqual(before);
    // Taking "everything" from it takes the three parts that are in it.
    const plan = planShare(got.setup, takeAll(got.setup, 'add'), await readThisPc());
    expect(plan.writes.map((w) => w.name).sort()).toEqual(['addons', 'collections-pmine', 'home-pmine']);
  });

  it('replaces the setup on a PC that has one, exactly as restoring a backup does', async () => {
    const made = await createShare(everything(true));
    fillAnotherPc();
    const got = await fetchShare(made.code);
    // Said before anything changes: Robin is not in the setup, the first profile is (same id).
    const plan = planShare(got.setup, takeAll(got.setup), await readThisPc());
    expect(plan.report.profiles).toMatchObject({ taken: ['Sam', 'Kids'], going: ['Robin'] });
    expect(plan.report.addons?.going).toEqual(['Old']);
    await applyShare(got.setup, takeAll(got.setup));
    expect((store.get('secret:addons') as { addons: { url: string }[] }).addons.map((a) => a.url)).not.toContain('https://old.example/manifest.json');
    expect((store.get('doc:profiles') as { profiles: { name: string }[] }).profiles.map((p) => p.name)).toEqual(['Sam', 'Kids']);
    // Watch history on this PC is left alone.
    expect(store.get('doc:history-p1')).toEqual({ items: ['mine'] });
    const byCode = snapshot();

    // The same copy restored as a backup file, by the restore that has not changed.
    fillThisPc();
    const text = (await makeShareText(everything(true))).text;
    fillAnotherPc();
    await restoreBackup(readBackup(text));
    expect(byCode).toEqual(snapshot());
  });

  it('leaves this PC’s own keys alone when the code has none', async () => {
    const made = await createShare(everything(false));
    fillAnotherPc();
    const got = await fetchShare(made.code);
    await applyShare(got.setup, takeAll(got.setup));
    expect(store.get('secret:keys')).toEqual({ tmdbApiKey: 'MY-OWN-KEY' });
  });

  it('opens a setup shared by ROVE 0.3.1 and treats it as everything', async () => {
    // What 0.3.1 sealed: a backup with the profiles' PINs taken out and who shared it. Written out here, not made by this code.
    const from031 = {
      format: 'rove-backup',
      version: 1,
      createdAt: '2026-11-26T10:00:00.000Z',
      addons: [{ url: 'https://streams.example/OLD-CONFIG/manifest.json', enabled: true, manifest: { id: 'streams', name: 'Streams', version: '1', types: [], resources: [], catalogs: [] }, addedAt: 1 }],
      profiles: { profiles: [{ id: 'p1', name: 'Alex', color: '#9eb7a4', createdAt: 1 }, { id: 'p9', name: 'Guest', color: '#cbb48f', createdAt: 2 }], autoOpenLast: false },
      perProfile: {
        p1: { settings: { audio: { delayMs: 80 } }, home: { heroEnabled: true, items: [{ key: 'continue_watching', enabled: true, order: 0 }] }, collections: { collections: [{ id: 'c1', title: 'Westerns', folders: [] }], lists: [] }, tracker: { provider: 'simkl', accessToken: 'SIMKL-TOKEN' } },
        p9: { collections: { collections: [] } },
      },
      keys: { tmdbApiKey: 'ALEX-TMDB', mdblistApiKey: null, ai: null },
      servers: { version: 1, servers: [{ id: 'sx', kind: 'plex', name: 'Den', url: 'https://plex.example:32400', token: 'PLEX-TOKEN', machineId: 'm1', enabled: true, addedAt: 1 }] },
      sharedBy: 'Alex',
    };
    const code = await put(JSON.stringify(from031));
    fillAnotherPc();
    const got = await fetchShare(code);
    expect(got.setup.parts).toEqual(['addons', 'collections', 'home', 'settings', 'profiles', 'keys', 'servers']);
    expect(got.setup.from).toBe('p1');
    expect(got.contents).toMatchObject({ addons: [{ id: 'streams', name: 'Streams' }], sharedBy: 'Alex', keys: [{ name: 'tmdb', label: 'TMDB key' }], servers: [{ id: 'sx', label: 'Den (plex.example:32400)', signedIn: true }] });
    expect(got.contents.profiles).toMatchObject([{ name: 'Alex', collections: 1, signIn: 'Simkl' }, { name: 'Guest', collections: 0 }]);
    // Used as 0.3.1 used it, it does what 0.3.1 did.
    await applyShare(got.setup, takeAll(got.setup));
    const byCode = snapshot();
    fillAnotherPc();
    await restoreBackup(readBackup(JSON.stringify(from031)));
    expect(byCode).toEqual(snapshot());
    expect(byCode.get('secret:tracker-p1')).toEqual({ provider: 'simkl', accessToken: 'SIMKL-TOKEN' });
    expect(byCode.get('doc:profiles')).toEqual({ profiles: from031.profiles.profiles, lastActiveId: 'p1', autoOpenLast: false });
  });

  it('goes to the second service when the first does not take the copy', async () => {
    service.refuse.set('paste.unredacted.org', 'Please wait 10 seconds between each post.');
    const made = await createShare(everything(false));
    expect(made.host).toBe(SECOND);
    expect(made.code.startsWith('1B')).toBe(true);
    expect(JSON.parse(requests[1].body ?? '').meta).toEqual({ expire: '3day' });
    expect((await fetchShare(made.code)).host).toBe(SECOND);
    expect(requests.at(-1)?.url).toBe(`https://privatebin.net/?${made.id}`);
  });

  it('says what the service said when neither takes it', async () => {
    service.refuse.set('paste.unredacted.org', 'Please wait 10 seconds between each post.');
    service.refuse.set('privatebin.net', 'Please wait 60 seconds between each post.');
    const failed = await createShare(everything(false)).catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(ShareError);
    expect(shareMessage(failed)).toBe('privatebin.net did not take the copy. It said: “Please wait 60 seconds between each post.”');
    expect(kept.size).toBe(0);
  });

  it('does not leave a copy behind that could not be read back', async () => {
    service.tamper = (answer) => (typeof answer.ct === 'string' ? { ...answer, ct: answer.ct.slice(0, -8) + 'AAAAAAA=' } : answer);
    expect(await problemOf(createShare(everything(false)))).toBe('damaged');
    expect(kept.size).toBe(0);
  });

  it('does not leave a copy where it would be kept longer than was asked', async () => {
    // Both services have dropped "one day" and keep everything a week.
    service.ttl = 604_800;
    const failed = await createShare(everything(true)).catch((e: unknown) => e);
    expect(shareMessage(failed)).toBe('privatebin.net would keep the copy longer than ROVE asked for, so it was deleted there again.');
    expect(requests.filter((r) => r.method === 'POST' && r.body?.includes('"ct"'))).toHaveLength(2);
    expect(kept.size).toBe(0);
    // Without keys a week is what the first service is asked for.
    expect((await createShare(everything(false))).host).toBe(FIRST);
  });

  it('refuses a setup too large for every service before uploading anything', async () => {
    const limits = SHARE_HOSTS.map((h) => h.maxCipherChars);
    try {
      SHARE_HOSTS.forEach((h) => (h.maxCipherChars = 200));
      const failed = await createShare(everything(false)).catch((e: unknown) => e);
      expect(failed).toBeInstanceOf(ShareError);
      expect((failed as ShareError).problem).toBe('too-large');
      expect(shareMessage(failed)).toContain('Untick something, or use Back up instead');
      expect(requests).toHaveLength(0);
      // Too large for the first only: the second gets it.
      SECOND.maxCipherChars = limits[1];
      expect((await createShare(everything(false))).host).toBe(SECOND);
    } finally {
      SHARE_HOSTS.forEach((h, i) => (h.maxCipherChars = limits[i]));
    }
  });

  it('stops sharing when asked: the code no longer works', async () => {
    const made = await createShare(everything(false));
    await stopSharing(made);
    expect(kept.size).toBe(0);
    expect(await problemOf(fetchShare(made.code))).toBe('gone');
    expect(await problemOf(stopSharing(made))).toBe('refused');
  });
});

describe('a code that does not work', () => {
  it('never asks anywhere but the two services, whatever the code is', async () => {
    for (let n = 0; n < 60; n++) {
      const id = Array.from(randomBytes(8), (b) => b.toString(16).padStart(2, '0')).join('');
      await fetchShare(formatShareCode({ host: n % 2 ? 'A' : 'B', id, key: randomBytes(16) })).catch(() => undefined);
    }
    expect(requests).toHaveLength(60);
    for (const r of requests) {
      expect(r.url).toMatch(/^https:\/\/(paste\.unredacted\.org|privatebin\.net)\/\?[0-9a-f]{16}$/);
      expect(r.method).toBe('GET');
      expect(r.body).toBeUndefined();
    }
  });

  it('is told apart from a mistyped one before anything is fetched', async () => {
    const made = await createShare(everything(false));
    const before = requests.length;
    const mistyped = made.code.slice(0, 9) + (made.code[9] === '7' ? '8' : '7') + made.code.slice(10);
    for (const bad of ['', 'hello', mistyped, made.code.slice(0, -3), `2${made.code.slice(1)}`]) {
      const failed = await fetchShare(bad).catch((e: unknown) => e);
      expect(shareMessage(failed), bad).not.toBe('Something went wrong. Nothing on this PC was changed.');
    }
    // A service this ROVE does not know: a newer ROVE made the code.
    const { id, key } = parseShareCode(made.code);
    expect(await problemOf(fetchShare(formatShareCode({ host: 'Z', id, key })))).toBe('newer');
    expect(requests).toHaveLength(before);
  });

  it('says so when the copy ran out or was deleted', async () => {
    const made = await createShare(everything(false));
    kept.clear();
    const failed = await fetchShare(made.code).catch((e: unknown) => e);
    expect((failed as ShareError).problem).toBe('gone');
    expect(shareMessage(failed)).toContain('nothing at paste.unredacted.org for this code any more');
  });

  it('says so when the service cannot be reached', async () => {
    const made = await createShare(everything(false));
    service.offline = true;
    expect(await problemOf(fetchShare(made.code))).toBe('network');
    expect(await problemOf(createShare(everything(false)))).toBe('network');
  });

  it('does not open a copy that was changed where it is kept', async () => {
    const made = await createShare(everything(false));
    const other = await seal((await makeShareText(everything(false))).text, randomBytes(32));
    for (const tamper of [
      (a: Record<string, unknown>) => ({ ...a, ct: (a.ct as string).replace(/^.{4}/, 'AAAA') }),
      // Someone else's perfectly good copy, put in its place.
      (a: Record<string, unknown>) => ({ ...a, adata: other.adata, ct: other.ct }),
      (a: Record<string, unknown>) => ({ ...a, adata: [[...(a.adata as unknown[][])[0].slice(0, 2), 1, 256, 128, 'aes', 'gcm', 'zlib'], 'plaintext', 0, 0] }),
      (a: Record<string, unknown>) => ({ status: 0, id: a.id }),
    ]) {
      service.tamper = tamper;
      expect(await problemOf(fetchShare(made.code))).toBe('damaged');
    }
  });

  it('does not read an answer that is too large, or one that is not from the service', async () => {
    const made = await createShare(everything(false));
    service.tamper = (a) => ({ ...a, ct: 'A'.repeat(MAX_ANSWER_CHARS) });
    expect(await problemOf(fetchShare(made.code))).toBe('too-large');
    service.tamper = null;
    service.answerFrom = 'https://elsewhere.example/?x';
    expect(await problemOf(fetchShare(made.code))).toBe('refused');
    service.answerFrom = null;
    service.tamper = () => '<html>Checking your browser…</html>';
    expect(await problemOf(fetchShare(made.code))).toBe('refused');
    service.tamper = null;
    expect(await problemOf(fetchShare(made.code))).toBeNull();
  });

  it('does not accept something that opens but is not a ROVE setup', async () => {
    const good = JSON.parse((await makeShareText(everything(true))).text);
    expect(await problemOf(fetchShare(await put(JSON.stringify(good))))).toBeNull();
    const part = JSON.parse((await makeShareText(HOME_ONLY)).text);
    expect(await problemOf(fetchShare(await put(JSON.stringify(part))))).toBeNull();
    const server = good.servers.servers[0];
    const bad: unknown[] = [
      { hello: 1 },
      'just text',
      { ...good, version: 2 },
      { ...good, profiles: { profiles: [] } },
      { ...good, profiles: { profiles: Array.from({ length: 7 }, (_, i) => ({ id: `p${i}`, name: 'N', color: '#fff', createdAt: 1 })) } },
      { ...good, profiles: { profiles: [{ id: '../../x', name: 'N', color: '#fff', createdAt: 1 }] } },
      { ...good, profiles: { profiles: [{ id: 'p1', name: '', color: '#fff', createdAt: 1 }] } },
      { ...good, profiles: { profiles: [{ id: 'p1', name: 'A', color: '#fff' }, { id: 'p1', name: 'B', color: '#fff' }] } },
      { ...good, addons: [{ url: 'file:///C:/Windows/win.ini', enabled: true, manifest: { id: 'x', name: 'X' }, addedAt: 1 }] },
      { ...good, addons: [{ url: 'javascript:alert(1)', enabled: true, manifest: { id: 'x', name: 'X' }, addedAt: 1 }] },
      { ...good, addons: [{ url: 'https://ok.example/manifest.json', enabled: true }] },
      { ...good, addons: ['https://ok.example/manifest.json'] },
      { ...good, perProfile: [] },
      // A media server is an address this PC would sign in to: a web address, of a kind ROVE knows.
      { ...good, servers: { servers: [{ ...server, url: 'file:///C:/Windows/win.ini' }] } },
      { ...good, servers: { servers: [{ ...server, id: '../x' }] } },
      { ...good, servers: { servers: [{ ...server, kind: 'ftp' }] } },
      { ...good, servers: { servers: [{ ...server, connections: [{ uri: 'file:///etc/passwd' }] }] } },
      { ...good, servers: { servers: [{ ...server, remoteUrl: 'file:///etc/passwd' }] } },
      { ...good, servers: [server] },
      // A part of a setup has to say which parts, and have something for one of them.
      { ...part, version: 2 },
      { ...part, parts: undefined },
      { ...part, parts: 'addons' },
      { ...part, parts: [] },
      { ...part, parts: ['servers'] },
      { ...part, parts: ['something a later ROVE shares'] },
      { ...part, addons: 'none' },
      { ...part, profiles: { profiles: Array.from({ length: 7 }, (_, i) => ({ id: `p${i}`, name: 'N', color: '#fff', createdAt: 1 })) } },
    ];
    for (const b of bad) expect(await problemOf(fetchShare(await put(typeof b === 'string' ? b : JSON.stringify(b)))), JSON.stringify(b).slice(0, 120)).toBe('not-a-setup');
    expect(store.get('doc:onboarded')).toBeUndefined();
  });

  it('takes from a part of a setup only the parts it names', async () => {
    const whole = JSON.parse((await makeShareText(everything(true))).text);
    // Everything is in the text, but it says it holds addons and collections: the rest is not used.
    const got = readSharedSetup(JSON.stringify({ ...whole, format: 'rove-share', parts: ['addons', 'collections', 'a part from a later ROVE'] }));
    expect(got.parts).toEqual(['addons', 'collections']);
    expect(got.keys).toBeUndefined();
    expect(got.servers).toBeUndefined();
    for (const entry of Object.values(got.perProfile)) expect(Object.keys(entry)).toEqual(expect.not.arrayContaining(['settings', 'home', 'tracker', 'pmdbKey']));
    for (const secret of SECRETS) expect(JSON.stringify(got), secret).not.toContain(secret);
    // The profiles are there as the owners of the collections, but are not offered as profiles.
    const plan = planShare(got, takeAll(got, 'replace'), await readThisPc());
    expect(plan.report.profiles).toBeUndefined();
    expect(plan.writes.map((w) => w.name)).toEqual(['addons', 'collections-p1']);
  });

  it('takes out what a code must not set on this PC', async () => {
    const sent = JSON.parse((await makeShareText(everything(true))).text);
    const hostile = {
      ...sent,
      sharedBy: `  ${'x'.repeat(200)}`,
      profiles: { profiles: [{ id: 'p1', name: 'Sam', color: '#fff', createdAt: 1, pin: 'PLANTED-PIN', image: 'https://tracker.example/pixel.png' }] },
      perProfile: {
        p1: { settings: { sources: { autoPlay: 'first', externalPlayer: 'C:\\Windows\\System32\\cmd.exe' } }, searches: ['planted'], tracks: { tt1: {} } },
        stranger: { settings: {} },
        '../../escape': { home: {} },
      },
    };
    for (const text of [JSON.stringify(hostile), JSON.stringify({ ...hostile, format: 'rove-share', parts: ['settings', 'profiles'] })]) {
      const clean = readSharedSetup(text);
      expect(clean.profiles.profiles).toEqual([{ id: 'p1', name: 'Sam', color: '#fff', createdAt: 1 }]);
      expect(Object.keys(clean.perProfile)).toEqual(['p1']);
      expect(clean.perProfile.p1).toEqual({ settings: { sources: { autoPlay: 'first' } } });
      expect(clean.sharedBy).toHaveLength(60);
      // Whichever way it is then used, no document is written for a profile it does not have, and no PIN, search or player.
      for (const mode of ['add', 'replace'] as const) {
        const written = JSON.stringify(planShare(clean, takeAll(clean, mode), await readThisPc()).writes);
        for (const planted of ['cmd.exe', 'tracker.example', 'PLANTED-PIN', 'planted', 'stranger', 'escape']) expect(written, planted).not.toContain(planted);
      }
    }
    // A photo that is a picture, not an address, stays.
    const photo = checkSharedBackup(readBackup(JSON.stringify(sent)));
    expect(photo.profiles.profiles[0].image).toBe('data:image/jpeg;base64,AAAA');
  });
});
