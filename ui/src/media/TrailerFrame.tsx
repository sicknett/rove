// A title's trailer as a silent picture layer: the Home banner's, and the one in a poster's hover
// preview. Whoever shows it gives the frame its class (size and place) and draws its own controls.
//
// Given the title's IMDb id it plays IMDb's own copy of the trailer, a plain video file
// (TrailerVideo), and YouTube's embedded player only when IMDb has none or its file will not
// play (trailerSource.ts). Without an IMDb id (a clip picked on a title's page) it is YouTube's.

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { forgetImdbTrailer, imdbTrailer, peekImdbTrailer, type ImdbTrailer, type TrailerSize } from '../meta/imdbTrailer';
import { chooseTrailerSource } from './trailerSource';
import { rememberTrailerSound, trailerStartsWithSound } from './trailerSound';
import { TrailerVideo } from './TrailerVideo';
import './trailer.css';

const YT_ORIGIN = 'https://www.youtube-nocookie.com';
const VOLUME_KEY = 'rove.trailerVolume';
/** YouTube draws its own buttons over the picture while a video starts; the trailer stays hidden until they are gone. */
const REVEAL_AFTER_PLAYING_MS = 3200;
/**
 * The same, to the last of them. However the frame is made, YouTube shows a pause button in the
 * middle of the picture for a while after any video starts (with its title along the top, "More
 * videos" and its logo along the foot); it goes 3.75 to 4 seconds after the player says it is
 * playing. Only a frame cropped clear of the top and the foot (a hover preview's) can rely on this.
 */
export const CLEAR_AFTER_PLAYING_MS = 4000;
/** A trailer that has not started by now is given up on. */
const GIVE_UP_MS = 14000;
/** A trailer that was playing and has shown no life for this long is told to play again; for twice as long, it is given up on. */
const STALL_MS = 6000;
/** Out of 100. Trailers are mastered loud, and this is background sound on a menu. */
const DEFAULT_VOLUME = 12;

function trailerVolume(): number {
  try {
    const v = Number(localStorage.getItem(VOLUME_KEY));
    return Number.isFinite(v) && v > 0 && v <= 100 ? v : DEFAULT_VOLUME;
  } catch {
    return DEFAULT_VOLUME;
  }
}

// Two trailers never play at once. One shown with `solo` (a hover preview, which the pointer is
// on) has the stage while it is there; the banner asks here and waits as if it were out of sight.
let solos = 0;
const soloListeners = new Set<() => void>();
const onSolo = (fn: () => void) => (soloListeners.add(fn), () => void soloListeners.delete(fn));
const anySolo = () => solos > 0;
function setSolo(on: boolean) {
  solos += on ? 1 : -1;
  soloListeners.forEach((fn) => fn());
}

/** A trailer shown with `solo` is on screen: any other should wait (pass it `paused`). */
export function useSoloTrailer(): boolean {
  return useSyncExternalStore(onSolo, anySolo);
}

// Videos that could not be played this run (removed, not allowed in other pages, not shown where
// the person is, or stuck): a hover preview does not try them again until ROVE is restarted.
const failed = new Set<string>();

/** This video could not be played (it said so, never started, or got stuck). */
export function rememberTrailerFailed(id: string) {
  failed.add(id);
}

/** This video failed earlier in this run. */
export function trailerFailedBefore(id: string): boolean {
  return failed.has(id);
}

/** For tests: as when ROVE has just started. */
export function forgetFailedTrailers() {
  failed.clear();
}

/**
 * Where a trailer of `duration` seconds is stopped when its end is not wanted (`endEarly`): before
 * the last part of it, where YouTube lays its "end screen" (other videos, a subscribe button) over
 * the picture. The last 20 seconds of a long one, the last quarter of a short one; nothing is
 * cut while the length is not known.
 */
export function trailerCutoff(duration: number | undefined): number {
  if (!duration || !Number.isFinite(duration) || duration <= 0) return Infinity;
  return duration - Math.min(20, duration / 4);
}

/** Why a trailer is over: it played (to its end, or to its cutoff), or it could not be played. */
export type TrailerEnd = 'ended' | 'failed';

/**
 * When the picture of a frame told to wait (`hold`) can be shown: once it has been playing for
 * `revealAfterMs` and it is no longer held. Milliseconds from `now`; undefined while it is not
 * playing yet, or still held.
 */
export function revealDelay(playingAt: number | undefined, held: boolean, revealAfterMs: number, now: number): number | undefined {
  if (playingAt === undefined || held) return undefined;
  return Math.max(0, playingAt + revealAfterMs - now);
}

/** What a trailer's controls are drawn from (see `controls`). */
export interface TrailerSound {
  /** Sound is on. How a trailer starts is a setting (trailerSound.ts); the button's choice holds for the trailers after it. */
  sound: boolean;
  /** 1..100, remembered. */
  volume: number;
  toggleSound: () => void;
  changeVolume: (v: number) => void;
}

interface Props {
  /** The YouTube video: the trailer when there is no IMDb file to play. */
  id?: string;
  /**
   * The title on IMDb: its trailer is played from IMDb's own file when IMDb has one. The frame
   * is made again (a new `key`) for another title.
   */
  imdbId?: string;
  /** What the IMDb file is chosen for: a hover preview's picture (`card`, the default) or the banner's. */
  size?: TrailerSize;
  /** The title's name, for the frame's label. */
  name: string;
  /** Scrolled away or behind another screen: the video waits, and carries on when it is back. */
  paused: boolean;
  /** The frame's class. It is given `is-visible` once the picture shows, and `is-paused` while it waits. */
  className: string;
  /** This one has the stage: `useSoloTrailer` is true for the others while it is there. */
  solo?: boolean;
  /** The picture is on screen (not just loading). */
  onShown?: () => void;
  /** The trailer played to its end ('ended'), or never started, failed or got stuck ('failed'). */
  onEnded: (why: TrailerEnd) => void;
  /** Sound controls, drawn beside the frame while the picture shows. */
  controls?: (sound: TrailerSound) => React.ReactNode;
  /**
   * Not to be seen or heard yet: the video loads, hidden and silent, so that it is under way by
   * the time it is let go (a hover preview that is about to open). YouTube's starts playing
   * meanwhile; IMDb's file waits at its start, and starts from there in a moment when let go.
   */
  hold?: boolean;
  /** How long after YouTube's player starts playing its picture is shown (IMDb's file shows on its first picture). */
  revealAfterMs?: number;
  /** A trailer that has not started by then is given up on. */
  giveUpMs?: number;
  /** Stopped before YouTube's end screen (see `trailerCutoff`), and no captions. */
  endEarly?: boolean;
}

/** What failed IMDb files are remembered by (`rememberTrailerFailed`): the title's IMDb id. */
const imdbFailKey = (imdbId: string) => `imdb:${imdbId}`;

/**
 * Whether a title has a trailer worth starting a frame for: a YouTube video that has not failed
 * this run, or an IMDb id whose file has not (IMDb may still turn out to have none: the frame is
 * then over at once, quietly).
 */
export function trailerToTry(youtubeId: string | undefined, imdbId: string | undefined): boolean {
  return (!!youtubeId && !trailerFailedBefore(youtubeId)) || (!!imdbId && !trailerFailedBefore(imdbFailKey(imdbId)));
}

/**
 * What IMDb has for a title (asked once, then kept: meta/imdbTrailer.ts): its trailer, null for
 * none, undefined while it has not answered. Nothing is asked without an id.
 */
export function useImdbTrailer(imdbId: string | undefined, size: TrailerSize): ImdbTrailer | null | undefined {
  const usable = !!imdbId && !trailerFailedBefore(imdbFailKey(imdbId));
  const [answer, setAnswer] = useState<{ for: string; trailer: ImdbTrailer | null } | undefined>();
  const known = usable ? (answer?.for === `${imdbId}|${size}` ? answer.trailer : peekImdbTrailer(imdbId, size)) : null;
  useEffect(() => {
    if (!usable || known !== undefined) return;
    let live = true;
    void imdbTrailer(imdbId, size).then((trailer) => live && setAnswer({ for: `${imdbId}|${size}`, trailer }));
    return () => void (live = false);
  }, [usable, known, imdbId, size]);
  return known;
}

/**
 * The trailer, from IMDb's file when there is one and YouTube's player otherwise (see the top of
 * this file). It holds what both share: the stage (`solo`), the sound and its controls, and
 * the fallback from IMDb's file to YouTube when the file will not play before it was ever seen.
 * Nothing at all is shown while IMDb is asked (a fraction of a second, usually while a preview
 * is being made ready); with nothing to play, it is over at once (`onEnded('failed')`).
 */
export function TrailerFrame({ id, imdbId, size = 'card', name, paused, className, solo = false, onShown, onEnded, controls, hold = false, revealAfterMs = REVEAL_AFTER_PLAYING_MS, giveUpMs = GIVE_UP_MS, endEarly = false }: Props) {
  const [sound, setSound] = useState(trailerStartsWithSound);
  const [volume, setVolume] = useState(trailerVolume);
  const [visible, setVisible] = useState(false);
  // IMDb's file would not play: YouTube's from now on, for this title, for the rest of the run.
  const [imdbBroke, setImdbBroke] = useState(false);
  const askingImdb = !!imdbId && !imdbBroke && !trailerFailedBefore(imdbFailKey(imdbId));
  const imdb = useImdbTrailer(askingImdb ? imdbId : undefined, size);
  const ended = useRef(onEnded);
  ended.current = onEnded;

  useEffect(() => {
    if (!solo) return;
    setSolo(true);
    return () => setSolo(false);
  }, [solo]);

  const source = chooseTrailerSource({ imdb, askingImdb, youtubeId: id, size });

  // Nothing to play: over before it began, and quietly.
  const none = source.kind === 'none';
  useEffect(() => {
    if (none) ended.current('failed');
  }, [none]);

  const show = () => {
    setVisible(true);
    onShown?.();
  };

  const imdbEnded = (why: TrailerEnd) => {
    if (why === 'failed' && imdbId) {
      rememberTrailerFailed(imdbFailKey(imdbId));
      // Its address may have gone stale: IMDb is asked afresh the next time the title comes up.
      forgetImdbTrailer(imdbId);
      // Never seen: YouTube's copy takes its place, if there is one, without the trailer being over.
      if (!visible) return void setImdbBroke(true);
    }
    setVisible(false);
    ended.current(why);
  };

  const toggleSound = () => {
    const next = !sound;
    setSound(next);
    rememberTrailerSound(next);
  };

  const changeVolume = (v: number) => {
    setVolume(v);
    try {
      localStorage.setItem(VOLUME_KEY, String(v));
    } catch {
      /* remembered for this run only */
    }
    // Moving the slider is asking for sound.
    if (!sound && v > 0) {
      setSound(true);
      rememberTrailerSound(true);
    }
  };

  let player: React.ReactNode = null;
  if (source.kind === 'imdb') {
    player = <TrailerVideo key={source.file.url} file={source.file} name={name} className={className} paused={paused} hold={hold} sound={sound} volume={volume} giveUpMs={giveUpMs} onShown={show} onEnded={imdbEnded} />;
  } else if (source.kind === 'youtube') {
    player = (
      <YouTubeFrame
        key={source.id}
        id={source.id}
        name={name}
        paused={paused}
        className={className}
        hold={hold}
        sound={sound}
        volume={volume}
        revealAfterMs={revealAfterMs}
        giveUpMs={giveUpMs}
        endEarly={endEarly}
        onShown={show}
        onEnded={(why) => ended.current(why)}
      />
    );
  }
  return (
    <>
      {player}
      {visible && !paused && controls?.({ sound, volume, toggleSound, changeVolume })}
    </>
  );
}

interface YouTubeProps {
  id: string;
  name: string;
  paused: boolean;
  className: string;
  hold: boolean;
  sound: boolean;
  volume: number;
  revealAfterMs: number;
  giveUpMs: number;
  endEarly: boolean;
  onShown: () => void;
  onEnded: (why: TrailerEnd) => void;
}

/**
 * A trailer with nothing of YouTube's own interface showing: no playlist (so no previous/next),
 * no controls, and the frame is only faded in once the video is really playing. The page talks
 * to the player through YouTube's frame messages (sound on and off, "it ended").
 */
function YouTubeFrame({ id, name, paused, className, hold, sound, volume, revealAfterMs, giveUpMs, endEarly, onShown, onEnded }: YouTubeProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [visible, setVisible] = useState(false);
  const soundRef = useRef(sound);
  soundRef.current = sound;
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const shown = useRef(onShown);
  shown.current = onShown;
  const ended = useRef(onEnded);
  ended.current = onEnded;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const holdRef = useRef(hold);
  holdRef.current = hold;
  // Set by the player's effect: shows the picture (and lets the sound on) once it may.
  const release = useRef<() => void>(() => undefined);
  // It has been let go: the sound controls reach the player from then on.
  const released = useRef(false);

  const command = (func: string, args: unknown[] = []) => frame.current?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args }), YT_ORIGIN);

  useEffect(() => {
    let reveal: number | undefined;
    // When it first reported playing (the picture is shown a while after: `revealAfterMs`).
    let playingAt: number | undefined;
    let voiced = false;
    let over = false;
    let fade: number | undefined;
    const end = (why: TrailerEnd) => {
      if (over) return;
      over = true;
      if (why === 'failed') rememberTrailerFailed(id);
      ended.current(why);
    };
    // Lets the sound on (when it is wanted) and shows the picture, once it is playing and not held.
    release.current = () => {
      if (over || reveal !== undefined) return;
      const wait = revealDelay(playingAt, holdRef.current, revealAfterMs, Date.now());
      if (wait === undefined) return;
      released.current = true;
      if (soundRef.current && !voiced) {
        voiced = true;
        command('setVolume', [volumeRef.current]);
        command('unMute');
      }
      reveal = window.setTimeout(() => {
        setVisible(true);
        shown.current?.();
      }, wait);
    };
    // When the player last showed life: the frame was made, it reported playing, or its time moved on.
    let alive = Date.now();
    let lastTime = -1;
    let duration: number | undefined;
    let nudged = false;
    // The banner waits for its trailer and has no other way on: a player that never starts, or
    // starts and then stops by itself (stalled, paused by the system, failed), must not hold it
    // for good. While the trailer is told to wait (`paused`) nothing is expected of it, nor
    // while the window is minimized or hidden (the browser itself holds silent video then).
    const watch = window.setInterval(() => {
      if (pausedRef.current || document.hidden) return void (alive = Date.now());
      const quiet = Date.now() - alive;
      if (playingAt === undefined) {
        // No picture after a good while (blocked, removed, offline): whoever shows it carries on without.
        if (quiet > giveUpMs) end('failed');
      } else if (quiet > STALL_MS * 2) end('failed');
      else if (quiet > STALL_MS && !nudged) {
        nudged = true;
        command('playVideo');
      }
    }, 1000);
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== YT_ORIGIN || e.source !== frame.current?.contentWindow || typeof e.data !== 'string') return;
      let data: { event?: string; info?: unknown };
      try {
        data = JSON.parse(e.data) as { event?: string; info?: unknown };
      } catch {
        return;
      }
      // The video cannot be played here (removed, or its owner does not allow it in other pages).
      if (data.event === 'onError') return end('failed');
      const info = data.event === 'infoDelivery' ? (data.info as { playerState?: number; currentTime?: number; duration?: number } | null) : null;
      if (typeof info?.currentTime === 'number' && info.currentTime !== lastTime) {
        lastTime = info.currentTime;
        alive = Date.now();
        nudged = false;
        // Out before the end screen: the picture fades, then whoever shows it carries on without.
        if (endEarly && fade === undefined && lastTime >= trailerCutoff(duration)) {
          setVisible(false);
          fade = window.setTimeout(() => end('ended'), 700);
        }
      }
      if (typeof info?.duration === 'number' && info.duration > 0) duration = info.duration;
      const state = data.event === 'onStateChange' ? data.info : info?.playerState;
      if (state === 1) {
        // It was told to wait before it was ready to listen (the screen was left, or scrolled
        // away, while the frame loaded) and has started regardless: told again, now that it hears.
        if (pausedRef.current) return void command('pauseVideo');
        alive = Date.now();
        if (playingAt !== undefined) return;
        playingAt = Date.now();
        // Captions would fall in the visible part of a cropped frame: not loaded at all.
        if (endEarly) command('unloadModule', ['captions']);
        release.current();
      } else if (state === 0) {
        end('ended');
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      window.clearTimeout(reveal);
      window.clearTimeout(fade);
      window.clearInterval(watch);
      release.current = () => undefined;
    };
    // One player per frame: the frame is made again (a new `key`) for another video.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Let go: shown (and heard) as soon as it has been playing long enough.
  useEffect(() => {
    if (!hold) release.current();
  }, [hold]);

  // The sound controls (TrailerFrame's), once it has been let go.
  const lastVoice = useRef({ sound, volume });
  useEffect(() => {
    const before = lastVoice.current;
    lastVoice.current = { sound, volume };
    if (!released.current) return;
    if (sound && (volume !== before.volume || !before.sound)) command('setVolume', [volume]);
    if (sound !== before.sound) command(sound ? 'unMute' : 'mute');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sound, volume]);

  // Out of sight the video waits, and carries on when it is back.
  const started = useRef(false);
  useEffect(() => {
    if (!started.current) {
      started.current = true;
      if (!paused) return;
    }
    command(paused ? 'pauseVideo' : 'playVideo');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused]);

  return (
    <iframe
      ref={frame}
      className={`${className} ${visible ? 'is-visible' : ''} ${paused ? 'is-paused' : ''}`}
      title={`${name} trailer`}
      src={`${YT_ORIGIN}/embed/${id}?autoplay=1&mute=1&controls=0&rel=0&playsinline=1&iv_load_policy=3&disablekb=1&fs=0&enablejsapi=1&origin=${encodeURIComponent(window.location.origin)}`}
      allow="autoplay; encrypted-media"
      tabIndex={-1}
      // The player only reports its state to a page that has said it is listening.
      onLoad={() => frame.current?.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), YT_ORIGIN)}
    />
  );
}
