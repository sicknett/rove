// Settings → General: the screen ROVE opens on, the navigation (which entries, in what order),
// and what ROVE tells Windows. The entries listed are the ones this build has (nav/entries.ts):
// one added later shows up here by itself.

import { useRef } from 'react';
import { Settings as SettingsIcon } from 'lucide-react';
import { inShell } from '../../bridge';
import { arrangeNav, moveNav, openingEntry, switchNav, useDeclaredNav, type NavPrefs } from '../../nav/entries';
import { useSettings } from '../../state/settings';
import { Button, Select, Switch } from '../../ui/controls';
import { Grip } from '../home/edit/Grip';
import { glide, useDragReorder } from '../home/edit/useDragReorder';
import '../home/edit/edit.css';
import './general.css';
import { Group, SettingRow } from './parts';

export function GeneralSection() {
  const general = useSettings((s) => s.settings.general);
  const set = useSettings((s) => s.set);
  const navTop = useSettings((s) => s.settings.appearance.navPosition === 'top');
  const entries = useDeclaredNav();
  const prefs: NavPrefs = { order: general.navOrder, hidden: general.navHidden };
  const placed = arrangeNav(entries, prefs);
  const shown = placed.filter((p) => p.on);
  const opening = openingEntry(entries, prefs, general.startScreen);
  // The chosen screen is gone or switched off: say what happens instead, and keep the choice.
  const fellBack = !!opening && opening.key !== general.startScreen;
  const chosenName = entries.find((e) => e.key === general.startScreen)?.label;

  const list = useRef<HTMLUListElement>(null);
  const move = (key: string, to: number) => set('general', { navOrder: moveNav(entries, prefs, key, to) });
  const drag = useDragReorder({ list, onDrop: move });
  const anyHidden = placed.some((p) => !p.on);

  return (
    <>
      <Group title="Starting ROVE">
        <SettingRow
          id="general.startScreen"
          hint={
            fellBack
              ? `${chosenName ?? 'The screen you chose'} is ${chosenName ? 'switched off below' : 'not in this version of ROVE'}, so ROVE opens on ${opening?.label} for now.`
              : undefined
          }
        >
          {opening && <Select label="Opening screen" value={opening.key} onChange={(key) => set('general', { startScreen: key })} options={shown.map((p) => ({ value: p.entry.key, label: p.entry.label }))} />}
        </SettingRow>
      </Group>

      <Group title="Navigation" note={`These are the entries ${navTop ? 'across the top' : 'down the left edge'} of the window (Appearance chooses which). Ctrl+1 to Ctrl+9 open them in the order shown here. An entry that is switched off can still be reached where ROVE links to it: Ctrl+K always opens Search.`}>
        <SettingRow id="general.navOrder" stacked>
          <ul ref={list} className="hedit__list navlist">
            {placed.map(({ entry, on }, i) => {
              const Icon = entry.icon;
              const place = shown.findIndex((p) => p.entry.key === entry.key);
              const lastOn = on && shown.length === 1;
              const notes = [on ? (place < 9 ? `Ctrl+${place + 1}` : null) : 'Switched off', entry.key === opening?.key ? 'ROVE opens here' : null].filter(Boolean);
              return (
                <li key={entry.key} data-bar={entry.key} className={`hrow navrow${on ? '' : ' is-off'}`}>
                  <Grip name={entry.label} index={i} count={placed.length} onGrab={(e) => drag.onPointerDown(e, entry.key)} onMove={(to) => glide(list.current, () => move(entry.key, to))} />
                  <span className="navrow__icon" aria-hidden>
                    {Icon && <Icon size={19} strokeWidth={1.8} />}
                  </span>
                  <span className="hrow__text">
                    <span className="hrow__title">{entry.label}</span>
                    <span className="hrow__sub">{notes.join(' · ')}</span>
                  </span>
                  <span className="navrow__switch" title={lastOn ? 'One entry always stays on.' : undefined}>
                    <Switch checked={on} disabled={lastOn} onChange={(v) => set('general', { navHidden: switchNav(entries, prefs, entry.key, v) })} label={`Show ${entry.label} in the navigation`} />
                  </span>
                </li>
              );
            })}
            <li className="hrow navrow navrow--fixed">
              <span className="navrow__grip-space" aria-hidden />
              <span className="navrow__icon" aria-hidden>
                <SettingsIcon size={19} strokeWidth={1.8} />
              </span>
              <span className="hrow__text">
                <span className="hrow__title">Settings</span>
                <span className="hrow__sub">Always there, last</span>
              </span>
            </li>
          </ul>
        </SettingRow>
        <SettingRow id="general.navHidden" hint={anyHidden ? undefined : 'Every entry is switched on.'}>
          <Button variant="secondary" size="sm" disabled={!anyHidden} onClick={() => set('general', { navHidden: [] })}>
            Show all
          </Button>
        </SettingRow>
      </Group>

      <Group title="Notifications">
        <SettingRow id="general.episodeAlerts" disabled={!inShell && 'Notifications come from Windows, so this works in the installed app only.'}>
          <Switch checked={general.episodeAlerts} onChange={(v) => set('general', { episodeAlerts: v })} label="Tell me when a new episode airs" />
        </SettingRow>
      </Group>
    </>
  );
}
