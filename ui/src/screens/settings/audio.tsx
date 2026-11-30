// Settings → Audio & subtitles, the audio parts: volume and timing, and (under the page's Advanced)
// surround passthrough. The page itself is subtitles.tsx.

import { useSettings } from '../../state/settings';
import { Segmented, Slider, Switch } from '../../ui/controls';
import { Group, SettingRow } from './parts';

export function AudioGroup() {
  const a = useSettings((x) => x.settings.audio);
  const rememberVolume = useSettings((x) => x.settings.playback.rememberVolume);
  const set = useSettings((x) => x.set);
  return (
    <Group title="Audio">
      <SettingRow id="playback.rememberVolume">
        <Switch checked={rememberVolume} onChange={(v) => set('playback', { rememberVolume: v })} label="Remember volume" />
      </SettingRow>
      <SettingRow id="audio.volumeMax">
        <Segmented
          label="Volume boost"
          value={a.volumeMax}
          onChange={(v) => set('audio', { volumeMax: v })}
          options={[
            { value: 100, label: 'Off' },
            { value: 130, label: '130 %' },
            { value: 150, label: '150 %' },
          ]}
        />
      </SettingRow>
      <SettingRow id="audio.normalize">
        <Switch checked={a.normalize} onChange={(v) => set('audio', { normalize: v })} label="Even out loudness" />
      </SettingRow>
      <SettingRow id="audio.delayMs">
        <Slider value={a.delayMs} min={-500} max={1500} step={50} onChange={(v) => set('audio', { delayMs: v })} label="Audio offset, in milliseconds" format={(v) => `${v > 0 ? '+' : ''}${v} ms`} />
      </SettingRow>
    </Group>
  );
}

export function PassthroughRow() {
  const on = useSettings((x) => x.settings.audio.passthrough);
  const set = useSettings((x) => x.set);
  return (
    <SettingRow id="audio.passthrough">
      <Switch checked={on} onChange={(v) => set('audio', { passthrough: v })} label="Surround passthrough" />
    </SettingRow>
  );
}
