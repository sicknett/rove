// Reading a provider's channels and guide: from what was kept last time (so Live TV opens at
// once), and from the provider again when that is old or when asked. Nothing here runs by
// itself: the Live TV screen and its settings page call it while they are in front.

import { inShell } from '../bridge';
import { nativeFetch, secretBytes, secrets } from '../lib/native';
import { liveWorker, type ReadJob } from './client';
import type { ChannelsResult } from './engine';
import { forgetGuide } from './guide';
import { IdbKV, MemoryKV, type KV } from './kv';
import { shortHash } from './m3u';
import { forgetProvider as forgetInOrg, useOrg } from './org';
import { providerById, secretOf, useProviders } from './providers';
import { failureText, pump, type PumpOptions } from './source';
import { acceptChannels, dropProvider, providerData, setBusy } from './state';
import type { Provider, ProviderSecret } from './types';
import { apiUrl, outputFor, readAccount, xmltvUrl, XtreamError, type XtreamLogin } from './xtream';

/** How far back and ahead of now the guide is kept, in hours. Further back for providers with catch-up. */
export const GUIDE_BACK_HOURS = 6;
export const GUIDE_BACK_CATCHUP_HOURS = 48;
export const GUIDE_AHEAD_HOURS = 48;

const cacheName = (pid: string) => `live-ch-${pid}`;
/** A working file name in the shell's download folder. */
const workName = (pid: string, what: string) => `live-${pid}-${what}`.replace(/[^A-Za-z0-9._-]/g, '');

/** Outside the app the kept channel lists go to the browser's own storage. */
let browserKV: KV | null = null;
const blobs = () => (browserKV ??= typeof indexedDB !== 'undefined' ? new IdbKV() : new MemoryKV());

async function readCache(pid: string): Promise<ArrayBuffer | null> {
  if (inShell) return secretBytes.read(cacheName(pid));
  return (await blobs().get<ArrayBuffer>('blob', cacheName(pid))) ?? null;
}

async function writeCache(pid: string, bytes: ArrayBuffer): Promise<void> {
  if (inShell) return secretBytes.write(cacheName(pid), bytes);
  await blobs().putMany('blob', [[cacheName(pid), bytes]]);
}

async function removeCache(pid: string): Promise<void> {
  if (inShell) return secrets.remove(cacheName(pid));
  await blobs().delete('blob', cacheName(pid));
}

export const loginOf = (s: ProviderSecret): XtreamLogin | null => (s.server && s.username && s.password ? { server: s.server, username: s.username, password: s.password } : null);

/** The headers sent to a provider that wants a certain player's name. */
export const requestHeaders = (p: Pick<Provider, 'userAgent'>): Record<string, string> | undefined => (p.userAgent ? { 'User-Agent': p.userAgent } : undefined);

/** The guide sources of a provider: the id each address is kept under. */
export function guideSources(p: Provider, s: ProviderSecret): { src: string; url: string }[] {
  if (p.kind === 'xtream') {
    const login = loginOf(s);
    return p.fullGuide && login ? [{ src: `${p.id}:xmltv`, url: xmltvUrl(login) }] : [];
  }
  const typed = (s.epgUrls ?? []).filter((u) => /^https?:\/\//i.test(u));
  const urls = typed.length ? typed.slice(0, 2) : (s.listedEpgUrls ?? []).slice(0, 3);
  return urls.map((url) => ({ src: `${p.id}:${shortHash(url)}`, url }));
}

/** Where a provider's channel-by-channel guide answers are kept (Xtream). */
export const perChannelSource = (p: Pick<Provider, 'id' | 'kind'>) => (p.kind === 'xtream' ? `${p.id}:x` : undefined);

/** Tells the worker where a provider's guide is kept. */
async function declareSources(p: Provider, s: ProviderSecret) {
  await liveWorker.setSources(p.id, guideSources(p, s).map((g) => g.src), perChannelSource(p));
}

let listening = false;

/** Loads the providers and this profile's lists, and starts taking channel lists from the worker. */
export async function startLive(): Promise<void> {
  await Promise.all([useProviders.getState().load(), useOrg.getState().load()]);
  if (!listening) {
    listening = true;
    liveWorker.onChannels(acceptChannels);
  }
}

const loads = new Map<string, Promise<boolean>>();

/** Shows a provider's channels from what was kept last time. False when nothing was kept. */
export function loadKept(pid: string): Promise<boolean> {
  const running = loads.get(pid);
  if (running) return running;
  const run = (async () => {
    const p = providerById(pid);
    if (!p) return false;
    await declareSources(p, secretOf(pid));
    if (providerData(pid)?.complete) return true;
    const bytes = await readCache(pid).catch(() => null);
    if (!bytes || !bytes.byteLength) return false;
    const job = liveWorker.open({ kind: 'cache', pid });
    try {
      await job.push(bytes);
      await job.close();
      return true;
    } catch (e) {
      console.error('the kept channel list could not be read', e);
      return false;
    }
  })().finally(() => loads.delete(pid));
  loads.set(pid, run);
  return run;
}

const megabytes = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(bytes >= 100 * 1024 * 1024 ? 0 : 1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

const statusError = (status: number, what = 'The server') =>
  status === 401 || status === 403 ? `${what} refused the sign-in. It may be wrong or have run out.` : status === 404 ? `${what} has nothing at that address.` : `${what} answered with an error (${status}).`;

/** Checks an Xtream sign-in and answers the account. Throws a sentence for the user when it is not accepted. */
export async function signInXtream(login: XtreamLogin, userAgent?: string, signal?: AbortSignal) {
  const res = await nativeFetch({ url: apiUrl(login), headers: requestHeaders({ userAgent }), timeoutMs: 25_000 }, signal);
  if (res.status === 401 || res.status === 403) throw new XtreamError('The server did not accept that username and password.');
  if (res.status < 200 || res.status >= 300) throw new XtreamError(statusError(res.status));
  let json: unknown;
  try {
    json = JSON.parse(res.body);
  } catch {
    throw new XtreamError('That server did not answer like an Xtream panel. Check the address.');
  }
  return readAccount(json);
}

async function readXtreamChannels(p: Provider, login: XtreamLogin, opts: PumpOptions): Promise<ChannelsResult> {
  const headers = requestHeaders(p);
  const account = await signInXtream(login, p.userAgent, opts.signal);
  useProviders.getState().update(p.id, { account, output: outputFor(account, p.output) });
  for (const [what, action] of [['cats', 'get_live_categories'], ['streams', 'get_live_streams']] as const) {
    const held: { job?: ReadJob<{ ok: true }> } = {};
    try {
      const got = await pump(
        workName(p.id, what),
        apiUrl(login, action),
        () => {
          const job = liveWorker.open({ kind: 'json', name: `${p.id}:${what}` });
          held.job = job;
          return (buf) => job.push(buf);
        },
        { ...opts, headers, timeoutMs: 120_000 },
      );
      if (got.status < 200 || got.status >= 300 || !held.job) throw new XtreamError(statusError(got.status));
      await held.job.close();
    } catch (e) {
      // What the worker had gathered of a read that failed is let go.
      held.job?.abort();
      throw e;
    }
  }
  return liveWorker.xtreamChannels(p.id, `${p.id}:cats`, `${p.id}:streams`);
}

async function readPlaylist(p: Provider, url: string, opts: PumpOptions): Promise<ChannelsResult> {
  const held: { job?: ReadJob<ChannelsResult> } = {};
  try {
    const got = await pump(
      workName(p.id, 'm3u'),
      url,
      (answer) => {
        const job = liveWorker.open({ kind: 'm3u', pid: p.id, contentType: answer.headers['content-type'] });
        held.job = job;
        return (buf) => job.push(buf);
      },
      { ...opts, headers: requestHeaders(p), timeoutMs: 5 * 60_000 },
    );
    if (got.status < 200 || got.status >= 300 || !held.job) throw new Error(statusError(got.status));
    return await held.job.close();
  } catch (e) {
    held.job?.abort();
    throw e;
  }
}

const refreshing = new Map<string, Promise<void>>();
const aborts = new Map<string, AbortController>();

/**
 * Reads a provider's channels from the provider. One read per provider at a time: asking again
 * while one runs waits for that one. Rejects with a sentence for the user when it fails.
 */
export function refreshChannels(pid: string): Promise<void> {
  const running = refreshing.get(pid);
  if (running) return running;
  const run = (async () => {
    const p = providerById(pid);
    const s = secretOf(pid);
    if (!p) throw new Error('That provider was removed.');
    const abort = new AbortController();
    aborts.set(pid, abort);
    setBusy(pid, 'Reading channels…');
    const opts: PumpOptions = { signal: abort.signal, onProgress: (received) => setBusy(pid, `Reading channels… ${megabytes(received)}`) };
    try {
      let result: ChannelsResult;
      if (p.kind === 'xtream') {
        const login = loginOf(s);
        if (!login) throw new Error('This provider has no sign-in saved. Edit it and sign in again.');
        result = await readXtreamChannels(p, login, opts);
      } else {
        if (!s.url) throw new Error('This provider has no playlist address saved. Edit it and add one.');
        result = await readPlaylist(p, s.url, opts);
        const now = secretOf(pid);
        if (JSON.stringify(now.listedEpgUrls ?? []) !== JSON.stringify(result.epgUrls)) useProviders.getState().update(pid, {}, { ...now, listedEpgUrls: result.epgUrls });
      }
      await writeCache(pid, result.cache).catch((e) => console.error('the channel list could not be kept', e));
      useProviders.getState().update(pid, { channelsAt: Date.now(), channelCount: result.count, otherCount: result.other, channelsError: undefined, listedGuides: p.kind === 'm3u' ? result.epgUrls.length : undefined });
      const after = providerById(pid);
      if (after) await declareSources(after, secretOf(pid));
    } catch (e) {
      const text = failureText(e);
      if (providerById(pid) && !abort.signal.aborted) useProviders.getState().update(pid, { channelsError: text });
      throw new Error(text);
    } finally {
      aborts.delete(pid);
      setBusy(pid, null);
    }
  })().finally(() => refreshing.delete(pid));
  refreshing.set(pid, run);
  return run;
}

const guides = new Map<string, Promise<void>>();

/**
 * Reads a provider's guide addresses again. Unless `force`, a server is first asked whether its
 * guide changed since the last read, and an unchanged one is left as it is.
 */
export function refreshGuide(pid: string, force = false): Promise<void> {
  const running = guides.get(pid);
  if (running) return running;
  const run = (async () => {
    const p = providerById(pid);
    if (!p) throw new Error('That provider was removed.');
    const s = secretOf(pid);
    const sources = guideSources(p, s);
    await declareSources(p, s);
    // Guides of addresses that are no longer this provider's are dropped.
    const wanted = new Set(sources.map((g) => g.src));
    for (const old of p.guideSources ?? []) if (!wanted.has(old)) await liveWorker.clearGuide(old).catch(() => undefined);
    if (!sources.length) {
      useProviders.getState().update(pid, { guideAt: Date.now(), guideError: undefined, guideSources: [] });
      return;
    }
    const abort = new AbortController();
    aborts.set(`${pid}/guide`, abort);
    const now = Math.floor(Date.now() / 1000);
    const hasCatchup = !!providerData(pid)?.list.some((c) => c.catchup);
    const from = now - (hasCatchup ? GUIDE_BACK_CATCHUP_HOURS : GUIDE_BACK_HOURS) * 3600;
    const to = now + GUIDE_AHEAD_HOURS * 3600;
    const errors: string[] = [];
    try {
      for (let i = 0; i < sources.length; i++) {
        const { src, url } = sources[i];
        const label = sources.length > 1 ? `Reading guide ${i + 1} of ${sources.length}…` : 'Reading the guide…';
        setBusy(pid, label);
        const info = force ? null : await liveWorker.guideInfo(src).catch(() => null);
        const headers: Record<string, string> = { ...requestHeaders(p) };
        // Only when the kept guide still reaches well past now: an unchanged old guide is no use.
        if (info && info.to > now + 6 * 3600) {
          if (info.etag) headers['If-None-Match'] = info.etag;
          else if (info.lastModified) headers['If-Modified-Since'] = info.lastModified;
        }
        const held: { job?: ReadJob<unknown> } = {};
        try {
          const got = await pump(
            workName(pid, `guide${i}`),
            url,
            (answer) => {
              const job = liveWorker.open({ kind: 'xmltv', src, from, to, contentType: answer.headers['content-type'], etag: answer.headers['etag'], lastModified: answer.headers['last-modified'] });
              held.job = job;
              return (buf) => job.push(buf);
            },
            { signal: abort.signal, headers, timeoutMs: 20 * 60_000, onProgress: (received) => setBusy(pid, `${label} ${megabytes(received)}`) },
          );
          if (got.status === 304) await liveWorker.touchGuide(src);
          else if (got.status < 200 || got.status >= 300 || !held.job) throw new Error(statusError(got.status, 'The guide’s server'));
          else {
            setBusy(pid, 'Sorting the guide…');
            await held.job.close();
          }
        } catch (e) {
          held.job?.abort();
          if (abort.signal.aborted) throw e;
          errors.push(failureText(e));
        }
      }
      forgetGuide(pid);
      if (providerById(pid)) {
        useProviders.getState().update(pid, { guideAt: Date.now(), guideError: errors.length ? errors.join(' ') : undefined, guideSources: sources.map((g) => g.src) });
      }
      if (errors.length === sources.length) throw new Error(errors[0]);
    } catch (e) {
      throw new Error(failureText(e));
    } finally {
      aborts.delete(`${pid}/guide`);
      setBusy(pid, null);
    }
  })().finally(() => guides.delete(pid));
  guides.set(pid, run);
  return run;
}

/** Stops whatever is being read for a provider. */
export function stopReading(pid: string) {
  aborts.get(pid)?.abort();
  aborts.get(`${pid}/guide`)?.abort();
}

export const isReading = (pid: string) => refreshing.has(pid) || guides.has(pid);

/**
 * Which providers are due a read of their channels or guide. `hours` of 0 means never by itself.
 * `hasGuide` says whether a provider has a guide that is read by address at all.
 */
export function due(providers: Provider[], now: number, channelHours: number, guideHours: number, hasGuide: (p: Provider) => boolean): { channels: string[]; guide: string[] } {
  const out = { channels: [] as string[], guide: [] as string[] };
  for (const p of providers) {
    if (!p.enabled) continue;
    // A provider that has never been read is always due.
    if (!p.channelsAt || (channelHours > 0 && now - p.channelsAt >= channelHours * 3600_000)) out.channels.push(p.id);
    if (hasGuide(p) && (!p.guideAt || (guideHours > 0 && now - p.guideAt >= guideHours * 3600_000))) out.guide.push(p.id);
  }
  return out;
}

/** Whether a provider has a guide that is read by address (a playlist's, or a panel's whole guide when chosen). */
export const hasGuideAddress = (p: Provider) => guideSources(p, secretOf(p.id)).length > 0;

let dueRun: Promise<void> | null = null;
const failedAt = new Map<string, number>();
const RETRY_AFTER_FAILURE_MS = 20 * 60_000;

/**
 * Reads again whatever is due by the schedule (Settings → Live TV): every due channel list first,
 * one provider after another, then every due guide (a playlist's guide can be named by the list
 * just read). A failure is kept on its provider and shown there; it does not stop the others.
 * Called by the Live TV screen while it is in front, never on a timer of its own.
 */
export function refreshDue(channelHours: number, guideHours: number): Promise<void> {
  if (dueRun) return dueRun;
  // A provider whose read failed lately is not asked again each time the screen comes back.
  const rested = (what: string) => (pid: string) => Date.now() - (failedAt.get(`${pid}/${what}`) ?? 0) > RETRY_AFTER_FAILURE_MS;
  const attempt = async (what: 'channels' | 'guide', pid: string, run: () => Promise<void>) => {
    try {
      await run();
      failedAt.delete(`${pid}/${what}`);
    } catch {
      failedAt.set(`${pid}/${what}`, Date.now());
    }
  };
  dueRun = (async () => {
    const first = due(useProviders.getState().providers, Date.now(), channelHours, guideHours, hasGuideAddress);
    for (const pid of first.channels.filter(rested('channels'))) await attempt('channels', pid, () => refreshChannels(pid));
    const then = due(useProviders.getState().providers, Date.now(), channelHours, guideHours, hasGuideAddress);
    for (const pid of then.guide.filter(rested('guide'))) await attempt('guide', pid, () => refreshGuide(pid));
  })().finally(() => (dueRun = null));
  return dueRun;
}

/** Removes everything kept for a provider's guide. */
export async function clearGuide(pid: string): Promise<void> {
  stopReading(pid);
  await liveWorker.clearGuide(pid);
  forgetGuide(pid);
  if (providerById(pid)) useProviders.getState().update(pid, { guideAt: undefined, guideError: undefined, guideSources: [] });
}

/** Removes the kept channel list of a provider (the list on screen goes too, until it is read again). */
export async function clearChannels(pid: string): Promise<void> {
  stopReading(pid);
  await removeCache(pid);
  dropProvider(pid);
  await liveWorker.forget(pid).catch(() => undefined);
  if (providerById(pid)) useProviders.getState().update(pid, { channelsAt: undefined, channelCount: undefined, otherCount: undefined, channelsError: undefined });
}

/** Removes a provider and everything kept for it. This profile's favourites and other lists lose its channels. */
export async function removeProvider(pid: string): Promise<void> {
  stopReading(pid);
  useProviders.getState().remove(pid);
  useOrg.getState().change((d) => forgetInOrg(d, pid));
  dropProvider(pid);
  forgetGuide(pid);
  await Promise.all([removeCache(pid).catch(() => undefined), liveWorker.clearGuide(pid).catch(() => undefined), liveWorker.forget(pid).catch(() => undefined)]);
}
