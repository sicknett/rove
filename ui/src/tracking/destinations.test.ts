import { describe, expect, it } from 'vitest';
import { dueOnFocus, favouritesChoices, favouritesTarget, sameTarget, syncPlan, syncPlanLine, watchlistChoices, watchlistTarget, type SyncEvery } from './destinations';

describe('where the watchlist is kept', () => {
  it('follows the tracker by default, whichever one it is', () => {
    expect(watchlistTarget('tracker', { tracker: 'trakt', mdblistKey: null })).toEqual({ kind: 'tracker', id: 'trakt' });
    expect(watchlistTarget('tracker', { tracker: 'pmdb', mdblistKey: 'k' })).toEqual({ kind: 'tracker', id: 'pmdb' });
  });

  it('stays on this PC when that is chosen, or when the place chosen is not connected', () => {
    expect(watchlistTarget('device', { tracker: 'trakt', mdblistKey: 'k' })).toEqual({ kind: 'device' });
    // "The tracker" with none connected, MDBList with no key: nothing to send to.
    expect(watchlistTarget('tracker', { tracker: null, mdblistKey: 'k' })).toEqual({ kind: 'device' });
    expect(watchlistTarget('mdblist', { tracker: 'trakt', mdblistKey: null })).toEqual({ kind: 'device' });
  });

  it('goes to MDBList with the key saved for lists while another service is the tracker, or none is', () => {
    expect(watchlistTarget('mdblist', { tracker: 'trakt', mdblistKey: 'k' })).toEqual({ kind: 'mdblist-key', apiKey: 'k' });
    expect(watchlistTarget('mdblist', { tracker: null, mdblistKey: 'k' })).toEqual({ kind: 'mdblist-key', apiKey: 'k' });
    // MDBList as the tracker is the same list: read with the rest of its sync, not a second time.
    expect(watchlistTarget('mdblist', { tracker: 'mdblist', mdblistKey: 'k' })).toEqual({ kind: 'tracker', id: 'mdblist' });
  });

  it('offers what is there, and says why the rest cannot be chosen', () => {
    const none = watchlistChoices({ tracker: null, mdblistKey: null });
    expect(none.map((c) => c.value)).toEqual(['tracker', 'mdblist', 'device']);
    expect(none[0].unavailable).toMatch(/No tracker/);
    expect(none[1].unavailable).toMatch(/MDBList key/);
    expect(none[2].unavailable).toBeUndefined();
    const trakt = watchlistChoices({ tracker: 'trakt', mdblistKey: 'k' });
    expect(trakt.map((c) => [c.label, c.unavailable])).toEqual([
      ['Trakt (your tracker)', undefined],
      ['MDBList', undefined],
      ['This PC only', undefined],
    ]);
    // With MDBList as the tracker it is not offered twice.
    expect(watchlistChoices({ tracker: 'mdblist', mdblistKey: 'k' }).map((c) => c.value)).toEqual(['tracker', 'device']);
  });

  it('knows two names for one place from two places', () => {
    expect(sameTarget({ kind: 'tracker', id: 'mdblist' }, { kind: 'tracker', id: 'mdblist' })).toBe(true);
    expect(sameTarget({ kind: 'tracker', id: 'trakt' }, { kind: 'tracker', id: 'simkl' })).toBe(false);
    expect(sameTarget({ kind: 'mdblist-key', apiKey: 'a' }, { kind: 'mdblist-key', apiKey: 'b' })).toBe(false);
    expect(sameTarget({ kind: 'device' }, { kind: 'device' })).toBe(true);
    expect(sameTarget({ kind: 'device' }, { kind: 'tracker', id: 'trakt' })).toBe(false);
  });
});

describe('where favourites are kept', () => {
  it('are on this PC unless a tracker that has such a list is chosen', () => {
    expect(favouritesTarget('device', { tracker: 'trakt', mdblistKey: null })).toEqual({ kind: 'device' });
    expect(favouritesTarget('tracker', { tracker: 'trakt', mdblistKey: null })).toEqual({ kind: 'tracker', id: 'trakt' });
    // Simkl, MDBList and PublicMetaDB have no favourites list ROVE can use: here only, whatever is chosen.
    for (const tracker of ['simkl', 'mdblist', 'pmdb'] as const) expect(favouritesTarget('tracker', { tracker, mdblistKey: 'k' })).toEqual({ kind: 'device' });
    expect(favouritesTarget('tracker', { tracker: null, mdblistKey: null })).toEqual({ kind: 'device' });
  });

  it('say in the choice why a tracker cannot hold them', () => {
    const [device, tracker] = favouritesChoices({ tracker: 'pmdb', mdblistKey: null });
    expect(device).toEqual({ value: 'device', label: 'This PC only' });
    expect(tracker.label).toBe('PublicMetaDB (your tracker)');
    expect(tracker.unavailable).toMatch(/no favourites list/);
    expect(favouritesChoices({ tracker: 'trakt', mdblistKey: null })[1].unavailable).toBeUndefined();
    expect(favouritesChoices({ tracker: null, mdblistKey: null })[1].unavailable).toMatch(/No tracker/);
  });
});

describe('when the tracker is asked', () => {
  const MIN = 60 * 1000;

  it('at start and on a timer, at start only, or only when asked', () => {
    expect(syncPlan('15')).toEqual({ atStart: true, everyMs: 15 * MIN, sendChanges: true });
    expect(syncPlan('30')).toEqual({ atStart: true, everyMs: 30 * MIN, sendChanges: true });
    expect(syncPlan('60')).toEqual({ atStart: true, everyMs: 60 * MIN, sendChanges: true });
    expect(syncPlan('open')).toEqual({ atStart: true, everyMs: null, sendChanges: true });
    // Nothing by itself, not even sending: changes wait for Sync now.
    expect(syncPlan('manual')).toEqual({ atStart: false, everyMs: null, sendChanges: false });
  });

  it('catches up on coming back to the window only when a whole interval has gone by', () => {
    const now = 10_000 * MIN;
    const plan = syncPlan('30');
    expect(dueOnFocus(plan, now - 29 * MIN, now)).toBe(false);
    expect(dueOnFocus(plan, now - 30 * MIN, now)).toBe(true);
    // Never synced yet: due.
    expect(dueOnFocus(plan, null, now)).toBe(true);
    // Without a timer, coming back to the window asks nothing.
    expect(dueOnFocus(syncPlan('open'), now - 600 * MIN, now)).toBe(false);
    expect(dueOnFocus(syncPlan('manual'), null, now)).toBe(false);
  });

  it('says each plan in whole sentences', () => {
    for (const every of ['open', '15', '30', '60', 'manual'] as SyncEvery[]) expect(/[.]$/.test(syncPlanLine(every)), every).toBe(true);
    expect(syncPlanLine('60')).toMatch(/every hour/);
    expect(syncPlanLine('15')).toMatch(/every 15 minutes/);
  });
});
