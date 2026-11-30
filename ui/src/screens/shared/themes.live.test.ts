// The themes and decades against TMDB itself: what each tile's first page really holds today.
// Skipped unless asked for, because it makes about two hundred requests:
//
//   ROVE_THEMES_LIVE=1 npx vitest run src/screens/shared/themes.live.test.ts
//
// It needs the TMDB key the app is built with (ui/.env.local, VITE_TMDB_API_KEY). Every request
// is written by the app's own code (discover/filters.ts `toSource`, meta/tmdbSources.ts
// `discoverRequest`), so what is checked is what a tile opens and what a saved row asks for.
//
// Run it before a release that touches the themes, and now and then besides: titles gain and
// lose keywords on TMDB, and a tile's picture can be replaced there. It prints the first five
// titles of every set, and fails for a set that no longer fills a page, for two themes that have
// grown into each other, and for a picture TMDB no longer serves. A picture that is no longer
// the backdrop of a title on the first page is only reported: the tile still looks right.

import { describe, expect, it, vi } from 'vitest';

vi.mock('../../meta/tmdb', () => ({ tmdb: async () => ({ results: [] }), tmdbImage: () => undefined }));

const { discoverRequest } = await import('../../meta/tmdbSources');
const F = await import('../discover/filters');
const { decadeFilters, decadesUntil, themeFilters, themesFor, THEMES } = await import('./themes');
type Kind = import('./genres').Kind;
type DiscoverFilters = import('../../nav/router').DiscoverFilters;

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const live = env.ROVE_THEMES_LIVE === '1';
const key = ((import.meta.env.VITE_TMDB_API_KEY as string | undefined) ?? env.VITE_TMDB_API_KEY ?? '').trim();

interface Title {
  id: number;
  name: string;
  year: string;
  backdrop: string | null;
}

interface Page {
  total: number;
  titles: Title[];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One page of what a filter set finds, asked for as the app asks. The key is never part of an error. */
async function firstPage(filters: DiscoverFilters, kids: boolean, label: string): Promise<Page> {
  const { kind, params } = discoverRequest(F.toSource(filters, { kids }), 1);
  const query = new URLSearchParams({ language: 'en-US', ...params });
  const headers: Record<string, string> = {};
  if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
  else query.set('api_key', key);
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`https://api.themoviedb.org/3/discover/${kind}?${query}`, { headers }).catch(() => null);
    if (res?.ok) {
      const body = (await res.json()) as { total_results?: number; results?: { id: number; title?: string; name?: string; release_date?: string; first_air_date?: string; backdrop_path?: string | null }[] };
      return { total: body.total_results ?? 0, titles: (body.results ?? []).map((r) => ({ id: r.id, name: r.title ?? r.name ?? '?', year: (r.release_date ?? r.first_air_date ?? '').slice(0, 4), backdrop: r.backdrop_path ?? null })) };
    }
    if (attempt >= 3) throw new Error(`TMDB did not answer for ${label} (HTTP ${res?.status ?? 'none'})`);
    await sleep(1500 * (attempt + 1));
  }
}

const KINDS: Kind[] = ['movie', 'tv'];
const five = (p: Page) => p.titles.slice(0, 5).map((t) => `${t.name} (${t.year})`).join(' · ');

describe.skipIf(!live)('themes and decades, as TMDB answers them today', () => {
  it('has the key the app is built with', () => {
    expect(key.length).toBeGreaterThan(10);
  });

  const pages = new Map<string, Page>();

  it('finds a full first page for every theme', async () => {
    const short: string[] = [];
    for (const kind of KINDS) {
      console.log(`\n=== ${kind === 'tv' ? 'Shows' : 'Movies'}: ${themesFor(kind).length} themes`);
      for (const t of themesFor(kind)) {
        const page = await firstPage(themeFilters(t, kind)!, false, `${t.id} (${kind})`);
        pages.set(`${kind}:${t.id}`, page);
        console.log(`${t.name} [${t.id}] — ${page.total} in all — ${five(page)}`);
        if (page.titles.length < 20) short.push(`${t.id} (${kind}): ${page.total}`);
      }
    }
    expect(short).toEqual([]);
  }, 300_000);

  it('finds a full first page for every theme a Kids profile is offered, inside what it may see', async () => {
    const short: string[] = [];
    for (const kind of KINDS) {
      console.log(`\n=== Kids, ${kind === 'tv' ? 'shows' : 'movies'}: ${themesFor(kind, true).length} themes`);
      for (const t of themesFor(kind, true)) {
        const page = await firstPage(themeFilters(t, kind)!, true, `${t.id} (${kind}, kids)`);
        console.log(`${t.name} [${t.id}] — ${page.total} in all — ${five(page)}`);
        if (page.titles.length < 20) short.push(`${t.id} (${kind}, kids): ${page.total}`);
      }
    }
    expect(short).toEqual([]);
  }, 120_000);

  it('keeps the themes apart: no two share more than a quarter of their first page', () => {
    const close: string[] = [];
    for (const kind of KINDS) {
      const of = themesFor(kind);
      for (let i = 0; i < of.length; i++) {
        for (let j = i + 1; j < of.length; j++) {
          const a = new Set(pages.get(`${kind}:${of[i].id}`)?.titles.map((t) => t.id));
          const shared = (pages.get(`${kind}:${of[j].id}`)?.titles ?? []).filter((t) => a.has(t.id)).length;
          if (shared > 5) close.push(`${of[i].id} and ${of[j].id} (${kind}): ${shared} of 20`);
        }
      }
    }
    expect(close).toEqual([]);
  });

  it('still has every tile’s picture on TMDB’s image host', async () => {
    const gone: string[] = [];
    const moved: string[] = [];
    let bytes = 0;
    let count = 0;
    for (const kind of KINDS) {
      for (const t of themesFor(kind)) {
        const art = t[kind]!.art;
        const res = await fetch(`https://image.tmdb.org/t/p/w300${art}`, { method: 'HEAD' }).catch(() => null);
        if (!res?.ok) gone.push(`${t.id} (${kind}): ${art}`);
        else {
          bytes += Number(res.headers.get('content-length') ?? 0);
          count++;
        }
        const from = pages.get(`${kind}:${t.id}`)?.titles.find((x) => x.backdrop === art);
        if (!from) moved.push(`${t.id} (${kind})`);
      }
    }
    console.log(`\n=== Pictures: ${count} served, ${Math.round(bytes / 1024)} KB at 300 wide in all (${Math.round(bytes / Math.max(1, count) / 1024)} KB each)`);
    if (moved.length) console.log(`No longer the backdrop of a title on the first page (worth a new pick): ${moved.join(', ')}`);
    expect(gone).toEqual([]);
  }, 120_000);

  it('finds a full first page for every decade', async () => {
    const short: string[] = [];
    for (const kind of KINDS) {
      console.log(`\n=== Decades, ${kind === 'tv' ? 'shows' : 'movies'}`);
      for (const d of decadesUntil(new Date().getFullYear())) {
        for (const kids of [false, true]) {
          const page = await firstPage(decadeFilters(d, kind), kids, `${d}s (${kind}${kids ? ', kids' : ''})`);
          console.log(`${d}s${kids ? ' (Kids)' : ''} — ${page.total} in all — ${five(page)}`);
          // A Kids profile's shows thin out before the 1980s: what there is is shown, and it is said here.
          if (page.titles.length < 20 && !kids) short.push(`${d}s (${kind}): ${page.total}`);
        }
      }
    }
    expect(short).toEqual([]);
  }, 120_000);
});

describe.skipIf(live)('themes against TMDB', () => {
  it(`is a check that runs when asked for (${THEMES.length} themes): ROVE_THEMES_LIVE=1`, () => {
    expect(live).toBe(false);
  });
});
