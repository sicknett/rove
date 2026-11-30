// What the title page's main button will do, said before it is pressed: Play, Resume (and what
// is left), Rewatch once everything out so far is watched, or that the next thing is not out
// yet. Also which seasons the page lists. Plain functions over the episode guide and the
// history, so every state is tested without a page (plan.test.ts).
//
// Which episode a show's button starts is not decided here: that is `pickEpisode`
// (player/launch.ts), the same rule Continue Watching and every Play on a card use. This only
// names it, and replaces it in the one case that rule has no word for: everything watched.

import { airTime, seriesPosition, upNext, type EpisodeRef } from '../../library/continue';
import type { ProgressEntry, WatchedEntry } from '../../state/history';

export interface PlayPlan {
  kind: 'play' | 'resume' | 'rewatch' | 'unaired' | 'none';
  /** The button's first line: "Play", "Resume S2 E4", "Rewatch". */
  label: string;
  /** Its second line: "12 min left", the episode's name, "From S1 E1". */
  detail?: string;
  /** How far in, 0..1, when resuming. */
  progress?: number;
  /** A show: the episode the button starts. */
  ep?: EpisodeRef;
  /** The button starts from the beginning whatever position is saved (a rewatch). */
  fromStart: boolean;
  /** A line beside the buttons: when the next episode airs. */
  note?: string;
  /** Both lines as one, for screen readers: "Resume S2 E4 · 12 min left". */
  spoken: string;
}

const plan = (p: Omit<PlayPlan, 'spoken' | 'fromStart'> & { fromStart?: boolean }): PlayPlan => ({ ...p, fromStart: p.fromStart ?? false, spoken: [p.label, p.detail].filter(Boolean).join(' · ') });

/** "12 min left", "1 h 5 min left", "Almost done": the words Continue Watching cards use. */
export function remainingText(seconds: number): string {
  if (seconds < 60) return 'Almost done';
  const m = Math.round(seconds / 60);
  if (m < 60) return `${m} min left`;
  return `${Math.floor(m / 60)} h ${m % 60} min left`;
}

/** What is left of a resume point, in words. None for a tracker's estimate: its minutes are a guess. */
const left = (p: ProgressEntry) => (p.estimated ? undefined : remainingText(p.durationS - p.positionS));
const share = (p: ProgressEntry) => Math.max(0, Math.min(1, p.positionS / p.durationS));

/**
 * A film's button. `resume` is the saved position Play would go on from (player/launch.ts
 * `resumePoint`, and null when the profile always starts from the beginning).
 */
export function moviePlan(input: { resume: ProgressEntry | null; watched: boolean }): PlayPlan {
  if (input.resume) return plan({ kind: 'resume', label: 'Resume', detail: left(input.resume), progress: share(input.resume) });
  // Watched and nothing in progress: from the top. The watched mark stays; finishing adds a play.
  if (input.watched) return plan({ kind: 'rewatch', label: 'Rewatch', detail: 'From the beginning', fromStart: true });
  return plan({ kind: 'play', label: 'Play' });
}

/** An episode with no date counts as aired: only a date in the future holds it back. */
export function hasAired(e: { released?: string }, now: number): boolean {
  const at = airTime(e.released);
  return !Number.isFinite(at) || at <= now;
}

const code = (e: { season: number; episode: number }) => `S${e.season} E${e.episode}`;
const defaultDate = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

export interface SeriesPlanInput {
  /** The running order (library/episodes `main`): no specials, no extras. */
  main: readonly EpisodeRef[];
  /** What Play would start by the shared rule (player/launch.ts `pickEpisode`). Null when the show lists no episodes. */
  pick: { ep: EpisodeRef; resume: boolean } | null;
  /** The saved position Play would resume an episode from, or null (`resumePoint`, and null when resuming is off). */
  resumeOf: (ep: EpisodeRef) => ProgressEntry | null;
  /** This show's watched marks. */
  watched: readonly WatchedEntry[];
  now: number;
  /** Episode names of unwatched episodes are being kept out of sight (the spoiler setting). */
  hideTitles?: boolean;
  /** A day as the page writes it. */
  dateText?: (ms: number) => string;
}

/** A show's button. */
export function seriesPlan({ main, pick, resumeOf, watched, now, hideTitles = false, dateText = defaultDate }: SeriesPlanInput): PlayPlan {
  if (!pick || !main.length) return plan({ kind: 'none', label: 'Play' });
  const airs = (e: EpisodeRef) => `${code(e)} airs ${dateText(airTime(e.released))}`;

  const saved = resumeOf(pick.ep);
  if (saved) return plan({ kind: 'resume', label: `Resume ${code(pick.ep)}`, detail: left(saved) ?? (hideTitles ? undefined : pick.ep.title), progress: share(saved), ep: pick.ep });

  if (!pick.resume) {
    // Everything that has aired is watched and nothing follows yet: the button starts the show
    // over, and the line beside it says when the next episode comes.
    const marks = new Set(watched.filter((w) => w.season !== undefined && w.episode !== undefined).map((w) => `${w.season}:${w.episode}`));
    const aired = main.filter((e) => hasAired(e, now));
    const allWatched = aired.length > 0 && aired.every((e) => marks.has(`${e.season}:${e.episode}`));
    const pos = seriesPosition(watched);
    if (allWatched && pos && upNext([...main], pos, now) === null) {
      const coming = main.find((e) => !hasAired(e, now));
      return plan({ kind: 'rewatch', label: 'Rewatch', detail: `From ${code(main[0])}`, ep: main[0], fromStart: true, note: coming ? airs(coming) : undefined });
    }
  }

  // The episode Play would start has not aired (a show that has not begun): say when it does.
  if (!hasAired(pick.ep, now)) return plan({ kind: 'unaired', label: 'Not out yet', detail: airs(pick.ep), ep: pick.ep });

  return plan({ kind: 'play', label: `Play ${code(pick.ep)}`, detail: hideTitles ? undefined : pick.ep.title, ep: pick.ep });
}

// ---------- Seasons ----------

/** Whether the person has anything of the show's Specials in their history: a position or a watched mark. */
export function specialsInUse(metaId: string, progress: Record<string, { metaId: string; season?: number }>, watched: Record<string, { metaId: string; season?: number }>): boolean {
  const inSeason0 = (x: { metaId: string; season?: number }) => x.metaId === metaId && x.season === 0;
  return Object.values(progress).some(inSeason0) || Object.values(watched).some(inSeason0);
}

/**
 * The seasons the page lists. With "Show the Specials season" off, season 0 is left out unless
 * the person has progress in it, the page was opened on it, or it is all the show has.
 */
export function visibleSeasons<T extends { season: number }>(seasons: readonly T[], opts: { showSpecials: boolean; specialsInUse: boolean; asked?: number }): T[] {
  if (opts.showSpecials || opts.specialsInUse || opts.asked === 0) return [...seasons];
  const numbered = seasons.filter((g) => g.season !== 0);
  return numbered.length ? numbered : [...seasons];
}

// ---------- Films ----------

/**
 * Whether a film is out, as far as its data says: TMDB's status when it has one (anything but
 * "Released" is not out), else its release date. A film with neither counts as out.
 */
export function movieReleased(info: { status?: string; tmdbDate?: string; addonDate?: string }, now: number): boolean {
  if (info.status && info.status !== 'Released') return false;
  const at = airTime(info.tmdbDate || info.addonDate);
  return !Number.isFinite(at) || at <= now;
}
