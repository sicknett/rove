// What stands under a poster, by the two switches in Settings → Appearance.

import { describe, expect, it } from 'vitest';
import { posterCaption } from './caption';

const both = { showTitles: true, showYear: true };
const card = { name: 'Severance', year: '2022', plays: false };

describe('the caption under a poster', () => {
  it('is the name and the year, as it always was, with both switches on', () => {
    expect(posterCaption({ ...both, ...card })).toEqual({ name: 'Severance', sub: '2022', lines: 2, link: undefined });
    // A year as a range, or a number, as its source sent it.
    expect(posterCaption({ ...both, ...card, year: '2019-2022 (ended)' }).sub).toBe('2019-2022');
    expect(posterCaption({ ...both, ...card, year: 2022 }).sub).toBe('2022');
    // A title with no year has one line.
    expect(posterCaption({ ...both, ...card, year: undefined })).toMatchObject({ name: 'Severance', sub: undefined, lines: 1 });
  });

  it('loses the year with "Release year under posters" off, and keeps the name', () => {
    expect(posterCaption({ showTitles: true, showYear: false, ...card })).toEqual({ name: 'Severance', sub: undefined, lines: 1, link: undefined });
  });

  it('loses the name with "Titles under posters" off, and keeps the year', () => {
    expect(posterCaption({ showTitles: false, showYear: true, ...card })).toEqual({ name: undefined, sub: '2022', lines: 1, link: undefined });
  });

  it('is gone altogether with both off: no empty caption is left under the poster', () => {
    expect(posterCaption({ showTitles: false, showYear: false, ...card })).toEqual({ name: undefined, sub: undefined, lines: 0, link: undefined });
    expect(posterCaption({ showTitles: false, showYear: false, name: undefined, year: undefined, plays: false }).lines).toBe(0);
  });

  it('always shows the line a row gave the card itself: it is what the row is about', () => {
    const reason = { ...card, subtitle: 'For the slow-burn mysteries you finish' };
    expect(posterCaption({ showTitles: false, showYear: false, ...reason })).toMatchObject({ name: undefined, sub: reason.subtitle, lines: 1 });
    // And it takes the year's place when years are shown.
    expect(posterCaption({ ...both, ...reason })).toMatchObject({ name: 'Severance', sub: reason.subtitle, lines: 2 });
  });

  it('on a Continue Watching card keeps a way to the title’s page whatever is switched off', () => {
    const resume = { name: 'Severance', year: undefined, subtitle: 'S2 E5 · Trojan’s Horse', plays: true };
    // The poster plays; the name opens the page.
    expect(posterCaption({ ...both, ...resume })).toEqual({ name: 'Severance', sub: resume.subtitle, lines: 2, link: 'name' });
    // Names off: the episode line stays, and is the link.
    expect(posterCaption({ showTitles: false, showYear: false, ...resume })).toEqual({ name: undefined, sub: resume.subtitle, lines: 1, link: 'sub' });
    // A card a tracker sent with no name yet shows its line once, in the name's place.
    expect(posterCaption({ ...both, ...resume, name: undefined })).toEqual({ name: resume.subtitle, sub: undefined, lines: 1, link: 'name' });
    // A film being resumed has a name and nothing else.
    expect(posterCaption({ showTitles: false, showYear: false, name: 'Pearl', plays: true })).toEqual({ name: undefined, sub: undefined, lines: 0, link: undefined });
  });
});
