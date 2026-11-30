// Asking the web subtitle sources together, putting their answers in one order, and turning a
// picked result into a file mpv can load.

import { parseId } from '../../addons/ids';
import { inShell } from '../../bridge';
import type { Settings, SubtitleSourceId } from '../../state/settings';
import { langScore, parseLang, type LangTag } from '../prefs';
import type { Session } from '../session';
import type { Track } from '../store';
import { noteLimits, osAuth, sendTo, sourceReady, subdlKey } from './accounts';
import { osDownloadRequest, osError, osSearchRequest, parseOsDownload, parseOsSearch, tokenRejected } from './opensubtitles';
import { parseSubdlSearch, subdlError, subdlHeaderLimits, subdlNothingFound, subdlSearchRequest } from './subdl';
import { SOURCE_NAMES, SourceError, type SubtitleQuery, type SubtitleResult } from './types';
import { isRar, isZip, listZip, MAX_SUBTITLE_BYTES, pickSubtitleEntry, readZipEntry, subtitleExtension } from './zip';

// ---------- What to ask for ----------

/** What a playing video gives the sources to search by. */
export function queryFor(session: Pick<Session, 'target' | 'stream' | 'meta'>, languages: string[], tmdbId?: number | null): SubtitleQuery {
  const t = session.target;
  const video = parseId(t.videoId);
  const ids = [parseId(t.metaId).base, video.base, session.meta?.imdb_id ?? ''];
  const imdbId = ids.find((id) => /^tt\d+$/.test(id));
  const hints = session.stream.behaviorHints;
  return {
    type: t.type === 'movie' ? 'movie' : 'series',
    imdbId,
    tmdbId: tmdbId ?? t.tmdbId ?? session.meta?.moviedb_id ?? undefined,
    season: t.type === 'series' ? (t.season ?? video.season) : undefined,
    episode: t.type === 'series' ? (t.episode ?? video.episode) : undefined,
    name: t.name,
    filename: typeof hints?.filename === 'string' ? hints.filename : undefined,
    videoHash: typeof hints?.videoHash === 'string' ? hints.videoHash : undefined,
    languages,
  };
}

// ---------- One order for every source's results ----------

const KINDS: [string, RegExp][] = [
  ['remux', /\bremux\b/],
  ['bluray', /\b(blu[- ]?ray|bdrip|brrip|bd)\b/],
  ['web', /\b(web[- ]?dl|web[- ]?rip|webrip|web|amzn|nf|dsnp|hmax|atvp)\b/],
  ['hdtv', /\b(hdtv|pdtv|dsr)\b/],
  ['dvd', /\b(dvd[- ]?rip|dvd)\b/],
  ['cam', /\b(cam|hdcam|ts|telesync|tc)\b/],
];
const EDITIONS = /\b(extended|unrated|director'?s|theatrical|imax|remastered|uncut)\b/g;

function releaseTraits(name: string) {
  const n = name.toLowerCase().replace(/[._]/g, ' ');
  const kind = KINDS.find(([, re]) => re.test(n))?.[0];
  const group = /-([a-z0-9]{2,})(?: ?\[[^\]]*\])?(?:\s+\w{2,4})?$/.exec(name.toLowerCase().replace(/\.(mkv|mp4|avi|srt|ass|zip)$/, ''))?.[1];
  const editions = new Set(n.match(EDITIONS) ?? []);
  return { kind, group, editions };
}

/**
 * How well a subtitle's release fits the file being played: the same group is nearly always
 * the same timing, the same kind of source (Blu-ray, web, TV) usually is, and a different cut
 * (extended against theatrical) usually is not. 0 when nothing can be told.
 */
export function releaseFit(filename: string | undefined, release: string): number {
  if (!filename || !release) return 0;
  const a = releaseTraits(filename);
  const b = releaseTraits(release);
  let score = 0;
  if (a.group && b.group) score += a.group === b.group ? 4 : 0;
  if (a.kind && b.kind) score += a.kind === b.kind ? 3 : -3;
  const cuts = [...a.editions].filter((e) => b.editions.has(e)).length;
  if (a.editions.size || b.editions.size) score += cuts === Math.max(a.editions.size, b.editions.size) ? 2 : -2;
  return score;
}

export interface Ordering {
  /** The person's subtitle languages, in order. */
  languages: string[];
  /** The sources in the person's order. */
  sources: SubtitleSourceId[];
  type: Settings['languages']['subtitleType'];
  filename?: string;
}

/**
 * Every source's results as one list: the person's languages in their order (a language's other
 * regional kind after its own), then the sources in the order they set, then the best fit for
 * the file. The subtitle type puts its own kind first inside each of those. Results in a
 * language the person did not ask for go last.
 */
export function orderResults(results: SubtitleResult[], o: Ordering): SubtitleResult[] {
  const prefs = o.languages.map((c) => parseLang(c)).filter((x): x is LangTag => !!x);
  const langRank = (r: SubtitleResult) => {
    const tag = parseLang(r.language);
    for (let i = 0; i < prefs.length; i++) {
      const s = langScore(prefs[i], tag);
      // Within one preferred language: its exact kind, then unsure, then the other kind.
      if (s > 0) return i * 4 + (3 - s);
    }
    return prefs.length * 4;
  };
  const sourceRank = (r: SubtitleResult) => {
    const at = o.sources.indexOf(r.source);
    return at < 0 ? o.sources.length : at;
  };
  const typeRank = (r: SubtitleResult) => {
    if (o.type === 'forced') return r.forced ? 0 : 1;
    if (r.forced) return 2;
    return (o.type === 'sdh') === r.hearingImpaired ? 0 : 1;
  };
  const key = (r: SubtitleResult) => [langRank(r), sourceRank(r), typeRank(r), r.hashMatch ? 0 : 1, r.machine ? 1 : 0, -releaseFit(o.filename, r.release), -(r.downloads ?? 0)];
  return results
    .map((r, at) => ({ r, at, k: key(r) }))
    .sort((a, b) => {
      for (let i = 0; i < a.k.length; i++) if (a.k[i] !== b.k[i]) return a.k[i] - b.k[i];
      return a.at - b.at;
    })
    .map((x) => x.r);
}

/**
 * The result to take without asking: the first one, in the order above, that is in one of the
 * person's languages, written by a person, and of the kind they want (never a forced-only file
 * when full subtitles are wanted, nor the reverse). Null when nothing qualifies.
 */
export function bestMatch(ordered: SubtitleResult[], o: Ordering): SubtitleResult | null {
  const prefs = o.languages.map((c) => parseLang(c)).filter((x): x is LangTag => !!x);
  const wanted = (r: SubtitleResult) => (o.type === 'sdh') === r.hearingImpaired;
  let best: { r: SubtitleResult; language: number; kind: number } | null = null;
  for (const r of ordered) {
    if (r.machine || r.forced !== (o.type === 'forced')) continue;
    const language = prefs.findIndex((p) => langScore(p, parseLang(r.language)) > 0);
    if (language < 0) continue;
    // The language decides first; inside it, the kind the person reads (with or without sound
    // descriptions) wins over which source it came from.
    const kind = wanted(r) ? 0 : 1;
    if (!best || language < best.language || (language === best.language && kind < best.kind)) best = { r, language, kind };
  }
  return best?.r ?? null;
}

// ---------- Asking ----------

export interface SearchOutcome {
  results: SubtitleResult[];
  /** The sources that were asked. */
  asked: SubtitleSourceId[];
  /** Sources that are switched on but have no key or sign-in yet. */
  notSetUp: SubtitleSourceId[];
  /** What went wrong, per source, as sentences. */
  problems: { source: SubtitleSourceId; message: string }[];
}

async function searchOne(source: SubtitleSourceId, q: SubtitleQuery, signal?: AbortSignal): Promise<SubtitleResult[]> {
  if (source === 'opensubtitles') {
    const ask = async (renew: boolean) => {
      const req = osSearchRequest(q, await osAuth(renew));
      if (!req) return [];
      let res = await sendTo(source, req, signal);
      // "Sometimes there is 5xx HTTP error, in this case client should re-try same request after 1 second."
      if (res.status >= 500 && !tokenRejected(osError(res.status, res.body, 'search'))) {
        await new Promise((r) => setTimeout(r, 1000));
        res = await sendTo(source, req, signal);
      }
      if (res.status !== 200) throw osError(res.status, res.body, 'search');
      return parseOsSearch(res.body);
    };
    try {
      return await ask(false);
    } catch (e) {
      if (!tokenRejected(e)) throw e;
      return ask(true);
    }
  }
  const req = subdlSearchRequest(q, subdlKey());
  if (!req) return [];
  const res = await sendTo(source, req, signal);
  noteLimits(source, subdlHeaderLimits(res.headers));
  if (subdlNothingFound(res.status, res.body)) return [];
  if (res.status !== 200 || (res.body as { status?: unknown } | null)?.status === false) throw subdlError(res.status, res.body);
  return parseSubdlSearch(res.body, q);
}

const cache = new Map<string, { at: number; outcome: SearchOutcome }>();
const CACHE_MS = 20 * 60 * 1000;

/** Forgets earlier answers, so the next search asks the sources again (after a key was entered, say). */
export function forgetSearches() {
  cache.clear();
}

/**
 * Asks every source that is switched on and set up, all at once, and puts the answers in one
 * order. One source failing does not hide the others' results. An answer is reused for twenty
 * minutes, so opening the list again costs no search.
 */
export async function searchSubtitles(q: SubtitleQuery, settings: Settings, signal?: AbortSignal): Promise<SearchOutcome> {
  const on = settings.languages.onlineSources.filter((s) => s.on).map((s) => s.id);
  const asked = on.filter(sourceReady);
  const cacheKey = JSON.stringify([q, asked, settings.languages.subtitleType]);
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.outcome;
  const problems: SearchOutcome['problems'] = [];
  const found = await Promise.all(
    asked.map((source) =>
      searchOne(source, q, signal).catch((e) => {
        if (e instanceof DOMException && e.name === 'AbortError') throw e;
        if (e instanceof SourceError) noteLimits(source, e.limits);
        problems.push({ source, message: e instanceof SourceError ? e.message : `${SOURCE_NAMES[source]} could not be asked.` });
        return [] as SubtitleResult[];
      }),
    ),
  );
  const results = orderResults(found.flat(), { languages: q.languages, sources: on, type: settings.languages.subtitleType, filename: q.filename });
  const outcome: SearchOutcome = { results, asked, notSetUp: on.filter((s) => !sourceReady(s)), problems };
  // A search that failed everywhere is worth trying again at once; one that answered is kept.
  if (problems.length < asked.length || !asked.length) cache.set(cacheKey, { at: Date.now(), outcome });
  return outcome;
}

// ---------- From a result to a file mpv can load ----------

/** Downloads an address as bytes through the shell (its fetch-as-text cannot carry a zip). */
async function downloadBytes(source: SubtitleSourceId, url: string): Promise<Uint8Array> {
  const name = `subtitle-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.bin`;
  const unreachable = () => new SourceError(source, 'network', `${SOURCE_NAMES[source]} could not be reached. Check the connection and try again.`);
  try {
    const started = await fetch(`/__api/cache/${name}`, { method: 'POST', body: JSON.stringify({ url, maxBytes: MAX_SUBTITLE_BYTES, timeoutMs: 30000 }) });
    const info = (await started.json()) as { status?: number; error?: string };
    if (info.error || typeof info.status !== 'number') throw unreachable();
    if (info.status === 429) throw new SourceError(source, 'limit', `${SOURCE_NAMES[source]} will not hand out more files from this address today.`);
    if (info.status < 200 || info.status >= 300) throw new SourceError(source, 'unavailable', `${SOURCE_NAMES[source]} did not hand over the file (${info.status}).`);
    const res = await fetch(`/__api/cache/${name}?offset=0&length=${MAX_SUBTITLE_BYTES}`);
    if (!res.ok) throw unreachable();
    return new Uint8Array(await res.arrayBuffer());
  } catch (e) {
    if (e instanceof SourceError) throw e;
    throw unreachable();
  } finally {
    void fetch(`/__api/cache/${name}`, { method: 'DELETE' }).catch(() => undefined);
  }
}

const EXTENSIONS = ['srt', 'ass', 'ssa', 'vtt', 'smi', 'sub'];
const keptName = (r: SubtitleResult, want: { season?: number; episode?: number }) =>
  `${r.source}-${r.id.replace(/[^A-Za-z0-9]+/g, '_').slice(-48)}${r.pack && want.episode !== undefined ? `-s${want.season ?? 1}e${want.episode}` : ''}`;

/** The address mpv can load a kept file from, when the shell already has it. */
async function alreadyKept(base: string): Promise<string | null> {
  for (const ext of EXTENSIONS) {
    const res = await fetch(`/__api/subtitle/${base}.${ext}`).catch(() => null);
    if (res?.ok) return ((await res.json()) as { url?: string }).url ?? null;
  }
  return null;
}

async function keep(name: string, bytes: Uint8Array): Promise<string> {
  const res = await fetch(`/__api/subtitle/${name}`, { method: 'PUT', body: bytes as BodyInit });
  const answer = (await res.json().catch(() => ({}))) as { url?: string };
  if (!res.ok || !answer.url) throw new Error('The subtitle could not be handed to the player.');
  return answer.url;
}

const looksLikeAPage = (bytes: Uint8Array) => /^\s*<(!doctype|html)/i.test(new TextDecoder('latin1').decode(bytes.subarray(0, 64)));

/**
 * Gets a result's file and keeps it where mpv can load it; answers that address. A file fetched
 * before is not fetched again, so it costs no download the second time. For an archive, the
 * episode asked for is taken out of it.
 */
export async function fetchSubtitle(r: SubtitleResult, want: { season?: number; episode?: number } = {}): Promise<string> {
  if (!inShell) throw new Error('Subtitles from the web can only be added in the app.');
  const base = keptName(r, want);
  const kept = await alreadyKept(base);
  if (kept) return kept;
  let bytes: Uint8Array;
  let fileName: string | undefined;
  if (r.get.kind === 'opensubtitles') {
    const fileId = r.get.fileId;
    const ask = async (renew: boolean) => {
      const res = await sendTo('opensubtitles', osDownloadRequest(fileId, await osAuth(renew)));
      return parseOsDownload(res.status, res.body);
    };
    let link;
    try {
      link = await ask(false).catch((e) => {
        if (!tokenRejected(e)) throw e;
        return ask(true);
      });
    } catch (e) {
      if (e instanceof SourceError) noteLimits('opensubtitles', e.limits);
      throw e;
    }
    noteLimits('opensubtitles', link.limits);
    bytes = await downloadBytes('opensubtitles', link.link);
    fileName = link.fileName;
  } else {
    bytes = await downloadBytes('subdl', r.get.url);
    fileName = r.get.url.split('?')[0].split('/').pop();
  }
  if (isRar(bytes)) throw new SourceError(r.source, 'unavailable', 'That subtitle is packed as a RAR archive, which ROVE cannot open. Pick another.');
  if (isZip(bytes)) {
    const entries = listZip(bytes);
    const entry = pickSubtitleEntry(entries, want);
    if (!entry) throw new SourceError(r.source, 'unavailable', want.episode !== undefined ? 'That archive has no subtitle for this episode. Pick another.' : 'That archive has no subtitle file in it. Pick another.');
    bytes = await readZipEntry(bytes, entry);
    fileName = entry.name;
  }
  if (!bytes.length || looksLikeAPage(bytes)) throw new SourceError(r.source, 'unavailable', `${SOURCE_NAMES[r.source]} sent something that is not a subtitle. Pick another.`);
  return keep(`${base}.${subtitleExtension(fileName, bytes)}`, bytes);
}

// ---------- Which tracks came from the web ----------

const added = new Map<string, SubtitleResult>();

/** Remembers that the track mpv loads from this address is this result. */
export function noteWebTrack(url: string, r: SubtitleResult) {
  added.set(url, r);
}

/** The result a track was added from, when it is one found on the web. */
export function webTrack(track: Track): SubtitleResult | undefined {
  const file = (track as Track & { 'external-filename'?: unknown })['external-filename'];
  return track.external && typeof file === 'string' ? added.get(file) : undefined;
}
