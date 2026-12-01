// IMDb's trailer file as a silent picture layer, in a plain <video>: no controls, nothing of anyone
// else's player over it. TrailerFrame chooses it over YouTube when IMDb has the trailer, and
// draws the sound controls; this only plays.

import { useEffect, useRef, useState } from 'react';
import type { ImdbTrailer } from '../meta/imdbTrailer';
import type { TrailerEnd } from './TrailerFrame';

/** A trailer that was playing and has not moved on for this long is told to play again; for twice as long, it is given up on. */
const STALL_MS = 6000;
/** The picture fades out this long before the file ends, and whoever shows it carries on once it has. */
const FADE_MS = 700;

/**
 * Where a trailer of `runtime` seconds starts: two seconds in, past the black most open with. A
 * short one (a teaser, a spot) from its start, and one whose length is not known as well. A
 * rating card after that is seen and skipped (`classifyFrame`).
 */
export function trailerStart(runtime: number | undefined): number {
  if (!runtime || !Number.isFinite(runtime) || runtime < 60) return 0;
  return 2;
}

/** The size a picture is looked at in (`classifyFrame`). */
const SAMPLE_W = 32;
const SAMPLE_H = 18;
/** A rating card is skipped this far at a time, and this many times at most. */
const CARD_SKIP_S = 1.5;
const MAX_SKIPS = 6;
/** A picture still black after this long playing is shown anyway (a trailer that opens in the dark). */
const DARK_WAIT_S = 2.5;

/**
 * What a picture is, from its pixels (RGBA, a small copy of it): one of the rating cards older
 * trailers open with ("The following preview has been approved...": the lit part of the picture
 * nearly all green, or red for a restricted one, often between black bars), black, or the
 * trailer itself.
 */
export function classifyFrame(rgba: ArrayLike<number>): 'card' | 'dark' | 'picture' {
  let n = 0;
  let lit = 0;
  let green = 0;
  let red = 0;
  let light = 0;
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    n++;
    light += y;
    if (y < 20) continue;
    lit++;
    if (g > 100 && g > r * 1.8 && g > b * 1.8) green++;
    if (r > 100 && r > g * 2.2 && r > b * 2.2) red++;
  }
  if (!n) return 'picture';
  if (lit / n >= 0.15 && (green / lit > 0.6 || red / lit > 0.6)) return 'card';
  return light / n < 10 ? 'dark' : 'picture';
}

/** The size the black bars of a picture are measured in (`barZoom`): one row is 1/36 of its height. */
const BARS_W = 64;
const BARS_H = 36;
/** No more than this: a picture that seems to need more is not a letterboxed one. */
const MAX_ZOOM = 1.4;

/**
 * How much larger than "cover" a picture is drawn so that black bars baked into the file (a
 * 2.39:1 film in a 16:9 file) fall outside a box of `box` size. `rows` is the brightness (0..255)
 * of each row of the picture, top to bottom. Bars count only when there is black at the top and
 * the bottom alike, two rows or more (a night sky over a lit street is not a bar); the thinner of
 * the two is taken. 1 when there are none, or the box already crops them.
 */
export function barZoom(rows: readonly number[], video: { width: number; height: number }, box: { width: number; height: number }): number {
  const n = rows.length;
  if (!n || video.width <= 0 || video.height <= 0 || box.width <= 0 || box.height <= 0) return 1;
  const dark = (l: number) => l < 6;
  let top = 0;
  while (top < n && dark(rows[top])) top++;
  let bottom = 0;
  while (bottom < n - top && dark(rows[n - 1 - bottom])) bottom++;
  const bar = Math.min(top, bottom);
  if (bar < 2 || Math.abs(top - bottom) > 1 || top + bottom >= n) return 1;
  // "cover" scales the whole file to this; the picture inside it is this much of its height.
  const cover = Math.max(box.width / video.width, box.height / video.height);
  const picture = video.height * cover * (1 - (2 * bar) / n);
  const zoom = box.height / picture;
  return zoom <= 1 ? 1 : Math.min(MAX_ZOOM, Math.round(zoom * 100) / 100);
}

/** A file's shape (width over height), rounded; undefined until it is known, or when it is not believable. */
export function fileAspect(width: number, height: number): number | undefined {
  if (!(width > 0) || !(height > 0)) return undefined;
  const aspect = width / height;
  return aspect >= 0.5 && aspect <= 4 ? Math.round(aspect * 10000) / 10000 : undefined;
}

/**
 * How much larger than "cover" a file whose bars cannot be measured is drawn so that the black
 * above and below a film of `film` shape (2.39), cut inside a file of `file` shape (16:9), falls
 * outside a picture of `box` shape. 1 when there is none to hide, or the box crops it already; never
 * more than MAX_ZOOM.
 */
export function letterboxZoom(film: number | undefined, file: number | undefined, box: number): number {
  if (!film || !file || !(box > 0) || film <= file) return 1;
  const zoom = film / Math.max(box, file);
  return zoom <= 1 ? 1 : Math.min(MAX_ZOOM, Math.round(zoom * 100) / 100);
}

/**
 * The shape of the picture a trailer is shown in, which its box covers (trailer.css): the banner
 * it fills, or a preview's 16:9 picture. Only its shape counts.
 */
function shownArea(v: HTMLVideoElement): { width: number; height: number } {
  const parent = v.parentElement;
  if (v.classList.contains('hero__trailer') && parent && parent.clientWidth > 0 && parent.clientHeight > 0) return { width: parent.clientWidth, height: parent.clientHeight };
  return { width: 16, height: 9 };
}

/**
 * Whether a file's pictures can be read by the page (for `classifyFrame`). IMDb's older files
 * (`/vi…/<numbers>-<code>-<numbers>.mp4`) allow any page to; its newer ones (`/mc/vi…/vi…_720p.mp4`)
 * send no such permission, and asking for one would stop them playing at all. Older trailers,
 * the ones with rating cards, are the older files.
 */
export function picturesReadable(url: string): boolean {
  return !/^https:\/\/[^/]+\/mc\//.test(url);
}

/**
 * Whether the picture is wanted on screen and playing now: let go (not `hold`), not told to wait
 * (`paused`), and the window is not hidden.
 */
export function shouldPlay(hold: boolean, paused: boolean, hidden: boolean): boolean {
  return !hold && !paused && !hidden;
}

interface Props {
  file: ImdbTrailer;
  name: string;
  className: string;
  paused: boolean;
  /** Loads, and waits at its start out of sight, until it is let go. */
  hold: boolean;
  sound: boolean;
  /** 1..100. */
  volume: number;
  giveUpMs: number;
  onShown: () => void;
  onEnded: (why: TrailerEnd) => void;
}

export function TrailerVideo({ file, name, className, paused, hold, sound, volume, giveUpMs, onShown, onEnded }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const [visible, setVisible] = useState(false);
  const shown = useRef(onShown);
  shown.current = onShown;
  const ended = useRef(onEnded);
  ended.current = onEnded;
  const wanted = useRef<() => boolean>(() => false);
  wanted.current = () => shouldPlay(hold, paused, document.hidden);
  const voice = useRef({ sound, volume });
  voice.current = { sound, volume };
  // Set by the player's effect: plays or waits, as `wanted` now says.
  const sync = useRef<() => void>(() => undefined);
  const revealed = useRef(false);
  const start = trailerStart(file.runtime);
  // Asked for so its pictures can be read (`picturesReadable`); asked for again plainly if that is refused.
  const [readable, setReadable] = useState(() => picturesReadable(file.url));
  const readableRef = useRef(readable);
  readableRef.current = readable;
  const askedAgain = useRef(false);

  useEffect(() => {
    const v = video.current;
    if (!v) return;
    v.muted = true;
    let over = false;
    let fade: number | undefined;
    // When it last showed life: made, playing, or its time moved on.
    let alive = Date.now();
    let played = false;
    let lastTime = -1;
    let nudged = false;
    const end = (why: TrailerEnd) => {
      if (over) return;
      over = true;
      v.pause();
      ended.current(why);
    };
    const reveal = () => {
      if (over || revealed.current || !wanted.current()) return;
      revealed.current = true;
      v.volume = voice.current.volume / 100;
      v.muted = !voice.current.sound;
      setVisible(true);
      shown.current();
    };
    sync.current = () => {
      if (over) return;
      if (!wanted.current()) return void v.pause();
      // Heard only once it is seen.
      if (revealed.current) v.muted = !voice.current.sound;
      // Refused (no picture to play, or the file is gone): the error event says which, the watch below the rest.
      void v.play().catch(() => undefined);
    };
    // Shown on the first picture actually drawn after it starts playing, not on a timer: once it
    // is the trailer itself. A rating card is skipped; black is waited out, for a moment.
    const sample = document.createElement('canvas');
    sample.width = SAMPLE_W;
    sample.height = SAMPLE_H;
    const pen = sample.getContext('2d', { willReadFrequently: true });
    let skips = 0;
    let firstAt: number | undefined;
    let looking = false;
    const look = () => {
      looking = false;
      if (over || revealed.current) return;
      let kind: ReturnType<typeof classifyFrame> = 'picture';
      try {
        pen?.drawImage(v, 0, 0, SAMPLE_W, SAMPLE_H);
        if (pen) kind = classifyFrame(pen.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data);
      } catch {
        /* the picture cannot be read here: it is shown as it is */
      }
      firstAt ??= v.currentTime;
      if (kind === 'card' && skips < MAX_SKIPS) {
        skips++;
        v.currentTime += CARD_SKIP_S;
        return void watchFrames();
      }
      if (kind === 'dark' && v.currentTime - firstAt < DARK_WAIT_S) return void watchFrames();
      if (kind === 'picture') fitBars();
      reveal();
    };
    // Black bars baked into the file are drawn outside the picture (barZoom), measured on the first picture shown.
    const fitBars = () => {
      if (!pen) return;
      try {
        sample.width = BARS_W;
        sample.height = BARS_H;
        pen.drawImage(v, 0, 0, BARS_W, BARS_H);
        const d = pen.getImageData(0, 0, BARS_W, BARS_H).data;
        const rows: number[] = [];
        for (let y = 0; y < BARS_H; y++) {
          let sum = 0;
          for (let x = 0; x < BARS_W; x++) sum += d[(y * BARS_W + x) * 4] + d[(y * BARS_W + x) * 4 + 1] + d[(y * BARS_W + x) * 4 + 2];
          rows.push(sum / (BARS_W * 3));
        }
        const zoom = barZoom(rows, { width: v.videoWidth, height: v.videoHeight }, shownArea(v));
        if (zoom > 1) v.style.setProperty('--trailer-zoom', String(zoom));
      } catch {
        /* the picture cannot be read here: drawn as it is */
      } finally {
        sample.width = SAMPLE_W;
        sample.height = SAMPLE_H;
      }
    };
    const rv = v as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number };
    const watchFrames = () => {
      if (looking || over || revealed.current) return;
      looking = true;
      if (rv.requestVideoFrameCallback) rv.requestVideoFrameCallback(look);
      else window.setTimeout(look, 100);
    };
    // The box takes the file's own shape (trailer.css), so the picture is never squeezed into another.
    // A file whose pictures cannot be read for black bars (`picturesReadable`) is drawn larger by
    // what IMDb says of the film's shape instead.
    const onMeta = () => {
      const aspect = fileAspect(v.videoWidth, v.videoHeight);
      if (aspect) v.style.setProperty('--trailer-aspect', String(aspect));
      if (readableRef.current) return;
      const area = shownArea(v);
      const zoom = letterboxZoom(file.filmAspect, aspect, area.width / area.height);
      if (zoom > 1) v.style.setProperty('--trailer-zoom', String(zoom));
    };
    const onPlaying = () => {
      played = true;
      alive = Date.now();
      watchFrames();
    };
    const onTime = () => {
      if (v.currentTime === lastTime) return;
      lastTime = v.currentTime;
      alive = Date.now();
      nudged = false;
      // Out just before the end: the picture fades, then whoever shows it carries on without.
      if (fade === undefined && Number.isFinite(v.duration) && v.duration > 0 && v.currentTime >= v.duration - FADE_MS / 1000 - 0.25) {
        setVisible(false);
        fade = window.setTimeout(() => end('ended'), FADE_MS);
      }
    };
    const onEnd = () => end('ended');
    const onError = () => {
      // Refused for being asked to let its pictures be read: asked for again plainly (no rating-card check then).
      if (readableRef.current && !played && !askedAgain.current) {
        askedAgain.current = true;
        alive = Date.now();
        return void setReadable(false);
      }
      end('failed');
    };
    v.addEventListener('loadedmetadata', onMeta);
    v.addEventListener('playing', onPlaying);
    v.addEventListener('timeupdate', onTime);
    v.addEventListener('ended', onEnd);
    v.addEventListener('error', onError);
    const onVisibility = () => sync.current();
    document.addEventListener('visibilitychange', onVisibility);
    // A file that never starts, or starts and then stops by itself, must not hold whoever shows
    // it for good. Nothing is expected of it while it is told to wait.
    const watch = window.setInterval(() => {
      if (over) return;
      if (!wanted.current()) return void (alive = Date.now());
      const quiet = Date.now() - alive;
      if (!played) {
        if (quiet > giveUpMs) end('failed');
      } else if (quiet > STALL_MS * 2) end('failed');
      else if (quiet > STALL_MS && !nudged) {
        nudged = true;
        void v.play().catch(() => undefined);
      }
    }, 1000);
    sync.current();
    return () => {
      over = true;
      v.removeEventListener('loadedmetadata', onMeta);
      v.removeEventListener('playing', onPlaying);
      v.removeEventListener('timeupdate', onTime);
      v.removeEventListener('ended', onEnd);
      v.removeEventListener('error', onError);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(watch);
      window.clearTimeout(fade);
      sync.current = () => undefined;
      // Stops the download as well as the picture.
      v.pause();
      v.removeAttribute('src');
      v.load();
    };
    // One file per player: another is a new player (a new `key`).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Let go, told to wait, or back in sight.
  useEffect(() => sync.current(), [hold, paused]);

  // Asked for again plainly (see `readable`).
  useEffect(() => {
    const v = video.current;
    if (readable || !askedAgain.current || !v) return;
    v.load();
    sync.current();
  }, [readable]);

  // The sound controls, once it is heard at all.
  useEffect(() => {
    const v = video.current;
    if (!v || !revealed.current) return;
    v.volume = volume / 100;
    v.muted = !sound;
  }, [sound, volume]);

  return (
    <video
      ref={video}
      className={`${className} trailer-file ${readable ? '' : 'trailer-file--unmeasured'} ${visible ? 'is-visible' : ''} ${paused ? 'is-paused' : ''}`}
      // From `start` (see trailerStart): the browser asks for the file from there.
      src={start ? `${file.url}#t=${start}` : file.url}
      aria-label={`${name} trailer`}
      // So a rating card can be seen (see `picturesReadable`).
      crossOrigin={readable ? 'anonymous' : undefined}
      preload="auto"
      muted
      playsInline
      disablePictureInPicture
      tabIndex={-1}
    />
  );
}
