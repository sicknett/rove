import { describe, expect, it } from 'vitest';
import { displayName, fold, matchName, stripPrefix } from './names';

describe('country prefixes', () => {
  it('takes a country code off the front, however it is set off', () => {
    const cases: [string, string][] = [
      ['US: CNN', 'CNN'],
      ['UK | BBC One', 'BBC One'],
      ['UK| BBC Two HD', 'BBC Two HD'],
      ['[FR] TF1', 'TF1'],
      ['(DE) Das Erste', 'Das Erste'],
      ['|PT| RTP 1', 'RTP 1'],
      ['CA - CBC Toronto', 'CBC Toronto'],
      ['USA ▎ESPN', 'ESPN'],
      ['NL • NPO 1', 'NPO 1'],
      ['[IT] Rai 1', 'Rai 1'],
      ['|IN| Zee TV', 'Zee TV'],
      ['LATAM: ESPN 2', 'ESPN 2'],
      ['  ES: La 1  ', 'La 1'],
      ['[us] cnn', 'cnn'],
    ];
    for (const [from, to] of cases) expect(stripPrefix(from), from).toBe(to);
  });

  it('leaves alone what only looks like one', () => {
    for (const name of ['BBC: News', 'TV: Guide', 'CNN', 'A-HA TV', 'E-Sports One', 'HD: Movies', 'IT: Crowd', 'US:', 'MTV | Hits', '[HD] Sports', 'TF1', 'us: lowercase', 'FM - Radio', 'Fox News']) {
      expect(stripPrefix(name), name).toBe(name.trim());
    }
  });

  it('shows a renamed channel under its own name whatever the setting', () => {
    expect(displayName('US: CNN', true)).toBe('CNN');
    expect(displayName('US: CNN', false)).toBe('US: CNN');
    expect(displayName('US: CNN', true, 'News 24')).toBe('News 24');
  });
});

describe('names for matching the guide', () => {
  it('boils different spellings of a channel down to the same thing', () => {
    for (const name of ['CNN', 'US: CNN HD', 'cnn (1080p)', 'CNN FHD', '[US] C.N.N. 4K', 'CNN [Backup]']) expect(matchName(name), name).toBe('cnn');
    expect(matchName('BBC One HD')).toBe(matchName('UK | BBC ONE'));
    expect(matchName('Télé Québec')).toBe('telequebec');
    expect(matchName('Canal+ Sport')).toBe('canalplussport');
    expect(matchName('A&E')).toBe('aande');
    expect(matchName('Das Erste')).toBe('daserste');
  });

  it('keeps channels apart that are different', () => {
    expect(matchName('BBC One')).not.toBe(matchName('BBC Two'));
    expect(matchName('ESPN')).not.toBe(matchName('ESPN 2'));
    expect(matchName('Sky Sports 1')).not.toBe(matchName('Sky Sports 2'));
    // A name that is only a quality word is still a name.
    expect(matchName('HD')).toBe('hd');
  });

  it('folds accents and case for searching', () => {
    expect(fold('Télé QUÉBEC')).toBe('tele quebec');
  });
});
