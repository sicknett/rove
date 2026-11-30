import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/native', () => ({ docs: { read: async () => null, write: async () => undefined } }));
vi.mock('../state/profiles', () => ({ profileDoc: (name: string) => `p1-${name}` }));

const org = await import('./org');
const { EMPTY_ORG, MAX_RECENTS } = org;

describe('organising channels', () => {
  it('stars and unstars, keeping the order favourites were given', () => {
    let d = org.toggleFavorite(EMPTY_ORG, 'a:1');
    d = org.toggleFavorite(d, 'a:2');
    d = org.toggleFavorite(d, 'b:9');
    expect(d.favorites).toEqual(['a:1', 'a:2', 'b:9']);
    d = org.moveFavorite(d, 'b:9', 0);
    expect(d.favorites).toEqual(['b:9', 'a:1', 'a:2']);
    // Out of range is clamped, and a key that is not a favourite changes nothing.
    expect(org.moveFavorite(d, 'a:1', 99).favorites).toEqual(['b:9', 'a:2', 'a:1']);
    expect(org.moveFavorite(d, 'zz', 0).favorites).toEqual(d.favorites);
    expect(org.toggleFavorite(d, 'a:2').favorites).toEqual(['b:9', 'a:1']);
    // The document handed in is never changed.
    expect(EMPTY_ORG.favorites).toEqual([]);
  });

  it('keeps recently watched latest first, once each, and only so many', () => {
    let d = EMPTY_ORG;
    for (let i = 0; i < MAX_RECENTS + 5; i++) d = org.addRecent(d, `a:${i}`, i);
    expect(d.recents).toHaveLength(MAX_RECENTS);
    expect(d.recents[0]).toEqual({ key: `a:${MAX_RECENTS + 4}`, at: MAX_RECENTS + 4 });
    d = org.addRecent(d, 'a:10', 999);
    expect(d.recents[0].key).toBe('a:10');
    expect(d.recents.filter((r) => r.key === 'a:10')).toHaveLength(1);
    expect(org.removeRecent(d, 'a:10').recents.some((r) => r.key === 'a:10')).toBe(false);
  });

  it('hides channels and categories, and shows them again', () => {
    let d = org.setChannelHidden(EMPTY_ORG, 'a:1', true);
    d = org.setChannelHidden(d, 'a:1', true);
    expect(d.hiddenChannels).toEqual(['a:1']);
    expect(org.setChannelHidden(d, 'a:1', false).hiddenChannels).toEqual([]);
    d = org.setCategoryHidden(d, 'a', 'Sports', true);
    expect(d.hiddenCategories).toEqual([org.categoryKey('a', 'Sports')]);
    expect(org.setCategoryHidden(d, 'a', 'Sports', false).hiddenCategories).toEqual([]);
  });

  it('makes, fills, orders, renames and deletes groups', () => {
    let d = org.createGroup(EMPTY_ORG, '  Kids  ', 'g1', ['a:1']);
    expect(d.groups).toEqual([{ id: 'g1', name: 'Kids', channels: ['a:1'] }]);
    // A name of nothing makes no group.
    expect(org.createGroup(d, '   ', 'g2')).toBe(d);
    d = org.setInGroup(d, 'g1', 'a:2', true);
    d = org.setInGroup(d, 'g1', 'a:2', true);
    d = org.setInGroup(d, 'g1', 'b:3', true);
    expect(d.groups[0].channels).toEqual(['a:1', 'a:2', 'b:3']);
    d = org.moveInGroup(d, 'g1', 'b:3', 0);
    expect(d.groups[0].channels).toEqual(['b:3', 'a:1', 'a:2']);
    d = org.setInGroup(d, 'g1', 'a:1', false);
    expect(d.groups[0].channels).toEqual(['b:3', 'a:2']);
    d = org.renameGroup(d, 'g1', 'Children');
    expect(d.groups[0].name).toBe('Children');
    d = { ...d, last: { kind: 'group', id: 'g1' } };
    d = org.deleteGroup(d, 'g1');
    expect(d.groups).toEqual([]);
    // The list open last was that group: it is forgotten with it.
    expect(d.last).toBeUndefined();
  });

  it('renames a channel, and an empty name gives the provider’s back', () => {
    let d = org.renameChannel(EMPTY_ORG, 'a:1', '  My News ');
    expect(d.names).toEqual({ 'a:1': 'My News' });
    d = org.renameChannel(d, 'a:1', '');
    expect(d.names).toEqual({});
  });

  it('forgets everything about a removed provider, and only that', () => {
    let d = EMPTY_ORG;
    d = org.toggleFavorite(org.toggleFavorite(d, 'a:1'), 'b:1');
    d = org.addRecent(org.addRecent(d, 'a:2', 1), 'b:2', 2);
    d = org.setChannelHidden(org.setChannelHidden(d, 'a:3', true), 'b:3', true);
    d = org.setCategoryHidden(org.setCategoryHidden(d, 'a', 'News', true), 'b', 'News', true);
    d = org.createGroup(d, 'Mixed', 'g', ['a:1', 'b:1']);
    d = org.renameChannel(org.renameChannel(d, 'a:1', 'One'), 'b:1', 'Two');
    d = { ...d, last: { kind: 'category', pid: 'a', name: 'News' } };
    const after = org.forgetProvider(d, 'a');
    expect(after.favorites).toEqual(['b:1']);
    expect(after.recents.map((r) => r.key)).toEqual(['b:2']);
    expect(after.hiddenChannels).toEqual(['b:3']);
    expect(after.hiddenCategories).toEqual([org.categoryKey('b', 'News')]);
    expect(after.groups[0].channels).toEqual(['b:1']);
    expect(after.names).toEqual({ 'b:1': 'Two' });
    expect(after.last).toBeUndefined();
  });

  it('reads a saved document whatever state it is in', () => {
    expect(org.readOrg(null)).toEqual(EMPTY_ORG);
    expect(org.readOrg('nonsense')).toEqual(EMPTY_ORG);
    const d = org.readOrg({
      favorites: ['a:1', 'a:1', 7, 'a:2'],
      recents: [{ key: 'a:1', at: 5 }, { key: 3 }, null],
      groups: [{ id: 'g', name: 'G', channels: ['a:1', 'a:1'] }, { name: 'no id' }],
      names: { 'a:1': 'One', 'a:2': '', 'a:3': 4 },
      last: { kind: 'favorites' },
      view: 'sideways',
    });
    expect(d.favorites).toEqual(['a:1', 'a:2']);
    expect(d.recents).toEqual([{ key: 'a:1', at: 5 }]);
    expect(d.groups).toEqual([{ id: 'g', name: 'G', channels: ['a:1'] }]);
    expect(d.names).toEqual({ 'a:1': 'One' });
    expect(d.last).toEqual({ kind: 'favorites' });
    expect(d.view).toBeUndefined();
  });
});

describe('the list Live TV opens on', () => {
  const withAll = { ...EMPTY_ORG, favorites: ['a:1'], recents: [{ key: 'a:1', at: 1 }], groups: [{ id: 'g', name: 'G', channels: [] }] };
  it('follows the setting while that list has something in it', () => {
    expect(org.openingList('recent', withAll, ['a'])).toEqual({ kind: 'recent' });
    expect(org.openingList('favorites', withAll, ['a'])).toEqual({ kind: 'favorites' });
    expect(org.openingList('last', { ...withAll, last: { kind: 'category', pid: 'a', name: 'News' } }, ['a'])).toEqual({ kind: 'category', pid: 'a', name: 'News' });
    expect(org.openingList('last', { ...withAll, last: { kind: 'group', id: 'g' } }, ['a'])).toEqual({ kind: 'group', id: 'g' });
  });
  it('falls back to favourites, then to every channel', () => {
    expect(org.openingList('recent', { ...withAll, recents: [] }, ['a'])).toEqual({ kind: 'favorites' });
    expect(org.openingList('recent', EMPTY_ORG, ['a'])).toEqual({ kind: 'all' });
    expect(org.openingList('favorites', EMPTY_ORG, ['a'])).toEqual({ kind: 'all' });
    // A last list that is gone: its group deleted, its provider switched off or removed.
    expect(org.openingList('last', { ...withAll, last: { kind: 'group', id: 'gone' } }, ['a'])).toEqual({ kind: 'favorites' });
    expect(org.openingList('last', { ...withAll, last: { kind: 'category', pid: 'b', name: 'News' } }, ['a'])).toEqual({ kind: 'favorites' });
    expect(org.openingList('last', { ...EMPTY_ORG, last: { kind: 'all', pid: 'b' } }, ['a'])).toEqual({ kind: 'all' });
    expect(org.openingList('last', EMPTY_ORG, ['a'])).toEqual({ kind: 'all' });
  });
});
