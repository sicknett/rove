// What stands under a poster: its name and, under that, a second line. Each has a switch in
// Settings → Appearance ("Titles under posters", "Release year under posters"). Worked out here,
// apart from the drawing, so the rule can be tested.

export interface CaptionInput {
  showTitles: boolean;
  showYear: boolean;
  /** The title's name, when the card has one. */
  name?: string;
  /** Its year as the source sent it ("2019", "2019-2022"). */
  year?: string | number;
  /**
   * A line the row gave the card itself: the episode a Continue Watching card resumes, a reason.
   * It is what the row is about, so it is shown whatever the switches say.
   */
  subtitle?: string;
  /** The poster plays (a Continue Watching card): its caption is then the way to the title's page. */
  plays: boolean;
}

export interface Caption {
  /** The first line: the name (for a card that plays and has no name, its own line stands in). */
  name?: string;
  /** The second line: the row's own line, else the year. */
  sub?: string;
  /** How many lines there are. With none the card has no caption at all, and its row closes up. */
  lines: 0 | 1 | 2;
  /**
   * Which line opens the title's page on a card whose poster plays: the name when it is shown,
   * else the one line left. None on a card whose poster opens the page itself.
   */
  link?: 'name' | 'sub';
}

export function posterCaption({ showTitles, showYear, name, year, subtitle, plays }: CaptionInput): Caption {
  const yearText = year ? String(year).slice(0, 9) : undefined;
  const line = subtitle ?? (showYear ? yearText : undefined);
  // A card that plays and has no name shows its line once, in the name's place.
  const first = showTitles ? name ?? (plays ? subtitle : undefined) : undefined;
  const second = line && !(plays && first !== undefined && !name) ? line : undefined;
  const lines = ((first ? 1 : 0) + (second ? 1 : 0)) as 0 | 1 | 2;
  return { name: first || undefined, sub: second, lines, link: plays && lines > 0 ? (first ? 'name' : 'sub') : undefined };
}
