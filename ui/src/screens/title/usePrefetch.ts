// The hook side of prefetch.ts: prepares the sources of what Play would start while a title page
// is on show. See prefetch.ts for what that means and what it never does.

import { useEffect } from 'react';
import { fetchStreams, streamAddonCount } from '../../addons/client';
import type { Meta } from '../../addons/types';
import type { EpisodeRef } from '../../library/continue';
import type { CardTitle } from '../../media/actions';
import { useScreen } from '../../nav/router';
import { episodeTarget, movieTarget } from '../../player/launch';
import { usePlayback } from '../../player/session';
import { useSettings } from '../../state/settings';
import { claimPrefetch, PREFETCH_AFTER_MS, shouldPrefetch, startPrefetch } from './prefetch';

interface HookInput {
  meta: Meta;
  /** The title's history id (see Title). */
  id: string;
  type: 'movie' | 'series';
  card?: Partial<CardTitle>;
  /** A show: the episode Play would start. */
  ep?: EpisodeRef;
  /** The film, or that episode, is out. */
  released: boolean;
  /** Everything above is settled (a film's release is only known once TMDB has answered or failed). */
  ready: boolean;
}

/**
 * Prepares the sources of what Play would start while the page is on show, when the profile has
 * "Prepare sources when a title opens" on. Starts again when the target changes (an episode was
 * marked watched), stops when the page is left or a video starts.
 */
export function usePrefetchSources({ meta, id, type, card, ep, released, ready }: HookInput) {
  const enabled = useSettings((s) => s.settings.metadata.prefetchSources);
  const { active } = useScreen();
  const playing = usePlayback((s) => !!s.session || !!s.finding || !!s.picker || !!s.resumePrompt);
  const epKey = ep ? `${ep.season}:${ep.episode}:${ep.id}` : '';
  const go = ready && shouldPrefetch({ enabled, onShow: active, playing, released, hasTarget: type === 'movie' || !!ep });

  useEffect(() => {
    if (!go) return;
    const job = startPrefetch({
      delayMs: PREFETCH_AFTER_MS,
      target: async () => {
        const t = type === 'movie' ? await movieTarget(meta, id, card) : await episodeTarget(meta, id, ep!, card);
        return { type, videoId: t.videoId };
      },
      // Nobody to ask (no stream addon or server takes this id), or asked a moment ago: nothing to do.
      wanted: (t) => streamAddonCount(t.type, t.videoId) > 0 && claimPrefetch(t.videoId),
      fetch: (t, signal) => fetchStreams(t.type, t.videoId, () => undefined, signal),
    });
    return job.cancel;
    // The episode by what it is, not by the object: marking something watched rebuilds nothing here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [go, type, id, epKey, meta]);
}
