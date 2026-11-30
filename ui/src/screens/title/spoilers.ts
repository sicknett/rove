// "Hide episode spoilers": what of an episode is kept out of sight until it has been watched.
// One rule for the title page's episode cards and the player's episode list, with nothing in it
// but the rule, so both draw the same thing and it is tested without a page (spoilers.test.ts).
//
// The rule: with the setting on, an episode the person has not watched, has not started and is
// not watching right now shows a blurred still and no description. With "also hide episode
// names" on, its name becomes "Episode 4". Everything else about it (number, date, length,
// progress) is never hidden. With the setting off nothing is.

export interface SpoilerPrefs {
  /** Hide episode spoilers. */
  hide: boolean;
  /** Also hide the names of those episodes. Means nothing while `hide` is off. */
  hideTitles: boolean;
}

/** What the person has seen of an episode. */
export interface EpisodeSeen {
  /** Marked watched. */
  watched: boolean;
  /** A position is saved for it: they have seen its beginning. */
  started?: boolean;
  /** It is the episode playing now (the player's list). */
  playing?: boolean;
}

export interface EpisodeView {
  /** Something of this episode is being kept back. */
  hidden: boolean;
  /** Draw its still blurred. */
  blurStill: boolean;
  /** The name to show: its own, or "Episode 4". */
  title: string;
  /** Its name was replaced. */
  titleHidden: boolean;
  /** The description to show; none when it is kept back (or there is none). */
  overview?: string;
}

/** Whether an episode's still and description are kept back. */
export function isSpoiler(prefs: SpoilerPrefs, seen: EpisodeSeen): boolean {
  return prefs.hide && !seen.watched && !seen.started && !seen.playing;
}

/** How an episode is shown under the spoiler setting. */
export function episodeView(e: { episode: number; title?: string; overview?: string }, prefs: SpoilerPrefs, seen: EpisodeSeen): EpisodeView {
  const hidden = isSpoiler(prefs, seen);
  const plain = `Episode ${e.episode}`;
  const titleHidden = hidden && prefs.hideTitles && !!e.title;
  return {
    hidden,
    blurStill: hidden,
    title: titleHidden ? plain : (e.title ?? plain),
    titleHidden,
    overview: hidden ? undefined : e.overview,
  };
}
