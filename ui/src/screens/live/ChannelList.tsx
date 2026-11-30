// A list of channels of any length: only the rows on screen are drawn. Each row shows what is on
// now and next; the programmes are asked for as rows come into view. The same list shows search
// results, where headings and programme rows are mixed in.

import { memo, useEffect, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Star } from 'lucide-react';
import type { SearchHit } from '../../live/engine';
import { nowNext, programmesOf, useGuideVersion, wantProgrammes } from '../../live/guide';
import { channelKey, type Channel, type Programme } from '../../live/types';
import { ChannelLogo, clock, clockRange, dayName } from './parts';

export type ListRow = { kind: 'channel'; channel: Channel } | { kind: 'head'; text: string } | { kind: 'programme'; hit: SearchHit; channel: Channel };

const HEIGHT = { channel: 64, head: 46, programme: 54 } as const;

interface Props {
  rows: ListRow[];
  nameOf: (c: Channel) => string;
  /** The channel that is playing, to mark its row. */
  playingKey?: string;
  favorites: Set<string>;
  /** Hidden channels, shown dimmed (only present while hidden ones are being shown). */
  dimmed?: Set<string>;
  now: number;
  /** The list is on show: only then does it ask for programmes. */
  active: boolean;
  onPlay: (c: Channel) => void;
  onMenu: (e: React.MouseEvent, c: Channel) => void;
  onStar: (c: Channel) => void;
  onProgramme?: (channel: Channel, programme: Pick<Programme, 'start' | 'stop' | 'title'>) => void;
  /** Rows can be dragged into another order (favourites, a group): the key moved and its new place. */
  onReorder?: (key: string, to: number) => void;
  /** A narrower row without numbers, for the list over the picture. */
  compact?: boolean;
  /** Scrolls this channel into view when the list opens. */
  revealKey?: string;
}

interface RowProps {
  channel: Channel;
  name: string;
  playing: boolean;
  starred: boolean;
  dim: boolean;
  compact: boolean;
  current?: Programme;
  next?: Programme;
  now: number;
  draggable: boolean;
  onPlay: (c: Channel) => void;
  onMenu: (e: React.MouseEvent, c: Channel) => void;
  onStar: (c: Channel) => void;
  onDropOn?: (from: string, onto: Channel) => void;
}

const ChannelRow = memo(function ChannelRow({ channel, name, playing, starred, dim, compact, current, next, now, draggable, onPlay, onMenu, onStar, onDropOn }: RowProps) {
  const [over, setOver] = useState(false);
  const progress = current ? Math.max(0, Math.min(1, (now - current.start) / (current.stop - current.start))) : 0;
  const drag = draggable
    ? {
        draggable: true,
        onDragStart: (e: React.DragEvent) => {
          e.dataTransfer.setData('text/x-rove-channel', channelKey(channel));
          e.dataTransfer.effectAllowed = 'move';
        },
        onDragOver: (e: React.DragEvent) => {
          if (!e.dataTransfer.types.includes('text/x-rove-channel')) return;
          e.preventDefault();
          setOver(true);
        },
        onDragLeave: () => setOver(false),
        onDrop: (e: React.DragEvent) => {
          setOver(false);
          const from = e.dataTransfer.getData('text/x-rove-channel');
          if (from) onDropOn?.(from, channel);
        },
      }
    : null;
  if (compact)
    return (
      <button type="button" className={`chrow${playing ? ' is-playing' : ''}`} onClick={() => onPlay(channel)} onContextMenu={(e) => onMenu(e, channel)}>
        <ChannelLogo channel={channel} />
        <span className="chrow__name">
          <span className="chrow__title">{name}</span>
          {current && <span className="chrow__meta">{current.title}</span>}
        </span>
      </button>
    );
  return (
    <div className={`chrow${playing ? ' is-playing' : ''}${dim ? ' is-dim' : ''}${over ? ' is-dragover' : ''}`} role="button" tabIndex={0} aria-label={`Watch ${name}`} onClick={() => onPlay(channel)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onPlay(channel))} onContextMenu={(e) => onMenu(e, channel)} {...drag}>
      <span className="chrow__num">{channel.num ?? ''}</span>
      <ChannelLogo channel={channel} />
      <span className="chrow__name">
        <span className="chrow__title">{name}</span>
        {channel.groups.length > 0 && <span className="chrow__meta">{channel.groups[0]}</span>}
      </span>
      <span className="chrow__now">
        {current ? (
          <>
            <span className="chrow__prog">
              <b>{current.title}</b> · {clockRange(current.start, current.stop)}
            </span>
            <span className="chrow__line">
              <span style={{ transform: `scaleX(${progress})` }} />
            </span>
          </>
        ) : next ? (
          <span className="chrow__next">
            Next: {next.title} · {clock(next.start)}
          </span>
        ) : null}
        {current && next && (
          <span className="chrow__next">
            Next: {next.title} · {clock(next.start)}
          </span>
        )}
      </span>
      <span className="chrow__actions">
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
          <Star size={17} fill={starred ? 'currentColor' : 'none'} />
        </button>
      </span>
    </div>
  );
});

export function ChannelList({ rows, nameOf, playingKey, favorites, dimmed, now, active, onPlay, onMenu, onStar, onProgramme, onReorder, compact = false, revealKey }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  useGuideVersion((s) => s.v);
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => HEIGHT[rows[i].kind],
    overscan: 8,
  });
  const items = virtual.getVirtualItems();
  const first = items[0]?.index ?? 0;
  const last = items[items.length - 1]?.index ?? -1;

  // The programmes of the rows in view (and a few either side) are asked for as they come into view.
  useEffect(() => {
    if (!active || last < first) return;
    const visible: Channel[] = [];
    for (let i = first; i <= last; i++) {
      const r = rows[i];
      if (r?.kind === 'channel') visible.push(r.channel);
    }
    wantProgrammes(visible);
  }, [active, first, last, rows, now]);

  // A different list starts at its top; the list over the picture opens on the channel playing.
  const shown = useRef<ListRow[] | null>(null);
  useEffect(() => {
    if (shown.current === rows) return;
    const sameStart = shown.current && shown.current[0] === rows[0] && shown.current.length === rows.length;
    shown.current = rows;
    // Rows differ in height (headings, programmes), and the sizes are only worked out anew when told.
    virtual.measure();
    if (revealKey) {
      const at = rows.findIndex((r) => r.kind === 'channel' && channelKey(r.channel) === revealKey);
      if (at >= 0) return virtual.scrollToIndex(at, { align: 'center' });
    }
    if (!sameStart) scroller.current?.scrollTo({ top: 0 });
  }, [rows, revealKey, virtual]);

  const dropOn = onReorder
    ? (from: string, onto: Channel) => {
        const keys = rows.filter((r): r is Extract<ListRow, { kind: 'channel' }> => r.kind === 'channel').map((r) => channelKey(r.channel));
        const to = keys.filter((k) => k !== from).indexOf(channelKey(onto));
        const wasBefore = keys.indexOf(from) < keys.indexOf(channelKey(onto));
        // Dropped on a row: it takes that row's place, which moves on.
        if (to >= 0) onReorder(from, wasBefore ? to + 1 : to);
      }
    : undefined;

  return (
    <div ref={scroller} className="chlist">
      <div className="chlist__canvas" style={{ height: virtual.getTotalSize() }}>
        {items.map((item) => {
          const row = rows[item.index];
          if (!row) return null;
          const style = { height: item.size, transform: `translateY(${item.start}px)` };
          if (row.kind === 'head')
            return (
              <div key={`h${item.index}`} className="chlist__row" style={style}>
                <div className="chlist__head">{row.text}</div>
              </div>
            );
          if (row.kind === 'programme') {
            const on = row.hit.start <= now && row.hit.stop > now;
            return (
              <div key={`p${row.hit.pid}:${row.hit.id}:${row.hit.start}`} className="chlist__row" style={style}>
                <button type="button" className="progrow" onClick={() => onProgramme?.(row.channel, row.hit)}>
                  <span className={`progrow__time${on ? ' is-now' : ''}`}>{on ? 'On now' : `${dayName(row.hit.start, now)} ${clock(row.hit.start)}`}</span>
                  <span className="progrow__title">{row.hit.title}</span>
                  <span className="progrow__channel">
                    <ChannelLogo channel={row.channel} className="chlogo chlogo--sm" />
                    <span>{nameOf(row.channel)}</span>
                  </span>
                </button>
              </div>
            );
          }
          const key = channelKey(row.channel);
          const on = nowNext(programmesOf(key), now);
          return (
            <div key={key} className="chlist__row" style={style}>
              <ChannelRow
                channel={row.channel}
                name={nameOf(row.channel)}
                playing={key === playingKey}
                starred={favorites.has(key)}
                dim={!!dimmed?.has(key)}
                compact={compact}
                current={on.now}
                next={on.next}
                now={now}
                draggable={!!onReorder}
                onPlay={onPlay}
                onMenu={onMenu}
                onStar={onStar}
                onDropOn={dropOn}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
