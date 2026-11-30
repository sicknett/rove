// Where the guide is kept: a few key-value stores with string keys, read by key or by the start
// of a key. In the app that is IndexedDB (in the web view's own folder under ROVE's data); the
// tests and a browser without IndexedDB use the in-memory one, which behaves the same.

export type StoreName = 'prog' | 'titles' | 'meta' | 'blob';
export const STORES: StoreName[] = ['prog', 'titles', 'meta', 'blob'];

export interface KV {
  get<T>(store: StoreName, key: string): Promise<T | undefined>;
  /** For each start of a key, the values under it in key order. One round trip for all of them. */
  getPrefixes<T>(store: StoreName, prefixes: string[]): Promise<T[][]>;
  putMany(store: StoreName, entries: [string, unknown][]): Promise<void>;
  delete(store: StoreName, key: string): Promise<void>;
  deletePrefix(store: StoreName, prefix: string): Promise<void>;
  /** Walks the values under a start of a key, in key order, until `each` answers false. */
  scanPrefix<T>(store: StoreName, prefix: string, each: (value: T, key: string) => boolean | void): Promise<void>;
  /** How many keys start with `prefix`. */
  countPrefix(store: StoreName, prefix: string): Promise<number>;
}

/** The last key that can start with `prefix`. */
const upper = (prefix: string) => `${prefix}￿`;

export class MemoryKV implements KV {
  private readonly stores = new Map<StoreName, Map<string, unknown>>();

  private store(name: StoreName) {
    let s = this.stores.get(name);
    if (!s) this.stores.set(name, (s = new Map()));
    return s;
  }

  private keys(name: StoreName, prefix: string): string[] {
    return [...this.store(name).keys()].filter((k) => k.startsWith(prefix)).sort();
  }

  async get<T>(store: StoreName, key: string) {
    const v = this.store(store).get(key);
    return v === undefined ? undefined : (structuredClone(v) as T);
  }

  async getPrefixes<T>(store: StoreName, prefixes: string[]) {
    const s = this.store(store);
    return prefixes.map((p) => this.keys(store, p).map((k) => structuredClone(s.get(k)) as T));
  }

  async putMany(store: StoreName, entries: [string, unknown][]) {
    const s = this.store(store);
    for (const [k, v] of entries) s.set(k, structuredClone(v));
  }

  async delete(store: StoreName, key: string) {
    this.store(store).delete(key);
  }

  async deletePrefix(store: StoreName, prefix: string) {
    const s = this.store(store);
    for (const k of this.keys(store, prefix)) s.delete(k);
  }

  async scanPrefix<T>(store: StoreName, prefix: string, each: (value: T, key: string) => boolean | void) {
    const s = this.store(store);
    for (const k of this.keys(store, prefix)) if (each(s.get(k) as T, k) === false) return;
  }

  async countPrefix(store: StoreName, prefix: string) {
    return this.keys(store, prefix).length;
  }
}

const DB_NAME = 'rove-live';
const DB_VERSION = 1;

function wait<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('storage failed'));
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('storage failed'));
    tx.onabort = () => reject(tx.error ?? new Error('storage was interrupted'));
  });
}

export class IdbKV implements KV {
  private db: Promise<IDBDatabase> | null = null;

  private open(): Promise<IDBDatabase> {
    if (!this.db) {
      this.db = new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          for (const name of STORES) if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name);
        };
        req.onsuccess = () => {
          // Another window upgrading the database must not be held up by this one.
          req.result.onversionchange = () => req.result.close();
          resolve(req.result);
        };
        req.onerror = () => reject(req.error ?? new Error('could not open storage'));
        req.onblocked = () => reject(new Error('storage is in use'));
      });
      this.db.catch(() => (this.db = null));
    }
    return this.db;
  }

  async get<T>(store: StoreName, key: string) {
    const db = await this.open();
    return (await wait(db.transaction(store).objectStore(store).get(key))) as T | undefined;
  }

  async getPrefixes<T>(store: StoreName, prefixes: string[]) {
    if (!prefixes.length) return [];
    const db = await this.open();
    const os = db.transaction(store).objectStore(store);
    return Promise.all(prefixes.map((p) => wait(os.getAll(IDBKeyRange.bound(p, upper(p)))) as Promise<T[]>));
  }

  async putMany(store: StoreName, entries: [string, unknown][]) {
    if (!entries.length) return;
    const db = await this.open();
    const tx = db.transaction(store, 'readwrite', { durability: 'relaxed' });
    const os = tx.objectStore(store);
    for (const [k, v] of entries) os.put(v, k);
    await done(tx);
  }

  async delete(store: StoreName, key: string) {
    const db = await this.open();
    const tx = db.transaction(store, 'readwrite', { durability: 'relaxed' });
    tx.objectStore(store).delete(key);
    await done(tx);
  }

  async deletePrefix(store: StoreName, prefix: string) {
    const db = await this.open();
    const tx = db.transaction(store, 'readwrite', { durability: 'relaxed' });
    tx.objectStore(store).delete(IDBKeyRange.bound(prefix, upper(prefix)));
    await done(tx);
  }

  async scanPrefix<T>(store: StoreName, prefix: string, each: (value: T, key: string) => boolean | void) {
    const db = await this.open();
    const os = db.transaction(store).objectStore(store);
    await new Promise<void>((resolve, reject) => {
      const req = os.openCursor(IDBKeyRange.bound(prefix, upper(prefix)));
      req.onerror = () => reject(req.error ?? new Error('storage failed'));
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor || each(cursor.value as T, String(cursor.key)) === false) return resolve();
        cursor.continue();
      };
    });
  }

  async countPrefix(store: StoreName, prefix: string) {
    const db = await this.open();
    return wait(db.transaction(store).objectStore(store).count(IDBKeyRange.bound(prefix, upper(prefix))));
  }
}

/** IndexedDB where there is one, memory otherwise (so a browser in private mode still works for the run). */
export function openKV(): KV {
  return typeof indexedDB !== 'undefined' ? new IdbKV() : new MemoryKV();
}
