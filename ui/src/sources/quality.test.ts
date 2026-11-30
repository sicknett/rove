import { describe, expect, it } from 'vitest';
import type { SourcedStream, Stream } from '../addons/types';
import type { AutoPlayMode } from '../state/settings';
import { readQuality, setAside, type QualityPrefs } from './quality';
import { autoPick, badges, decide } from './select';

// Sources as stream addons really write them (names of releases, not of any one site).
const NAMES = {
  torrentio4kDv: { name: '[RD+] Torrentio\n4k DV | HDR10+', title: 'Dune.Part.Two.2024.2160p.WEB-DL.DDP5.1.Atmos.DV.HDR10+.H.265-FLUX.mkv\n👤 152 💾 24.3 GB ⚙️ ThePirateBay' },
  torrentioUncached: { name: '[RD download] Torrentio\n1080p', title: 'Dune.Part.Two.2024.1080p.BluRay.x264-SPARKS\n👤 31 💾 13.1 GB ⚙️ 1337x' },
  aioRemux: {
    name: '[RD⚡] AIOStreams 4K',
    description: '🎥 BluRay REMUX 📺 DV · HDR10 🎞️ HEVC\n🎧 TrueHD · Atmos 🔊 7.1\n📦 62.5 GB\n🏷️ FraMeSToR 📡 Torrentio',
    behaviorHints: { filename: 'Dune.Part.Two.2024.2160p.UHD.BluRay.REMUX.DV.HDR.HEVC.TrueHD.7.1.Atmos-FraMeSToR.mkv', videoSize: 62_500_000_000 },
  },
  aioUncached: { name: '[RD⏳] AIOStreams 1080p', description: '🎥 WEB-DL 🎞️ AVC\n📦 4.1 GB' },
  comet1080: { name: '[RD⚡] Comet 1080p', description: '📄 The.Bear.S03E01.1080p.WEB.h264-ETHEL\n💾 1.8 GB 🔎 Torrentio' },
  hdr10Web: { name: '[RD+] Torrentio\n4k HDR', title: 'The.Bear.S03E01.2160p.DSNP.WEB-DL.DDP5.1.HDR.H.265-NTb\n👤 64 💾 6.2 GB' },
  hdr10Plus: { name: '[TB+] Torrentio\n4k HDR10+', title: 'Movie.2022.2160p.AMZN.WEB-DL.DDP5.1.HDR10Plus.HEVC-CMRG\n💾 14 GB' },
  // A 1080p encode made from a UHD disc: "UHD" names where it came from, not what it is.
  uhdSource1080: { name: '[RD+] Torrentio\n1080p HDR', title: 'Blade.Runner.2049.2017.1080p.UHD.BluRay.DDP7.1.HDR.x265-NCmt\n👤 12 💾 11.4 GB' },
  hdrip: { name: 'Torrentio\nHDRip', title: 'Some.Movie.2023.HDRip.x264-GROUP\n👤 8 💾 1.4 GB' },
  dvdrip: { name: 'Torrentio\nDVDRip', title: 'Old.Movie.2001.DVDRip.XviD-GROUP\n👤 3 💾 700 MB' },
  web720: { name: '[RD+] Torrentio\n720p', title: 'Show.S02E04.720p.HDTV.x264-KILLERS\n💾 812 MB' },
  pal576: { name: 'Torrentio\n576p', title: 'Old.Show.S01E01.576p.DVD.x264\n💾 0,9 GB' },
  bare: { name: 'Some Addon', title: 'Watch now' },
  sixty: { name: 'Addon', title: 'Match.2024.1080p60.WEB.h264' },
  // What a Jellyfin or Emby server reports for its own file.
  server: { name: 'Living room\n4K', title: '4K · DOVIWithHDR10 · HEVC · EAC3 · 41.2 GB', behaviorHints: { videoSize: 41_200_000_000 } },
} satisfies Record<string, Stream>;

const q = (s: Stream) => readQuality(s);

describe('reading quality from a source’s name', () => {
  it('reads the resolution, and believes a number of lines before the word UHD', () => {
    expect(q(NAMES.torrentio4kDv).resolution).toBe('4K');
    expect(q(NAMES.aioRemux).resolution).toBe('4K');
    expect(q(NAMES.comet1080).resolution).toBe('1080p');
    expect(q(NAMES.uhdSource1080)).toMatchObject({ resolution: '1080p', height: 1080 });
    expect(q(NAMES.web720).resolution).toBe('720p');
    expect(q(NAMES.pal576).resolution).toBe('480p');
    expect(q(NAMES.sixty).resolution).toBe('1080p');
    expect(q(NAMES.server).resolution).toBe('4K');
    // Nothing said: unknown, not a guess.
    expect(q(NAMES.bare)).toMatchObject({ resolution: undefined, height: 0 });
    expect(q(NAMES.hdrip).resolution).toBeUndefined();
  });

  it('reads HDR and Dolby Vision, and is not fooled by HDRip, HDTV or DVDRip', () => {
    expect(q(NAMES.torrentio4kDv)).toMatchObject({ hdr: 'DV', dolbyVision: true });
    expect(q(NAMES.aioRemux)).toMatchObject({ hdr: 'DV', dolbyVision: true });
    expect(q(NAMES.server)).toMatchObject({ hdr: 'DV', dolbyVision: true });
    expect(q(NAMES.hdr10Web)).toMatchObject({ hdr: 'HDR', dolbyVision: false });
    expect(q(NAMES.hdr10Plus)).toMatchObject({ hdr: 'HDR10+', dolbyVision: false });
    expect(q(NAMES.uhdSource1080).hdr).toBe('HDR');
    expect(q({ name: 'x', title: 'Film.2160p.BluRay.HDR10.HEVC' }).hdr).toBe('HDR10');
    expect(q({ name: 'x', title: 'Film.2160p.HLG.HEVC' }).hdr).toBe('HLG');
    expect(q({ name: 'x', title: 'Film 2160p Dolby Vision' }).dolbyVision).toBe(true);
    expect(q({ name: 'x', title: 'Film.2160p.DoVi.HEVC' }).dolbyVision).toBe(true);
    for (const s of [NAMES.hdrip, NAMES.dvdrip, NAMES.web720, NAMES.comet1080, NAMES.bare]) expect(q(s), s.name).toMatchObject({ hdr: undefined, dolbyVision: false });
  });

  it('reads cached, size and seeders where the addon gives them', () => {
    expect(q(NAMES.torrentio4kDv)).toMatchObject({ cached: true, seeders: 152 });
    expect(q(NAMES.torrentio4kDv).size).toBeCloseTo(24.3e9);
    expect(q(NAMES.torrentioUncached)).toMatchObject({ cached: false, seeders: 31 });
    expect(q(NAMES.aioRemux)).toMatchObject({ cached: true, size: 62_500_000_000, seeders: null });
    expect(q(NAMES.aioUncached).cached).toBe(false);
    expect(q(NAMES.pal576).size).toBeCloseTo(0.9e9);
    expect(q(NAMES.dvdrip).size).toBe(700e6);
    expect(q(NAMES.bare)).toMatchObject({ cached: false, size: null, seeders: null });
    // The addon's own flag is believed over any mark in the text.
    expect(q({ ...NAMES.comet1080, behaviorHints: { cached: false } }).cached).toBe(false);
    expect(q({ ...NAMES.aioUncached, behaviorHints: { cached: true } }).cached).toBe(true);
  });

  it('shows the same thing on the badges', () => {
    expect(badges(NAMES.uhdSource1080)).toMatchObject({ resolution: '1080p', hdr: 'HDR', cached: true });
    expect(badges(NAMES.aioRemux)).toMatchObject({ resolution: '4K', hdr: 'DV', codec: 'HEVC', audio: 'Atmos', cached: true, service: 'Real-Debrid', remux: true });
    expect(badges(NAMES.torrentioUncached).cached).toBe(false);
  });
});

const prefs = (p: Partial<QualityPrefs>): QualityPrefs => ({ maxResolution: 'any', preferHdr: false, avoidDolbyVision: false, ...p });

describe('what a quality preference sets aside', () => {
  it('sets aside sources above the limit, and never one that names no resolution', () => {
    const cap = prefs({ maxResolution: '1080p' });
    expect(setAside(NAMES.torrentio4kDv, cap)).toMatchObject({ why: 'resolution', text: 'Above your 1080p limit' });
    expect(setAside({ name: 'x', title: 'Film.1440p.WEB' }, cap)?.why).toBe('resolution');
    expect(setAside(NAMES.comet1080, cap)).toBeNull();
    expect(setAside(NAMES.uhdSource1080, cap)).toBeNull();
    expect(setAside(NAMES.web720, cap)).toBeNull();
    expect(setAside(NAMES.bare, cap)).toBeNull();
    expect(setAside(NAMES.comet1080, prefs({ maxResolution: '720p' }))?.why).toBe('resolution');
    // 576p is listed as 480p, so it fits a 480p limit.
    expect(setAside(NAMES.pal576, prefs({ maxResolution: '480p' }))).toBeNull();
    expect(setAside(NAMES.web720, prefs({ maxResolution: '480p' }))?.why).toBe('resolution');
    expect(setAside(NAMES.torrentio4kDv, prefs({ maxResolution: '4K' }))).toBeNull();
    expect(setAside(NAMES.torrentio4kDv, prefs({}))).toBeNull();
  });

  it('sets aside every source named as Dolby Vision when that is never to be used', () => {
    const never = prefs({ avoidDolbyVision: true });
    expect(setAside(NAMES.torrentio4kDv, never)?.why).toBe('dolby-vision');
    // With an HDR10 layer named beside it too: the name cannot say how the file is built.
    expect(setAside(NAMES.aioRemux, never)?.why).toBe('dolby-vision');
    expect(setAside(NAMES.server, never)?.why).toBe('dolby-vision');
    expect(setAside(NAMES.hdr10Plus, never)).toBeNull();
    expect(setAside(NAMES.dvdrip, never)).toBeNull();
  });
});

// One addon's answer for a film, best first as the addon sorted it.
const src = (rank: number, s: Stream, extra: Partial<SourcedStream> = {}): SourcedStream => ({ ...s, addonId: 'a', addonName: 'A', rank, url: `https://cdn.example/${rank}.mkv`, ...extra });
const film = [src(0, NAMES.aioRemux), src(1, NAMES.torrentio4kDv), src(2, NAMES.hdr10Plus), src(3, NAMES.uhdSource1080), src(4, NAMES.comet1080), src(5, NAMES.web720)];
const rank = (s: SourcedStream | null) => s?.rank ?? null;

describe('quality preferences with each way of choosing the source', () => {
  it('leaves every rule as it was while no preference is set', () => {
    for (const quality of [undefined, prefs({})]) {
      expect(rank(autoPick(film, { mode: 'first', quality }))).toBe(0);
      expect(rank(autoPick(film, { mode: 'binge', quality }))).toBe(0);
      expect(rank(autoPick(film, { mode: 'regex', regex: '720p', quality }))).toBe(5);
      expect(autoPick(film, { mode: 'off', quality })).toBeNull();
    }
  });

  it('first source: the first one within the limit', () => {
    expect(rank(autoPick(film, { mode: 'first', quality: prefs({ maxResolution: '1080p' }) }))).toBe(3);
    expect(rank(autoPick(film, { mode: 'first', quality: prefs({ maxResolution: '720p' }) }))).toBe(5);
    expect(rank(autoPick(film, { mode: 'first', quality: prefs({ avoidDolbyVision: true }) }))).toBe(2);
    // Prefer HDR inside a 1080p limit: the 1080p HDR encode, not the SDR one that may be listed first.
    const sdrFirst = [src(0, NAMES.comet1080), src(1, NAMES.uhdSource1080), src(2, NAMES.hdr10Plus)];
    expect(rank(autoPick(sdrFirst, { mode: 'first', quality: prefs({ maxResolution: '1080p', preferHdr: true }) }))).toBe(1);
    expect(rank(autoPick(sdrFirst, { mode: 'first', quality: prefs({ preferHdr: true }) }))).toBe(1);
    // Prefer HDR and never Dolby Vision: HDR10+ before the Dolby Vision sources and before SDR.
    expect(rank(autoPick(film, { mode: 'first', quality: prefs({ preferHdr: true, avoidDolbyVision: true }) }))).toBe(2);
    // No HDR source at all: the preference changes nothing.
    expect(rank(autoPick([src(0, NAMES.comet1080), src(1, NAMES.web720)], { mode: 'first', quality: prefs({ preferHdr: true }) }))).toBe(0);
  });

  it('same release as the last episode: followed, unless a preference sets that release aside', () => {
    const list = [src(0, NAMES.torrentio4kDv, { behaviorHints: { bingeGroup: 'a|4k|DV' } }), src(1, NAMES.comet1080, { behaviorHints: { bingeGroup: 'a|1080p' } }), src(2, NAMES.web720, { behaviorHints: { bingeGroup: 'a|720p' } })];
    const follow = { mode: 'binge' as const, bingeGroup: 'a|720p' };
    expect(rank(autoPick(list, { ...follow, quality: prefs({ maxResolution: '1080p' }) }))).toBe(2);
    // Last episode played in 4K, and the limit is 1080p now: the first source within it.
    expect(rank(autoPick(list, { mode: 'binge', bingeGroup: 'a|4k|DV', quality: prefs({ maxResolution: '1080p' }) }))).toBe(1);
    expect(rank(autoPick(list, { mode: 'binge', bingeGroup: 'a|4k|DV', quality: prefs({ avoidDolbyVision: true }) }))).toBe(1);
    // Prefer HDR moves a show off its SDR release once an HDR one exists, and then stays with that.
    expect(rank(autoPick(list, { ...follow, quality: prefs({ preferHdr: true }) }))).toBe(0);
    expect(rank(autoPick(list, { mode: 'binge', bingeGroup: 'a|4k|DV', quality: prefs({ preferHdr: true }) }))).toBe(0);
  });

  it('my rule: only among sources no preference sets aside, HDR ones first when preferred', () => {
    expect(rank(autoPick(film, { mode: 'regex', regex: '2160p|1080p', quality: prefs({ maxResolution: '1080p' }) }))).toBe(3);
    // The rule fits only sources over the limit: nothing is picked, the list opens.
    expect(autoPick(film, { mode: 'regex', regex: 'remux', quality: prefs({ maxResolution: '1080p' }) })).toBeNull();
    expect(rank(autoPick(film, { mode: 'regex', regex: '1080p', quality: prefs({ preferHdr: true }) }))).toBe(3);
    // A rule that fits no HDR source still picks what it fits.
    expect(rank(autoPick(film, { mode: 'regex', regex: '720p', quality: prefs({ preferHdr: true }) }))).toBe(5);
  });

  it('always ask: nothing is picked, whatever the preferences', () => {
    expect(autoPick(film, { mode: 'off', quality: prefs({ maxResolution: '1080p', preferHdr: true, avoidDolbyVision: true }) })).toBeNull();
  });

  it('picks nothing when every source is set aside, for every rule', () => {
    const only4k = [src(0, NAMES.aioRemux), src(1, NAMES.torrentio4kDv)];
    for (const mode of ['first', 'binge', 'regex', 'off'] as AutoPlayMode[]) {
      expect(autoPick(only4k, { mode, regex: '.', quality: prefs({ maxResolution: '1080p' }) }), mode).toBeNull();
    }
  });
});

describe('quality preferences while addons still answer', () => {
  const base = { mode: 'first' as const, addonOrder: ['a', 'b'], graceOver: false };

  it('waits for a slower addon that may have an HDR source, until the wait is over', () => {
    const quality = prefs({ preferHdr: true });
    const sdr = [src(0, NAMES.comet1080)];
    expect(decide({ ...base, quality, ordered: sdr, waiting: ['b'] }).action).toBe('wait');
    expect(decide({ ...base, quality, ordered: sdr, waiting: ['b'], graceOver: true })).toMatchObject({ action: 'play', stream: { rank: 0 } });
    expect(decide({ ...base, quality, ordered: sdr, waiting: [] })).toMatchObject({ action: 'play', stream: { rank: 0 } });
    // An HDR source is already there from the first addon: nothing to wait for.
    expect(decide({ ...base, quality, ordered: [src(0, NAMES.hdr10Plus)], waiting: ['b'] })).toMatchObject({ action: 'play', stream: { rank: 0 } });
    // Without the preference the first addon's top source starts at once, as before.
    expect(decide({ ...base, ordered: sdr, waiting: ['b'] }).action).toBe('play');
  });

  it('opens the list once the wait is over when everything found so far is set aside', () => {
    const quality = prefs({ maxResolution: '1080p' });
    const ordered = [src(0, NAMES.aioRemux)];
    expect(decide({ ...base, quality, ordered, waiting: ['b'] }).action).toBe('wait');
    expect(decide({ ...base, quality, ordered, waiting: ['b'], graceOver: true }).action).toBe('ask');
    expect(decide({ ...base, quality, ordered, waiting: [] }).action).toBe('ask');
    const later = src(0, NAMES.comet1080, { addonId: 'b' });
    expect(decide({ ...base, quality, ordered: [...ordered, later], waiting: [] })).toMatchObject({ action: 'play', stream: { addonId: 'b' } });
  });

  it('waits out the grace period when the person’s sort order puts something ahead of the provider', () => {
    const ordered = [src(0, NAMES.comet1080)];
    expect(decide({ ...base, providerFirst: false, ordered, waiting: ['b'] }).action).toBe('wait');
    expect(decide({ ...base, providerFirst: false, ordered, waiting: ['b'], graceOver: true }).action).toBe('play');
    expect(decide({ ...base, providerFirst: true, ordered, waiting: ['b'] }).action).toBe('play');
  });
});
