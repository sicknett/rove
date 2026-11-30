// Small pieces the Live TV screen and the live player share: a channel's logo, clock times, and
// a clock that only ticks while its screen is the one in front.

import { memo, useEffect, useState } from 'react';
import type { Channel } from '../../live/types';

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'long' });
const dateFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

/** `8:30 PM`, from Unix seconds. */
export const clock = (sec: number) => timeFormat.format(sec * 1000);
export const clockRange = (start: number, stop: number) => `${clock(start)} – ${clock(stop)}`;

/** `Today`, `Tomorrow`, `Yesterday`, else the weekday (within a week) or the date. */
export function dayName(sec: number, nowSec: number): string {
  const day = (s: number) => {
    const d = new Date(s * 1000);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  };
  const diff = Math.round((day(sec) - day(nowSec)) / 86400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  return Math.abs(diff) < 7 ? dayFormat.format(sec * 1000) : dateFormat.format(sec * 1000);
}

const shortDayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short' });

/** A time in a list of one channel's programmes: the clock for today, with the short day otherwise (`Mon 9:30 PM`). */
export function listTime(sec: number, nowSec: number): string {
  return dayName(sec, nowSec) === 'Today' ? clock(sec) : `${shortDayFormat.format(sec * 1000)} ${clock(sec)}`;
}

/** `45 min`, `1 h 30 min`. */
export function minutes(sec: number): string {
  const m = Math.max(1, Math.round(sec / 60));
  if (m < 60) return `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
}

/**
 * The time in Unix seconds, renewed every `everyMs` while `running`. A screen that waits in
 * history, or is covered by the player, runs no clock; it is set right the moment it is shown.
 */
export function useNowSec(running: boolean, everyMs = 30_000): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    if (!running) return;
    setNow(Math.floor(Date.now() / 1000));
    const id = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), everyMs);
    return () => window.clearInterval(id);
  }, [running, everyMs]);
  return now;
}

/** Up to three letters to stand in for a logo. */
function initials(name: string): string {
  const words = name.replace(/^[A-Z]{2,3}\s*[:|]\s*/, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (!words.length) return '?';
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  return words.slice(0, 3).map((w) => w[0]).join('').toUpperCase();
}

/** A channel's logo, or its initials when it has none or the picture does not load. Plain: no fade, no effects. */
export const ChannelLogo = memo(function ChannelLogo({ channel, className = 'chlogo' }: { channel: Pick<Channel, 'logo' | 'name'>; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  const src = channel.logo && failed !== channel.logo ? channel.logo : null;
  return (
    <span className={className} aria-hidden>
      {src ? <img src={src} alt="" loading="lazy" decoding="async" draggable={false} referrerPolicy="no-referrer" onError={() => setFailed(src)} /> : <span className="chlogo__none">{initials(channel.name)}</span>}
    </span>
  );
});
