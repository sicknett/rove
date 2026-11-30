// How the worker's engine holds up against a provider of realistic size. Skipped unless asked
// for, with a gzipped XMLTV guide (such as the one the mock provider builds):
//
//   NODE_OPTIONS=--expose-gc ROVE_LIVE_SCALE=<path to guide.xml.gz> npx vitest run src/live/scale.live.test.ts
//
// Storage is replaced by one that only counts what it is given, so what is measured is the
// engine's own memory while a guide of hundreds of megabytes passes through it.

import { describe, expect, it } from 'vitest';
import { LiveEngine, type ChannelsResult, type GuideResult } from './engine';
import { MemoryKV, type KV, type StoreName } from './kv';

/** Keeps the small records (guide summaries) and counts the rest. */
class CountingKV implements KV {
  private readonly meta = new MemoryKV();
  written = 0;
  records = 0;
  async get<T>(store: StoreName, key: string) {
    return this.meta.get<T>(store, key);
  }
  async getPrefixes<T>(): Promise<T[][]> {
    return [];
  }
  async putMany(store: StoreName, entries: [string, unknown][]) {
    if (store === 'meta') return this.meta.putMany(store, entries);
    this.records += entries.length;
    for (const [, v] of entries) this.written += JSON.stringify(v).length;
  }
  async delete() {}
  async deletePrefix() {}
  async scanPrefix() {}
  async countPrefix() {
    return 0;
  }
}

// Node's own pieces, without asking the project for Node's type declarations.
interface NodeBits {
  process: { env: Record<string, string | undefined>; memoryUsage(): { heapUsed: number } };
  gc?: () => void;
}
const node = globalThis as unknown as NodeBits;
const path = node.process?.env.ROVE_LIVE_SCALE;
const run = path ? describe : describe.skip;
const mb = (n: number) => Math.round(n / 1e6);

run('a provider of 20,000 channels and two days of guide', () => {
  it('reads the channel list quickly', async () => {
    const lines = ['#EXTM3U'];
    for (let i = 0; i < 20_000; i++) lines.push(`#EXTINF:-1 tvg-id="ch${i}.mock" tvg-logo="http://l.example/${i}.png" group-title="Group ${i % 200}",US: Channel ${i}`, `http://tv.example/live/u/p/${i}.ts`);
    const bytes = new TextEncoder().encode(lines.join('\n'));
    let slices = 0;
    const engine = new LiveEngine(new MemoryKV(), () => slices++);
    const t = performance.now();
    const job = engine.open({ kind: 'm3u', pid: 'p' });
    for (let i = 0; i < bytes.length; i += 4 << 20) await job.push(bytes.subarray(i, i + (4 << 20)));
    const r = (await job.close()) as ChannelsResult;
    const ms = Math.round(performance.now() - t);
    console.log(JSON.stringify({ playlistMB: +(bytes.length / 1e6).toFixed(1), channels: r.count, ms, slices, cacheMB: +(r.cache.byteLength / 1e6).toFixed(1) }));
    expect(r.count).toBe(20_000);
    expect(ms).toBeLessThan(3000);
  });

  it('reads a guide of hundreds of megabytes in bounded memory', async () => {
    const kv = new CountingKV();
    const now = Math.floor(Date.now() / 1000);
    const engine = new LiveEngine(kv, () => undefined);
    const fsName = 'node:fs';
    const zlibName = 'node:zlib';
    const { createReadStream } = await import(/* @vite-ignore */ fsName);
    const { createGunzip } = await import(/* @vite-ignore */ zlibName);
    node.gc?.();
    const base = node.process.memoryUsage().heapUsed;
    let peak = 0;
    let text = 0;
    let pushes = 0;
    const job = engine.open({ kind: 'xmltv', src: 'p:g', from: now - 6 * 3600, to: now + 48 * 3600 });
    const t = performance.now();
    const stream = createReadStream(path!).pipe(createGunzip({ chunkSize: 1 << 20 }));
    let pending: Uint8Array[] = [];
    let size = 0;
    const join = (parts: Uint8Array[], n: number) => {
      const out = new Uint8Array(n);
      let at = 0;
      for (const p of parts) (out.set(p, at), (at += p.length));
      return out;
    };
    for await (const chunk of stream as AsyncIterable<Uint8Array>) {
      pending.push(chunk);
      size += chunk.length;
      // The shell hands the page 4 MB ranges.
      if (size >= 4 << 20) {
        const piece = join(pending, size);
        pending = [];
        size = 0;
        text += piece.length;
        await job.push(piece);
        // What is really held, not garbage waiting to be collected (needs node --expose-gc).
        if (++pushes % 4 === 0) {
          node.gc?.();
          peak = Math.max(peak, node.process.memoryUsage().heapUsed - base);
        }
      }
    }
    if (size) await job.push(join(pending, size));
    const r = (await job.close()) as GuideResult;
    const ms = Math.round(performance.now() - t);
    console.log(JSON.stringify({ guideTextMB: mb(text), ms, mbPerSecond: Math.round(text / 1e6 / (ms / 1000)), channels: r.channels, programmes: r.programmes, kept: r.kept, storedMB: mb(kv.written), records: kv.records, peakHeapAboveStartMB: mb(peak) }));
    expect(r.channels).toBe(20_000);
    expect(r.kept).toBeGreaterThan(500_000);
    // Bounded: the engine's working set stays far below the size of the guide.
    expect(peak).toBeLessThan(text / 3);
  }, 300_000);
});
