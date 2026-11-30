// New-episode notifications (Settings → General, off by default): a Windows notification when an
// episode of a show being watched airs, while ROVE is open. It does not run in the background and
// nothing here tries to: the check runs in the page, once a minute, from the same lookup the
// Calendar and Home's Upcoming row use. An episode that aired before ROVE was opened is not
// announced afterwards; Upcoming and the Calendar are where that is seen.

import { useEffect, useRef, useState } from 'react';
import { inShell, send, subscribe } from '../bridge';
import { navigate } from '../nav/router';
import { useHistory } from '../state/history';
import { useSettings } from '../state/settings';
import { alertTarget, dueAlerts, episodeAlert, upcomingEpisodes } from './upcoming';
import { useFollowed, useShowGuides } from './useFollowed';

/** How often the clock is looked at. */
const CHECK_MS = 60 * 1000;
/** Shows are asked about again this often, so an air date announced during a long session is seen. */
const REFRESH_MS = 60 * 60 * 1000;

/** Mounted once by the shell. Draws nothing. */
export function EpisodeAlerts() {
  const on = useSettings((s) => s.settings.general.episodeAlerts) && inShell;

  // A click on a notification: ROVE has been brought forward; open the show it was about.
  useEffect(
    () =>
      subscribe((m) => {
        if (m.t !== 'notification') return;
        const target = alertTarget(m.about);
        if (target) navigate({ name: 'title', type: target.type, id: target.id, season: target.season });
      }),
    [],
  );

  return on ? <Watch /> : null;
}

function Watch() {
  const followed = useFollowed(true);
  const guides = useShowGuides(followed);
  const watched = useHistory((s) => s.watched);
  // Only what airs from now on: switching this on, or opening ROVE, announces nothing that is past.
  const since = useRef(Date.now());
  const told = useRef(new Set<string>());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), CHECK_MS);
    return () => window.clearInterval(t);
  }, []);
  const refetchDue = useRef(followed.refetchDue);
  refetchDue.current = followed.refetchDue;
  useEffect(() => {
    const t = window.setInterval(() => refetchDue.current(), REFRESH_MS);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    // Shows being watched only: one that is merely on the watchlist is not announced.
    const watching = guides.filter((g) => !g.listedOnly);
    const seen = (id: string, season: number, episode: number) => !!watched[`${id}:${season}:${episode}`];
    // Today's episodes: the next one of each show, once its hour (or, for a date alone, its day) has come.
    const items = upcomingEpisodes(watching, { now, days: 1, watched: seen });
    for (const item of dueAlerts(items, { now, since: since.current, told: told.current })) {
      told.current.add(item.key);
      send({ t: 'notify', ...episodeAlert(item) });
    }
  }, [guides, watched, now]);

  return null;
}
