// The handle of a line that can be moved in its list: drag it, click it for top / up / down /
// bottom, or with the keyboard on it press Alt+Up, Alt+Down, Alt+Home or Alt+End. The rows of
// Home's editor, a collection's folders and a folder's sources all move this way.

import { ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpToLine, GripVertical } from 'lucide-react';
import { Menu } from '../../../ui/controls';

interface Props {
  /** What is moved, for screen readers: "Move Spotlight". */
  name: string;
  index: number;
  count: number;
  /** The pointer went down on the handle: the start of a drag (useDragReorder `onPointerDown`). */
  onGrab: (e: React.PointerEvent) => void;
  /** Move it to this place in its list. */
  onMove: (to: number) => void;
  tabIndex?: number;
}

export function Grip({ name, index, count, onGrab, onMove, tabIndex }: Props) {
  const last = count - 1;
  return (
    <Menu
      align="start"
      trigger={(p) => (
        <button
          {...p}
          type="button"
          className="hrow__grip"
          data-act="grip"
          tabIndex={tabIndex}
          aria-label={`Move ${name}, ${index + 1} of ${count}`}
          aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Alt+Home Alt+End"
          title="Drag to move. Click for top and bottom. Alt+↑ and Alt+↓ move it too."
          onPointerDown={onGrab}
          onKeyDown={(e) => {
            if (!e.altKey || e.ctrlKey || e.metaKey) return;
            const to = e.key === 'ArrowUp' ? index - 1 : e.key === 'ArrowDown' ? index + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? last : null;
            if (to === null) return;
            e.preventDefault();
            e.stopPropagation();
            if (to >= 0 && to <= last && to !== index) onMove(to);
          }}
        >
          <GripVertical size={18} />
        </button>
      )}
      items={[
        { label: 'Move to top', icon: <ArrowUpToLine size={16} />, disabled: index === 0, onSelect: () => onMove(0) },
        { label: 'Move up', icon: <ArrowUp size={16} />, disabled: index === 0, onSelect: () => onMove(index - 1) },
        { label: 'Move down', icon: <ArrowDown size={16} />, disabled: index === last, onSelect: () => onMove(index + 1) },
        { label: 'Move to bottom', icon: <ArrowDownToLine size={16} />, disabled: index === last, onSelect: () => onMove(last) },
      ]}
    />
  );
}
