import { beforeEach, describe, expect, it, vi } from 'vitest';

const saved = new Map<string, unknown>();
vi.mock('../../lib/native', () => ({
  docs: {
    read: vi.fn(async (name: string) => saved.get(name) ?? null),
    write: vi.fn(async (name: string, value: unknown) => void saved.set(name, JSON.parse(JSON.stringify(value)))),
    remove: vi.fn(async () => undefined),
  },
  secrets: { read: async () => null, write: async () => undefined, remove: async () => undefined },
  debouncedWriter: () => ({ save: () => undefined, flush: async () => undefined }),
}));

const { drawShuffle, nextShuffled } = await import('./shuffle');

const POOL = ['1:1', '1:2', '1:3', '2:1', '2:2'];

/** A source of "random" numbers that is the same every run. */
function seeded(seed = 7) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

beforeEach(() => saved.clear());

describe('shuffle', () => {
  it('plays every episode once before any comes round again', () => {
    const random = seeded();
    let used: string[] = [];
    const round: string[] = [];
    for (let i = 0; i < POOL.length; i++) {
      const d = drawShuffle(POOL, used, random);
      round.push(d.pick!);
      used = d.used;
    }
    expect([...round].sort()).toEqual([...POOL].sort());
    expect(new Set(round).size).toBe(POOL.length);
    expect(used).toEqual(round);
  });

  it('starts a new round when the pool is used up, without playing the last one twice running', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const random = seeded(seed);
      let used: string[] = [];
      const played: string[] = [];
      for (let i = 0; i < POOL.length * 3; i++) {
        const d = drawShuffle(POOL, used, random);
        played.push(d.pick!);
        used = d.used;
      }
      // Each round of five holds all five.
      for (let r = 0; r < 3; r++) expect(new Set(played.slice(r * 5, r * 5 + 5)).size, `seed ${seed} round ${r}`).toBe(5);
      // Never the same episode back to back, across a round's end either.
      for (let i = 1; i < played.length; i++) expect(played[i], `seed ${seed} draw ${i}`).not.toBe(played[i - 1]);
    }
  });

  it('picks only from what is left, whatever the dice say', () => {
    expect(drawShuffle(POOL, ['1:1', '1:2', '1:3', '2:1'], () => 0)).toEqual({ pick: '2:2', used: ['1:1', '1:2', '1:3', '2:1', '2:2'] });
    expect(drawShuffle(POOL, ['1:1', '1:2', '1:3', '2:1'], () => 0.999999).pick).toBe('2:2');
    // A number at the very top of the range still lands on an episode.
    expect(drawShuffle(POOL, [], () => 1).pick).toBe('2:2');
    expect(drawShuffle(POOL, [], () => 0).pick).toBe('1:1');
  });

  it('follows the pool as it changes: a new episode joins the round, a gone one leaves it', () => {
    // An episode aired since the round began: it is among what is left.
    expect(drawShuffle([...POOL, '2:3'], POOL, () => 0)).toEqual({ pick: '2:3', used: [...POOL, '2:3'] });
    // One the round had played is no longer listed: it is dropped from the round.
    expect(drawShuffle(['1:1', '1:2'], ['9:9', '1:1'], () => 0)).toEqual({ pick: '1:2', used: ['1:1', '1:2'] });
    // A repeat in what was saved counts once.
    expect(drawShuffle(['1:1', '1:2', '1:3'], ['1:1', '1:1'], () => 0).used).toEqual(['1:1', '1:2']);
  });

  it('has nothing to draw from an empty pool, and one thing from a pool of one', () => {
    expect(drawShuffle([], ['1:1'])).toEqual({ pick: null, used: [] });
    expect(drawShuffle(['1:1'], [])).toEqual({ pick: '1:1', used: ['1:1'] });
    expect(drawShuffle(['1:1'], ['1:1'])).toEqual({ pick: '1:1', used: ['1:1'] });
  });

  it('remembers the round for each show between draws, and after ROVE is closed', async () => {
    const random = seeded(3);
    const drawn: string[] = [];
    for (let i = 0; i < POOL.length; i++) drawn.push((await nextShuffled('tt1', POOL, random))!);
    expect(new Set(drawn).size).toBe(POOL.length);
    // Another show has its own round.
    expect(await nextShuffled('tt2', ['1:1'], random)).toBe('1:1');
    const doc = [...saved.values()][0] as { shows: Record<string, { used: string[] }> };
    expect(doc.shows.tt1.used).toEqual(drawn);
    expect(doc.shows.tt2.used).toEqual(['1:1']);
    expect(await nextShuffled('tt3', [])).toBeNull();
  });
});
