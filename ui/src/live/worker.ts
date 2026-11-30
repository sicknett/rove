// The Live TV worker: the engine (engine.ts) behind a small message protocol. The page sends
// `{id, m, a}` and gets `{id, ok, r}` or `{id, ok: false, e}` back; channel lists arrive on their
// own as `{ev: 'channels', …}` in slices, so the page can show the first of them at once.
//
// The page fetches the bytes and hands them over (see source.ts): that works wherever the worker
// runs, including from a blob address where it has no way to reach the shell itself.

import { LiveEngine, type Job, type JobSpec } from './engine';
import { openKV } from './kv';
import type { Programme } from './types';

interface Scope {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((e: MessageEvent) => void) | null;
}
const scope = self as unknown as Scope;

const engine = new LiveEngine(openKV(), (m) => scope.postMessage(m));
const jobs = new Map<number, Job>();

type Call =
  | { m: 'open'; a: { job: number; spec: JobSpec } }
  | { m: 'chunk'; a: { job: number; buf: ArrayBuffer } }
  | { m: 'close'; a: { job: number } }
  | { m: 'abort'; a: { job: number } }
  | { m: 'xtreamChannels'; a: { pid: string; cats: string; streams: string } }
  | { m: 'setSources'; a: { pid: string; sources: string[]; perChannel?: string } }
  | { m: 'forget'; a: { pid: string } }
  | { m: 'programmes'; a: { pid: string; ids: string[]; from: number; to: number } }
  | { m: 'putChannel'; a: { src: string; ch: string; list: Programme[] } }
  | { m: 'search'; a: { pids: string[]; q: string; from: number; limit?: number } }
  | { m: 'guideInfo'; a: { src: string } }
  | { m: 'touchGuide'; a: { src: string } }
  | { m: 'clearGuide'; a: { target: string } }
  | { m: 'guideSize'; a: { pid: string } };

async function run(call: Call): Promise<{ r?: unknown; transfer?: Transferable[] }> {
  switch (call.m) {
    case 'open':
      jobs.get(call.a.job)?.abort();
      jobs.set(call.a.job, engine.open(call.a.spec));
      return {};
    case 'chunk': {
      const job = jobs.get(call.a.job);
      if (!job) throw new Error('that read was stopped');
      await job.push(new Uint8Array(call.a.buf));
      return {};
    }
    case 'close': {
      const job = jobs.get(call.a.job);
      jobs.delete(call.a.job);
      if (!job) throw new Error('that read was stopped');
      const r = (await job.close()) as { cache?: ArrayBuffer } | undefined;
      return { r, transfer: r?.cache ? [r.cache] : [] };
    }
    case 'abort':
      jobs.get(call.a.job)?.abort();
      jobs.delete(call.a.job);
      return {};
    case 'xtreamChannels': {
      const r = engine.xtreamChannels(call.a.pid, call.a.cats, call.a.streams);
      return { r, transfer: [r.cache] };
    }
    case 'setSources':
      engine.setSources(call.a.pid, call.a.sources, call.a.perChannel);
      return {};
    case 'forget':
      engine.forgetProvider(call.a.pid);
      return {};
    case 'programmes':
      return { r: await engine.programmes(call.a.pid, call.a.ids, call.a.from, call.a.to) };
    case 'putChannel':
      await engine.putChannel(call.a.src, call.a.ch, call.a.list);
      return {};
    case 'search':
      return { r: await engine.search(call.a.pids, call.a.q, call.a.from, call.a.limit) };
    case 'guideInfo':
      return { r: await engine.guideInfo(call.a.src) };
    case 'touchGuide':
      await engine.touchGuide(call.a.src);
      return {};
    case 'clearGuide':
      await engine.clearGuide(call.a.target);
      return {};
    case 'guideSize':
      return { r: await engine.guideSize(call.a.pid) };
  }
}

// The pieces of a read are taken one at a time, in the order sent: a piece of a guide must be
// read before the next. Questions (what is on, search) do not wait in that line: they are
// answered between the pieces, and while a piece is being written to storage.
let reads: Promise<void> = Promise.resolve();
const READ_STEPS = new Set(['open', 'chunk', 'close', 'abort', 'xtreamChannels']);

scope.onmessage = (e: MessageEvent) => {
  const { id, ...call } = e.data as Call & { id: number };
  const answer = async () => {
    try {
      const { r, transfer } = await run(call as Call);
      scope.postMessage({ id, ok: true, r }, transfer ?? []);
    } catch (err) {
      scope.postMessage({ id, ok: false, e: err instanceof Error ? err.message : String(err) });
    }
  };
  if (READ_STEPS.has(call.m)) reads = reads.then(answer);
  else void answer();
};
