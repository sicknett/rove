// The screen shown while a stream opens: the title's logo (or name) over its backdrop, a
// progress line and one line saying what is happening. Drawn full-screen until a stream is
// chosen (PlaybackDialogs `FindingOverlay`) and inside the player from then on; what it says and
// when it may show are decided in loading.ts.

import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useSettings } from '../state/settings';
import { Button } from '../ui/controls';
import { Img } from '../ui/Img';
import { loadStatus, loadingSince, showLoading, showsAfter, type LoadStatus } from './loading';
import { usePlayback } from './session';
import { usePlayer } from './store';

/** The status now, and whether the screen is up for it. */
export function useLoadingScreen(): { status: LoadStatus | null; visible: boolean } {
  const finding = usePlayback((s) => s.finding);
  const asking = usePlayback((s) => s.asking);
  const session = usePlayback((s) => s.session);
  const loading = usePlayer((s) => s.loading);
  const started = usePlayer((s) => s.started);
  const pausedForCache = usePlayer((s) => s.pausedForCache);
  const error = usePlayer((s) => s.error);
  // Followed only while it is what the line says: it changes many times a second.
  const cacheBuffering = usePlayer((s) => (s.pausedForCache && !s.started ? Math.round(s.cacheBuffering) : 100));
  const status = loadStatus({ finding, asking, session, player: { loading, started, pausedForCache, cacheBuffering, error } });
  const [, redraw] = useState(0);
  const visible = showLoading(status, Date.now());
  const phase = status?.phase;
  // Not up yet: look again when its moment comes. The wait ends with the status it was for
  // (a stream started, the player closed, another title took over) and when this unmounts.
  useEffect(() => {
    const since = loadingSince();
    if (!phase || visible || since === null) return;
    const wait = Math.max(0, since + showsAfter(phase) - Date.now());
    const id = window.setTimeout(() => redraw((n) => n + 1), wait + 5);
    return () => window.clearTimeout(id);
  }, [phase, visible]);
  return { status, visible };
}

interface Props {
  status: LoadStatus;
  /** Inside the player, under its controls (which have Back). Otherwise it fills the window and has its own Cancel. */
  inPlayer?: boolean;
  onCancel?: () => void;
}

/**
 * The title's logo, or its name when it has none or the picture does not load. A plain image,
 * shown the moment it is there: the player's heading has usually loaded the same logo already,
 * and a picture that fades in once "loaded" can miss that it already was.
 */
function Logo({ src, name }: { src?: string; name: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!src || failed === src) return <h2 className="finding__title">{name}</h2>;
  return <img src={src} alt={name} className="finding__logo" draggable={false} onError={() => setFailed(src)} />;
}

export function LoadingScreen({ status, inPlayer, onCancel }: Props) {
  const detail = useSettings((s) => s.settings.playback.loadingStatus);
  const t = status.target;
  const pct = Math.round(status.progress * 100);
  return (
    <div className={`finding${inPlayer ? ' finding--player' : ''}${detail ? '' : ' finding--bare'}`} role="status" aria-live="polite" aria-label={detail ? undefined : `Loading ${t.name}`}>
      <Img src={t.background ?? t.poster} alt="" className="finding__bg" loading="eager" />
      <div className="finding__shade" />
      <div className="finding__content">
        <Logo src={t.logo} name={t.name} />
        {detail && t.season !== undefined && (
          <p className="finding__ep">
            S{t.season} E{t.episode}
            {t.episodeTitle ? ` · ${t.episodeTitle}` : ''}
          </p>
        )}
        {detail && (
          <>
            <div className="finding__line" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Loading">
              <span className="finding__line-fill" style={{ transform: `scaleX(${status.progress})` }} />
            </div>
            <p className="finding__status">{status.text}</p>
          </>
        )}
        {onCancel && (
          <Button variant="ghost" icon={<X size={16} />} onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </div>
  );
}
