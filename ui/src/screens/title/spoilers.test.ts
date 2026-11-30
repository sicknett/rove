import { describe, expect, it } from 'vitest';
import { episodeView, isSpoiler } from './spoilers';

const EP = { episode: 4, title: 'The One Where It All Comes Out', overview: 'Everything is revealed.' };
const OFF = { hide: false, hideTitles: false };
const ON = { hide: true, hideTitles: false };
const ON_WITH_NAMES = { hide: true, hideTitles: true };
const unseen = { watched: false };

describe('hide episode spoilers', () => {
  it('hides nothing while it is off', () => {
    expect(episodeView(EP, OFF, unseen)).toEqual({ hidden: false, blurStill: false, title: EP.title, titleHidden: false, overview: EP.overview });
    // "Also hide names" means nothing by itself.
    expect(episodeView(EP, { hide: false, hideTitles: true }, unseen)).toMatchObject({ hidden: false, title: EP.title, overview: EP.overview });
  });

  it('blurs the still and drops the description of an episode not watched yet', () => {
    expect(episodeView(EP, ON, unseen)).toEqual({ hidden: true, blurStill: true, title: EP.title, titleHidden: false, overview: undefined });
  });

  it('hides the name too when asked to', () => {
    expect(episodeView(EP, ON_WITH_NAMES, unseen)).toEqual({ hidden: true, blurStill: true, title: 'Episode 4', titleHidden: true, overview: undefined });
  });

  it('shows everything of an episode that is watched, started, or playing now', () => {
    for (const seen of [{ watched: true }, { watched: false, started: true }, { watched: false, playing: true }]) {
      expect(isSpoiler(ON_WITH_NAMES, seen), JSON.stringify(seen)).toBe(false);
      expect(episodeView(EP, ON_WITH_NAMES, seen)).toEqual({ hidden: false, blurStill: false, title: EP.title, titleHidden: false, overview: EP.overview });
    }
    expect(isSpoiler(ON, unseen)).toBe(true);
    expect(isSpoiler(OFF, unseen)).toBe(false);
  });

  it('names an episode that has no name by its number, hidden or not', () => {
    const bare = { episode: 7 };
    expect(episodeView(bare, OFF, unseen)).toMatchObject({ title: 'Episode 7', titleHidden: false, overview: undefined });
    // Nothing was replaced: there was no name to hide.
    expect(episodeView(bare, ON_WITH_NAMES, unseen)).toMatchObject({ hidden: true, title: 'Episode 7', titleHidden: false });
  });
});
