// "Find subtitles…" in the player's subtitle menu: asks the web sources together, lists what
// they have in the person's order, and adds the one picked as a track.

import { useEffect, useRef, useState } from 'react';
import { Check, ChevronLeft, Loader2 } from 'lucide-react';
import { mpv, send } from '../../bridge';
import { languageName } from '../../format';
import { useSettings } from '../../state/settings';
import { toast } from '../../ui/toast';
import { rememberChoice } from '../runtime';
import { usePlayback } from '../session';
import { getPlayerState, usePlayer } from '../store';
import { limitsText, loadSubtitleAccounts, osSignedIn, useSubtitleAccounts } from './accounts';
import { tmdbIdFor } from './auto';
import { OS_CREDIT } from './opensubtitles';
import { fetchSubtitle, noteWebTrack, queryFor, searchSubtitles, webTrack, type SearchOutcome } from './search';
import { SOURCE_NAMES, type SubtitleResult } from './types';

const SHOWN_AT_FIRST = 40;

/** What a result is, in a few words: its language first, then what kind it is and where it is from. */
export function resultDetail(r: SubtitleResult): string {
  return [
    languageName(r.language) ?? 'Unknown language',
    r.hearingImpaired ? 'SDH' : null,
    r.forced ? 'Forced' : null,
    r.machine ? 'Machine translated' : null,
    r.hashMatch ? 'Made for this file' : null,
    r.pack ? 'Season pack' : null,
    SOURCE_NAMES[r.source],
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Waits for mpv to list the track it was just given, and answers its id. */
function trackFor(url: string, timeoutMs = 8000): Promise<number | null> {
  return new Promise((resolve) => {
    const started = Date.now();
    const look = () => {
      const t = getPlayerState().tracks.find((x) => x.type === 'sub' && (x as unknown as Record<string, unknown>)['external-filename'] === url);
      if (t) return resolve(t.id);
      if (Date.now() - started > timeoutMs) return resolve(null);
      window.setTimeout(look, 150);
    };
    look();
  });
}

export function FindSubtitles({ onBack }: { onBack: () => void }) {
  const session = usePlayback((s) => s.session);
  const settings = useSettings((s) => s.settings);
  const limits = useSubtitleAccounts((s) => s.limits);
  const tracks = usePlayer((s) => s.tracks);
  const [outcome, setOutcome] = useState<SearchOutcome | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [getting, setGetting] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const want = useRef<{ season?: number; episode?: number }>({});

  // Escape goes back to the subtitle menu, like the other menus that open out of one.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      e.preventDefault();
      onBack();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onBack]);

  const sessionId = session?.id;
  useEffect(() => {
    if (!session) return;
    const abort = new AbortController();
    setOutcome(null);
    setFailed(null);
    void (async () => {
      try {
        await loadSubtitleAccounts();
        const q = queryFor(session, settings.languages.subtitles, await tmdbIdFor(session));
        want.current = { season: q.season, episode: q.episode };
        const found = await searchSubtitles(q, settings, abort.signal);
        if (!abort.signal.aborted) setOutcome(found);
      } catch (e) {
        if (!abort.signal.aborted) setFailed(e instanceof Error && e.name !== 'AbortError' ? 'The search could not be run. Try again in a moment.' : null);
      }
    })();
    return () => abort.abort();
    // The search belongs to the video, not to every settings change while the list is open.
  }, [sessionId]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = async (r: SubtitleResult) => {
    if (!session || getting) return;
    const key = `${r.source}:${r.id}`;
    setGetting(key);
    setProblem(null);
    try {
      const url = await fetchSubtitle(r, want.current);
      if (usePlayback.getState().session?.id !== session.id) return;
      noteWebTrack(url, r);
      mpv.command('sub-add', url, 'select', r.release, r.language);
      const id = await trackFor(url);
      if (id === null) {
        setProblem('The player could not read that subtitle file. Pick another.');
        return;
      }
      // Remembered for the show, like any pick from the menu.
      rememberChoice(usePlayback.getState().session, 'sub', id);
      toast.success(`${languageName(r.language) ?? 'Subtitles'} subtitles from ${SOURCE_NAMES[r.source]} added`);
      onBack();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'That subtitle could not be added.');
    } finally {
      setGetting(null);
    }
  };

  const results = outcome?.results ?? [];
  const shown = all ? results : results.slice(0, SHOWN_AT_FIRST);
  const addedIds = new Set(tracks.map(webTrack).filter((r): r is SubtitleResult => !!r).map((r) => `${r.source}:${r.id}`));
  const sources = settings.languages.onlineSources.filter((s) => s.on);
  const names = (ids: string[]) => ids.map((id) => SOURCE_NAMES[id as keyof typeof SOURCE_NAMES]).join(' and ');
  const allowances = (outcome?.asked ?? [])
    .map((id) => {
      const left = limitsText(id, limits[id], id === 'opensubtitles' ? osSignedIn() : true);
      return left ? `${SOURCE_NAMES[id]}: ${left}` : null;
    })
    .filter(Boolean);
  const credited = (outcome?.asked ?? []).includes('opensubtitles');

  return (
    <div className="menu menu--wide menu--find" role="menu" onPointerDown={(e) => e.stopPropagation()}>
      <button className="menu__back" onClick={onBack} aria-label="Back from Find subtitles">
        <ChevronLeft size={17} />
        <span>Find subtitles</span>
      </button>

      {!sources.length && <p className="menu__empty">Every subtitle source is switched off. Turn one on in Settings → Subtitles &amp; languages.</p>}
      {!!sources.length && outcome && !outcome.asked.length && (
        <p className="menu__empty">
          {names(outcome.notSetUp)} {outcome.notSetUp.length === 1 ? 'is' : 'are'} not set up yet. Add {outcome.notSetUp.length === 1 ? 'it' : 'them'} in Settings → Subtitles &amp; languages → Subtitle sources.
        </p>
      )}
      {!outcome && !failed && !!sources.length && (
        <p className="menu__empty menu__busy">
          <Loader2 size={15} className="spin" /> Searching…
        </p>
      )}
      {failed && <p className="menu__empty">{failed}</p>}
      {outcome?.problems.map((p) => (
        <p key={p.source} className="menu__note menu__note--problem">
          {p.message}
        </p>
      ))}
      {problem && (
        <p className="menu__note menu__note--problem" role="alert">
          {problem}
        </p>
      )}
      {outcome && !!outcome.asked.length && !results.length && !outcome.problems.length && <p className="menu__empty">Nothing found for this video in your subtitle languages.</p>}

      {shown.map((r) => {
        const key = `${r.source}:${r.id}`;
        const have = addedIds.has(key);
        return (
          <button key={key} className={`menu__item menu__item--result${have ? ' is-selected' : ''}`} role="menuitem" disabled={!!getting} onClick={() => void pick(r)}>
            <span className="menu__check">{getting === key ? <Loader2 size={15} className="spin" /> : have ? <Check size={15} /> : null}</span>
            <span className="menu__label">{r.release}</span>
            <span className="menu__detail">{resultDetail(r)}</span>
          </button>
        );
      })}
      {results.length > shown.length && (
        <button className="menu__item" onClick={() => setAll(true)}>
          <span className="menu__check" />
          <span className="menu__label">Show {results.length - shown.length} more</span>
        </button>
      )}

      {(!!allowances.length || credited) && (
        <div className="menu__foot">
          {allowances.map((a) => (
            <span key={a}>{a}</span>
          ))}
          {credited && (
            <button type="button" className="menu__credit" onClick={() => send({ t: 'open-external', url: OS_CREDIT.url })}>
              {OS_CREDIT.text}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
