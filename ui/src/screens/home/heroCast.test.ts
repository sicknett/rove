// Who the banner names under a title's description.

import { describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/native', () => ({
  docs: { read: async () => null, write: async () => undefined, remove: async () => undefined },
  secrets: { read: async () => null, write: async () => undefined, remove: async () => undefined },
  debouncedWriter: () => ({ save: () => undefined, flush: async () => undefined }),
}));

const { HERO_CAST, heroCast, initials } = await import('./heroCast');
type Details = NonNullable<Parameters<typeof heroCast>[0]>;

const cast = (...people: { id: number; name: string; order?: number; profile_path?: string | null }[]): Details => ({ id: 1, credits: { cast: people } });

describe('the cast the banner names', () => {
  it('is the first three in billing order, each with a small portrait', () => {
    const d = cast({ id: 3, name: 'Third', order: 2, profile_path: '/c.jpg' }, { id: 1, name: 'First', order: 0, profile_path: '/a.jpg' }, { id: 4, name: 'Fourth', order: 3, profile_path: '/d.jpg' }, { id: 2, name: 'Second', order: 1, profile_path: '/b.jpg' });
    const got = heroCast(d);
    expect(HERO_CAST).toBe(3);
    expect(got.map((p) => p.name)).toEqual(['First', 'Second', 'Third']);
    // A small size of the portrait, not the original.
    expect(got[0].face).toBe('https://image.tmdb.org/t/p/w185/a.jpg');
  });

  it('still names someone whose portrait TMDB does not have', () => {
    const got = heroCast(cast({ id: 1, name: 'With a face', order: 0, profile_path: '/a.jpg' }, { id: 2, name: 'Without', order: 1, profile_path: null }, { id: 3, name: 'Nor this one', order: 2 }));
    expect(got.map((p) => p.name)).toEqual(['With a face', 'Without', 'Nor this one']);
    expect(got.map((p) => !!p.face)).toEqual([true, false, false]);
    expect(initials('Pedro Pascal')).toBe('PP');
    expect(initials('Zendaya')).toBe('Z');
    expect(initials('  Helena  Bonham Carter ')).toBe('HC');
    expect(initials('')).toBe('');
  });

  it('names nobody twice, passes over an entry with no name, and keeps TMDB’s order where no billing is given', () => {
    const got = heroCast(cast({ id: 1, name: 'Twin', order: 0 }, { id: 1, name: 'Twin', order: 1 }, { id: 2, name: '  ', order: 2 }, { id: 3, name: 'A' }, { id: 4, name: 'B' }, { id: 5, name: 'C' }));
    expect(got.map((p) => p.name)).toEqual(['Twin', 'A', 'B']);
  });

  it('is nobody for a title with no credits, or one not asked about (a slide that is not on show)', () => {
    expect(heroCast(undefined)).toEqual([]);
    expect(heroCast(null)).toEqual([]);
    expect(heroCast({ id: 1 })).toEqual([]);
    expect(heroCast(cast())).toEqual([]);
  });
});
