// Themes: sets to browse by that a genre alone cannot name (heists, time travel, stop motion),
// offered as tiles on Search. A theme is nothing more than Discover filters, per kind: opening
// one opens Discover with them applied, where they can be changed and saved like any others.
//
// Every set was looked at on TMDB as it is written here (the first page it returns, for a
// standard and for a Kids profile) on 2026-11-30, and themes.live.test.ts repeats that check
// against TMDB when asked to. Keywords are TMDB's own numbers, looked up with /search/keyword
// and listed with their names in KEYWORDS: a number is never written from memory.
//
// The tiles cost no request. Each theme carries the path of one TMDB backdrop, taken from a
// title on its first page, so Search asks TMDB for nothing to draw them: the picture itself is
// loaded from TMDB's image host at a small width, and only when its tile comes near the screen.
// A path that TMDB stops serving leaves the tile in its colour alone; the live test says which.

import type { DiscoverFilters } from '../../nav/router';
import type { Kind } from './genres';

/** The TMDB keywords the themes use, each under the name TMDB gives it. */
export const KEYWORDS: Record<number, string> = {
  282: 'video game',
  470: 'spy',
  1299: 'monster',
  1394: 'gladiator',
  1405: 'roman empire',
  1415: 'small town',
  1462: 'samurai',
  1735: 'amateur detective',
  1956: 'world war ii',
  2504: 'world war i',
  2626: 'exorcism',
  3133: 'vampire',
  3149: 'gangster',
  3205: 'fairy tale',
  3358: 'haunted house',
  3801: 'space travel',
  4040: 'space mission',
  4048: 'musician',
  4344: 'musical',
  4379: 'time travel',
  4458: 'post-apocalyptic future',
  5049: 'ancient rome',
  5265: 'espionage',
  5565: 'biography',
  6075: 'sports',
  6270: 'high school',
  6282: 'workplace',
  6564: 'terminal illness',
  6956: 'treasure hunt',
  7312: 'road trip',
  9706: 'anthology',
  9715: 'superhero',
  9716: 'stand-up comedy',
  9799: 'romcom',
  9807: 'film noir',
  9902: 'wildlife',
  10046: 'mecha',
  10051: 'heist',
  10121: 'stop motion',
  10163: 'cancer',
  10224: 'haunting',
  10291: 'organized crime',
  10391: 'mafia',
  10622: 'lost city',
  10703: 'tragic love',
  10854: 'time loop',
  10909: 'lawyer',
  11088: 'treasure map',
  11100: 'giant monster',
  11162: 'miniseries',
  11612: 'hospital',
  11800: 'mockumentary',
  12190: 'cyberpunk',
  12377: 'zombie',
  12554: 'dragon',
  12565: 'psychological thriller',
  12570: 'whodunit',
  12616: 'dinosaur',
  12988: 'pirate',
  14626: 'astronaut',
  15032: 'gothic horror',
  15043: 'paranormal investigation',
  15060: 'period drama',
  18001: 'rock band',
  18257: 'educational',
  18330: 'nature',
  33722: 'true crime',
  41645: 'based on video game',
  156039: 'space station',
  156203: 'sketch comedy',
  158126: 'creature feature',
  161176: 'space opera',
  161261: 'demonic possession',
  161791: 'kaiju',
  161919: 'adult animation',
  162846: 'ghost',
  162861: 'ancient greece',
  177912: 'wizard',
  179411: 'based on fairy tale',
  186565: 'zombie apocalypse',
  193171: 'sitcom',
  193400: 'teen drama',
  195013: 'costume drama',
  197692: 'pre-school',
  207046: 'murder mystery',
  207317: 'christmas',
  208788: 'medical drama',
  209476: 'boxing',
  210605: 'workplace comedy',
  211227: 'high fantasy',
  214780: 'courtroom drama',
  215470: 'treasure hunter',
  221355: 'nature documentary',
  222517: 'legal drama',
  234213: 'sword and sorcery',
  246466: 'based on young adult novel',
  252343: 'pet monster',
  252937: 'spaceship',
  263548: 'short film',
  268067: 'police procedural',
  278700: 'historical epic',
  299841: 'treasure hunting',
  317728: 'sword and sandal',
};

export const keywordName = (id: number): string | undefined => KEYWORDS[id];

export interface ThemeSet {
  /** What the theme narrows Discover to. Movies or Shows is added when it is opened. */
  filters: DiscoverFilters;
  /** The tile's picture: the backdrop of a title on the set's first page, as a TMDB image path. */
  art: string;
}

export interface Theme {
  id: string;
  name: string;
  /** What the name stands for, in plain words: shown small under it. */
  about: string;
  /** The colour the tile's picture is washed in, 0 to 360. */
  hue: number;
  /** The kinds a Kids profile is offered it for: those whose first page is still a good one once it is kept to family titles. */
  kids?: readonly Kind[];
  movie?: ThemeSet;
  tv?: ThemeSet;
}

/**
 * In the order the tiles are laid out: moods mixed, so that neighbours differ in subject and
 * colour. Every set is "most voted first" over a floor on the score: the titles people know and
 * liked lead, where "most popular" would open with this month's releases.
 */
export const THEMES: Theme[] = [
  {
    id: 'superheroes',
    name: 'Capes and masks',
    about: 'Superheroes',
    hue: 355,
    kids: ['movie', 'tv'],
    movie: { filters: { keywords: [9715], rating: 7, sort: 'votes' }, art: '/9BBTo63ANSmhC4e6r62OJFuK2GL.jpg' }, // The Avengers (2012)
    tv: { filters: { keywords: [9715], rating: 7, sort: 'votes' }, art: '/bq28ajZaoMyzEIm6REelqyqtEDZ.jpg' }, // The Boys
  },
  {
    id: 'spies',
    name: 'Cloak and dagger',
    about: 'Spies and espionage',
    hue: 215,
    // Not the animated, family and science-fiction films that only have an agent in them.
    movie: { filters: { notGenres: [16, 878, 10751], keywords: [470, 5265], rating: 6.5, sort: 'votes' }, art: '/wkA622CCN2X0uwpgqYEOnUYEDf5.jpg' }, // Skyfall
    tv: { filters: { notGenres: [16], keywords: [470, 5265], rating: 7, sort: 'votes' }, art: '/7RrcmIQ7e37M3vMkUNAKCEA6uEy.jpg' }, // The Americans
  },
  {
    id: 'familylive',
    name: 'Family adventures',
    about: 'Live action for all ages',
    hue: 42,
    kids: ['movie'],
    movie: { filters: { genres: [12, 10751], notGenres: [16], rating: 6.5, sort: 'votes' }, art: '/tuDhEdza074bA497bO9WFEPs6O6.jpg' }, // The Chronicles of Narnia: The Lion, the Witch and the Wardrobe
  },
  {
    id: 'sitcoms',
    name: 'Couch comedies',
    about: 'Sitcoms',
    hue: 48,
    // Workplace comedies have a tile of their own, and animated sitcoms are under "Cartoons after dark".
    tv: { filters: { notGenres: [16, 10765], keywords: [193171], notKeywords: [6282, 210605], rating: 7, sort: 'votes' }, art: '/l0qVZIpXtIo7km9u5Yqh0nKPOr5.jpg' }, // Friends
  },
  {
    id: 'hauntings',
    name: 'Things that go bump',
    about: 'Ghosts and hauntings',
    hue: 262,
    movie: { filters: { genres: [27], keywords: [2626, 3358, 10224, 161261, 162846], rating: 6, sort: 'votes' }, art: '/ecKQlAEG95k62SMGhvX83oEqANK.jpg' }, // The Conjuring
    tv: { filters: { notGenres: [16, 35, 10762], keywords: [3358, 10224, 15043, 162846], rating: 6.5, sort: 'votes' }, art: '/dQF17lG4OZ3pC4QD9iNjaMS96gO.jpg' }, // The Haunting of Hill House
  },
  {
    id: 'space',
    name: 'Among the stars',
    about: 'Space travel',
    hue: 232,
    movie: { filters: { genres: [878], keywords: [3801, 4040, 14626, 156039, 161176], notKeywords: [9715], rating: 6.5, sort: 'votes' }, art: '/8sNiAPPYU14PUepFNeSNGUTiHW.jpg' }, // Interstellar
    tv: { filters: { genres: [10765], keywords: [3801, 4040, 156039, 161176, 252937], rating: 7, sort: 'votes' }, art: '/7yKtaRij2giAj0s09F6gmB8XIje.jpg' }, // The Expanse
  },
  {
    id: 'heists',
    name: 'The perfect score',
    about: 'Heists',
    hue: 160,
    movie: { filters: { genres: [80], keywords: [10051], rating: 6.5, sort: 'votes' }, art: '/ncoqdHs1poUaBqyKic9YI8ai7MP.jpg' }, // Ocean's Eleven (2001)
  },
  {
    id: 'limited',
    name: 'One and done',
    about: 'Limited series',
    hue: 245,
    tv: { filters: { keywords: [11162], notKeywords: [9715], rating: 7.5, sort: 'votes' }, art: '/ktZaQ4FEmKpRgetiBooZETYQbmQ.jpg' }, // The Queen's Gambit
  },
  {
    id: 'romcoms',
    name: 'Meet cute',
    about: 'Romantic comedies',
    hue: 340,
    movie: { filters: { genres: [35, 10749], keywords: [9799], rating: 6.5, sort: 'votes' }, art: '/1M2i4Mxd03elGOTmEkIvqrHfmyS.jpg' }, // (500) Days of Summer
  },
  {
    id: 'monsters',
    name: 'Monsters on the loose',
    about: 'Giant creatures',
    hue: 150,
    movie: { filters: { notGenres: [16, 35], keywords: [11100, 158126, 161791], notKeywords: [9715], rating: 6, sort: 'votes' }, art: '/nVodCGKYLpqNC8YwQAbivKlWCgZ.jpg' }, // Kong: Skull Island
  },
  {
    id: 'anime',
    name: 'Anime',
    about: 'Animation from Japan',
    hue: 335,
    kids: ['movie', 'tv'],
    movie: { filters: { genres: [16], rating: 7, language: 'ja', sort: 'votes' }, art: '/dyJvKsNs2KP8qQnAXbRwDjblViy.jpg' }, // Spirited Away
    tv: { filters: { genres: [16], rating: 7.5, language: 'ja', sort: 'votes' }, art: '/rqbCbjB19amtOtFQbb3K2lgm2zv.jpg' }, // Attack on Titan
  },
  {
    id: 'mob',
    name: 'Made men',
    about: 'Mobsters and crime families',
    hue: 350,
    movie: { filters: { genres: [18, 80], keywords: [3149, 10391], rating: 7, sort: 'votes' }, art: '/ejdD20cdHNFAYAN2DlqPToXKyzx.jpg' }, // The Godfather
    tv: { filters: { genres: [80], notGenres: [16], keywords: [3149, 10291, 10391], rating: 7, sort: 'votes' }, art: '/lNpkvX2s8LGB0mjGODMT4o6Up7j.jpg' }, // The Sopranos
  },
  {
    id: 'workplace',
    name: 'Nine to five',
    about: 'Workplace comedies',
    hue: 195,
    tv: { filters: { genres: [35], keywords: [6282, 210605], rating: 7, sort: 'votes' }, art: '/bY2J2Jq8rSrKm5xCFtzYzqFh44o.jpg' }, // The Office (2005)
  },
  {
    id: 'timetravel',
    name: 'Loops and paradoxes',
    about: 'Time travel',
    hue: 200,
    movie: { filters: { genres: [878], keywords: [4379, 10854], notKeywords: [9715], rating: 6.5, sort: 'votes' }, art: '/5bzPWQ2dFUl2aZKkp7ILJVVkRed.jpg' }, // Back to the Future
    tv: { filters: { notGenres: [10762], keywords: [4379, 10854], notKeywords: [9715], rating: 7, sort: 'votes' }, art: '/3jDXL4Xvj3AzDOF6UH1xeyHW8MH.jpg' }, // Dark
  },
  {
    id: 'highschool',
    name: 'Class dismissed',
    about: 'High school',
    hue: 52,
    movie: { filters: { genres: [35], notGenres: [16], keywords: [6270], rating: 6.5, sort: 'votes' }, art: '/s5HDOmFZaPVQFjk9BxxDrLu1T0g.jpg' }, // The Breakfast Club
    tv: { filters: { notGenres: [16, 10765], keywords: [6270, 193400], rating: 7, language: 'en', sort: 'votes' }, art: '/u23G9KZregWHs1use6ir1fX27gl.jpg' }, // Sex Education
  },
  {
    id: 'zombies',
    name: 'Undead rising',
    about: 'Zombies',
    hue: 95,
    // Young-adult adaptations carry the tag for a scene or two.
    movie: { filters: { notGenres: [16, 10751], keywords: [12377, 186565], notKeywords: [246466], rating: 6, sort: 'votes' }, art: '/brnfCYyz8EMbBrHgmh8sCwBi5i1.jpg' }, // Train to Busan
    tv: { filters: { keywords: [12377, 186565], rating: 6, sort: 'votes' }, art: '/rAOjnEFTuNysY7bot8zonhImGMh.jpg' }, // The Walking Dead
  },
  {
    id: 'treasure',
    name: 'X marks the spot',
    about: 'Treasure hunts',
    hue: 46,
    movie: { filters: { genres: [12], keywords: [6956, 10622, 11088, 215470, 299841], notKeywords: [12988], rating: 6, sort: 'votes' }, art: '/zPACwR32amTNvzId9qyapCWXYDJ.jpg' }, // Raiders of the Lost Ark
  },
  {
    id: 'whodunits',
    name: 'Who did it?',
    about: 'Murder mysteries',
    hue: 300,
    movie: { filters: { genres: [9648], keywords: [12570], notKeywords: [12565], rating: 6.5, sort: 'votes' }, art: '/4HWAQu28e2yaWrtupFPGFkdNU7V.jpg' }, // Knives Out
    tv: { filters: { notGenres: [10765], keywords: [1735, 12570, 207046], notKeywords: [193400], rating: 7, sort: 'votes' }, art: '/WCnEPf4ZNPjszndmrFlDxZ5Uvd.jpg' }, // Only Murders in the Building
  },
  {
    id: 'musicals',
    name: 'Song and dance',
    about: 'Musicals',
    hue: 290,
    kids: ['movie'],
    movie: { filters: { notGenres: [16], keywords: [4344], rating: 7, sort: 'votes' }, art: '/nlPCdZlHtRNcF6C9hzUH4ebmV1w.jpg' }, // La La Land
  },
  {
    id: 'kdrama',
    name: 'K-drama',
    about: 'Dramas from South Korea',
    hue: 322,
    tv: { filters: { genres: [18], rating: 7.5, language: 'ko', sort: 'votes' }, art: '/2meX1nMdScFOoV4370rqHWKmXhY.jpg' }, // Squid Game
  },
  {
    id: 'postapocalypse',
    name: 'After the end',
    about: 'Post-apocalyptic worlds',
    hue: 26,
    movie: { filters: { keywords: [4458], notKeywords: [9715], rating: 6.5, sort: 'votes' }, art: '/uT895WNwm0aIJRtGizcQhrejWUo.jpg' }, // Mad Max: Fury Road
    tv: { filters: { notGenres: [10762], keywords: [4458], rating: 6.5, sort: 'votes' }, art: '/coaPCIqQBPUZsOnJcWZxhaORcDT.jpg' }, // Fallout
  },
  {
    id: 'fairytales',
    name: 'Once upon a time',
    about: 'Fairy tales',
    hue: 280,
    kids: ['movie'],
    movie: { filters: { keywords: [3205, 179411], rating: 6.5, sort: 'votes' }, art: '/cWczNud8Y8i8ab0Z4bxos4myWYO.jpg' }, // Tangled
  },
  {
    id: 'worldwars',
    name: 'World at war',
    about: 'The two world wars',
    hue: 78,
    movie: { filters: { genres: [10752], keywords: [1956, 2504], rating: 7, sort: 'votes' }, art: '/2lBOQK06tltt8SQaswgb8d657Mv.jpg' }, // 1917
    tv: { filters: { genres: [10768], keywords: [1956, 2504], rating: 7, sort: 'votes' }, art: '/2yDV0xLyqW88dn5qE7YCRnoYmfy.jpg' }, // Band of Brothers
  },
  {
    id: 'mindgames',
    name: 'Mind games',
    about: 'Psychological thrillers',
    hue: 250,
    movie: { filters: { keywords: [12565], rating: 7, sort: 'votes' }, art: '/rbZvGN1A1QyZuoKzhCw8QPmf2q0.jpg' }, // Shutter Island
    tv: { filters: { notGenres: [16], keywords: [12565], rating: 7, sort: 'votes' }, art: '/uJUe985oIuRiD3hmHQYskIMc2WU.jpg' }, // Mr. Robot
  },
  {
    id: 'cartoons',
    name: 'Hand-drawn classics',
    about: 'Cartoons made before 1990',
    hue: 12,
    kids: ['movie', 'tv'],
    // In English: Japan's animation of those years has the Anime tile.
    movie: { filters: { genres: [16], to: 1989, rating: 6.5, language: 'en', sort: 'votes' }, art: '/3sbmRuIpYEH5dMvec4z4JxKQHoj.jpg' }, // The Jungle Book (1967)
    tv: { filters: { genres: [16], to: 1989, rating: 6.5, language: 'en', sort: 'votes' }, art: '/wtIJW0ee02l9FDnklPIMAuYdhqS.jpg' }, // The Flintstones
  },
  {
    id: 'westerns',
    name: 'Classic westerns',
    about: 'Made before 1980',
    hue: 30,
    movie: { filters: { genres: [37], to: 1979, rating: 7, sort: 'votes' }, art: '/x4biAVdPVCghBlsVIzB6NmbghIz.jpg' }, // The Good, the Bad and the Ugly
  },
  {
    id: 'frontier',
    name: 'Out west',
    about: 'Frontier dramas',
    hue: 24,
    tv: { filters: { genres: [37], notGenres: [16, 10765], rating: 7, sort: 'votes' }, art: '/uQUHCqxHsG9blvtCoL7vluMG9Jp.jpg' }, // 1883
  },
  {
    id: 'cyberpunk',
    name: 'Neon and chrome',
    about: 'Cyberpunk',
    hue: 288,
    movie: { filters: { keywords: [12190], rating: 6.5, sort: 'votes' }, art: '/gNdLJU9TxrpGx4dkZidjys3fyy0.jpg' }, // Blade Runner 2049
    tv: { filters: { keywords: [12190], rating: 6.5, sort: 'votes' }, art: '/A6I3M4MIA2Pi2gS6vGdg2eVlVXT.jpg' }, // Altered Carbon
  },
  {
    id: 'sports',
    name: 'Game day',
    about: 'Sports dramas',
    hue: 18,
    movie: { filters: { genres: [18], notGenres: [16], keywords: [6075, 209476], rating: 7, sort: 'votes' }, art: '/kODNw6GJNdgldUMEhKPlCw8wQCr.jpg' }, // Creed
  },
  {
    id: 'medical',
    name: 'Paging the doctor',
    about: 'Hospital dramas',
    hue: 176,
    tv: { filters: { notGenres: [16], keywords: [11612, 208788], rating: 7, sort: 'votes' }, art: '/r0Q6eeN9L1ORL9QsV0Sg8ZV3vnv.jpg' }, // House
  },
  {
    id: 'vampires',
    name: 'Creatures of the night',
    about: 'Vampires',
    hue: 345,
    movie: { filters: { genres: [27], notGenres: [16, 35, 10751], keywords: [3133, 15032], notKeywords: [9715], rating: 6, sort: 'votes' }, art: '/6cwkM6dkWU4F9YM0JCIqLDK2Aue.jpg' }, // Interview with the Vampire
    tv: { filters: { notGenres: [16, 10762], keywords: [3133], rating: 6.5, sort: 'votes' }, art: '/lBmlLro9ZfY815ZXE5NKhYNxPRQ.jpg' }, // Buffy the Vampire Slayer
  },
  {
    id: 'gentlemonsters',
    name: 'Gentle monsters',
    about: 'Friendly beasts and dragons',
    hue: 186,
    kids: ['movie'],
    movie: { filters: { genres: [10751], keywords: [1299, 12554, 252343], rating: 6.5, sort: 'votes' }, art: '/c7VbRPlev1bRfKvTxr98erw5T7B.jpg' }, // Monsters, Inc.
  },
  {
    id: 'highfantasy',
    name: 'Quests and dragons',
    about: 'High fantasy',
    hue: 268,
    tv: { filters: { genres: [10765], notGenres: [16], keywords: [12554, 177912, 211227, 234213], rating: 6.5, sort: 'votes' }, art: '/577eXC8wFQT0eUrJcgznSiFPRmk.jpg' }, // House of the Dragon
  },
  {
    id: 'koreanthrillers',
    name: 'Seoul after dark',
    about: 'Korean thrillers',
    hue: 206,
    movie: { filters: { genres: [53], rating: 7, language: 'ko', sort: 'votes' }, art: '/rwf5SUTiEsmfkXAgy15R0UtJUtv.jpg' }, // Oldboy (2003)
  },
  {
    id: 'roadtrips',
    name: 'Open road',
    about: 'Road trips',
    hue: 22,
    movie: { filters: { notGenres: [14, 16, 27, 28], keywords: [7312], rating: 6.5, sort: 'votes' }, art: '/twdtjJm31AExNx73DXaD4KRNU9c.jpg' }, // Little Miss Sunshine
  },
  {
    id: 'procedurals',
    name: 'Case files',
    about: 'Police procedurals',
    hue: 212,
    tv: { filters: { keywords: [268067], rating: 7, sort: 'votes' }, art: '/lpDVJuIro21gtMj9iXMFKHuroZN.jpg' }, // Mindhunter
  },
  {
    id: 'antiquity',
    name: 'Swords and empires',
    about: 'The ancient world',
    hue: 40,
    movie: { filters: { notGenres: [16, 35], keywords: [1394, 1405, 5049, 162861, 278700, 317728], rating: 6.5, sort: 'votes' }, art: '/Ar7QuJ7sJEiC0oP3I8fKBKIQD9u.jpg' }, // Gladiator
  },
  {
    id: 'adultanimation',
    name: 'Cartoons after dark',
    about: 'Animation for adults',
    hue: 100,
    tv: { filters: { keywords: [161919], rating: 7, language: 'en', sort: 'votes' }, art: '/iFOkrSrJRwE27PwbyQeYLlMJXzw.jpg' }, // Rick and Morty
  },
  {
    id: 'stopmotion',
    name: 'Frame by frame',
    about: 'Stop motion',
    hue: 172,
    kids: ['movie'],
    movie: { filters: { keywords: [10121], rating: 6.5, sort: 'votes' }, art: '/hofnlIyF6bePkgQOpcuRWLvzf15.jpg' }, // Coraline
  },
  {
    id: 'eightieshorror',
    name: 'VHS nightmares',
    about: 'Horror of the 1980s',
    hue: 318,
    movie: { filters: { genres: [27], from: 1980, to: 1989, rating: 6, sort: 'votes' }, art: '/nzSjTiecdosBfwMGAdpt9CxltCI.jpg' }, // A Nightmare on Elm Street (1984)
  },
  {
    id: 'perioddrama',
    name: 'Corsets and carriages',
    about: 'Period dramas',
    hue: 328,
    tv: { filters: { notGenres: [80, 10759], keywords: [15060, 195013], rating: 7, sort: 'votes' }, art: '/6umsRLI7t0ydFwCl0JNEIO0q2LH.jpg' }, // Bridgerton
  },
  {
    id: 'musicians',
    name: 'Backstage pass',
    about: 'Musicians on screen',
    hue: 305,
    movie: { filters: { genres: [10402], notGenres: [16, 99], keywords: [4048, 5565, 18001], rating: 7, sort: 'votes' }, art: '/dcvbs8z0GEXslC1kCT77x19XDeR.jpg' }, // Bohemian Rhapsody
  },
  {
    id: 'samurai',
    name: 'Way of the sword',
    about: 'Samurai',
    hue: 5,
    movie: { filters: { notGenres: [16], keywords: [1462], rating: 6.5, sort: 'votes' }, art: '/qvZ91FwMq6O47VViAr8vZNQz3WI.jpg' }, // Seven Samurai
  },
  {
    id: 'truecrime',
    name: 'True crime',
    about: 'Documentary series',
    hue: 2,
    tv: { filters: { genres: [99], keywords: [33722], rating: 7, sort: 'votes' }, art: '/xvTMD2R3sVesWPvQN8gVYEeFWDV.jpg' }, // Unsolved Mysteries (2020)
  },
  {
    id: 'videogames',
    name: 'Player one',
    about: 'Video game worlds',
    hue: 190,
    kids: ['movie'],
    movie: { filters: { keywords: [282, 41645], rating: 6, sort: 'votes' }, art: '/uUa6jgSr5BQpcBhhaz1PV1JhSa4.jpg' }, // TRON: Legacy
    tv: { filters: { keywords: [41645], rating: 7, sort: 'votes' }, art: '/5cvnxEHT3e39DvT6ARw4GNCFrB0.jpg' }, // Arcane
  },
  {
    id: 'noir',
    name: 'Shadows and smoke',
    about: 'Film noir',
    hue: 225,
    movie: { filters: { keywords: [9807], rating: 7, sort: 'votes' }, art: '/rLLhOCgAjuvlKmjUqVb7P1UAbUI.jpg' }, // The Third Man
  },
  {
    id: 'legal',
    name: 'Order in the court',
    about: 'Legal dramas',
    hue: 34,
    tv: { filters: { keywords: [10909, 214780, 222517], notKeywords: [9715], rating: 7, sort: 'votes' }, art: '/rfxryDIv8huejujg4JueDJx8zCz.jpg' }, // Better Call Saul
  },
  {
    id: 'tragicromance',
    name: 'Star-crossed',
    about: 'Tragic romance',
    hue: 236,
    movie: { filters: { genres: [18, 10749], keywords: [6564, 10163, 10703], rating: 7, sort: 'votes' }, art: '/oQaVV7p916HO5MDI820zzs1pin9.jpg' }, // The Fault in Our Stars
  },
  {
    id: 'smalltown',
    name: 'Small town secrets',
    about: 'Mysteries far from the city',
    hue: 132,
    tv: { filters: { genres: [9648], keywords: [1415], rating: 7, sort: 'votes' }, art: '/j5w04XEuFv85N3RIovXBJIHxjSb.jpg' }, // Twin Peaks
  },
  {
    id: 'hongkong',
    name: 'Hong Kong action',
    about: 'In Cantonese',
    hue: 14,
    movie: { filters: { genres: [28], rating: 6.5, language: 'cn', sort: 'votes' }, art: '/69QJSMkm5Hh0x9fLElZ8hjv5N4P.jpg' }, // Ip Man
  },
  {
    id: 'mockumentaries',
    name: 'Talking to camera',
    about: 'Mockumentaries',
    hue: 112,
    tv: { filters: { keywords: [11800], rating: 7, sort: 'votes' }, art: '/s3owzvmihtDrunVxB2DyGjn9iJt.jpg' }, // Abbott Elementary
  },
  {
    id: 'dinosaurs',
    name: 'When dinosaurs ruled',
    about: 'Dinosaurs',
    hue: 84,
    kids: ['movie'],
    // Not the giant monsters, which have a tile of their own.
    movie: { filters: { keywords: [12616], notKeywords: [11100, 161791], rating: 6, sort: 'votes' }, art: '/f082quUW2kAtZXFZVGEfhwacZoG.jpg' }, // Jurassic Park
  },
  {
    id: 'nature',
    name: 'The natural world',
    about: 'Nature documentaries',
    hue: 126,
    tv: { filters: { genres: [99], keywords: [9902, 18330, 221355], rating: 7.5, sort: 'votes' }, art: '/1DYpBOVdb7Mzc9DgMCdIBTN1JEC.jpg' }, // Planet Earth II
  },
  {
    id: 'christmas',
    name: 'Holiday favourites',
    about: 'Christmas',
    hue: 142,
    kids: ['movie'],
    movie: { filters: { notGenres: [27, 28, 53], keywords: [207317], rating: 6.5, sort: 'votes' }, art: '/cYQvXNPZLow73lhspVQ7CYlT3Mi.jpg' }, // Klaus
  },
  {
    id: 'anthologies',
    name: 'A new story each time',
    about: 'Anthology series',
    hue: 274,
    tv: { filters: { keywords: [9706], rating: 7, sort: 'votes' }, art: '/dg3OindVAGZBjlT3xYKqIAdukPL.jpg' }, // Black Mirror
  },
  {
    id: 'mecha',
    name: 'Giant robots',
    about: 'Mecha',
    hue: 258,
    tv: { filters: { keywords: [10046], rating: 7, sort: 'votes' }, art: '/2NNKYsWXoO9w8fMctWX7utqyh95.jpg' }, // Neon Genesis Evangelion
  },
  {
    id: 'sketch',
    name: 'Bits and sketches',
    about: 'Sketch comedy',
    hue: 16,
    tv: { filters: { keywords: [156203], rating: 7, sort: 'votes' }, art: '/qo5H027TuPR3FpTMLD2l9IOLjMy.jpg' }, // Key & Peele
  },
  {
    id: 'preschool',
    name: 'For the little ones',
    about: 'Preschool shows',
    hue: 56,
    kids: ['tv'],
    tv: { filters: { genres: [10762], keywords: [18257, 197692], rating: 6, sort: 'votes' }, art: '/tWdNZ3xuFBhJ2ZoQ9vShNGHTb85.jpg' }, // Bluey
  },
  {
    id: 'shorts',
    name: 'Short and sweet',
    about: 'Under 40 minutes',
    hue: 180,
    kids: ['movie'],
    // The tag as well as the length: TMDB's running time alone lets some full-length films through.
    movie: { filters: { keywords: [263548], rating: 7, runtimeMax: 40, sort: 'votes' }, art: '/4GWYk5VP9qu1rNSeNAwNaBy9mwS.jpg' }, // Piper
  },
  {
    id: 'standup',
    name: 'Mic drop',
    about: 'Stand-up specials',
    hue: 8,
    movie: { filters: { keywords: [9716], rating: 7, sort: 'votes' }, art: '/9sfVyE3sP2dkCwDyV7UlYP5TAAR.jpg' }, // Bo Burnham: Inside
  },
  {
    id: 'silent',
    name: 'The silent era',
    about: 'Made before 1930',
    hue: 38,
    movie: { filters: { to: 1929, rating: 7, sort: 'votes' }, art: '/eeMoFKxjjiCi6iep2GEZtSAMYIr.jpg' }, // Metropolis
  },
];

/** The themes there are for movies (or shows), in tile order. A Kids profile is offered the suitable ones only. */
export const themesFor = (kind: Kind, kids = false): Theme[] => THEMES.filter((t) => !!t[kind] && (!kids || !!t.kids?.includes(kind)));

/** A theme's filters for a kind, or null when it has none for it. */
export function themeFilters(theme: Theme, kind: Kind): DiscoverFilters | null {
  const set = theme[kind];
  return set ? { ...set.filters, kind: kind === 'tv' ? 'tv' : undefined } : null;
}

// ---------- Decades ----------

/** The first decade there is a tile for. */
export const FIRST_DECADE = 1960;

/** The decades to browse by, as their first years, this one first: 2020, 2010, … 1960. */
export function decadesUntil(year: number): number[] {
  const out: number[] = [];
  for (let d = Math.floor(year / 10) * 10; d >= FIRST_DECADE; d -= 10) out.push(d);
  return out;
}

/**
 * A decade as Discover filters: its ten years, the well regarded titles only, the ones the most
 * people have rated first. That opens the 1980s with the films everyone means by "the eighties".
 */
export function decadeFilters(decade: number, kind: Kind): DiscoverFilters {
  return { kind: kind === 'tv' ? 'tv' : undefined, from: decade, to: decade + 9, rating: 7, sort: 'votes' };
}
