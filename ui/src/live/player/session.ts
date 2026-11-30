// The live player's own session: starting a channel in mpv, following what mpv reports, getting
// a channel back when its stream drops, and putting mpv back as films expect it when Live TV is
// left. It talks to the shell's bridge directly and shares nothing with the film player but mpv
// itself, so the two are kept from ever driving it at once: starting a channel stops a film that
// is playing, and a film starting ends the live session without touching what the film has set.

import { create } from 'zustand';
import { appWindow, mpv, send, subscribe, type Inbound } from '../../bridge';
import { stopPlayback, usePlayback } from '../../player/session';
import { getPlayerState } from '../../player/store';
import { setPip } from '../../player/pip';
import { settingsNow } from '../../state/settings';
import { addRecent, useOrg } from '../org';
import { catchupStreamUrl, retryDelay, neighbour, streamHeaders, streamUrl } from '../play';
import { providerById, secretOf } from '../providers';
import { channelKey, type Channel, type Programme } from '../types';

export interface LiveSession {
  id: number;
  channel: Channel;
  /** The list it was started from, in order: what channel up and down move through. */
  list: Channel[];
  url: string;
  /** Set while a past programme is played instead of the channel as it goes out. */
  catchup?: Programme;
}

export type LiveStatus = 'loading' | 'playing' | 'reconnecting' | 'failed' | 'ended';

export interface LiveTrack {
  id: number;
  type: 'video' | 'audio' | 'sub';
  title?: string;
  lang?: string;
  codec?: string;
  selected?: boolean;
  'demux-fps'?: number;
  'demux-w'?: number;
  'demux-h'?: number;
  'demux-channel-count'?: number;
}

interface LiveState {
  session: LiveSession | null;
  status: LiveStatus;
  /** Why a channel is not playing, in words. */
  error: string | null;
  /** How many times in a row the channel has been asked for again. */
  attempt: number;
  pause: boolean;
  timePos: number;
  duration: number;
  buffering: boolean;
  bufferPct: number;
  /** Seconds buffered ahead of what is showing. */
  cacheAhead: number;
  tracks: LiveTrack[];
  aid: number | null;
  sid: number | null;
  volume: number;
  mute: boolean;
  hwdec: string;
  videoParams: Record<string, unknown> | null;
  fullscreen: boolean;
  /**
   * The stream can really be moved about in (a catch-up programme with a length). Not a channel
   * that mpv only lets move within what it has buffered.
   */
  seekable: boolean;
  /** The channel was paused, so what shows is behind what is going out. */
  behind: boolean;
  /** The last answer to the read-out's question (frames per second and the like). */
  values: Record<string, string>;
}

const idle: Omit<LiveState, 'session'> = {
  status: 'loading',
  error: null,
  attempt: 0,
  pause: false,
  timePos: 0,
  duration: 0,
  buffering: false,
  bufferPct: 100,
  cacheAhead: 0,
  tracks: [],
  aid: null,
  sid: null,
  volume: 100,
  mute: false,
  hwdec: '',
  videoParams: null,
  fullscreen: false,
  seekable: false,
  behind: false,
  values: {},
};

export const useLivePlayer = create<LiveState>(() => ({ session: null, ...idle }));

/** A stream that shows nothing new for this long, while it should be playing, is asked for again. */
const STALL_MS = 15_000;
/** A load that has shown nothing after this long is given up on and tried again. */
const LOAD_MS = 35_000;
/** After this long of steady playing, the next drop starts counting tries from the first again. */
const STEADY_MS = 30_000;
/** What the shell starts mpv with, put back when Live TV is left. */
const FILM_CACHE_PAUSE_WAIT = 2;

let seq = 1;
let off: (() => void) | null = null;
let offFilm: (() => void) | null = null;
let retryTimer: number | undefined;
let watchdog: number | undefined;
/** A load was asked for and mpv has not begun it: events until then belong to the stream before. */
let awaitingStart = false;
let loadedAt = 0;
let playingSince = 0;
let lastAdvance = 0;
let countedRecent = 0;

const num = (v: unknown, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const trackId = (v: unknown) => (typeof v === 'number' && v > 0 ? v : null);

function load(url: string, reconnect: boolean) {
  awaitingStart = true;
  loadedAt = Date.now();
  useLivePlayer.setState({ status: reconnect ? 'reconnecting' : 'loading', error: null, timePos: 0, duration: 0, buffering: false, bufferPct: 100, cacheAhead: 0, seekable: false, behind: false });
  mpv.command('loadfile', url, 'replace');
  // Unpaused only once the load has been asked for: what played before may be held paused at its end.
  mpv.set('pause', false);
}

function retry(reason: string) {
  const st = useLivePlayer.getState();
  if (!st.session || retryTimer !== undefined) return;
  const delay = retryDelay(st.attempt);
  if (delay === null) {
    useLivePlayer.setState({ status: 'failed', error: reason });
    return;
  }
  const sessionId = st.session.id;
  useLivePlayer.setState({ status: 'reconnecting', error: null, attempt: st.attempt + 1 });
  retryTimer = window.setTimeout(() => {
    retryTimer = undefined;
    const now = useLivePlayer.getState().session;
    if (now && now.id === sessionId) load(now.url, true);
  }, delay);
}

function ended() {
  const st = useLivePlayer.getState();
  if (!st.session) return;
  // A past programme that ran to its end is over; a channel that ends has dropped.
  if (st.session.catchup) useLivePlayer.setState({ status: 'ended' });
  else retry('This channel stopped and did not come back.');
}

function onProps(v: Record<string, unknown>) {
  const patch: Partial<LiveState> = {};
  for (const [key, value] of Object.entries(v)) {
    switch (key) {
      case 'pause': patch.pause = value === true; break;
      case 'time-pos': patch.timePos = num(value); break;
      case 'duration': patch.duration = num(value); break;
      case 'paused-for-cache': patch.buffering = value === true; break;
      case 'cache-buffering-state': patch.bufferPct = num(value, 100); break;
      case 'track-list': patch.tracks = Array.isArray(value) ? (value as LiveTrack[]) : []; break;
      case 'aid': patch.aid = trackId(value); break;
      case 'sid': patch.sid = trackId(value); break;
      case 'volume': patch.volume = num(value, 100); break;
      case 'mute': patch.mute = value === true; break;
      case 'hwdec-current': patch.hwdec = typeof value === 'string' ? value : ''; break;
      case 'video-params': patch.videoParams = value && typeof value === 'object' ? (value as Record<string, unknown>) : null; break;
    }
  }
  const st = useLivePlayer.getState();
  // Held by the viewer for a while: what shows from then on is behind what is going out.
  if (patch.pause === true && !st.pause && st.status === 'playing' && !st.session?.catchup) patch.behind = true;
  if (typeof v['demuxer-cache-time'] === 'number') patch.cacheAhead = Math.max(0, num(v['demuxer-cache-time']) - (patch.timePos ?? st.timePos));
  if (patch.timePos !== undefined && patch.timePos !== st.timePos) {
    lastAdvance = Date.now();
    // Steady again: the next drop is a new one.
    if (st.status === 'playing' && st.attempt > 0 && lastAdvance - playingSince > STEADY_MS) patch.attempt = 0;
  }
  useLivePlayer.setState(patch);
  if (v['eof-reached'] === true && !awaitingStart && st.status === 'playing') ended();
}

function onEvent(e: Extract<Inbound, { t: 'event' }>) {
  if (e.name === 'start-file') {
    awaitingStart = false;
    return;
  }
  // Between asking for a load and its start, everything is the old stream winding down.
  if (awaitingStart) return;
  const st = useLivePlayer.getState();
  if (!st.session) return;
  if (e.name === 'file-loaded' || e.name === 'playback-restart') {
    if (st.status !== 'playing') {
      playingSince = lastAdvance = Date.now();
      useLivePlayer.setState({ status: 'playing', error: null });
      if (countedRecent !== st.session.id) {
        // Only a channel that really played counts as watched.
        countedRecent = st.session.id;
        useOrg.getState().change((d) => addRecent(d, channelKey(st.session!.channel), Date.now()));
      }
      // Whether there is something to move about in is only known once it plays.
      send({ t: 'query', names: ['seekable', 'partially-seekable'] });
    }
    return;
  }
  if (e.name === 'end-file') {
    if (e.reason === 'error') retry(e.error ? `This channel could not be played (${e.error}).` : 'This channel could not be played.');
    else if (e.reason === 'eof') ended();
  }
}

function onMessage(m: Inbound) {
  if (m.t === 'props') onProps(m.v);
  else if (m.t === 'event') onEvent(m);
  else if (m.t === 'window') useLivePlayer.setState({ fullscreen: m.fullscreen });
  else if (m.t === 'values') {
    const patch: Partial<LiveState> = { values: { ...useLivePlayer.getState().values, ...m.v } };
    if (m.v.seekable !== undefined) patch.seekable = m.v.seekable === 'yes' && m.v['partially-seekable'] !== 'yes';
    useLivePlayer.setState(patch);
  } else if (m.t === 'closing') {
    // The window is hidden by now; the sound stops with it.
    if (useLivePlayer.getState().session) mpv.command('stop');
  } else if (m.t === 'media-key') {
    if (m.key === 'play') mpv.set('pause', false);
    else if (m.key === 'pause') mpv.set('pause', true);
    else if (m.key === 'next') zap(1);
    else if (m.key === 'previous') zap(-1);
    else if (m.key === 'stop') stopLive();
  }
}

function watch() {
  const st = useLivePlayer.getState();
  if (!st.session || retryTimer !== undefined) return;
  const now = Date.now();
  if (st.status === 'playing' && !st.pause && !st.session.catchup && now - lastAdvance > STALL_MS) retry('This channel stopped and did not come back.');
  else if ((st.status === 'loading' || st.status === 'reconnecting') && now - loadedAt > LOAD_MS) retry('This channel did not answer.');
}

function attach() {
  if (off) return;
  off = subscribe(onMessage);
  watchdog = window.setInterval(watch, 3000);
  // A film starting takes mpv over: the live session ends without touching what the film set.
  offFilm = usePlayback.subscribe((s) => {
    if (s.session && useLivePlayer.getState().session) endSession(true);
  });
}

function detach() {
  off?.();
  off = null;
  offFilm?.();
  offFilm = null;
  window.clearInterval(watchdog);
  watchdog = undefined;
  window.clearTimeout(retryTimer);
  retryTimer = undefined;
}

/** Puts back the mpv settings Live TV changes, as films expect them. */
function restoreMpv() {
  mpv.set('cache-pause-initial', false);
  mpv.set('cache-pause-wait', FILM_CACHE_PAUSE_WAIT);
  mpv.set('deinterlace', 'no');
  mpv.set('aid', 'auto');
  mpv.set('sid', 'auto');
}

function endSession(filmTookOver: boolean) {
  if (!useLivePlayer.getState().session) return;
  detach();
  restoreMpv();
  if (!filmTookOver) {
    mpv.command('stop');
    mpv.set('http-header-fields', '');
    mpv.set('referrer', '');
    mpv.set('force-media-title', '');
    appWindow.fullscreen(false);
    setPip(false);
  }
  send({ t: 'now-playing', state: 'stopped' });
  useLivePlayer.setState({ session: null, ...idle });
}

function start(channel: Channel, list: Channel[], url: string, catchup?: Programme) {
  // The film player lets go of mpv first (it saves where its video was on the way).
  if (usePlayback.getState().session) stopPlayback();
  window.clearTimeout(retryTimer);
  retryTimer = undefined;
  const before = useLivePlayer.getState();
  const provider = providerById(channel.pid);
  const headers = streamHeaders(channel, provider);
  const live = settingsNow().live;
  mpv.set('http-header-fields', headers.fields);
  mpv.set('user-agent', headers.userAgent);
  mpv.set('referrer', headers.referrer);
  mpv.set('force-media-title', channel.name);
  // What a film may have left set, and what suits a channel.
  mpv.set('video-aspect-override', 'no');
  mpv.set('panscan', 0);
  mpv.set('video-zoom', 0);
  mpv.set('speed', 1);
  mpv.set('sub-delay', 0);
  mpv.set('loop-file', 'no');
  mpv.set('aid', 'auto');
  mpv.set('sid', 'no');
  mpv.set('deinterlace', 'auto');
  mpv.set('cache-pause-initial', live.bufferSec > 0);
  mpv.set('cache-pause-wait', Math.max(0.1, Math.min(30, live.bufferSec || 0.1)));
  attach();
  // mpv only reports what changes: what it reported while a film played is the starting point.
  const known = getPlayerState();
  useLivePlayer.setState({
    session: { id: seq++, channel, list, url, catchup },
    ...idle,
    volume: before.session ? before.volume : known.volume,
    mute: before.session ? before.mute : known.mute,
    fullscreen: before.session ? before.fullscreen : known.window.fullscreen,
  });
  load(url, false);
}

/** Plays a channel as it goes out. `list` is what channel up and down move through. */
export function playChannel(channel: Channel, list: Channel[] = [channel]): boolean {
  const url = streamUrl(channel, providerById(channel.pid), secretOf(channel.pid));
  if (!url) return false;
  start(channel, list.length ? list : [channel], url);
  return true;
}

/** Plays a programme the provider still keeps, from its start. False when it cannot be had. */
export function playCatchup(channel: Channel, programme: Programme, list: Channel[] = [channel]): boolean {
  const url = catchupStreamUrl(channel, providerById(channel.pid), secretOf(channel.pid), programme, Math.floor(Date.now() / 1000));
  if (!url) return false;
  start(channel, list.length ? list : [channel], url, programme);
  return true;
}

/** From a past programme back to the channel as it goes out. */
export function goLive() {
  const s = useLivePlayer.getState().session;
  if (s) playChannel(s.channel, s.list);
}

/** Channel up (`1`) or down (`-1`) in the list the channel was started from. */
export function zap(delta: number, list?: Channel[]) {
  const s = useLivePlayer.getState().session;
  if (!s) return;
  const next = neighbour(list ?? s.list, s.channel, delta);
  if (next) playChannel(next, list ?? s.list);
}

/** Tries the channel again from the first try (the Retry button). */
export function retryNow() {
  const s = useLivePlayer.getState().session;
  if (!s) return;
  window.clearTimeout(retryTimer);
  retryTimer = undefined;
  useLivePlayer.setState({ attempt: 0 });
  load(s.url, false);
}

export function stopLive() {
  endSession(false);
}

export function setLiveVolume(v: number): number {
  const s = settingsNow();
  const volume = Math.max(0, Math.min(Math.min(150, s.audio.volumeMax), Math.round(v)));
  mpv.set('volume', volume);
  if (s.playback.rememberVolume) localStorage.setItem('rove.volume', String(volume));
  if (useLivePlayer.getState().mute && volume > 0) mpv.set('mute', false);
  // Shown at once; mpv's own report follows.
  useLivePlayer.setState({ volume });
  return volume;
}

/** Asks mpv for the read-out's numbers once; the answer arrives in `values`. */
export function askReadout() {
  send({ t: 'query', names: ['estimated-vf-fps', 'container-fps', 'frame-drop-count', 'decoder-frame-drop-count', 'demuxer-cache-duration', 'video-bitrate'] });
}
