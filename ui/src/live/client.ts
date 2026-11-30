// The page's side of the Live TV worker: calls with promises, and reads that are fed piece by
// piece. The worker is started the first time Live TV is used and then kept.

import LiveWorker from './worker?worker&inline';
import type { ChannelsResult, GuideMeta, GuideResult, JobSpec, ProgrammeAnswer, SearchHit } from './engine';
import type { Programme, StoredChannel } from './types';

export interface ChannelsEvent {
  ev: 'channels';
  pid: string;
  slice: StoredChannel[];
  total: number;
  done: boolean;
}

let worker: Worker | null = null;
let nextId = 1;
let nextJob = 1;
const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
const channelListeners = new Set<(e: ChannelsEvent) => void>();

function start(): Worker {
  if (worker) return worker;
  const w = new LiveWorker({ name: 'rove-live' });
  w.onmessage = (e: MessageEvent) => {
    const data = e.data as { id?: number; ok?: boolean; r?: unknown; e?: string } | ChannelsEvent;
    if ('ev' in data) {
      for (const l of [...channelListeners]) l(data);
      return;
    }
    const w8 = waiting.get(data.id ?? -1);
    if (!w8) return;
    waiting.delete(data.id!);
    if (data.ok) w8.resolve(data.r);
    else w8.reject(new Error(data.e ?? 'the worker failed'));
  };
  w.onerror = (e) => {
    // The worker itself broke: everything waiting on it fails, and the next call starts another.
    console.error('live worker failed', e.message);
    for (const w8 of waiting.values()) w8.reject(new Error('Live TV stopped working. Try again.'));
    waiting.clear();
    w.terminate();
    if (worker === w) worker = null;
  };
  worker = w;
  return w;
}

function call<T>(m: string, a: unknown, transfer: Transferable[] = []): Promise<T> {
  const w = start();
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
    w.postMessage({ id, m, a }, transfer);
  });
}

export interface ReadJob<T> {
  /** Hands the next piece over. Settles once the worker has read it, which paces the download. */
  push(buf: ArrayBuffer): Promise<void>;
  close(): Promise<T>;
  abort(): void;
}

type ResultOf<S extends JobSpec> = S extends { kind: 'm3u' } ? ChannelsResult : S extends { kind: 'xmltv' } ? GuideResult : S extends { kind: 'cache' } ? { count: number; other: number; epgUrls: string[] } : { ok: true };

export const liveWorker = {
  open<S extends JobSpec>(spec: S): ReadJob<ResultOf<S>> {
    const job = nextJob++;
    const opened = call<void>('open', { job, spec });
    return {
      push: async (buf) => {
        await opened;
        await call<void>('chunk', { job, buf }, [buf]);
      },
      close: async () => {
        await opened;
        return call<ResultOf<S>>('close', { job });
      },
      abort: () => void call<void>('abort', { job }).catch(() => undefined),
    };
  },
  xtreamChannels: (pid: string, cats: string, streams: string) => call<ChannelsResult>('xtreamChannels', { pid, cats, streams }),
  setSources: (pid: string, sources: string[], perChannel?: string) => call<void>('setSources', { pid, sources, perChannel }),
  forget: (pid: string) => call<void>('forget', { pid }),
  programmes: (pid: string, ids: string[], from: number, to: number) => call<Record<string, ProgrammeAnswer>>('programmes', { pid, ids, from, to }),
  putChannel: (src: string, ch: string, list: Programme[]) => call<void>('putChannel', { src, ch, list }),
  search: (pids: string[], q: string, from: number, limit?: number) => call<SearchHit[]>('search', { pids, q, from, limit }),
  guideInfo: (src: string) => call<Omit<GuideMeta, 'ids' | 'nameKeys' | 'nameIdx'> | null>('guideInfo', { src }),
  touchGuide: (src: string) => call<void>('touchGuide', { src }),
  clearGuide: (target: string) => call<void>('clearGuide', { target }),
  guideSize: (pid: string) => call<{ records: number; sources: number }>('guideSize', { pid }),
  /** Channel lists as the worker hands them over, in slices. */
  onChannels(fn: (e: ChannelsEvent) => void): () => void {
    channelListeners.add(fn);
    return () => {
      channelListeners.delete(fn);
    };
  },
};
