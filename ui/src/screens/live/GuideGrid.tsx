// The guide as a grid: channels down the left, time across. Both ways are drawn only where the
// window is: the rows in view, and in each row the programmes that overlap the hours in view.
// The channel column and the hour line stay put while the rest scrolls beneath them.

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Star } from 'lucide-react';
import { programmesOf, useGuideVersion, wantProgrammes } from '../../live/guide';
import { channelKey, type Channel, type Programme } from '../../live/types';
import { ChannelLogo, clock, dayName } from './parts';

const ROW_H = 64;
const HEAD_H = 38;
const CH_W = 228;
/** Pixels to a minute: an hour is 300 wide. */
const PPM = 5;
/** The picture across is redrawn each time the window has moved this far. */
const STEP = 300;
/** How far past the window's edges programmes are drawn, so a scroll does not show bare rows. */
const SPARE = 900;

interface Props {
  channels: Channel[];
  nameOf: (c: Channel) => string;
  playingKey?: string;
  favorites: Set<string>;
  dimmed?: Set<string>;
  now: number;
  active: boolean;
  /** The first and last moments the grid covers (Unix seconds, on half hours). */
  from: number;
  to: number;
  /** Goes up each time "Now" is pressed. */
  jump: number;
  onPlay: (c: Channel) => void;
  onMenu: (e: React.MouseEvent, c: Channel) => void;
  onStar: (c: Channel) => void;
  onProgramme: (c: Channel, p: Programme) => void;
}

interface RowProps {
  channel: Channel;
  name: string;
  top: number;
  width: number;
  playing: boolean;
  starred: boolean;
  dim: boolean;
  list: Programme[] | undefined;
  from: number;
  to: number;
  /** The stretch of time to draw, in Unix seconds. */
  viewFrom: number;
  viewTo: number;
  now: number;
  onPlay: (c: Channel) => void;
  onMenu: (e: React.MouseEvent, c: Channel) => void;
  onStar: (c: Channel) => void;
  onProgramme: (c: Channel, p: Programme) => void;
}

const x = (sec: number, from: number) => ((sec - from) / 60) * PPM;

const GuideRow = memo(function GuideRow({ channel, name, top, width, playing, starred, dim, list, from, to, viewFrom, viewTo, now, onPlay, onMenu, onStar, onProgramme }: RowProps) {
  const cells: React.ReactNode[] = [];
  if (list && list.length) {
    // The list is in order: start at the first programme that reaches into view.
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid].stop <= viewFrom) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < list.length; i++) {
      const p = list[i];
      if (p.start >= viewTo) break;
      const start = Math.max(p.start, from);
      const stop = Math.min(p.stop, to);
      if (stop <= start) continue;
      const w = x(stop, from) - x(start, from) - 3;
      const state = p.stop <= now ? ' is-past' : p.start <= now ? ' is-now' : '';
      cells.push(
        <button key={p.start} type="button" className={`guide__cell${state}`} style={{ left: CH_W + x(start, from) + 2, width: Math.max(2, w) }} title={`${p.title} · ${clock(p.start)} – ${clock(p.stop)}`} onClick={() => onProgramme(channel, p)}>
          {w > 34 && (
            <span className="guide__cell-text">
              <span className="guide__cell-title">{p.title}</span>
              {w > 90 && <span className="guide__cell-time">{clock(p.start)}</span>}
            </span>
          )}
        </button>,
      );
    }
  }
  if (!cells.length && list)
    cells.push(
      <div key="none" className="guide__none" style={{ left: CH_W + x(viewFrom, from) + 2, width: x(viewTo, from) - x(viewFrom, from) - 4 }}>
        <span>No guide for these hours</span>
      </div>,
    );
  return (
    <div className="guide__row" style={{ transform: `translateY(${top}px)`, width }} onContextMenu={(e) => onMenu(e, channel)}>
      <div className={`guide__channel${playing ? ' is-playing' : ''}${dim ? ' is-dim' : ''}`} role="button" tabIndex={0} aria-label={`Watch ${name}`} onClick={() => onPlay(channel)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onPlay(channel))}>
        <ChannelLogo channel={channel} />
        <span className="guide__chname">{name}</span>
        <button
          type="button"
          className={`chstar${starred ? ' is-on' : ''}`}
          aria-label={starred ? `Remove ${name} from favourites` : `Add ${name} to favourites`}
          aria-pressed={starred}
          onClick={(e) => {
            e.stopPropagation();
            onStar(channel);
          }}
        >
          <Star size={16} fill={starred ? 'currentColor' : 'none'} />
        </button>
      </div>
      {cells}
      {/* In the row, so that it passes under the channel column like the programmes do. */}
      {now > viewFrom && now < viewTo && now >= from && now <= to && <span className="guide__now" style={{ left: CH_W + x(now, from) }} aria-hidden />}
    </div>
  );
});

export function GuideGrid({ channels, nameOf, playingKey, favorites, dimmed, now, active, from, to, jump, onPlay, onMenu, onStar, onProgramme }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  useGuideVersion((s) => s.v);
  const [view, setView] = useState({ step: 0, width: 1200 });
  const timeline = x(to, from);
  const width = CH_W + timeline;

  const virtual = useVirtualizer({
    count: channels.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_H,
    overscan: 6,
    paddingStart: HEAD_H,
  });
  const items = virtual.getVirtualItems();
  const first = items[0]?.index ?? 0;
  const last = items[items.length - 1]?.index ?? -1;

  useEffect(() => {
    if (!active || last < first) return;
    wantProgrammes(channels.slice(first, last + 1));
  }, [active, first, last, channels, now]);

  // Follows the scroll across, in steps, and the width of the window.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const read = () => {
      const step = Math.floor(el.scrollLeft / STEP);
      const w = el.clientWidth;
      setView((v) => (v.step === step && v.width === w ? v : { step, width: w }));
    };
    read();
    el.addEventListener('scroll', read, { passive: true });
    const resize = new ResizeObserver(read);
    resize.observe(el);
    return () => {
      el.removeEventListener('scroll', read);
      resize.disconnect();
    };
  }, []);

  // Opens on now, with a little of what came before in view; "Now" comes back to it.
  const toNow = (smooth: boolean) => scroller.current?.scrollTo({ left: Math.max(0, x(Math.min(Math.max(now, from), to), from) - 150), behavior: smooth ? 'smooth' : 'auto' });
  const placed = useRef(false);
  useLayoutEffect(() => {
    if (placed.current || !active) return;
    placed.current = true;
    toNow(false);
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
  const jumped = useRef(jump);
  useEffect(() => {
    if (jumped.current === jump) return;
    jumped.current = jump;
    toNow(true);
  }, [jump]); // eslint-disable-line react-hooks/exhaustive-deps

  // Another list starts at its top (and stays at the hour it was showing).
  const shown = useRef(channels);
  useEffect(() => {
    if (shown.current === channels) return;
    const same = shown.current.length === channels.length && shown.current[0] === channels[0];
    shown.current = channels;
    if (!same) scroller.current?.scrollTo({ top: 0 });
  }, [channels]);

  const viewFrom = from + ((view.step * STEP - SPARE) / PPM) * 60;
  const viewTo = from + ((view.step * STEP + view.width + STEP + SPARE) / PPM) * 60;

  const ticks = useMemo(() => {
    const out: { at: number; label: string; day: boolean }[] = [];
    const firstTick = Math.max(from, Math.floor(viewFrom / 1800) * 1800);
    for (let t = firstTick; t < Math.min(to, viewTo); t += 1800) {
      const d = new Date(t * 1000);
      const midnight = d.getHours() === 0 && d.getMinutes() === 0;
      out.push({ at: t, label: midnight ? `${dayName(t, now)} ${clock(t)}` : clock(t), day: midnight });
    }
    return out;
    // `now` only names the days, which change at midnight.
  }, [from, to, viewFrom, viewTo, Math.floor(now / 3600)]); // eslint-disable-line react-hooks/exhaustive-deps

  const nowX = now >= from && now <= to ? CH_W + x(now, from) : -1;

  return (
    <div ref={scroller} className="guide" role="grid" aria-label="TV guide" aria-rowcount={channels.length}>
      <div className="guide__canvas" style={{ width, height: virtual.getTotalSize() }}>
        <div className="guide__head" style={{ width }}>
          <div className="guide__corner">{dayName(from + ((view.step * STEP) / PPM) * 60 + 600, now)}</div>
          {ticks.map((t) => (
            <div key={t.at} className={`guide__tick${t.day ? ' guide__tick--day' : ''}`} style={{ left: CH_W + x(t.at, from), width: 30 * PPM }}>
              {t.label}
            </div>
          ))}
          {nowX >= 0 && <span className="guide__nowdot" style={{ left: nowX }} aria-hidden />}
        </div>
        {items.map((item) => {
          const c = channels[item.index];
          if (!c) return null;
          const key = channelKey(c);
          return (
            <GuideRow
              key={key}
              channel={c}
              name={nameOf(c)}
              top={item.start}
              width={width}
              playing={key === playingKey}
              starred={favorites.has(key)}
              dim={!!dimmed?.has(key)}
              list={programmesOf(key)}
              from={from}
              to={to}
              viewFrom={viewFrom}
              viewTo={viewTo}
              now={now}
              onPlay={onPlay}
              onMenu={onMenu}
              onStar={onStar}
              onProgramme={onProgramme}
            />
          );
        })}
      </div>
    </div>
  );
}
