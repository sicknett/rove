import { Play, RotateCcw } from 'lucide-react';
import { Button, Dialog } from '../ui/controls';
import { formatTime } from '../format';
import { LoadingScreen, useLoadingScreen } from './LoadingScreen';
import { cancelFinding, resumeChoice, usePlayback } from './session';

/** "Resume or start over?" when the setting asks. */
export function ResumeDialog() {
  const prompt = usePlayback((s) => s.resumePrompt);
  if (!prompt) return null;
  const t = prompt.target;
  // From a tracker that only knows a share of the video: the running time is a guess, so no times.
  const share = prompt.percent !== undefined ? `${Math.round(prompt.percent)} %` : null;
  return (
    <Dialog open onClose={() => usePlayback.setState({ resumePrompt: null })} title={t.type === 'series' && t.season !== undefined ? `${t.name} · S${t.season} E${t.episode}` : t.name} width={460}>
      <p className="dialog__text">{share ? `You stopped about ${share} of the way through.` : `You stopped at ${formatTime(prompt.positionS)} of ${formatTime(prompt.durationS)}.`}</p>
      <div className="dialog__stack">
        <Button variant="primary" size="lg" icon={<Play size={18} fill="currentColor" strokeWidth={0} />} data-autofocus onClick={() => resumeChoice(false)}>
          {share ? `Resume at ${share}` : `Resume from ${formatTime(prompt.positionS)}`}
        </Button>
        <Button variant="secondary" size="lg" icon={<RotateCcw size={18} />} onClick={() => resumeChoice(true)}>
          Start from the beginning
        </Button>
      </div>
    </Dialog>
  );
}

/**
 * The full-screen loading screen while sources are found, until a stream starts or the picker
 * opens. Once a stream has been chosen the player draws the same screen itself (it has to sit
 * under the player's controls), so this one steps aside as soon as there is a session. It also
 * waits a moment before it shows (loading.ts), so sources answered from memory never flash it.
 */
export function FindingOverlay() {
  const { status, visible } = useLoadingScreen();
  const playing = usePlayback((s) => !!s.session);
  if (!status || !visible || playing) return null;
  return <LoadingScreen status={status} onCancel={cancelFinding} />;
}
