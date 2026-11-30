// A programme's details: when it is on, what it is about, and what can be done with it (watch
// the channel if it is on now, play it from its start if the provider keeps it). Below, the rest
// of that channel's day, where earlier programmes the provider still keeps can be played.

import { useEffect, useMemo, useState } from 'react';
import { History, Play, Star } from 'lucide-react';
import { fullChannelGuide, programmesOf, useGuideVersion, wantProgrammes } from '../../live/guide';
import { canCatchUp } from '../../live/play';
import { channelKey, type Channel, type Programme } from '../../live/types';
import { Button, Sheet } from '../../ui/controls';
import { ChannelLogo, clock, clockRange, dayName, listTime, minutes } from './parts';

export interface ProgrammeTarget {
  channel: Channel;
  /** At least its times and title; the rest is filled in from the guide when it is held. */
  programme: Pick<Programme, 'start' | 'stop' | 'title'> & Partial<Programme>;
}

interface Props {
  target: ProgrammeTarget | null;
  name: string;
  starred: boolean;
  onClose: () => void;
  onWatch: (c: Channel) => void;
  onCatchUp: (c: Channel, p: Programme) => void;
  onStar: (c: Channel) => void;
}

export function ProgrammeSheet({ target, name, starred, onClose, onWatch, onCatchUp, onStar }: Props) {
  useGuideVersion((s) => s.v);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const [picked, setPicked] = useState<Programme | null>(null);
  const [past, setPast] = useState<Programme[] | null>(null);
  const channel = target?.channel;
  const key = channel ? channelKey(channel) : '';

  useEffect(() => {
    setPicked(null);
    setPast(null);
    if (!channel) return;
    setNowSec(Math.floor(Date.now() / 1000));
    wantProgrammes([channel]);
    // A panel keeps days of past programmes that the guide on screen does not: asked for once, here.
    let alive = true;
    if (channel.catchup && channel.sid !== undefined) void fullChannelGuide(channel).then((list) => alive && list.length && setPast(list));
    return () => {
      alive = false;
    };
  }, [key, target?.programme.start]); // eslint-disable-line react-hooks/exhaustive-deps

  const day = useMemo(() => {
    if (!channel) return [];
    const held = programmesOf(key) ?? [];
    // The panel's own list where there is one (it reaches back further), else what the guide holds.
    const all = past && past.length ? past : held;
    const from = nowSec - (channel.catchup ? channel.catchup.days * 86400 : 3 * 3600);
    return all.filter((p) => p.stop > from && p.start < nowSec + 24 * 3600);
  }, [channel, key, past, nowSec, programmesOf(key)]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!target || !channel) return null;
  const asked = picked ?? target.programme;
  // The guide's own entry has the description; a search hit only has the title and times.
  const full = day.find((p) => p.start === asked.start) ?? (programmesOf(key) ?? []).find((p) => p.start === asked.start);
  const p: Programme = { ...asked, ...full } as Programme;
  const onNow = p.start <= nowSec && p.stop > nowSec;
  const over = p.stop <= nowSec;
  const catchUp = (onNow || over) && canCatchUp(channel, p, nowSec);

  return (
    <Sheet open onClose={onClose} title={p.title} subtitle={`${dayName(p.start, nowSec)} · ${clockRange(p.start, p.stop)} · ${minutes(p.stop - p.start)}`} width={520}>
      <div className="prog-sheet">
        <div className="prog-sheet__channel">
          <ChannelLogo channel={channel} />
          <span className="prog-sheet__chname">{name}</span>
        </div>
        {(p.sub || p.episode) && <div className="prog-sheet__sub">{[p.episode, p.sub].filter(Boolean).join(' · ')}</div>}
        <div className="prog-sheet__actions">
          {onNow && (
            <Button variant="primary" icon={<Play size={16} fill="currentColor" strokeWidth={0} />} data-autofocus onClick={() => onWatch(channel)}>
              Watch now
            </Button>
          )}
          {catchUp && (
            <Button variant={onNow ? 'secondary' : 'primary'} icon={<History size={16} />} onClick={() => onCatchUp(channel, p)}>
              {onNow ? 'Watch from the start' : 'Play this programme'}
            </Button>
          )}
          {!onNow && !catchUp && (
            <Button variant="secondary" icon={<Play size={16} fill="currentColor" strokeWidth={0} />} onClick={() => onWatch(channel)}>
              Watch {name} now
            </Button>
          )}
          <Button variant="ghost" icon={<Star size={16} fill={starred ? 'currentColor' : 'none'} />} onClick={() => onStar(channel)}>
            {starred ? 'In favourites' : 'Favourite'}
          </Button>
        </div>
        {over && !catchUp && <p className="live-form__note">This programme is over{channel.catchup ? ', and further back than this provider keeps.' : '. This channel has no catch-up.'}</p>}
        {!over && !onNow && <p className="live-form__note">Starts {dayName(p.start, nowSec).toLowerCase()} at {clock(p.start)}.</p>}
        {p.category && (
          <div className="prog-sheet__tags">
            <span className="tag">{p.category}</span>
          </div>
        )}
        {p.desc && <p className="prog-sheet__desc">{p.desc}</p>}
        {day.length > 1 && (
          <>
            <h3 className="prog-sheet__heading">On {name}</h3>
            <div className="prog-sheet__list">
              {day.map((d) => {
                const now = d.start <= nowSec && d.stop > nowSec;
                return (
                  <button key={d.start} type="button" className={`prog-sheet__item${now ? ' is-now' : ''}`} aria-current={d.start === p.start ? 'true' : undefined} onClick={() => setPicked(d)}>
                    <span className="prog-sheet__item-time">{now ? 'On now' : listTime(d.start, nowSec)}</span>
                    <span className="prog-sheet__item-title">{d.title}</span>
                    {d.stop <= nowSec && canCatchUp(channel, d, nowSec) && <History size={15} aria-label="Can be played" />}
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>
    </Sheet>
  );
}
