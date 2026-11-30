// Shuffle: a random aired episode of a show, none of them twice until every one has had its
// turn. Which ones have been played this round is remembered per show and per profile (the
// `shuffle` document), so the round carries on after ROVE is closed.

import { docs } from '../../lib/native';
import { profileDoc } from '../../state/profiles';

/**
 * The next draw. `pool` is every episode that may be played (as `season:episode`), `used` the
 * ones this round has played. One of the others is picked; when none is left the round starts
 * again, without playing the last one twice in a row. Returns the pick and the round as it now
 * stands (episodes that are no longer in the pool dropped from it).
 */
export function drawShuffle(pool: readonly string[], used: readonly string[], random: () => number = Math.random): { pick: string | null; used: string[] } {
  if (!pool.length) return { pick: null, used: [] };
  const inPool = new Set(pool);
  let round = used.filter((k, i) => inPool.has(k) && used.indexOf(k) === i);
  let left = pool.filter((k) => !round.includes(k));
  if (!left.length) {
    const last = round[round.length - 1];
    left = pool.length > 1 ? pool.filter((k) => k !== last) : [...pool];
    round = [];
  }
  const pick = left[Math.min(left.length - 1, Math.floor(random() * left.length))];
  return { pick, used: [...round, pick] };
}

interface ShuffleDoc {
  version: 1;
  shows: Record<string, { used: string[]; at: number }>;
}

/** Rounds are kept for this many shows; the ones shuffled longest ago go first. */
const KEPT_SHOWS = 40;

let loaded: { name: string; doc: ShuffleDoc } | null = null;

async function read(): Promise<{ name: string; doc: ShuffleDoc }> {
  const name = profileDoc('shuffle');
  if (loaded?.name === name) return loaded;
  const stored = await docs.read<ShuffleDoc>(name).catch(() => null);
  return (loaded = { name, doc: { version: 1, shows: stored?.shows && typeof stored.shows === 'object' ? stored.shows : {} } });
}

/** Forgets every show's round (Settings → Data): each show's shuffle starts afresh. */
export async function clearShuffle(): Promise<void> {
  const name = profileDoc('shuffle');
  loaded = { name, doc: { version: 1, shows: {} } };
  await docs.write(name, loaded.doc);
}

/** Draws the next episode of a show's shuffle and remembers it. Null when the pool is empty. */
export async function nextShuffled(showId: string, pool: readonly string[], random?: () => number): Promise<string | null> {
  const { name, doc } = await read();
  const drawn = drawShuffle(pool, doc.shows[showId]?.used ?? [], random);
  if (!drawn.pick) return null;
  doc.shows[showId] = { used: drawn.used, at: Date.now() };
  const shows = Object.entries(doc.shows).sort((a, b) => b[1].at - a[1].at).slice(0, KEPT_SHOWS);
  doc.shows = Object.fromEntries(shows);
  void docs.write(name, doc).catch((e) => console.error('shuffle: not saved', e));
  return drawn.pick;
}
