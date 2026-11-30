// Scenes during or after a film's credits. TMDB's contributors mark such films with two
// keywords, "duringcreditsstinger" and "aftercreditsstinger"; that is the only source, so a
// film nobody tagged says nothing, and the alert is only as right as the tag. One small request
// per film, remembered for good (the answer does not change once a film is out).

import type { TmdbKeyword } from '../meta/tmdb';
import type { Segment } from './skips';

/** The two keywords, by TMDB's number and by name (either is enough to match). */
export const STINGER_KEYWORDS = {
  during: { id: 179431, name: 'duringcreditsstinger' },
  after: { id: 179430, name: 'aftercreditsstinger' },
} as const;

export interface CreditsScene {
  during: boolean;
  after: boolean;
}

const is = (k: TmdbKeyword, which: { id: number; name: string }) => k.id === which.id || k.name?.trim().toLowerCase() === which.name;

/** What a film's keywords say about its credits; null when they mark no scene. */
export function sceneFromKeywords(keywords: TmdbKeyword[] | null | undefined): CreditsScene | null {
  const list = Array.isArray(keywords) ? keywords : [];
  const during = list.some((k) => is(k, STINGER_KEYWORDS.during));
  const after = list.some((k) => is(k, STINGER_KEYWORDS.after));
  return during || after ? { during, after } : null;
}

/** What the alert says. */
export function sceneLine(s: CreditsScene): string {
  if (s.during && s.after) return 'Stay for scenes during and after the credits';
  return s.after ? 'Stay for a scene after the credits' : 'Stay for a scene during the credits';
}

/**
 * When to say it: as the credits start. That is the credits marker when the film has one in its
 * last stretch; without one nobody knows where the credits begin, so it is said five minutes
 * before the end (sooner in a short film), which is before most credits have run out.
 */
export function sceneAlertAt(segments: Segment[], duration: number): number {
  const credits = segments.find((s) => s.kind === 'credits' && s.start > duration * 0.6);
  return credits ? credits.start : duration - Math.min(300, duration * 0.08);
}

/** Whether the alert is due: inside the ending, and not once the film is all but over. */
export function sceneAlertDue(pos: number, duration: number, at: number): boolean {
  return duration > 0 && pos >= at && pos < duration - 5;
}

// ---------- Remembered answers ----------

const STORE = 'rove.creditsScenes';
const KEEP = 600;
/** Film number -> 0 none, 1 during, 2 after, 3 both. */
let known: Record<string, number> | null = null;
const asking = new Map<number, Promise<CreditsAnswer>>();

function read(): Record<string, number> {
  if (known) return known;
  known = {};
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(STORE);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object') for (const [k, v] of Object.entries(parsed)) if (typeof v === 'number') known[k] = v;
  } catch {
    /* nothing remembered */
  }
  return known;
}

function remember(id: number, scene: CreditsScene | null) {
  const all = read();
  all[id] = (scene?.during ? 1 : 0) + (scene?.after ? 2 : 0);
  const keys = Object.keys(all);
  // Kept small. Which ones go hardly matters for an answer this cheap to ask for again: keys
  // that are whole numbers come back lowest first, so it is the lowest film numbers.
  for (const k of keys.slice(0, Math.max(0, keys.length - KEEP))) delete all[k];
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(STORE, JSON.stringify(all));
  } catch {
    /* kept for this run only */
  }
}

const decode = (code: number): CreditsScene | null => (code > 0 ? { during: (code & 1) === 1, after: (code & 2) === 2 } : null);

/**
 * What is known about a film's credits. `known` is false when TMDB could not be asked or does
 * not have the film: then nobody can say there is no scene, and whatever must not cover one
 * (suggestions for what to watch next) treats the film as if it might have one.
 */
export interface CreditsAnswer {
  known: boolean;
  scene: CreditsScene | null;
}

const UNKNOWN: CreditsAnswer = { known: false, scene: null };

/**
 * Whether the film has a scene in or after its credits. Asked of TMDB once per film: an answer
 * is remembered, a request in flight is shared, and a failed request is not remembered (it is
 * asked again next time the film plays).
 */
export function creditsScene(tmdbId: number, fetchKeywords: (id: number) => Promise<TmdbKeyword[] | null>): Promise<CreditsAnswer> {
  const saved = read()[tmdbId];
  if (saved !== undefined) return Promise.resolve({ known: true, scene: decode(saved) });
  const running = asking.get(tmdbId);
  if (running) return running;
  const request = fetchKeywords(tmdbId)
    .then((keywords): CreditsAnswer => {
      // Null is "TMDB has no such film, or there is no key": nothing learned, nothing remembered.
      if (keywords === null) return UNKNOWN;
      const scene = sceneFromKeywords(keywords);
      remember(tmdbId, scene);
      return { known: true, scene };
    })
    .catch(() => UNKNOWN)
    .finally(() => asking.delete(tmdbId));
  asking.set(tmdbId, request);
  return request;
}

/** For tests: forget everything. */
export function forgetCreditsScenes() {
  known = {};
  asking.clear();
}
