// Whether a trailer starts with sound: the banner's, and the one in a poster's preview.
//
// Settings says how trailers start (without sound, unless the person chose otherwise). The
// speaker button on a trailer then holds for the trailers that follow it, until ROVE is closed or
// the setting is changed: someone who turned the sound on does not have to do it again for the
// next title, and someone who never touches it never hears one.

import { settingsNow } from '../state/settings';

/** What the speaker button was last set to, and how trailers were set to start at the time. */
export interface SoundChoice {
  sound: boolean;
  whileMuted: boolean;
}

/**
 * Whether a trailer that starts now has sound. `startMuted` is the setting; `choice` is the
 * button's last use this run, which counts for as long as the setting is what it was then.
 */
export function soundAtStart(startMuted: boolean, choice: SoundChoice | null): boolean {
  return choice && choice.whileMuted === startMuted ? choice.sound : !startMuted;
}

let choice: SoundChoice | null = null;

/** Whether the next trailer starts with sound. */
export function trailerStartsWithSound(): boolean {
  return soundAtStart(settingsNow().appearance.trailersMuted, choice);
}

/** The speaker button was used (or the volume moved): the trailers after this one start the same way. */
export function rememberTrailerSound(sound: boolean) {
  choice = { sound, whileMuted: settingsNow().appearance.trailersMuted };
}

/** For tests: as when ROVE has just started. */
export function forgetTrailerSound() {
  choice = null;
}
