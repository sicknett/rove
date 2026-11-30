// The spoiler setting as a hook, with the one style it needs (a blurred still). The title page
// and the player's episode list both take it from here.

import { useMemo } from 'react';
import { useSettings } from '../../state/settings';
import { episodeView, type EpisodeSeen, type EpisodeView, type SpoilerPrefs } from './spoilers';
import './spoilers.css';

export { episodeView, isSpoiler, type EpisodeSeen, type EpisodeView, type SpoilerPrefs } from './spoilers';

/** Put on an episode's picture to blur it (see spoilers.css). */
export const SPOILER_CLASS = 'is-spoiler';

/** The profile's spoiler setting, and `view` to ask how one episode is shown under it. */
export function useSpoilers(): SpoilerPrefs & { view: (e: { episode: number; title?: string; overview?: string }, seen: EpisodeSeen) => EpisodeView } {
  const hide = useSettings((s) => s.settings.metadata.hideSpoilers);
  const hideTitles = useSettings((s) => s.settings.metadata.hideSpoilerTitles);
  return useMemo(() => {
    const prefs = { hide, hideTitles };
    return { ...prefs, view: (e, seen) => episodeView(e, prefs, seen) };
  }, [hide, hideTitles]);
}
