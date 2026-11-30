import { describe, expect, it } from 'vitest';
import type { TmdbTitleHit } from '../meta/tmdb';
import type { MediaType } from '../state/history';
import { becauseLine, pickSuggestions, seenIn, suggestionsFrom, suggestionsShow } from './after';
import { atEndOfFile } from './upnext';

const today = '2026-11-30';
const rec = (id: number, extra: Partial<TmdbTitleHit> = {}): TmdbTitleHit => ({ id, title: `Film ${id}`, media_type: 'movie', release_date: '2019-05-01', poster_path: `/p${id}.jpg`, backdrop_path: `/b${id}.jpg`, genre_ids: [28], ...extra });
const nothingSeen = () => false;
const pick = (recs: TmdbTitleHit[], seen: (type: MediaType, id: number) => boolean = nothingSeen, extra: object = {}) => pickSuggestions(recs, { kind: 'movie', self: 1, seen, today, ...extra }).map((s) => s.tmdbId);

describe('choosing what to offer when a title ends', () => {
  it('takes the first three of TMDB’s recommendations, in its order', () => {
    expect(pick([rec(10), rec(11), rec(12), rec(13)])).toEqual([10, 11, 12]);
    expect(pick([])).toEqual([]);
  });

  it('leaves out what the profile has watched or is in the middle of', () => {
    const history = {
      watched: {
        tt0111161: { metaId: 'tt0111161', type: 'movie' as const },
        'tmdb:12': { metaId: 'tmdb:12', type: 'movie' as const },
        'tt0903747:1:1': { metaId: 'tt0903747', type: 'series' as const, tmdbId: 1396 },
      },
      progress: { tt0068646: { metaId: 'tt0068646', type: 'movie' as const, tmdbId: 238 } },
    };
    // Film 10 is known to history under its IMDb id; 12 under its TMDB id; 238 only by its number.
    const historyId = (type: MediaType, id: number) => (type === 'movie' && id === 10 ? 'tt0111161' : `tmdb:${id}`);
    const seen = seenIn(history, historyId);
    expect(pick([rec(10), rec(11), rec(12), rec(238), rec(13), rec(14)], seen)).toEqual([11, 13, 14]);
    // A show with any episode watched is one the person has started.
    expect(pick([rec(1396, { media_type: 'tv', name: 'A Show', title: undefined, first_air_date: '2008-01-20' }), rec(11)], seen)).toEqual([11]);
    // The same number as a watched film, but a show: a different title.
    expect(seen('series', 12)).toBe(false);
    expect(seen('movie', 12)).toBe(true);
  });

  it('never offers the title that just played, one that is not out yet, or one with nothing to show', () => {
    expect(pick([rec(1), rec(20, { release_date: '2027-03-01' }), rec(21, { release_date: undefined }), rec(22, { poster_path: null, backdrop_path: null }), rec(23, { title: ' ' }), rec(24, { adult: true }), rec(25)])).toEqual([25]);
    // Released today counts as out.
    expect(pick([rec(26, { release_date: today })])).toEqual([26]);
    // Listed twice by TMDB: offered once.
    expect(pick([rec(30), rec(30), rec(31)])).toEqual([30, 31]);
  });

  it('keeps a Kids profile to family titles', () => {
    expect(pick([rec(40), rec(41, { genre_ids: [16, 10751] }), rec(42, { genre_ids: [10762] })], nothingSeen, { kids: true })).toEqual([41, 42]);
  });

  it('reads a show’s name and first air date, and plays it under its TMDB id', () => {
    const [s] = pickSuggestions([{ id: 1399, name: 'A Show', first_air_date: '2011-04-17', backdrop_path: '/b.jpg' }], { kind: 'tv', self: 5, seen: nothingSeen, today });
    expect(s).toEqual({ type: 'series', tmdbId: 1399, metaId: 'tmdb:1399', name: 'A Show', year: '2011', posterPath: undefined, backdropPath: '/b.jpg' });
  });

  it('gives the reason', () => {
    expect(becauseLine('Dune')).toBe('Because you watched Dune');
    expect(becauseLine('  ')).toBe('Watch next');
  });
});

describe('when suggestions may appear', () => {
  it('come with the credits, but wait for the very end when a scene is marked in or after them', () => {
    expect(suggestionsFrom(7000, false)).toBe(7000);
    expect(suggestionsFrom(7000, true)).toBe(Infinity);
  });

  it('never cover a scene in the credits: with one marked, or not known, nothing shows before the file has ended', () => {
    const film = { wanted: true, ready: true, dismissed: false, sleepStopped: false, atEnd: false };
    // The film is deep in its credits (7,300 s of 7,600; the credits began at 7,000).
    const reached = (from: number) => 7300 >= from;
    expect(suggestionsShow({ ...film, pastStart: reached(suggestionsFrom(7000, false)) })).toBe(true);
    expect(suggestionsShow({ ...film, pastStart: reached(suggestionsFrom(7000, true)) })).toBe(false);
    // The file has ended: the scene is over, and now they may come up.
    expect(suggestionsShow({ ...film, atEnd: true, pastStart: reached(suggestionsFrom(7000, true)) })).toBe(true);
  });

  it('go away for good when dismissed, and stay away while something else has the screen', () => {
    const up = { wanted: true, ready: true, dismissed: false, sleepStopped: false, atEnd: true, pastStart: true };
    expect(suggestionsShow(up)).toBe(true);
    expect(suggestionsShow({ ...up, dismissed: true })).toBe(false);
    expect(suggestionsShow({ ...up, sleepStopped: true })).toBe(false);
    // Switched off, or a next episode is queued.
    expect(suggestionsShow({ ...up, wanted: false })).toBe(false);
    // Still on their way, or none came.
    expect(suggestionsShow({ ...up, ready: false })).toBe(false);
    // Before the ending there is nothing to show yet.
    expect(suggestionsShow({ ...up, atEnd: false, pastStart: false })).toBe(false);
  });

  it('are offered at the end of the file only when nothing else is queued and no sleep timer stops there', () => {
    const end = { reachedEnd: true, sleepStops: false, hasNext: false, autoPlayNext: true, suggestions: true };
    expect(atEndOfFile(end)).toBe('suggest');
    expect(atEndOfFile({ ...end, hasNext: true })).toBe('next');
    expect(atEndOfFile({ ...end, sleepStops: true })).toBe('sleep');
    // Switched off, dismissed, or none came: back to the page, as before.
    expect(atEndOfFile({ ...end, suggestions: false })).toBe('leave');
  });
});
