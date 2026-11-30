// Settings → Data: exporting a profile's tracking data, clearing what ROVE keeps one thing at a
// time, and copying a report for whoever is helping with a problem. What each does is worked
// out in library/exportData.ts, ./clearing.ts and ./report.ts; this is the page around them.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ClipboardCopy, Download, FileDown } from 'lucide-react';
import { saveTextFile } from '../../lib/backup';
import { invalidate } from '../../lib/http';
import { docs } from '../../lib/native';
import { buildExport, exportFileName } from '../../library/exportData';
import { clearRatingsCache } from '../../meta/ratings';
import { useNav } from '../../nav/router';
import { flushLinks, loadLinks } from '../../player/session';
import { flushCache } from '../../recs/cache';
import { useRecs } from '../../recs/engine';
import { useHistory } from '../../state/history';
import { profileDoc, useProfiles } from '../../state/profiles';
import { clearIdMap, idMapSize } from '../../tracking/idmap';
import { trackerName, useTracker } from '../../tracking/sync';
import { Button, Dialog } from '../../ui/controls';
import { toast } from '../../ui/toast';
import { entryOf } from './catalog';
import { CLEAR_ORDER, clearText, readCounts, runClear, type ClearCounts, type ClearDeps, type ClearId } from './clearing';
import { count } from './format';
import './general.css';
import { Group, SettingRow } from './parts';
import { buildReport, readLogTail, REPORT_LOG_LINES, REPORT_NOTICE, reportFileName, windowsVersion } from './report';

// ---------- Export ----------

export function ExportGroup() {
  const [saving, setSaving] = useState(false);
  const sizes = useHistory((s) => [Object.keys(s.watched).length, Object.keys(s.progress).length, Object.keys(s.library).length, Object.keys(s.favourites).length, Object.keys(s.dropped).length].join(','));
  const [watched, resume, watchlist, favourites, dropped] = sizes.split(',').map(Number);
  const run = async () => {
    setSaving(true);
    try {
      const { profiles, activeId } = useProfiles.getState();
      const profile = profiles.length > 1 ? profiles.find((p) => p.id === activeId)?.name : undefined;
      const now = Date.now();
      const out = buildExport(useHistory.getState(), { now, app: `ROVE ${__APP_VERSION__}`, profile });
      if (await saveTextFile(JSON.stringify(out, null, 2), exportFileName(now, profile), 'ROVE tracking data')) toast.success('Tracking data saved');
    } catch {
      toast.error('The file could not be saved.');
    } finally {
      setSaving(false);
    }
  };
  return (
    <Group title="Your tracking data" note="The file is plain JSON and begins by saying what each part of it is. It holds titles and times only: no API keys, no sign-ins, no addon links. ROVE has no import for it yet; it is yours to keep or to take to another app.">
      <SettingRow id="data.export" hint={`${count(watched, 'watched mark')}, ${count(resume, 'resume point')}, ${count(watchlist, 'watchlist title')}, ${count(favourites, 'favourite')} and ${count(dropped, 'dropped show')} of this profile, with rewatches, as one .json file.`}>
        <Button variant="secondary" icon={<Download size={16} />} busy={saving} onClick={() => void run()}>
          Export…
        </Button>
      </SettingRow>
    </Group>
  );
}

// ---------- Clear, one thing at a time ----------

function useClearDeps(): ClearDeps {
  const qc = useQueryClient();
  return useMemo(
    (): ClearDeps => ({
      docs,
      profileDoc: (base) => profileDoc(base),
      memory: {
        count: () => qc.getQueryCache().getAll().length,
        clear: () => {
          qc.clear();
          invalidate('');
        },
      },
      ratings: { clear: clearRatingsCache },
      cards: { count: () => Object.keys(useHistory.getState().cards).length, clear: () => useHistory.getState().clearCards() },
      idmap: { count: idMapSize, clear: clearIdMap },
      recs: {
        hidden: () => (useRecs.getState().profileId ? Object.keys(useRecs.getState().doc.hidden).length : null),
        flush: flushCache,
        // Loaded again from the emptied files. Rows that were not loaded (their switch is off) stay that way.
        reload: async () => {
          const profile = useProfiles.getState().activeId;
          const loaded = useRecs.getState().profileId;
          useRecs.setState({ profileId: null });
          if (loaded && profile) await useRecs.getState().load(profile);
        },
      },
      links: { flush: flushLinks, reload: loadLinks },
      resume: { count: () => Object.keys(useHistory.getState().progress).length, clear: () => useHistory.getState().clearResumePoints() },
      shuffle: {
        // The title page keeps the rounds (screens/title/shuffle.ts), in a file and in memory.
        clear: async () => (await import('../title/shuffle')).clearShuffle(),
      },
      searchScreens: { close: () => useNav.getState().drop((r) => r.name === 'search') },
    }),
    [qc],
  );
}

export function ClearGroup() {
  const deps = useClearDeps();
  const tracker = useTracker((s) => s.account?.provider);
  const trackerLabel = tracker ? trackerName(tracker) : null;
  const [counts, setCounts] = useState<ClearCounts | null>(null);
  const [asking, setAsking] = useState<ClearId | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(() => readCounts(deps).then(setCounts, () => undefined), [deps]);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const run = async (id: ClearId) => {
    if (!counts || busy) return;
    setBusy(true);
    const said = clearText(id, counts, trackerLabel).done;
    try {
      await runClear(id, deps);
      toast.success(said);
    } catch (e) {
      console.error('clearing failed', id, e);
      toast.error('That could not be cleared. Nothing else was changed.');
    } finally {
      setBusy(false);
      setAsking(null);
      void refresh();
    }
  };
  const text = asking && counts ? clearText(asking, counts, trackerLabel) : null;

  return (
    <>
      <Group title="Clear, one thing at a time" note="Each of these asks first and says exactly what goes. None of them signs you out, changes a setting, or touches your tracker.">
        {CLEAR_ORDER.map((id) => {
          const t = counts ? clearText(id, counts, trackerLabel) : null;
          const about = entryOf(clearText(id, EMPTY, null).settingId);
          return (
            <SettingRow key={id} id={about?.id} hint={t && id !== 'all' ? `${about?.hint ?? ''} Now: ${t.count}.` : about?.hint}>
              <Button variant={id === 'all' ? 'secondary' : 'ghost'} disabled={!t || t.empty || busy} onClick={() => setAsking(id)}>
                {t?.empty ? 'Nothing to clear' : clearText(id, EMPTY, null).button}
              </Button>
            </SettingRow>
          );
        })}
      </Group>
      <Dialog
        open={!!text}
        onClose={() => !busy && setAsking(null)}
        title={text?.title}
        width={480}
        footer={
          <>
            <Button variant="ghost" disabled={busy} onClick={() => setAsking(null)}>
              Cancel
            </Button>
            <Button variant="danger" busy={busy} onClick={() => asking && void run(asking)}>
              Clear
            </Button>
          </>
        }
      >
        {text && (
          <>
            <p className="dialog__text">{text.goes}</p>
            <p className="dialog__text">{text.after}</p>
          </>
        )}
      </Dialog>
    </>
  );
}

const EMPTY: ClearCounts = { cached: 0, pictures: 0, ids: 0, notInterested: 0, links: 0, resume: 0, shuffled: 0, searches: 0, asks: 0 };

// ---------- Copy a report ----------

type SaveWindow = Window & { showSaveFilePicker?: (o: unknown) => Promise<{ createWritable: () => Promise<{ write: (d: string) => Promise<void>; close: () => Promise<void> }> }> };

/** Asks where to save a text file, then writes it. False when the person cancelled. */
async function saveText(data: string, name: string): Promise<boolean> {
  const w = window as SaveWindow;
  if (w.showSaveFilePicker) {
    try {
      const handle = await w.showSaveFilePicker({ suggestedName: name, types: [{ description: 'Text', accept: { 'text/plain': ['.txt'] } }] });
      const stream = await handle.createWritable();
      await stream.write(data);
      await stream.close();
      return true;
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') return false;
      throw e;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type: 'text/plain' }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
  return true;
}

const copy = (text: string) => navigator.clipboard?.writeText(text).then(
  () => true,
  () => false,
) ?? Promise.resolve(false);

export function ReportRow() {
  const [report, setReport] = useState<{ text: string; at: number; copied: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const make = async () => {
    setBusy(true);
    try {
      const at = Date.now();
      let log: string | null = null;
      let logError: string | undefined;
      try {
        log = await readLogTail(REPORT_LOG_LINES);
      } catch (e) {
        logError = e instanceof Error ? e.message : 'the log could not be read';
      }
      const text = buildReport({ appVersion: __APP_VERSION__, windows: await windowsVersion(), at, log, logError });
      // On the clipboard at once, and on screen so it can be read before it goes anywhere.
      setReport({ text, at, copied: await copy(text) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <SettingRow id="data.report">
        <Button variant="secondary" icon={<ClipboardCopy size={16} />} busy={busy} onClick={() => void make()}>
          Copy a report
        </Button>
      </SettingRow>
      <Dialog
        open={!!report}
        onClose={() => setReport(null)}
        title={report?.copied ? 'Report copied' : 'Your report'}
        width={720}
        footer={
          <>
            <Button variant="ghost" icon={<FileDown size={16} />} onClick={() => report && void saveText(report.text, reportFileName(report.at)).then((ok) => ok && toast.success('Report saved'), () => toast.error('The report could not be saved.'))}>
              Save as a file…
            </Button>
            <Button variant="secondary" icon={<ClipboardCopy size={16} />} onClick={() => report && void copy(report.text).then((ok) => (ok ? (setReport({ ...report, copied: true }), toast.success('Report copied')) : toast.error('It could not be put on the clipboard. Select the text and copy it, or save it as a file.')))}>
              {report?.copied ? 'Copy again' : 'Copy'}
            </Button>
            <Button variant="primary" onClick={() => setReport(null)}>
              Done
            </Button>
          </>
        }
      >
        {report && (
          <>
            <p className="report__notice">
              {report.copied ? 'It is on the clipboard. ' : ''}
              {REPORT_NOTICE}
            </p>
            <pre className="report" tabIndex={0} aria-label="The report">
              {report.text}
            </pre>
          </>
        )}
      </Dialog>
    </>
  );
}
