// The adapters as they are: each call goes to the address and with the token of the server it is
// given. Everything outside this folder uses `serverAdapter` (index.ts), which adds what a call
// needs around it: the address in use, the next address when that one stops answering, and the
// "track only with my tracking service" choice.

import { jellyfinAdapter } from './jellyfin';
import { plexAdapter } from './plex';
import type { ServerAdapter, ServerKind } from './types';

const adapters: Partial<Record<ServerKind, ServerAdapter>> = { jellyfin: jellyfinAdapter, emby: jellyfinAdapter, silo: jellyfinAdapter, plex: plexAdapter };

export function registerServerAdapter(a: ServerAdapter, ...also: ServerKind[]) {
  adapters[a.kind] = a;
  for (const k of also) adapters[k] = a;
}

export function rawAdapter(kind: ServerKind): ServerAdapter {
  const a = adapters[kind];
  if (!a) throw new Error(`${kind} is not supported`);
  return a;
}
