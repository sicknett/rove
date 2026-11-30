// The live player's controls over the picture: the channel and what is on it now and next,
// channel up and down (buttons, Page Up / Page Down, typed channel numbers), a channel list over
// the picture, favourite, volume, audio and subtitle tracks, full screen, picture in picture and
// Back. There is no scrubber for a channel as it goes out: only a catch-up programme the provider
// can really move about in gets one. It drives mpv through its own session (session.ts), never
// through the film player.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, AudioLines, Captions, Check, ChevronDown, ChevronUp, History, Info, ListVideo, Maximize, Minimize, Pause, PictureInPicture2, Play, RotateCcw, Search, Star, Volume1, Volume2, VolumeX, X,
} from 'lucide-react';
import { appWindow, mpv, send } from '../../bridge';
import { TitleBar } from '../../components/TitleBar';
import { languageName } from '../../format';
import { setPip, usePip } from '../../player/pip';
import { useSettings } from '../../state/settings';
import { Button } from '../../ui/controls';
import { toast } from '../../ui/toast';
import { ChannelList, type ListRow } from '../../screens/live/ChannelList';
import { ChannelLogo, clock, clockRange } from '../../screens/live/parts';
import { ProgrammeSheet, type ProgrammeTarget } from '../../screens/live/ProgrammeSheet';
import { nowNext, programmesOf, useGuideVersion, wantProgrammes } from '../guide';
import { displayName, fold } from '../names';
import { toggleFavorite, useOrg } from '../org';
import { canCatchUp, channelByNumber } from '../play';
import { channelKey, type Channel, type Programme } from '../types';
import { askReadout, goLive, playCatchup, playChannel, retryNow, setLiveVolume, stopLive, useLivePlayer, zap, type LiveTrack } from './session';
import '../live.css';

const HIDE_AFTER_MS = 2800;
/** Typed digits wait this long for the next one before the channel is changed. */
const NUMBER_WAIT_MS = 1400;

type MenuName = 'audio' | 'subs' | null;

const nowSec = () => Math.floor(Date.now() / 1000);

function trackName(t: LiveTrack, i: number): string {
  const lang = languageName(t.lang);
  const title = t.title?.trim();
  if (title && lang && !title.toLowerCase().includes(lang.toLowerCase())) return `${lang} · ${title}`;
  return title || lang || `Track ${i + 1}`;
}

export function LivePlayer() {
  const session = useLivePlayer((s) => s.session)!;
  const status = useLivePlayer((s) => s.status);
  const error = useLivePlayer((s) => s.error);
  const attempt = useLivePlayer((s) => s.attempt);
  const pause = useLivePlayer((s) => s.pause);
  const buffering = useLivePlayer((s) => s.buffering);
  const bufferPct = useLivePlayer((s) => s.bufferPct);
  const fullscreen = useLivePlayer((s) => s.fullscreen);
  const seekable = useLivePlayer((s) => s.seekable);
  const behind = useLivePlayer((s) => s.behind);
  const showFps = useSettings((s) => s.settings.live.showFps);
  const strip = useSettings((s) => s.settings.live.stripPrefixes);
  const names = useOrg((s) => s.doc.names);
  const favorites = useOrg((s) => s.favorites);
  const pip = usePip();
  useGuideVersion((s) => s.v);

  const [menu, setMenu] = useState<MenuName>(null);
  const [panel, setPanel] = useState(false);
  const [details, setDetails] = useState<ProgrammeTarget | null>(null);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [typed, setTyped] = useState('');
  const [now, setNow] = useState(nowSec);
  const hideTimer = useRef<number | undefined>(undefined);
  const typedTimer = useRef<number | undefined>(undefined);
  const hovering = useRef(false);
  const clickTimer = useRef<number | undefined>(undefined);

  const channel = session.channel;
  const key = channelKey(channel);
  const nameOf = useCallback((c: Channel) => displayName(c.name, strip, names[channelKey(c)]), [strip, names]);
  const name = nameOf(channel);
  const starred = favorites.has(key);
  const catchup = session.catchup;
  const on = nowNext(programmesOf(key), now);
  // A past programme shows itself; the channel as it goes out shows what is on now.
  const shownProgramme: Programme | undefined = catchup ?? on.now;

  // The clock for the progress line, and the programmes of the channel playing.
  useEffect(() => {
    setNow(nowSec());
    wantProgrammes([channel]);
    const id = window.setInterval(() => {
      setNow(nowSec());
      wantProgrammes([channel]);
    }, 15_000);
    return () => window.clearInterval(id);
  }, [channel]);

  // Windows' media controls show the channel and its programme.
  useEffect(() => {
    send({ t: 'now-playing', state: pause ? 'paused' : 'playing', title: name, subtitle: shownProgramme?.title ?? '', artwork: channel.logo, canNext: session.list.length > 1 });
  }, [name, shownProgramme?.title, pause, channel.logo, session.list.length]);

  const shown = controlsVisible || pause || menu !== null || panel || status !== 'playing';

  const poke = useCallback(() => {
    setControlsVisible(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      if (!hovering.current) setControlsVisible(false);
    }, HIDE_AFTER_MS);
  }, []);
  useEffect(() => {
    poke();
    return () => {
      window.clearTimeout(hideTimer.current);
      window.clearTimeout(typedTimer.current);
      window.clearTimeout(clickTimer.current);
    };
  }, [poke]);
  // A new channel shows its name and programme for a moment.
  useEffect(() => poke(), [session.id, poke]);

  // The read-out asks mpv once a second, only while it is shown.
  useEffect(() => {
    if (!showFps || pip) return;
    askReadout();
    const id = window.setInterval(askReadout, 1000);
    return () => window.clearInterval(id);
  }, [showFps, pip]);

  const togglePause = useCallback(() => mpv.set('pause', !useLivePlayer.getState().pause), []);
  const changeVolume = useCallback((delta: number) => setLiveVolume(useLivePlayer.getState().volume + delta), []);
  const star = useCallback((c: Channel) => useOrg.getState().change((d) => toggleFavorite(d, channelKey(c))), []);
  const play = useCallback(
    (c: Channel, list?: Channel[]) => {
      if (!playChannel(c, list ?? useLivePlayer.getState().session?.list)) toast.error(`${nameOf(c)} has no address ROVE can play.`);
      setPanel(false);
    },
    [nameOf],
  );

  const goNumber = useCallback(
    (digits: string) => {
      setTyped('');
      const s = useLivePlayer.getState().session;
      if (!s) return;
      const target = channelByNumber(s.list, Number(digits));
      if (target) play(target, s.list);
      else toast.info(`No channel ${digits} in this list`);
    },
    [play],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing = el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && (el as HTMLInputElement).type !== 'range');
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.querySelector('.overlay')) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (/^[0-9]$/.test(k) && !panel) {
        e.preventDefault();
        const next = (typed + k).slice(-4);
        setTyped(next);
        window.clearTimeout(typedTimer.current);
        typedTimer.current = window.setTimeout(() => goNumber(next), NUMBER_WAIT_MS);
        return;
      }
      switch (k) {
        case ' ':
        case 'k':
          e.preventDefault();
          togglePause();
          break;
        case 'PageUp':
        case 'ChannelUp':
          e.preventDefault();
          zap(-1);
          break;
        case 'PageDown':
        case 'ChannelDown':
          e.preventDefault();
          zap(1);
          break;
        case 'ArrowUp':
          if (panel) return;
          e.preventDefault();
          changeVolume(5);
          break;
        case 'ArrowDown':
          if (panel) return;
          e.preventDefault();
          changeVolume(-5);
          break;
        case 'm':
          mpv.set('mute', !useLivePlayer.getState().mute);
          break;
        case 'f':
          if (!pip) appWindow.fullscreen();
          break;
        case 'p':
          setPip(!pip);
          break;
        case 'l':
          setPanel((v) => !v);
          break;
        case 'Enter':
          if (typed) {
            e.preventDefault();
            window.clearTimeout(typedTimer.current);
            goNumber(typed);
          }
          return;
        case 'Escape':
          if (typed) {
            window.clearTimeout(typedTimer.current);
            setTyped('');
          } else if (menu) setMenu(null);
          else if (panel) setPanel(false);
          else if (useLivePlayer.getState().fullscreen) appWindow.fullscreen(false);
          else if (pip) setPip(false);
          break;
        case 'Backspace':
          stopLive();
          break;
        default:
          return;
      }
      poke();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [panel, menu, pip, typed, goNumber, togglePause, changeVolume, poke]);

  const onSurfaceClick = (e: React.MouseEvent) => {
    if (menu || panel) {
      setMenu(null);
      setPanel(false);
      return;
    }
    if (e.detail === 1) clickTimer.current = window.setTimeout(togglePause, 220);
    else {
      window.clearTimeout(clickTimer.current);
      if (pip) setPip(false);
      else appWindow.fullscreen();
    }
  };

  const onWheel = (e: React.WheelEvent) => {
    if ((e.target as HTMLElement).closest('.menu, .overlay, .popover, .liveplayer__panel')) return;
    changeVolume(e.deltaY < 0 ? 5 : -5);
    poke();
  };

  const loading = status === 'loading' || status === 'reconnecting';
  const progress = shownProgramme && !catchup ? Math.max(0, Math.min(1, (now - shownProgramme.start) / (shownProgramme.stop - shownProgramme.start))) : 0;
  const startOver = !catchup && on.now && canCatchUp(channel, on.now, now) ? on.now : null;

  return (
    <div className={`player liveplayer${shown ? '' : ' player--idle'}${pip ? ' player--pip' : ''}`} onPointerMove={poke} onPointerDown={poke} onWheel={onWheel}>
      <div className="player__surface" onClick={onSurfaceClick} />
      <div className="player__scrim player__scrim--top" />
      <div className="player__scrim player__scrim--bottom" />
      {!pip && <TitleBar overVideo visible={shown} />}

      <div className="player__top">
        <button className="icon-btn icon-btn--lg" aria-label="Back" data-tip="Back (Backspace)" data-tip-below onClick={stopLive}>
          <ArrowLeft size={22} />
        </button>
        <ChannelLogo channel={channel} className="liveplayer__logo" />
        <div className="player__heading">
          <h1 className="player__title">{name}</h1>
        </div>
        <span className={`liveplayer__badge${!catchup && !behind && status === 'playing' ? ' is-live' : ''}`}>{catchup ? 'Catch-up' : behind ? 'Paused live' : 'Live'}</span>
      </div>

      {loading && !pip && (
        <div className="liveplayer__status" aria-live="polite">
          <div className="liveplayer__status-box">
            <div className="spinner" />
            <span className="liveplayer__status-text">{status === 'reconnecting' ? `Getting ${name} back${attempt > 1 ? ` (try ${attempt})` : ''}…` : `Tuning to ${name}…`}</span>
          </div>
        </div>
      )}
      {status === 'playing' && buffering && !pause && (
        <div className="player__center" aria-live="polite">
          <div className="spinner" />
          {bufferPct < 100 && <span className="player__buffer-pct">{Math.round(bufferPct)}%</span>}
        </div>
      )}

      {(status === 'failed' || status === 'ended') && (
        <div className="player__error" role="alert">
          <p className="player__error-title">{status === 'ended' ? 'This programme has ended' : `${name} is not playing`}</p>
          {status === 'failed' && <p className="player__error-detail">{error ?? 'The channel did not answer.'} Channels drop now and then; another channel, or this one in a minute, usually works.</p>}
          <div className="player__error-actions">
            {status === 'failed' ? (
              <Button variant="primary" icon={<RotateCcw size={16} />} onClick={retryNow} data-autofocus>
                Try again
              </Button>
            ) : (
              <Button variant="primary" onClick={goLive}>
                Watch {name} live
              </Button>
            )}
            {session.list.length > 1 && (
              <Button variant="secondary" onClick={() => zap(1)}>
                Next channel
              </Button>
            )}
            <Button variant="ghost" onClick={() => setPanel(true)}>
              Channel list
            </Button>
            <Button variant="ghost" onClick={stopLive}>
              Back
            </Button>
          </div>
        </div>
      )}

      {typed && <div className="liveplayer__zap">{typed}</div>}
      {showFps && !pip && <Readout />}

      <div className="player__bottom">
        <div className="player__controls" onPointerEnter={() => (hovering.current = true)} onPointerLeave={() => (hovering.current = false)}>
          <div className="liveplayer__info">
            <div className="liveplayer__now">
              {shownProgramme ? (
                <>
                  <button type="button" className="liveplayer__now-title" onClick={() => setDetails({ channel, programme: shownProgramme })} title="Programme details">
                    {shownProgramme.title}
                  </button>
                  <span className="liveplayer__now-time">{clockRange(shownProgramme.start, shownProgramme.stop)}</span>
                  {!catchup && (
                    <span className="liveplayer__line" aria-hidden>
                      <span style={{ transform: `scaleX(${progress})` }} />
                    </span>
                  )}
                </>
              ) : (
                <span className="liveplayer__now-time">{programmesOf(key) ? 'No guide for this channel right now' : ''}</span>
              )}
              {catchup && seekable && <CatchupSeek />}
            </div>
            {!catchup && on.next && (
              <div className="liveplayer__next">
                Next <b>{on.next.title}</b> · {clock(on.next.start)}
              </div>
            )}
          </div>
          <div className="controls-row">
            <div className="controls-row__group">
              <button className="icon-btn icon-btn--play" aria-label={pause ? 'Play' : 'Pause'} data-tip={pause ? 'Play (Space)' : 'Pause (Space)'} onClick={togglePause}>
                {pause ? <Play size={26} fill="currentColor" strokeWidth={0} /> : <Pause size={26} fill="currentColor" strokeWidth={0} />}
              </button>
              {session.list.length > 1 && (
                <>
                  <button className="icon-btn" aria-label="Previous channel" data-tip="Previous channel (Page Up)" onClick={() => zap(-1)}>
                    <ChevronUp size={23} />
                  </button>
                  <button className="icon-btn" aria-label="Next channel" data-tip="Next channel (Page Down)" onClick={() => zap(1)}>
                    <ChevronDown size={23} />
                  </button>
                </>
              )}
              <Volume />
              {(catchup || behind) && (
                <button type="button" className="liveplayer__golive" onClick={goLive}>
                  Go live
                </button>
              )}
              {startOver && (
                <button type="button" className="liveplayer__golive" onClick={() => playCatchup(channel, startOver, session.list)}>
                  <History size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />
                  Start over
                </button>
              )}
            </div>
            <div className="controls-row__group">
              <button className={`icon-btn${starred ? ' is-active' : ''}`} aria-label={starred ? 'Remove from favourites' : 'Add to favourites'} data-tip={starred ? 'In favourites' : 'Favourite'} aria-pressed={starred} onClick={() => star(channel)}>
                <Star size={20} fill={starred ? 'currentColor' : 'none'} />
              </button>
              {shownProgramme && (
                <button className="icon-btn" aria-label="Programme details" data-tip="Programme details" onClick={() => setDetails({ channel, programme: shownProgramme })}>
                  <Info size={21} />
                </button>
              )}
              <button className={`icon-btn${panel ? ' is-active' : ''}`} aria-label="Channel list" data-tip="Channel list (L)" onClick={() => setPanel((v) => !v)}>
                <ListVideo size={21} />
              </button>
              <TrackMenu kind="sub" open={menu === 'subs'} onOpen={(o) => setMenu(o ? 'subs' : null)} />
              <TrackMenu kind="audio" open={menu === 'audio'} onOpen={(o) => setMenu(o ? 'audio' : null)} />
              <button className={`icon-btn${pip ? ' is-active' : ''}`} aria-label={pip ? 'Leave picture in picture' : 'Picture in picture'} data-tip="Picture in picture (P)" onClick={() => setPip(!pip)}>
                <PictureInPicture2 size={20} />
              </button>
              {!pip && (
                <button className="icon-btn" aria-label={fullscreen ? 'Exit full screen' : 'Full screen'} data-tip="Full screen (F)" onClick={() => appWindow.fullscreen()}>
                  {fullscreen ? <Minimize size={21} /> : <Maximize size={21} />}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {panel && !pip && <ChannelPanel nameOf={nameOf} onPlay={play} onClose={() => setPanel(false)} onStar={star} />}

      <ProgrammeSheet
        target={details}
        name={details ? nameOf(details.channel) : ''}
        starred={details ? favorites.has(channelKey(details.channel)) : false}
        onClose={() => setDetails(null)}
        onWatch={(c) => {
          setDetails(null);
          if (channelKey(c) !== key || catchup) play(c);
        }}
        onCatchUp={(c, p) => {
          setDetails(null);
          if (!playCatchup(c, p, useLivePlayer.getState().session?.list)) toast.error('That programme can no longer be played.');
        }}
        onStar={star}
      />
    </div>
  );
}

function Volume() {
  const volume = useLivePlayer((s) => s.volume);
  const mute = useLivePlayer((s) => s.mute);
  const level = mute ? 0 : volume;
  const Icon = level === 0 ? VolumeX : level < 50 ? Volume1 : Volume2;
  return (
    <div className="volume">
      <button className="icon-btn" aria-label={mute ? 'Unmute' : 'Mute'} data-tip="Mute (M)" onClick={() => mpv.set('mute', !mute)}>
        <Icon size={22} />
      </button>
      <input
        className="volume__slider"
        type="range"
        min={0}
        max={100}
        step={1}
        value={Math.min(100, level)}
        onChange={(e) => setLiveVolume(Number(e.target.value))}
        onPointerUp={(e) => e.currentTarget.blur()}
        style={{ ['--fill' as string]: `${Math.min(100, level)}%` }}
        aria-label="Volume"
      />
    </div>
  );
}

function TrackMenu({ kind, open, onOpen }: { kind: 'audio' | 'sub'; open: boolean; onOpen: (open: boolean) => void }) {
  const tracks = useLivePlayer((s) => s.tracks);
  const selected = useLivePlayer((s) => (kind === 'audio' ? s.aid : s.sid));
  const list = tracks.filter((t) => t.type === kind);
  // A channel with one sound track and no subtitles has nothing to choose.
  if (kind === 'audio' && list.length < 2) return null;
  if (kind === 'sub' && !list.length) return null;
  const label = kind === 'audio' ? 'Audio' : 'Subtitles';
  const pick = (id: number | 'no') => {
    mpv.set(kind === 'audio' ? 'aid' : 'sid', id);
    onOpen(false);
  };
  return (
    <div className="menu-anchor">
      <button className={`icon-btn${open ? ' is-active' : ''}`} aria-label={label} data-tip={label} aria-expanded={open} onClick={() => onOpen(!open)}>
        {kind === 'audio' ? <AudioLines size={21} /> : <Captions size={22} />}
      </button>
      {open && (
        <div className="menu" role="menu" onPointerDown={(e) => e.stopPropagation()}>
          <h3 className="menu__heading">{label}</h3>
          {kind === 'sub' && (
            <button className={`menu__item${selected === null ? ' is-selected' : ''}`} role="menuitemradio" aria-checked={selected === null} onClick={() => pick('no')}>
              <span className="menu__check">{selected === null && <Check size={15} />}</span>
              <span className="menu__label">Off</span>
            </button>
          )}
          {list.map((t, i) => {
            const on = selected === t.id;
            return (
              <button key={t.id} className={`menu__item${on ? ' is-selected' : ''}`} role="menuitemradio" aria-checked={on} onClick={() => pick(t.id)}>
                <span className="menu__check">{on && <Check size={15} />}</span>
                <span className="menu__label">{trackName(t, i)}</span>
                {t.codec && <span className="menu__detail">{t.codec.toUpperCase()}</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Moving about in a catch-up programme. */
function CatchupSeek() {
  const timePos = useLivePlayer((s) => s.timePos);
  const duration = useLivePlayer((s) => s.duration);
  const [dragging, setDragging] = useState<number | null>(null);
  if (!(duration > 0)) return null;
  const value = dragging ?? timePos;
  const fmt = (s: number) => `${Math.floor(s / 3600) ? `${Math.floor(s / 3600)}:` : ''}${String(Math.floor((s % 3600) / 60)).padStart(Math.floor(s / 3600) ? 2 : 1, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  return (
    <div className="liveplayer__seekrow">
      <input
        className="liveplayer__seek"
        type="range"
        min={0}
        max={duration}
        step={1}
        value={Math.min(duration, value)}
        aria-label="Position in the programme"
        style={{ ['--fill' as string]: `${(Math.min(duration, value) / duration) * 100}%` }}
        onChange={(e) => setDragging(Number(e.target.value))}
        onPointerUp={(e) => {
          const to = Number(e.currentTarget.value);
          setDragging(null);
          mpv.command('seek', to, 'absolute');
          e.currentTarget.blur();
        }}
        onKeyUp={(e) => {
          const to = Number(e.currentTarget.value);
          setDragging(null);
          mpv.command('seek', to, 'absolute');
        }}
      />
      <span className="liveplayer__now-time">
        {fmt(value)} / {fmt(duration)}
      </span>
    </div>
  );
}

/** The numbers for a channel that stutters: the frame rate shown against the stream's own. */
function Readout() {
  const values = useLivePlayer((s) => s.values);
  const videoParams = useLivePlayer((s) => s.videoParams);
  const hwdec = useLivePlayer((s) => s.hwdec);
  const cacheAhead = useLivePlayer((s) => s.cacheAhead);
  const n = (k: string) => {
    const v = Number(values[k]);
    return Number.isFinite(v) ? v : null;
  };
  const shown = n('estimated-vf-fps');
  const stream = n('container-fps');
  const drops = (n('frame-drop-count') ?? 0) + (n('decoder-frame-drop-count') ?? 0);
  const rate = n('video-bitrate');
  const size = videoParams && typeof videoParams.w === 'number' ? `${videoParams.w}×${videoParams.h}` : null;
  return (
    <div className="liveplayer__readout" aria-live="off">
      <b>{shown !== null ? `${shown.toFixed(1)} fps` : '— fps'}</b>
      <span>Stream {stream !== null ? `${stream.toFixed(2)} fps` : 'unknown'}</span>
      <span>Dropped frames {drops}</span>
      <span>Buffered {cacheAhead.toFixed(1)} s</span>
      {rate !== null && <span>{(rate / 1_000_000).toFixed(1)} Mb/s</span>}
      {size && <span>{size}</span>}
      <span>{hwdec && hwdec !== 'no' ? `Hardware decoding (${hwdec})` : 'Software decoding'}</span>
    </div>
  );
}

/** The list the channel was started from, over the picture, with a search across its names. */
function ChannelPanel({ nameOf, onPlay, onClose, onStar }: { nameOf: (c: Channel) => string; onPlay: (c: Channel, list?: Channel[]) => void; onClose: () => void; onStar: (c: Channel) => void }) {
  const session = useLivePlayer((s) => s.session)!;
  const favorites = useOrg((s) => s.favorites);
  const [query, setQuery] = useState('');
  const [now] = useState(nowSec);
  const list = session.list;
  const rows = useMemo<ListRow[]>(() => {
    const words = fold(query).split(/\s+/).filter(Boolean);
    const pick = words.length ? list.filter((c) => words.every((w) => fold(nameOf(c)).includes(w))) : list;
    return pick.map((channel) => ({ kind: 'channel', channel }));
  }, [list, query, nameOf]);
  return (
    <aside className="liveplayer__panel" aria-label="Channels" onPointerDown={(e) => e.stopPropagation()}>
      <div className="liveplayer__panel-head">
        <h2 className="liveplayer__panel-title">Channels</h2>
        <button className="icon-btn" aria-label="Close the channel list" onClick={onClose}>
          <X size={20} />
        </button>
      </div>
      <label className="live__search liveplayer__panel-search">
        <Search size={15} className="live__search-icon" aria-hidden />
        <input type="text" value={query} placeholder={`Search ${list.length.toLocaleString()} channels`} aria-label="Search the channels" spellCheck={false} onChange={(e) => setQuery(e.target.value)} />
      </label>
      <div className="liveplayer__panel-body">
        <ChannelList
          rows={rows}
          nameOf={nameOf}
          playingKey={channelKey(session.channel)}
          favorites={favorites}
          now={now}
          active
          compact
          revealKey={channelKey(session.channel)}
          onPlay={(c) => onPlay(c, list)}
          onMenu={() => undefined}
          onStar={onStar}
        />
      </div>
    </aside>
  );
}
