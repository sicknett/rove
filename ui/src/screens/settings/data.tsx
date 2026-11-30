// Settings → Data: backing up and sharing a setup, exporting and reporting, clearing caches one
// at a time (under Advanced), and, set apart at the end, the one thing here that removes
// something for good.

import { useRef, useState } from 'react';
import { Download, FolderOpen, KeyRound, Share2, Trash2, Upload } from 'lucide-react';
import { readBackup, restoreBackup, saveBackup } from '../../lib/backup';
import { send } from '../../bridge';
import { ClearGroup, ExportRow, ReportRow } from './dataTools';
import { useHistory } from '../../state/history';
import { useProfiles } from '../../state/profiles';
import { trackerName, useTracker } from '../../tracking/sync';
import { Button, Dialog, Switch } from '../../ui/controls';
import { toast } from '../../ui/toast';
import { count } from './format';
import { Group, SettingRow } from './parts';
import { CreateCodeDialog, UseCodeDialog } from './share';

export function DataSection() {
  const [confirm, setConfirm] = useState(false);
  const [withKeys, setWithKeys] = useState(false);
  const [saving, setSaving] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  // A chosen backup waits here until the user confirms: restoring replaces this PC's setup.
  const [chosen, setChosen] = useState<ReturnType<typeof readBackup> | null>(null);
  const [restoring, setRestoring] = useState(false);
  // Sharing a setup: what goes into it is ticked in the window itself, afresh every time.
  const [sharing, setSharing] = useState<'create' | 'use' | null>(null);
  const tracker = useTracker((s) => s.account?.provider);
  // Named once there is more than one profile, so it is clear whose history goes.
  const profileName = useProfiles((s) => (s.profiles.length > 1 ? s.profiles.find((p) => p.id === s.activeId)?.name : undefined));
  const choose = async (f: File) => {
    try {
      setChosen(readBackup(await f.text()));
    } catch (e) {
      toast.error(e instanceof Error && !(e instanceof SyntaxError) ? e.message : 'That file is not a ROVE backup.');
    }
  };
  const restore = async () => {
    if (!chosen || restoring) return;
    setRestoring(true);
    try {
      const summary = await restoreBackup(chosen);
      toast.success(`Restored ${count(summary.addons, 'addon')} and ${count(summary.profiles, 'profile')}. Reloading…`);
      window.setTimeout(() => location.reload(), 900);
    } catch {
      setRestoring(false);
      setChosen(null);
      toast.error('The backup could not be restored. Some of it may have been written: restore it again, or restart ROVE.');
    }
  };
  const chosenDate = chosen && !Number.isNaN(Date.parse(chosen.createdAt)) ? new Date(chosen.createdAt).toLocaleDateString(undefined, { dateStyle: 'medium' }) : null;
  return (
    <>
      <Group title="Backup" note="Holds addons, profiles and settings, not watch history. Addon links can carry keys, so keep backups private.">
        <SettingRow id="data.backupKeys">
          <Switch checked={withKeys} onChange={setWithKeys} label="Include sign-ins and keys" />
        </SettingRow>
        <SettingRow id="data.backup">
          <Button
            variant="secondary"
            icon={<Download size={16} />}
            busy={saving}
            onClick={async () => {
              setSaving(true);
              try {
                if (await saveBackup(withKeys)) toast.success('Backup saved');
              } catch {
                toast.error('The backup could not be saved.');
              } finally {
                setSaving(false);
              }
            }}
          >
            Back up
          </Button>
        </SettingRow>
        <SettingRow id="data.restore">
          <Button variant="secondary" icon={<Upload size={16} />} onClick={() => file.current?.click()}>
            Restore…
          </Button>
          <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => (e.target.files?.[0] && void choose(e.target.files[0]), (e.target.value = ''))} />
        </SettingRow>
      </Group>

      <Group
        title="Share your setup"
        note="A code uploads an encrypted copy to paste.unredacted.org (or privatebin.net) for up to a week; only the code opens it. A file is not uploaded. Addon links can carry keys. Tracker sign-ins, history and PINs never leave this PC."
      >
        <SettingRow id="data.shareCreate">
          <Button variant="secondary" icon={<Share2 size={16} />} onClick={() => setSharing('create')}>
            Create a code…
          </Button>
        </SettingRow>
        <SettingRow id="data.shareUse">
          <Button variant="secondary" icon={<KeyRound size={16} />} onClick={() => setSharing('use')}>
            Use a code…
          </Button>
        </SettingRow>
      </Group>

      <Group title="Your data">
        <ExportRow />
        <ReportRow />
        <SettingRow id="data.logs">
          <Button variant="ghost" icon={<FolderOpen size={16} />} onClick={() => send({ t: 'open-folder', which: 'logs' })}>
            Open folder
          </Button>
        </SettingRow>
        <SettingRow id="data.screenshots">
          <Button variant="ghost" icon={<FolderOpen size={16} />} onClick={() => send({ t: 'open-folder', which: 'screenshots' })}>
            Open folder
          </Button>
        </SettingRow>
      </Group>

      <ClearGroup />

      <Group title="Remove" tone="danger">
        <SettingRow
          id="data.clearHistory"
          label={profileName ? `Clear ${profileName}’s watch history` : undefined}
          hint={tracker ? `Favourites stay. ${trackerName(tracker)} is not touched and fills it in again.` : 'Favourites stay. With no tracker, this cannot be undone.'}
        >
          <Button variant="danger" icon={<Trash2 size={16} />} onClick={() => setConfirm(true)}>
            Clear history…
          </Button>
        </SettingRow>
      </Group>

      <CreateCodeDialog open={sharing === 'create'} onClose={() => setSharing(null)} />
      <UseCodeDialog open={sharing === 'use'} onClose={() => setSharing(null)} />
      <Dialog
        open={!!chosen}
        onClose={() => !restoring && setChosen(null)}
        title="Restore this backup?"
        width={460}
        footer={
          <>
            <Button variant="ghost" disabled={restoring} onClick={() => setChosen(null)}>
              Cancel
            </Button>
            <Button variant="danger" busy={restoring} onClick={() => void restore()}>
              Restore
            </Button>
          </>
        }
      >
        {chosen && (
          <p className="dialog__text">
            The addons, profiles and settings on this PC are replaced with the backup's: {chosen.addons.length} addon{chosen.addons.length === 1 ? '' : 's'} and {chosen.profiles.profiles.length} profile
            {chosen.profiles.profiles.length === 1 ? '' : 's'}
            {chosenDate ? `, saved ${chosenDate}` : ''}.{chosen.keys || chosen.servers ? ' Its sign-ins and keys replace the ones here.' : ''} Watch history on this PC is kept. This cannot be undone.
          </p>
        )}
      </Dialog>
      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Clear local history?"
        width={440}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                useHistory.getState().clearAll();
                setConfirm(false);
                toast.success('Local history cleared');
              }}
            >
              Clear history
            </Button>
          </>
        }
      >
        <p className="dialog__text">Progress, watched marks, the local watchlist and the list of dropped shows for this profile are removed from this PC. Favourites are kept. This cannot be undone here.</p>
      </Dialog>
    </>
  );
}
