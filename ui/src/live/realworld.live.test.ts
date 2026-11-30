// Real playlists from the wild, read the way Live TV reads them. Skipped unless asked for, as it
// downloads the free public lists of the iptv-org project:
//
//   ROVE_LIVE_REAL=1 npx vitest run src/live/realworld.live.test.ts
//
// It prints what it found (counts, encodings, odd entries) and checks that nothing a person would
// notice went wrong: every channel has a name and a web address, ids are unique, groups are read.

import { describe, expect, it } from 'vitest';
import { LiveEngine, type ChannelsResult } from './engine';
import { MemoryKV } from './kv';
import { matchName, stripPrefix } from './names';
import type { StoredChannel } from './types';

const LISTS = ['https://iptv-org.github.io/iptv/index.m3u', 'https://iptv-org.github.io/iptv/countries/uk.m3u', 'https://iptv-org.github.io/iptv/countries/fr.m3u', 'https://iptv-org.github.io/iptv/categories/news.m3u'];

const env = (globalThis as unknown as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const run = env.ROVE_LIVE_REAL === '1' ? describe : describe.skip;

run('public playlists', () => {
  for (const url of LISTS) {
    it(`reads ${url.replace('https://iptv-org.github.io/iptv/', '')}`, async () => {
      const res = await fetch(url);
      expect(res.status).toBe(200);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const got: StoredChannel[] = [];
      const engine = new LiveEngine(new MemoryKV(), (m) => got.push(...m.slice));
      const started = performance.now();
      const job = engine.open({ kind: 'm3u', pid: 'p', contentType: res.headers.get('content-type') ?? undefined });
      // Pieces of an awkward size, as the network gives them.
      for (let i = 0; i < bytes.length; i += 65_521) await job.push(bytes.subarray(i, i + 65_521));
      const result = (await job.close()) as ChannelsResult;
      const ms = Math.round(performance.now() - started);
      const lines = new TextDecoder().decode(bytes).split('\n');
      const extinf = lines.filter((l) => l.startsWith('#EXTINF')).length;
      const ids = new Set(got.map((c) => c.id));
      const groups = new Set(got.flatMap((c) => c.groups));
      const report = {
        bytes: bytes.length,
        ms,
        extinf,
        channels: result.count,
        other: result.other,
        encoding: result.encoding,
        guides: result.epgUrls.length,
        withTvgId: got.filter((c) => c.tvgId).length,
        withLogo: got.filter((c) => c.logo).length,
        withHeaders: got.filter((c) => c.userAgent || c.referrer || c.headers).length,
        groups: groups.size,
        stripped: got.filter((c) => stripPrefix(c.name) !== c.name).length,
        sample: got.slice(0, 3).map((c) => ({ name: c.name, groups: c.groups, tvgId: c.tvgId })),
      };
      console.log(url, JSON.stringify(report));
      expect(result.count).toBeGreaterThan(20);
      expect(result.count + result.other).toBeLessThanOrEqual(extinf);
      // Entries left out are ones without a web address (rtmp, udp and the like), never many.
      expect(result.count + result.other).toBeGreaterThan(extinf * 0.9);
      expect(ids.size).toBe(got.length);
      for (const c of got) {
        expect(c.name.trim().length, JSON.stringify(c)).toBeGreaterThan(0);
        expect(c.url, c.name).toMatch(/^https?:\/\//);
        expect(c.name).not.toMatch(/^#EXT|tvg-|group-title=/);
        expect(matchName(c.name).length, c.name).toBeGreaterThan(0);
      }
      expect(groups.size).toBeGreaterThan(1);
    }, 60_000);
  }
});
