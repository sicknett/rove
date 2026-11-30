// What the player shows around the end of a video and for the sleep timer: the note about a
// scene in the credits, things to watch next, the timer's menu, its mark while it is set and
// its notice when it has stopped playback. The rules are in credits.ts, after.ts and sleep.ts;
// here are the lookups (each tied to the session it was made for) and the pieces on screen.
// Nothing here uses a blur or a mask: these sit over the video.

import { useEffect, useRef, useState } from 'react';
import { Check, ChevronLeft, Moon, Play, X } from 'lucide-react';
import { hasTmdb, movieKeywords, recommendationsFor, tmdbImage } from '../meta/tmdb';
import { useHistory } from '../state/history';
import { activeProfile } from '../state/profiles';
import { canonicalNow, tmdbFor } from '../tracking/idmap';
import { Button } from '../ui/controls';
import { Img } from '../ui/Img';
import { pickSuggestions, seenIn, SUGGESTIONS_LEAD_SEC, type Suggestion } from './after';
import { creditsScene, sceneAlertAt, sceneAlertDue, sceneLine, type CreditsAnswer } from './credits';
import type { Session } from './session';
import type { Segment } from './skips';
import { SLEEP_EPISODES, SLEEP_MINUTES, sleepLabel, useSleep, type SleepFired, type SleepTimer } from './sleep';
import { getPlayerState } from './store';

/** The title's TMDB number: the one the session carries, else looked up from its id. */
async function tmdbNumber(session: Session): Promise<number | null> {
  const t = session.target;
  if (t.tmdbId) return t.tmdbId;
  if (t.metaId.startsWith('link:') || t.metaId.startsWith('srv:')) return null;
  return (await tmdbFor(t.metaId, t.type).catch(() => null))?.id ?? null;
}

const NOT_KNOWN: CreditsAnswer = { known: false, scene: null };
/** An episode: nobody marks scenes in an episode's credits, so there is nothing to wait for. */
const NO_SCENE: CreditsAnswer = { known: true, scene: null };

/**
 * Whether the film playing has a scene during or after its credits (one request per film,
 * remembered; see credits.ts). Asked when the film starts, so the answer is there long before
 * the credits. The answer belongs to the session it was asked for: another session starts from
 * "not known", and an answer arriving late for the one before is dropped.
 */
export function useCreditsScene(session: Session, wanted: boolean): CreditsAnswer & { pending: boolean } {
  const [answer, setAnswer] = useState<{ id: number; value: CreditsAnswer }>({ id: 0, value: NOT_KNOWN });
  const film = session.target.type === 'movie';
  const asks = film && wanted && hasTmdb();
  useEffect(() => {
    if (!asks) return;
    let alive = true;
    void (async () => {
      const id = await tmdbNumber(session).catch(() => null);
      const value = id ? await creditsScene(id, movieKeywords) : NOT_KNOWN;
      if (alive) setAnswer({ id: session.id, value });
    })();
    return () => {
      alive = false;
    };
  }, [session.id, asks]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!film) return { ...NO_SCENE, pending: false };
  // `pending`: asked and not answered yet, which lasts a moment at the start of a film.
  return answer.id === session.id ? { ...answer.value, pending: false } : { ...NOT_KNOWN, pending: asks };
}

/**
 * True once the video has reached `at` seconds, false again when it is taken back before it.
 * Looked at twice a second while the session lasts; `at` of Infinity never comes.
 */
export function useReached(sessionId: number, at: number): boolean {
  const [reached, setReached] = useState(false);
  useEffect(() => {
    setReached(false);
    if (!Number.isFinite(at)) return;
    const look = () => {
      const s = getPlayerState();
      setReached(s.duration > 0 && !s.loading && s.timePos >= at);
    };
    look();
    const id = window.setInterval(look, 500);
    return () => window.clearInterval(id);
  }, [sessionId, at]);
  return reached;
}

/**
 * The note about a scene in the credits: up for a while from the moment the credits start, once
 * per viewing. Its timer ends with the session, and with the player.
 */
export function useCreditsNote(session: Session, answer: CreditsAnswer, segments: Segment[], enabled: boolean): string | null {
  const [shown, setShown] = useState(0);
  const said = useRef(0);
  const scene = enabled ? answer.scene : null;
  useEffect(() => {
    if (!scene) return;
    let hide: number | undefined;
    const look = window.setInterval(() => {
      const s = getPlayerState();
      if (said.current === session.id || s.loading || !(s.duration > 0)) return;
      if (!sceneAlertDue(s.timePos, s.duration, sceneAlertAt(segments, s.duration))) return;
      said.current = session.id;
      setShown(session.id);
      hide = window.setTimeout(() => setShown(0), NOTE_MS);
    }, 500);
    return () => {
      window.clearInterval(look);
      window.clearTimeout(hide);
      setShown(0);
    };
  }, [session.id, scene, segments]); // eslint-disable-line react-hooks/exhaustive-deps
  return scene && shown === session.id ? sceneLine(scene) : null;
}

const NOTE_MS = 14000;

export function CreditsNote({ text }: { text: string }) {
  return (
    <div className="player-note" role="status">
      {text}
    </div>
  );
}

export interface Suggestions {
  /** `idle`: not asked yet. `none`: asked, and there is nothing to offer. */
  state: 'idle' | 'loading' | 'ready' | 'none';
  items: Suggestion[];
}

const NO_SUGGESTIONS: Suggestions = { state: 'idle', items: [] };

/**
 * A few titles to offer when this one ends: asked for once, shortly before the ending (`from`
 * seconds into the video), and only when `wanted`. Tied to the session: when another video
 * starts or the player closes, a late answer is dropped and nothing of it is shown.
 */
export function useSuggestions(session: Session, wanted: boolean, from: number): Suggestions {
  const [result, setResult] = useState<{ id: number; value: Suggestions }>({ id: 0, value: NO_SUGGESTIONS });
  const due = useReached(session.id, wanted ? from - SUGGESTIONS_LEAD_SEC : Infinity);
  const asked = useRef(0);
  const alive = useRef(0);
  useEffect(() => {
    alive.current = session.id;
    return () => {
      alive.current = 0;
    };
  }, [session.id]);
  useEffect(() => {
    if (!wanted || !due || asked.current === session.id) return;
    asked.current = session.id;
    const mine = session.id;
    const t = session.target;
    setResult({ id: mine, value: { state: 'loading', items: [] } });
    void (async () => {
      let items: Suggestion[] = [];
      try {
        const id = hasTmdb() ? await tmdbNumber(session) : null;
        if (id) {
          const kind = t.type === 'movie' ? 'movie' : 'tv';
          const recs = await recommendationsFor(kind, id);
          const h = useHistory.getState();
          items = pickSuggestions(recs, {
            kind,
            self: id,
            seen: seenIn({ watched: h.watched, progress: h.progress }, (type, n) => canonicalNow(`tmdb:${n}`, type)),
            today: new Date().toISOString().slice(0, 10),
            kids: !!activeProfile()?.kids,
          });
        }
      } catch {
        // TMDB did not answer: nothing to offer, and the player goes back as it always has.
      }
      if (alive.current === mine) setResult({ id: mine, value: { state: items.length ? 'ready' : 'none', items } });
    })();
  }, [session.id, wanted, due]); // eslint-disable-line react-hooks/exhaustive-deps
  return result.id === session.id ? result.value : NO_SUGGESTIONS;
}

/** A few things to watch next, with why. Each tile plays its title; the cross takes the card away. */
export function SuggestionsCard({ items, because, onPlay, onDismiss }: { items: Suggestion[]; because: string; onPlay: (s: Suggestion) => void; onDismiss: () => void }) {
  return (
    <section className="after" aria-label={because}>
      <header className="after__head">
        <h2 className="after__because">{because}</h2>
        <button className="after__close" aria-label="Dismiss suggestions" title="Dismiss" onClick={onDismiss}>
          <X size={16} />
        </button>
      </header>
      <ul className="after__list">
        {items.map((s) => (
          <li key={`${s.type}:${s.tmdbId}`}>
            <button className="after__item" onClick={() => onPlay(s)} aria-label={`Play ${s.name}`}>
              <span className="after__thumb">
                <Img src={tmdbImage(s.backdropPath ?? s.posterPath, 'w300')} alt="" className="after__img" fallback={<span className="after__noimg">{s.name}</span>} />
                <span className="after__play" aria-hidden>
                  <Play size={15} fill="currentColor" strokeWidth={0} />
                </span>
              </span>
              <span className="after__name">{s.name}</span>
              <span className="after__sub">{[s.type === 'movie' ? 'Film' : 'Series', s.year].filter(Boolean).join(' · ')}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------- Sleep timer ----------

const sameTimer = (a: SleepTimer, b: SleepTimer) => a.kind === b.kind && (a.kind !== 'episodes' || a.left === (b as typeof a).left) && (a.kind !== 'minutes' || a.minutes === (b as typeof a).minutes);

/** The timer's menu, opened out of More. `series`: an episode is playing. `canCount`: another episode follows this one. */
export function SleepMenu({ onBack, onChosen, videoId, series, canCount }: { onBack: () => void; onChosen: () => void; videoId: string; series: boolean; canCount: boolean }) {
  const timer = useSleep((s) => s.timer);
  const choose = (t: SleepTimer) => {
    if (t.kind === 'off') useSleep.getState().cancel();
    else useSleep.getState().set(t, videoId);
    onChosen();
  };
  const item = (t: SleepTimer, label: string) => {
    const on = sameTimer(timer, t);
    return (
      <button key={label} className={`menu__item${on ? ' is-selected' : ''}`} role="menuitemradio" aria-checked={on} onClick={() => choose(t)}>
        <span className="menu__check">{on && <Check size={15} />}</span>
        <span className="menu__label">{label}</span>
      </button>
    );
  };
  return (
    <div className="menu menu--more" role="menu" onPointerDown={(e) => e.stopPropagation()}>
      <button className="menu__back" onClick={onBack} aria-label="Back from Sleep timer">
        <ChevronLeft size={17} />
        <span>Sleep timer</span>
      </button>
      {item({ kind: 'off' }, 'Off')}
      <div className="menu__divider" />
      {item({ kind: 'video' }, series ? 'After this episode' : 'When this ends')}
      {canCount && SLEEP_EPISODES.map((n) => item({ kind: 'episodes', left: n }, n === 1 ? 'After the next episode' : `After ${n} more episodes`))}
      <div className="menu__divider" />
      {SLEEP_MINUTES.map((m) => item({ kind: 'minutes', minutes: m, until: Date.now() + m * 60000 }, `In ${m} minutes`))}
    </div>
  );
}

/** What the timer will do, in a few words that stay current (the minutes count down). */
export function useSleepLabel(series: boolean): string {
  const timer = useSleep((s) => s.timer);
  const [, tick] = useState(0);
  useEffect(() => {
    if (timer.kind !== 'minutes') return;
    const id = window.setInterval(() => tick((n) => n + 1), 15000);
    return () => window.clearInterval(id);
  }, [timer]);
  return sleepLabel(timer, Date.now(), series);
}

/** The small mark in the player's top bar while a timer is set. Pressing it turns the timer off. */
export function SleepChip({ series }: { series: boolean }) {
  const label = useSleepLabel(series);
  if (!label) return null;
  return (
    <button className="player__sleep" onClick={() => useSleep.getState().cancel()} aria-label={`Sleep timer: ${label}. Press to turn it off.`} title="Sleep timer. Press to turn it off.">
      <Moon size={14} />
      <span>{label}</span>
    </button>
  );
}

/** Playback was stopped by the timer. The person can carry on, or leave. */
export function SleepNotice({ fired, series, hasNext, onResume, onNext, onStop }: { fired: SleepFired; series: boolean; hasNext: boolean; onResume: () => void; onNext: () => void; onStop: () => void }) {
  return (
    <div className="player-sleep" role="dialog" aria-label="Sleep timer">
      <Moon size={18} className="player-sleep__icon" />
      <div className="player-sleep__text">
        <span className="player-sleep__title">Sleep timer</span>
        <span className="player-sleep__detail">{fired === 'time' ? 'Paused here, and your place is saved.' : series ? 'Stopped after this episode.' : 'Stopped at the end.'}</span>
      </div>
      <div className="player-sleep__actions">
        {fired === 'time' && (
          <Button variant="primary" size="sm" onClick={onResume}>
            Keep watching
          </Button>
        )}
        {fired === 'end' && hasNext && (
          <Button variant="primary" size="sm" onClick={onNext}>
            Play next episode
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={onStop}>
          {fired === 'time' ? 'Stop' : 'Back'}
        </Button>
      </div>
    </div>
  );
}
