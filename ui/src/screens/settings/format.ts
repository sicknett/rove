// Small wording helpers shared by the settings pages.

/** `1 addon`, `3 addons`. */
export function count(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * How long ago something happened, for a status line: "just now", "12 min ago", "at 9:14 PM"
 * for earlier today, and the day as well once it was not today ("Mon at 9:14 PM", "3 Mar").
 */
export function ago(ms: number | null, now = Date.now()): string {
  if (!ms) return 'never';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  const then = new Date(ms);
  const time = then.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const today = new Date(now);
  if (then.toDateString() === today.toDateString()) return `at ${time}`;
  if (now - ms < 6 * 86400 * 1000) return `${then.toLocaleDateString(undefined, { weekday: 'short' })} at ${time}`;
  return then.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/** The host of an address, or the address itself when it is not one. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/**
 * How long slower addons are waited for. 0 is the player's own wait (4 seconds), and is what is
 * stored for it, so the default stays the default if that wait is ever tuned.
 */
const WAITS: { value: number; label: string }[] = [
  { value: 2, label: '2 seconds' },
  { value: 0, label: '4 seconds' },
  { value: 8, label: '8 seconds' },
  { value: 15, label: '15 seconds' },
];

/** The stored wait as one of the choices: 4 seconds is the default under its other name. */
export const waitChoice = (stored: number) => (!(stored > 0) || stored === 4 ? 0 : stored);

/** The choices, with a wait saved from elsewhere (a backup) added so the one in effect is always shown. */
export const waitChoices = (chosen: number) => (WAITS.some((w) => w.value === chosen) ? WAITS : [...WAITS, { value: chosen, label: `${chosen} seconds` }].sort((a, b) => (a.value || 4) - (b.value || 4)));
