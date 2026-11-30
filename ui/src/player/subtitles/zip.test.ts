import { describe, expect, it } from 'vitest';
import { isRar, isZip, listZip, pickSubtitleEntry, readZipEntry, subtitleExtension, type ZipEntry } from './zip';

const enc = new TextEncoder();
const u16 = (n: number) => [n & 255, (n >> 8) & 255];
const u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];

async function deflateRaw(raw: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([raw as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A zip archive as archivers write them: each file's header and data, then the directory. */
async function makeZip(files: { name: string; text: string; store?: boolean; encrypted?: boolean }[]): Promise<Uint8Array> {
  const parts: number[] = [];
  const directory: number[] = [];
  for (const f of files) {
    const name = enc.encode(f.name);
    const raw = enc.encode(f.text);
    const data = f.store ? raw : await deflateRaw(raw);
    const method = f.store ? 0 : 8;
    const flags = 0x800 | (f.encrypted ? 1 : 0);
    const offset = parts.length;
    parts.push(...u32(0x04034b50), ...u16(20), ...u16(flags), ...u16(method), ...u32(0), ...u32(0), ...u32(data.length), ...u32(raw.length), ...u16(name.length), ...u16(0), ...name, ...data);
    directory.push(...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(flags), ...u16(method), ...u32(0), ...u32(0), ...u32(data.length), ...u32(raw.length), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset), ...name);
  }
  const start = parts.length;
  parts.push(...directory, ...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(directory.length), ...u32(start), ...u16(0));
  return new Uint8Array(parts);
}

const SRT = '1\n00:00:01,000 --> 00:00:02,500\nWhere were you last night?\n\n2\n00:00:03,000 --> 00:00:04,000\nÉtais-tu là ?\n';
const text = (b: Uint8Array) => new TextDecoder().decode(b);
const entry = (name: string, patch: Partial<ZipEntry> = {}): ZipEntry => ({ name, method: 8, compressedSize: 10, size: 20, offset: 0, encrypted: false, ...patch });

describe('reading a zip', () => {
  it('lists the files and reads one back, deflated or stored', async () => {
    const zip = await makeZip([
      { name: 'Movie.2010.1080p.srt', text: SRT },
      { name: 'readme.txt', text: 'hello', store: true },
    ]);
    expect(isZip(zip)).toBe(true);
    const entries = listZip(zip);
    expect(entries.map((e) => [e.name, e.method, e.size])).toEqual([
      ['Movie.2010.1080p.srt', 8, enc.encode(SRT).length],
      ['readme.txt', 0, 5],
    ]);
    expect(text(await readZipEntry(zip, entries[0]))).toBe(SRT);
    expect(text(await readZipEntry(zip, entries[1]))).toBe('hello');
  });

  it('reads an archive that sits inside a larger buffer', async () => {
    const zip = await makeZip([{ name: 'a.srt', text: SRT }]);
    const padded = new Uint8Array(zip.length + 7);
    padded.set(zip, 7);
    const view = padded.subarray(7);
    expect(text(await readZipEntry(view, listZip(view)[0]))).toBe(SRT);
  });

  it('refuses what it cannot or should not open', async () => {
    expect(() => listZip(enc.encode('1\n00:00:01,000 --> 00:00:02,000\nNot a zip\n'))).toThrow('not a zip');
    expect(isZip(enc.encode(SRT))).toBe(false);
    expect(isRar(new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00]))).toBe(true);
    const locked = await makeZip([{ name: 'a.srt', text: SRT, encrypted: true }]);
    await expect(readZipEntry(locked, listZip(locked)[0])).rejects.toThrow('password');
    const zip = await makeZip([{ name: 'a.srt', text: SRT }]);
    await expect(readZipEntry(zip, { ...listZip(zip)[0], size: 64 * 1024 * 1024 })).rejects.toThrow('too large');
    await expect(readZipEntry(zip, { ...listZip(zip)[0], method: 12 })).rejects.toThrow('cannot open');
    await expect(readZipEntry(zip, { ...listZip(zip)[0], offset: 3 })).rejects.toThrow('damaged');
  });

  it('stops a small archive from unpacking into something huge', async () => {
    // 20 MB of one letter deflates to a few kilobytes; the directory claims it is small.
    const bomb = await makeZip([{ name: 'a.srt', text: 'a'.repeat(20 * 1024 * 1024) }]);
    await expect(readZipEntry(bomb, { ...listZip(bomb)[0], size: 100 })).rejects.toThrow('too large');
  });
});

describe('choosing the subtitle in an archive', () => {
  it('takes the subtitle file, not what came with it', () => {
    const picked = pickSubtitleEntry([entry('__MACOSX/._Movie.srt'), entry('sub/'), entry('info.nfo'), entry('.hidden.srt'), entry('Subs/Movie.2010.srt'), entry('empty.srt', { size: 0 })]);
    expect(picked?.name).toBe('Subs/Movie.2010.srt');
    expect(pickSubtitleEntry([entry('poster.jpg'), entry('readme.txt')])).toBeUndefined();
    expect(pickSubtitleEntry([])).toBeUndefined();
  });

  it('prefers plain text formats, and passes over image subtitles that need a second file', () => {
    expect(pickSubtitleEntry([entry('a.vtt'), entry('a.ass'), entry('a.srt')])?.name).toBe('a.srt');
    expect(pickSubtitleEntry([entry('a.sub'), entry('a.idx')])).toBeUndefined();
    expect(pickSubtitleEntry([entry('a.sub')])?.name).toBe('a.sub');
  });

  it('takes the episode asked for out of a season pack', () => {
    const pack = [entry('Show.S01E01.srt'), entry('Show.S01E02.srt'), entry('Show.S01E03.srt'), entry('Show.S01E02.ass')];
    expect(pickSubtitleEntry(pack, { season: 1, episode: 2 })?.name).toBe('Show.S01E02.srt');
    // A pack without this episode: nothing, rather than another episode's lines.
    expect(pickSubtitleEntry(pack, { season: 1, episode: 9 })).toBeUndefined();
    // One file only: it is the one, whatever it is called.
    expect(pickSubtitleEntry([entry('english.srt')], { season: 1, episode: 9 })?.name).toBe('english.srt');
    // Several files that are not episodes (two languages of one film).
    expect(pickSubtitleEntry([entry('english.srt'), entry('french.srt')], { season: 1, episode: 9 })?.name).toBe('english.srt');
  });

  it('names the kept file by what it is', () => {
    expect(subtitleExtension('Movie.ASS', enc.encode('x'))).toBe('ass');
    expect(subtitleExtension('download', enc.encode('[Script Info]\nTitle: x'))).toBe('ass');
    expect(subtitleExtension(undefined, enc.encode('WEBVTT\n\n00:01.000 --> 00:02.000'))).toBe('vtt');
    expect(subtitleExtension('file.php', enc.encode(SRT))).toBe('srt');
  });
});
