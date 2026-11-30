// What is on: the programmes of the channels on screen, asked from the worker (which reads them
// from storage) and, for an Xtream provider without a downloaded guide, from the panel channel
// by channel. Only channels that are shown are ever asked about; what comes back is remembered
// for the channels looked at most recently.

import { create } from 'zustand';
import { nativeFetch } from '../lib/native';
import { liveWorker } from './client';
import { providerById, secretOf } from './providers';
import { channelKey, type Channel, type Programme } from './types';
import { apiUrl, readEpg } from './xtream';

interface Entry {
  list: Programme[];
  /** A guide has this channel, or its provider was asked about it. */
  known: boolean;
  /** When this was put in memory (ms). */
  at: number;
}

/** Channels whose programmes are held at once. */
const MAX_HELD = 700;
/** What is held is asked for again after this long, as the day moves on. */
const HELD_MS = 20 * 60_000;
/** A panel's answer for a channel is asked for again after this long. */
const PANEL_FRESH_MS = 2 * 3600_000;
/** A panel that failed for a channel is left alone this long. */
const PANEL_RETRY_MS = 10 * 60_000;
const PANEL_AT_ONCE = 4;
/** The window asked for: the whole of what is kept. */
const BACK_SEC = 48 * 3600;
const AHEAD_SEC = 48 * 3600;

const held = new Map<string, Entry>();
const asking = new Set<string>();
const panelTried = new Map<string, number>();
let wanted = new Map<string, Channel>();
let timer: number | undefined;
let panelRunning = 0;
const panelQueue: Channel[] = [];

/** Goes up whenever programmes arrive, so what shows them draws again. */
export const useGuideVersion = create<{ v: number }>(() => ({ v: 0 }));
const bump = () => useGuideVersion.setState({ v: useGuideVersion.getState().v + 1 });

/** The programmes held for a channel, or undefined when it has not been asked about yet. */
export function programmesOf(key: string): Programme[] | undefined {
  return held.get(key)?.list;
}

/** Whether any guide knows the channel (false also while it has not been asked about). */
export function guideKnows(key: string): boolean {
  return held.get(key)?.known ?? false;
}

/** The programme on at `now` (Unix seconds) and the one after it. */
export function nowNext(list: Programme[] | undefined, now: number): { now?: Programme; next?: Programme } {
  if (!list || !list.length) return {};
  // The lists are in order: find the first that has not ended.
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].stop <= now) lo = mid + 1;
    else hi = mid;
  }
  const first = list[lo];
  if (!first) return {};
  if (first.start <= now) return { now: first, next: list[lo + 1] };
  return { next: first };
}

function remember(key: string, entry: Entry) {
  held.delete(key);
  held.set(key, entry);
  // The channels looked at longest ago make room.
  while (held.size > MAX_HELD) held.delete(held.keys().next().value as string);
}

async function askPanel(c: Channel): Promise<void> {
  const p = providerById(c.pid);
  const s = secretOf(c.pid);
  if (!p || c.sid === undefined || !s.server || !s.username || !s.password) return;
  const key = channelKey(c);
  panelTried.set(key, Date.now());
  const url = apiUrl({ server: s.server, username: s.username, password: s.password }, 'get_short_epg', { stream_id: c.sid, limit: 16 });
  const res = await nativeFetch({ url, headers: p.userAgent ? { 'User-Agent': p.userAgent } : undefined, timeoutMs: 15_000 });
  if (res.status < 200 || res.status >= 300) return;
  let json: unknown;
  try {
    json = JSON.parse(res.body);
  } catch {
    return;
  }
  const list = readEpg(json, p.account);
  await liveWorker.putChannel(`${c.pid}:x`, String(c.sid), list);
  remember(key, { list, known: true, at: Date.now() });
  bump();
}

function runPanel() {
  while (panelRunning < PANEL_AT_ONCE && panelQueue.length) {
    const c = panelQueue.shift()!;
    panelRunning++;
    void askPanel(c)
      .catch(() => undefined)
      .finally(() => {
        panelRunning--;
        runPanel();
      });
  }
}

async function flush() {
  timer = undefined;
  const batch = wanted;
  wanted = new Map();
  const byProvider = new Map<string, Channel[]>();
  const now = Date.now();
  for (const [key, c] of batch) {
    const have = held.get(key);
    if ((have && now - have.at < HELD_MS) || asking.has(key)) continue;
    asking.add(key);
    const list = byProvider.get(c.pid);
    if (list) list.push(c);
    else byProvider.set(c.pid, [c]);
  }
  const sec = Math.floor(now / 1000);
  for (const [pid, channels] of byProvider) {
    try {
      const answers = await liveWorker.programmes(pid, channels.map((c) => c.id), sec - BACK_SEC, sec + AHEAD_SEC);
      const provider = providerById(pid);
      for (const c of channels) {
        const key = channelKey(c);
        const a = answers[c.id];
        if (!a) continue;
        // A panel is asked when nothing is kept for the channel, when what is kept is old, or when it runs out within the hour.
        if (provider?.kind === 'xtream' && c.sid !== undefined && (!a.known || a.at !== undefined)) {
          const last = a.list[a.list.length - 1];
          const stale = !a.known || (a.at !== undefined && now - a.at * 1000 > PANEL_FRESH_MS) || !last || last.stop < sec + 3600;
          const tried = panelTried.get(key);
          if (stale && (!tried || now - tried > PANEL_RETRY_MS)) panelQueue.push(c);
        }
        remember(key, { list: a.list, known: a.known, at: now });
      }
    } catch (e) {
      console.error('the guide could not be read', e);
    } finally {
      for (const c of channels) asking.delete(channelKey(c));
    }
  }
  // Only the channels asked about last are worth a request to the panel.
  if (panelQueue.length > 60) panelQueue.splice(0, panelQueue.length - 60);
  runPanel();
  bump();
}

/**
 * Asks for the programmes of channels that are on screen. Calls made in quick succession (a list
 * being scrolled) become one request for the channels of the last calls.
 */
export function wantProgrammes(channels: Channel[]) {
  const now = Date.now();
  let any = false;
  for (const c of channels) {
    const key = channelKey(c);
    const have = held.get(key);
    if (have && now - have.at < HELD_MS) continue;
    wanted.set(key, c);
    any = true;
  }
  if (any && timer === undefined) timer = window.setTimeout(() => void flush(), 90);
}

/** A provider's guide changed (or the provider is gone): what is held for it is dropped. */
export function forgetGuide(pid: string) {
  const prefix = `${pid}:`;
  for (const key of [...held.keys()]) if (key.startsWith(prefix)) held.delete(key);
  for (const key of [...panelTried.keys()]) if (key.startsWith(prefix)) panelTried.delete(key);
  bump();
}

/** The whole guide of one Xtream channel, past days too, for its catch-up list. Not kept. */
export async function fullChannelGuide(c: Channel): Promise<Programme[]> {
  const p = providerById(c.pid);
  const s = secretOf(c.pid);
  if (!p || c.sid === undefined || !s.server || !s.username || !s.password) return [];
  const url = apiUrl({ server: s.server, username: s.username, password: s.password }, 'get_simple_data_table', { stream_id: c.sid });
  const res = await nativeFetch({ url, headers: p.userAgent ? { 'User-Agent': p.userAgent } : undefined, timeoutMs: 20_000 });
  if (res.status < 200 || res.status >= 300) return [];
  try {
    return readEpg(JSON.parse(res.body), p.account);
  } catch {
    return [];
  }
}
