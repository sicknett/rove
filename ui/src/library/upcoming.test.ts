import { describe, expect, it } from 'vitest';
import type { EpisodeRef } from './episodes';
import { alertTarget, DAY, dayWord, daysAhead, dueAlerts, episodeAlert, episodeCode, filmReleaseDay, fixedZone, followedShows, inDays, upcomingEpisodes, upcomingFilms, upcomingRow, type ShowGuide, type UpcomingItem } from './upcoming';

const HOUR = 3600 * 1000;
const utc = (y: number, m: number, d: number, h = 0, min = 0) => Date.UTC(y, m - 1, d, h, min);
/** A date as an addon sends it: a calendar day, read as that day on this PC. */
const day = (offset: number, from = new Date(2026, 10, 30)) => {
  const x = new Date(from.getFullYear(), from.getMonth(), from.getDate() + offset);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};
// Monday 30 November 2026, 20:00 on this PC.
const NOW = new Date(2026, 10, 30, 20).getTime();
const ep = (season: number, episode: number, released?: string, extra: Partial<EpisodeRef> = {}): EpisodeRef => ({ id: `x:${season}:${episode}`, season, episode, released, ...extra });
const show = (id: string, episodes: EpisodeRef[], extra: Partial<ShowGuide> = {}): ShowGuide => ({ id, name: id.toUpperCase(), episodes, ...extra });

describe('how many days ahead something is', () => {
  const pacific = fixedZone(-8 * 60);
  const auckland = fixedZone(13 * 60);

  it('goes by the calendar, not by hours: a minute past midnight is tomorrow', () => {
    // 23:59 in Los Angeles on the 30th.
    const now = utc(2026, 12, 1, 7, 59);
    expect(daysAhead(utc(2026, 12, 1, 8, 1), now, pacific)).toBe(1);
    expect(daysAhead(utc(2026, 12, 1, 7, 0), now, pacific)).toBe(0);
    expect(daysAhead(utc(2026, 12, 2, 7, 59), now, pacific)).toBe(1);
    expect(daysAhead(utc(2026, 12, 2, 8, 0), now, pacific)).toBe(2);
    // Two minutes apart, a day apart.
    expect(daysAhead(now + 2 * 60000, now, pacific) - daysAhead(now, now, pacific)).toBe(1);
  });

  it('gives the same moment a different day in different places', () => {
    // 02:00 UTC on 1 December: still the 30th in Los Angeles, already the afternoon of the 1st in Auckland.
    const now = utc(2026, 12, 1, 2);
    const airs = utc(2026, 12, 1, 9);
    expect(daysAhead(airs, now, pacific)).toBe(1);
    expect(daysAhead(airs, now, auckland)).toBe(0);
    expect(dayWord(airs, now, pacific, 'en-GB')).toBe('Tomorrow');
    expect(dayWord(airs, now, auckland, 'en-GB')).toBe('Today');
  });

  it('counts a day as one day when the clocks change', () => {
    // On this PC, across the last Sunday of March and of October (and the US dates), whatever its zone.
    for (const [m, d] of [[2, 8], [2, 29], [9, 25], [10, 1]]) {
      const noon = new Date(2026, m, d, 12).getTime();
      expect(daysAhead(new Date(2026, m, d + 1, 0, 30).getTime(), noon)).toBe(1);
      expect(daysAhead(new Date(2026, m, d + 1, 23, 30).getTime(), noon)).toBe(1);
      expect(daysAhead(new Date(2026, m, d - 1, 23, 30).getTime(), noon)).toBe(-1);
    }
  });

  it('counts back as well as ahead', () => {
    expect(daysAhead(NOW - DAY, NOW)).toBe(-1);
    expect(daysAhead(NOW, NOW)).toBe(0);
  });
});

describe('the day in words', () => {
  const zone = fixedZone(0);
  // Monday 30 November 2026, 22:30 UTC.
  const now = utc(2026, 11, 30, 22, 30);
  const word = (at: number) => dayWord(at, now, zone, 'en-GB');

  it('says Today and Tomorrow by the calendar day', () => {
    expect(word(utc(2026, 11, 30, 0, 0))).toBe('Today');
    expect(word(utc(2026, 11, 30, 23, 59))).toBe('Today');
    expect(word(utc(2026, 12, 1, 0, 0))).toBe('Tomorrow');
    expect(word(utc(2026, 12, 1, 23, 59))).toBe('Tomorrow');
    expect(word(utc(2026, 11, 29, 12))).toBe('Yesterday');
  });

  it('names the day for the rest of the coming week', () => {
    expect(word(utc(2026, 12, 2, 3))).toBe('Wednesday');
    expect(word(utc(2026, 12, 3, 20))).toBe('Thursday');
    expect(word(utc(2026, 12, 6, 20))).toBe('Sunday');
  });

  it('gives a date from a week on, so "Monday" is never next week\'s', () => {
    expect(word(utc(2026, 12, 7, 20))).toBe('7 December');
    expect(word(utc(2026, 12, 25, 9))).toBe('25 December');
    // Another year says so.
    expect(word(utc(2027, 1, 4, 9))).toBe('4 January 2027');
    // Longer ago than yesterday is a date too.
    expect(word(utc(2026, 11, 20, 9))).toBe('20 November');
  });

  it('names the day of the place, not of UTC', () => {
    const tokyo = fixedZone(9 * 60);
    // 20:00 UTC on Wednesday 2 December is 05:00 on Thursday in Tokyo; now is Tuesday morning there.
    expect(dayWord(utc(2026, 12, 2, 20), now, tokyo, 'en-GB')).toBe('Thursday');
    expect(dayWord(utc(2026, 12, 2, 20), now, zone, 'en-GB')).toBe('Wednesday');
  });
});

describe('the days looked at', () => {
  const zone = fixedZone(0);
  const now = utc(2026, 11, 30, 22);

  it('are today and the days after it: a week is seven days, today included', () => {
    expect(inDays(utc(2026, 11, 30, 1), now, 7, zone)).toBe(true);
    expect(inDays(utc(2026, 12, 6, 23, 59), now, 7, zone)).toBe(true);
    expect(inDays(utc(2026, 12, 7, 0, 0), now, 7, zone)).toBe(false);
    expect(inDays(utc(2026, 12, 13, 12), now, 14, zone)).toBe(true);
    expect(inDays(utc(2026, 12, 14, 12), now, 14, zone)).toBe(false);
    expect(inDays(utc(2026, 12, 29, 12), now, 30, zone)).toBe(true);
    expect(inDays(utc(2026, 12, 30, 12), now, 30, zone)).toBe(false);
  });

  it('never look back, and with no limit look as far ahead as there is', () => {
    expect(inDays(utc(2026, 11, 29, 23), now, 7, zone)).toBe(false);
    expect(inDays(utc(2026, 11, 29, 23), now, 0, zone)).toBe(false);
    expect(inDays(utc(2027, 9, 1), now, 0, zone)).toBe(true);
  });
});

describe('the shows that are followed', () => {
  const watched = (metaId: string, at: number, type: 'series' | 'movie' = 'series') => ({ metaId, type, at });

  it('are the ones with something watched or started, and the ones on the watchlist, most recent first', () => {
    const shows = followedShows({
      watched: { a: watched('tt1', 100), b: watched('tt1', 300), film: watched('tt9', 999, 'movie') },
      progress: { c: { metaId: 'tt2', type: 'series', updatedAt: 500 } },
      library: { d: { metaId: 'tt3', type: 'series', addedAt: 200 }, e: { metaId: 'tt1', type: 'series', addedAt: 50 }, f: { metaId: 'tt8', type: 'movie', addedAt: 900 } },
    });
    expect(shows).toEqual([
      { id: 'tt2', watching: true, listed: false, at: 500 },
      { id: 'tt1', watching: true, listed: true, at: 300 },
      { id: 'tt3', watching: false, listed: true, at: 200 },
    ]);
  });

  it('leave out a show that was dropped, however recently it was watched', () => {
    const shows = followedShows({ watched: { a: watched('tt1', 900), b: watched('tt2', 100) }, progress: {}, library: { c: { metaId: 'tt1', type: 'series', addedAt: 950 } }, dropped: { tt1: { metaId: 'tt1' } } });
    expect(shows.map((s) => s.id)).toEqual(['tt2']);
  });

  it('stop at the most that is asked about', () => {
    const many = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`k${i}`, watched(`tt${i}`, i)]));
    const shows = followedShows({ watched: many, progress: {}, library: {} });
    expect(shows).toHaveLength(60);
    expect(shows[0].id).toBe('tt79');
  });
});

describe('what is about to air', () => {
  const opts = { now: NOW, days: 14 };

  it('is one card per show: its next episode that has not aired, soonest first', () => {
    const items = upcomingEpisodes(
      [
        show('later', [ep(1, 1, day(-30)), ep(1, 2, day(5), { title: 'Five', thumbnail: 'still.jpg' }), ep(1, 3, day(12))], { background: 'bg.jpg' }),
        show('sooner', [ep(3, 7, day(-7)), ep(3, 8, day(1))]),
        show('finished', [ep(1, 1, day(-400)), ep(1, 2, day(-393))]),
        show('undated', [ep(1, 1), ep(1, 2, 'TBA')]),
      ],
      opts,
    );
    expect(items.map((i) => [i.metaId, episodeCode(i)])).toEqual([
      ['sooner', 'S3 E8'],
      ['later', 'S1 E2'],
    ]);
    expect(items[1]).toMatchObject({ kind: 'episode', type: 'series', name: 'LATER', episodeTitle: 'Five', still: 'still.jpg', background: 'bg.jpg', hasClock: false });
    expect(dayWord(items[0].at, NOW)).toBe('Tomorrow');
  });

  it('keeps today\'s episode until the day is over, also once its hour has passed', () => {
    const aired = new Date(NOW - 3 * HOUR).toISOString();
    const items = upcomingEpisodes([show('a', [ep(2, 4, day(0))]), show('b', [ep(1, 9, aired)])], opts);
    expect(items.map((i) => i.metaId).sort()).toEqual(['a', 'b']);
    expect(items.every((i) => dayWord(i.at, NOW) === 'Today')).toBe(true);
    expect(items.find((i) => i.metaId === 'b')!.hasClock).toBe(true);
    // Yesterday's is not upcoming.
    expect(upcomingEpisodes([show('c', [ep(1, 1, day(-1))])], opts)).toEqual([]);
  });

  it('passes over an episode already watched (an early release), for the one after it', () => {
    const watched = (id: string, s: number, e: number) => id === 'a' && s === 1 && e === 2;
    const items = upcomingEpisodes([show('a', [ep(1, 2, day(0)), ep(1, 3, day(7))])], { ...opts, watched });
    expect(items.map(episodeCode)).toEqual(['S1 E3']);
  });

  it('only looks as far ahead as it is set to', () => {
    const shows = [show('week', [ep(1, 1, day(6))]), show('fortnight', [ep(1, 1, day(13))]), show('month', [ep(1, 1, day(29))]), show('far', [ep(1, 1, day(200))])];
    const ids = (days: number) => upcomingEpisodes(shows, { now: NOW, days }).map((i) => i.metaId);
    expect(ids(7)).toEqual(['week']);
    expect(ids(14)).toEqual(['week', 'fortnight']);
    expect(ids(30)).toEqual(['week', 'fortnight', 'month']);
    expect(ids(0)).toEqual(['week', 'fortnight', 'month', 'far']);
    // The day after the last one looked at is out.
    expect(upcomingEpisodes([show('edge', [ep(1, 1, day(7))])], { now: NOW, days: 7 })).toEqual([]);
  });

  it('does not list a show whose next episode is beyond the days looked at', () => {
    // A show back in three weeks is not "this week".
    expect(upcomingEpisodes([show('a', [ep(2, 1, day(21)), ep(2, 2, day(28))])], { now: NOW, days: 7 })).toEqual([]);
  });

  it('tells a season released in one day on one card', () => {
    const items = upcomingEpisodes([show('drop', [ep(1, 8, day(-300)), ...Array.from({ length: 8 }, (_, i) => ep(2, i + 1, day(3), { title: `Part ${i + 1}` }))])], opts);
    expect(items).toHaveLength(1);
    expect(episodeCode(items[0])).toBe('S2 E1–8');
    // No one title stands for eight episodes.
    expect(items[0].episodeTitle).toBeUndefined();
    // Two a week is not a run: the second is another day.
    expect(episodeCode(upcomingEpisodes([show('weekly', [ep(1, 1, day(2)), ep(1, 2, day(9))])], opts)[0])).toBe('S1 E1');
  });

  it('marks a show that is only on the watchlist, so it is told from one being watched', () => {
    const items = upcomingEpisodes([show('new', [ep(1, 1, day(4))], { listedOnly: true }), show('mine', [ep(4, 2, day(2))])], opts);
    expect(items.map((i) => [i.metaId, !!i.listedOnly])).toEqual([
      ['mine', false],
      ['new', true],
    ]);
  });

  it('gives every card a key of its own', () => {
    const items = upcomingRow(upcomingEpisodes([show('a', [ep(1, 1, day(1))]), show('b', [ep(1, 1, day(1))])], opts), upcomingFilms([{ metaId: 'a', name: 'A', day: day(1) }], opts));
    expect(new Set(items.map((i) => i.key)).size).toBe(3);
  });
});

describe('films from the watchlist', () => {
  const dates = (results: { iso_3166_1: string; release_dates: { type: number; release_date?: string }[] }[], release_date = '2026-12-18') => ({ release_date, release_dates: { results } });
  const film = dates([
    { iso_3166_1: 'US', release_dates: [{ type: 1, release_date: '2026-12-01T00:00:00.000Z' }, { type: 3, release_date: '2026-12-18T00:00:00.000Z' }, { type: 4, release_date: '2027-02-02T00:00:00.000Z' }, { type: 5, release_date: '2027-03-09T00:00:00.000Z' }] },
    { iso_3166_1: 'GB', release_dates: [{ type: 3, release_date: '2026-12-26T00:00:00.000Z' }] },
  ]);

  it('count from the cinema or from the release at home, as chosen', () => {
    expect(filmReleaseDay(film, 'cinema', 'US')).toBe('2026-12-18');
    expect(filmReleaseDay(film, 'digital', 'US')).toBe('2027-02-02');
    // The country's own cinema date; its home release falls back on the American one.
    expect(filmReleaseDay(film, 'cinema', 'GB')).toBe('2026-12-26');
    expect(filmReleaseDay(film, 'digital', 'GB')).toBe('2027-02-02');
  });

  it('take the film\'s main date for the cinema when the country has none, and a limited run when that is all there is', () => {
    expect(filmReleaseDay(film, 'cinema', 'FR')).toBe('2026-12-18');
    expect(filmReleaseDay(dates([{ iso_3166_1: 'US', release_dates: [{ type: 2, release_date: '2026-11-20T00:00:00.000Z' }] }], ''), 'cinema', 'US')).toBe('2026-11-20');
  });

  it('have no day at home until one is announced: nothing is guessed from the cinema date', () => {
    const cinemaOnly = dates([{ iso_3166_1: 'US', release_dates: [{ type: 3, release_date: '2026-12-18T00:00:00.000Z' }] }]);
    expect(filmReleaseDay(cinemaOnly, 'digital', 'US')).toBeNull();
    expect(filmReleaseDay(null, 'cinema')).toBeNull();
    expect(filmReleaseDay({}, 'cinema')).toBeNull();
  });

  it('are listed when they come out in the days looked at', () => {
    const films = [
      { metaId: 'tt1', name: 'Soon', day: day(3), poster: 'p.jpg' },
      { metaId: 'tt2', name: 'Out already', day: day(-10) },
      { metaId: 'tt3', name: 'Next year', day: day(90) },
      { metaId: 'tt4', name: 'No date', day: null },
    ];
    const items = upcomingFilms(films, { now: NOW, days: 14 });
    expect(items).toEqual([expect.objectContaining({ key: 'film:tt1', kind: 'film', type: 'movie', name: 'Soon', poster: 'p.jpg', hasClock: false })]);
    expect(episodeCode(items[0])).toBe('');
    expect(upcomingFilms(films, { now: NOW, days: 0 }).map((i) => i.metaId)).toEqual(['tt1', 'tt3']);
  });

  it('share one row with the episodes, soonest first, up to its length', () => {
    const episodes = upcomingEpisodes([show('a', [ep(1, 1, day(5))]), show('b', [ep(1, 1, day(1))])], { now: NOW, days: 14 });
    const films = upcomingFilms([{ metaId: 'tt1', name: 'Film', day: day(3) }], { now: NOW, days: 14 });
    expect(upcomingRow(episodes, films).map((i) => i.metaId)).toEqual(['b', 'tt1', 'a']);
    expect(upcomingRow(episodes, films, 2)).toHaveLength(2);
  });
});

describe('telling the person an episode has aired', () => {
  const airing = (id: string, at: number, listedOnly = false) => upcomingEpisodes([show(id, [ep(1, 1, new Date(at).toISOString())], { listedOnly })], { now: at - HOUR, days: 14 })[0];

  it('happens once the episode airs, once, and only for shows being watched', () => {
    const now = NOW;
    const items = [airing('aired', now - 10 * 60000), airing('later', now + 2 * HOUR), airing('watchlist', now - 10 * 60000, true)];
    const due = dueAlerts(items, { now, since: now - HOUR, told: new Set() });
    expect(due.map((i) => i.metaId)).toEqual(['aired']);
    // Told already: not again.
    expect(dueAlerts(items, { now, since: now - HOUR, told: new Set(due.map((i) => i.key)) })).toEqual([]);
  });

  it('does not bring up what aired before ROVE started looking', () => {
    const now = NOW;
    expect(dueAlerts([airing('old', now - 5 * HOUR)], { now, since: now - HOUR, told: new Set() })).toEqual([]);
  });

  it('never tells about a film', () => {
    const films = upcomingFilms([{ metaId: 'tt1', name: 'Film', day: day(0) }], { now: NOW, days: 14 });
    expect(dueAlerts(films, { now: NOW, since: NOW - DAY, told: new Set() })).toEqual([]);
  });
});

describe('what a notification says, and where a click on it leads', () => {
  const item = (extra: Partial<UpcomingItem>): UpcomingItem => ({ key: 'ep:tt1:2:5', kind: 'episode', metaId: 'tt1', type: 'series', name: 'Severance', at: NOW, hasClock: true, season: 2, episode: 5, ...extra });

  it('names the show, the episode, and whether it has aired or airs today', () => {
    expect(episodeAlert(item({ episodeTitle: 'Trojan Horse' }))).toEqual({ title: 'Severance', text: 'S2 E5 · Trojan Horse has aired', about: 'series:tt1:2' });
    // Known only by its day: at the start of that day it has not aired yet.
    expect(episodeAlert(item({ hasClock: false })).text).toBe('S2 E5 airs today');
    expect(episodeAlert(item({ through: 8, hasClock: false })).text).toBe('S2 E5–8 airs today');
  });

  it('finds the show again from what the click hands back, whatever kind of id it has', () => {
    expect(alertTarget(episodeAlert(item({})).about)).toEqual({ type: 'series', id: 'tt1', season: 2 });
    expect(alertTarget(episodeAlert(item({ metaId: 'tmdb:1396', season: 12 })).about)).toEqual({ type: 'series', id: 'tmdb:1396', season: 12 });
    expect(alertTarget('series:tt1:')).toEqual({ type: 'series', id: 'tt1', season: undefined });
  });

  it('opens nothing for text that is not one of its own', () => {
    for (const bad of [null, undefined, 7, '', 'movie:tt1:1', 'series:', 'series::2', 'series:tt1', 'series:tt1/../x:1', 'series:<script>:1', `series:${'a'.repeat(300)}:1`]) expect(alertTarget(bad), String(bad)).toBeNull();
  });
});
