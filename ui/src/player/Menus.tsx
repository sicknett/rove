import { useCallback, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Minus, Plus, Search } from 'lucide-react';
import { mpv } from '../bridge';
import { channelLabel, languageName } from '../format';
import { settingsNow, useSettings } from '../state/settings';
import { usePlayback } from './session';
import { audioDelaySeconds, isAnime, isForced, isSdh, rememberTracks, subtitleDelaySeconds, trackMemory, trackToTurnOn } from './prefs';
import { rememberChoice } from './runtime';
import { patchPlayerState, usePlayer, type Track } from './store';
import { FindSubtitles, resultDetail } from './subtitles/FindSubtitles';
import { webTrack } from './subtitles/search';

export const AUDIO_DELAY_MIN_MS = -500;
export const AUDIO_DELAY_MAX_MS = 1500;
const STEP_MS = 50;

function trackLabel(t: Track, index: number): { main: string; detail: string } {
  const lang = languageName(t.lang);
  const title = t.title?.trim();
  const main = title && title !== lang ? (lang && !title.toLowerCase().includes(lang.toLowerCase()) ? `${lang} · ${title}` : title) : lang ?? `Track ${index + 1}`;
  const parts = [
    t.codec?.toUpperCase().replace('SUBRIP', 'SRT').replace('HDMV_PGS_SUBTITLE', 'PGS'),
    t.type === 'audio' ? channelLabel(t['demux-channel-count'] ?? t['audio-channels']) : null,
    t.forced ? 'Forced' : null,
    t.external ? 'Added' : null,
  ].filter(Boolean);
  return { main, detail: parts.join(' · ') };
}

function Stepper({ value, onChange, unit, label, step }: { value: number; onChange: (v: number) => void; unit: string; label: string; step: number }) {
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button className="stepper__btn" aria-label={`Less ${label}`} onClick={() => onChange(value - step)}>
        <Minus size={14} />
      </button>
      <span className="stepper__value">
        {value > 0 ? `+${value}` : value} {unit}
      </span>
      <button className="stepper__btn" aria-label={`More ${label}`} onClick={() => onChange(value + step)}>
        <Plus size={14} />
      </button>
    </div>
  );
}

function stop(e: React.PointerEvent) {
  e.stopPropagation();
}

export function AudioMenu() {
  const tracks = usePlayer((s) => s.tracks);
  const aid = usePlayer((s) => s.aid);
  const delayMs = useSettings((s) => s.settings.audio.delayMs);
  const setSettings = useSettings((s) => s.set);
  const audio = tracks.filter((t) => t.type === 'audio');

  const changeDelay = (ms: number) => {
    const clamped = Math.max(AUDIO_DELAY_MIN_MS, Math.min(AUDIO_DELAY_MAX_MS, ms));
    setSettings('audio', { delayMs: clamped });
    mpv.set('audio-delay', audioDelaySeconds(clamped));
  };

  return (
    <div className="menu" role="menu" onPointerDown={stop}>
      <h3 className="menu__heading">Audio</h3>
      {audio.length === 0 && <p className="menu__empty">No audio tracks</p>}
      {audio.map((t, i) => {
        const { main, detail } = trackLabel(t, i);
        const on = aid === t.id;
        return (
          <button
            key={t.id}
            className={`menu__item${on ? ' is-selected' : ''}`}
            role="menuitemradio"
            aria-checked={on}
            onClick={() => {
              mpv.set('aid', t.id);
              rememberChoice(usePlayback.getState().session, 'audio', t.id);
            }}
          >
            <span className="menu__check">{on && <Check size={15} />}</span>
            <span className="menu__label">{main}</span>
            {detail && <span className="menu__detail">{detail}</span>}
          </button>
        );
      })}
      <div className="menu__divider" />
      <div className="menu__row">
        <div className="menu__row-text">
          <span className="menu__label">Audio offset</span>
          <span className="menu__hint">Raise it if sound from Bluetooth headphones runs behind the picture</span>
        </div>
        <Stepper value={delayMs} onChange={changeDelay} unit="ms" label="audio offset" step={STEP_MS} />
      </div>
    </div>
  );
}

export const SUB_DELAY_LIMIT_MS = 30000;
/** The quick steps beside the fine stepper, in milliseconds. */
const SUB_DELAY_JUMPS = [-1000, -500, 500, 1000];

/** Where a subtitle track came from, which is how the menu groups them. */
export function subtitleGroup(t: Track): 'file' | 'addon' | 'web' {
  if (!t.external) return 'file';
  return webTrack(t) ? 'web' : 'addon';
}

const GROUPS: { id: ReturnType<typeof subtitleGroup>; title: string }[] = [
  { id: 'file', title: 'In this video' },
  { id: 'addon', title: 'From addons' },
  { id: 'web', title: 'Found on the web' },
];

/** A subtitle track's two lines: what it is, then its details. */
export function subtitleLabel(t: Track, index: number): { main: string; detail: string } {
  const web = webTrack(t);
  if (web) return { main: web.release, detail: resultDetail(web) };
  const { main, detail } = trackLabel(t, index);
  const extra = [isSdh(t) && !/\bsdh\b/i.test(main) ? 'SDH' : null, !t.forced && isForced(t) && !/forced/i.test(main) ? 'Signs and foreign lines' : null].filter(Boolean);
  // The group heading already says an addon track was added.
  const parts = [...detail.split(' · ').filter((p) => p && p !== 'Added'), ...extra];
  return { main, detail: parts.join(' · ') };
}

/** The subtitle track shown before they were turned off in this session, to turn back on. */
let lastShown: { session: number; sid: number } | null = null;

export function SubtitleMenu() {
  const [finding, setFinding] = useState(false);
  const tracks = usePlayer((s) => s.tracks);
  const sid = usePlayer((s) => s.sid);
  const subDelay = usePlayer((s) => s.subDelay);
  const size = useSettings((s) => s.settings.subtitleStyle.size);
  const defaultDelayMs = useSettings((s) => s.settings.subtitleStyle.delayMs);
  const setSettings = useSettings((s) => s.set);
  const closeFind = useCallback(() => setFinding(false), []);
  if (finding) return <FindSubtitles onBack={closeFind} />;

  const subs = tracks.filter((t) => t.type === 'sub');
  const on = sid !== null;
  const pick = (id: number) => {
    mpv.set('sid', id);
    rememberChoice(usePlayback.getState().session, 'sub', id);
  };
  // Off keeps the choice: the show remembers both that subtitles are off and which track it was,
  // so turning them on again (now, or in the next episode) brings the same one back.
  const turnOff = () => {
    const session = usePlayback.getState().session;
    const shown = subs.find((t) => t.id === sid);
    if (session && shown) lastShown = { session: session.id, sid: shown.id };
    mpv.set('sid', 'no');
    rememberChoice(session, 'sub', 'no');
    if (session && shown) rememberTracks(session.target.metaId, { subLang: shown.lang, subTitle: shown.title, forced: isForced(shown) });
  };
  const turnOn = () => {
    const session = usePlayback.getState().session;
    const before = session && lastShown?.session === session.id ? subs.find((t) => t.id === lastShown!.sid) : undefined;
    const id = before?.id ?? trackToTurnOn(tracks, settingsNow(), session ? trackMemory(session.target.metaId) : undefined, { anime: session ? isAnime(session.target, session.meta) : false });
    if (id !== undefined) pick(id);
  };
  const delayMs = Math.round(subDelay * 1000);
  const setDelay = (ms: number) => mpv.set('sub-delay', subtitleDelaySeconds(Math.max(-SUB_DELAY_LIMIT_MS, Math.min(SUB_DELAY_LIMIT_MS, ms))));

  return (
    <div className="menu menu--wide" role="menu" onPointerDown={stop}>
      <div className="menu__top">
        <h3 className="menu__heading">Subtitles</h3>
        <button role="switch" aria-checked={on} aria-label="Show subtitles" disabled={!on && !subs.length} className={`switch switch--sm ${on ? 'is-on' : ''}`} onClick={on ? turnOff : turnOn}>
          <span className="switch__thumb" />
        </button>
      </div>
      {GROUPS.map((g) => {
        const list = subs.filter((t) => subtitleGroup(t) === g.id);
        if (!list.length) return null;
        return (
          <div key={g.id} role="group" aria-label={g.title}>
            <p className="menu__group">{g.title}</p>
            {list.map((t) => {
              const { main, detail } = subtitleLabel(t, subs.indexOf(t));
              const chosen = sid === t.id;
              return (
                <button key={t.id} className={`menu__item${chosen ? ' is-selected' : ''}`} role="menuitemradio" aria-checked={chosen} onClick={() => pick(t.id)}>
                  <span className="menu__check">{chosen && <Check size={15} />}</span>
                  <span className="menu__label">{main}</span>
                  {detail && <span className="menu__detail">{detail}</span>}
                </button>
              );
            })}
          </div>
        );
      })}
      {subs.length === 0 && <p className="menu__empty">No subtitles in this video, and no subtitle addon found any.</p>}
      <button className="menu__item menu__item--nav" role="menuitem" onClick={() => setFinding(true)}>
        <span className="menu__check menu__check--icon">
          <Search size={16} />
        </span>
        <span className="menu__label">Find subtitles…</span>
        <span className="menu__value">
          <ChevronRight size={15} />
        </span>
      </button>
      <div className="menu__divider" />
      <div className="menu__row">
        <div className="menu__row-text">
          <span className="menu__label">Timing</span>
          <span className="menu__hint">Later if the words come too early</span>
        </div>
        <Stepper value={delayMs} onChange={setDelay} unit="ms" label="subtitle timing" step={100} />
      </div>
      <div className="menu__steps" role="group" aria-label="Subtitle timing, bigger steps">
        {SUB_DELAY_JUMPS.map((ms) => (
          <button key={ms} className="menu__step" aria-label={`${ms > 0 ? 'Later' : 'Earlier'} by ${Math.abs(ms) / 1000} second${Math.abs(ms) === 1000 ? '' : 's'}`} onClick={() => setDelay(delayMs + ms)}>
            {ms > 0 ? '+' : '−'}
            {Math.abs(ms) / 1000} s
          </button>
        ))}
        <button className="menu__step" disabled={delayMs === defaultDelayMs} onClick={() => setDelay(defaultDelayMs)}>
          Reset
        </button>
      </div>
      <div className="menu__row">
        <span className="menu__label">Size</span>
        <div className="segmented segmented--sm">
          {[
            { v: 38, l: 'S' },
            { v: 46, l: 'M' },
            { v: 56, l: 'L' },
            { v: 68, l: 'XL' },
          ].map((o) => (
            <button key={o.v} className={`segmented__item ${size === o.v ? 'is-on' : ''}`} onClick={() => setSettings('subtitleStyle', { size: o.v })}>
              {o.l}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * The heading of a menu that opened out of another one: it is the way back to that menu.
 * Without `onBack` it is a plain heading.
 */
function MenuHeading({ title, onBack }: { title: string; onBack?: () => void }) {
  if (!onBack) return <h3 className="menu__heading">{title}</h3>;
  return (
    <button className="menu__back" onClick={onBack} aria-label={`Back from ${title}`}>
      <ChevronLeft size={17} />
      <span>{title}</span>
    </button>
  );
}

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

export function SpeedMenu({ onBack }: { onBack?: () => void }) {
  const speed = usePlayer((s) => s.speed);
  return (
    <div className="menu menu--narrow" role="menu" onPointerDown={stop}>
      <MenuHeading title="Speed" onBack={onBack} />
      {SPEEDS.map((v) => {
        const on = Math.abs(speed - v) < 0.001;
        return (
          <button key={v} className={`menu__item${on ? ' is-selected' : ''}`} role="menuitemradio" aria-checked={on} onClick={() => mpv.set('speed', v)}>
            <span className="menu__check">{on && <Check size={15} />}</span>
            <span className="menu__label">{v === 1 ? 'Normal' : `${v}×`}</span>
          </button>
        );
      })}
    </div>
  );
}

const ASPECTS: { id: string; label: string; apply: () => void }[] = [
  { id: 'fit', label: 'Fit', apply: () => (mpv.set('video-aspect-override', 'no'), mpv.set('panscan', 0), mpv.set('video-zoom', 0)) },
  { id: 'fill', label: 'Fill screen', apply: () => (mpv.set('video-aspect-override', 'no'), mpv.set('panscan', 1), mpv.set('video-zoom', 0)) },
  { id: 'zoom', label: 'Zoom 10 %', apply: () => (mpv.set('video-aspect-override', 'no'), mpv.set('panscan', 0), mpv.set('video-zoom', 0.1375)) },
  { id: '16:9', label: '16:9', apply: () => (mpv.set('video-aspect-override', '16:9'), mpv.set('panscan', 0), mpv.set('video-zoom', 0)) },
  { id: '4:3', label: '4:3', apply: () => (mpv.set('video-aspect-override', '4:3'), mpv.set('panscan', 0), mpv.set('video-zoom', 0)) },
  { id: '2.39:1', label: '2.39:1', apply: () => (mpv.set('video-aspect-override', '2.39:1'), mpv.set('panscan', 0), mpv.set('video-zoom', 0)) },
];

export function VideoMenu({ onBack }: { onBack?: () => void }) {
  const hwdec = useSettings((s) => s.settings.playback.hwdec);
  const setSettings = useSettings((s) => s.set);
  const current = usePlayer((s) => s.hwdec);
  // The mode lives in the player state: starting another video puts it (and mpv) back to "Fit".
  const aspect = usePlayer((s) => s.aspect);
  return (
    <div className="menu" role="menu" onPointerDown={stop}>
      <MenuHeading title="Picture" onBack={onBack} />
      {ASPECTS.map((a) => (
        <button
          key={a.id}
          className={`menu__item${aspect === a.id ? ' is-selected' : ''}`}
          role="menuitemradio"
          aria-checked={aspect === a.id}
          onClick={() => {
            patchPlayerState({ aspect: a.id });
            a.apply();
          }}
        >
          <span className="menu__check">{aspect === a.id && <Check size={15} />}</span>
          <span className="menu__label">{a.label}</span>
        </button>
      ))}
      <div className="menu__divider" />
      <div className="menu__row">
        <div className="menu__row-text">
          <span className="menu__label">Hardware decoding</span>
          <span className="menu__hint">{current && current !== 'no' ? `In use: ${current}` : 'Off: the processor decodes'}</span>
        </div>
        <div className="segmented segmented--sm">
          <button className={`segmented__item ${hwdec !== 'no' ? 'is-on' : ''}`} onClick={() => setSettings('playback', { hwdec: 'auto-safe' })}>
            On
          </button>
          <button className={`segmented__item ${hwdec === 'no' ? 'is-on' : ''}`} onClick={() => setSettings('playback', { hwdec: 'no' })}>
            Off
          </button>
        </div>
      </div>
    </div>
  );
}
