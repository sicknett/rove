import { describe, expect, it } from 'vitest';
import {
  assOverride,
  audioDelaySeconds,
  BOX_PAD,
  chooseTracks,
  HALO,
  isAnime,
  isForced,
  isSdh,
  langScore,
  normLang,
  parseLang,
  planTracks,
  SOFT_BLUR,
  SOFT_OFFSET,
  subtitleDelaySeconds,
  subtitleFace,
  subtitleLook,
  subtitleMpvProps,
  trackToTurnOn,
  withAlpha,
} from './prefs';
import { DEFAULT_SETTINGS, type Settings } from '../state/settings';
import type { Track } from './store';

const tracks: Track[] = [
  { id: 1, type: 'audio', lang: 'jpn', default: true },
  { id: 2, type: 'audio', lang: 'eng', title: 'English' },
  { id: 3, type: 'audio', lang: 'eng', title: 'Director Commentary' },
  { id: 1, type: 'sub', lang: 'eng', title: 'English (Forced)', forced: true },
  { id: 2, type: 'sub', lang: 'eng', title: 'English' },
  { id: 3, type: 'sub', lang: 'eng', title: 'English SDH' },
  { id: 4, type: 'sub', lang: 'spa' },
];

const settings = (patch: Partial<Settings['languages']>): Settings => ({ ...DEFAULT_SETTINGS, languages: { ...DEFAULT_SETTINGS.languages, ...patch } });

/** A film with an English and a French track, and both kinds of subtitles for each. */
const film: Track[] = [
  { id: 1, type: 'audio', lang: 'eng', default: true, title: 'English 5.1' },
  { id: 2, type: 'audio', lang: 'fra', title: 'Français' },
  { id: 3, type: 'audio', lang: 'eng', title: 'Commentary with the director' },
  { id: 1, type: 'sub', lang: 'eng', title: 'Forced', forced: true },
  { id: 2, type: 'sub', lang: 'eng' },
  { id: 3, type: 'sub', lang: 'eng', title: 'SDH' },
  { id: 4, type: 'sub', lang: 'fra', title: 'Forcés', forced: true },
  { id: 5, type: 'sub', lang: 'fra', title: 'Complets' },
];

/** Anime as fansub groups pack it: Japanese audio, and "Signs & Songs" named but not flagged as forced. */
const anime: Track[] = [
  { id: 1, type: 'audio', lang: 'jpn', default: true },
  { id: 1, type: 'sub', lang: 'eng', title: 'Signs & Songs', default: true },
  { id: 2, type: 'sub', lang: 'eng', title: 'Full Subtitles' },
  { id: 3, type: 'sub', lang: 'eng', title: 'Full Subtitles (Honorifics)' },
  { id: 4, type: 'sub', lang: 'spa', title: 'Subtítulos' },
];
const animeWithDub: Track[] = [{ id: 2, type: 'audio', lang: 'eng', title: 'English Dub' }, ...anime];

describe('languages', () => {
  it('normalises language codes', () => {
    expect(normLang('eng')).toBe('en');
    expect(normLang('en-US')).toBe('en');
    expect(normLang('English')).toBe('en');
    expect(normLang('und')).toBeUndefined();
  });

  it('reads the regional kind from the code, or from the title when the code has none', () => {
    expect(parseLang('pt-BR')).toEqual({ base: 'pt', variant: 'br' });
    expect(parseLang('pob')).toEqual({ base: 'pt', variant: 'br' });
    expect(parseLang('por', 'Português (Brasil)')).toEqual({ base: 'pt', variant: 'br' });
    expect(parseLang('por', 'Portuguese (Portugal)')).toEqual({ base: 'pt', variant: 'pt' });
    expect(parseLang('por')).toEqual({ base: 'pt' });
    expect(parseLang('es-419')).toEqual({ base: 'es', variant: '419' });
    expect(parseLang('es-MX')).toEqual({ base: 'es', variant: '419' });
    expect(parseLang('spa', 'Español (Latinoamérica)')).toEqual({ base: 'es', variant: '419' });
    expect(parseLang('spa', 'Castellano')).toEqual({ base: 'es', variant: 'es' });
    expect(parseLang('zh-Hans')).toEqual({ base: 'zh', variant: 'hans' });
    expect(parseLang('zh-Hant-TW')).toEqual({ base: 'zh', variant: 'hant' });
    expect(parseLang('zh-CN')).toEqual({ base: 'zh', variant: 'hans' });
    expect(parseLang('chi', '繁體中文')).toEqual({ base: 'zh', variant: 'hant' });
    expect(parseLang('chi', 'Simplified')).toEqual({ base: 'zh', variant: 'hans' });
    expect(parseLang('chs')).toEqual({ base: 'zh', variant: 'hans' });
    expect(parseLang('fr-CA')).toEqual({ base: 'fr', variant: 'ca' });
    expect(parseLang('en-GB')).toEqual({ base: 'en' });
  });

  it('takes a language named in the title when the track has no code, and nothing from other words', () => {
    expect(parseLang(undefined, 'English (Forced)')).toEqual({ base: 'en' });
    expect(parseLang('und', 'Español (Latinoamérica)')).toEqual({ base: 'es', variant: '419' });
    expect(parseLang(undefined, 'Signs & Songs')).toBeUndefined();
    expect(parseLang(undefined, undefined)).toBeUndefined();
    expect(parseLang('und')).toBeUndefined();
  });

  it('scores a track against a preferred language: exact, unsure, the other kind, not at all', () => {
    const brazil = parseLang('pt-BR')!;
    expect(langScore(brazil, parseLang('pt-BR'))).toBe(3);
    expect(langScore(brazil, parseLang('por'))).toBe(2);
    expect(langScore(brazil, parseLang('pt-PT'))).toBe(1);
    expect(langScore(brazil, parseLang('eng'))).toBe(0);
    expect(langScore(brazil, undefined)).toBe(0);
    // A plain "Portuguese" takes any, the unmarked or European one first.
    const any = parseLang('pt')!;
    expect(langScore(any, parseLang('por'))).toBe(3);
    expect(langScore(any, parseLang('pt-PT'))).toBe(3);
    expect(langScore(any, parseLang('pt-BR'))).toBe(2);
  });
});

describe('what a track is', () => {
  it('knows SDH by its flag or its name', () => {
    expect(isSdh({ id: 1, type: 'sub', title: 'English SDH' })).toBe(true);
    expect(isSdh({ id: 1, type: 'sub', title: 'English [CC]' })).toBe(true);
    expect(isSdh({ id: 1, type: 'sub', title: 'English (Hearing Impaired)' })).toBe(true);
    expect(isSdh({ id: 1, type: 'sub', title: 'English', 'hearing-impaired': true } as Track)).toBe(true);
    expect(isSdh({ id: 1, type: 'sub', title: 'English' })).toBe(false);
    expect(isSdh({ id: 1, type: 'sub', title: 'Hindi' })).toBe(false);
  });

  it('knows a forced track by its flag or its name, signs and songs included', () => {
    expect(isForced({ id: 1, type: 'sub', forced: true })).toBe(true);
    expect(isForced({ id: 1, type: 'sub', title: 'English (Forced)' })).toBe(true);
    expect(isForced({ id: 1, type: 'sub', title: 'Signs & Songs' })).toBe(true);
    expect(isForced({ id: 1, type: 'sub', title: 'Signs/Songs' })).toBe(true);
    expect(isForced({ id: 1, type: 'sub', title: 'Full Subtitles' })).toBe(false);
    expect(isForced({ id: 1, type: 'sub', title: 'Dialogue + Signs' })).toBe(false);
    expect(isForced({ id: 1, type: 'sub', title: 'English' })).toBe(false);
  });
});

describe('audio choice', () => {
  it('prefers the preferred audio language over the default track, never commentary', () => {
    expect(chooseTracks(tracks, settings({ audio: ['en'] })).aid).toBe(2);
    expect(chooseTracks(tracks, settings({ audio: ['ja'] })).aid).toBe(1);
    expect(chooseTracks(film, settings({ audio: ['en'] })).aid).toBe(1);
  });

  it('falls through the list in order, then to the default track', () => {
    // No German in the file: French is the fallback.
    expect(chooseTracks(film, settings({ audio: ['de', 'fr', 'en'] })).aid).toBe(2);
    expect(chooseTracks(film, settings({ audio: ['fr', 'en'] })).aid).toBe(2);
    // Nothing listed is there: the file's own default.
    expect(chooseTracks(film, settings({ audio: ['de', 'it'] })).aid).toBe(1);
    expect(chooseTracks(film, settings({ audio: [] })).aid).toBe(1);
  });

  it('takes the right regional kind, the unmarked one next, the other kind before the next language', () => {
    const t: Track[] = [
      { id: 1, type: 'audio', lang: 'eng', default: true },
      { id: 2, type: 'audio', lang: 'por', title: 'Português (Portugal)' },
      { id: 3, type: 'audio', lang: 'por', title: 'Português (Brasil)' },
      { id: 4, type: 'audio', lang: 'spa', title: 'Castellano' },
      { id: 5, type: 'audio', lang: 'es-419' },
    ];
    expect(chooseTracks(t, settings({ audio: ['pt-BR', 'en'] })).aid).toBe(3);
    expect(chooseTracks(t, settings({ audio: ['pt', 'en'] })).aid).toBe(2);
    expect(chooseTracks(t, settings({ audio: ['es-419'] })).aid).toBe(5);
    expect(chooseTracks(t, settings({ audio: ['es'] })).aid).toBe(4);
    // Only European Portuguese in the file: still Portuguese, ahead of English.
    expect(chooseTracks(t.filter((x) => x.id !== 3), settings({ audio: ['pt-BR', 'en'] })).aid).toBe(2);
  });

  it('plays a track with no language tag when it is all there is, and after tagged ones the person listed', () => {
    const untagged: Track[] = [{ id: 1, type: 'audio' }];
    expect(chooseTracks(untagged, settings({ audio: ['en'] })).aid).toBe(1);
    const mixed: Track[] = [
      { id: 1, type: 'audio', default: true },
      { id: 2, type: 'audio', lang: 'eng' },
    ];
    expect(chooseTracks(mixed, settings({ audio: ['en'] })).aid).toBe(2);
    expect(chooseTracks(mixed, settings({ audio: ['fr'] })).aid).toBe(1);
  });
});

describe('when subtitles turn on: a film with English and French audio', () => {
  const english = (mode: Settings['languages']['subtitleMode']) => chooseTracks(film, settings({ audio: ['en'], subtitles: ['en'], subtitleMode: mode }));
  it('automatic: only the forced track when the audio is understood', () => {
    expect(english('auto')).toEqual({ aid: 1, sid: 1 });
  });
  it('always: full subtitles in the first subtitle language', () => {
    expect(english('always')).toEqual({ aid: 1, sid: 2 });
  });
  it('forced only: the forced track', () => {
    expect(english('forced')).toEqual({ aid: 1, sid: 1 });
  });
  it('never: off', () => {
    expect(english('off')).toEqual({ aid: 1, sid: 'no' });
  });

  it('follows the audio that was chosen: French audio shows the French forced track', () => {
    const french = (mode: Settings['languages']['subtitleMode']) => chooseTracks(film, settings({ audio: ['fr'], subtitles: ['fr', 'en'], subtitleMode: mode }));
    expect(french('auto')).toEqual({ aid: 2, sid: 4 });
    expect(french('forced')).toEqual({ aid: 2, sid: 4 });
    expect(french('always')).toEqual({ aid: 2, sid: 5 });
  });

  it('automatic: full subtitles when the audio is in none of the subtitle languages', () => {
    // Reads Spanish and French; the film has no Spanish, so French is the fallback.
    expect(chooseTracks(film, settings({ audio: ['es'], subtitles: ['es', 'fr'], subtitleMode: 'auto' }))).toEqual({ aid: 1, sid: 5 });
    // Listening to a language is not the same as reading it: Japanese audio is asked for, English is read.
    const r = planTracks(tracks, settings({ audio: ['ja'], subtitles: ['en'], subtitleMode: 'auto' }));
    expect(r).toMatchObject({ aid: 1, sid: 2, wanted: 'full', fullFound: true, understood: false });
  });

  it('falls through the subtitle languages in order', () => {
    expect(chooseTracks(film, settings({ audio: ['en'], subtitles: ['de', 'fr', 'en'], subtitleMode: 'always' })).sid).toBe(5);
    expect(chooseTracks(film, settings({ audio: ['en'], subtitles: ['de', 'it'], subtitleMode: 'always' })).sid).toBe('no');
    expect(chooseTracks(tracks, settings({ audio: ['ja'], subtitles: ['es'], subtitleMode: 'always' })).sid).toBe(4);
  });

  it('says when full subtitles were wanted and none fit, which is when the web is asked', () => {
    const r = planTracks(film, settings({ audio: ['en'], subtitles: ['de'], subtitleMode: 'always' }));
    expect(r).toMatchObject({ wanted: 'full', fullFound: false, sid: 'no' });
    expect(planTracks(film, settings({ audio: ['en'], subtitles: ['en'], subtitleMode: 'auto' }))).toMatchObject({ wanted: 'forced', fullFound: false, understood: true });
    expect(planTracks(film, settings({ subtitleMode: 'off' }))).toMatchObject({ wanted: 'none' });
  });
});

describe('when subtitles turn on: anime with Japanese audio and several English tracks', () => {
  const run = (mode: Settings['languages']['subtitleMode'], t = anime) => chooseTracks(t, settings({ audio: ['en'], subtitles: ['en'], subtitleMode: mode }));
  it('automatic: full subtitles, not the signs-and-songs track that happens to be the default', () => {
    expect(run('auto')).toEqual({ aid: 1, sid: 2 });
  });
  it('always: full subtitles', () => {
    expect(run('always')).toEqual({ aid: 1, sid: 2 });
  });
  it('forced only: signs and songs', () => {
    expect(run('forced')).toEqual({ aid: 1, sid: 1 });
  });
  it('never: off', () => {
    expect(run('off')).toEqual({ aid: 1, sid: 'no' });
  });
  it('with a dub in the person’s language: the dub, and signs and songs for what it leaves unsaid', () => {
    expect(run('auto', animeWithDub)).toEqual({ aid: 2, sid: 1 });
    expect(run('forced', animeWithDub)).toEqual({ aid: 2, sid: 1 });
    expect(run('always', animeWithDub)).toEqual({ aid: 2, sid: 2 });
  });
});

describe('when subtitles turn on: tracks with no language tag', () => {
  const file: Track[] = [
    { id: 1, type: 'audio', lang: 'eng', default: true },
    { id: 1, type: 'sub', forced: true },
    { id: 2, type: 'sub', lang: 'spa' },
  ];
  const run = (t: Track[], mode: Settings['languages']['subtitleMode']) => chooseTracks(t, settings({ audio: ['en'], subtitles: ['en'], subtitleMode: mode })).sid;

  it('uses an untagged forced track inside the file when no language has one', () => {
    expect(run(file, 'auto')).toBe(1);
    expect(run(file, 'forced')).toBe(1);
    // Always wants full English; there is none, so the forced track is still better than nothing.
    expect(run(file, 'always')).toBe(1);
    expect(run(file, 'off')).toBe('no');
  });

  it('prefers a forced track in the right language over an untagged one', () => {
    const both: Track[] = [...file, { id: 3, type: 'sub', lang: 'eng', forced: true }];
    expect(run(both, 'auto')).toBe(3);
  });

  it('treats audio with no language as understood: the forced track only, unless subtitles are always on', () => {
    const t: Track[] = [
      { id: 1, type: 'audio' },
      { id: 1, type: 'sub', lang: 'eng', forced: true },
      { id: 2, type: 'sub', lang: 'eng' },
    ];
    expect(run(t, 'auto')).toBe(1);
    expect(run(t, 'always')).toBe(2);
    expect(planTracks(t, settings({ subtitleMode: 'auto' })).understood).toBeUndefined();
  });

  it('uses an untagged full track inside the file as a last resort, never one an addon added', () => {
    const inFile: Track[] = [
      { id: 1, type: 'audio', lang: 'jpn' },
      { id: 1, type: 'sub' },
    ];
    expect(run(inFile, 'auto')).toBe(1);
    expect(run(inFile, 'always')).toBe(1);
    expect(run(inFile, 'forced')).toBe('no');
    const fromAddon: Track[] = [
      { id: 1, type: 'audio', lang: 'jpn' },
      { id: 1, type: 'sub', lang: 'und', external: true, title: 'Some addon' },
    ];
    expect(run(fromAddon, 'always')).toBe('no');
    // A tagged track in the person's language always comes before an untagged one.
    expect(run([...inFile, { id: 2, type: 'sub', lang: 'eng', external: true }], 'always')).toBe(2);
  });

  it('reads a language named in an untagged track’s title', () => {
    const t: Track[] = [
      { id: 1, type: 'audio', lang: 'jpn' },
      { id: 1, type: 'sub', title: 'Deutsch' },
      { id: 2, type: 'sub', title: 'English' },
    ];
    expect(run(t, 'always')).toBe(2);
  });
});

describe('the kind of subtitles', () => {
  const t: Track[] = [
    { id: 1, type: 'audio', lang: 'ja' },
    { id: 7, type: 'sub', lang: 'en', title: 'SDH' },
    { id: 8, type: 'sub', lang: 'en', title: 'Full' },
    { id: 9, type: 'sub', lang: 'en', title: 'Forced', forced: true },
    { id: 10, type: 'sub', lang: 'fr', title: 'Français' },
  ];
  const run = (type: Settings['languages']['subtitleType'], list = t, patch: Partial<Settings['languages']> = {}) =>
    chooseTracks(list, settings({ audio: ['en'], subtitles: ['en', 'fr'], subtitleMode: 'always', subtitleType: type, ...patch })).sid;

  it('standard: the track without sound descriptions', () => {
    expect(run('standard')).toBe(8);
  });
  it('SDH: the track with them', () => {
    expect(run('sdh')).toBe(7);
    expect(run('sdh', [...t, { id: 11, type: 'sub', lang: 'en', 'hearing-impaired': true } as Track].filter((x) => x.id !== 7))).toBe(11);
  });
  it('falls back to the other kind in the same language before the next language', () => {
    expect(run('standard', t.filter((x) => x.id !== 8))).toBe(7);
    expect(run('sdh', t.filter((x) => x.id !== 7))).toBe(8);
  });
  it('forced only: full subtitles never come on, whatever the mode', () => {
    expect(run('forced')).toBe(9);
    expect(run('forced', t, { subtitleMode: 'auto' })).toBe(9);
    expect(run('forced', t.filter((x) => x.id !== 9))).toBe('no');
    expect(run('forced', t, { subtitleMode: 'off' })).toBe('no');
    expect(planTracks(t, settings({ subtitleMode: 'always', subtitleType: 'forced' })).wanted).toBe('forced');
  });
});

describe('regional kinds of subtitles', () => {
  const t: Track[] = [
    { id: 1, type: 'audio', lang: 'eng' },
    { id: 1, type: 'sub', lang: 'por', title: 'Português (Portugal)' },
    { id: 2, type: 'sub', lang: 'pt-BR' },
    { id: 3, type: 'sub', lang: 'eng' },
    { id: 4, type: 'sub', lang: 'chi', title: '繁體' },
    { id: 5, type: 'sub', lang: 'chi', title: '简体' },
    { id: 6, type: 'sub', lang: 'spa', title: 'Español (España)' },
    { id: 7, type: 'sub', lang: 'es-419' },
  ];
  const run = (subtitles: string[], list = t) => chooseTracks(list, settings({ audio: ['en'], subtitles, subtitleMode: 'always' })).sid;

  it('picks the kind asked for', () => {
    expect(run(['pt-BR', 'en'])).toBe(2);
    expect(run(['pt', 'en'])).toBe(1);
    expect(run(['zh-Hans'])).toBe(5);
    expect(run(['zh-Hant'])).toBe(4);
    expect(run(['es-419'])).toBe(7);
    expect(run(['es'])).toBe(6);
  });

  it('takes the language in its other kind before the next language', () => {
    expect(run(['pt-BR', 'en'], t.filter((x) => x.id !== 2))).toBe(1);
    expect(run(['zh-Hans', 'en'], t.filter((x) => x.id !== 5))).toBe(4);
    expect(run(['es-419', 'en'], t.filter((x) => x.id !== 7))).toBe(6);
  });

  it('prefers a track that does not say which kind over one that says the other', () => {
    const plain: Track[] = [...t.filter((x) => x.id !== 2), { id: 8, type: 'sub', lang: 'por' }];
    expect(run(['pt-BR'], plain)).toBe(8);
  });

  it('keeps the order of the list when both kinds are in it', () => {
    expect(run(['zh-Hant', 'zh-Hans'])).toBe(4);
    expect(run(['zh-Hans', 'zh-Hant'], t.filter((x) => x.id !== 5))).toBe(4);
  });
});

describe('anime', () => {
  const original = (patch: Partial<Settings['languages']> = {}) => settings({ audio: ['en'], subtitles: ['en'], animeAudio: 'original', ...patch });

  it('plays the dub by default, like any other title', () => {
    expect(chooseTracks(animeWithDub, settings({ audio: ['en'], subtitles: ['en'], subtitleMode: 'auto' }), undefined, { anime: true })).toEqual({ aid: 2, sid: 1 });
  });

  it('plays the Japanese original with full subtitles when that is preferred', () => {
    expect(chooseTracks(animeWithDub, original({ subtitleMode: 'auto' }), undefined, { anime: true })).toEqual({ aid: 1, sid: 2 });
    // "Forced only" would leave signs and songs for a language the person asked to read.
    expect(chooseTracks(animeWithDub, original({ subtitleMode: 'forced' }), undefined, { anime: true })).toEqual({ aid: 1, sid: 2 });
    expect(chooseTracks(animeWithDub, original({ subtitleMode: 'always' }), undefined, { anime: true })).toEqual({ aid: 1, sid: 2 });
    // Never stays never.
    expect(chooseTracks(animeWithDub, original({ subtitleMode: 'off' }), undefined, { anime: true })).toEqual({ aid: 1, sid: 'no' });
  });

  it('leaves everything that is not anime alone', () => {
    expect(chooseTracks(animeWithDub, original({ subtitleMode: 'forced' }))).toEqual({ aid: 2, sid: 1 });
    expect(chooseTracks(animeWithDub, original({ subtitleMode: 'forced' }), undefined, { anime: false })).toEqual({ aid: 2, sid: 1 });
  });

  it('gives someone who reads Japanese only the forced track', () => {
    expect(chooseTracks(animeWithDub, original({ subtitles: ['ja', 'en'], subtitleMode: 'forced' }), undefined, { anime: true })).toEqual({ aid: 1, sid: 1 });
  });

  it('keeps the show’s remembered tracks ahead of the preference', () => {
    expect(chooseTracks(animeWithDub, original(), { audioLang: 'eng', audioTitle: 'English Dub', subOff: true }, { anime: true })).toEqual({ aid: 2, sid: 1 });
  });

  it('falls back to the usual rules when the file has no Japanese track', () => {
    const dubOnly: Track[] = animeWithDub.filter((x) => !(x.type === 'audio' && x.lang === 'jpn'));
    expect(chooseTracks(dubOnly, original({ subtitleMode: 'forced' }), undefined, { anime: true })).toEqual({ aid: 2, sid: 1 });
  });

  it('knows anime by its id, its type or genre, or Animation from Japan', () => {
    expect(isAnime({ metaId: 'kitsu:7442' })).toBe(true);
    expect(isAnime({ metaId: 'mal:5114', videoId: 'mal:5114:3' })).toBe(true);
    expect(isAnime({ metaId: 'tt0988824' }, { genres: ['Animation', 'Action'], country: 'Japan' })).toBe(true);
    expect(isAnime({ metaId: 'tt0988824' }, { genres: ['Animation'], language: 'Japanese' })).toBe(true);
    expect(isAnime({ metaId: 'tt0988824' }, { genres: ['Anime'] })).toBe(true);
    expect(isAnime({ metaId: 'tmdb:1429' }, { type: 'anime' })).toBe(true);
    // Western animation, a Japanese live-action film, and a title nothing is known about.
    expect(isAnime({ metaId: 'tt0096697' }, { genres: ['Animation', 'Comedy'], country: 'United States' })).toBe(false);
    expect(isAnime({ metaId: 'tt0047478' }, { genres: ['Drama'], country: 'Japan', language: 'Japanese' })).toBe(false);
    expect(isAnime({ metaId: 'tt0988824' })).toBe(false);
    expect(isAnime({ metaId: 'tt0988824' }, null)).toBe(false);
  });
});

describe('the show’s remembered choice', () => {
  it('follows the show memory first', () => {
    const r = chooseTracks(tracks, settings({ audio: ['en'] }), { audioLang: 'jpn', subLang: 'spa' });
    expect(r).toEqual({ aid: 1, sid: 4 });
    expect(chooseTracks(tracks, settings({ audio: ['en'] }), { subOff: true }).sid).toBe(1);
  });

  it('finds a remembered track that has no language tag by its title', () => {
    const t: Track[] = [
      { id: 1, type: 'audio', lang: 'eng', default: true },
      { id: 2, type: 'audio', title: 'Original' },
      { id: 5, type: 'sub', lang: 'eng', title: 'English (Forced)', forced: true },
      { id: 6, type: 'sub', title: 'Signs & Songs' },
    ];
    const r = chooseTracks(t, settings({ audio: ['en'] }), { audioLang: undefined, audioTitle: 'Original', subLang: undefined, subTitle: 'Signs & Songs' });
    expect(r).toEqual({ aid: 2, sid: 6 });
    // A file without that track falls back to the language rules.
    expect(chooseTracks(tracks, settings({ audio: ['en'] }), { audioTitle: 'Original', subTitle: 'Signs & Songs' })).toEqual({ aid: 2, sid: 1 });
  });

  it('still wants full subtitles when the remembered language is missing from this file', () => {
    // The show is watched with French subtitles; this episode's file has none.
    const r = planTracks(tracks, settings({ audio: ['en'], subtitles: ['en'], subtitleMode: 'forced' }), { subLang: 'fra', subTitle: 'Français' });
    expect(r).toMatchObject({ wanted: 'full', fullFound: true, sid: 2 });
    // When an addon then brings French, that is the one.
    const later: Track[] = [...tracks, { id: 9, type: 'sub', lang: 'fre', external: true, title: 'French · Some addon' }];
    expect(chooseTracks(later, settings({ audio: ['en'], subtitles: ['en'], subtitleMode: 'forced' }), { subLang: 'fra', subTitle: 'Français' }).sid).toBe(9);
  });

  it('turning subtitles off keeps the choice, and turning them on brings it back', () => {
    const off = { subOff: true, subLang: 'spa', subTitle: undefined, forced: false };
    // Off: only the forced track shows, though the Spanish choice is still remembered.
    expect(chooseTracks(tracks, settings({ audio: ['en'] }), off).sid).toBe(1);
    expect(trackToTurnOn(tracks, settings({ audio: ['en'] }), off)).toBe(4);
    // Nothing remembered: full subtitles by the language rules, whatever the mode.
    expect(trackToTurnOn(tracks, settings({ audio: ['en'], subtitles: ['en'], subtitleMode: 'off' }))).toBe(2);
    // Nothing in the person's languages: the first there is. No subtitles at all: nothing.
    expect(trackToTurnOn(tracks, settings({ subtitles: ['de'] }))).toBe(1);
    expect(trackToTurnOn(tracks.filter((t) => t.type !== 'sub'), settings({}))).toBeUndefined();
  });
});

const look = (patch: Partial<Settings['subtitleStyle']> = {}) => ({ ...DEFAULT_SETTINGS.subtitleStyle, ...patch });
const props = (patch: Partial<Settings['subtitleStyle']> = {}) => Object.fromEntries(subtitleMpvProps(look(patch)));

describe('the subtitle look, as mpv is told', () => {
  it('sends the default look: an outline with a soft dark shadow behind it', () => {
    expect(props()).toEqual({
      'sub-font': 'Segoe UI',
      'sub-font-size': 46,
      'sub-color': '#F2F2F2',
      'sub-bold': false,
      'sub-margin-y': 48,
      'sub-border-style': 'outline-and-shadow',
      'sub-border-color': '#000000',
      'sub-border-size': 2.5,
      // The shadow: black at 60 %, moved down and right, and blurred. Without the blur it is a hard
      // sliver hidden under the outline, which is what 0.3.1 drew.
      'sub-shadow-offset': SOFT_OFFSET,
      'sub-back-color': '#99000000',
      'sub-blur': SOFT_BLUR,
      'sub-ass-override': 'scale',
    });
  });

  it('weight: regular, the font’s own medium face where it has one, or bold', () => {
    expect(props({ weight: 'regular' })).toMatchObject({ 'sub-font': 'Segoe UI', 'sub-bold': false });
    expect(props({ weight: 'medium' })).toMatchObject({ 'sub-font': 'Segoe UI Semibold', 'sub-bold': false });
    expect(props({ weight: 'bold' })).toMatchObject({ 'sub-font': 'Segoe UI', 'sub-bold': true });
    // The other faces have nothing between regular and bold.
    expect(props({ font: 'Arial', weight: 'medium' })).toMatchObject({ 'sub-font': 'Arial', 'sub-bold': false });
    expect(subtitleFace('Arial', 'medium')).toEqual({ font: 'Arial', bold: false, cssWeight: 400, exact: false });
    expect(subtitleFace('Segoe UI', 'medium')).toEqual({ font: 'Segoe UI Semibold', bold: false, cssWeight: 600, exact: true });
    expect(subtitleFace('Georgia', 'bold')).toEqual({ font: 'Georgia', bold: true, cssWeight: 700, exact: true });
    // The old default font name means the default.
    expect(subtitleFace('Inter', 'regular').font).toBe('Segoe UI');
  });

  it('edge with nothing behind: none, outline, a hard drop shadow, or both', () => {
    const none = { background: 'none' as const, outlineSize: 3 };
    expect(props({ ...none, edge: 'none' })).toMatchObject({ 'sub-border-size': 0, 'sub-shadow-offset': 0, 'sub-back-color': '#00000000', 'sub-blur': 0, 'sub-border-style': 'outline-and-shadow' });
    expect(props({ ...none, edge: 'outline' })).toMatchObject({ 'sub-border-size': 3, 'sub-border-color': '#000000', 'sub-shadow-offset': 0, 'sub-back-color': '#00000000', 'sub-blur': 0 });
    expect(props({ ...none, edge: 'shadow' })).toMatchObject({ 'sub-border-size': 0, 'sub-shadow-offset': 3, 'sub-back-color': '#FF000000', 'sub-blur': 0 });
    expect(props({ ...none, edge: 'both' })).toMatchObject({ 'sub-border-size': 3, 'sub-shadow-offset': 3, 'sub-back-color': '#FF000000', 'sub-blur': 0 });
  });

  it('soft shadow: blurred, at the chosen opacity, and never blurring the letters themselves', () => {
    const soft = { background: 'shadow' as const, backgroundOpacity: 80, outlineSize: 3 };
    // No outline of its own: an unseen border carries the blur, or mpv would blur the text.
    expect(props({ ...soft, edge: 'none' })).toMatchObject({ 'sub-border-size': HALO, 'sub-border-color': '#00000000', 'sub-shadow-offset': SOFT_OFFSET, 'sub-back-color': '#CC000000', 'sub-blur': SOFT_BLUR });
    expect(props({ ...soft, edge: 'outline', outlineColor: '#0B1B3A' })).toMatchObject({ 'sub-border-size': 3, 'sub-border-color': '#0B1B3A', 'sub-shadow-offset': SOFT_OFFSET, 'sub-back-color': '#CC000000', 'sub-blur': SOFT_BLUR });
    // With a drop shadow, the one shadow there is falls as far as the edge is thick.
    expect(props({ ...soft, edge: 'shadow' })).toMatchObject({ 'sub-border-size': HALO, 'sub-border-color': '#00000000', 'sub-shadow-offset': 3, 'sub-blur': SOFT_BLUR });
    expect(props({ ...soft, edge: 'both' })).toMatchObject({ 'sub-border-size': 3, 'sub-border-color': '#000000', 'sub-shadow-offset': 3, 'sub-blur': SOFT_BLUR });
    for (const edge of ['none', 'outline', 'shadow', 'both'] as const) expect(Number(props({ ...soft, edge })['sub-border-size'])).toBeGreaterThan(0);
  });

  it('box: a panel at the chosen opacity, padded, with the outline if asked and no shadow', () => {
    const box = { background: 'box' as const, backgroundOpacity: 70, outlineSize: 2 };
    expect(props({ ...box, edge: 'none' })).toMatchObject({ 'sub-border-style': 'background-box', 'sub-border-size': 0, 'sub-shadow-offset': BOX_PAD, 'sub-back-color': '#B3000000', 'sub-blur': 0 });
    expect(props({ ...box, edge: 'outline' })).toMatchObject({ 'sub-border-style': 'background-box', 'sub-border-size': 2, 'sub-shadow-offset': BOX_PAD });
    // In the box style the shadow offset is the panel's padding, so a drop shadow cannot be drawn.
    expect(props({ ...box, edge: 'shadow' })).toMatchObject({ 'sub-border-size': 0, 'sub-shadow-offset': BOX_PAD });
    expect(subtitleLook(look({ ...box, edge: 'both' })).shadowDropped).toBe(true);
    expect(subtitleLook(look({ ...box, edge: 'outline' })).shadowDropped).toBe(false);
  });

  it('opacity runs from clear to solid', () => {
    expect(props({ background: 'box', backgroundOpacity: 0 })['sub-back-color']).toBe('#00000000');
    expect(props({ background: 'box', backgroundOpacity: 100 })['sub-back-color']).toBe('#FF000000');
    expect(props({ background: 'shadow', backgroundOpacity: 50 })['sub-back-color']).toBe('#80000000');
    expect(props({ background: 'shadow', backgroundOpacity: 250 })['sub-back-color']).toBe('#FF000000');
    expect(withAlpha('#0b1b3a', 0.5)).toBe('#800B1B3A');
    expect(withAlpha('nonsense', 1)).toBe('#FF000000');
  });

  it('colour, size, position and font go through as they are', () => {
    expect(props({ color: '#FFE873', size: 68, marginY: 120, font: 'Georgia' })).toMatchObject({ 'sub-color': '#FFE873', 'sub-font-size': 68, 'sub-margin-y': 120, 'sub-font': 'Georgia' });
  });

  it('only sends properties the shell lets the page set', () => {
    // Kept in step with SETTABLE in shell/src/main.rs.
    const settable = ['sub-font', 'sub-font-size', 'sub-color', 'sub-bold', 'sub-border-color', 'sub-border-size', 'sub-back-color', 'sub-shadow-offset', 'sub-margin-y', 'sub-ass-override', 'sub-border-style', 'sub-blur'];
    for (const [name] of subtitleMpvProps(look())) expect(settable, name).toContain(name);
  });
});

describe('a subtitle file’s own styling', () => {
  it('is kept by default, and replaced by the person’s style without flattening signs', () => {
    expect(assOverride(true)).toBe('scale');
    expect(assOverride(false)).toBe('force');
    expect(props({ keepStyling: true })['sub-ass-override']).toBe('scale');
    expect(props({ keepStyling: false })['sub-ass-override']).toBe('force');
    // "strip" would turn every sign and song into a plain line at the bottom: never sent.
    for (const keep of [true, false]) expect(assOverride(keep)).not.toBe('strip');
  });
});

describe('timing', () => {
  it('holds the video back when the offset is raised, which is a negative audio delay to mpv', () => {
    // Headphones 200 ms behind the picture: the video waits 200 ms, it is not the sound that waits more.
    expect(audioDelaySeconds(200)).toBe(-0.2);
    expect(audioDelaySeconds(-150)).toBe(0.15);
    expect(audioDelaySeconds(0)).toBe(0);
  });

  it('shows subtitles later for a positive subtitle offset', () => {
    expect(subtitleDelaySeconds(500)).toBe(0.5);
    expect(subtitleDelaySeconds(-250)).toBe(-0.25);
    expect(subtitleDelaySeconds(0)).toBe(0);
  });
});
