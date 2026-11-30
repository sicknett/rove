// Getting a playlist, a panel answer or a guide from its address into the worker, a piece at a
// time, so that neither the page nor the worker ever holds a large download whole.
//
// In the app the shell downloads the address to a file (un-gzipping it) and the page reads that
// file in ranges (shell/src/cache.rs). In a plain browser, for working on the interface, the
// page streams the address itself and un-gzips with the browser's own decompressor; only
// addresses that allow other sites to read them work there.

import { inShell } from '../bridge';
import { cacheFiles, NetworkError } from '../lib/native';

export interface PumpOptions {
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** Bytes arrived so far and the total the server announced (0 when it did not). */
  onProgress?: (received: number, total: number) => void;
  timeoutMs?: number;
}

export interface Pumped {
  status: number;
  headers: Record<string, string>;
  /** Bytes handed to the sink (after un-gzipping). */
  bytes: number;
}

/** Takes the pieces of a download, in order. Settles when a piece has been dealt with. */
export type Sink = (buf: ArrayBuffer) => Promise<void>;

/**
 * Called once the server has answered, before any of the body is read: gives the sink for it,
 * or null to leave the body alone (a guide that has not changed, an answer that is an error).
 */
export type Opener = (answer: { status: number; headers: Record<string, string> }) => Sink | null;

const RANGE = 4 * 1024 * 1024;

/**
 * A failure in words for the user, never with the address in it. Sentences made for the user
 * elsewhere (a refused sign-in, "not a playlist") pass through as they are; what the network
 * layer reports is put into plain words.
 */
export function failureText(e: unknown): string {
  if (e instanceof DOMException && e.name === 'AbortError') return 'Stopped.';
  const text = (e instanceof Error ? e.message : String(e)).replace(/https?:[^ ]+/g, 'the address');
  if (!(e instanceof NetworkError) && !(e instanceof TypeError)) return text;
  if (/timed? ?out/i.test(text)) return 'The server took too long to answer.';
  if (/too large/i.test(text)) return 'That download is larger than ROVE reads.';
  if (/cancelled/i.test(text)) return 'Stopped.';
  if (/not a web address|only http/i.test(text)) return 'Only http and https addresses can be used.';
  if (/too many redirects/i.test(text)) return 'The address keeps sending ROVE somewhere else.';
  if (/dns|resolve|not known|getaddrinfo|no such host/i.test(text)) return 'That address could not be found.';
  if (/other sites/i.test(text)) return 'Outside the app, only addresses that allow other sites to read them can be used.';
  return 'The server could not be reached.';
}

async function pumpShell(name: string, url: string, open: Opener, o: PumpOptions): Promise<Pumped> {
  let watching = !!o.onProgress;
  const watch = async () => {
    while (watching) {
      await new Promise((r) => setTimeout(r, 400));
      if (!watching) break;
      const p = await cacheFiles.progress(name).catch(() => null);
      if (p?.active && watching) o.onProgress!(p.received, p.total);
    }
  };
  const onAbort = () => void cacheFiles.remove(name);
  o.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    void watch();
    const answer = await cacheFiles.download(name, { url, headers: o.headers, timeoutMs: o.timeoutMs }, o.signal).finally(() => (watching = false));
    const ok = answer.status >= 200 && answer.status < 300;
    const sink = ok ? open({ status: answer.status, headers: answer.headers }) : null;
    let sent = 0;
    while (sink && sent < answer.size) {
      if (o.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const buf = await cacheFiles.range(name, sent, RANGE);
      if (!buf.byteLength) break;
      sent += buf.byteLength;
      await sink(buf);
    }
    return { status: answer.status, headers: answer.headers, bytes: sent };
  } finally {
    watching = false;
    o.signal?.removeEventListener('abort', onAbort);
    void cacheFiles.remove(name);
  }
}

/** Headers a browser will not let a page set. */
const FORBIDDEN = /^(user-agent|referer|host|origin|cookie|accept-encoding|connection)$/i;

async function pumpBrowser(url: string, open: Opener, o: PumpOptions): Promise<Pumped> {
  const headers = Object.fromEntries(Object.entries(o.headers ?? {}).filter(([k]) => !FORBIDDEN.test(k)));
  let res: Response;
  try {
    res = await fetch(url, { headers, signal: o.signal });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    throw new NetworkError('network: failed to fetch (outside the app, the address must allow other sites to read it)', '');
  }
  const out: Record<string, string> = {};
  res.headers.forEach((v, k) => (out[k] = v));
  const sink = res.ok && res.body ? open({ status: res.status, headers: out }) : null;
  if (!sink || !res.body) {
    void res.body?.cancel().catch(() => undefined);
    return { status: res.status, headers: out, bytes: 0 };
  }
  const total = Number(res.headers.get('content-length')) || 0;
  let received = 0;
  const reader = res.body.getReader();
  const first = await reader.read();
  const head = first.value;
  const gzip = !!head && head.length >= 2 && head[0] === 0x1f && head[1] === 0x8b;
  // The download again as one stream, starting with the piece that was looked at.
  let raw = new ReadableStream<Uint8Array>({
    start(controller) {
      if (head) {
        received += head.length;
        controller.enqueue(head);
      }
      if (first.done) controller.close();
    },
    async pull(controller) {
      const { value, done } = await reader.read();
      if (done) return controller.close();
      received += value.length;
      o.onProgress?.(received, total);
      controller.enqueue(value);
    },
    cancel: () => reader.cancel(),
  });
  if (gzip) raw = raw.pipeThrough(new DecompressionStream('gzip') as unknown as TransformStream<Uint8Array, Uint8Array>);
  // Small network pieces are gathered into megabytes, so the worker is not sent thousands of messages.
  const plain = raw.getReader();
  let parts: Uint8Array[] = [];
  let size = 0;
  let bytes = 0;
  const flush = async () => {
    if (!size) return;
    const joined = new Uint8Array(size);
    let at = 0;
    for (const p of parts) (joined.set(p, at), (at += p.length));
    parts = [];
    bytes += size;
    size = 0;
    await sink(joined.buffer);
  };
  for (;;) {
    const { value, done } = await plain.read();
    if (done) break;
    parts.push(value);
    size += value.length;
    if (size >= 1024 * 1024) await flush();
  }
  await flush();
  return { status: res.status, headers: out, bytes };
}

/**
 * Downloads `url` and hands it over in pieces, in order, waiting for each to be taken. `open` is
 * asked for the sink once the server has answered with a success; for any other answer nothing
 * is read. `name` is the working file in the app (letters, digits, `-`, `_`, `.`).
 */
export function pump(name: string, url: string, open: Opener, opts: PumpOptions = {}): Promise<Pumped> {
  if (!/^https?:\/\//i.test(url)) return Promise.reject(new NetworkError('only http(s) addresses', ''));
  return inShell ? pumpShell(name, url, open, opts) : pumpBrowser(url, open, opts);
}
