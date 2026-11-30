// Channel names: taking a country prefix off for display, and boiling a name down to what is
// compared when a channel has to be matched to the guide by name.

/**
 * Country and region codes that providers put in front of channel names. Two-letter ISO codes
 * that are also everyday words in a channel name (TV, FM, AM, PM, ME, MY, NO, SO, TO, IN, IS, IT,
 * AT, BE, BY, DO, GO, HD, ID, MA, PA, US is kept) are left out unless they come in brackets.
 */
const CODES = new Set(
  (
    'US USA UK GB GBR CA CAN AU AUS NZ IE IRL FR FRA DE DEU GER ES ESP PT POR PRT NL NLD BEL CH CHE AUT SE SWE NOR DK DNK FI FIN ' +
    'PL POL CZ CZE SK SVK HU HUN RO ROU BG BGR GR GRC TR TUR RU RUS UA UKR RS SRB HR HRV SI SVN BA BIH MK MKD AL ALB XK KS ' +
    'IL ISR AE UAE SA KSA QA QAT KW KWT BH BHR OM OMN EG EGY LB LBN JO JOR SY SYR IQ IRQ IR IRN TN TUN DZ DZA LY MAR ' +
    'ITA IND PK PAK BD BGD LK NP AF AFG CN CHN JP JPN KR KOR TW HK TH THA VN VNM PH PHL MYS SG SGP IDN ' +
    'BR BRA AR ARG MX MEX CL CHL CO COL PE PER VE VEN EC UY PY BO CR CU PR ' +
    'ZA ZAF NG NGA KE KEN GH GHA ET SN CM CI ' +
    'EU EUR LAT LATAM LATINO AFR ARAB ARA EX EXYU NORDIC ASIA CAR CARIB'
  ).split(' '),
);

/** Codes that only count as a prefix when they are set off in brackets or bars: `[IT] Rai 1`, `|IN| Zee`. */
const BRACKETED_ONLY = new Set('IT IN IS AT BE BY DO GO ID MA PA NO SO TO ME MY AM PM'.split(' '));

const SEPARATORS = ':|\\-–—•·▎★◉►»>';

/**
 * A channel name without its country prefix: `US: CNN`, `UK | BBC One`, `[FR] TF1`, `|DE| Das Erste`,
 * `CA - CBC`, `USA ▎ESPN`. A name is left alone when what is in front is not a country code
 * (`BBC: News`), when nothing would be left, and when it has no prefix at all.
 */
export function stripPrefix(name: string): string {
  const s = name.trim();
  // [US] Name, (US) Name, |US| Name, 【US】 Name
  let m = /^[[(|【]\s*([A-Za-z]{2,6})\s*[\])|】]\s*[:|\-–—•·]?\s*(.+)$/u.exec(s);
  if (m) {
    const code = m[1].toUpperCase();
    if (CODES.has(code) || BRACKETED_ONLY.has(code)) return m[2].trim() || s;
    return s;
  }
  // US: Name, US | Name, US - Name, US ▎Name. The code is written in capitals.
  m = new RegExp(`^([A-Z]{2,6})\\s*([${SEPARATORS}])\\s*(.+)$`, 'u').exec(s);
  if (m) {
    // A hyphen or dash is only a separator with space around it: `A-HA` and `E-Sports` are names.
    const dash = /[-–—]/.test(m[2]);
    if (dash && !new RegExp(`^[A-Z]{2,6}\\s+[-–—]\\s+`, 'u').test(s)) return s;
    if (CODES.has(m[1])) return m[3].trim() || s;
  }
  return s;
}

/** The name shown: the user's own if they renamed the channel, else the provider's, with or without its prefix. */
export function displayName(name: string, strip: boolean, renamed?: string): string {
  if (renamed) return renamed;
  return strip ? stripPrefix(name) : name;
}

const QUALITY = /\b(?:u?hd|fhd|sd|hq|4k|8k|hevc|h\.?26[45]|\d{3,4}p|50fps|60fps|raw|backup|low|multi(?:-?audio)?)\b/g;

/**
 * A name boiled down for matching: no prefix, no quality words, no accents, no punctuation,
 * lower case. `US: CNN HD`, `CNN (1080p)` and `Cnn` all come out as `cnn`.
 */
export function matchName(name: string): string {
  let s = stripPrefix(name)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
  s = s.replace(/[[(][^\])]*[\])]/g, ' ').replace(QUALITY, ' ');
  s = s.replace(/&/g, ' and ').replace(/\+/g, ' plus ');
  const out = s.replace(/[^\p{L}\p{N}]+/gu, '');
  // A name that was nothing but quality words keeps what it had.
  return out || name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

/** Lower case without accents, for searching names as they are typed. */
export function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}
