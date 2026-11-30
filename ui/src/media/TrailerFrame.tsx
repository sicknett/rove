// A title's trailer as a silent picture layer: the Home banner's, and the one in a poster's hover
// preview. Whoever shows it gives the frame its class (size and place) and draws its own controls.

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { rememberTrailerSound, trailerStartsWithSound } from './trailerSound';

const YT_ORIGIN = 'https://www.youtube-nocookie.com';
const VOLUME_KEY = 'rove.trailerVolume';
/** YouTube draws its own buttons over the picture while a video starts; the trailer stays hidden until they are gone. */
const REVEAL_AFTER_PLAYING_MS = 3200;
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
  /** The YouTube video. */
  id: string;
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
  /** The trailer played to its end, or never started. */
  onEnded: () => void;
  /** Sound controls, drawn beside the frame while the picture shows. */
  controls?: (sound: TrailerSound) => React.ReactNode;
}

/**
 * A trailer with nothing of YouTube's own interface showing: no playlist (so no previous/next),
 * no controls, and the frame is only faded in once the video is really playing. The page talks
 * to the player through YouTube's frame messages (sound on and off, "it ended").
 */
export function TrailerFrame({ id, name, paused, className, solo = false, onShown, onEnded, controls }: Props) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [visible, setVisible] = useState(false);
  const [sound, setSound] = useState(trailerStartsWithSound);
  const soundRef = useRef(sound);
  soundRef.current = sound;
  const [volume, setVolume] = useState(trailerVolume);
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const shown = useRef(onShown);
  shown.current = onShown;
  const ended = useRef(onEnded);
  ended.current = onEnded;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    if (!solo) return;
    setSolo(true);
    return () => setSolo(false);
  }, [solo]);

  const command = (func: string, args: unknown[] = []) => frame.current?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args }), YT_ORIGIN);

  useEffect(() => {
    let reveal: number | undefined;
    let over = false;
    const end = () => {
      if (over) return;
      over = true;
      ended.current();
    };
    // When the player last showed life: the frame was made, it reported playing, or its time moved on.
    let alive = Date.now();
    let lastTime = -1;
    let nudged = false;
    // The banner waits for its trailer and has no other way on: a player that never starts, or
    // starts and then stops by itself (stalled, paused by the system, failed), must not hold it
    // for good. While the trailer is told to wait (`paused`) nothing is expected of it, nor
    // while the window is minimized or hidden (the browser itself holds silent video then).
    const watch = window.setInterval(() => {
      if (pausedRef.current || document.hidden) return void (alive = Date.now());
      const quiet = Date.now() - alive;
      if (reveal === undefined) {
        // No picture after a good while (blocked, removed, offline): whoever shows it carries on without.
        if (quiet > GIVE_UP_MS) end();
      } else if (quiet > STALL_MS * 2) end();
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
      if (data.event === 'onError') return end();
      const info = data.event === 'infoDelivery' ? (data.info as { playerState?: number; currentTime?: number } | null) : null;
      if (typeof info?.currentTime === 'number' && info.currentTime !== lastTime) {
        lastTime = info.currentTime;
        alive = Date.now();
        nudged = false;
      }
      const state = data.event === 'onStateChange' ? data.info : info?.playerState;
      if (state === 1) {
        // It was told to wait before it was ready to listen (the screen was left, or scrolled
        // away, while the frame loaded) and has started regardless: told again, now that it hears.
        if (pausedRef.current) return void command('pauseVideo');
        alive = Date.now();
        if (reveal !== undefined) return;
        if (soundRef.current) {
          command('setVolume', [volumeRef.current]);
          command('unMute');
        }
        reveal = window.setTimeout(() => {
          setVisible(true);
          shown.current?.();
        }, REVEAL_AFTER_PLAYING_MS);
      } else if (state === 0) {
        end();
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      window.clearTimeout(reveal);
      window.clearInterval(watch);
    };
  }, []);

  const toggleSound = () => {
    const next = !sound;
    setSound(next);
    rememberTrailerSound(next);
    if (next) command('setVolume', [volume]);
    command(next ? 'unMute' : 'mute');
  };

  const changeVolume = (v: number) => {
    setVolume(v);
    try {
      localStorage.setItem(VOLUME_KEY, String(v));
    } catch {
      /* remembered for this run only */
    }
    command('setVolume', [v]);
    // Moving the slider is asking for sound.
    if (!sound && v > 0) {
      setSound(true);
      rememberTrailerSound(true);
      command('unMute');
    }
  };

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
    <>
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
      {visible && !paused && controls?.({ sound, volume, toggleSound, changeVolume })}
    </>
  );
}
