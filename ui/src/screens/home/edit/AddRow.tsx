// "Add a row": everything that could be a row on Home and is not one now, grouped, searchable,
// each with a line saying what it is. Lists are picked in the Import lists dialog and a search is
// saved in Discover; this hands over to them.

import { useMemo, useState } from 'react';
import { ArrowUpRight, Check, Eye, Plus, Search } from 'lucide-react';
import { canBrowse } from '../../../addons/client';
import { useAddons } from '../../../addons/store';
import { useListProviders } from '../../../lists/providers';
import type { ListProviderId } from '../../../lists/types';
import { tmdb } from '../../../meta/tmdb';
import { useCollections, type CollectionSource } from '../../../state/collections';
import { BUILT_IN_TMDB_KEY, useKeys } from '../../../state/keys';
import { useProfiles } from '../../../state/profiles';
import { useSettings } from '../../../state/settings';
import { Button, Dialog, Segmented, Select, TextField } from '../../../ui/controls';
import { addCandidates, candidateCount, parseTmdbLink, searchCandidates, type AddCandidate, type TmdbChart } from './candidates';
import { rowLine, type PlacedRow } from './rows';

export type CatalogCandidate = Extract<AddCandidate, { kind: 'catalog' }>;

export interface AddRowActions {
  show: (key: string) => void;
  addCatalog: (candidate: CatalogCandidate, genre: string | null) => string;
  /** Adds a row that reads `source`. False when Home has that row already. */
  addSource: (source: CollectionSource, title: string) => boolean;
  addChart: (chart: TmdbChart) => boolean;
  addTmdbList: (type: 'LIST' | 'COLLECTION', id: number, title: string) => boolean;
  smartOn: () => void;
  importFrom: (provider: ListProviderId) => void;
  discover: () => void;
  collection: () => void;
}

/** The whole catalog, where a genre is a choice and not a need. */
const ALL = '';

export function AddRowDialog({ rows, actions, onClose }: { rows: PlacedRow[]; actions: AddRowActions; onClose: () => void }) {
  const addons = useAddons((s) => s.addons);
  // A Kids profile is not offered the catalogs it may not open.
  const profileId = useProfiles((s) => s.activeId);
  const lists = useCollections((s) => s.lists);
  const smartOn = useSettings((s) => s.settings.appearance.smartRows);
  const tmdbKey = useKeys((s) => !!(s.tmdbApiKey ?? BUILT_IN_TMDB_KEY));
  const { providers } = useListProviders();
  const [query, setQuery] = useState('');
  /** What was added while the dialog has been open, newest last. */
  const [added, setAdded] = useState<string[]>([]);
  const [genreOf, setGenreOf] = useState<Record<string, string>>({});

  const groups = useMemo(
    () =>
      addCandidates({
        rows: rows.map(({ def, pref }) => ({ key: def.key, title: pref.customTitle || def.title, detail: rowLine(def), enabled: pref.enabled })),
        addons: addons.filter(canBrowse),
        listSources: lists.map((l) => l.source),
        smart: { on: smartOn, tmdbKey },
        providers,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, addons, lists, smartOn, tmdbKey, providers, profileId],
  );
  const found = useMemo(() => searchCandidates(groups, query), [groups, query]);
  const did = (title: string) => setAdded((a) => [...a, title]);

  const action = (c: AddCandidate) => {
    switch (c.kind) {
      case 'show':
        return (
          <Button size="sm" icon={<Eye size={15} />} onClick={() => (actions.show(c.key), did(c.title))}>
            Show
          </Button>
        );
      case 'smart-on':
        return (
          <Button size="sm" icon={<Plus size={15} />} disabled={!!c.blocked} onClick={() => (actions.smartOn(), did(c.title))}>
            Switch on
          </Button>
        );
      case 'catalog': {
        const options = [...(c.plain ? [{ value: ALL, label: `Every ${c.genreWord}` }] : []), ...c.genres.map((g) => ({ value: g, label: g }))];
        const picked = genreOf[c.id];
        const genre = picked !== undefined && options.some((o) => o.value === picked) ? picked : options[0].value;
        return (
          <>
            {options.length > 1 && <Select className="select--compact addrow__genre" label={`${c.genreWord === 'year' ? 'Year' : 'Genre'} for ${c.title}`} value={genre} options={options} onChange={(g) => setGenreOf((m) => ({ ...m, [c.id]: g }))} />}
            <Button size="sm" icon={<Plus size={15} />} onClick={() => did(actions.addCatalog(c, genre === ALL ? null : genre))}>
              Add
            </Button>
          </>
        );
      }
      case 'tmdb-chart':
        return (
          <Button size="sm" icon={<Plus size={15} />} disabled={!!c.blocked} onClick={() => actions.addChart(c.chart) && did(c.title)}>
            Add
          </Button>
        );
      case 'tmdb-link':
        return null;
      case 'import':
        return (
          <>
            <span className={`addrow__state${c.ready ? '' : ' is-missing'}`}>{c.state}</span>
            <Button size="sm" onClick={() => actions.importFrom(c.provider)}>
              Choose…
            </Button>
          </>
        );
      case 'discover':
        return (
          <Button size="sm" icon={<ArrowUpRight size={15} />} onClick={actions.discover}>
            Open Discover
          </Button>
        );
      case 'collection':
        return (
          <Button size="sm" icon={<Plus size={15} />} onClick={actions.collection}>
            Create
          </Button>
        );
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Add a row"
      width={680}
      footer={
        <>
          <span className={`addrow__said${added.length ? ' is-done' : ''}`} role="status">
            {added.length ? (
              <>
                <Check size={14} className="addrow__tick" />
                {added.length === 1 ? `${added[0]} is on Home now` : `${added.length} added. The last was ${added[added.length - 1]}`}
              </>
            ) : (
              'New rows go near the top of Home, under Continue Watching. A hidden row comes back where it was.'
            )}
          </span>
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div className="addrow">
        <TextField value={query} onChange={setQuery} placeholder="Search by name, addon, genre or service" aria-label="Search what can be added" data-autofocus trailing={<Search size={16} className="field__icon" />} />
        <div className="addrow__body">
          {found.map((g) => (
            <section key={g.id} className="addrow__group" aria-label={g.title}>
              <h3 className="addrow__title">
                {g.title}
                {g.items.length > 3 && <span className="addrow__n">{g.items.length}</span>}
              </h3>
              <ul className="addrow__list">
                {g.items.map((c) => (
                  <li key={c.id} className={`addrow__item${c.kind === 'tmdb-link' ? ' addrow__item--form' : ''}`}>
                    <span className="addrow__text">
                      <span className="addrow__name">{c.title}</span>
                      <span className="addrow__detail">{'blocked' in c && c.blocked ? c.blocked : c.detail}</span>
                    </span>
                    {c.kind === 'tmdb-link' ? !c.blocked && <TmdbLink onAdd={(type, id, name) => (actions.addTmdbList(type, id, name) ? (did(name), true) : false)} /> : <span className="addrow__action">{action(c)}</span>}
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {!candidateCount(found) && <p className="addrow__none">Nothing that can be added matches “{query.trim()}”. Try an addon’s name, a genre, or Trakt.</p>}
        </div>
      </div>
    </Dialog>
  );
}

/**
 * A TMDB list or film collection by its link or number. TMDB is asked once, when Find is
 * pressed, whether it exists and what it is called; the name can be changed before it is added.
 */
function TmdbLink({ onAdd }: { onAdd: (type: 'LIST' | 'COLLECTION', id: number, name: string) => boolean }) {
  const [text, setText] = useState('');
  const [which, setWhich] = useState<'LIST' | 'COLLECTION'>('LIST');
  const [state, setState] = useState<{ status: 'idle' | 'finding' } | { status: 'found'; type: 'LIST' | 'COLLECTION'; id: number; count?: number } | { status: 'failed'; why: string }>({ status: 'idle' });
  const [name, setName] = useState('');
  const parsed = parseTmdbLink(text);
  const type = parsed?.type ?? which;

  const find = async () => {
    if (!parsed) return setState({ status: 'failed', why: 'That is not a themoviedb.org list or collection link, or a number.' });
    setState({ status: 'finding' });
    const word = type === 'LIST' ? 'list' : 'collection';
    try {
      const got = await tmdb<{ name?: string; item_count?: number; parts?: unknown[] }>(`/${word}/${parsed.id}`);
      if (!got?.name) return setState({ status: 'failed', why: `TMDB has no ${word} with the number ${parsed.id}${parsed.type ? '' : `. If it is a ${type === 'LIST' ? 'film collection' : 'list'}, choose that and try again`}.` });
      setName(got.name);
      setState({ status: 'found', type, id: parsed.id, count: got.item_count ?? got.parts?.length });
    } catch {
      setState({ status: 'failed', why: 'TMDB did not answer. Try again in a moment.' });
    }
  };

  const add = () => {
    if (state.status !== 'found') return;
    const title = name.trim() || `TMDB ${state.type === 'LIST' ? 'list' : 'collection'} ${state.id}`;
    if (onAdd(state.type, state.id, title)) {
      setText('');
      setState({ status: 'idle' });
    } else setState({ status: 'failed', why: 'Home already has a row for it.' });
  };
  const onEnter = (run: () => void) => (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    run();
  };

  // Not a form: the choice between list and collection is made of buttons, and in a form each of them would send it.
  if (state.status === 'found')
    return (
      <div className="addrow__form">
        <TextField value={name} onChange={setName} maxLength={80} aria-label="Row name" onKeyDown={onEnter(add)} hint={`Found: a ${state.type === 'LIST' ? 'list' : 'film collection'}${state.count ? ` of ${state.count} titles` : ''}. This is the name its row will have.`} />
        <Button size="sm" variant="primary" icon={<Plus size={15} />} onClick={add}>
          Add
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setState({ status: 'idle' })}>
          Back
        </Button>
      </div>
    );

  return (
    <div className="addrow__form">
      <TextField value={text} onChange={(v) => (setText(v), setState({ status: 'idle' }))} placeholder="themoviedb.org/list/… or a number" aria-label="TMDB list or collection link" onKeyDown={onEnter(() => void find())} error={state.status === 'failed' ? state.why : null} />
      {/* A bare number does not say which of the two it is. */}
      {parsed && !parsed.type && (
        <Segmented
          label="What the number is"
          value={which}
          onChange={setWhich}
          options={[
            { value: 'LIST', label: 'List' },
            { value: 'COLLECTION', label: 'Collection' },
          ]}
        />
      )}
      <Button size="sm" busy={state.status === 'finding'} disabled={!text.trim()} onClick={() => void find()}>
        Find
      </Button>
    </div>
  );
}
