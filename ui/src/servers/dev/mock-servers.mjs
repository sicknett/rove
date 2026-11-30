// Stand-ins for a Jellyfin server, an Emby server, a Plex server, plex.tv and Emby Connect, for
// trying the media-server screens in a browser without accounts or servers of one's own. They
// answer in the documented shapes with made-up libraries; nothing here is a real service.
//
//   node src/servers/dev/mock-servers.mjs            (port 5398; `--big` for 5,000 films and 500 shows)
//
// In the page (a development build only), point the account services at it and reload:
//   localStorage.setItem('rove.dev.plexTv', 'http://localhost:5398/plextv/api/v2');
//   localStorage.setItem('rove.dev.plexClients', 'http://localhost:5398/plextv/api/v2');
//   localStorage.setItem('rove.dev.embyConnect', 'http://localhost:5398/connect/service');
//
// Addresses: each server answers under three host names, which stand for where it is reached from:
//   http://localhost:5398/<server>          local
//   http://remote.localhost:5398/<server>   remote
//   http://relay.localhost:5398/<server>    Plex's relay
// with <server> one of `jf` (Jellyfin), `emby` (Emby) and `pms` (Plex).
// Sign-ins: Jellyfin and Emby take user `demo` / password `demo` (and `kid` / `kid`);
// Emby Connect takes `demo@example.com` / `demo`; the Plex PIN is approved by itself after three
// reads.
//
// Faults, switched from the browser's address bar or with curl:
//   /control?down=jf-local,pms-remote     these addresses stop answering (the connection is cut)
//   /control?slow=jf-remote               these never answer (a timeout)
//   /control?refuse=jf                    this server refuses every sign-in (401)
//   /control?pin=expire | never | ok      the Plex PIN runs out, is never approved, or is approved
//   /control?reset                        everything answers again

import http from 'node:http';

const PORT = Number(process.env.PORT) || 5398;
const BIG = process.argv.includes('--big');
const FILMS = BIG ? 5000 : 240;
const SHOWS = BIG ? 500 : 36;

const faults = { down: new Set(), slow: new Set(), refuse: new Set(), pin: 'ok' };

// ---------- A made-up library ----------

const WORDS = ['Amber', 'Harbor', 'Signal', 'Lantern', 'Meridian', 'Quiet', 'Glass', 'Northern', 'Paper', 'Hollow', 'Copper', 'Winter', 'Static', 'Orchard', 'Velvet', 'Tidal'];
const NOUNS = ['Road', 'Hours', 'Garden', 'Engine', 'Letters', 'Coast', 'Rooms', 'Station', 'Fields', 'Archive', 'Summer', 'Machine', 'Year', 'Bridge', 'Choir', 'Atlas'];
const titleOf = (n) => `${WORDS[n % WORDS.length]} ${NOUNS[Math.floor(n / WORDS.length) % NOUNS.length]}${n >= 256 ? ` ${Math.floor(n / 256) + 1}` : ''}`;
const hex = (n) => (n * 2654435761 >>> 0).toString(16).padStart(8, '0').repeat(4);

/** The same films and shows on every server, so a title can be on two of them. */
const library = [];
for (let i = 0; i < FILMS; i++) library.push({ n: i, type: 'movie', name: titleOf(i), year: 1980 + (i % 45), imdb: `tt${String(1000000 + i)}`, tmdb: 100000 + i, tvdb: 300000 + i });
for (let i = 0; i < SHOWS; i++) library.push({ n: FILMS + i, type: 'series', name: `${titleOf(i + 7)} (series)`, year: 2000 + (i % 25), imdb: `tt${String(5000000 + i)}`, tmdb: 500000 + i, tvdb: 700000 + i });
// A few well-known ids, so the badge and "only my servers" have something to find in real rows.
const KNOWN = [
  ['movie', 'The Matrix', 1999, 'tt0133093', 603, 169],
  ['movie', 'Inception', 2010, 'tt1375666', 27205, 113],
  ['movie', 'Interstellar', 2014, 'tt0816692', 157336, 131079],
  ['movie', 'Dune', 2021, 'tt1160419', 438631, 131747],
  ['series', 'Breaking Bad', 2008, 'tt0903747', 1396, 81189],
  ['series', 'Severance', 2022, 'tt11280740', 95396, 371980],
  ['series', 'Game of Thrones', 2011, 'tt0944947', 1399, 121361],
];
KNOWN.forEach(([type, name, year, imdb, tmdb, tvdb], i) => library.unshift({ n: 900000 + i, type, name, year, imdb, tmdb, tvdb }));

const palette = ['#3d5a6c', '#6c4f3d', '#4f6c3d', '#5d3d6c', '#6c3d4a', '#3d6c66', '#6c663d', '#444a6c'];

function picture(res, text, wide) {
  const [w, h] = wide ? [640, 360] : [400, 600];
  const color = palette[[...text].reduce((a, c) => a + c.charCodeAt(0), 0) % palette.length];
  const safe = text.replace(/[<&>]/g, '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" fill="${color}"/><text x="50%" y="50%" fill="#fff" font-family="Segoe UI, sans-serif" font-size="${wide ? 34 : 30}" font-weight="600" text-anchor="middle">${safe}</text><text x="50%" y="${h - 24}" fill="#ffffffaa" font-family="Segoe UI, sans-serif" font-size="16" text-anchor="middle">server artwork</text></svg>`;
  res.writeHead(200, { ...CORS, 'Content-Type': 'image/svg+xml', 'Cache-Control': 'max-age=3600' });
  res.end(svg);
}

// ---------- Plumbing ----------

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS', 'Access-Control-Max-Age': '600' };

function json(res, status, body) {
  res.writeHead(status, { ...CORS, 'Content-Type': 'application/json' });
  res.end(body === undefined ? '' : JSON.stringify(body));
}

const readBody = (req) =>
  new Promise((resolve) => {
    let text = '';
    req.on('data', (c) => (text += c));
    req.on('end', () => {
      try {
        resolve(JSON.parse(text));
      } catch {
        resolve(Object.fromEntries(new URLSearchParams(text)));
      }
    });
  });

/** Where the request says it is coming from: the host name stands for the kind of address. */
const whereOf = (req) => ((req.headers.host ?? '').startsWith('remote.') ? 'remote' : (req.headers.host ?? '').startsWith('relay.') ? 'relay' : 'local');

// ---------- Jellyfin and Emby ----------

const USERS = { demo: { id: 'user-demo', pw: 'demo', token: 'token-demo' }, kid: { id: 'user-kid', pw: 'kid', token: 'token-kid' } };
const SERVERS = {
  jf: { name: 'Den', id: 'jellyfin-den-0001', product: 'Jellyfin Server', version: '10.10.3', emby: false },
  emby: { name: 'Attic', id: 'emby-attic-0001', product: 'Emby Server', version: '4.8.10.0', emby: true },
};
const LIBS = [
  { Id: 'lib-movies', Name: 'Movies', CollectionType: 'movies', Type: 'CollectionFolder', ImageTags: { Primary: 'libm' } },
  { Id: 'lib-shows', Name: 'Shows', CollectionType: 'tvshows', Type: 'CollectionFolder', ImageTags: { Primary: 'libs' } },
];
const BOXSETS = [
  { Id: 'box-1', Name: 'Amber Collection', Type: 'BoxSet', ChildCount: 6, ImageTags: { Primary: 'b1' } },
  { Id: 'box-2', Name: 'Sunday Films', Type: 'BoxSet', ChildCount: 9, ImageTags: { Primary: 'b2' } },
  { Id: 'pl-1', Name: 'Friday night', Type: 'Playlist', MediaType: 'Video', ChildCount: 4 },
];

const jfItem = (t, key) => ({
  Id: `${key}-${t.n}`,
  Name: t.name,
  ServerId: SERVERS[key].id,
  Type: t.type === 'movie' ? 'Movie' : 'Series',
  ProductionYear: t.year,
  CommunityRating: 6 + (t.n % 30) / 10,
  ProviderIds: { Imdb: t.imdb, Tmdb: String(t.tmdb), Tvdb: String(t.tvdb) },
  ImageTags: { Primary: hex(t.n + 1), Logo: hex(t.n + 2) },
  BackdropImageTags: [hex(t.n + 3)],
  UserData: { PlayedPercentage: t.n % 9 === 0 ? 40 : 0, Played: false },
});

function tokenOf(req) {
  const auth = req.headers['x-emby-token'] ?? /Token="([^"]+)"/.exec(req.headers.authorization ?? req.headers['x-emby-authorization'] ?? '')?.[1];
  return Object.values(USERS).find((u) => u.token === auth);
}

async function mediaServer(key, req, res, url) {
  const server = SERVERS[key];
  let path = url.pathname.slice(key.length + 1);
  if (server.emby) {
    if (!path.startsWith('/emby/')) return json(res, 404, {});
    path = path.slice(5);
  }
  const q = url.searchParams;
  if (path === '/System/Info/Public') return json(res, 200, { LocalAddress: `http://localhost:${PORT}/${key}`, ServerName: server.name, Version: server.version, ProductName: server.product, Id: server.id, StartupWizardCompleted: true });
  if (/\/Images\//.test(path)) {
    const id = path.split('/')[2];
    const item = library.find((t) => `${key}-${t.n}` === id);
    return picture(res, item?.name ?? LIBS.find((l) => l.Id === id)?.Name ?? BOXSETS.find((b) => b.Id === id)?.Name ?? server.name, /Backdrop/.test(path) || id.startsWith('lib-'));
  }
  if (path === '/QuickConnect/Enabled') return json(res, 200, false);
  if (path === '/Users/AuthenticateByName' && req.method === 'POST') {
    const body = await readBody(req);
    const user = USERS[String(body.Username ?? '').toLowerCase()];
    if (!user || user.pw !== body.Pw) return json(res, 401, {});
    return json(res, 200, { AccessToken: user.token, ServerId: server.id, User: { Id: user.id, Name: body.Username } });
  }
  if (path === '/Connect/Exchange') {
    // The key Emby Connect holds for this server, for the Connect user it was linked to.
    if (req.headers['x-emby-token'] !== 'connect-key-attic' || q.get('ConnectUserId') !== 'connect-user-1') return json(res, 401, {});
    return json(res, 200, { LocalUserId: USERS.demo.id, AccessToken: USERS.demo.token });
  }
  const user = tokenOf(req);
  if (!user || faults.refuse.has(key)) return json(res, 401, {});
  const mine = library.filter((t) => (user.id === 'user-kid' ? t.n % 3 === 0 : true));
  const page = (list) => {
    const start = Number(q.get('StartIndex')) || 0;
    const limit = Number(q.get('Limit')) || list.length;
    return { Items: list.slice(start, start + limit).map((t) => jfItem(t, key)), TotalRecordCount: list.length, StartIndex: start };
  };
  if (path === '/UserViews' || /^\/Users\/[^/]+\/Views$/.test(path)) return json(res, 200, { Items: LIBS });
  if (/\/Items\/Latest$/.test(path)) return json(res, 200, mine.slice(-24).reverse().map((t) => jfItem(t, key)));
  if (/\/(UserItems|Items)\/Resume$/.test(path)) return json(res, 200, { Items: mine.filter((t) => t.n % 9 === 0).slice(0, 12).map((t) => jfItem(t, key)) });
  if (/\/Items$/.test(path)) {
    const types = (q.get('IncludeItemTypes') ?? '').split(',');
    if (types.includes('BoxSet')) return json(res, 200, { Items: BOXSETS });
    const parent = q.get('ParentId');
    const term = (q.get('searchTerm') ?? '').toLowerCase();
    let list = mine;
    if (parent === 'lib-movies') list = mine.filter((t) => t.type === 'movie');
    else if (parent === 'lib-shows') list = mine.filter((t) => t.type === 'series');
    else if (parent?.startsWith('box-')) list = mine.filter((t) => t.type === 'movie').slice(parent === 'box-1' ? 0 : 20, parent === 'box-1' ? 6 : 29);
    if (term) list = mine.filter((t) => t.name.toLowerCase().includes(term));
    return json(res, 200, page(list));
  }
  if (/\/Playlists\/[^/]+\/Items$/.test(path)) return json(res, 200, page(mine.slice(40, 44)));
  const one = /\/Items\/([^/]+)$/.exec(path);
  if (one) {
    const t = library.find((x) => `${key}-${x.n}` === one[1]);
    if (!t) return json(res, 404, {});
    return json(res, 200, { ...jfItem(t, key), Overview: `${t.name}, as ${server.name} describes it.`, MediaSources: [{ Id: `ms-${t.n}`, Name: '1080p', Path: `/media/${t.name}.mkv`, Container: 'mkv', Size: 4.2 * 1024 ** 3, MediaStreams: [{ Type: 'Video', Codec: 'hevc', Width: 1920, Height: 1080 }, { Type: 'Audio', Codec: 'eac3', Channels: 6 }] }] });
  }
  if (/^\/Shows\/[^/]+\/Episodes$/.test(path)) return json(res, 200, { Items: [1, 2, 3].map((e) => ({ Id: `${path.split('/')[2]}-e${e}`, Name: `Episode ${e}`, Type: 'Episode', ParentIndexNumber: 1, IndexNumber: e })) });
  if (/^\/Sessions\/Playing/.test(path) || /PlayedItems/.test(path)) {
    console.log(`  ${server.name} was told: ${req.method} ${path}`);
    return json(res, 204);
  }
  return json(res, 404, {});
}

// ---------- Plex ----------

const PLEX = { name: 'Lounge', machine: 'plex-lounge-0001', token: 'plex-server-token', account: 'plex-account-token' };
const SECTIONS = [
  { key: '1', title: 'Films', type: 'movie' },
  { key: '2', title: 'TV', type: 'show' },
  { key: '3', title: 'Music', type: 'artist' },
];
const pxItem = (t) => ({
  ratingKey: String(t.n),
  key: `/library/metadata/${t.n}`,
  type: t.type === 'movie' ? 'movie' : 'show',
  title: t.name,
  year: t.year,
  summary: `${t.name}, as Lounge describes it.`,
  thumb: `/library/metadata/${t.n}/thumb/1700000000`,
  art: `/library/metadata/${t.n}/art/1700000000`,
  audienceRating: 6 + (t.n % 30) / 10,
  addedAt: 1700000000 + t.n,
  viewOffset: t.n % 11 === 0 ? 600000 : undefined,
  duration: 6000000,
  Guid: [{ id: `imdb://${t.imdb}` }, { id: `tmdb://${t.tmdb}` }, { id: `tvdb://${t.tvdb}` }],
});

function plexServer(req, res, url) {
  const path = url.pathname.slice('/pms'.length);
  if (path === '/identity') return json(res, 200, { MediaContainer: { size: 0, claimed: true, machineIdentifier: PLEX.machine, version: '1.41.3.9314' } });
  if (path.startsWith('/photo/')) {
    if (url.searchParams.get('X-Plex-Token') !== PLEX.token) return json(res, 401, {});
    const id = /metadata\/(\d+)/.exec(url.searchParams.get('url') ?? '')?.[1];
    return picture(res, library.find((t) => String(t.n) === id)?.name ?? PLEX.name, /\/art\//.test(url.searchParams.get('url') ?? ''));
  }
  if (req.headers['x-plex-token'] !== PLEX.token || faults.refuse.has('pms')) return json(res, 401, {});
  // The half of the made-up library with even numbers: some titles are on Plex and Jellyfin both.
  const mine = library.filter((t) => t.n % 2 === 0 || t.n >= 900000);
  const container = (list) => {
    const start = Number(req.headers['x-plex-container-start']) || 0;
    const size = Number(req.headers['x-plex-container-size']) || list.length;
    const slice = list.slice(start, start + size);
    return { MediaContainer: { size: slice.length, totalSize: list.length, offset: start, Metadata: slice.map(pxItem) } };
  };
  if (path === '/library/sections') return json(res, 200, { MediaContainer: { size: SECTIONS.length, Directory: SECTIONS } });
  const all = /^\/library\/sections\/(\d+)\/all$/.exec(path);
  if (all) {
    const list = mine.filter((t) => (all[1] === '1' ? t.type === 'movie' : t.type === 'series'));
    return json(res, 200, container(url.searchParams.get('sort') === 'addedAt:desc' ? [...list].reverse() : list));
  }
  if (/^\/library\/sections\/\d+\/collections$/.test(path)) return json(res, 200, { MediaContainer: { Metadata: path.includes('/1/') ? [{ ratingKey: 'c1', type: 'collection', subtype: 'movie', title: 'Harbor Collection', childCount: '5', thumb: '/library/collections/c1/composite/1' }] : [] } });
  if (/^\/library\/collections\/[^/]+\/(items|children)$/.test(path)) return json(res, 200, container(mine.filter((t) => t.type === 'movie').slice(0, 5)));
  if (path === '/playlists') return json(res, 200, { MediaContainer: { Metadata: [{ ratingKey: 'p1', type: 'playlist', playlistType: 'video', title: 'Rainy day', leafCount: 3, composite: '/playlists/p1/composite/1' }] } });
  if (/^\/playlists\/[^/]+\/items$/.test(path)) return json(res, 200, container(mine.slice(10, 13)));
  if (path === '/hubs/continueWatching') return json(res, 200, { MediaContainer: { Hub: [{ type: 'movie', Metadata: mine.filter((t) => t.n % 11 === 0).slice(0, 8).map(pxItem) }] } });
  if (path === '/hubs/search') {
    const term = (url.searchParams.get('query') ?? '').toLowerCase();
    const found = mine.filter((t) => t.name.toLowerCase().includes(term)).slice(0, 30);
    return json(res, 200, { MediaContainer: { Hub: [{ type: 'movie', Metadata: found.filter((t) => t.type === 'movie').map(pxItem) }, { type: 'show', Metadata: found.filter((t) => t.type === 'series').map(pxItem) }] } });
  }
  const one = /^\/library\/metadata\/(\d+)$/.exec(path);
  if (one) {
    const t = library.find((x) => String(x.n) === one[1]);
    if (!t) return json(res, 404, {});
    return json(res, 200, { MediaContainer: { Metadata: [{ ...pxItem(t), Media: [{ id: 1, width: 3840, height: 2160, videoCodec: 'hevc', audioCodec: 'truehd', videoDynamicRange: 'HDR10', Part: [{ key: `/library/parts/${t.n}/file.mkv`, file: `/media/${t.name}.mkv`, size: 38 * 1024 ** 3 }] }] }] } });
  }
  if (/allLeaves$/.test(path)) return json(res, 200, { MediaContainer: { Metadata: [1, 2, 3].map((e) => ({ ratingKey: `${path.split('/')[3]}0${e}`, type: 'episode', title: `Episode ${e}`, parentIndex: 1, index: e })) } });
  if (path === '/:/timeline' || /^\/:\/(un)?scrobble$/.test(path)) {
    console.log(`  Lounge was told: ${path}${url.search}`);
    return json(res, 200, '');
  }
  return json(res, 404, {});
}

// ---------- plex.tv ----------

const pins = new Map();
let nextPin = 564964751;

function plexTv(req, res, url) {
  const path = url.pathname.slice('/plextv/api/v2'.length);
  if (!req.headers['x-plex-client-identifier']) return json(res, 400, { errors: [{ code: 1000, message: 'X-Plex-Client-Identifier is missing' }] });
  if (path === '/pins' && req.method === 'POST') {
    if (!req.headers['x-plex-product']) return json(res, 400, { errors: [{ code: 1000, message: 'X-Plex-Product is missing' }] });
    const pin = { id: nextPin++, code: Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 12), product: req.headers['x-plex-product'], trusted: false, clientIdentifier: req.headers['x-plex-client-identifier'], expiresIn: faults.pin === 'expire' ? 4 : 1800, createdAt: new Date().toISOString(), authToken: null, reads: 0, made: Date.now() };
    pins.set(String(pin.id), pin);
    const { reads: _reads, made: _made, ...answer } = pin;
    return json(res, 201, answer);
  }
  const read = /^\/pins\/(\d+)$/.exec(path);
  if (read) {
    const pin = pins.get(read[1]);
    if (!pin || Date.now() - pin.made > pin.expiresIn * 1000) return json(res, 404, { errors: [{ code: 1020, message: 'Code not found or expired' }] });
    pin.reads++;
    if (faults.pin === 'ok' && pin.reads >= 3) pin.authToken = PLEX.account;
    const { reads: _reads, made: _made, ...answer } = pin;
    return json(res, 200, answer);
  }
  if (req.headers['x-plex-token'] !== PLEX.account) return json(res, 401, { errors: [{ code: 1001, message: 'User could not be authenticated' }] });
  if (path === '/user') return json(res, 200, { id: 4711, uuid: 'made-up-uuid', username: 'demo', title: 'demo', friendlyName: 'Demo', email: 'demo@example.com' });
  if (path === '/resources') {
    const at = (host) => `http://${host}:${PORT}/pms`;
    return json(res, 200, [
      {
        name: PLEX.name,
        product: 'Plex Media Server',
        clientIdentifier: PLEX.machine,
        provides: 'server',
        owned: true,
        accessToken: PLEX.token,
        connections: [
          { protocol: 'http', address: '127.0.0.1', port: PORT, uri: at('remote.localhost'), local: false, relay: false, IPv6: false },
          { protocol: 'http', address: '127.0.0.1', port: PORT, uri: at('relay.localhost'), local: false, relay: true, IPv6: false },
          { protocol: 'http', address: '127.0.0.1', port: PORT, uri: at('localhost'), local: true, relay: false, IPv6: false },
        ],
      },
      { name: 'A friend’s server', product: 'Plex Media Server', clientIdentifier: 'plex-friend-0002', provides: 'server', owned: false, sourceTitle: 'sam', accessToken: 'plex-friend-token', connections: [{ protocol: 'http', uri: `http://friend.invalid:32400`, local: false, relay: false }] },
      { name: 'Living room TV', product: 'Plex for LG', clientIdentifier: 'tv-1', provides: 'client,player', owned: true, connections: [] },
    ]);
  }
  return json(res, 404, {});
}

// ---------- Emby Connect ----------

async function embyConnect(req, res, url) {
  const path = url.pathname.slice('/connect/service'.length);
  if (!req.headers['x-application']) return json(res, 400, { Message: 'X-Application is missing' });
  if (path === '/user/authenticate' && req.method === 'POST') {
    const body = await readBody(req);
    if (body.nameOrEmail !== 'demo@example.com' || body.rawpw !== 'demo') return json(res, 401, { Message: 'Invalid username or password.' });
    return json(res, 200, { AccessToken: 'connect-token', User: { Id: 'connect-user-1', Name: 'demo', DisplayName: 'Demo', Email: 'demo@example.com', IsActive: 'true' } });
  }
  if (path === '/servers') {
    if (req.headers['x-connect-usertoken'] !== 'connect-token' || url.searchParams.get('userId') !== 'connect-user-1') return json(res, 401, {});
    return json(res, 200, [{ Id: '9001', Url: `http://remote.localhost:${PORT}/emby`, Name: SERVERS.emby.name, SystemId: SERVERS.emby.id, AccessKey: 'connect-key-attic', LocalAddress: `http://localhost:${PORT}/emby`, UserType: 'Linked' }]);
  }
  return json(res, 404, {});
}

// ---------- The one listener ----------

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (req.method === 'OPTIONS') {
      res.writeHead(204, CORS);
      return res.end();
    }
    if (url.pathname === '/control') {
      const q = url.searchParams;
      if (q.has('reset')) {
        faults.down.clear();
        faults.slow.clear();
        faults.refuse.clear();
        faults.pin = 'ok';
      }
      for (const kind of ['down', 'slow', 'refuse']) if (q.has(kind)) faults[kind] = new Set(q.get(kind).split(',').filter(Boolean));
      if (q.has('pin')) faults.pin = q.get('pin');
      return json(res, 200, { down: [...faults.down], slow: [...faults.slow], refuse: [...faults.refuse], pin: faults.pin });
    }
    const key = url.pathname.split('/')[1];
    const address = `${key}-${whereOf(req)}`;
    if (faults.down.has(address)) return req.socket.destroy();
    if (faults.slow.has(address)) return;
    try {
      if (key === 'jf' || key === 'emby') return await mediaServer(key, req, res, url);
      if (key === 'pms') return plexServer(req, res, url);
      if (url.pathname.startsWith('/plextv/api/v2')) return plexTv(req, res, url);
      if (url.pathname.startsWith('/connect/service')) return await embyConnect(req, res, url);
      return json(res, 404, {});
    } catch (e) {
      console.error(e);
      return json(res, 500, {});
    }
  })
  .listen(PORT, () => console.log(`media server stand-ins on http://localhost:${PORT} (${FILMS} films, ${SHOWS} shows)`));
