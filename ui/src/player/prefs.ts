// Settings that reach mpv, and per-show audio/subtitle choices.

import { mpv } from '../bridge';
import { debouncedWriter, docs } from '../lib/native';
import { profileDoc } from '../state/profiles';
import { settingsNow, type Settings, subtitleFont } from '../state/settings';
import type { Track } from './store';

/**
 * The audio offset setting as mpv's `audio-delay`, in seconds. The setting says how far the sound
 * runs behind the picture (Bluetooth headphones): raising it makes the video wait to match. In
 * mpv a positive `audio-delay` holds the sound back and a negative one holds the video back, so
 * the sign turns round; sent as it was, raising the offset pushed the sound even further behind.
 */
export function audioDelaySeconds(offsetMs: number): number {
  return offsetMs ? -offsetMs / 1000 : 0;
}

/** The subtitle timing offset as mpv's `sub-delay`: seconds, positive shows subtitles later. */
export function subtitleDelaySeconds(offsetMs: number): number {
  return offsetMs ? offsetMs / 1000 : 0;
}

// ---------- Subtitle look ----------
//
// libass (which mpv draws text subtitles with) has three layers per line: the letters, a border
// round them, and one "shadow", a copy of letters and border in the back colour, moved down and
// right. A blur softens border and shadow together, and softens the letters themselves when there
// is no border. A box replaces the shadow. Everything the settings offer is made from those, and
// the Settings preview is drawn from this same description so the two cannot drift apart.
// Sizes are mpv's "scaled pixels": real pixels when the video is drawn 720 high.
// Each value below was checked against frames drawn by the libmpv ROVE ships (0.40, libass 0.17.4).

/** `sub-blur` for the soft shadow. This libmpv draws it as a Gaussian with the deviation below. */
export const SOFT_BLUR = 1;
/** Standard deviation of `sub-blur=1` in scaled pixels, measured on a drawn frame (2.08 px at 720). */
export const SOFT_BLUR_SIGMA = 2.08;
/** How far the soft shadow sits down and right when the edge has no drop shadow of its own. */
export const SOFT_OFFSET = 2;
/** How far the soft shadow spreads round the letters when there is no outline to spread it. */
export const HALO = 2.5;
/** Space between the text's line box and the box's edge (`sub-shadow-offset` in the box style). */
export const BOX_PAD = 4;

export type SubtitleStyle = Settings['subtitleStyle'];

/** Fonts with a real weight between regular and bold that the player can load by name. */
const MEDIUM_FACE: Record<string, string> = { 'Segoe UI': 'Segoe UI Semibold' };

export interface SubtitleFace {
  /** The name mpv is given. */
  font: string;
  bold: boolean;
  /** The same face for the page: the family the person chose, and its weight. */
  cssWeight: 400 | 600 | 700;
  /** False when the font has no medium face, so medium is drawn as regular. */
  exact: boolean;
}

/**
 * mpv has bold or not (`sub-bold`), no weight scale. Medium is the font's own in-between face
 * where Windows has one the player can ask for by name (Segoe UI Semibold); the other faces have
 * none, and are drawn regular.
 */
export function subtitleFace(font: string | undefined, weight: SubtitleStyle['weight']): SubtitleFace {
  const family = subtitleFont(font);
  if (weight === 'bold') return { font: family, bold: true, cssWeight: 700, exact: true };
  const medium = weight === 'medium' ? MEDIUM_FACE[family] : undefined;
  if (medium) return { font: medium, bold: false, cssWeight: 600, exact: true };
  return { font: family, bold: false, cssWeight: 400, exact: weight !== 'medium' };
}

/** `#RRGGBB` with an opacity from 0 to 1, as mpv's `#AARRGGBB`. */
export function withAlpha(color: string, opacity: number): string {
  const rgb = /^#?([0-9a-f]{6})$/i.exec(color.trim())?.[1] ?? '000000';
  const a = Math.round(Math.min(1, Math.max(0, opacity)) * 255);
  return `#${a.toString(16).padStart(2, '0')}${rgb}`.toUpperCase();
}

export interface SubtitleLook {
  face: SubtitleFace;
  size: number;
  color: string;
  marginY: number;
  /** The border round the letters. `visible` is false for the unseen one that only spreads the soft shadow. */
  outline: { size: number; color: string; visible: boolean };
  /** The copy behind the text, moved down and right by `offset`; null when there is none. */
  shadow: { offset: number; opacity: number } | null;
  /** `sub-blur`: softens outline and shadow. 0 leaves them hard. */
  blur: number;
  /** The panel behind all the lines; null when there is none. */
  box: { pad: number; opacity: number } | null;
  /** The edge asked for a drop shadow, and the box left no room for one. */
  shadowDropped: boolean;
}

/** What the subtitle style draws, layer by layer. */
export function subtitleLook(st: SubtitleStyle): SubtitleLook {
  const thickness = st.outlineSize;
  const outlined = st.edge === 'outline' || st.edge === 'both';
  const dropped = st.edge === 'shadow' || st.edge === 'both';
  const opacity = Math.min(100, Math.max(0, st.backgroundOpacity)) / 100;
  const base = { face: subtitleFace(st.font, st.weight), size: st.size, color: st.color, marginY: st.marginY };
  const outline = { size: outlined ? thickness : 0, color: st.outlineColor, visible: outlined };
  if (st.background === 'box') return { ...base, outline, shadow: null, blur: 0, box: { pad: BOX_PAD, opacity }, shadowDropped: dropped };
  if (st.background === 'shadow') {
    return {
      ...base,
      // Without a border the blur would smear the letters themselves, so an unseen border carries it.
      outline: outlined ? outline : { size: HALO, color: st.outlineColor, visible: false },
      shadow: { offset: dropped ? thickness : SOFT_OFFSET, opacity },
      blur: SOFT_BLUR,
      box: null,
      shadowDropped: false,
    };
  }
  return { ...base, outline, shadow: dropped ? { offset: thickness, opacity: 1 } : null, blur: 0, box: null, shadowDropped: false };
}

/**
 * The look as mpv properties, in the order they are sent. `sub-border-size`, `sub-border-color`
 * and `sub-shadow-color` are mpv's older names for `sub-outline-size`, `sub-outline-color` and
 * `sub-back-color`; the back colour is the shadow's colour in the outline style and the panel's
 * in the box style, where `sub-shadow-offset` is the panel's padding instead.
 */
export function subtitleMpvProps(st: SubtitleStyle): [name: string, value: string | number | boolean][] {
  const look = subtitleLook(st);
  const back = look.box ? withAlpha('#000000', look.box.opacity) : look.shadow ? withAlpha('#000000', look.shadow.opacity) : '#00000000';
  return [
    ['sub-font', look.face.font],
    ['sub-font-size', look.size],
    ['sub-color', look.color],
    ['sub-bold', look.face.bold],
    ['sub-margin-y', look.marginY],
    ['sub-border-style', look.box ? 'background-box' : 'outline-and-shadow'],
    ['sub-border-color', look.outline.visible ? look.outline.color : '#00000000'],
    ['sub-border-size', look.outline.size],
    ['sub-shadow-offset', look.box ? look.box.pad : look.shadow ? look.shadow.offset : 0],
    ['sub-back-color', back],
    ['sub-blur', look.blur],
    ['sub-ass-override', assOverride(st.keepStyling)],
  ];
}

/**
 * `sub-ass-override` for styled subtitles (ASS/SSA). "scale" is mpv's default: the file is drawn
 * as its author wrote it (ROVE changes none of the `--sub-ass-*` options or `sub-scale`, so it
 * draws the same as "no"). "force" puts the person's font, size, colour and edge on dialogue,
 * while mpv leaves lines it takes for signs (positioned ones) alone. Never "strip": that turns
 * every sign and song into a plain line at the bottom. Plain subtitles (SRT) are drawn in the
 * person's style under either value, with their italics and colours kept.
 */
export function assOverride(keepStyling: boolean): 'scale' | 'force' {
  return keepStyling ? 'scale' : 'force';
}

/** Pushes the player-facing settings into mpv (on start and whenever they change). */
export function applyPlayerSettings(s: Settings = settingsNow()) {
  for (const [name, value] of subtitleMpvProps(s.subtitleStyle)) mpv.set(name, value);
  mpv.set('hwdec', s.playback.hwdec);
  mpv.set('volume-max', s.audio.volumeMax);
  mpv.set('audio-delay', audioDelaySeconds(s.audio.delayMs));
  mpv.set('audio-spdif', s.audio.passthrough ? 'ac3,eac3,dts,dts-hd,truehd' : '');
  mpv.set('audio-exclusive', s.audio.passthrough);
  mpv.set('af', s.audio.normalize ? 'lavfi=[dynaudnorm=f=200:g=11:p=0.9:m=8]' : '');
}

// ---------- Per-show track memory ----------

export interface TrackChoice {
  audioLang?: string;
  audioTitle?: string;
  subLang?: string;
  subTitle?: string;
  /** The user turned subtitles off for this show. */
  subOff?: boolean;
  forced?: boolean;
}

let memory: Record<string, TrackChoice> = {};
let writer = debouncedWriter((v) => docs.write(profileDoc('tracks'), v), 1000);

export async function loadTrackMemory() {
  writer.flush();
  const name = profileDoc('tracks');
  writer = debouncedWriter((v) => docs.write(name, v), 1000);
  memory = (await docs.read<Record<string, TrackChoice>>(name).catch(() => null)) ?? {};
}

export function trackMemory(metaId: string): TrackChoice | undefined {
  return memory[metaId];
}

export function rememberTracks(metaId: string, patch: TrackChoice) {
  memory = { ...memory, [metaId]: { ...memory[metaId], ...patch } };
  writer.save(memory);
}

export function flushTrackMemory() {
  return writer.flush();
}

// ---------- Languages ----------

const ISO3: Record<string, string> = {
  eng: 'en', spa: 'es', fre: 'fr', fra: 'fr', ger: 'de', deu: 'de', ita: 'it', jpn: 'ja', kor: 'ko', chi: 'zh', zho: 'zh',
  por: 'pt', rus: 'ru', ara: 'ar', hin: 'hi', dut: 'nl', nld: 'nl', swe: 'sv', nor: 'no', nob: 'no', dan: 'da', fin: 'fi',
  pol: 'pl', tur: 'tr', gre: 'el', ell: 'el', heb: 'he', tha: 'th', vie: 'vi', ind: 'id', ces: 'cs', cze: 'cs', hun: 'hu',
  ukr: 'uk', ron: 'ro', rum: 'ro', bul: 'bg', hrv: 'hr', srp: 'sr', slk: 'sk', slo: 'sk', slv: 'sl', lit: 'lt', lav: 'lv',
  est: 'et', msa: 'ms', may: 'ms', fil: 'tl', tgl: 'tl', per: 'fa', fas: 'fa', ben: 'bn', tam: 'ta', tel: 'te', cat: 'ca',
  // Codes that carry a regional variant in themselves (see CODE_VARIANT).
  cmn: 'zh', yue: 'zh', chs: 'zh', cht: 'zh', pob: 'pt', pb: 'pt', spl: 'es',
};

const NAMES: Record<string, string> = {
  english: 'en', spanish: 'es', español: 'es', espanol: 'es', castellano: 'es', french: 'fr', français: 'fr', francais: 'fr', german: 'de', deutsch: 'de',
  italian: 'it', italiano: 'it', japanese: 'ja', 日本語: 'ja', korean: 'ko', 한국어: 'ko', chinese: 'zh', 中文: 'zh', mandarin: 'zh', cantonese: 'zh',
  portuguese: 'pt', português: 'pt', portugues: 'pt', russian: 'ru', русский: 'ru', arabic: 'ar', hindi: 'hi', dutch: 'nl', nederlands: 'nl',
  swedish: 'sv', norwegian: 'no', danish: 'da', finnish: 'fi', polish: 'pl', polski: 'pl', turkish: 'tr', türkçe: 'tr', greek: 'el', hebrew: 'he',
  thai: 'th', vietnamese: 'vi', indonesian: 'id', czech: 'cs', hungarian: 'hu', ukrainian: 'uk', romanian: 'ro',
};

/** "eng", "en", "en-US", "English" all to "en". The regional variant is dropped: see `parseLang` for it. */
export function normLang(code?: string): string | undefined {
  if (!code) return undefined;
  const c = code.trim().toLowerCase();
  if (!c || c === 'und') return undefined;
  const base = c.split(/[-_]/)[0];
  if (ISO3[base]) return ISO3[base];
  if (base.length === 2) return base;
  return NAMES[base] ?? base;
}

/**
 * A language and, for the four where it matters to a reader, which kind: Portuguese of Brazil or
 * Portugal, Spanish of Latin America or Spain, Chinese in simplified or traditional characters,
 * French of Canada or France.
 */
export interface LangTag {
  base: string;
  variant?: 'br' | 'pt' | '419' | 'es' | 'hans' | 'hant' | 'ca' | 'fr';
}

const CODE_VARIANT: Record<string, LangTag['variant']> = { chs: 'hans', cht: 'hant', yue: 'hant', pob: 'br', pb: 'br', spl: '419' };
const LATIN_AMERICA = new Set(['419', 'mx', 'ar', 'co', 'cl', 'pe', 've', 'la', 'us', 'ec', 'uy', 'bo', 'py', 'cr', 'pa', 'do', 'gt', 'hn', 'sv', 'ni', 'pr', 'cu', 'latam']);

function variantFromSubtags(base: string, subtags: string[]): LangTag['variant'] {
  for (const tag of subtags) {
    if (base === 'zh') {
      if (tag === 'hans' || tag === 'cn' || tag === 'sg' || tag === 'chs') return 'hans';
      if (tag === 'hant' || tag === 'tw' || tag === 'hk' || tag === 'mo' || tag === 'cht' || tag === 'bg') return 'hant';
    } else if (base === 'pt') {
      if (tag === 'br') return 'br';
      if (tag === 'pt') return 'pt';
    } else if (base === 'es') {
      if (LATIN_AMERICA.has(tag)) return '419';
      if (tag === 'es') return 'es';
    } else if (base === 'fr') {
      if (tag === 'ca') return 'ca';
      if (tag === 'fr') return 'fr';
    }
  }
  return undefined;
}

const TITLE_VARIANT: Record<string, [LangTag['variant'], RegExp][]> = {
  pt: [
    ['br', /bra[sz]il|\bpt[-_ ]?br\b|\bbr\b/i],
    ['pt', /portugal|europe|ib[eé]ric|\bpt[-_ ]pt\b/i],
  ],
  es: [
    ['419', /latin|latam|am[eé]rica|mexic|\b419\b/i],
    ['es', /spain|espa[ñn]a|castil|castell|europe/i],
  ],
  zh: [
    ['hans', /simplif|简体|簡體|\bchs\b|\bsc\b|mainland/i],
    ['hant', /tradition|繁體|繁体|\bcht\b|\btc\b|taiwan|hong ?kong|cantonese/i],
  ],
  fr: [
    ['ca', /canad|qu[eé]b|\bvfq\b/i],
    ['fr', /france|\bvff\b|parisi|europe/i],
  ],
};

/**
 * The language of a track or of a preference: "pt-BR", "por" with a title saying "Brazilian",
 * "zh-Hans", "chi" titled "繁體". With no usable code, a title that names a language counts
 * ("English", "Español (Latinoamérica)"). Undefined when nothing says what it is.
 */
export function parseLang(code?: string, title?: string): LangTag | undefined {
  const raw = (code ?? '').trim().toLowerCase();
  const parts = raw && raw !== 'und' ? raw.split(/[-_]/) : [];
  let base = parts.length ? normLang(parts[0]) : undefined;
  let variant: LangTag['variant'];
  if (base) variant = CODE_VARIANT[parts[0]] ?? variantFromSubtags(base, parts.slice(1));
  else if (title) {
    const word = title.toLowerCase().split(/[^\p{L}]+/u).find((w) => NAMES[w]);
    if (word) base = NAMES[word];
    if (/cantonese/i.test(title)) variant = 'hant';
  }
  if (!base) return undefined;
  if (!variant && title) variant = TITLE_VARIANT[base]?.find(([, re]) => re.test(title))?.[0];
  return variant ? { base, variant } : { base };
}

/** The European kind is what a plain "Portuguese", "Spanish" or "French" track nearly always is. */
const PLAIN_KIND = new Set<LangTag['variant']>(['pt', 'es', 'fr']);

/**
 * How well a track's language answers a preferred one: 0 not at all, 3 exactly, 2 the language
 * without the right kind being certain, 1 the language in its other kind (still better than the
 * next language down the list: Portuguese from Portugal for a Brazilian reader, before English).
 */
export function langScore(pref: LangTag, track: LangTag | undefined): number {
  if (!track || track.base !== pref.base) return 0;
  if (!pref.variant) return !track.variant || PLAIN_KIND.has(track.variant) ? 3 : 2;
  if (track.variant === pref.variant) return 3;
  return track.variant ? 1 : 2;
}

// ---------- What a track is ----------

type AnyTrack = Track & { 'hearing-impaired'?: boolean; 'visual-impaired'?: boolean };

const tagOf = (t: Track) => parseLang(t.lang, t.title);
export const isSdh = (t: Track) => (t as AnyTrack)['hearing-impaired'] === true || /\b(sdh|cc|hi|hoh|closed captions?|hearing[ -]impaired|deaf)\b/i.test(t.title ?? '');
/**
 * A track for the lines the audio does not cover: flagged forced, or named so. Anime calls it
 * "Signs & Songs" and seldom sets the flag.
 */
export const isForced = (t: Track) => {
  const title = t.title ?? '';
  if (t.forced === true || /\bforced\b/i.test(title)) return true;
  return /\b(signs?|songs?|s&s)\b/i.test(title) && !/\b(full|dialog(ue)?s?|complete)\b/i.test(title);
};
const isCommentary = (t: Track) => /commentary|comentario/i.test(t.title ?? '');
/** Narration for blind viewers: never the track to start with. */
const isDescription = (t: Track) => (t as AnyTrack)['visual-impaired'] === true || /\b(audio description|descriptive|described)\b/i.test(t.title ?? '');

// ---------- Is it anime? ----------

const ANIME_IDS = /^(kitsu|mal|anilist|anidb|anime-planet|notify):/i;

/**
 * Whether a title is anime, from what ROVE has: an id from an anime catalog (kitsu:, mal:,
 * anilist:, anidb: are only ever given to anime), the addon calling its type or a genre "anime",
 * or the genre Animation together with Japan as the country or Japanese as the language. The
 * last is the common case with Cinemeta and TMDB data and is right for nearly everything, but it
 * also takes in the rare Japanese animation that is not what people call anime, and it misses
 * anime whose data lists neither Japan nor Japanese.
 */
export function isAnime(target: { metaId: string; videoId?: string }, meta?: { type?: string; genres?: string[]; country?: string; language?: string } | null): boolean {
  if (ANIME_IDS.test(target.metaId) || (target.videoId && ANIME_IDS.test(target.videoId))) return true;
  if (!meta) return false;
  if (String(meta.type ?? '').toLowerCase() === 'anime') return true;
  const genres = (meta.genres ?? []).map((g) => String(g).toLowerCase());
  if (genres.includes('anime')) return true;
  const japanese = /\bjapan\b|\bjp\b|日本/i.test(meta.country ?? '') || /japanese|\bja\b|\bjpn\b|日本語/i.test(meta.language ?? '');
  return genres.includes('animation') && japanese;
}

// ---------- Choosing tracks ----------

export interface Selection {
  aid?: number | 'no';
  sid?: number | 'no';
}

/** What is known about the title beyond its tracks. */
export interface TitleContext {
  anime?: boolean;
}

export interface TrackPlan extends Selection {
  /** What the rules were after for this file: full subtitles, the forced track only, or none. */
  wanted: 'full' | 'forced' | 'none';
  /** A full subtitle track was found (in the file or from an addon). False when full ones were wanted and none fit. */
  fullFound: boolean;
  /** The audio is in one of the languages the person reads. Undefined when the track says no language. */
  understood?: boolean;
}

const byPreference = <T,>(items: T[], keys: ((item: T) => number)[]): T[] =>
  items
    .map((item, at) => ({ item, at }))
    .sort((a, b) => {
      for (const key of keys) {
        const d = key(b.item) - key(a.item);
        if (d) return d;
      }
      return a.at - b.at;
    })
    .map((x) => x.item);

/**
 * Picks tracks for a new file. The show's remembered choice comes first. Otherwise the audio is
 * the first of the person's audio languages the file has (for anime, the Japanese original when
 * they prefer that), and subtitles follow the mode and the type:
 *
 * - never: off.
 * - forced only: the forced track, if there is one.
 * - always: full subtitles in the first subtitle language the title has.
 * - automatic: full subtitles when the audio is not in one of the subtitle languages (the ones
 *   the person reads); the forced track when it is, or when the audio track says no language.
 *
 * Each language list is walked in order, and a language answers in its regional kinds too (see
 * `langScore`). The type chooses among the full tracks of one language (without or with sound
 * descriptions; the other kind is the fallback before the next language), and "forced" as a type
 * means full tracks are never chosen. A track with no language is only a last resort: a forced
 * one inside the file when no language has one, a full one inside the file when no language has one.
 */
export function planTracks(tracks: Track[], s: Settings, remembered?: TrackChoice, title: TitleContext = {}): TrackPlan {
  const audio = tracks.filter((t) => t.type === 'audio');
  const subs = tracks.filter((t) => t.type === 'sub' && !isCommentary(t));
  const prefAudio = s.languages.audio.map((c) => parseLang(c)).filter((x): x is LangTag => !!x);
  const prefSubs = s.languages.subtitles.map((c) => parseLang(c)).filter((x): x is LangTag => !!x);
  const type = s.languages.subtitleType;
  const out: TrackPlan = { wanted: 'none', fullFound: false };

  // Audio
  const main = (t: Track) => Number(!isCommentary(t) && !isDescription(t));
  let a: Track | undefined;
  let original = false;
  if (remembered?.audioLang) {
    const lang = normLang(remembered.audioLang);
    const same = audio.filter((t) => normLang(t.lang) === lang);
    a = same.find((t) => remembered.audioTitle && t.title === remembered.audioTitle) ?? same.find((t) => t.lang === remembered.audioLang && main(t)) ?? same.find((t) => main(t)) ?? same[0];
  } else if (remembered?.audioTitle) {
    // A track with no language tag is known only by its title.
    a = audio.find((t) => t.title === remembered.audioTitle);
  }
  if (!a && title.anime && s.languages.animeAudio === 'original') {
    a = byPreference(audio.filter((t) => tagOf(t)?.base === 'ja' && main(t)), [(t) => Number(!!t.default)])[0];
    original = !!a;
  }
  if (!a) {
    for (const pref of prefAudio) {
      a = byPreference(audio.filter((t) => langScore(pref, tagOf(t)) > 0 && main(t)), [(t) => langScore(pref, tagOf(t)), (t) => Number(!!t.default)])[0];
      if (a) break;
    }
  }
  if (!a) a = audio.find((t) => t.default && main(t)) ?? audio.find((t) => main(t)) ?? audio.find((t) => t.default) ?? audio[0];
  if (a) out.aid = a.id;
  const audioTag = a ? tagOf(a) : undefined;
  // Subtitle languages are the ones the person reads, so audio in one of them is understood.
  const understood = audioTag ? prefSubs.some((p) => p.base === audioTag.base) : undefined;
  out.understood = understood;

  // Subtitles
  const inFile = (t: Track) => Number(!t.external);
  const kindOrder = (t: Track) => (type === 'sdh' ? Number(isSdh(t)) : Number(!isSdh(t)));
  const best = (cands: Track[], pref?: LangTag) =>
    byPreference(cands, [...(pref ? [(t: Track) => langScore(pref, tagOf(t))] : []), kindOrder, (t) => Number(!!t.default), inFile])[0];
  // The show is watched with full subtitles in a language this file lacks: full subtitles are
  // still what the person wants here, in that language if an addon or the web brings it later.
  const rememberedTag = remembered?.subLang && !remembered.forced && !remembered.subOff ? parseLang(remembered.subLang) : undefined;
  const full = (): Track | undefined => {
    if (type === 'forced' && !rememberedTag) return undefined;
    for (const pref of rememberedTag ? [rememberedTag, ...prefSubs] : prefSubs) {
      const t = best(subs.filter((x) => !isForced(x) && langScore(pref, tagOf(x)) > 0), pref);
      if (t) return t;
    }
    return undefined;
  };
  // The forced track that goes with the audio comes first, when the person reads that language
  // (or lists no subtitle language at all and listens to it): it covers what that audio leaves out.
  const audioListened = !!audioTag && prefAudio.some((p) => p.base === audioTag.base);
  const forcedLangs = [...(audioTag && (understood || (!prefSubs.length && audioListened)) ? [audioTag] : []), ...prefSubs];
  const forced = (): Track | undefined => {
    for (const pref of forcedLangs) {
      const t = best(subs.filter((x) => isForced(x) && langScore(pref, tagOf(x)) > 0), pref);
      if (t) return t;
    }
    // One with no language, inside the file: the forced track of a file with one audio language.
    return best(subs.filter((x) => isForced(x) && !tagOf(x) && !x.external));
  };
  const untaggedFull = () => (type === 'forced' ? undefined : best(subs.filter((x) => !isForced(x) && !tagOf(x) && !x.external)));
  const sid = (t: Track | undefined): number | 'no' => (t ? t.id : 'no');

  if (remembered?.subOff) {
    // Forced subtitles still show for foreign dialogue in a show the user watches without subs.
    out.wanted = 'forced';
    out.sid = sid(forced());
    return out;
  }
  if (remembered?.subLang) {
    const lang = normLang(remembered.subLang);
    const same = tracks.filter((t) => t.type === 'sub' && normLang(t.lang) === lang && (remembered.forced ? isForced(t) : !isForced(t)));
    const t = same.find((x) => remembered.subTitle && x.title === remembered.subTitle) ?? same.find((x) => x.lang === remembered.subLang) ?? same[0];
    if (t) {
      out.wanted = remembered.forced ? 'forced' : 'full';
      out.fullFound = !remembered.forced;
      out.sid = t.id;
      return out;
    }
  } else if (remembered?.subTitle) {
    const t = tracks.find((x) => x.type === 'sub' && x.title === remembered.subTitle);
    if (t) {
      out.wanted = isForced(t) ? 'forced' : 'full';
      out.fullFound = !isForced(t);
      out.sid = t.id;
      return out;
    }
  }

  // 'foreign' is what 'auto' was called until 0.3.1; a value that reached here unread (a setup
  // shared from an older ROVE and applied without a reload) still means the same.
  let mode: Settings['languages']['subtitleMode'] = (s.languages.subtitleMode as string) === 'foreign' ? 'auto' : s.languages.subtitleMode;
  // Anime in its original audio comes with subtitles: "forced only" would leave the person with
  // signs and songs for a language they asked to read, so it acts as automatic. Never stays never.
  if (original && mode === 'forced') mode = 'auto';
  const wantFull = mode === 'always' || (mode === 'auto' && understood === false);
  if (rememberedTag) {
    out.wanted = 'full';
    const t = full() ?? untaggedFull();
    out.fullFound = !!t;
    out.sid = sid(t ?? forced());
  } else if (mode === 'off') {
    out.sid = 'no';
  } else if (wantFull && type !== 'forced') {
    out.wanted = 'full';
    const t = full() ?? untaggedFull();
    out.fullFound = !!t;
    // Nothing full to show: the forced track is still better than nothing.
    out.sid = sid(t ?? forced());
  } else {
    out.wanted = 'forced';
    out.sid = sid(forced());
  }
  return out;
}

/**
 * The track to show when the person turns subtitles back on by hand: the one the show remembers
 * (turning them off keeps it), otherwise full subtitles by the language rules whatever the mode
 * says, otherwise the first there is.
 */
export function trackToTurnOn(tracks: Track[], s: Settings, remembered?: TrackChoice, title: TitleContext = {}): number | undefined {
  const always: Settings = { ...s, languages: { ...s.languages, subtitleMode: 'always' } };
  const plan = planTracks(tracks, always, remembered ? { ...remembered, subOff: false } : undefined, title);
  if (typeof plan.sid === 'number') return plan.sid;
  return tracks.find((t) => t.type === 'sub')?.id;
}

/** The audio and subtitle track to start a file with (see `planTracks`). */
export function chooseTracks(tracks: Track[], s: Settings, remembered?: TrackChoice, title: TitleContext = {}): Selection {
  const { aid, sid } = planTracks(tracks, s, remembered, title);
  const out: Selection = {};
  if (aid !== undefined) out.aid = aid;
  if (sid !== undefined) out.sid = sid;
  return out;
}
