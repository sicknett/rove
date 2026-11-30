// Taking the best web match by itself when a title starts: only when the person switched that
// on, the rules want full subtitles for this file, and neither the file nor a subtitle addon has
// any in one of their languages. Nothing is downloaded that would not be shown.

import { fetchSubtitles } from '../../addons/client';
import { parseId } from '../../addons/ids';
import { inShell, mpv } from '../../bridge';
import { languageName } from '../../format';
import { settingsNow } from '../../state/settings';
import { tmdbFor } from '../../tracking/idmap';
import { useTracker } from '../../tracking/sync';
import { toast } from '../../ui/toast';
import { isAnime, langScore, parseLang, planTracks, trackMemory, type LangTag } from '../prefs';
import { usePlayback, type Session } from '../session';
import { getPlayerState } from '../store';
import { loadSubtitleAccounts, sourceReady, useSubtitleAccounts } from './accounts';
import { bestMatch, fetchSubtitle, noteWebTrack, queryFor, searchSubtitles } from './search';
import { SOURCE_NAMES } from './types';

let ranFor = 0;

/** The title's TMDB id when the player was not given one and no IMDb id is at hand (anime catalogs). */
export async function tmdbIdFor(session: Session): Promise<number | null> {
  const t = session.target;
  if (t.tmdbId) return t.tmdbId;
  if (/^tt\d+$/.test(parseId(t.metaId).base)) return null;
  const found = await tmdbFor(t.metaId, t.type, useTracker.getState().apiKey).catch(() => null);
  return found?.id ?? null;
}

export async function autoFindSubtitles(session: Session): Promise<void> {
  const s = settingsNow();
  if (!inShell || !s.languages.onlineAuto || ranFor === session.id || session.target.metaId.startsWith('link:')) return;
  ranFor = session.id;
  const current = () => usePlayback.getState().session?.id === session.id;
  try {
    await loadSubtitleAccounts();
    if (!s.languages.onlineSources.some((src) => src.on && sourceReady(src.id))) return;
    const t = session.target;
    const plan = planTracks(getPlayerState().tracks, s, trackMemory(t.metaId), { anime: isAnime(t, session.meta) });
    if (plan.wanted !== 'full' || plan.fullFound) return;
    // The addons' answer is the one the player already asked for (it is cached): no second request.
    const prefs = s.languages.subtitles.map((c) => parseLang(c)).filter((x): x is LangTag => !!x);
    const hints = { filename: session.stream.behaviorHints?.filename, videoSize: session.stream.behaviorHints?.videoSize, videoHash: session.stream.behaviorHints?.videoHash };
    const fromAddons = [...(session.stream.subtitles ?? []), ...(await fetchSubtitles(t.type === 'movie' ? 'movie' : 'series', t.videoId, hints).catch(() => []))];
    if (fromAddons.some((sub) => sub?.url && prefs.some((p) => langScore(p, parseLang(sub.lang)) > 0))) return;
    if (!current()) return;

    const q = queryFor(session, s.languages.subtitles, await tmdbIdFor(session));
    const outcome = await searchSubtitles(q, s);
    // A source with nothing left today is passed over rather than asked for a file it will refuse.
    const limits = useSubtitleAccounts.getState().limits;
    const usable = outcome.results.filter((r) => limits[r.source]?.downloadsLeft !== 0);
    const best = bestMatch(usable, { languages: q.languages, sources: s.languages.onlineSources.map((x) => x.id), type: s.languages.subtitleType, filename: q.filename });
    if (!best || !current()) return;
    const url = await fetchSubtitle(best, { season: q.season, episode: q.episode });
    if (!current()) return;
    noteWebTrack(url, best);
    // Added, not forced on: the language rules then choose it like any other track, and leave
    // things alone if the person has picked something themselves in the meantime.
    mpv.command('sub-add', url, 'auto', best.release, best.language);
    toast.info(`${languageName(best.language) ?? 'Subtitles'} subtitles added from ${SOURCE_NAMES[best.source]}`);
  } catch {
    // Quietly: this was a convenience nobody asked for by hand. "Find subtitles" says what is wrong.
  }
}
