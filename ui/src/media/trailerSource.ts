// Where a trailer comes from: IMDb's own file first, YouTube when IMDb has none, or when its file
// would not play. TrailerFrame asks this and plays what it says.

import type { ImdbTrailer, TrailerSize } from '../meta/imdbTrailer';

export type TrailerSource =
  /** IMDb's file, played in a <video>. */
  | { kind: 'imdb'; file: ImdbTrailer }
  /** The YouTube video, played in YouTube's embedded player. */
  | { kind: 'youtube'; id: string }
  /** IMDb has not answered yet: nothing is shown meanwhile (the picture under it stays). */
  | { kind: 'waiting' }
  /** Nothing to play. */
  | { kind: 'none' };

export interface SourceFacts {
  /** What IMDb has: its trailer, null for none, undefined while it has not answered (or is not asked: no IMDb id). */
  imdb: ImdbTrailer | null | undefined;
  /** IMDb is being asked (there is an IMDb id, and IMDb's file has not failed this run). */
  askingImdb: boolean;
  /** TMDB's YouTube trailer, when it has one that has not failed this run. */
  youtubeId: string | undefined;
  size: TrailerSize;
}

/**
 * The source to play. IMDb's file whenever it has one, except that the full-width banner does
 * not show a file below 720p while YouTube has the trailer (a card is small enough for one).
 * YouTube otherwise. While IMDb is still being asked nothing is chosen, so a YouTube frame is
 * never started only to be replaced a moment later.
 */
export function chooseTrailerSource({ imdb, askingImdb, youtubeId, size }: SourceFacts): TrailerSource {
  if (askingImdb && imdb === undefined) return { kind: 'waiting' };
  if (imdb && (size === 'card' || imdb.height >= 720 || !youtubeId)) return { kind: 'imdb', file: imdb };
  if (youtubeId) return { kind: 'youtube', id: youtubeId };
  return { kind: 'none' };
}
