// The TV providers someone has added, shared by every profile like addons and media servers.
// What can be read by anyone is a document; addresses and sign-ins are a secret (encrypted for
// this Windows user), because a playlist address usually carries the sign-in in it.

import { create } from 'zustand';
import { docs, secrets } from '../lib/native';
import { newProviderId, type Provider, type ProviderSecret } from './types';

const DOC = 'live-providers';

interface ProvidersState {
  loaded: boolean;
  /** The saved providers could not be read: nothing is shown as "no providers yet", and nothing is saved over them. */
  loadFailed: boolean;
  providers: Provider[];
  secrets: Record<string, ProviderSecret>;
  load: () => Promise<void>;
  add: (p: Omit<Provider, 'id' | 'addedAt' | 'enabled'>, secret: ProviderSecret) => Provider;
  /** Changes what is saved about a provider. `secret` replaces its addresses and sign-in. */
  update: (id: string, patch: Partial<Omit<Provider, 'id'>>, secret?: ProviderSecret) => void;
  remove: (id: string) => void;
  /** Puts a removed provider back where it was, under its own id (favourites hang on it). */
  restore: (p: Provider, secret: ProviderSecret, index: number) => void;
  /** Moves a provider to another place in the order. */
  move: (id: string, to: number) => void;
}

let loading: Promise<void> | null = null;

export const useProviders = create<ProvidersState>((set, get) => {
  const saveDoc = () => {
    if (get().loadFailed) return;
    docs.write(DOC, { version: 1, providers: get().providers }).catch((e) => console.error('could not save the TV providers', e));
  };
  const saveSecrets = () => {
    if (get().loadFailed) return;
    secrets.write(DOC, { version: 1, byId: get().secrets }).catch((e) => console.error('could not save the TV provider sign-ins', e));
  };
  return {
    loaded: false,
    loadFailed: false,
    providers: [],
    secrets: {},

    load() {
      if (get().loaded) return Promise.resolve();
      loading ??= (async () => {
        try {
          const [doc, secret] = await Promise.all([docs.read<{ providers?: Provider[] }>(DOC), secrets.read<{ byId?: Record<string, ProviderSecret> }>(DOC)]);
          const providers = (doc?.providers ?? []).filter((p) => p && typeof p.id === 'string' && (p.kind === 'm3u' || p.kind === 'xtream'));
          set({ loaded: true, loadFailed: false, providers, secrets: secret?.byId ?? {} });
        } catch (e) {
          console.error('could not read the TV providers', e);
          set({ loaded: true, loadFailed: true });
        } finally {
          loading = null;
        }
      })();
      return loading;
    },

    add(p, secret) {
      const provider: Provider = { ...p, id: newProviderId(), addedAt: Date.now(), enabled: true };
      set({ providers: [...get().providers, provider], secrets: { ...get().secrets, [provider.id]: secret } });
      saveDoc();
      saveSecrets();
      return provider;
    },

    update(id, patch, secret) {
      if (!get().providers.some((p) => p.id === id)) return;
      set({ providers: get().providers.map((p) => (p.id === id ? { ...p, ...patch } : p)) });
      saveDoc();
      if (secret) {
        set({ secrets: { ...get().secrets, [id]: secret } });
        saveSecrets();
      }
    },

    remove(id) {
      const rest = { ...get().secrets };
      delete rest[id];
      set({ providers: get().providers.filter((p) => p.id !== id), secrets: rest });
      saveDoc();
      saveSecrets();
    },

    restore(p, secret, index) {
      if (get().providers.some((x) => x.id === p.id)) return;
      const providers = [...get().providers];
      providers.splice(Math.max(0, Math.min(providers.length, index)), 0, p);
      set({ providers, secrets: { ...get().secrets, [p.id]: secret } });
      saveDoc();
      saveSecrets();
    },

    move(id, to) {
      const providers = [...get().providers];
      const from = providers.findIndex((p) => p.id === id);
      if (from < 0) return;
      const [p] = providers.splice(from, 1);
      providers.splice(Math.max(0, Math.min(providers.length, to)), 0, p);
      set({ providers });
      saveDoc();
    },
  };
});

export const providerById = (id: string) => useProviders.getState().providers.find((p) => p.id === id);
export const secretOf = (id: string): ProviderSecret => useProviders.getState().secrets[id] ?? {};

/** The host of a provider's address, to tell providers apart on screen. Never the path or the sign-in. */
export function providerHost(secret: ProviderSecret | undefined): string {
  const url = secret?.server ?? secret?.url;
  if (!url) return '';
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}
