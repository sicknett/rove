// A title's trailers, teasers, clips and featurettes as a row, each opening in an overlay on the
// page. The list comes with the title's TMDB details, so the row costs no request of its own.
//
// The overlay plays through the app's one YouTube frame (media/TrailerFrame), used as it is.
// That frame was made for silent pictures behind a menu, so what it lets a page do is: start,
// pause and carry on, switch the sound and set its volume, and know when the video ends. Those
// are the controls drawn here. It has no way to seek, show the time or go full screen; "Open on
// YouTube" is the way to those until it does.

import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, ExternalLink, Pause, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import { send } from '../../bridge';
import { Row } from '../../media/Row';
import { TrailerFrame, type TrailerSound } from '../../media/TrailerFrame';
import type { TitleVideo } from '../../meta/titleExtras';
import { Button, Dialog, IconButton, Spinner } from '../../ui/controls';
import { Img } from '../../ui/Img';

export function Videos({ videos, name }: { videos: TitleVideo[]; name: string }) {
  const [open, setOpen] = useState<number | null>(null);
  if (!videos.length) return null;
  return (
    <>
      <Row title="Videos" shape="wide">
        {videos.map((v, i) => (
          <div key={v.key} className="card card--wide vcard">
            <button type="button" className="card__frame" onClick={() => setOpen(i)} aria-label={`Play ${v.kind.toLowerCase()}: ${v.name}`}>
              <Img src={v.thumbnail} alt="" className="card__img" fallback={<span className="vcard__noimg">{v.kind}</span>} />
              <span className="card__play" aria-hidden>
                <Play size={20} fill="currentColor" strokeWidth={0} />
              </span>
            </button>
            <div className="card__caption card__caption--wide">
              <span className="card__name" title={v.name}>
                {v.name}
              </span>
              <span className="card__sub">{v.kind}</span>
            </div>
          </div>
        ))}
      </Row>
      {open !== null && <VideoOverlay videos={videos} index={open} name={name} onIndex={setOpen} onClose={() => setOpen(null)} />}
    </>
  );
}

function SoundControls({ sound, volume, toggleSound, changeVolume }: TrailerSound) {
  return (
    <>
      <IconButton label={sound ? 'Turn the sound off' : 'Turn the sound on'} onClick={toggleSound}>
        {sound ? <Volume2 size={19} /> : <VolumeX size={19} />}
      </IconButton>
      <input className="vbar__volume slider__input" type="range" min={0} max={100} step={1} value={sound ? volume : 0} aria-label="Volume" style={{ ['--fill' as string]: `${sound ? volume : 0}%` }} onChange={(e) => changeVolume(Number(e.target.value))} />
    </>
  );
}

function VideoOverlay({ videos, index, name, onIndex, onClose }: { videos: TitleVideo[]; index: number; name: string; onIndex: (i: number) => void; onClose: () => void }) {
  const video = videos[index];
  const [paused, setPaused] = useState(false);
  // The frame's picture is on screen; before that the still stands in for it.
  const [shown, setShown] = useState(false);
  // 'ended': played through. 'failed': it never started (removed, blocked where you are, offline).
  const [over, setOver] = useState<'ended' | 'failed' | null>(null);
  // Played again from the start: a new frame.
  const [run, setRun] = useState(0);
  // Where the frame's sound controls are drawn: in the bar under the picture, beside the others.
  const [soundSlot, setSoundSlot] = useState<HTMLSpanElement | null>(null);

  useEffect(() => {
    setPaused(false);
    setShown(false);
    setOver(null);
  }, [video.key, run]);

  const toggle = useCallback(() => {
    if (over) return;
    setPaused((p) => !p);
  }, [over]);
  const again = () => setRun((n) => n + 1);
  const go = (to: number) => onIndex(Math.max(0, Math.min(videos.length - 1, to)));

  return (
    <Dialog open onClose={onClose} title={`${name} · ${video.name}`} width={1100}>
      {/* The picture is not a button of its own: the Play / Pause button below is the control (it
          has the keyboard when the overlay opens), and a click on the picture does the same. */}
      <div className={`vstage ${shown ? 'is-shown' : ''}`} onClick={toggle}>
        <Img src={video.thumbnail} alt="" className="vstage__still" loading="eager" />
        {!over && (
          <TrailerFrame
            key={`${video.key}:${run}`}
            id={video.key}
            name={name}
            paused={paused}
            className="vstage__frame"
            onShown={() => setShown(true)}
            onEnded={() => setOver((was) => was ?? (shown ? 'ended' : 'failed'))}
            controls={(sound) => (soundSlot ? createPortal(<SoundControls {...sound} />, soundSlot) : null)}
          />
        )}
        {!shown && !over && (
          <span className="vstage__wait">
            <Spinner size={30} />
          </span>
        )}
        {over && (
          <div className="vstage__over" onClick={(e) => e.stopPropagation()}>
            <p>{over === 'ended' ? 'That was all of it.' : 'This video did not start. It may have been removed, or not be shown where you are.'}</p>
            <div className="vstage__over-actions">
              <Button variant="primary" icon={<RotateCcw size={16} />} onClick={again}>
                {over === 'ended' ? 'Play again' : 'Try again'}
              </Button>
              {index < videos.length - 1 && (
                <Button variant="secondary" icon={<ChevronRight size={16} />} onClick={() => go(index + 1)}>
                  Next video
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
      <div className="vbar">
        <IconButton label={paused ? 'Play' : 'Pause'} onClick={toggle} disabled={!!over} data-autofocus>
          {paused ? <Play size={19} fill="currentColor" strokeWidth={0} /> : <Pause size={19} fill="currentColor" strokeWidth={0} />}
        </IconButton>
        <span className="vbar__sound" ref={setSoundSlot} />
        {!shown && !over && <span className="vbar__note">Starting…</span>}
        {shown && paused && !over && <span className="vbar__note">Paused</span>}
        <span className="spacer" />
        <span className="vbar__kind">
          {video.kind}
          {videos.length > 1 ? ` · ${index + 1} of ${videos.length}` : ''}
        </span>
        {videos.length > 1 && (
          <>
            <IconButton label="Previous video" onClick={() => go(index - 1)} disabled={index === 0}>
              <ChevronLeft size={19} />
            </IconButton>
            <IconButton label="Next video" onClick={() => go(index + 1)} disabled={index === videos.length - 1}>
              <ChevronRight size={19} />
            </IconButton>
          </>
        )}
        <Button variant="ghost" size="sm" icon={<ExternalLink size={15} />} onClick={() => send({ t: 'open-external', url: `https://www.youtube.com/watch?v=${encodeURIComponent(video.key)}` })} title="Opens the video on YouTube in your browser, where it can be scrubbed and shown full screen">
          Open on YouTube
        </Button>
      </div>
    </Dialog>
  );
}
