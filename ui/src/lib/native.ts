// Calls into ROVE's shell service (shell/src/api.rs). Outside the shell (vite dev in a browser)
// requests go straight out with fetch and documents live in localStorage, so the interface can
// still be worked on, minus anything CORS blocks.

import { inShell } from '../bridge';

export interface NativeResponse {
  status: number;
  url: string;
  headers: Record<string, string>;
  body: string;
}

export interface NativeRequest {
  url: string;
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}

export class NetworkError extends Error {
  constructor(message: string, readonly url: string) {
    super(message);
    this.name = 'NetworkError';
  }
}

export async function nativeFetch(req: NativeRequest, signal?: AbortSignal): Promise<NativeResponse> {
  if (!inShell) {
    const res = await fetch(req.url, { method: req.method ?? 'GET', headers: req.headers, body: req.body, signal });
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => (headers[k] = v));
    return { status: res.status, url: res.url, headers, body: await res.text() };
  }
  const res = await fetch('/__api/fetch', { method: 'POST', body: JSON.stringify(req), signal });
  const data = (await res.json()) as Partial<NativeResponse> & { error?: string };
  if (data.error) throw new NetworkError(data.error, req.url);
  return data as NativeResponse;
}

async function readDoc<T>(kind: 'store' | 'secret', name: string): Promise<T | null> {
  if (!inShell) {
    try {
      const raw = localStorage.getItem(`rove.${kind}.${name}`);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  }
  const res = await fetch(`/__api/${kind}/${encodeURIComponent(name)}`);
  if (res.status === 404) {
    unreadable.delete(`${kind}/${name}`);
    return null;
  }
  if (!res.ok) {
    unreadable.add(`${kind}/${name}`);
    throw new Error(`could not read ${name} (${res.status})`);
  }
  unreadable.delete(`${kind}/${name}`);
  return (await res.json()) as T;
}

/**
 * Documents that exist but could not be read (locked, disk error). Most stores treat a failed
 * read as "nothing saved yet" and start empty; saving that would replace the real file, so a
 * save to one of these waits until the file reads again.
 */
const unreadable = new Set<string>();

async function readableAgain(kind: 'store' | 'secret', name: string): Promise<boolean> {
  try {
    const res = await fetch(`/__api/${kind}/${encodeURIComponent(name)}`);
    if (res.ok || res.status === 404) unreadable.delete(`${kind}/${name}`);
  } catch {
    /* still unreachable */
  }
  return !unreadable.has(`${kind}/${name}`);
}

let frozen = false;

/** After a backup restore, until the page reloads: ignore every save. */
export function freezeWrites() {
  frozen = true;
}

async function writeDoc(kind: 'store' | 'secret', name: string, value: unknown): Promise<void> {
  if (frozen) return;
  const body = JSON.stringify(value);
  if (!inShell) {
    try {
      localStorage.setItem(`rove.${kind}.${name}`, body);
    } catch {
      /* storage full or blocked: lasts for this run only */
    }
    return;
  }
  if (unreadable.has(`${kind}/${name}`) && !(await readableAgain(kind, name))) {
    throw new Error(`not saving ${name}: the saved copy could not be read, and this would replace it`);
  }
  const res = await fetch(`/__api/${kind}/${encodeURIComponent(name)}`, { method: 'PUT', body });
  if (!res.ok) throw new Error(`could not save ${name} (${res.status})`);
}

async function deleteDoc(kind: 'store' | 'secret', name: string): Promise<void> {
  if (frozen) return;
  if (!inShell) {
    localStorage.removeItem(`rove.${kind}.${name}`);
    return;
  }
  await fetch(`/__api/${kind}/${encodeURIComponent(name)}`, { method: 'DELETE' });
}

export const docs = {
  read: <T>(name: string) => readDoc<T>('store', name),
  write: (name: string, value: unknown) => writeDoc('store', name, value),
  remove: (name: string) => deleteDoc('store', name),
};

/** Encrypted for this Windows user: addon links, API keys. */
export const secrets = {
  read: <T>(name: string) => readDoc<T>('secret', name),
  write: (name: string, value: unknown) => writeDoc('secret', name, value),
  remove: (name: string) => deleteDoc('secret', name),
};

// ---------- Large downloads and encrypted bytes (Live TV) ----------

export interface CacheAnswer {
  status: number;
  url: string;
  headers: Record<string, string>;
  /** Bytes in the file the shell kept (after un-gzipping). 0 when the answer was not a success. */
  size: number;
  gzip: boolean;
}

/**
 * The shell's file cache (shell/src/cache.rs), for addresses too large for `nativeFetch`: a
 * download goes to a file in the data folder, un-gzipped on the way, and is read back in ranges.
 * Only in the app; a plain browser has no such service (see live/source.ts for what it does there).
 */
export const cacheFiles = {
  async download(name: string, req: { url: string; headers?: Record<string, string>; timeoutMs?: number; maxBytes?: number }, signal?: AbortSignal): Promise<CacheAnswer> {
    const res = await fetch(`/__api/cache/${encodeURIComponent(name)}`, { method: 'POST', body: JSON.stringify(req), signal });
    const data = (await res.json()) as Partial<CacheAnswer> & { error?: string };
    // The address may carry a sign-in, so the error does not repeat it.
    if (data.error) throw new NetworkError(data.error, '');
    return data as CacheAnswer;
  },
  /** A range of a downloaded file. Shorter than asked for at its end, empty past it. */
  async range(name: string, offset: number, length: number): Promise<ArrayBuffer> {
    const res = await fetch(`/__api/cache/${encodeURIComponent(name)}?offset=${offset}&length=${length}`);
    if (!res.ok) throw new Error(`could not read the download (${res.status})`);
    return res.arrayBuffer();
  },
  async progress(name: string): Promise<{ active: boolean; received: number; total: number }> {
    const res = await fetch(`/__api/cache-progress/${encodeURIComponent(name)}`);
    return (await res.json()) as { active: boolean; received: number; total: number };
  },
  /** Stops a download under this name and removes its file. */
  async remove(name: string): Promise<void> {
    await fetch(`/__api/cache/${encodeURIComponent(name)}`, { method: 'DELETE' }).catch(() => undefined);
  },
};

/**
 * A secret document as bytes, for one too large to parse on the page's own thread (a provider's
 * channel list, which holds stream addresses with sign-ins in them). The bytes are JSON; the
 * shell encrypts them like any other secret. Only in the app.
 */
export const secretBytes = {
  async read(name: string): Promise<ArrayBuffer | null> {
    if (!inShell) return null;
    const res = await fetch(`/__api/secret/${encodeURIComponent(name)}`);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`could not read ${name} (${res.status})`);
    return res.arrayBuffer();
  },
  async write(name: string, json: ArrayBuffer): Promise<void> {
    if (frozen || !inShell) return;
    const res = await fetch(`/__api/secret/${encodeURIComponent(name)}`, { method: 'PUT', body: json });
    if (!res.ok) throw new Error(`could not save ${name} (${res.status})`);
  },
};

/**
 * Saves a document at most once per `delayMs`, always writing the latest value; `flush` writes
 * now (used before the app closes or a profile switches).
 */
export function debouncedWriter(write: (value: unknown) => Promise<void>, delayMs = 600) {
  let timer: number | undefined;
  let pending: { value: unknown } | null = null;
  let last: Promise<void> = Promise.resolve();
  const run = (): Promise<void> => {
    timer = undefined;
    if (!pending) return last;
    const { value } = pending;
    pending = null;
    last = write(value).catch((e) => console.error('save failed', e));
    return last;
  };
  return {
    save(value: unknown) {
      pending = { value };
      if (timer === undefined) timer = window.setTimeout(run, delayMs);
    },
    /** Writes anything pending now; resolves when it is on disk. */
    flush(): Promise<void> {
      if (timer !== undefined) window.clearTimeout(timer);
      return run();
    },
  };
}

