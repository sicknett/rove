// Settings → Metadata: the language of what TMDB says, the rating sources (a key for more of them,
// their order, which are on, whether a click opens the site), the sections of a title page that
// can be left out with the country for Where to watch, and what is kept back about episodes not
// watched yet.

import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react';
import { DEFAULT_RATING_ORDER, formatRating, RATING_SOURCES, ratingOrder, type RatingSourceId } from '../../meta/ratings';
import { regionName, setWatchRegion, useWatchRegion } from '../../meta/region';
import { TMDB_LANGUAGES, tmdbLanguage, watchRegions } from '../../meta/tmdb';
import { useKeys } from '../../state/keys';
import { useSettings } from '../../state/settings';
import { mdblistValidate } from '../../tracking/adapters/mdblist';
import { useTracker } from '../../tracking/sync';
import { Button, Select, Switch, TextField } from '../../ui/controls';
import { toast } from '../../ui/toast';
import { Grip } from '../home/edit/Grip';
import { moved } from '../home/edit/reorder';
import { glide, useDragReorder } from '../home/edit/useDragReorder';
import '../home/edit/edit.css';
import { useTmdbKeyId } from '../shared/parts';
import { RatingMark } from '../title/Ratings';
import { Anchor, Group, SettingRow } from './parts';
import './metadata.css';

/** A score each source might show, to say what its form looks like. */
const SAMPLE: Record<RatingSourceId, number> = { imdb: 7.8, tomatoes: 93, audience: 88, metacritic: 81, tmdb: 78, letterboxd: 3.9, trakt: 82, mal: 8.52 };

export function MetadataSection() {
  const m = useSettings((s) => s.settings.metadata);
  // Read through the checks meta/tmdb makes, so a value saved by hand that TMDB would not take shows as what is really used.
  const language = useSettings(() => tmdbLanguage());
  const set = useSettings((s) => s.set);
  const queries = useQueryClient();
  /**
   * Another language for what TMDB says. Every request made from now on is in it, and its saved
   * answer is filed under it (meta/tmdb). What screens are holding in memory from before is let
   * go, so nothing in the old language stays on show beside the new: all of it but what the
   * addons sent (their catalogs and title pages are in the addon's own language, and are not
   * asked for again on this account).
   */
  const changeLanguage = (next: string) => {
    if (next === tmdbLanguage()) return;
    set('metadata', { language: next });
    void queries.resetQueries({ predicate: (q) => q.queryKey[0] !== 'meta' && q.queryKey[0] !== 'catalog' });
  };
  return (
    <>
      <Group title="Language">
        <SettingRow id="metadata.language">
          <Select label="Titles and descriptions" value={language} options={TMDB_LANGUAGES} onChange={changeLanguage} />
        </SettingRow>
      </Group>

      <Group title="Ratings">
        <KeyRow />
        <SourcesRow />
        <SettingRow id="metadata.ratingLinks">
          <Switch checked={m.ratingLinks} onChange={(v) => set('metadata', { ratingLinks: v })} label="Open rating sites" />
        </SettingRow>
      </Group>

      <Group title="Title page">
        <SettingRow id="metadata.showAbout">
          <Switch checked={m.showAbout} onChange={(v) => set('metadata', { showAbout: v })} label="Show About" />
        </SettingRow>
        <SettingRow id="metadata.showWhereToWatch">
          <Switch checked={m.showWhereToWatch} onChange={(v) => set('metadata', { showWhereToWatch: v })} label="Show Where to watch" />
        </SettingRow>
        <CountryRow />
        <SettingRow id="metadata.showReviews">
          <Switch checked={m.showReviews} onChange={(v) => set('metadata', { showReviews: v })} label="Show Reviews" />
        </SettingRow>
        <SettingRow id="metadata.showVideos">
          <Switch checked={m.showVideos} onChange={(v) => set('metadata', { showVideos: v })} label="Show Videos" />
        </SettingRow>
      </Group>

      <Group title="Episodes">
        <SettingRow id="metadata.hideSpoilers">
          <Switch checked={m.hideSpoilers} onChange={(v) => set('metadata', { hideSpoilers: v })} label="Hide spoilers" />
        </SettingRow>
        <SettingRow id="metadata.hideSpoilerTitles" disabled={m.hideSpoilers ? undefined : 'Needs Hide spoilers.'}>
          <Switch checked={m.hideSpoilerTitles} onChange={(v) => set('metadata', { hideSpoilerTitles: v })} label="Hide episode names" />
        </SettingRow>
        <SettingRow id="metadata.showSpecials">
          <Switch checked={m.showSpecials} onChange={(v) => set('metadata', { showSpecials: v })} label="Show Specials" />
        </SettingRow>
      </Group>
    </>
  );
}

/**
 * The MDBList key ratings are read with. With one, where it comes from; without one, the one
 * place ROVE says that a free key adds the other scores, and a field to paste it into.
 */
function KeyRow() {
  const trackerKey = useTracker((s) => (s.account?.provider === 'mdblist' ? s.account.apiKey : null));
  const saved = useKeys((s) => s.mdblistApiKey);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (trackerKey) return <SettingRow id="metadata.mdblistKey" hint="From your MDBList tracker account." />;

  if (saved) {
    const remove = () => {
      void useKeys.getState().setMdblistApiKey(null);
      toast.info('The MDBList key is removed. Lists from MDBList need it too.', { label: 'Undo', run: () => void useKeys.getState().setMdblistApiKey(saved) });
    };
    return (
      <SettingRow id="metadata.mdblistKey" hint={`Ends in …${saved.slice(-4)}. It also reads your MDBList lists.`}>
        <Button variant="ghost" onClick={remove}>
          Remove
        </Button>
      </SettingRow>
    );
  }

  // MDBList is asked about the key before it is saved (one request), so a mistyped one says so here
  // and not as scores that never appear.
  const save = async () => {
    const key = value.trim();
    if (busy || !key) return;
    setBusy(true);
    setError(null);
    try {
      const accepted = await mdblistValidate(key).catch(() => null);
      if (accepted === null) return setError('MDBList could not be reached to check the key. Try again.');
      if (!accepted) return setError('MDBList did not accept that key. Copy it again from mdblist.com → Preferences → API Access.');
      await useKeys.getState().setMdblistApiKey(key);
      setValue('');
      toast.success('MDBList key saved. Title pages now show more ratings.');
    } catch {
      setError('The key could not be saved.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingRow id="metadata.mdblistKey" stacked>
      <div className="inline-form">
        <TextField value={value} onChange={(v) => (setValue(v), setError(null))} secret placeholder="Free from mdblist.com → Preferences → API Access" error={error} onKeyDown={(e) => e.key === 'Enter' && void save()} />
        <Button variant="primary" busy={busy} disabled={!value.trim()} onClick={() => void save()}>
          Save
        </Button>
      </div>
    </SettingRow>
  );
}

/** The rating sources: drag (or Alt+↑ / Alt+↓ on a handle) to order them, a switch for each. */
function SourcesRow() {
  const saved = useSettings((s) => s.settings.metadata.ratingOrder);
  const off = useSettings((s) => s.settings.metadata.ratingsOff);
  const set = useSettings((s) => s.set);
  const list = useRef<HTMLUListElement>(null);
  const order = ratingOrder(saved);
  const isDefault = order.every((id, i) => id === DEFAULT_RATING_ORDER[i]);

  const place = (id: string, to: number) => {
    const now = ratingOrder(useSettings.getState().settings.metadata.ratingOrder);
    const from = now.indexOf(id as RatingSourceId);
    if (from >= 0 && to !== from) set('metadata', { ratingOrder: moved(now, from, to) });
  };
  const drag = useDragReorder({ list, onDrop: place });
  const move = (id: RatingSourceId, to: number) => {
    glide(list.current, () => place(id, to));
    list.current?.querySelector<HTMLElement>(`[data-bar="${id}"] [data-act="grip"]`)?.focus({ preventScroll: true });
  };
  const toggle = (id: RatingSourceId, on: boolean) => {
    const now = useSettings.getState().settings.metadata.ratingsOff.filter((x) => x !== id && x in RATING_SOURCES);
    set('metadata', { ratingsOff: on ? now : [...now, id] });
  };
  const offNames = order.filter((id) => off.includes(id)).map((id) => RATING_SOURCES[id].name);

  return (
    <>
      <SettingRow id="metadata.ratingOrder" stacked>
        <div className="rating-list__wrap">
          <ul className="source-list rating-list" ref={list}>
            {order.map((id, i) => {
              const s = RATING_SOURCES[id];
              const on = !off.includes(id);
              return (
                <li key={id} className={`source-list__item rating-list__item ${on ? '' : 'is-off'}`} data-bar={id}>
                  <Grip name={s.name} index={i} count={order.length} onGrab={(e) => drag.onPointerDown(e, id)} onMove={(to) => move(id, to)} />
                  <span className="source-list__text">
                    <span>{s.name}</span>
                    <span className="source-list__kind">{id === 'mal' ? 'Anime only' : id === 'letterboxd' ? 'Mostly films' : s.form === 'percent' ? 'A percentage' : `Out of ${s.scale}`}</span>
                  </span>
                  <span className="rating rating-list__sample" aria-hidden>
                    <RatingMark source={id} />
                    <span className="rating__score">{formatRating(id, SAMPLE[id])}</span>
                  </span>
                  <Switch checked={on} onChange={(v) => toggle(id, v)} label={`Show ${s.name}`} />
                </li>
              );
            })}
          </ul>
          <div className="rating-list__foot">
            <Anchor id="metadata.ratingsOff">
              <Button variant="ghost" size="sm" disabled={!offNames.length} onClick={() => set('metadata', { ratingsOff: [] })}>
                Show all sources
              </Button>
            </Anchor>
            <Button variant="ghost" size="sm" icon={<RotateCcw size={15} />} disabled={isDefault} onClick={() => glide(list.current, () => set('metadata', { ratingOrder: [...DEFAULT_RATING_ORDER] }))}>
              Reset the order
            </Button>
          </div>
        </div>
      </SettingRow>
    </>
  );
}

/**
 * The country Where to watch looks services up in: the one Discover's filter and the streaming
 * services on Home use too, so it stays open to change while the section itself is hidden.
 */
function CountryRow() {
  const region = useWatchRegion();
  const keyId = useTmdbKeyId();
  const regions = useQuery({
    queryKey: ['discover', 'regions', keyId],
    queryFn: ({ signal }) => watchRegions(signal),
    enabled: !!keyId,
    staleTime: 24 * 3600 * 1000,
  });
  const known = (regions.data ?? []).map((r) => ({ value: r.iso_3166_1, label: r.english_name }));
  // Until the list arrives (and if it never does) the country in use is still named.
  const options = (known.some((r) => r.value === region) ? known : [{ value: region, label: regionName(region) }, ...known]).sort((a, b) => a.label.localeCompare(b.label));
  return (
    <SettingRow id="metadata.region" disabled={!keyId ? 'Needs a TMDB key.' : undefined}>
      <Select label="Country" value={region} options={options} onChange={(v) => setWatchRegion(v)} />
    </SettingRow>
  );
}
