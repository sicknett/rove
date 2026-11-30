// Settings → Media servers by itself, for working on it while the rest of the app is mid-change:
// http://localhost:<port>/src/servers/dev/preview.html in a development server. It loads what the
// page reads (profiles, this profile's settings and collections, the servers) the way the app
// does, and nothing else. Not part of a build.

import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '../../styles.css';
import { ServersSection } from '../../screens/settings/servers';
import { useCollections } from '../../state/collections';
import { useProfiles } from '../../state/profiles';
import { useSettings } from '../../state/settings';
import { ToastViewport } from '../../ui/toast';
import { useServers } from '../store';

function Preview() {
  const profile = useProfiles((s) => s.activeId);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void useProfiles.getState().load();
    void useServers.getState().load();
  }, []);
  useEffect(() => {
    if (!profile) return;
    setReady(false);
    void Promise.all([useSettings.getState().load(), useCollections.getState().load()]).then(() => setReady(true));
  }, [profile]);
  return (
    <div className="settings" style={{ display: 'block', padding: '28px 48px', maxWidth: 1100, height: '100%', overflow: 'auto' }}>
      <div className="settings__page">
        <header className="settings__head">
          <div className="settings__head-text">
            <h2 className="settings__heading">Media servers</h2>
          </div>
        </header>
        {ready ? <ServersSection /> : null}
      </div>
      <ToastViewport />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Preview />
  </StrictMode>,
);
