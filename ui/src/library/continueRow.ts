// Continue Watching as Home and the Library draw it: as many titles as the profile asked for,
// with the cards that wait for an episode put in when it asked for air dates (Settings → Home
// layout). The row itself is worked out in data/hooks `useContinueWatching`; this adds the two
// settings to it.

import { useEffect, useMemo, useState } from 'react';
import { useContinueWatching, type ContinueCard } from '../data/hooks';
import { navigate, useScreen } from '../nav/router';
import { playContinue } from '../player/launch';
import { useSettings } from '../state/settings';
import { continueCount, withWaiting } from './continue';
import { dayWord } from './upcoming';
import { CLOCK_STEP_MS, useWaitingCards } from './useFollowed';

/**
 * The time, looked at again every ten minutes while the screen is on show and each time it
 * comes back: what "today" is must not stand still on a screen left open overnight.
 */
export function useClock(): number {
  const { active } = useScreen();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), CLOCK_STEP_MS);
    return () => window.clearInterval(t);
  }, [active]);
  return now;
}

/**
 * Continue Watching by the profile's settings. `limit` overrides how many (the Library shows
 * more than Home does). `art: false` for a caller that asks for the art itself.
 */
export function useContinueRow(opts: { limit?: number; art?: boolean } = {}): { items: ContinueCard[]; loading: boolean; now: number } {
  const saved = useSettings((s) => s.settings.homeRows.continueLimit);
  const airDates = useSettings((s) => s.settings.homeRows.continueAirDates);
  const limit = opts.limit ?? continueCount(saved);
  const now = useClock();
  const { items, loading } = useContinueWatching(limit, { art: opts.art });
  const waiting = useWaitingCards(airDates, now);
  const all = useMemo(() => (waiting.length ? (withWaiting(items, waiting) as ContinueCard[]).slice(0, limit) : items), [items, waiting, limit]);
  return { items: all, loading, now };
}

/**
 * The line under a Continue Watching card: the episode it resumes or plays next, or, for a card
 * that waits for an episode, the episode and the day it airs.
 */
export function continueLine(it: Pick<ContinueCard, 'type' | 'kind' | 'season' | 'episode' | 'episodeTitle' | 'airsAt'>, now: number): string | undefined {
  if (it.type !== 'series' || it.season === undefined) return undefined;
  const code = `S${it.season} E${it.episode}`;
  if (it.airsAt !== undefined) {
    const day = dayWord(it.airsAt, now);
    return `${code} airs ${day === 'Today' || day === 'Tomorrow' ? day.toLowerCase() : day}`;
  }
  return `${it.kind === 'next' ? 'Next · ' : ''}${code}${it.episodeTitle ? ` · ${it.episodeTitle}` : ''}`;
}

/** What pressing a Continue Watching card does: play, or for a card that waits for an episode, open the show at that season. */
export function openContinue(it: ContinueCard) {
  if (it.airsAt !== undefined) return navigate({ name: 'title', type: 'series', id: it.metaId, season: it.season });
  void playContinue(it);
}
