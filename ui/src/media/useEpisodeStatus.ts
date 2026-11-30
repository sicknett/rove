// A Continue Watching card's episode status (episodesLeft.ts), from the show's episode guide when
// one is already in memory: the one Continue Watching fetched to find the next episode, or the one
// the show's own page loaded. A card never asks for a guide. Without one it shows no badge.
//
// The guides live in the query cache. It is listened to once, for all cards together, and a
// change is passed on only to the cards of the show it is about: a card at rest does nothing.

import { useMemo, useSyncExternalStore } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { watchKey } from '../addons/ids';
import type { Meta } from '../addons/types';
import { episodesOf } from '../data/hooks';
import { useHistory } from '../state/history';
import { episodeStatus, type EpisodeStatus } from './episodesLeft';

/** Whether a query holds a show's metadata (data/hooks `useMeta` and Continue Watching file them as `['meta', 'series', id, …]`), and for which show. */
const showOf = (key: readonly unknown[]): string | null => (key[0] === 'meta' && key[1] === 'series' && typeof key[2] === 'string' ? key[2] : null);

interface Guides {
  /** Show id -> its metadata, for the shows some card has asked about. */
  known: Map<string, Meta | null>;
  listeners: Map<string, Set<() => void>>;
}

const stores = new WeakMap<QueryClient, Guides>();

function guidesOf(client: QueryClient): Guides {
  let g = stores.get(client);
  if (g) return g;
  const made: Guides = { known: new Map(), listeners: new Map() };
  stores.set(client, made);
  client.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'success') return;
    const id = showOf(event.query.queryKey);
    if (!id || !made.listeners.has(id)) return;
    const meta = (event.query.state.data as Meta | null | undefined) ?? null;
    if (!meta || made.known.get(id) === meta) return;
    made.known.set(id, meta);
    made.listeners.get(id)?.forEach((fn) => fn());
  });
  return made;
}

/** The newest metadata in memory for a show, however it was asked for. Looked up once per show; kept current by the listener above. */
function find(client: QueryClient, id: string): Meta | null {
  let best: { at: number; meta: Meta } | null = null;
  for (const q of client.getQueryCache().findAll({ queryKey: ['meta', 'series', id] })) {
    const meta = q.state.data as Meta | null | undefined;
    if (meta && (!best || q.state.dataUpdatedAt > best.at)) best = { at: q.state.dataUpdatedAt, meta };
  }
  return best?.meta ?? null;
}

function useGuide(id: string | undefined): Meta | null {
  const client = useQueryClient();
  const guides = guidesOf(client);
  return useSyncExternalStore(
    (fn) => {
      if (!id) return () => undefined;
      const set = guides.listeners.get(id) ?? new Set();
      guides.listeners.set(id, set);
      set.add(fn);
      return () => {
        set.delete(fn);
        if (!set.size) {
          guides.listeners.delete(id);
          guides.known.delete(id);
        }
      };
    },
    () => {
      if (!id) return null;
      if (!guides.known.has(id)) guides.known.set(id, find(client, id));
      return guides.known.get(id) ?? null;
    },
  );
}

/**
 * What a card that offers `season`×`episode` of a show can say about it, or null when no guide
 * for the show is in memory (or `on` is off: nothing is listened to then).
 */
export function useEpisodeStatus(metaId: string, season: number | undefined, episode: number | undefined, on: boolean): EpisodeStatus | null {
  const meta = useGuide(on && season !== undefined && episode !== undefined ? metaId : undefined);
  // The marks are read only once there is a guide to count them against.
  const marks = useHistory((s) => (meta ? s.watched : null));
  return useMemo(() => {
    if (!meta || !marks) return null;
    return episodeStatus(episodesOf(meta), { season, episode }, (s, e) => !!marks[watchKey(metaId, s, e)], Date.now());
  }, [meta, marks, metaId, season, episode]);
}
