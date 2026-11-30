// Settings → Subtitles & languages: which languages to play and read (a first choice, then
// fallbacks), when subtitles come on and which kind, where to find more on the web, and how
// plain subtitles look (with a live preview that stays in view while you adjust).

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, GripVertical, X } from 'lucide-react';
import { send } from '../../bridge';
import { useSettings, type AnimeAudio, type Settings, type SubtitleMode, type SubtitleSourceId, type SubtitleType, DEFAULT_SUBTITLE_FONT, subtitleFont } from '../../state/settings';
import { subtitleFace } from '../../player/prefs';
import {
  limitsText,
  loadSubtitleAccounts,
  osAppKey,
  removeOsAppKey,
  removeSubdlKey,
  setOsAppKey,
  setSubdlKey,
  signInOs,
  signOutOs,
  testSource,
  useSubtitleAccounts,
} from '../../player/subtitles/accounts';
import { DELAY_LIMIT_MS, THICKNESS_MAX, THICKNESS_MIN } from '../../player/subtitles/migrate';
import { BUILT_IN_OS_KEY, OS_CREDIT } from '../../player/subtitles/opensubtitles';
import { subtitlePreview, SUBTITLE_FONTS } from '../../player/subtitles/preview';
import { forgetSearches } from '../../player/subtitles/search';
import { SOURCE_NAMES } from '../../player/subtitles/types';
import { Button, Segmented, Select, Slider, Switch, TextField } from '../../ui/controls';
import { entryOf } from './catalog';
import { Advanced, Group, SettingRow, Swatches, type SwatchOption } from './parts';

/** The languages offered. Four have a regional kind of their own, listed after the plain one. */
const LANGUAGES: [string, string][] = [
  ['en', 'English'], ['es', 'Spanish'], ['es-419', 'Spanish (Latin America)'], ['fr', 'French'], ['fr-CA', 'French (Canada)'], ['de', 'German'], ['it', 'Italian'],
  ['pt', 'Portuguese'], ['pt-BR', 'Portuguese (Brazil)'], ['ja', 'Japanese'], ['ko', 'Korean'], ['zh', 'Chinese'], ['zh-Hans', 'Chinese (Simplified)'],
  ['zh-Hant', 'Chinese (Traditional)'], ['ru', 'Russian'], ['ar', 'Arabic'], ['hi', 'Hindi'], ['nl', 'Dutch'], ['sv', 'Swedish'], ['no', 'Norwegian'], ['da', 'Danish'],
  ['fi', 'Finnish'], ['pl', 'Polish'], ['tr', 'Turkish'], ['el', 'Greek'], ['he', 'Hebrew'], ['th', 'Thai'], ['vi', 'Vietnamese'], ['id', 'Indonesian'],
  ['cs', 'Czech'], ['hu', 'Hungarian'], ['uk', 'Ukrainian'], ['ro', 'Romanian'], ['tl', 'Filipino'], ['fa', 'Persian'], ['ta', 'Tamil'], ['te', 'Telugu'],
];
const langName = (c: string) => LANGUAGES.find(([k]) => k === c)?.[1] ?? c;

/** What a place in the list means: the first is the choice, the rest are tried in order after it. */
const placeName = (index: number) => (index === 0 ? 'First choice' : index === 1 ? 'Fallback' : 'Then');

/** Languages in order: the first choice, then its fallbacks. Add one at the end, move one earlier, or take one out. */
function LanguageList({ value, onChange, kind, empty }: { value: string[]; onChange: (v: string[]) => void; kind: string; empty: string }) {
  const [adding, setAdding] = useState('');
  const rest = LANGUAGES.filter(([c]) => !value.includes(c));
  const earlier = (i: number) => {
    const next = [...value];
    [next[i - 1], next[i]] = [next[i], next[i - 1]];
    onChange(next);
  };
  return (
    <div className="lang-list">
      {value.map((c, i) => (
        <span key={c} className="chip is-on chip--removable">
          <span className="chip__order">{placeName(i)}</span> {langName(c)}
          {i > 0 && (
            <button type="button" aria-label={`Prefer ${langName(c)} over ${langName(value[i - 1])}`} title="Move earlier" onClick={() => earlier(i)}>
              <ArrowLeft size={13} />
            </button>
          )}
          <button type="button" aria-label={`Remove ${langName(c)}`} title="Remove" onClick={() => onChange(value.filter((x) => x !== c))}>
            <X size={13} />
          </button>
        </span>
      ))}
      <Select
        label={value.length ? `Add a fallback ${kind}` : `Choose ${kind}`}
        value={adding}
        options={[{ value: '', label: value.length === 0 ? 'Choose a language' : value.length === 1 ? 'Add a fallback' : 'Add another fallback' }, ...rest.map(([c, n]) => ({ value: c, label: n }))]}
        onChange={(c) => {
          if (c) onChange([...value, c]);
          setAdding('');
        }}
      />
      {!value.length && <span className="s-row__hint">{empty}</span>}
    </div>
  );
}

const SUB_MODES: { value: SubtitleMode; label: string; detail: string }[] = [
  { value: 'auto', label: 'Automatic', detail: 'On when the audio is not in one of your subtitle languages. Otherwise only the forced track, for lines in another language.' },
  { value: 'always', label: 'Always', detail: 'Full subtitles on everything, in the first of your subtitle languages a title has.' },
  { value: 'forced', label: 'Forced only', detail: 'Only the forced track: signs, and lines spoken in another language.' },
  { value: 'off', label: 'Never', detail: 'Subtitles stay off until you turn them on in the player.' },
];

const SUB_TYPES: { value: SubtitleType; label: string; detail: string }[] = [
  { value: 'standard', label: 'Standard', detail: 'Dialogue only. A track with sound descriptions is used when a language has no other.' },
  { value: 'sdh', label: 'SDH', detail: 'For the deaf and hard of hearing: with [door slams] and speaker names. A plain track is used when a language has no such one.' },
  { value: 'forced', label: 'Forced only', detail: 'Only tracks for signs and foreign lines. Full subtitles never come on by themselves, whatever is chosen above.' },
];

const ANIME: { value: AnimeAudio; label: string; detail: string }[] = [
  { value: 'dub', label: 'Dubbed', detail: 'Like everything else: the first of your audio languages it has, with subtitles by the rule below.' },
  { value: 'original', label: 'Original with subtitles', detail: 'In Japanese, with full subtitles in your subtitle languages unless subtitles are set to Never. A show you picked tracks for keeps those.' },
];

/** The sizes the player's subtitle menu offers, by name. */
const SIZE_NAMES: Record<number, string> = { 38: 'S', 46: 'M', 56: 'L', 68: 'XL' };

const TEXT_COLOURS: SwatchOption<string>[] = [
  { value: '#F2F2F2', color: '#F2F2F2', label: 'Soft white' },
  { value: '#FFFFFF', color: '#FFFFFF', label: 'White' },
  { value: '#FFE873', color: '#FFE873', label: 'Yellow' },
  { value: '#BDE7C9', color: '#BDE7C9', label: 'Mint' },
  { value: '#A8D8FF', color: '#A8D8FF', label: 'Sky' },
];

const OUTLINE_COLOURS: SwatchOption<string>[] = [
  { value: '#000000', color: '#000000', label: 'Black' },
  { value: '#2B2B2B', color: '#2B2B2B', label: 'Charcoal' },
  { value: '#0B1B3A', color: '#0B1B3A', label: 'Navy' },
  { value: '#3A1A0B', color: '#3A1A0B', label: 'Brown' },
];

/** A colour saved earlier that is not one of the swatches stays selectable, and visibly chosen. */
const withSaved = (options: SwatchOption<string>[], saved: string) => (options.some((o) => o.value.toLowerCase() === saved.toLowerCase()) ? options : [...options, { value: saved, color: saved, label: `Saved colour ${saved}` }]);
const chosen = (options: SwatchOption<string>[], saved: string) => options.find((o) => o.value.toLowerCase() === saved.toLowerCase())?.value ?? saved;

type FontChoice = Pick<(typeof SUBTITLE_FONTS)[number], 'value' | 'label' | 'detail' | 'css'>;

/** The font choices, each drawn in its own face. */
function FontPicker({ value, options, onChange }: { value: string; options: FontChoice[]; onChange: (v: string) => void }) {
  return (
    <div className="font-picker" role="radiogroup" aria-label="Subtitle font">
      {options.map((f) => (
        <button key={f.value} type="button" role="radio" aria-checked={f.value === value} title={f.detail} className={`font-tile ${f.value === value ? 'is-on' : ''}`} onClick={() => onChange(f.value)}>
          <span className="font-tile__sample" style={{ fontFamily: f.css }}>
            Aa
          </span>
          <span className="font-tile__name">{f.label}</span>
        </button>
      ))}
    </div>
  );
}

/** Whether Windows has a font, told by whether asking for it changes how wide some text is drawn. */
function fontInstalled(name: string): boolean {
  try {
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) return true;
    const width = (family: string) => {
      ctx.font = `72px ${family}`;
      return ctx.measureText('mmmmmmmmmlli1WQ@').width;
    };
    return ['monospace', 'serif'].some((generic) => width(`'${name}', ${generic}`) !== width(generic));
  } catch {
    return true;
  }
}

// ---------- The preview ----------

const PREVIEW_HEIGHT = 132;
const PREVIEW_LINE = 'Where were you last night?';
type Backdrop = 'picture' | 'bright' | 'dark';

/**
 * The line as the player would draw it, in the same three layers: the copy behind (shadow), the
 * border, the letters; or a panel behind them. Drawn at half the player's scale.
 */
function SubtitlePreview({ style, backdrop }: { style: Settings['subtitleStyle']; backdrop: Backdrop }) {
  const p = subtitlePreview(style);
  const blurId = `sub-blur-${useId().replace(/[^a-z0-9]/gi, '')}`;
  const fill = useRef<SVGTextElement>(null);
  const [extent, setExtent] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  // The box wraps the line's own box (its width and the font's full height), which only the drawn text knows.
  useLayoutEffect(() => {
    if (!p.box || !fill.current) return;
    const measure = () => {
      const b = fill.current?.getBBox();
      if (b && b.width) setExtent((old) => (old && old.x === b.x && old.y === b.y && old.width === b.width && old.height === b.height ? old : { x: b.x, y: b.y, width: b.width, height: b.height }));
    };
    measure();
    // Again once the face has loaded, and when the picture changes width.
    void document.fonts?.ready.then(measure);
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [!!p.box, p.fontFamily, p.fontSize, p.fontWeight, p.lift]);

  const text = { x: '50%', y: PREVIEW_HEIGHT - p.lift, textAnchor: 'middle' as const, dominantBaseline: 'text-after-edge' as const, fontFamily: p.fontFamily, fontSize: p.fontSize, fontWeight: p.fontWeight };
  const soft = p.blur > 0 ? `url(#${blurId})` : undefined;
  return (
    <div className={`sub-preview sub-preview--drawn sub-preview--${backdrop}`} aria-hidden>
      <svg width="100%" height={PREVIEW_HEIGHT}>
        {p.blur > 0 && (
          <defs>
            <filter id={blurId} x="-10%" y="-60%" width="120%" height="220%">
              <feGaussianBlur stdDeviation={p.blur} />
            </filter>
          </defs>
        )}
        {p.box && extent && <rect x={extent.x - p.box.pad} y={extent.y - p.box.pad} width={extent.width + 2 * p.box.pad} height={extent.height + 2 * p.box.pad} fill="#000" opacity={p.box.opacity} />}
        {p.shadow && (
          <text {...text} fill="#000" stroke="#000" strokeWidth={p.shadow.strokeWidth} strokeLinejoin="round" opacity={p.shadow.opacity} transform={`translate(${p.shadow.offset} ${p.shadow.offset})`} filter={soft}>
            {PREVIEW_LINE}
          </text>
        )}
        {p.outline && (
          <text {...text} fill={p.outline.color} stroke={p.outline.color} strokeWidth={p.outline.strokeWidth} strokeLinejoin="round" filter={soft}>
            {PREVIEW_LINE}
          </text>
        )}
        <text {...text} ref={fill} fill={p.fill}>
          {PREVIEW_LINE}
        </text>
      </svg>
    </div>
  );
}

// ---------- Subtitle sources ----------

/** The list after `from` is moved to where `to` was. */
function moved<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

function useBusy() {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const run = async (work: () => Promise<string | void>) => {
    setBusy(true);
    setNote(null);
    try {
      const said = await work();
      if (said) setNote({ ok: true, text: said });
      forgetSearches();
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : 'That did not work.' });
    } finally {
      setBusy(false);
    }
  };
  return { busy, note, run };
}

function Note({ note }: { note: { ok: boolean; text: string } | null }) {
  return (
    <p className={`subsrc__note ${note && !note.ok ? 'is-problem' : ''}`} role="status" aria-live="polite">
      {note?.text}
    </p>
  );
}

function OpenSubtitlesAccount() {
  const os = useSubtitleAccounts((s) => s.saved.opensubtitles);
  const [key, setKey] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const { busy, note, run } = useBusy();
  const hasKey = !!osAppKey();
  const signedIn = !!os?.token;
  return (
    <div className="subsrc__account">
      {!hasKey && (
        <>
          <p className="subsrc__words">
            This build of ROVE has no OpenSubtitles application key. It is one key for ROVE itself, registered by whoever builds it at opensubtitles.com (your profile, then API consumers). OpenSubtitles does not let an app ask each person for
            a key of their own: everyone else signs in with their account instead.
          </p>
          <div className="inline-form">
            <TextField value={key} onChange={setKey} secret placeholder="ROVE’s application key" aria-label="ROVE’s OpenSubtitles application key" onKeyDown={(e) => e.key === 'Enter' && key.trim() && void run(() => setOsAppKey(key).then(() => setKey('')))} />
            <Button variant="primary" busy={busy} disabled={!key.trim()} onClick={() => void run(() => setOsAppKey(key).then(() => setKey('')))}>
              Save
            </Button>
          </div>
        </>
      )}
      {hasKey && !signedIn && (
        <div className="inline-form inline-form--wrap">
          <TextField value={name} onChange={setName} placeholder="OpenSubtitles user name" aria-label="OpenSubtitles user name" autoComplete="off" />
          <TextField value={password} onChange={setPassword} secret placeholder="Password" aria-label="OpenSubtitles password" onKeyDown={(e) => e.key === 'Enter' && name.trim() && password && void run(() => signInOs(name, password).then(() => setPassword('')))} />
          <Button variant="primary" busy={busy} disabled={!name.trim() || !password} onClick={() => void run(() => signInOs(name, password).then(() => setPassword('')))}>
            Sign in
          </Button>
        </div>
      )}
      <div className="subsrc__actions">
        {signedIn && (
          <span className="subsrc__words">
            Signed in as {os?.username}
            {os?.vip ? ' (VIP)' : ''}
            {os?.allowed ? `: ${os.allowed.toLocaleString('en-US')} downloads a day.` : '.'} The sign-in is kept on this PC, encrypted for your Windows account, to renew it each day.
          </span>
        )}
        {hasKey && (
          <Button variant="secondary" busy={busy} onClick={() => void run(() => testSource('opensubtitles'))}>
            Test
          </Button>
        )}
        {signedIn && (
          <Button variant="ghost" disabled={busy} onClick={() => void run(() => signOutOs())}>
            Sign out
          </Button>
        )}
        {hasKey && !BUILT_IN_OS_KEY && !signedIn && (
          <Button variant="ghost" disabled={busy} onClick={() => void run(() => removeOsAppKey())}>
            Remove the key
          </Button>
        )}
      </div>
      <Note note={note} />
      <button type="button" className="s-link subsrc__credit" onClick={() => send({ t: 'open-external', url: OS_CREDIT.url })}>
        {OS_CREDIT.text}
      </button>
    </div>
  );
}

function SubdlAccount() {
  const saved = useSubtitleAccounts((s) => s.saved.subdl?.key);
  const [key, setKey] = useState('');
  const { busy, note, run } = useBusy();
  return (
    <div className="subsrc__account">
      {saved ? (
        <div className="subsrc__actions">
          <span className="subsrc__words">Using your key ending in …{saved.slice(-4)}.</span>
          <Button variant="secondary" busy={busy} onClick={() => void run(() => testSource('subdl'))}>
            Test
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => void run(() => removeSubdlKey())}>
            Remove
          </Button>
        </div>
      ) : (
        <div className="inline-form">
          <TextField value={key} onChange={setKey} secret placeholder="Your SubDL API key" aria-label="Your SubDL API key" onKeyDown={(e) => e.key === 'Enter' && key.trim() && void run(() => setSubdlKey(key).then(() => (setKey(''), 'SubDL accepts the key.')))} />
          <Button variant="primary" busy={busy} disabled={!key.trim()} onClick={() => void run(() => setSubdlKey(key).then(() => (setKey(''), 'SubDL accepts the key.')))}>
            Save
          </Button>
        </div>
      )}
      <Note note={note} />
    </div>
  );
}

/** The web sources in the person's order: drag one, or focus its handle and use the arrow keys. */
function SubtitleSources({ value, onChange }: { value: Settings['languages']['onlineSources']; onChange: (v: Settings['languages']['onlineSources']) => void }) {
  const limits = useSubtitleAccounts((s) => s.limits);
  const saved = useSubtitleAccounts((s) => s.saved);
  const [dragging, setDragging] = useState<SubtitleSourceId | null>(null);
  const [said, setSaid] = useState('');
  const handles = useRef(new Map<SubtitleSourceId, HTMLButtonElement>());
  useEffect(() => void loadSubtitleAccounts(), []);

  const move = (id: SubtitleSourceId, to: number) => {
    const from = value.findIndex((s) => s.id === id);
    const next = moved(value, from, to);
    if (next === value) return;
    onChange(next);
    setSaid(`${SOURCE_NAMES[id]} is now ${to + 1} of ${value.length}.`);
    // The handle keeps the keyboard focus through the reorder.
    requestAnimationFrame(() => handles.current.get(id)?.focus());
  };
  const status = (id: SubtitleSourceId) => {
    const ready = id === 'opensubtitles' ? !!(BUILT_IN_OS_KEY || saved.opensubtitles?.appKey) : !!saved.subdl?.key;
    if (!ready) return 'Not set up';
    return limitsText(id, limits[id], id === 'opensubtitles' ? !!saved.opensubtitles?.token : true) ?? 'Ready';
  };

  return (
    <div className="subsrc-list">
      <ol className="subsrc__list">
        {value.map((s, i) => (
          <li
            key={s.id}
            className={`subsrc ${s.on ? '' : 'is-off'} ${dragging === s.id ? 'is-dragging' : ''}`}
            data-setting={`subtitles.${s.id}`}
            onDragOver={(e) => {
              if (!dragging) return;
              e.preventDefault();
              if (dragging !== s.id) move(dragging, i);
            }}
            onDrop={(e) => e.preventDefault()}
          >
            <div className="subsrc__head">
              <button
                type="button"
                className="subsrc__grip"
                draggable
                ref={(el) => void (el ? handles.current.set(s.id, el) : handles.current.delete(s.id))}
                aria-label={`Move ${SOURCE_NAMES[s.id]}: place ${i + 1} of ${value.length}. Use the up and down arrow keys.`}
                title="Drag to reorder, or use the arrow keys"
                onDragStart={(e) => {
                  setDragging(s.id);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', SOURCE_NAMES[s.id]);
                }}
                onDragEnd={() => setDragging(null)}
                onKeyDown={(e) => {
                  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
                  e.preventDefault();
                  move(s.id, Math.max(0, Math.min(value.length - 1, i + (e.key === 'ArrowUp' ? -1 : 1))));
                }}
              >
                <GripVertical size={16} />
              </button>
              <span className="subsrc__place">{i + 1}</span>
              <div className="subsrc__text">
                <span className="s-row__label">{SOURCE_NAMES[s.id]}</span>
                <span className="s-row__hint">
                  {status(s.id)}. {entryOf(`subtitles.${s.id}`)?.hint}
                </span>
              </div>
              <Switch checked={s.on} onChange={(on) => onChange(value.map((x) => (x.id === s.id ? { ...x, on } : x)))} label={`Search ${SOURCE_NAMES[s.id]}`} />
            </div>
            {s.on && (s.id === 'opensubtitles' ? <OpenSubtitlesAccount /> : <SubdlAccount />)}
          </li>
        ))}
      </ol>
      <span className="visually-hidden" role="status" aria-live="polite">
        {said}
      </span>
    </div>
  );
}

// ---------- The page ----------

export function SubtitlesSection() {
  const l = useSettings((x) => x.settings.languages);
  const st = useSettings((x) => x.settings.subtitleStyle);
  const set = useSettings((x) => x.set);
  const [backdrop, setBackdrop] = useState<Backdrop>('picture');

  const font = subtitleFont(st.font);
  // Only what this PC really has (they all come with Windows; this guards an unusual install),
  // plus a font saved from elsewhere (a restored backup), so the choice in effect is always shown.
  const fonts = useMemo<FontChoice[]>(() => {
    const have: FontChoice[] = SUBTITLE_FONTS.filter((f) => f.value === DEFAULT_SUBTITLE_FONT || fontInstalled(f.value));
    return have.some((f) => f.value === font) ? have : [...have, { value: font, label: font, detail: 'Saved earlier', css: `'${font.replace(/['\\]/g, '')}', sans-serif` }];
  }, [font]);
  const fontMissing = !fontInstalled(font);
  const face = subtitleFace(font, st.weight);
  const outlined = st.edge === 'outline' || st.edge === 'both';
  const dropped = st.edge === 'shadow' || st.edge === 'both';
  const boxed = st.background === 'box';
  const textColours = withSaved(TEXT_COLOURS, st.color);
  const outlineColours = withSaved(OUTLINE_COLOURS, st.outlineColor);
  const edgeHint =
    boxed && dropped
      ? 'A box takes the drop shadow’s place, so only the outline is drawn.'
      : st.background === 'shadow' && st.edge !== 'none'
        ? 'With the soft shadow behind, the outline and the drop shadow are drawn soft-edged too.'
        : undefined;

  return (
    <>
      <Group title="Languages" note="A language answers in its regional kinds too: Portuguese from Portugal is used for a Brazilian reader before the next language. Each show also remembers the audio and subtitles you pick while watching it, and that choice wins over these.">
        <SettingRow id="languages.audio" stacked>
          <LanguageList value={l.audio} onChange={(v) => set('languages', { audio: v })} kind="audio language" empty="None chosen: each title plays its own default audio." />
        </SettingRow>
        <SettingRow id="languages.subtitles" stacked>
          <LanguageList value={l.subtitles} onChange={(v) => set('languages', { subtitles: v })} kind="subtitle language" empty="None chosen: subtitles only come on when you pick them in the player." />
        </SettingRow>
        <SettingRow id="languages.animeAudio" hint={ANIME.find((a) => a.value === l.animeAudio)?.detail}>
          <Segmented label="Anime plays" value={l.animeAudio} options={ANIME.map(({ value, label }) => ({ value, label }))} onChange={(v) => set('languages', { animeAudio: v })} />
        </SettingRow>
      </Group>

      <Group title="Subtitles">
        <SettingRow id="languages.subtitleMode" hint={SUB_MODES.find((m) => m.value === l.subtitleMode)?.detail}>
          <Segmented label="Turn subtitles on" value={l.subtitleMode} options={SUB_MODES.map(({ value, label }) => ({ value, label }))} onChange={(v) => set('languages', { subtitleMode: v })} />
        </SettingRow>
        <SettingRow id="languages.subtitleType" hint={SUB_TYPES.find((t) => t.value === l.subtitleType)?.detail}>
          <Segmented label="Kind of subtitles" value={l.subtitleType} options={SUB_TYPES.map(({ value, label }) => ({ value, label }))} onChange={(v) => set('languages', { subtitleType: v })} />
        </SettingRow>
      </Group>

      <Group title="Subtitle sources" note="Your subtitle addons are asked as before. These are searched as well, with your own account or key, kept encrypted on this PC and used by every profile.">
        <SettingRow id="languages.onlineSources" stacked>
          <SubtitleSources value={l.onlineSources} onChange={(v) => set('languages', { onlineSources: v })} />
        </SettingRow>
        <SettingRow id="languages.onlineAuto">
          <Switch checked={l.onlineAuto} onChange={(v) => set('languages', { onlineAuto: v })} label="Pick the best match by itself" />
        </SettingRow>
      </Group>

      <div className="sub-look">
        <div className="sub-look__top">
          <div className="sub-look__bar">
            <h3 className="s-group__title">Subtitle look</h3>
            <div className="segmented segmented--sm" role="radiogroup" aria-label="Preview over">
              {(['picture', 'bright', 'dark'] as Backdrop[]).map((b) => (
                <button key={b} type="button" role="radio" aria-checked={backdrop === b} className={`segmented__item ${backdrop === b ? 'is-on' : ''}`} onClick={() => setBackdrop(b)}>
                  {b === 'picture' ? 'Picture' : b === 'bright' ? 'Bright scene' : 'Dark scene'}
                </button>
              ))}
            </div>
          </div>
          <SubtitlePreview style={st} backdrop={backdrop} />
        </div>
        <Group note="The preview is half the size of the real thing, and is drawn the way the player draws: letters, their edge, and what is behind them.">
          <SettingRow id="subtitleStyle.size">
            <Slider value={st.size} min={28} max={80} onChange={(v) => set('subtitleStyle', { size: v })} label="Subtitle size" format={(v) => (SIZE_NAMES[v] ? `${v} · ${SIZE_NAMES[v]}` : String(v))} />
          </SettingRow>
          <SettingRow id="subtitleStyle.font" stacked hint={fontMissing ? `${font} is not installed on this PC, so the player draws subtitles in its fallback font. Pick one of the others.` : undefined}>
            <FontPicker value={font} options={fonts} onChange={(v) => set('subtitleStyle', { font: v })} />
          </SettingRow>
          <SettingRow id="subtitleStyle.weight" hint={face.exact ? undefined : `${font} has no medium weight, so it is drawn regular. Segoe UI has one.`}>
            <Segmented
              label="Weight"
              value={st.weight}
              onChange={(v) => set('subtitleStyle', { weight: v })}
              options={[
                { value: 'regular', label: 'Regular' },
                { value: 'medium', label: 'Medium' },
                { value: 'bold', label: 'Bold' },
              ]}
            />
          </SettingRow>
          <SettingRow id="subtitleStyle.color">
            <Swatches label="Text colour" value={chosen(textColours, st.color)} options={textColours} onChange={(v) => set('subtitleStyle', { color: v })} />
          </SettingRow>
          <SettingRow id="subtitleStyle.edge" hint={edgeHint}>
            <Segmented
              label="Edge"
              value={st.edge}
              onChange={(v) => set('subtitleStyle', { edge: v })}
              options={[
                { value: 'none', label: 'None' },
                { value: 'outline', label: 'Outline' },
                { value: 'shadow', label: 'Drop shadow' },
                { value: 'both', label: 'Both' },
              ]}
            />
          </SettingRow>
          <SettingRow id="subtitleStyle.background">
            <Segmented
              label="Behind the text"
              value={st.background}
              onChange={(v) => set('subtitleStyle', { background: v })}
              options={[
                { value: 'none', label: 'None' },
                { value: 'shadow', label: 'Soft shadow' },
                { value: 'box', label: 'Box' },
              ]}
            />
          </SettingRow>
          <SettingRow id="subtitleStyle.backgroundOpacity" disabled={st.background === 'none' && 'Nothing is behind the text.'}>
            <Slider value={st.backgroundOpacity} min={0} max={100} step={5} onChange={(v) => set('subtitleStyle', { backgroundOpacity: v })} label="Opacity of what is behind the text" format={(v) => `${v} %`} />
          </SettingRow>
          <SettingRow id="subtitleStyle.keepStyling">
            <Switch checked={st.keepStyling} onChange={(v) => set('subtitleStyle', { keepStyling: v })} label="Styled subtitles keep their own look" />
          </SettingRow>
        </Group>
        <Advanced section="languages" contains="Edge thickness and colour, position, timing offset">
          <Group>
            <SettingRow id="subtitleStyle.outlineSize" disabled={st.edge === 'none' && 'The edge is set to None.'}>
              <Slider value={st.outlineSize} min={THICKNESS_MIN} max={THICKNESS_MAX} step={0.5} onChange={(v) => set('subtitleStyle', { outlineSize: v })} label="Edge thickness" format={(v) => v.toFixed(1)} />
            </SettingRow>
            <SettingRow id="subtitleStyle.outlineColor" disabled={!outlined && 'The edge has no outline.'}>
              <Swatches label="Outline colour" value={chosen(outlineColours, st.outlineColor)} options={outlineColours} onChange={(v) => set('subtitleStyle', { outlineColor: v })} />
            </SettingRow>
            <SettingRow id="subtitleStyle.marginY">
              <Slider value={st.marginY} min={10} max={160} step={2} onChange={(v) => set('subtitleStyle', { marginY: v })} label="Distance from the bottom" format={(v) => String(v)} />
            </SettingRow>
            <SettingRow id="subtitleStyle.delayMs">
              <Slider
                value={Math.max(-3000, Math.min(3000, st.delayMs))}
                min={-3000}
                max={3000}
                step={50}
                onChange={(v) => set('subtitleStyle', { delayMs: Math.max(-DELAY_LIMIT_MS, Math.min(DELAY_LIMIT_MS, v)) })}
                label="Subtitle timing offset, in milliseconds"
                format={(v) => `${v > 0 ? '+' : ''}${v} ms`}
              />
            </SettingRow>
          </Group>
        </Advanced>
      </div>
    </>
  );
}
