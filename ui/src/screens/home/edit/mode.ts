// Whether Home is being edited. Kept outside Home so its row menus, its empty state and
// Settings → Home layout can all open the editor, and so it is still open after a trip to a
// collection's folders and back.

import { create } from 'zustand';
import { useProfiles } from '../../../state/profiles';

interface HomeEditState {
  editing: boolean;
  /** The row the editor was opened from: it is brought into view and takes the keyboard. */
  from: string | null;
  /** Open "Add a row" straight away. */
  adding: boolean;
  /**
   * Set when editing ends, for Home to act on once as it comes back: the row to show (the last
   * one touched, so the result is in front of the person), or null for the top.
   */
  returnTo: string | null | undefined;
  enter: (from?: string | null, adding?: boolean) => void;
  leave: (returnTo?: string | null) => void;
}

export const useHomeEdit = create<HomeEditState>((set) => ({
  editing: false,
  from: null,
  adding: false,
  returnTo: undefined,
  enter: (from = null, adding = false) => set({ editing: true, from, adding, returnTo: undefined }),
  leave: (returnTo = null) => set({ editing: false, from: null, adding: false, returnTo }),
}));

// Another profile has another Home: it does not open half way through an edit of this one.
useProfiles.subscribe((s, prev) => {
  if (s.activeId !== prev.activeId && useHomeEdit.getState().editing) useHomeEdit.getState().leave();
});
