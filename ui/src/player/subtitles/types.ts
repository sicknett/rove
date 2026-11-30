// Subtitles found on the web: what is asked of a source, and what it answers.

import type { SubtitleSourceId } from '../../state/settings';

/** What is known about the video subtitles are wanted for. */
export interface SubtitleQuery {
  type: 'movie' | 'series';
  /** IMDb id of the title (for an episode, of the show), as `tt0903747`. */
  imdbId?: string;
  /** TMDB id of the title (for an episode, of the show). */
  tmdbId?: number;
  season?: number;
  episode?: number;
  /** The title's name, for sources asked by text when no id is known. */
  name?: string;
  /** The release's file name, when the source of the stream gave one. */
  filename?: string;
  /** The OpenSubtitles hash of the video file, when the source of the stream gave one. */
  videoHash?: string;
  /** The person's subtitle languages in order, as the settings hold them (`en`, `pt-BR`, `zh-Hant`). */
  languages: string[];
}

/** One subtitle a source offers. */
export interface SubtitleResult {
  source: SubtitleSourceId;
  /** Unique within its source. */
  id: string;
  /** As the settings write languages: `en`, `pt-BR`, `zh-Hant`. `und` when the source did not say. */
  language: string;
  /** The release it was made for, or the file's name when the source gives no release. */
  release: string;
  hearingImpaired: boolean;
  /** Only the lines the audio does not cover ("foreign parts only"). */
  forced: boolean;
  /** The source matched it to this very file by its hash. */
  hashMatch: boolean;
  /** Translated by a machine rather than written by a person. */
  machine: boolean;
  downloads?: number;
  uploader?: string;
  /** A whole season in one archive: the episode's file is picked out of it. */
  pack?: boolean;
  /** How to get the file. */
  get: { kind: 'opensubtitles'; fileId: number } | { kind: 'subdl'; url: string; nId?: string };
}

/** How much of a source's allowance is left, for the person to see. */
export interface SourceLimits {
  /** Downloads left today, when the source says. */
  downloadsLeft?: number;
  downloadsPerDay?: number;
  /** Searches left today, when the source says. */
  searchesLeft?: number;
  searchesPerDay?: number;
  /** When the allowance starts again, as a time. */
  resetsAt?: number;
  /** When these numbers were learned. */
  at: number;
}

export type SourceProblem =
  /** Nothing to sign in with, or no key: the source is not set up. */
  | 'not-set-up'
  /** The key or the sign-in was refused. */
  | 'refused'
  /** Today's downloads (or searches) are used up. */
  | 'limit'
  /** Too many requests in a short time. */
  | 'busy'
  /** The source is down, or answered something that makes no sense. */
  | 'unavailable'
  /** No connection, or it timed out. */
  | 'network';

/** A source's failure, with a sentence that can be shown as it is. Never carries a key or an address. */
export class SourceError extends Error {
  constructor(
    readonly source: SubtitleSourceId,
    readonly problem: SourceProblem,
    message: string,
    readonly limits?: Partial<SourceLimits>,
  ) {
    super(message);
    this.name = 'SourceError';
  }
}

export const SOURCE_NAMES: Record<SubtitleSourceId, string> = { opensubtitles: 'OpenSubtitles', subdl: 'SubDL' };

/** A request as the shell's fetch takes it, kept apart from sending it so it can be checked. */
export interface SourceRequest {
  url: string;
  method?: 'GET' | 'POST' | 'DELETE';
  headers: Record<string, string>;
  body?: string;
}
