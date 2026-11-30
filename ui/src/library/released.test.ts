import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/native', () => ({
  docs: { read: async () => null, write: async () => undefined, remove: async () => undefined },
  secrets: { read: async () => null, write: async () => undefined, remove: async () => undefined },
  debouncedWriter: () => ({ save: () => undefined, flush: async () => undefined }),
}));

const { notOutYet, releasedOnly, releaseTime } = await import('./released');

// Midday on 30 November 2026, on this PC.
const NOW = new Date(2026, 10, 30, 12).getTime();

describe('whether a title is out yet', () => {
  it('goes by its release date when it has one, read as a day here', () => {
    expect(notOutYet({ released: '2026-12-18T00:00:00.000Z' }, NOW)).toBe(true);
    expect(notOutYet({ released: '2026-11-30T00:00:00.000Z' }, NOW)).toBe(false);
    expect(notOutYet({ released: '2019-05-01' }, NOW)).toBe(false);
    // A date is that calendar day here, not midnight UTC: out from the start of the day.
    expect(releaseTime({ released: '2026-12-01' })).toBe(new Date(2026, 11, 1).getTime());
    expect(notOutYet({ released: '2026-12-01' }, new Date(2026, 10, 30, 23, 59).getTime())).toBe(true);
    expect(notOutYet({ released: '2026-12-01' }, new Date(2026, 11, 1, 0, 1).getTime())).toBe(false);
  });

  it('reads the date of a TMDB title, whichever field it came in', () => {
    expect(notOutYet({ date: '2027-03-01' }, NOW)).toBe(true);
    expect(notOutYet({ release_date: '2027-03-01' }, NOW)).toBe(true);
    expect(notOutYet({ first_air_date: '2026-01-10' }, NOW)).toBe(false);
  });

  it('falls back on the year: a coming year is not out, this year and before is', () => {
    expect(notOutYet({ releaseInfo: '2027' }, NOW)).toBe(true);
    expect(notOutYet({ releaseInfo: '2027-' }, NOW)).toBe(true);
    expect(notOutYet({ year: 2028 }, NOW)).toBe(true);
    // Nothing says when in 2026: it is not hidden on a guess.
    expect(notOutYet({ releaseInfo: '2026' }, NOW)).toBe(false);
    expect(notOutYet({ releaseInfo: '2019-2024' }, NOW)).toBe(false);
    // A date wins over a year that disagrees with it.
    expect(notOutYet({ released: '2026-10-01', releaseInfo: '2027' }, NOW)).toBe(false);
  });

  it('counts a title that says nothing as out', () => {
    expect(notOutYet({}, NOW)).toBe(false);
    expect(notOutYet({ releaseInfo: 'TBA', released: 'soon' }, NOW)).toBe(false);
    expect(releaseTime({ releaseInfo: null, year: null })).toBeNull();
  });
});

describe('the one filter Home\'s rows and banner share', () => {
  const titles = [
    { id: 'a', releaseInfo: '2024' },
    { id: 'b', released: '2027-01-01' },
    { id: 'c', date: '2026-12-25' },
    { id: 'd' },
  ];

  it('leaves out what is not out when the switch is on, in the same order', () => {
    expect(releasedOnly(titles, true, NOW).map((t) => t.id)).toEqual(['a', 'd']);
  });

  it('is the list itself when the switch is off, or when nothing is left out', () => {
    expect(releasedOnly(titles, false, NOW)).toBe(titles);
    const out = [titles[0], titles[3]];
    expect(releasedOnly(out, true, NOW)).toBe(out);
    expect(releasedOnly([], true, NOW)).toEqual([]);
  });

  it('lets a title through on the day it comes out', () => {
    const christmas = new Date(2026, 11, 25, 9).getTime();
    expect(releasedOnly(titles, true, christmas).map((t) => t.id)).toEqual(['a', 'c', 'd']);
  });
});
