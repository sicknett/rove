// "Prepare sources when a title opens": while a title page is on show, the sources of what its
// Play button would start (the film, or the next episode) are asked for in the background, so
// pressing Play finds them already answered.
//
// It asks the same way Play does: the play target is built by player/launch.ts (`movieTarget`,
// `episodeTarget`, so the video id is the one Play will use) and the addons are asked through
// addons/client.ts `fetchStreams`, whose answers are kept for five minutes under each addon's
// address. Play's own search reads those kept answers, or joins the requests still on their way.
// Nothing here starts a player, opens a picker, or writes to history or to the remembered links.
//
// Leaving the page (or starting a video) cancels it: nothing more is asked. A request an addon
// has already been sent cannot be called back from here (lib/http shares one request between
// everyone who asked); its answer is simply kept for the five minutes.

/** A page has to stay open this long before anything is asked: passing through a page asks nothing. */
export const PREFETCH_AFTER_MS = 700;
/** The same video is not prepared again within this long: the addons' answers are kept for five minutes. */
export const PREFETCH_AGAIN_MS = 4 * 60 * 1000;

export interface PrefetchTarget {
  type: 'movie' | 'series';
  /** The id streams are requested with. */
  videoId: string;
}

export interface PrefetchJob {
  /** Stops it: nothing further is asked, and `done` settles as 'cancelled'. */
  cancel: () => void;
  /** How it ended. Never rejects. */
  done: Promise<'fetched' | 'skipped' | 'cancelled' | 'failed'>;
}

interface PrefetchOptions {
  /** How long to wait before starting. */
  delayMs: number;
  /** Works out what Play would start. Null: nothing to prepare. */
  target: () => Promise<PrefetchTarget | null>;
  /** Asks for a video's sources; given a signal that aborts when the job is cancelled. */
  fetch: (target: PrefetchTarget, signal: AbortSignal) => Promise<unknown>;
  /** False for a target that should not be asked about after all (asked for a moment ago, nobody to ask). */
  wanted?: (target: PrefetchTarget) => boolean;
}

/**
 * One background preparation: wait, work out the target, ask. Cancelling at any point stops the
 * steps that have not begun and aborts the signal the asking was given.
 */
export function startPrefetch({ delayMs, target, fetch, wanted }: PrefetchOptions): PrefetchJob {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let settle: (how: 'cancelled') => void = () => undefined;
  const cancelled = new Promise<'cancelled'>((resolve) => (settle = resolve));
  const run = async (): Promise<'fetched' | 'skipped' | 'cancelled' | 'failed'> => {
    await new Promise<void>((go) => (timer = setTimeout(go, delayMs)));
    if (abort.signal.aborted) return 'cancelled';
    try {
      const t = await target();
      if (abort.signal.aborted) return 'cancelled';
      if (!t || (wanted && !wanted(t))) return 'skipped';
      await fetch(t, abort.signal);
      return abort.signal.aborted ? 'cancelled' : 'fetched';
    } catch {
      return abort.signal.aborted ? 'cancelled' : 'failed';
    }
  };
  return {
    cancel: () => {
      if (abort.signal.aborted) return;
      abort.abort();
      clearTimeout(timer);
      settle('cancelled');
    },
    done: Promise.race([run(), cancelled]),
  };
}

/** What has to be true for a page to prepare sources at all. */
export function shouldPrefetch(state: { enabled: boolean; onShow: boolean; playing: boolean; released: boolean; hasTarget: boolean }): boolean {
  return state.enabled && state.onShow && !state.playing && state.released && state.hasTarget;
}

/** When each video was last prepared, while the app runs. */
const prepared = new Map<string, number>();

/** Whether a video is due: not prepared within PREFETCH_AGAIN_MS. Marks it as prepared now when it is. */
export function claimPrefetch(videoId: string, now = Date.now(), log: Map<string, number> = prepared): boolean {
  const last = log.get(videoId);
  if (last !== undefined && now - last < PREFETCH_AGAIN_MS && last <= now) return false;
  log.set(videoId, now);
  // Small: one entry per video looked at in the last few minutes.
  if (log.size > 200) for (const [k, at] of log) if (now - at >= PREFETCH_AGAIN_MS) log.delete(k);
  return true;
}
