// Choosing the streaming services a person has (Settings): the ones chosen as chips that can be
// taken off, a box to search TMDB's list of services for their country, and the matches under it.
// Names only: no service's artwork is shown.
//
// The list is asked for when the box is first used (two requests, one for films and one for
// shows, the same ones Discover's "where to watch" filter makes and shares the answers of). The
// chosen services are kept with their names, so showing them asks for nothing.

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, Plus, X } from 'lucide-react';
import { regionName, useWatchRegion } from '../meta/region';
import { watchProviders } from '../meta/tmdb';
import { BUILT_IN_TMDB_KEY, tmdbKeyId, useKeys } from '../state/keys';
import { useSettings } from '../state/settings';
import { TextField } from '../ui/controls';
import { matchServices, mergeServices, readServices, SERVICES_MAX, toggleService, type Service } from './services';
import './services.css';

/** Matches listed under the box. The biggest services come first, so the first screenful is what most people look for. */
const SHOWN = 18;
const DAY = 24 * 3600 * 1000;

export function ServicesPicker() {
  const saved = useSettings((s) => s.settings.homeRows.services);
  const set = useSettings((s) => s.set);
  const region = useWatchRegion();
  const keyId = useKeys((s) => {
    const key = s.tmdbApiKey ?? BUILT_IN_TMDB_KEY;
    return key ? tmdbKeyId(key) : null;
  });
  const [text, setText] = useState('');
  // Nothing is asked for until the person turns to the box.
  const [asked, setAsked] = useState(false);
  const chosen = useMemo(() => readServices(saved), [saved]);

  // The keys Discover's filter uses, so whichever of the two is opened first pays for both.
  const films = useQuery({ queryKey: ['discover', 'providers', 'movie', region, keyId], queryFn: ({ signal }) => watchProviders('movie', region, signal), enabled: asked && !!keyId, staleTime: DAY });
  const shows = useQuery({ queryKey: ['discover', 'providers', 'tv', region, keyId], queryFn: ({ signal }) => watchProviders('tv', region, signal), enabled: asked && !!keyId, staleTime: DAY });
  const all = useMemo(() => mergeServices(films.data, shows.data), [films.data, shows.data]);
  const matches = useMemo(() => matchServices(all, text), [all, text]);
  const loading = asked && (films.isLoading || shows.isLoading);
  const failed = asked && !loading && !all.length && (films.isError || shows.isError);
  const full = chosen.length >= SERVICES_MAX;

  const toggle = (s: Service) => set('homeRows', { services: toggleService(chosen, s) });
  const country = regionName(region);

  return (
    <div className="services">
      {chosen.length > 0 && (
        <ul className="services__chosen" aria-label="Services you have">
          {chosen.map((s) => (
            <li key={s.id} className="chip chip--removable is-on">
              {s.name}
              <button type="button" aria-label={`Remove ${s.name}`} title={`Remove ${s.name}`} onClick={() => toggle(s)}>
                <X size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <TextField
        value={text}
        onChange={(v) => (setText(v), setAsked(true))}
        onFocus={() => setAsked(true)}
        placeholder={`Search the services in ${country}`}
        aria-label={`Search the streaming services in ${country}`}
        disabled={!keyId}
      />
      {asked && (
        <div className="services__found" role="group" aria-label={`Streaming services in ${country}`}>
          {loading && <span className="services__note">Looking up the services in {country}…</span>}
          {failed && (
            <span className="services__note">
              TMDB did not answer.{' '}
              <button type="button" className="s-link" onClick={() => (void films.refetch(), void shows.refetch())}>
                Try again
              </button>
            </span>
          )}
          {!loading && !failed && all.length > 0 && !matches.length && <span className="services__note">No service in {country} is called that.</span>}
          {matches.slice(0, SHOWN).map((s) => {
            const on = chosen.some((x) => x.id === s.id);
            return (
              <button key={s.id} type="button" className={`chip chip--sm ${on ? 'is-on' : ''}`} aria-pressed={on} disabled={!on && full} onClick={() => toggle(s)}>
                {on ? <Check size={13} /> : <Plus size={13} />}
                {s.name}
              </button>
            );
          })}
          {matches.length > SHOWN && <span className="services__note">{matches.length - SHOWN} more: type a name to find one.</span>}
        </div>
      )}
      {full && <span className="services__note">{SERVICES_MAX} is the most that can be chosen.</span>}
    </div>
  );
}
