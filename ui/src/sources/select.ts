// Choosing a stream: which rows can play, what their badges say, and auto-play rules.

import type { SourcedStream, Stream } from '../addons/types';
import type { AutoPlayMode } from '../state/settings';
import { isHdr, readCached, readHdr, readQuality, readResolution, setAside, streamText, type QualityPrefs } from './quality';

export { streamText };

/** A row mpv can open directly. Statistics and error rows from AIOStreams have no link. */
export function isPlayable(s: Stream): boolean {
  return typeof s.url === 'string' && /^https?:\/\//i.test(s.url);
}

export interface Badges {
  resolution?: '4K' | '1440p' | '1080p' | '720p' | '480p' | 'SD';
  hdr?: 'DV' | 'HDR10+' | 'HDR10' | 'HDR' | 'HLG';
  codec?: 'AV1' | 'HEVC' | 'H.264' | 'VP9';
  audio?: string;
  size?: string;
  cached?: boolean;
  service?: string;
  remux?: boolean;
}

const SERVICES: [RegExp, string][] = [
  [/\b(RD|real-?debrid)\b/i, 'Real-Debrid'],
  [/\b(TB|torbox)\b/i, 'TorBox'],
  [/\b(AD|all-?debrid)\b/i, 'AllDebrid'],
  [/\b(PM|premiumize)\b/i, 'Premiumize'],
  [/\b(DL|debrid-?link)\b/i, 'Debrid-Link'],
  [/\b(ED|easydebrid)\b/i, 'EasyDebrid'],
  [/\b(OC|offcloud)\b/i, 'Offcloud'],
];

export function badges(s: Stream): Badges {
  const t = streamText(s);
  const b: Badges = {};
  // Resolution, HDR and "cached" are read in one place (quality.ts), so a badge, a quality
  // preference and the person's own sort order never disagree about a source.
  const resolution = readResolution(t);
  if (resolution) b.resolution = resolution;
  const hdr = readHdr(t);
  if (hdr) b.hdr = hdr;
  if (/\bav1\b/i.test(t)) b.codec = 'AV1';
  else if (/\b(hevc|x265|h\.?265)\b/i.test(t)) b.codec = 'HEVC';
  else if (/\b(avc|x264|h\.?264)\b/i.test(t)) b.codec = 'H.264';
  else if (/\bvp9\b/i.test(t)) b.codec = 'VP9';
  const audio = /\b(atmos)\b/i.test(t)
    ? 'Atmos'
    : /\btruehd\b/i.test(t)
      ? 'TrueHD'
      : /\bdts[ ._-]?(hd|x|ma)\b/i.test(t)
        ? 'DTS-HD'
        : /\bdts\b/i.test(t)
          ? 'DTS'
          : /\b(ddp|dd\+|e-?ac-?3)\b/i.test(t)
            ? 'DD+'
            : /\b(dd|ac-?3)\b/i.test(t)
              ? 'DD'
              : /\baac\b/i.test(t)
                ? 'AAC'
                : /\bflac\b/i.test(t)
                  ? 'FLAC'
                  : undefined;
  if (audio) b.audio = audio;
  const size = /(\d+(?:[.,]\d+)?)\s?(GB|GiB|MB|MiB|TB)\b/i.exec(t);
  if (size) b.size = `${size[1].replace(',', '.')} ${size[2].toUpperCase().replace('IB', 'B')}`;
  else if (typeof s.behaviorHints?.videoSize === 'number') b.size = formatBytes(s.behaviorHints.videoSize);
  b.cached = readCached(s, t);
  if (typeof s.behaviorHints?.service === 'string') b.service = s.behaviorHints.service;
  else b.service = SERVICES.find(([re]) => re.test(s.name ?? ''))?.[1];
  b.remux = /\bremux\b/i.test(t);
  return b;
}

export function formatBytes(n: number): string {
  if (n >= 1e12) return `${(n / 1e12).toFixed(1)} TB`;
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`;
  return `${Math.round(n / 1e6)} MB`;
}

/** Addon order first (the user's), then each addon's own order. */
export function orderStreams(streams: SourcedStream[], addonOrder: string[]): SourcedStream[] {
  const pos = new Map(addonOrder.map((id, i) => [id, i]));
  return [...streams].sort((a, b) => (pos.get(a.addonId) ?? 99) - (pos.get(b.addonId) ?? 99) || a.rank - b.rank);
}

export interface AutoPickOptions {
  mode: AutoPlayMode;
  regex?: string;
  /** The binge group of the stream that played the previous episode of this show. */
  bingeGroup?: string | null;
  preferBingeGroup?: boolean;
  /**
   * The quality preferences. They come before the rule: a source they set aside (over the
   * resolution limit, or Dolby Vision when that is never to be used) is not picked by any rule,
   * and with "prefer HDR" the rule is tried on the HDR sources first.
   */
  quality?: QualityPrefs;
}

function regexOf(pattern: string | undefined): RegExp | null {
  if (!pattern?.trim()) return null;
  try {
    return new RegExp(pattern, 'i');
  } catch {
    return null;
  }
}

/** The release these options ask to stay with: the one that played the previous episode. */
function groupToFollow(o: AutoPickOptions): string | null {
  // "First source" means the addon's top pick every time, whatever played before.
  return o.mode !== 'off' && o.mode !== 'first' && o.preferBingeGroup !== false && o.bingeGroup ? o.bingeGroup : null;
}

/** What the rule alone picks from `pool`, which is in display order. */
function pickByRule(pool: SourcedStream[], o: AutoPickOptions): SourcedStream | null {
  if (!pool.length) return null;
  const group = groupToFollow(o);
  if (group) {
    const same = pool.find((s) => s.behaviorHints?.bingeGroup === group);
    if (same) return same;
  }
  switch (o.mode) {
    case 'off':
      return null;
    case 'first':
      return pool[0];
    case 'binge':
      // Without a previous group to follow, the addon's top pick is the best guess.
      return pool[0];
    case 'regex': {
      const re = regexOf(o.regex);
      return re ? pool.find((s) => re.test(streamText(s))) ?? null : null;
    }
  }
}

/** Whether "prefer HDR" is on and this source is not HDR: a later HDR source would replace it. */
function wantsHdrOver(pick: SourcedStream, o: AutoPickOptions): boolean {
  return !!o.quality?.preferHdr && !isHdr(readQuality(pick));
}

/**
 * The stream to start without asking, or null to show the picker.
 *
 * The quality preferences narrow what a rule may pick from, in this order:
 * 1. sources a preference sets aside are never picked (when every source is set aside the list
 *    opens, and any of them can be chosen by hand);
 * 2. with "prefer HDR", the rule picks among the HDR sources when there are any, and among all
 *    that are left only when it finds nothing there (a rule of your own that fits no HDR source);
 * 3. the rule itself: the same release as the last episode, the first source, your rule.
 */
export function autoPick(ordered: SourcedStream[], o: AutoPickOptions): SourcedStream | null {
  const playable = ordered.filter(isPlayable);
  const eligible = o.quality ? playable.filter((s) => !setAside(s, o.quality)) : playable;
  if (!eligible.length || o.mode === 'off') return null;
  if (o.quality?.preferHdr) {
    const hdr = eligible.filter((s) => isHdr(readQuality(s)));
    const pick = hdr.length < eligible.length ? pickByRule(hdr, o) : null;
    if (pick) return pick;
  }
  return pickByRule(eligible, o);
}

export interface DecideInput extends AutoPickOptions {
  /** Every stream found so far, in display order (see orderStreams). */
  ordered: SourcedStream[];
  /** The user's addon order, as given to orderStreams. */
  addonOrder: string[];
  /** Ids of the addons that have not answered yet. */
  waiting: string[];
  /** The wait for slower addons has run out. */
  graceOver: boolean;
  /**
   * False when the person's own sort order puts something ahead of the provider (cached first,
   * resolution…): then any addon still to answer may bring the source that sorts first, and
   * only the end of the wait settles the pick. Sources in provider order when left out.
   */
  providerFirst?: boolean;
}

export type Decision = { action: 'play'; stream: SourcedStream } | { action: 'ask' } | { action: 'wait' };

/**
 * What to do while addons are still answering: start a stream, open the picker, or keep waiting.
 * Play must not hang on the slowest addon, so a pick is taken as soon as the remaining addons
 * cannot change it, and otherwise when the grace period ends.
 */
export function decide(i: DecideInput): Decision {
  const pick = autoPick(i.ordered, i);
  if (!i.waiting.length) return pick ? { action: 'play', stream: pick } : { action: 'ask' };
  if (!pick) {
    // Sources exist but none fits the rule: let the user choose instead of waiting for the rest.
    return i.graceOver && i.ordered.some(isPlayable) ? { action: 'ask' } : { action: 'wait' };
  }
  if (i.graceOver) return { action: 'play', stream: pick };
  // "Prefer HDR" with no HDR source yet: a slower addon may still have one.
  const hdrMayCome = wantsHdrOver(pick, i);
  const group = groupToFollow(i);
  if (group && pick.behaviorHints?.bingeGroup === group && !hdrMayCome) return { action: 'play', stream: pick };
  // Before that, only a pick no slower addon can displace: none of them comes ahead of its addon
  // in the user's order, and there is no previous release (or HDR source) left to look for.
  const pos = (id: string) => {
    const p = i.addonOrder.indexOf(id);
    return p < 0 ? 99 : p;
  };
  const displaceable = !!group || hdrMayCome || i.providerFirst === false || i.waiting.some((id) => pos(id) < pos(pick.addonId));
  return displaceable ? { action: 'wait' } : { action: 'play', stream: pick };
}

export function isValidRegex(pattern: string): boolean {
  if (!pattern.trim()) return true;
  try {
    new RegExp(pattern, 'i');
    return true;
  } catch {
    return false;
  }
}
