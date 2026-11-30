import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TmdbKeyword } from '../meta/tmdb';
import { creditsScene, forgetCreditsScenes, sceneAlertAt, sceneAlertDue, sceneFromKeywords, sceneLine, STINGER_KEYWORDS } from './credits';
import type { Segment } from './skips';

// Keywords as TMDB sends them for a film (ids as confirmed against TMDB; see the note in credits.ts).
const DURING: TmdbKeyword = { id: STINGER_KEYWORDS.during.id, name: 'duringcreditsstinger' };
const AFTER: TmdbKeyword = { id: STINGER_KEYWORDS.after.id, name: 'aftercreditsstinger' };
const OTHERS: TmdbKeyword[] = [
  { id: 9715, name: 'superhero' },
  { id: 180547, name: 'marvel cinematic universe (mcu)' },
  { id: 818, name: 'based on novel or book' },
];

describe('reading a film’s keywords', () => {
  it('finds a scene during the credits, after them, or both', () => {
    expect(sceneFromKeywords([...OTHERS, AFTER])).toEqual({ during: false, after: true });
    expect(sceneFromKeywords([DURING, ...OTHERS])).toEqual({ during: true, after: false });
    expect(sceneFromKeywords([DURING, AFTER])).toEqual({ during: true, after: true });
  });

  it('matches by name or by number, so either changing does not lose the scene', () => {
    expect(sceneFromKeywords([{ id: 1, name: 'AfterCreditsStinger ' }])).toEqual({ during: false, after: true });
    expect(sceneFromKeywords([{ id: STINGER_KEYWORDS.during.id, name: 'renamed' }])).toEqual({ during: true, after: false });
  });

  it('says nothing for a film without either keyword, or with no keywords at all', () => {
    expect(sceneFromKeywords(OTHERS)).toBeNull();
    expect(sceneFromKeywords([])).toBeNull();
    expect(sceneFromKeywords(null)).toBeNull();
    // Keywords that only sound alike.
    expect(sceneFromKeywords([{ id: 2, name: 'credits' }, { id: 3, name: 'stinger missile' }])).toBeNull();
  });

  it('words the alert for what there is', () => {
    expect(sceneLine({ during: false, after: true })).toBe('Stay for a scene after the credits');
    expect(sceneLine({ during: true, after: false })).toBe('Stay for a scene during the credits');
    expect(sceneLine({ during: true, after: true })).toBe('Stay for scenes during and after the credits');
  });
});

describe('when the alert is given', () => {
  const credits = (start: number): Segment => ({ kind: 'credits', start, end: null, source: 'chapters' });

  it('is given as the credits start when they are marked', () => {
    expect(sceneAlertAt([credits(7000)], 7600)).toBe(7000);
    // A "credits" marker in the first part of the film is the opening titles, not the ending.
    expect(sceneAlertAt([credits(120)], 7600)).toBe(7300);
  });

  it('is given five minutes before the end when they are not, sooner in a short film', () => {
    expect(sceneAlertAt([], 7600)).toBe(7300);
    expect(sceneAlertAt([], 2400)).toBe(2400 - 192);
  });

  it('is due from then on, but not once the film is all but over', () => {
    expect(sceneAlertDue(6999, 7600, 7000)).toBe(false);
    expect(sceneAlertDue(7000, 7600, 7000)).toBe(true);
    expect(sceneAlertDue(7400, 7600, 7000)).toBe(true);
    expect(sceneAlertDue(7597, 7600, 7000)).toBe(false);
    // No length yet: the position reads 0 and means nothing.
    expect(sceneAlertDue(0, 0, -300)).toBe(false);
  });
});

describe('asking TMDB once per film', () => {
  beforeEach(forgetCreditsScenes);

  it('asks once, shares a request in flight and remembers the answer, also "no scene"', async () => {
    const fetch = vi.fn(async (id: number) => (id === 1 ? [AFTER] : OTHERS));
    const [a, b] = await Promise.all([creditsScene(1, fetch), creditsScene(1, fetch)]);
    expect(a).toEqual({ known: true, scene: { during: false, after: true } });
    expect(b).toEqual(a);
    expect(await creditsScene(1, fetch)).toEqual(a);
    expect(await creditsScene(2, fetch)).toEqual({ known: true, scene: null });
    expect(await creditsScene(2, fetch)).toEqual({ known: true, scene: null });
    expect(fetch.mock.calls.map((c) => c[0])).toEqual([1, 2]);
  });

  it('does not remember a failure, or an answer TMDB could not give, and says it does not know', async () => {
    const failing = vi.fn(async () => {
      throw new Error('offline');
    });
    expect(await creditsScene(3, failing)).toEqual({ known: false, scene: null });
    const unknown = vi.fn(async () => null);
    expect(await creditsScene(3, unknown)).toEqual({ known: false, scene: null });
    const working = vi.fn(async () => [DURING]);
    expect(await creditsScene(3, working)).toEqual({ known: true, scene: { during: true, after: false } });
    expect(failing).toHaveBeenCalledTimes(1);
    expect(unknown).toHaveBeenCalledTimes(1);
    expect(working).toHaveBeenCalledTimes(1);
  });
});
