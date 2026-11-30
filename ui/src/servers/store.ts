// Connected media servers. Tokens are stored encrypted. A sign-in is for every profile unless it
// was limited to some of them; `servers` is what the open profile uses.

import { create } from 'zustand';
import { secrets } from '../lib/native';
import { useProfiles } from '../state/profiles';
import { rawAdapter } from './adapters';
import { addressesOf, checkAddresses, pickAddress, type AuthState, type ServerStatus } from './addresses';
import { reExchange } from './embyConnect';
import { isAuthFailure, isUnreachable } from './http';
import { currentPlexConnections } from './plex';
import { forgetScan } from './scan';
import type { MediaServer, NewServer, ServerLibrary } from './types';

const DOC = 'servers';

interface ServersState {
  loaded: boolean;
  /** The servers the open profile uses, switched on or not. */
  servers: MediaServer[];
  /** Every saved server, whichever profiles it is for. Settings lists these. */
  all: MediaServer[];
  /** What the last check of each server found. Not saved. */
  status: Record<string, ServerStatus>;
  /** Servers being checked right now. */
  checking: Record<string, boolean>;
  load: () => Promise<void>;
  add: (s: NewServer) => MediaServer;
  update: (id: string, patch: Partial<MediaServer>) => void;
  remove: (id: string) => void;
  /**
   * Puts a removed server back as it was, where it was. Under its own id: Home rows, their
   * layout and titles opened from it are all tied to that id.
   */
  restore: (server: MediaServer, index: number) => void;
  /**
   * Reads the server's libraries again and saves them when they changed. A server that does not
   * answer is first looked for at its other addresses. Rejects when it stays unreachable.
   */
  refresh: (id: string) => Promise<ServerLibrary[]>;
  /**
   * Chooses the address to use from scratch, in the order of preference (local, remote, relay),
   * as when ROVE starts. Resolves with it, or null when none answers (the saved one then stays).
   */
  resolve: (id: string) => Promise<string | null>;
  /**
   * The address in use stopped answering: finds another one that does. Resolves with the server
   * at its new address, or null when there is none (or it was looked for a moment ago).
   */
  failover: (id: string) => Promise<MediaServer | null>;
  /**
   * Asks every address of the server whether it answers, and the one in use whether it still
   * takes the sign-in. `repick` also moves back to the preferred address when that answers
   * again; without it the address in use stays for as long as it answers.
   */
  check: (id: string, opts?: { repick?: boolean }) => Promise<ServerStatus>;
  /** A request found out whether the server still takes the sign-in. */
  noteAuth: (id: string, auth: AuthState) => void;
}

const newId = () => `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

type Identity = Pick<MediaServer, 'kind' | 'url' | 'localUrl' | 'remoteUrl' | 'connections' | 'userId' | 'machineId' | 'token'>;

/**
 * The same server signed in to again by the same person. A server is known by its own id when
 * that is known (its address differs from network to network), else by an address in common. Two
 * people signed in to one server are two sign-ins, so each profile can have its own.
 */
export function sameServer(a: Identity, b: Identity) {
  if (a.kind !== b.kind) return false;
  const sameMachine = a.machineId && b.machineId ? a.machineId === b.machineId : addressesOf(a).some((x) => addressesOf(b).some((y) => x.url === y.url));
  if (!sameMachine) return false;
  // A server that came from a shared setup without its sign-in (lib/shareApply.ts) has no user
  // yet: the first sign-in to it takes its place, under its id.
  if (!a.token || !b.token) return true;
  return !a.userId || !b.userId || a.userId === b.userId;
}

/** Whether a profile uses this sign-in. Profiles that were deleted since do not count. */
export function usedByProfile(s: Pick<MediaServer, 'profiles'>, profileId: string | null, existing: string[]): boolean {
  const limited = (s.profiles ?? []).filter((p) => existing.includes(p));
  return !limited.length || (!!profileId && limited.includes(profileId));
}

function forOpenProfile(all: MediaServer[]): MediaServer[] {
  const p = useProfiles.getState();
  const existing = p.profiles.map((x) => x.id);
  return all.filter((s) => usedByProfile(s, p.activeId, existing));
}

/** Looking for another address again this soon after none was found is pointless. */
const FAILOVER_REST_MS = 20 * 1000;
const moving = new Map<string, Promise<MediaServer | null>>();
const noneFoundAt = new Map<string, number>();

export const useServers = create<ServersState>((set, get) => {
  const save = () => secrets.write(DOC, { version: 1, servers: get().all }).catch((e) => console.error(e));
  /**
   * Every saved server. `servers` may have been set by itself (tests of other parts do), in which
   * case it is all there is.
   */
  const everything = () => {
    const s = get();
    return s.servers.every((x) => s.all.some((y) => y.id === x.id)) ? s.all : s.servers;
  };
  const commit = (all: MediaServer[]) => {
    set({ all, servers: forOpenProfile(all) });
    void save();
  };
  const find = (id: string) => everything().find((x) => x.id === id);

  /** The best address that answers now; for Plex, also among the ones plex.tv lists today. */
  const best = async (server: MediaServer): Promise<{ url: string | null; connections?: MediaServer['connections'] }> => {
    const picked = await pickAddress(server, addressesOf(server));
    if (picked || server.kind !== 'plex') return { url: picked?.url ?? null };
    const listed = await currentPlexConnections(server).catch(() => null);
    if (!listed || JSON.stringify(listed) === JSON.stringify(server.connections ?? [])) return { url: null };
    const again = await pickAddress(server, addressesOf({ ...server, connections: listed }));
    return { url: again?.url ?? null, connections: listed };
  };

  return {
    loaded: false,
    servers: [],
    all: [],
    status: {},
    checking: {},

    async load() {
      const doc = await secrets.read<{ servers: MediaServer[] }>(DOC).catch(() => null);
      const all = doc?.servers ?? [];
      set({ loaded: true, all, servers: forOpenProfile(all) });
      // Each start: the best address first (a laptop may have left home, or come back), then
      // the libraries, which change on the server.
      for (const s of all.filter((x) => x.enabled && x.token)) {
        void get()
          .resolve(s.id)
          .catch(() => null)
          .then(() => get().refresh(s.id))
          .catch(() => undefined);
      }
      void import('./background').then((m) => m.startServerBackground()).catch((e) => console.warn('media server background work did not start', e));
    },

    add(s) {
      const all = everything();
      // Signing in to the same server again replaces it, in place and under the same id; what
      // was chosen for it (track only, its Home row, its profiles) stays unless given anew.
      const existing = all.find((x) => sameServer(x, s));
      const server: MediaServer = {
        ...(existing ? { trackOnly: existing.trackOnly, homeRow: existing.homeRow, homeRowIn: existing.homeRowIn, profiles: existing.profiles } : {}),
        ...s,
        libraries: s.libraries ?? existing?.libraries,
        id: existing?.id ?? newId(),
        addedAt: existing?.addedAt ?? Date.now(),
        enabled: true,
      };
      if (existing) forgetScan(existing.id);
      // The sign-in is new: whatever was found out about the old one no longer holds.
      const status = { ...get().status };
      delete status[server.id];
      set({ status });
      commit(existing ? all.map((x) => (x.id === server.id ? server : x)) : [...all, server]);
      return server;
    },

    restore(server, index) {
      const all = [...everything()];
      if (all.some((x) => x.id === server.id || sameServer(x, server))) return;
      all.splice(Math.max(0, Math.min(all.length, index)), 0, server);
      commit(all);
    },

    async refresh(id) {
      let server = find(id);
      if (!server) throw new Error('That server was removed.');
      let libraries: ServerLibrary[];
      try {
        libraries = await rawAdapter(server.kind).libraries(server);
      } catch (e) {
        // The saved address may belong to another network. Find one that answers here.
        const moved = isUnreachable(e) ? await get().failover(id) : null;
        if (!moved) {
          if (isAuthFailure(e)) get().noteAuth(id, 'refused');
          throw e;
        }
        server = moved;
        libraries = await rawAdapter(server.kind).libraries(server);
      }
      const now = find(id);
      if (now && JSON.stringify(now.libraries) !== JSON.stringify(libraries)) get().update(id, { libraries });
      return libraries;
    },

    async resolve(id) {
      const server = find(id);
      if (!server) return null;
      // One address and no list to choose from: nothing to decide, and nothing to ask.
      if (server.kind !== 'plex' && addressesOf(server).length < 2) return server.url;
      const found = await best(server);
      const patch: Partial<MediaServer> = {};
      if (found.connections) patch.connections = found.connections;
      if (found.url && found.url !== server.url) patch.url = found.url;
      if (Object.keys(patch).length && find(id)) get().update(id, patch);
      return found.url;
    },

    failover(id) {
      const running = moving.get(id);
      if (running) return running;
      if (Date.now() - (noneFoundAt.get(id) ?? 0) < FAILOVER_REST_MS) return Promise.resolve(null);
      const was = find(id)?.url;
      const run = (async () => {
        const url = await get()
          .resolve(id)
          .catch(() => null);
        const now = find(id);
        if (!url || !now || now.url === was) {
          noneFoundAt.set(id, Date.now());
          return null;
        }
        return now;
      })().finally(() => moving.delete(id));
      moving.set(id, run);
      return run;
    },

    async check(id, opts = {}) {
      let server = find(id);
      if (!server) throw new Error('That server was removed.');
      set({ checking: { ...get().checking, [id]: true } });
      try {
        let addresses = await checkAddresses(server, addressesOf(server));
        // Plex: none of the saved addresses answers. plex.tv may list new ones.
        if (server.kind === 'plex' && server.token && !addresses.some((a) => a.ok)) {
          const listed = await currentPlexConnections(server).catch(() => null);
          if (listed && JSON.stringify(listed) !== JSON.stringify(server.connections ?? [])) {
            get().update(id, { connections: listed });
            server = find(id) ?? server;
            addresses = await checkAddresses(server, addressesOf(server));
          }
        }
        const at = server.url;
        const used = addresses.find((a) => a.url === at);
        const first = addresses.find((a) => a.ok);
        // The address in use stays while it answers, unless asked to choose again.
        const inUse = first && (opts.repick || !used?.ok) ? first.url : used?.ok ? used.url : undefined;
        if (inUse && inUse !== server.url) {
          get().update(id, { url: inUse });
          server = find(id) ?? server;
        }
        let auth: AuthState = 'unknown';
        if (inUse && !server.token) auth = 'refused';
        else if (inUse) {
          const read = (s: MediaServer) => rawAdapter(s.kind).libraries(s);
          try {
            let libraries: ServerLibrary[];
            try {
              libraries = await read(server);
            } catch (e) {
              // Emby Connect: the key the token came from may still be good for a new one.
              const again = isAuthFailure(e) ? await reExchange(server).catch(() => null) : null;
              if (!again) throw e;
              get().update(id, again);
              server = find(id) ?? { ...server, ...again };
              libraries = await read(server);
            }
            auth = 'ok';
            if (JSON.stringify(find(id)?.libraries) !== JSON.stringify(libraries)) get().update(id, { libraries });
          } catch (e) {
            auth = isAuthFailure(e) ? 'refused' : 'unknown';
          }
        }
        const status: ServerStatus = { checkedAt: Date.now(), addresses, auth, inUse };
        set({ status: { ...get().status, [id]: status } });
        return status;
      } finally {
        const checking = { ...get().checking };
        delete checking[id];
        set({ checking });
      }
    },

    noteAuth(id, auth) {
      const had = get().status[id];
      if (had?.auth === auth) return;
      set({ status: { ...get().status, [id]: { checkedAt: had?.checkedAt ?? Date.now(), addresses: had?.addresses ?? [], inUse: had?.inUse, auth } } });
    },

    update(id, patch) {
      // Another person's titles under the same id: what was read for the old sign-in is void.
      if (patch.token !== undefined || patch.userId !== undefined) forgetScan(id);
      commit(everything().map((s) => (s.id === id ? { ...s, ...patch } : s)));
    },

    remove(id) {
      forgetScan(id);
      const status = { ...get().status };
      delete status[id];
      set({ status });
      commit(everything().filter((s) => s.id !== id));
    },
  };
});

// Another profile was opened (or one was deleted): the servers in use are that profile's.
useProfiles.subscribe((now, before) => {
  if (now.activeId === before.activeId && now.profiles === before.profiles) return;
  const s = useServers.getState();
  if (!s.all.length) return;
  const servers = forOpenProfile(s.all);
  if (servers.length !== s.servers.length || servers.some((x, i) => x !== s.servers[i])) useServers.setState({ servers });
});

/** One of the open profile's servers. */
export function serverById(id: string): MediaServer | undefined {
  return useServers.getState().servers.find((s) => s.id === id);
}

/** A saved server, whether or not the open profile uses it. */
export function savedServer(id: string): MediaServer | undefined {
  const s = useServers.getState();
  return s.all.find((x) => x.id === id) ?? s.servers.find((x) => x.id === id);
}

/** The open profile's servers that are switched on. */
export function enabledServers(): MediaServer[] {
  return useServers.getState().servers.filter((s) => s.enabled);
}
