// What a source says about its picture, read from the words addons put in its name, description
// and file name. Nothing here opens the file: a source that does not say is "unknown", and a
// source that says the wrong thing is believed. Used for badges, the quality preferences and the
// person's own sort order.

import type { Stream } from '../addons/types';
import type { ResolutionCap } from '../state/settings';

export function streamText(s: Stream): string {
  return [s.name, s.title, s.description, s.behaviorHints?.filename].filter(Boolean).join('\n');
}

export type ResolutionName = '4K' | '1440p' | '1080p' | '720p' | '480p';
export type HdrName = 'DV' | 'HDR10+' | 'HDR10' | 'HDR' | 'HLG';

const HEIGHTS: Record<ResolutionName, number> = { '4K': 2160, '1440p': 1440, '1080p': 1080, '720p': 720, '480p': 480 };
const CAP_HEIGHT: Record<ResolutionCap, number> = { any: Infinity, '4K': 2160, '1080p': 1080, '720p': 720, '480p': 480 };

/**
 * The resolution a source names. A number of lines ("1080p") is believed before the words "4K"
 * and "UHD": a 1080p encode made from a UHD disc carries both ("1080p.UHD.BluRay"), and it is
 * the number that describes the file. 576p counts as 480p, as on the badges.
 */
export function readResolution(text: string): ResolutionName | undefined {
  // "1080p60" is 1080p too, so only a letter may not follow.
  const lines = /\b(2160|1440|1080|720|576|480)[pi](?![a-z])/i.exec(text)?.[1];
  if (lines) return lines === '2160' ? '4K' : lines === '576' || lines === '480' ? '480p' : (`${lines}p` as ResolutionName);
  return /\b(4k|uhd)\b/i.test(text) ? '4K' : undefined;
}

/**
 * Dolby Vision, under any of the names releases use for it, and the ones Jellyfin and Emby
 * report for a file ("DOVI", "DOVIWithHDR10").
 */
const DOLBY_VISION = /\b(dv|dovi(?:with[a-z0-9]+)?|dolby[ ._-]?vision)\b/i;

/** The HDR format a source names. Dolby Vision wins when several are named ("DV HDR10"). */
export function readHdr(text: string): HdrName | undefined {
  if (DOLBY_VISION.test(text)) return 'DV';
  if (/\bhdr10\+|\bhdr10plus\b|\bhdr10p\b/i.test(text)) return 'HDR10+';
  if (/\bhdr10\b/i.test(text)) return 'HDR10';
  if (/\bhdr\b/i.test(text)) return 'HDR';
  if (/\bhlg\b/i.test(text)) return 'HLG';
  return undefined;
}

const UNIT: Record<string, number> = { TB: 1e12, GB: 1e9, GIB: 2 ** 30, MB: 1e6, MIB: 2 ** 20 };

/** The first size written in the text, in bytes. */
export function readSizeText(text: string): number | null {
  const m = /(\d+(?:[.,]\d+)?)\s?(TB|GB|GiB|MB|MiB)\b/i.exec(text);
  if (!m) return null;
  return Number(m[1].replace(',', '.')) * UNIT[m[2].toUpperCase()];
}

/** Seeders, where a torrent addon writes them ("👤 152", "Seeders: 152"). */
export function readSeeders(text: string): number | null {
  const m = /👤\s*(\d+)/u.exec(text) ?? /\bseed(?:er)?s?\s*[:=]\s*(\d+)/i.exec(text);
  return m ? Number(m[1]) : null;
}

/**
 * Whether a debrid service already has the file, so it starts at once. The addon's own flag is
 * believed first; otherwise the marks addons print (a lightning bolt, "[RD+]", "cached").
 */
export function readCached(s: Stream, text = streamText(s)): boolean {
  if (typeof s.behaviorHints?.cached === 'boolean') return s.behaviorHints.cached;
  if (/⏳|\buncached\b|\[[A-Z]{2,3} download\]/i.test(text)) return false;
  return /⚡|\[(?:[A-Z]{2,3})?\+\]|\bcached\b/i.test(text);
}

export interface Quality {
  resolution?: ResolutionName;
  /** Lines of picture the name claims, 0 when it names none. */
  height: number;
  hdr?: HdrName;
  /** Named as Dolby Vision, with or without an HDR10 layer beside it. */
  dolbyVision: boolean;
  cached: boolean;
  /** Bytes: the addon's own figure when it gives one, else the first size written in the text. */
  size: number | null;
  seeders: number | null;
}

export function readQuality(s: Stream): Quality {
  const text = streamText(s);
  const resolution = readResolution(text);
  const hdr = readHdr(text);
  return {
    resolution,
    height: resolution ? HEIGHTS[resolution] : 0,
    hdr,
    dolbyVision: hdr === 'DV',
    cached: readCached(s, text),
    size: typeof s.behaviorHints?.videoSize === 'number' && s.behaviorHints.videoSize > 0 ? s.behaviorHints.videoSize : readSizeText(text),
    seeders: readSeeders(text),
  };
}

/** The quality preferences of Settings → Playback, as the rules here take them. */
export interface QualityPrefs {
  maxResolution: ResolutionCap;
  preferHdr: boolean;
  avoidDolbyVision: boolean;
}

export const NO_QUALITY_PREFS: QualityPrefs = { maxResolution: 'any', preferHdr: false, avoidDolbyVision: false };

export interface SetAside {
  why: 'resolution' | 'dolby-vision';
  /** For the sources list: why this source was not picked for you. */
  text: string;
}

/**
 * Why a preference keeps this source from being picked without asking, or null when none does.
 * A source that names no resolution is never over the limit: it cannot be told, so it stays.
 */
export function setAside(s: Stream, prefs: QualityPrefs | undefined, q: Quality = readQuality(s)): SetAside | null {
  if (!prefs) return null;
  if (prefs.avoidDolbyVision && q.dolbyVision) return { why: 'dolby-vision', text: 'Dolby Vision, which you set never to be used' };
  if (q.height > CAP_HEIGHT[prefs.maxResolution]) return { why: 'resolution', text: `Above your ${prefs.maxResolution} limit` };
  return null;
}

/** HDR of any kind, Dolby Vision included. */
export const isHdr = (q: Quality) => q.hdr !== undefined;
