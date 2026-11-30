import { describe, expect, it } from 'vitest';
import { calendarView, DAY, inCalendarRange } from './calendarView';

const now = Date.UTC(2026, 10, 30, 12);

describe('which episodes the calendar shows', () => {
  it('keeps today’s episodes on "Coming up" after they air, and looks six weeks ahead', () => {
    expect(inCalendarRange('upcoming', now - 3 * 3600 * 1000, now)).toBe(true);
    expect(inCalendarRange('upcoming', now - DAY - 1, now)).toBe(false);
    expect(inCalendarRange('upcoming', now + 45 * DAY, now)).toBe(true);
    expect(inCalendarRange('upcoming', now + 45 * DAY + 1, now)).toBe(false);
  });

  it('shows the last three weeks as "Recently aired", and nothing that has not aired', () => {
    expect(inCalendarRange('recent', now - 1, now)).toBe(true);
    expect(inCalendarRange('recent', now, now)).toBe(false);
    expect(inCalendarRange('recent', now - 21 * DAY, now)).toBe(true);
    expect(inCalendarRange('recent', now - 21 * DAY - 1, now)).toBe(false);
  });

  it('moves on with the clock: an episode drops off "Coming up" a day after it aired', () => {
    const aired = now - 20 * 3600 * 1000;
    expect(inCalendarRange('upcoming', aired, now)).toBe(true);
    expect(inCalendarRange('upcoming', aired, now + 5 * 3600 * 1000)).toBe(false);
  });
});

describe('what the calendar says when it has nothing to list', () => {
  const none = { shows: 12, entries: 0, loading: 0, failed: 0, missing: 0 };

  it('has no shows to follow', () => {
    expect(calendarView({ ...none, shows: 0 })).toBe('no-shows');
  });

  it('lists what it has, even while the rest loads or some of it failed', () => {
    expect(calendarView({ ...none, entries: 3, loading: 5, failed: 2 })).toBe('list');
  });

  it('is loading, not empty, until every show has answered', () => {
    expect(calendarView({ ...none, loading: 1 })).toBe('loading');
    expect(calendarView({ ...none, loading: 4, failed: 8 })).toBe('loading');
  });

  it('did not load when every show failed, instead of claiming nothing airs', () => {
    expect(calendarView({ ...none, failed: 12 })).toBe('failed');
  });

  it('has no dates when no addon knows any of the shows', () => {
    expect(calendarView({ ...none, missing: 12 })).toBe('no-metadata');
  });

  it('says nothing is airing only when shows were really looked at', () => {
    expect(calendarView(none)).toBe('empty');
    expect(calendarView({ ...none, missing: 4 })).toBe('empty');
    // Some failed: still "nothing in range" for the rest, and the screen offers to ask again.
    expect(calendarView({ ...none, failed: 3 })).toBe('empty');
    expect(calendarView({ ...none, failed: 3, missing: 9 })).toBe('empty');
  });
});
