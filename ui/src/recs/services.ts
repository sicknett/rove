// The streaming services a person says they have (Settings), and what the rows about them need:
// which of them have a row today, and the list they are picked from. All pure.
//
// This is information about where a title can be found. ROVE plays from the person's own addons
// and media servers whatever a row here says, and nothing in these rows suggests otherwise.

/** A service as it is kept in settings: TMDB's watch-provider number, and its name as TMDB listed it. */
export interface Service {
  id: number;
  name: string;
}

/** Services looked at per day. Each costs two requests in "Popular on your services" (films and shows). */
export const SERVICES_PER_DAY = 3;
/** Services that can be chosen. More than a handful and the rows would be about everything. */
export const SERVICES_MAX = 12;

/** A saved list with anything malformed left out, and no service twice. */
export function readServices(v: unknown): Service[] {
  const out: Service[] = [];
  for (const s of Array.isArray(v) ? v : []) {
    const id = (s as Service | null)?.id;
    const name = (s as Service | null)?.name;
    if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0 || typeof name !== 'string' || !name.trim() || out.some((x) => x.id === id)) continue;
    out.push({ id, name: name.trim() });
  }
  return out.slice(0, SERVICES_MAX);
}

/** A number that goes up by one each day (as recipes.ts `dayIndex`). */
const dayIndex = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
};

/**
 * The services that have a say today, in order: with more than a few chosen they take turns, a
 * day each at the front, so every one of them gets its "New on …" row in time. `today` is
 * `YYYY-MM-DD`.
 */
export function servicesToday(services: readonly Service[] | undefined, today: string, count = SERVICES_PER_DAY): Service[] {
  const all = readServices(services);
  if (!all.length) return [];
  const turn = dayIndex(today) % all.length;
  return [...all.slice(turn), ...all.slice(0, turn)].slice(0, count);
}

/** A service as TMDB lists it for a country (meta/tmdb `watchProviders`): the biggest there first. */
interface Listed {
  provider_id: number;
  provider_name: string;
}

/**
 * One list from the services that carry films and the ones that carry shows in a country: each
 * service once, the bigger ones first (a service's place is its better place of the two).
 */
export function mergeServices(...lists: (readonly Listed[] | undefined)[]): Service[] {
  const best = new Map<number, { s: Service; rank: number }>();
  for (const list of lists) {
    (list ?? []).forEach((p, rank) => {
      if (typeof p?.provider_id !== 'number' || !p.provider_name?.trim()) return;
      const had = best.get(p.provider_id);
      if (!had || rank < had.rank) best.set(p.provider_id, { s: { id: p.provider_id, name: p.provider_name.trim() }, rank });
    });
  }
  return [...best.values()].sort((a, b) => a.rank - b.rank || a.s.name.localeCompare(b.s.name)).map((e) => e.s);
}

const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

/**
 * The services matching what was typed: every word of it somewhere in the name, whatever the
 * case or the accents ("disney", "apple tv", "canal"). Nothing typed is the whole list. Names
 * that start with what was typed come before names that merely hold it.
 */
export function matchServices(all: readonly Service[], text: string): Service[] {
  const words = plain(text).split(/\s+/).filter(Boolean);
  if (!words.length) return [...all];
  const found = all.filter((s) => words.every((w) => plain(s.name).includes(w)));
  const starts = (s: Service) => (plain(s.name).startsWith(words[0]) ? 0 : 1);
  return found.map((s, i) => ({ s, i })).sort((a, b) => starts(a.s) - starts(b.s) || a.i - b.i).map((e) => e.s);
}

/** The chosen services with one put in or taken out. Nothing is added past SERVICES_MAX. */
export function toggleService(chosen: readonly Service[], s: Service): Service[] {
  const now = readServices(chosen);
  if (now.some((x) => x.id === s.id)) return now.filter((x) => x.id !== s.id);
  return now.length >= SERVICES_MAX ? now : [...now, { id: s.id, name: s.name }];
}

/** "Netflix", "Netflix and Max", "Netflix, Max and Hulu". */
export function serviceNames(names: string[]): string {
  const unique = [...new Set(names)];
  return unique.length > 1 ? `${unique.slice(0, -1).join(', ')} and ${unique[unique.length - 1]}` : unique[0] ?? '';
}
