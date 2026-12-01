// Where a trailer comes from (IMDb's file or YouTube), and the rules of the file's player that
// need no player: where it starts, and when it plays.

import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/native', () => ({
  nativeFetch: async () => ({ status: 500, url: '', headers: {}, body: '' }),
  docs: { read: async () => null, write: async () => undefined, remove: async () => undefined },
  secrets: { read: async () => null, write: async () => undefined, remove: async () => undefined },
  debouncedWriter: () => ({ save: () => undefined, flush: async () => undefined }),
}));

const { chooseTrailerSource } = await import('./trailerSource');
const { barZoom, classifyFrame, fileAspect, letterboxZoom, picturesReadable, shouldPlay, trailerStart } = await import('./TrailerVideo');

/** Row brightness of a 2.39:1 trailer in a 16:9 file, 36 rows, as measured from one (The Umbrella Academy's, 10 s in). */
const SCOPE_ROWS = [0, 0, 0, 0, 1, 78, 92, 90, 85, 94, 94, 96, 102, 115, 116, 106, 92, 86, 81, 80, 80, 81, 83, 80, 93, 95, 93, 85, 73, 61, 46, 1, 0, 0, 0, 0];
const HD = { width: 1280, height: 720 };

/** A small picture of one colour, with `share` of it another (white text, a face). */
function frame(rgb: [number, number, number], other: [number, number, number] = [255, 255, 255], share = 0) {
  const px = 32 * 18;
  const out = new Uint8ClampedArray(px * 4);
  for (let i = 0; i < px; i++) out.set([...(i < px * share ? other : rgb), 255], i * 4);
  return out;
}
const { forgetFailedTrailers, rememberTrailerFailed, trailerToTry } = await import('./TrailerFrame');

const file = (height: number) => ({ videoId: 'vi1', name: 'Official Trailer', runtime: 120, url: `https://imdb-video.media-imdb.com/vi1/${height}.mp4`, height });

describe('where a trailer comes from', () => {
  it("IMDb's file when it has one, for a card and the banner alike", () => {
    expect(chooseTrailerSource({ imdb: file(720), askingImdb: true, youtubeId: 'yt', size: 'card' })).toEqual({ kind: 'imdb', file: file(720) });
    expect(chooseTrailerSource({ imdb: file(1080), askingImdb: true, youtubeId: 'yt', size: 'banner' })).toEqual({ kind: 'imdb', file: file(1080) });
  });

  it('nothing while IMDb is being asked: no YouTube frame is started only to be replaced', () => {
    expect(chooseTrailerSource({ imdb: undefined, askingImdb: true, youtubeId: 'yt', size: 'card' })).toEqual({ kind: 'waiting' });
  });

  it('YouTube when IMDb has none, or is not asked (no IMDb id, or its file failed this run)', () => {
    expect(chooseTrailerSource({ imdb: null, askingImdb: true, youtubeId: 'yt', size: 'card' })).toEqual({ kind: 'youtube', id: 'yt' });
    expect(chooseTrailerSource({ imdb: undefined, askingImdb: false, youtubeId: 'yt', size: 'banner' })).toEqual({ kind: 'youtube', id: 'yt' });
  });

  it("an SD file in a card; on the banner only when YouTube has nothing", () => {
    expect(chooseTrailerSource({ imdb: file(480), askingImdb: true, youtubeId: 'yt', size: 'card' })).toMatchObject({ kind: 'imdb' });
    expect(chooseTrailerSource({ imdb: file(480), askingImdb: true, youtubeId: 'yt', size: 'banner' })).toEqual({ kind: 'youtube', id: 'yt' });
    expect(chooseTrailerSource({ imdb: file(480), askingImdb: true, youtubeId: undefined, size: 'banner' })).toMatchObject({ kind: 'imdb' });
  });

  it('nothing to play when neither has it', () => {
    expect(chooseTrailerSource({ imdb: null, askingImdb: true, youtubeId: undefined, size: 'card' })).toEqual({ kind: 'none' });
    expect(chooseTrailerSource({ imdb: undefined, askingImdb: false, youtubeId: undefined, size: 'card' })).toEqual({ kind: 'none' });
  });
});

describe('whether a preview starts a trailer at all', () => {
  it('for a YouTube video or an IMDb id, until that one has failed this run', () => {
    forgetFailedTrailers();
    expect(trailerToTry('yt', undefined)).toBe(true);
    expect(trailerToTry(undefined, 'tt0111161')).toBe(true);
    expect(trailerToTry(undefined, undefined)).toBe(false);
    rememberTrailerFailed('yt');
    expect(trailerToTry('yt', undefined)).toBe(false);
    expect(trailerToTry('yt', 'tt0111161')).toBe(true);
    rememberTrailerFailed('imdb:tt0111161');
    expect(trailerToTry('yt', 'tt0111161')).toBe(false);
    forgetFailedTrailers();
  });
});

describe("IMDb's file", () => {
  it('starts two seconds in, past the black most open with, unless it is short or its length is not known', () => {
    expect(trailerStart(150)).toBe(2);
    expect(trailerStart(60)).toBe(2);
    expect(trailerStart(31)).toBe(0);
    expect(trailerStart(undefined)).toBe(0);
    expect(trailerStart(Number.NaN)).toBe(0);
  });

  it('tells a rating card (green or red, with its white lines) from black and from the trailer', () => {
    // The green of "approved for all audiences" as read from a 1994 trailer's card (28,159,13),
    // whole or between the black bars of its letterboxed file, and the red of a restricted one.
    expect(classifyFrame(frame([28, 159, 13], [255, 255, 255], 0.08))).toBe('card');
    expect(classifyFrame(frame([28, 159, 13], [0, 0, 0], 0.55))).toBe('card');
    expect(classifyFrame(frame([190, 20, 25], [255, 255, 255], 0.08))).toBe('card');
    // A thin green strip in a black picture is not a card.
    expect(classifyFrame(frame([0, 0, 0], [28, 159, 13], 0.05))).toBe('dark');
    expect(classifyFrame(frame([0, 0, 0]))).toBe('dark');
    expect(classifyFrame(frame([3, 4, 6], [40, 40, 40], 0.05))).toBe('dark');
    // A dim scene, a sky, a field of grass with people in it: the trailer.
    expect(classifyFrame(frame([30, 28, 26]))).toBe('picture');
    expect(classifyFrame(frame([90, 150, 220]))).toBe('picture');
    expect(classifyFrame(frame([60, 120, 40], [200, 170, 150], 0.5))).toBe('picture');
    expect(classifyFrame([])).toBe('picture');
  });

  it("has its pictures read only for IMDb's older file addresses, the ones that allow it", () => {
    // The two shapes IMDb sent on 30 November 2026: the first with Access-Control-Allow-Origin: *, the second without.
    expect(picturesReadable('https://imdb-video.media-imdb.com/vi3510815001/1434659379400-8cjq25-1743748105434.mp4?Expires=1&Signature=s')).toBe(true);
    expect(picturesReadable('https://imdb-video.media-imdb.com/mc/vi2709768985/vi2709768985_720p.mp4?Expires=1&Signature=s')).toBe(false);
  });

  it('draws black bars baked into the file outside a 16:9 preview, and no larger than that', () => {
    // Five rows of 36 black top and bottom: the picture is 26/36 of the height; 36/26 = 1.38.
    expect(barZoom(SCOPE_ROWS, HD, { width: 401, height: 225 })).toBe(1.38);
  });

  it('a banner wider than 16:9 already crops some of the bars away: less zoom', () => {
    const zoom = barZoom(SCOPE_ROWS, HD, { width: 1440, height: 640 });
    expect(zoom).toBeGreaterThan(1);
    expect(zoom).toBeLessThan(1.38);
  });

  it('nothing for a full picture, black at one end only, or a thin line', () => {
    const full = SCOPE_ROWS.map((l) => (l < 6 ? 40 : l));
    expect(barZoom(full, HD, { width: 401, height: 225 })).toBe(1);
    // A night sky over a lit street: black at the top only.
    expect(barZoom([0, 0, 0, 0, 0, 0, ...full.slice(6)], HD, { width: 401, height: 225 })).toBe(1);
    expect(barZoom([0, ...full.slice(1, 35), 0], HD, { width: 401, height: 225 })).toBe(1);
    // An all-black picture is not a letterbox.
    expect(barZoom(new Array(36).fill(0), HD, { width: 401, height: 225 })).toBe(1);
    expect(barZoom([], HD, { width: 401, height: 225 })).toBe(1);
  });

  it('never more than 1.4', () => {
    const narrow = [...new Array(9).fill(0), ...new Array(18).fill(90), ...new Array(9).fill(0)];
    expect(barZoom(narrow, HD, { width: 401, height: 225 })).toBe(1.4);
  });

  it("takes the file's own shape for its box, once it is known and believable", () => {
    expect(fileAspect(1280, 720)).toBe(1.7778);
    expect(fileAspect(640, 480)).toBe(1.3333);
    expect(fileAspect(1920, 804)).toBe(2.3881);
    expect(fileAspect(0, 0)).toBeUndefined();
    expect(fileAspect(1280, 0)).toBeUndefined();
    expect(fileAspect(5000, 100)).toBeUndefined();
  });

  it("draws a file it cannot measure larger by the film's shape, enough to leave its black outside", () => {
    // A 2.39:1 film in a 16:9 file, in a 16:9 preview: all of the black, once.
    expect(letterboxZoom(2.39, 16 / 9, 16 / 9)).toBe(1.34);
    // In a banner already 2.1:1 only what it does not crop.
    expect(letterboxZoom(2.39, 16 / 9, 2.1)).toBe(1.14);
    // A 1.85:1 film has next to none; a 16:9 or narrower film none; a banner wider than the film crops it all.
    expect(letterboxZoom(1.85, 16 / 9, 16 / 9)).toBe(1.04);
    expect(letterboxZoom(1.78, 1.7778, 16 / 9)).toBe(1);
    expect(letterboxZoom(2.39, 16 / 9, 2.5)).toBe(1);
    // Not known: as it is. A film wider still: no more than 1.4.
    expect(letterboxZoom(undefined, 16 / 9, 16 / 9)).toBe(1);
    expect(letterboxZoom(2.76, 16 / 9, 16 / 9)).toBe(1.4);
  });

  it('plays only when let go, not told to wait, and the window is not hidden', () => {
    expect(shouldPlay(false, false, false)).toBe(true);
    expect(shouldPlay(true, false, false)).toBe(false);
    expect(shouldPlay(false, true, false)).toBe(false);
    expect(shouldPlay(false, false, true)).toBe(false);
  });
});
