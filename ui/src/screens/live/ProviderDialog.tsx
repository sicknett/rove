// Adding a TV provider, or changing one: an M3U playlist address (with up to two guide addresses
// of one's own), or an Xtream sign-in. A new provider is only kept once its channels have been
// read, so a wrong address or sign-in is found here and not later.

import { useEffect, useState } from 'react';
import { secretOf, useProviders } from '../../live/providers';
import { refreshChannels, refreshGuide, removeProvider, signInXtream, stopReading } from '../../live/refresh';
import { failureText } from '../../live/source';
import { useLive } from '../../live/state';
import type { Provider, ProviderKind, ProviderSecret } from '../../live/types';
import { loginFromUrl, normalizeServer, outputFor } from '../../live/xtream';
import { Button, Dialog, Segmented, Switch, TextField } from '../../ui/controls';
import { toast } from '../../ui/toast';

interface Props {
  open: boolean;
  /** The provider being changed; none to add one. */
  edit?: Provider;
  onClose: (saved?: Provider) => void;
}

const isWeb = (v: string) => /^https?:\/\/[^\s/]+/i.test(v.trim());

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

export function ProviderDialog({ open, edit, onClose }: Props) {
  const [kind, setKind] = useState<ProviderKind>('m3u');
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [guide1, setGuide1] = useState('');
  const [guide2, setGuide2] = useState('');
  const [server, setServer] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [output, setOutput] = useState<'ts' | 'm3u8'>('ts');
  const [fullGuide, setFullGuide] = useState(false);
  const [userAgent, setUserAgent] = useState('');
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const progress = useLive((s) => (busy ? s.busy[busy] : undefined));

  // Each opening starts from the provider being changed, or from an empty form.
  useEffect(() => {
    if (!open) return;
    const s: ProviderSecret = edit ? secretOf(edit.id) : {};
    setKind(edit?.kind ?? 'm3u');
    setName(edit?.name ?? '');
    setUrl(s.url ?? '');
    setGuide1(s.epgUrls?.[0] ?? '');
    setGuide2(s.epgUrls?.[1] ?? '');
    setServer(s.server ?? '');
    setUsername(s.username ?? '');
    setPassword(s.password ?? '');
    setOutput(edit?.output ?? 'ts');
    setFullGuide(!!edit?.fullGuide);
    setUserAgent(edit?.userAgent ?? '');
    setMore(!!edit?.userAgent || !!edit?.fullGuide || edit?.output === 'm3u8');
    setBusy(null);
    setError(null);
  }, [open, edit]);

  const pasted = kind === 'm3u' ? loginFromUrl(url) : null;
  const guides = [guide1, guide2].map((g) => g.trim()).filter(Boolean);
  const ready = kind === 'm3u' ? isWeb(url) && guides.every(isWeb) : !!normalizeServer(server) && !!username.trim() && !!password;

  const close = () => {
    if (busy) stopReading(busy);
    else onClose();
  };

  const save = async () => {
    if (!ready || busy) return;
    setError(null);
    const ua = userAgent.trim() || undefined;
    const secret: ProviderSecret = kind === 'm3u' ? { url: url.trim(), epgUrls: guides } : { server: normalizeServer(server), username: username.trim(), password };
    const label = name.trim() || hostOf(secret.url ?? secret.server ?? '') || (kind === 'm3u' ? 'Playlist' : 'Xtream');
    const store = useProviders.getState();
    try {
      if (edit) {
        const before = secretOf(edit.id);
        const sameAddress = kind === 'm3u' ? before.url === secret.url : before.server === secret.server && before.username === secret.username && before.password === secret.password;
        const sameGuide = JSON.stringify(before.epgUrls ?? []) === JSON.stringify(secret.epgUrls ?? []) && !!edit.fullGuide === fullGuide;
        let account = edit.account;
        if (kind === 'xtream' && !sameAddress) {
          setBusy(edit.id);
          account = await signInXtream({ server: secret.server!, username: secret.username!, password: secret.password! }, ua);
        }
        // What the playlist itself named as its guide is kept while the address is the same.
        store.update(edit.id, { name: label, userAgent: ua, output: kind === 'xtream' ? outputFor(account, output) : undefined, fullGuide: kind === 'xtream' ? fullGuide : undefined, account }, { ...secret, listedEpgUrls: sameAddress ? before.listedEpgUrls : undefined });
        if (!sameAddress || ua !== edit.userAgent) {
          setBusy(edit.id);
          await refreshChannels(edit.id);
        }
        if (!sameAddress || !sameGuide) void refreshGuide(edit.id, true).catch((e) => toast.error(`${label}: ${failureText(e)}`));
        onClose(useProviders.getState().providers.find((p) => p.id === edit.id));
        return;
      }
      let account;
      if (kind === 'xtream') {
        setBusy('sign-in');
        account = await signInXtream({ server: secret.server!, username: secret.username!, password: secret.password! }, ua);
      }
      const added = store.add({ kind, name: label, userAgent: ua, output: kind === 'xtream' ? outputFor(account, output) : undefined, fullGuide: kind === 'xtream' ? fullGuide : undefined, account }, secret);
      setBusy(added.id);
      try {
        await refreshChannels(added.id);
      } catch (e) {
        // Nothing half-added is left behind.
        await removeProvider(added.id);
        throw e;
      }
      const now = useProviders.getState().providers.find((p) => p.id === added.id);
      toast.success(`${label} added: ${(now?.channelCount ?? 0).toLocaleString()} channels`);
      // The guide can take a while; it is read while the channels are already there to watch.
      void refreshGuide(added.id).catch((e) => toast.error(`${label}: the guide could not be read. ${failureText(e)}`));
      onClose(now ?? added);
    } catch (e) {
      setError(failureText(e));
    } finally {
      setBusy(null);
    }
  };

  const onEnter = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') void save();
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      title={edit ? `Change ${edit.name}` : 'Add a TV provider'}
      width={560}
      dismissable={!busy}
      footer={
        <>
          <span className="live-form__note" style={{ flex: 1 }} role="status">
            {busy ? (progress ?? (busy === 'sign-in' ? 'Signing in…' : 'Reading channels…')) : ''}
          </span>
          <Button variant="ghost" onClick={close}>
            {busy ? 'Stop' : 'Cancel'}
          </Button>
          <Button variant="primary" busy={!!busy} disabled={!ready} onClick={() => void save()}>
            {edit ? 'Save' : 'Add'}
          </Button>
        </>
      }
    >
      <div className="live-form">
        {!edit && (
          <Segmented
            label="Kind of provider"
            value={kind}
            onChange={(k) => (setKind(k), setError(null))}
            options={[
              { value: 'm3u', label: 'M3U playlist' },
              { value: 'xtream', label: 'Xtream sign-in' },
            ]}
          />
        )}
        {kind === 'm3u' ? (
          <>
            <TextField label="Playlist address" value={url} onChange={setUrl} placeholder="https://example.com/playlist.m3u" secret={!!edit} data-autofocus onKeyDown={onEnter} hint="The M3U link your provider gave you. It is stored encrypted for your Windows account, as it usually carries your sign-in." />
            {pasted && !edit && (
              <p className="live-form__note">
                This looks like an Xtream link.{' '}
                <button
                  type="button"
                  onClick={() => {
                    setKind('xtream');
                    setServer(pasted.server);
                    setUsername(pasted.username);
                    setPassword(pasted.password);
                  }}
                >
                  Add it as an Xtream sign-in
                </button>{' '}
                to get the provider’s own categories, a guide for each channel and catch-up.
              </p>
            )}
            <TextField label="Guide address (optional)" value={guide1} onChange={setGuide1} placeholder="https://example.com/guide.xml.gz" onKeyDown={onEnter} error={guide1.trim() && !isWeb(guide1) ? 'A guide address starts with http:// or https://' : null} hint={edit?.listedGuides ? `Left empty, the guide the playlist names is used (${edit.listedGuides} named).` : 'An XMLTV guide. Left empty, the guide the playlist itself names is used.'} />
            {(guide1.trim() || guide2.trim()) && <TextField label="Second guide address (optional)" value={guide2} onChange={setGuide2} placeholder="https://example.com/more.xml" onKeyDown={onEnter} error={guide2.trim() && !isWeb(guide2) ? 'A guide address starts with http:// or https://' : null} />}
          </>
        ) : (
          <>
            <TextField label="Server" value={server} onChange={setServer} placeholder="http://example.com:8080" data-autofocus onKeyDown={onEnter} />
            <TextField label="Username" value={username} onChange={setUsername} onKeyDown={onEnter} />
            <TextField label="Password" value={password} onChange={setPassword} secret onKeyDown={onEnter} hint="Stored encrypted for your Windows account." />
          </>
        )}
        <TextField label="Name (optional)" value={name} onChange={setName} placeholder={kind === 'm3u' ? 'My playlist' : 'My provider'} onKeyDown={onEnter} />
        {more ? (
          <>
            {kind === 'xtream' && (
              <>
                <div className="live-form__row">
                  <span className="live-form__row-text">
                    Stream format
                    <span>MPEG-TS starts fastest. Choose HLS if channels stutter or will not start.</span>
                  </span>
                  <Segmented label="Stream format" value={output} onChange={setOutput} options={[{ value: 'ts', label: 'MPEG-TS' }, { value: 'm3u8', label: 'HLS' }]} />
                </div>
                <div className="live-form__row">
                  <span className="live-form__row-text">
                    Download the whole guide
                    <span>Fills the guide for every channel at once and lets search find any programme. Off asks the server only about the channels on screen.</span>
                  </span>
                  <Switch checked={fullGuide} onChange={setFullGuide} label="Download the whole guide" />
                </div>
              </>
            )}
            <TextField label="Player name sent to the provider (optional)" value={userAgent} onChange={setUserAgent} placeholder="VLC/3.0.20 LibVLC/3.0.20" onKeyDown={onEnter} hint="Only for a provider that refuses players it does not know: the user agent it expects." />
          </>
        ) : (
          <button type="button" className="live-form__more" onClick={() => setMore(true)}>
            More options
          </button>
        )}
        {error && (
          <p className="live-form__error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}

/** A small dialog that asks for one name. */
export function NameDialog({ open, title, label, initial, confirm, hint, allowEmpty, onSubmit, onClose }: { open: boolean; title: string; label: string; initial: string; confirm: string; hint?: string; allowEmpty?: boolean; onSubmit: (name: string) => void; onClose: () => void }) {
  const [value, setValue] = useState(initial);
  useEffect(() => {
    if (open) setValue(initial);
  }, [open, initial]);
  const ok = allowEmpty || !!value.trim();
  const submit = () => {
    if (!ok) return;
    onSubmit(value.trim());
    onClose();
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      width={440}
      footer={
        <>
          <span style={{ flex: 1 }} />
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!ok} onClick={submit}>
            {confirm}
          </Button>
        </>
      }
    >
      <TextField label={label} value={value} onChange={setValue} data-autofocus hint={hint} onKeyDown={(e) => e.key === 'Enter' && submit()} />
    </Dialog>
  );
}
