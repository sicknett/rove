// What runs for the media servers while ROVE is open, started once the servers have loaded:
// the library index (library.ts) and the rows on Home (homeRow.ts). Loaded on its own, after
// the store, so nothing that only talks to a server has to carry these along.

import { startServerRows } from './homeRow';
import { startLibraryIndex } from './library';

export function startServerBackground() {
  startLibraryIndex();
  startServerRows();
}
