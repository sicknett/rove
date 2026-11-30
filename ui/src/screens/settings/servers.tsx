// Settings → Media servers: the servers with their state right now, how this profile uses their
// libraries, and the ways to add one (by address, with a Plex account, through Emby Connect).

import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, Pencil, RefreshCw, Trash2 } from 'lucide-react';
import { send } from '../../bridge';
import { useScreen } from '../../nav/router';
import { serverAdapter } from '../../servers';
import { ADDRESS_TIMEOUT_MS, addressFields, addressLine, addressesOf, pickAddress, statusSummary, typedAddresses, type AddressCheck, type ServerStatus } from '../../servers/addresses';
import { connectServer, connectServers, connectSignIn, type ConnectAccount, type ConnectServerChoice } from '../../servers/embyConnect';
import { hasServerRow, serverRowId, setServerRow, useHasServerRow } from '../../servers/homeRow';
import { ServerError } from '../../servers/http';
import { probeServer, signInWithPassword, startQuickConnect, type PublicInfo, type QuickConnectCode } from '../../servers/jellyfin';
import { ensureLibraryIndexes, readLibrary, useLibrary, type IndexInfo } from '../../servers/library';
import { currentPlexConnections, plexAccount, plexServers, startPlexSignIn, type PlexPin, type PlexServerChoice } from '../../servers/plex';
import { sameServer, useServers } from '../../servers/store';
import { SERVER_KIND_NAMES, type MediaServer, type NewServer, type ServerKind, type ServerLibrary } from '../../servers/types';
import { useCollections } from '../../state/collections';
import { useProfiles, type Profile } from '../../state/profiles';
import { useSettings } from '../../state/settings';
import { Button, Segmented, Switch, TextField } from '../../ui/controls';
import { toast } from '../../ui/toast';
import { ago, count, hostOf } from './format';
import { Group, SettingRow } from './parts';

/** What is chosen once for the servers being added, and can be changed per server afterwards. */
interface AddOptions {
  trackOnly: boolean;
  /** Only the open profile uses the sign-in. */
  onlyMe: boolean;
}

/** Saves a signed-in server with its libraries, and says so only as far as it went. */
async function addServer(s: NewServer, opts: AddOptions, quiet = false): Promise<MediaServer> {
  const libraries: ServerLibrary[] | null = await serverAdapter(s.kind)
    .libraries({ ...s, id: 'new', enabled: true, addedAt: 0 })
    .catch(() => null);
  const profile = useProfiles.getState().activeId;
  const saved = useServers.getState().add({ ...s, ...(libraries ? { libraries } : {}), trackOnly: opts.trackOnly, profiles: opts.onlyMe && profile ? [profile] : undefined });
  // Its state shows at once, without waiting for the page to be opened again.
  void useServers
    .getState()
    .check(saved.id)
    .catch(() => undefined);
  if (quiet) return saved;
  if (!libraries) toast.info(`${s.name} added, but its libraries could not be read. Use Refresh to try again.`);
  else if (!libraries.length) toast.info(`${s.name} added. It has no movie or show libraries yet.`);
  else toast.success(`${s.name} added. Its libraries are on Home now.`);
  return saved;
}

const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/** Every server that is switched on and signed in is asked whether it answers. */
function checkAll(repick: boolean) {
  const store = useServers.getState();
  return Promise.all(store.all.filter((s) => s.enabled && s.token).map((s) => store.check(s.id, { repick }).catch(() => undefined)));
}

export function ServersSection() {
  const servers = useServers((s) => s.all);
  const checking = useServers((s) => Object.keys(s.checking).length > 0);
  const lastChecked = useServers((s) => Object.values(s.status).reduce((latest, x) => Math.max(latest, x.checkedAt), 0));
  const { active } = useScreen();
  // Each time this page comes to the front, not on a timer.
  useEffect(() => {
    if (active) void checkAll(false);
  }, [active]);

  return (
    <>
      <Group
        id="servers.list"
        title="Your servers"
        note="Titles on your servers show up on Home, in Search and as sources next to your addons, so the same movie or episode is one title whether it comes from a server or an addon. ROVE plays the original file directly. Sign-ins are stored encrypted for your Windows account."
      >
        {servers.length === 0 && <SettingRow label="No servers yet" hint="Add a Jellyfin, Emby, Silo or Plex server below." />}
        {servers.length > 0 && (
          <SettingRow id="servers.status" hint={`Each address of each server is asked whether it answers when this page opens and when you press Refresh. ${lastChecked ? `Last asked ${ago(lastChecked)}.` : 'Not asked yet.'}`}>
            <Button variant="secondary" icon={<RefreshCw size={16} className={checking ? 'spin' : ''} />} disabled={checking} onClick={() => void checkAll(true)}>
              Refresh
            </Button>
          </SettingRow>
        )}
        {servers.map((s, i) => (
          <ServerRow key={s.id} server={s} index={i} />
        ))}
      </Group>
      <LibraryGroup />
      <AddServer />
    </>
  );
}

// ---------- One server ----------

function profilesLine(server: MediaServer, profiles: Profile[]): string | null {
  if (profiles.length < 2) return null;
  const names = profiles.filter((p) => (server.profiles ?? []).includes(p.id)).map((p) => p.name);
  return names.length ? `Only for ${names.join(' and ')}` : null;
}

function AddressLines({ status }: { status: ServerStatus }) {
  return (
    <>
      {status.addresses.map((a: AddressCheck) => (
        <span key={a.url} className={`srv-address ${a.ok ? '' : 'is-down'}`}>
          {addressLine(a, { inUse: a.ok && a.url === status.inUse })} <span className="srv-address__host">({hostOf(a.url)})</span>
        </span>
      ))}
    </>
  );
}

function ServerRow({ server, index }: { server: MediaServer; index: number }) {
  const [editing, setEditing] = useState(false);
  const status = useServers((s) => s.status[server.id]);
  const checking = useServers((s) => !!s.checking[server.id]);
  const profiles = useProfiles((s) => s.profiles);
  const store = useServers.getState();
  const libs = server.libraries ?? [];
  const state = statusSummary(server, status, checking);
  const facts = [server.userName ? `Signed in as ${server.userName}` : null, libs.length ? libs.map((l) => l.name).join(', ') : 'No libraries found', profilesLine(server, profiles), server.trackOnly ? 'Watch state stays out of ROVE' : null].filter(Boolean);

  const remove = () => {
    // Its row on Home goes with it, and comes back with it.
    const row = useCollections.getState().saved.find((c) => c.id === serverRowId(server.id));
    store.remove(server.id);
    toast.info(`${server.name} removed`, {
      label: 'Undo',
      run: () => {
        useServers.getState().restore(server, index);
        if (row && !hasServerRow(server.id)) useCollections.getState().merge([row]);
      },
    });
  };

  return (
    <>
      <SettingRow
        label={`${server.name} · ${SERVER_KIND_NAMES[server.kind]}`}
        hint={
          <span className="srv-lines">
            <span className="srv-state">
              <span className={`srv-dot srv-dot--${state.tone}`} aria-hidden />
              {state.text}
            </span>
            {server.enabled && status && status.addresses.length > 0 && <AddressLines status={status} />}
            <span>{facts.join(' · ')}</span>
          </span>
        }
      >
        <Switch
          checked={server.enabled}
          onChange={(v) => {
            store.update(server.id, { enabled: v });
            // Switched on: say at once whether it can be used.
            if (v && server.token) void useServers.getState().check(server.id).catch(() => undefined);
          }}
          label={`Use ${server.name}`}
        />
        <Button variant="ghost" icon={<Pencil size={16} />} aria-expanded={editing} onClick={() => setEditing((v) => !v)}>
          {editing ? 'Close' : 'Edit'}
        </Button>
        <Button variant="ghost" icon={<Trash2 size={16} />} onClick={remove}>
          Remove
        </Button>
      </SettingRow>
      {editing && <EditServer server={server} refused={state.tone === 'bad' && (status?.auth === 'refused' || !server.token)} />}
    </>
  );
}

const indexLine = (info: IndexInfo | undefined, reading: boolean, failed: string | undefined) =>
  reading
    ? 'Reading the library…'
    : info
      ? `${count(info.movies, 'film')} and ${count(info.shows, 'show')}, read ${ago(info.at)}.${failed ? ` The last try failed: ${failed}` : ''}`
      : failed
        ? `Could not be read: ${failed}`
        : 'Not read yet. It is read once one of the library switches below needs it.';

function EditServer({ server, refused }: { server: MediaServer; refused: boolean }) {
  const store = useServers.getState();
  const profiles = useProfiles((s) => s.profiles);
  const fields = addressFields(server);
  const [name, setName] = useState(server.name);
  const [local, setLocal] = useState(fields.local);
  const [remote, setRemote] = useState(fields.remote);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasRow = useHasServerRow(server.id);
  const info = useLibrary((s) => s.info[server.id]);
  const reading = useLibrary((s) => !!s.reading[server.id]);
  const failed = useLibrary((s) => s.failed[server.id]);
  const plex = server.kind === 'plex';
  const changed = name.trim() !== server.name || (!plex && (local.trim() !== fields.local || remote.trim() !== fields.remote));

  const save = async () => {
    if (busy) return;
    setError(null);
    const patch: Partial<MediaServer> = { name: name.trim() || server.name };
    setBusy(true);
    try {
      if (!plex) {
        const typed = typedAddresses(local, remote);
        const next = [typed.localUrl, typed.remoteUrl].filter((u): u is string => !!u);
        if (!next.length) return setError('A server needs at least one address.');
        // An address that does not answer from here may still be right (a remote address often
        // cannot be reached from inside the network). One where another server answers is not.
        for (const url of next.filter((u) => !addressesOf(server).some((a) => a.url === u))) {
          const wrong = await serverAdapter(server.kind)
            .ping(server, url, ADDRESS_TIMEOUT_MS.remote)
            .then(
              () => false,
              (e) => e instanceof ServerError && e.reason === 'not-server',
            );
          if (wrong) return setError(`${hostOf(url)} answers, but it is not ${server.name}. The addresses were not changed.`);
        }
        patch.localUrl = typed.localUrl;
        patch.remoteUrl = typed.remoteUrl;
        if (!next.includes(server.url)) patch.url = next[0];
      }
      store.update(server.id, patch);
      await store.check(server.id, { repick: true }).catch(() => undefined);
      toast.success(`${patch.name} saved`);
    } finally {
      setBusy(false);
    }
  };

  const askPlex = async () => {
    setBusy(true);
    try {
      const listed = await currentPlexConnections(server);
      if (!listed) return toast.info(`Plex did not list ${server.name} for this sign-in. Its saved addresses stay.`);
      store.update(server.id, { connections: listed });
      await store.check(server.id, { repick: true }).catch(() => undefined);
      toast.success(`${server.name}: ${count(listed.length, 'address', 'addresses')} from Plex`);
    } finally {
      setBusy(false);
    }
  };

  const toggleProfile = (id: string) => {
    const now = (server.profiles ?? []).filter((p) => profiles.some((x) => x.id === p));
    const next = now.includes(id) ? now.filter((p) => p !== id) : [...now, id];
    // Every profile ticked is the same as no limit at all.
    store.update(server.id, { profiles: next.length && next.length < profiles.length ? next : undefined });
  };

  const setRow = async (on: boolean) => {
    const done = await setServerRow(server.id, on).catch(() => false);
    if (on && !done) toast.info(`${server.name} has no libraries or collections to show yet, so there is no row to add.`);
    else if (on) toast.success(`${server.name} is a row on Home now. Edit Home moves, renames or hides it.`);
  };

  const counts = { local: 0, remote: 0, relay: 0 };
  for (const a of addressesOf(server)) counts[a.kind]++;

  return (
    <div className="srv-edit">
      <SettingRow label={plex ? 'Name' : 'Name and addresses'} hint={error ?? (plex ? 'The name ROVE shows for this server.' : 'The name ROVE shows, and where the server is. The local address is tried first each time ROVE starts; the remote one is used when it does not answer.')} stacked>
        <div className="inline-form inline-form--wrap">
          <TextField value={name} onChange={setName} placeholder="Name" aria-label="Server name" />
          {!plex && <TextField value={local} onChange={setLocal} placeholder="Local address, http://192.168.1.20:8096" aria-label="Local address" />}
          {!plex && <TextField value={remote} onChange={setRemote} placeholder="Remote address (optional), https://media.example.com" aria-label="Remote address" />}
          <Button variant="primary" busy={busy} disabled={!changed || !name.trim()} onClick={() => void save()}>
            Save
          </Button>
        </div>
      </SettingRow>
      {plex && (
        <SettingRow label="Addresses" hint={`Plex lists them: ${count(counts.local, 'local address', 'local addresses')}, ${counts.remote} remote, ${counts.relay} through Plex’s relay. A server’s addresses change when it or its router restarts.`}>
          <Button variant="secondary" busy={busy} onClick={() => void askPlex()}>
            Ask Plex again
          </Button>
        </SettingRow>
      )}
      <SettingRow label="Track only with my tracking service" hint="ROVE then leaves this server’s own watched marks and resume points alone: its Continue row and its progress bars are not shown, and what you play is not reported to it.">
        <Switch checked={!!server.trackOnly} onChange={(v) => store.update(server.id, { trackOnly: v })} label={`Track only with my tracking service on ${server.name}`} />
      </SettingRow>
      <SettingRow label="Its own row on Home" hint="One row with this server’s libraries, collections and playlists as tiles, in the server’s order. Edit Home moves, renames or hides it like any row.">
        <Switch checked={!!server.homeRow && hasRow} onChange={(v) => void setRow(v)} label={`A row on Home for ${server.name}`} />
      </SettingRow>
      {profiles.length > 1 && (
        <SettingRow label="Profiles that use this sign-in" hint="None ticked means every profile. To give each profile its own account on this server, sign in once per account and tick who uses which." stacked>
          <div className="chips">
            {profiles.map((p) => {
              const on = (server.profiles ?? []).includes(p.id);
              return (
                <button key={p.id} type="button" role="checkbox" aria-checked={on} className={`chip chip--sm ${on ? 'is-on' : ''}`} onClick={() => toggleProfile(p.id)}>
                  {on && <Check size={13} strokeWidth={3} />}
                  {p.name}
                </button>
              );
            })}
          </div>
        </SettingRow>
      )}
      <SettingRow label="Library index" hint={indexLine(info, reading, failed)}>
        <Button variant="secondary" icon={<RefreshCw size={16} className={reading ? 'spin' : ''} />} disabled={reading || !server.enabled || !server.token} onClick={() => void readLibrary(server.id)}>
          Read again
        </Button>
      </SettingRow>
      {plex ? <PlexAgain server={server} refused={refused} /> : <PasswordAgain server={server} refused={refused} />}
    </div>
  );
}

/** Jellyfin, Emby, Silo: the same server signed in to again, in place. */
function PasswordAgain({ server, refused }: { server: MediaServer; refused: boolean }) {
  const [user, setUser] = useState(server.userName ?? '');
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signIn = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const fresh = await signInWithPassword(server.url, server.kind, user.trim(), pass, server.name);
      // A sign-in made with a password stands by itself: no Emby Connect key behind it any more.
      useServers.getState().update(server.id, { token: fresh.token, userId: fresh.userId, userName: fresh.userName, connect: undefined });
      setPass('');
      await useServers.getState().check(server.id).catch(() => undefined);
      toast.success(`Signed in to ${server.name} again`);
    } catch (e) {
      setError(errorText(e, 'Sign-in failed.'));
    } finally {
      setBusy(false);
    }
  };
  const hint = error ?? (refused ? 'The server no longer takes the saved sign-in. Sign in again to keep using it.' : server.connect ? 'With the server’s own username and password. Or add it again through Emby Connect below: it takes this server’s place.' : 'For a changed password, or to use another account on this server.');
  return (
    <SettingRow label="Sign in again" hint={hint} stacked>
      <div className="inline-form inline-form--wrap">
        <TextField value={user} onChange={setUser} placeholder="Username" aria-label="Username" />
        <TextField value={pass} onChange={setPass} placeholder="Password" aria-label="Password" secret onKeyDown={(e) => e.key === 'Enter' && user.trim() && void signIn()} />
        <Button variant={refused ? 'primary' : 'secondary'} busy={busy} disabled={!user.trim()} onClick={() => void signIn()}>
          Sign in
        </Button>
      </div>
    </SettingRow>
  );
}

/** Runs a Plex sign-in in the browser and resolves with the account's token, or a reason it has none. */
function usePlexPin() {
  const [pin, setPin] = useState<PlexPin | null>(null);
  const live = useRef<PlexPin | null>(null);
  useEffect(() => () => live.current?.cancel(), []);
  const run = async (): Promise<{ token: string } | { error: string | null }> => {
    const p = await startPlexSignIn();
    live.current = p;
    setPin(p);
    send({ t: 'open-external', url: p.authUrl });
    const end = await p.done;
    // Another sign-in took this one's place while it waited.
    if (live.current !== p) return { error: null };
    live.current = null;
    setPin(null);
    if (end.status === 'approved') return { token: end.token };
    return { error: end.status === 'expired' ? 'The sign-in ran out before it was approved. Try again.' : null };
  };
  const cancel = () => {
    live.current?.cancel();
    live.current = null;
    setPin(null);
  };
  return { pin, run, cancel };
}

function PlexWaiting({ pin, onCancel }: { pin: PlexPin; onCancel: () => void }) {
  return (
    <SettingRow label="Approve ROVE in your browser" hint="Plex opened in your browser. Sign in there and allow ROVE; this carries on by itself. Your Plex password never passes through ROVE." stacked>
      <div className="device-code">
        <Button variant="secondary" icon={<ExternalLink size={16} />} onClick={() => send({ t: 'open-external', url: pin.authUrl })}>
          Open Plex again
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </SettingRow>
  );
}

/** Plex: a new token for this server, from the account that is signed in to in the browser. */
function PlexAgain({ server, refused }: { server: MediaServer; refused: boolean }) {
  const { pin, run, cancel } = usePlexPin();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signIn = async () => {
    setBusy(true);
    setError(null);
    try {
      const got = await run();
      if ('error' in got) return setError(got.error);
      const [account, list] = await Promise.all([plexAccount(got.token).catch(() => ({ id: undefined, name: undefined })), plexServers(got.token)]);
      const found = list.find((c) => c.machineId === server.machineId);
      if (!found) return setError(`That Plex account cannot see ${server.name}.`);
      useServers.getState().update(server.id, { token: found.token, connections: found.connections, userId: account.id, userName: account.name });
      await useServers.getState().check(server.id, { repick: true }).catch(() => undefined);
      toast.success(`Signed in to ${server.name} again`);
    } catch (e) {
      setError(errorText(e, 'Could not reach Plex.'));
    } finally {
      setBusy(false);
    }
  };
  if (pin) return <PlexWaiting pin={pin} onCancel={cancel} />;
  return (
    <SettingRow label="Sign in again" hint={error ?? (refused ? 'The server no longer takes the saved sign-in. Sign in with Plex again to keep using it.' : 'For another Plex account, or after Plex signed this PC out.')}>
      <Button variant={refused ? 'primary' : 'secondary'} busy={busy} onClick={() => void signIn()}>
        Sign in with Plex
      </Button>
    </SettingRow>
  );
}

// ---------- How this profile uses the libraries ----------

function LibraryGroup() {
  const lib = useSettings((s) => s.settings.servers);
  const set = useSettings((s) => s.set);
  const servers = useServers((s) => s.servers);
  const info = useLibrary((s) => s.info);
  const reading = useLibrary((s) => s.reading);
  const profiles = useProfiles((s) => s.profiles);
  const open = useProfiles((s) => s.profiles.find((p) => p.id === s.activeId));
  const inUse = servers.filter((s) => s.enabled && s.token);
  const change = (patch: Partial<typeof lib>) => {
    set('servers', patch);
    // The index is read as soon as something needs it, not at the next start.
    if (patch.badge || patch.onlyMine || patch.artwork) void ensureLibraryIndexes();
  };
  const index = useMemo(() => {
    if (!inUse.length) return 'No server is switched on.';
    if (inUse.some((s) => reading[s.id])) return 'Reading your libraries…';
    const known = inUse.map((s) => info[s.id]).filter((x): x is IndexInfo => !!x);
    if (!known.length) return 'Your libraries have not been read yet. They are read once one of these is switched on, and then again when that is more than six hours old.';
    // Counted per server (under each server's Edit): a title on two servers is one title here.
    return `${known.length === inUse.length ? (inUse.length === 1 ? 'Your library has' : 'Your libraries have') : `${known.length} of your ${inUse.length} libraries have`} been read, last ${ago(Math.min(...known.map((x) => x.at)))}. Read again when that is more than six hours old and one of these is on.`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inUse.map((s) => s.id).join(','), info, reading]);
  const none = inUse.length ? null : 'Switch a server on first.';

  return (
    <Group title="Library" note={`${profiles.length > 1 ? `These are ${open?.name ?? 'this profile'}’s own; other profiles keep theirs. ` : ''}${index}`}>
      <SettingRow id="servers.search">
        <Switch checked={lib.search} onChange={(v) => change({ search: v })} label="Search media servers" />
      </SettingRow>
      <SettingRow id="servers.badge" disabled={none}>
        <Switch checked={lib.badge} onChange={(v) => change({ badge: v })} label="Mark titles that are on a server" />
      </SettingRow>
      <SettingRow id="servers.onlyMine" disabled={none}>
        <Switch checked={lib.onlyMine} onChange={(v) => change({ onlyMine: v })} label="Only show my servers’ content" />
      </SettingRow>
      <SettingRow id="servers.artwork" disabled={none}>
        <Switch checked={lib.artwork} onChange={(v) => change({ artwork: v })} label="Use the server’s artwork" />
      </SettingRow>
    </Group>
  );
}

// ---------- Adding ----------

type Way = ServerKind | 'connect';

const WAYS: { value: Way; label: string }[] = [
  { value: 'jellyfin', label: 'Jellyfin' },
  { value: 'emby', label: 'Emby' },
  { value: 'connect', label: 'Emby Connect' },
  { value: 'silo', label: 'Silo' },
  { value: 'plex', label: 'Plex' },
];

const WAY_HINTS: Record<Way, string> = {
  jellyfin: 'By address: sign in with your username and password, or Quick Connect where the server has it on.',
  emby: 'By address: sign in with your username and password on that server.',
  connect: 'With your Emby Connect account: ROVE lists the servers linked to it, with their addresses.',
  silo: 'Silo servers speak the same language as Jellyfin.',
  plex: 'With your Plex account: ROVE lists the servers it can see, with every address of each.',
};

function AddServer() {
  const [way, setWay] = useState<Way>('jellyfin');
  const [trackOnly, setTrackOnly] = useState(false);
  const [onlyMe, setOnlyMe] = useState(false);
  const profiles = useProfiles((s) => s.profiles);
  const open = useProfiles((s) => s.profiles.find((p) => p.id === s.activeId));
  const options: AddOptions = { trackOnly, onlyMe: onlyMe && profiles.length > 1 };
  return (
    <Group id="servers.add" title="Add a server">
      <SettingRow label="Server type" hint={WAY_HINTS[way]} stacked>
        <Segmented label="Server type" value={way} onChange={setWay} options={WAYS} />
      </SettingRow>
      <SettingRow id="servers.trackOnly">
        <Switch checked={trackOnly} onChange={setTrackOnly} label="Track only with my tracking service" />
      </SettingRow>
      {profiles.length > 1 && (
        <SettingRow label={`Only for ${open?.name ?? 'this profile'}`} hint="Other profiles then do not see the server you add, and can sign in to it with accounts of their own.">
          <Switch checked={onlyMe} onChange={setOnlyMe} label="Only for this profile" />
        </SettingRow>
      )}
      {way === 'plex' ? <PlexSignIn options={options} /> : way === 'connect' ? <EmbyConnectSignIn options={options} /> : <AddressSignIn key={way} kind={way} options={options} />}
    </Group>
  );
}

interface Found extends PublicInfo {
  /** The address that answered: the sign-in goes there. */
  url: string;
  localUrl?: string;
  remoteUrl?: string;
  /** Typed, and did not answer from here. */
  silent?: string;
}

function AddressSignIn({ kind, options }: { kind: ServerKind; options: AddOptions }) {
  const [local, setLocal] = useState('');
  const [remote, setRemote] = useState('');
  const [info, setInfo] = useState<Found | null>(null);
  const [user, setUser] = useState('');
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [qc, setQc] = useState<QuickConnectCode | null>(null);
  const live = useRef<QuickConnectCode | null>(null);
  useEffect(() => () => live.current?.cancel(), []);
  const typed = local.trim() || remote.trim();

  const check = async () => {
    // Enter held, or pressed again while the first try is still out, is one try.
    if (busy || !typed) return;
    setBusy(true);
    setError(null);
    try {
      const addresses = typedAddresses(local, remote);
      const asked = [addresses.localUrl, addresses.remoteUrl].filter((u): u is string => !!u);
      const answers = await Promise.all(asked.map((url) => probeServer(url, kind).then((found) => ({ url, found, error: null as unknown }), (e: unknown) => ({ url, found: null as PublicInfo | null, error: e }))));
      // The local address first: the sign-in goes to the first one that answered.
      const up = answers.filter((a) => a.found);
      if (!up.length) return setError(errorText(answers[0]?.error, 'Nothing answered at that address.'));
      if (up.length === 2 && up[0].found!.id && up[1].found!.id && up[0].found!.id !== up[1].found!.id) return setError('These two addresses are two different servers. Add each one by itself.');
      const first = up[0];
      setInfo({ ...first.found!, kind: kind === 'silo' ? 'silo' : first.found!.kind, url: first.url, ...addresses, silent: answers.find((a) => !a.found)?.url });
    } finally {
      setBusy(false);
    }
  };

  const whole = (signedIn: NewServer): NewServer => ({ ...signedIn, localUrl: info?.localUrl, remoteUrl: info?.remoteUrl, machineId: info?.id });
  const clear = () => {
    setInfo(null);
    setLocal('');
    setRemote('');
    setUser('');
    setPass('');
  };

  const signIn = async () => {
    // One sign-in at a time: a second one would leave a second session open on the server.
    if (!info || busy) return;
    setBusy(true);
    setError(null);
    try {
      await addServer(whole(await signInWithPassword(info.url, info.kind, user.trim(), pass, info.name)), options);
      clear();
    } catch (e) {
      setError(errorText(e, 'Sign-in failed.'));
    } finally {
      setBusy(false);
    }
  };

  const quickConnect = async () => {
    if (!info) return;
    setError(null);
    try {
      const code = await startQuickConnect(info.url, info.kind, info.name);
      live.current = code;
      setQc(code);
      const result = await code.done;
      if (live.current !== code) return;
      live.current = null;
      setQc(null);
      if (result) {
        await addServer(whole(result), options);
        clear();
      } else setError('Quick Connect timed out. Try again.');
    } catch (e) {
      setQc(null);
      setError(errorText(e, 'Quick Connect is not available on this server.'));
    }
  };

  if (!info)
    return (
      <SettingRow label="Server address" hint={error ?? 'The address on your home network, for example http://192.168.1.20:8096, and if the server can be reached from outside, that address too. One of the two is enough.'} stacked>
        <div className="inline-form inline-form--wrap">
          <TextField value={local} onChange={setLocal} placeholder="Local address, http://192.168.1.20:8096" aria-label="Local address" onKeyDown={(e) => e.key === 'Enter' && void check()} />
          <TextField value={remote} onChange={setRemote} placeholder="Remote address (optional), https://media.example.com" aria-label="Remote address" onKeyDown={(e) => e.key === 'Enter' && void check()} />
          <Button variant="primary" busy={busy} disabled={!typed} onClick={() => void check()}>
            Continue
          </Button>
        </div>
      </SettingRow>
    );

  if (qc)
    return (
      <SettingRow label={`Enter this code in ${info.name}`} hint="In the server's web app: your profile → Quick Connect. ROVE carries on by itself once you approve it." stacked>
        <div className="device-code">
          <span className="device-code__value">{qc.code}</span>
          <Button variant="secondary" icon={<Copy size={16} />} onClick={() => void navigator.clipboard?.writeText(qc.code).then(() => toast.success('Code copied'))}>
            Copy
          </Button>
          <Button variant="secondary" icon={<ExternalLink size={16} />} onClick={() => send({ t: 'open-external', url: `${info.url}/web/#/quickconnect` })}>
            Open {info.name}
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              qc.cancel();
              live.current = null;
              setQc(null);
            }}
          >
            Cancel
          </Button>
        </div>
      </SettingRow>
    );

  return (
    <>
      <SettingRow
        label={`${info.name} · ${SERVER_KIND_NAMES[info.kind]}${info.version ? ` ${info.version}` : ''}`}
        hint={info.silent ? `Answered at ${hostOf(info.url)}. ${hostOf(info.silent)} did not answer from here; it is saved too, and used when the other one cannot be reached.` : `Answered at ${hostOf(info.url)}.`}
      >
        <Button variant="ghost" onClick={() => setInfo(null)}>
          Change address
        </Button>
      </SettingRow>
      <SettingRow label="Sign in" hint={error ?? (info.kind === 'silo' ? 'Silo profiles sign in as user#profile.' : undefined)} stacked>
        <div className="inline-form inline-form--wrap">
          <TextField value={user} onChange={setUser} placeholder="Username" aria-label="Username" />
          <TextField value={pass} onChange={setPass} placeholder="Password" aria-label="Password" secret onKeyDown={(e) => e.key === 'Enter' && user.trim() && void signIn()} />
          <Button variant="primary" busy={busy} disabled={!user.trim()} onClick={() => void signIn()}>
            Sign in
          </Button>
          {info.quickConnect && (
            <Button variant="secondary" onClick={() => void quickConnect()}>
              Use Quick Connect
            </Button>
          )}
        </div>
      </SettingRow>
    </>
  );
}

/** Rows to tick, as the list pickers have them. */
function Picks<T>({ items, keyOf, title, detail, picked, onToggle }: { items: T[]; keyOf: (x: T) => string; title: (x: T) => string; detail: (x: T) => string; picked: Set<string>; onToggle: (key: string) => void }) {
  return (
    <ul className="pick-list srv-picks">
      {items.map((x) => {
        const key = keyOf(x);
        const on = picked.has(key);
        return (
          <li key={key}>
            <button type="button" role="checkbox" aria-checked={on} className={`pick-row ${on ? 'is-on' : ''}`} onClick={() => onToggle(key)}>
              <span className="pick-row__tick" aria-hidden>
                {on && <Check size={14} strokeWidth={3} />}
              </span>
              <span className="pick-row__text">
                <span className="pick-row__title">{title(x)}</span>
                <span className="pick-row__detail">{detail(x)}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

const toggled = (set: Set<string>, key: string) => {
  const next = new Set(set);
  if (!next.delete(key)) next.add(key);
  return next;
};

/** "Den and Attic added", and what could not be: said once, for however many were picked. */
function sayAdded(added: string[], failed: string[]) {
  const names = (list: string[]) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list[0]);
  if (added.length && !failed.length) toast.success(`${names(added)} added. ${added.length > 1 ? 'Their' : 'Its'} libraries are on Home now.`);
  else if (added.length) toast.info(`${names(added)} added. ${names(failed)} could not be added.`);
}

function PlexSignIn({ options }: { options: AddOptions }) {
  const { pin, run, cancel } = usePlexPin();
  const [account, setAccount] = useState<{ id?: string; name?: string }>({});
  const [choices, setChoices] = useState<PlexServerChoice[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const existing = useServers((s) => s.all);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const got = await run();
      if ('error' in got) return setError(got.error);
      const [who, list] = await Promise.all([plexAccount(got.token).catch(() => ({ id: undefined, name: undefined })), plexServers(got.token)]);
      if (!list.length) return setError('This Plex account has no servers.');
      setAccount(who);
      setChoices(list);
      // One server: it is what was come for. Several: the person says which.
      setPicked(new Set(list.length === 1 ? [list[0].machineId] : []));
    } catch (e) {
      setError(errorText(e, 'Could not reach Plex.'));
    } finally {
      setBusy(false);
    }
  };

  const add = async () => {
    if (!choices || busy) return;
    setBusy(true);
    setError(null);
    const added: string[] = [];
    const silent: string[] = [];
    try {
      for (const c of choices.filter((x) => picked.has(x.machineId))) {
        const base = { kind: 'plex' as const, name: c.name, machineId: c.machineId, connections: c.connections, url: c.connections[0]?.uri ?? '' };
        const at = await pickAddress(base, addressesOf(base));
        if (!at) silent.push(c.name);
        // A server that does not answer right now is added all the same: its addresses are
        // known, and it is found as soon as it is up.
        await addServer({ ...base, url: at?.url ?? base.url, token: c.token, userId: account.id, userName: account.name }, options, true);
        added.push(c.name);
      }
      sayAdded(added, []);
      if (silent.length) setError(`${silent.join(' and ')} did not answer at any address just now. ${silent.length > 1 ? 'They are' : 'It is'} added, and used as soon as ${silent.length > 1 ? 'they answer' : 'it answers'}.`);
      setPicked(new Set());
    } catch (e) {
      setError(errorText(e, 'That server could not be added.'));
    } finally {
      setBusy(false);
    }
  };

  if (pin) return <PlexWaiting pin={pin} onCancel={cancel} />;

  if (choices) {
    const known = (c: PlexServerChoice) => existing.some((s) => sameServer(s, { kind: 'plex', url: '', token: c.token, machineId: c.machineId, userId: account.id }));
    const n = choices.filter((c) => picked.has(c.machineId)).length;
    return (
      <SettingRow label={account.name ? `${account.name}’s Plex servers` : 'Your Plex servers'} hint={error ?? 'Tick the ones to add. Each comes with every address Plex knows for it.'} stacked>
        <Picks
          items={choices}
          keyOf={(c) => c.machineId}
          title={(c) => c.name}
          detail={(c) => `${c.owned ? 'Your server' : c.owner ? `Shared by ${c.owner}` : 'Shared with you'} · ${count(c.connections.length, 'address', 'addresses')}${known(c) ? ' · already added, adding again updates it' : ''}`}
          picked={picked}
          onToggle={(key) => setPicked((p) => toggled(p, key))}
        />
        <div className="inline-form">
          <Button variant="primary" busy={busy} disabled={!n} onClick={() => void add()}>
            {n > 1 ? `Add ${n} servers` : 'Add server'}
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => setChoices(null)}>
            Done
          </Button>
        </div>
      </SettingRow>
    );
  }

  return (
    <SettingRow label="Sign in with Plex" hint={error ?? 'Your browser opens plex.tv to approve ROVE. No address to type, and your Plex password never passes through ROVE.'}>
      <Button variant="primary" busy={busy} onClick={() => void start()}>
        Sign in
      </Button>
    </SettingRow>
  );
}

function EmbyConnectSignIn({ options }: { options: AddOptions }) {
  const [name, setName] = useState('');
  const [pass, setPass] = useState('');
  const [account, setAccount] = useState<ConnectAccount | null>(null);
  const [choices, setChoices] = useState<ConnectServerChoice[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const signIn = async () => {
    if (busy || !name.trim() || !pass) return;
    setBusy(true);
    setError(null);
    try {
      const who = await connectSignIn(name.trim(), pass);
      const list = await connectServers(who);
      // The password has done its work: it is not kept, here or anywhere.
      setPass('');
      if (!list.length) return setError('No servers are linked to this Emby Connect account. A server’s owner links one under Users → Emby Connect.');
      setAccount(who);
      setChoices(list);
      setPicked(new Set(list.length === 1 ? [list[0].systemId] : []));
    } catch (e) {
      setError(errorText(e, 'Could not reach Emby Connect.'));
    } finally {
      setBusy(false);
    }
  };

  const add = async () => {
    if (!account || busy) return;
    setBusy(true);
    setError(null);
    const added: string[] = [];
    const failed: string[] = [];
    let why = '';
    for (const c of choices.filter((x) => picked.has(x.systemId))) {
      try {
        await addServer(await connectServer(account, c), options, true);
        added.push(c.name);
      } catch (e) {
        failed.push(c.name);
        why = errorText(e, `${c.name} could not be added.`);
      }
    }
    sayAdded(added, failed);
    if (failed.length) setError(why);
    setPicked(new Set());
    setBusy(false);
  };

  if (account) {
    const n = choices.filter((c) => picked.has(c.systemId)).length;
    return (
      <SettingRow label={account.name ? `${account.name}’s Emby servers` : 'Your Emby servers'} hint={error ?? 'Tick the ones to add. ROVE asks each for a sign-in of its own; your Emby Connect password is not kept.'} stacked>
        <Picks
          items={choices}
          keyOf={(c) => c.systemId}
          title={(c) => c.name}
          detail={(c) => [c.localUrl ? `Local ${hostOf(c.localUrl)}` : null, c.remoteUrl ? `Remote ${hostOf(c.remoteUrl)}` : null].filter(Boolean).join(' · ')}
          picked={picked}
          onToggle={(key) => setPicked((p) => toggled(p, key))}
        />
        <div className="inline-form">
          <Button variant="primary" busy={busy} disabled={!n} onClick={() => void add()}>
            {n > 1 ? `Add ${n} servers` : 'Add server'}
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => setAccount(null)}>
            Done
          </Button>
        </div>
      </SettingRow>
    );
  }

  return (
    <SettingRow label="Sign in to Emby Connect" hint={error ?? 'The name or email and the password of your Emby Connect account (not a server’s). They go to connect.emby.media only.'} stacked>
      <div className="inline-form inline-form--wrap">
        <TextField value={name} onChange={setName} placeholder="Emby Connect name or email" aria-label="Emby Connect name or email" />
        <TextField value={pass} onChange={setPass} placeholder="Password" aria-label="Emby Connect password" secret onKeyDown={(e) => e.key === 'Enter' && void signIn()} />
        <Button variant="primary" busy={busy} disabled={!name.trim() || !pass} onClick={() => void signIn()}>
          Sign in
        </Button>
      </div>
    </SettingRow>
  );
}
