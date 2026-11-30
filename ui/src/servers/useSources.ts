// Addons plus media servers, for screens that list catalogs (Home, Search, Home settings).

import { useMemo } from 'react';
import { useAddons } from '../addons/store';
import type { InstalledAddon } from '../addons/types';
import { useSettings } from '../state/settings';
import { serverAsAddon } from '.';
import { useServers } from './store';

export function useCatalogSources(): InstalledAddon[] {
  const addons = useAddons((s) => s.addons);
  // The open profile's servers only: a sign-in can be limited to some profiles.
  const servers = useServers((s) => s.servers);
  // Each server's search catalog exists only while "Search media servers" is on.
  const search = useSettings((s) => s.settings.servers.search);
  return useMemo(() => [...addons, ...servers.filter((s) => s.enabled).map((s) => serverAsAddon(s, { search }))], [addons, servers, search]);
}
