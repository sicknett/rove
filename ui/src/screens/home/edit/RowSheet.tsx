// One row's own page, opened from its line in the editor: its name, whether Home shows it, where
// it comes from, how it is drawn, and (for what the person added) taking it off. Every change is
// made through the editor, so it shows in the list behind at once and Undo covers it.

import { useEffect, useState } from 'react';
import { ArrowUpRight, FolderPen, Trash2 } from 'lucide-react';
import { blockerMessage, sourceBlocker } from '../../../data/sources';
import { navigate } from '../../../nav/router';
import type { RowShape } from '../../../state/homeLayout';
import { Button, Segmented, Sheet, Switch, TextField } from '../../../ui/controls';
import { Group, SettingRow } from '../../settings/parts';
import { describeRow, listKind, rowAbilities, rowShapes, shapeOf, type PlacedRow, type RowDef } from './rows';

export interface RowSheetActions {
  rename: (key: string, name: string | null, byKey: boolean) => void;
  toggle: (key: string, on: boolean) => void;
  banner: (key: string, on: boolean) => void;
  shape: (key: string, shape: RowShape | undefined) => void;
  remove: (key: string) => void;
  removeCollection: (key: string) => void;
}

/** Where a row's titles can be seen in full, if it has such a page. */
function openRow(def: RowDef) {
  if (def.kind === 'catalog') navigate({ name: 'catalog', addonId: def.addon.manifest.id, type: def.catalog.type, catalogId: def.catalog.id, title: def.title });
  else if (def.kind === 'list') navigate({ name: 'list', id: def.list.id });
  else if (def.kind === 'collection') navigate({ name: 'collection', id: def.collection.id });
  else if (def.kind === 'continue') navigate({ name: 'library', tab: 'continue' });
}

const SHAPE_HINT: Record<string, string> = {
  auto: 'The usual look for this kind of row.',
  poster: 'Every folder as a poster tile, whatever shape it was given.',
  wide: 'Every folder as a wide tile, whatever shape it was given.',
  numbered: 'The first ten, each with its place as a large numeral.',
};

/** Why nothing here deletes the row, for the rows that are not the person's to delete. */
function builtIn(def: RowDef): string {
  if (def.kind === 'catalog') return 'This row comes from an addon or media server. It can be hidden; it goes away for good when its addon does.';
  if (def.kind === 'for-you') return 'This row is there while an assistant is connected. It can be hidden.';
  if (def.kind === 'smart') return 'This row is made by ROVE from what you watch. It can be hidden; Settings → Home layout switches all of them off together.';
  return 'This row is part of ROVE. It can be hidden.';
}

export function RowSheet({ row, actions, onClose }: { row: PlacedRow; actions: RowSheetActions; onClose: () => void }) {
  const { def, pref } = row;
  const key = def.key;
  const title = pref.customTitle || def.title;
  const { kind, origin } = describeRow(def);
  const can = rowAbilities(def);
  const shapes = rowShapes(def);
  const shape = shapeOf(def, pref) ?? 'auto';
  const [name, setName] = useState(title);
  // The name was changed from elsewhere (an undo, the list behind): the field follows.
  useEffect(() => setName(title), [title]);
  const blocker = def.kind === 'list' ? sourceBlocker(def.list.source) : null;
  const what = def.kind === 'list' ? listKind(def.list.source) : null;
  const canOpen = def.kind === 'catalog' || def.kind === 'list' || def.kind === 'collection' || def.kind === 'continue';

  return (
    <Sheet open onClose={onClose} title={title} subtitle={[kind, origin].filter(Boolean).join(' · ')} width={520}>
      <Group>
        <SettingRow label="Name" hint={pref.customTitle && pref.customTitle !== def.title ? `Its own name is ${def.title}. Empty the field to go back to it.` : undefined} stacked>
          <TextField value={name} onChange={setName} maxLength={80} placeholder={def.title} aria-label="Row name" onBlur={() => actions.rename(key, name, false)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
        </SettingRow>
        <SettingRow label="Show on Home" hint={pref.enabled ? 'Home shows this row.' : 'Hidden. It keeps its place in the order for when it is shown again.'}>
          <Switch checked={pref.enabled} onChange={(v) => actions.toggle(key, v)} label={`Show ${title} on Home`} />
        </SettingRow>
        {can.banner && (
          <SettingRow label="Use for the banner" hint="The banner takes titles from the starred rows when it has nothing of your own to feature. Two at most works best.">
            <Switch checked={!!pref.hero} onChange={(v) => actions.banner(key, v)} label={`Use ${title} for the banner`} />
          </SettingRow>
        )}
      </Group>

      {shapes.length > 0 && (
        <Group title="Drawn as">
          <SettingRow label={def.kind === 'collection' ? 'Tiles' : 'Cards'} hint={SHAPE_HINT[shape]} stacked>
            <Segmented label="How the row is drawn" value={shape} onChange={(v) => actions.shape(key, v === 'auto' ? undefined : v)} options={shapes} />
          </SettingRow>
        </Group>
      )}

      <Group title="Source">
        <SettingRow label={kind || 'Made for you'} hint={blocker ? `${origin}. ${blockerMessage(blocker).title}: ${blockerMessage(blocker).text}` : origin}>
          {canOpen && (
            <Button variant="secondary" size="sm" icon={<ArrowUpRight size={15} />} onClick={() => (onClose(), openRow(def))}>
              Open
            </Button>
          )}
        </SettingRow>
        {def.kind === 'collection' && (
          <SettingRow label="Folders" hint="The tiles of this row: add, arrange and edit them, and what each one opens.">
            <Button variant="secondary" size="sm" icon={<FolderPen size={15} />} onClick={() => (onClose(), navigate({ name: 'collection-edit', id: def.collection.id }))}>
              Edit folders
            </Button>
          </SettingRow>
        )}
      </Group>

      <Group title={can.remove || def.kind === 'collection' ? 'Remove' : undefined}>
        {can.remove ? (
          <SettingRow label="Remove from Home" hint={what === 'search' ? 'The saved search is taken off Home. Undo puts it back.' : 'The row is taken off Home. Undo puts it back.'}>
            <Button variant="danger" size="sm" icon={<Trash2 size={15} />} onClick={() => (onClose(), actions.remove(key))}>
              Remove
            </Button>
          </SettingRow>
        ) : def.kind === 'collection' ? (
          <SettingRow label="Delete this collection" hint={`The row and its ${def.collection.folders.length} folders leave Home. Undo puts them back.`}>
            <Button variant="danger" size="sm" icon={<Trash2 size={15} />} onClick={() => (onClose(), actions.removeCollection(key))}>
              Delete
            </Button>
          </SettingRow>
        ) : (
          <p className="s-group__note">{builtIn(def)}</p>
        )}
      </Group>
    </Sheet>
  );
}
