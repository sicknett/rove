// Reading a subtitle out of a zip archive. Some sources hand subtitles over zipped, sometimes a
// whole season in one archive; mpv cannot open that from an address, so the page takes the one
// file out and hands it to the shell (shell/src/subs.rs) for mpv to load.
//
// Only what such archives use: stored and deflated entries, no encryption, no zip64.

import { namesEpisode } from './subdl';

export interface ZipEntry {
  name: string;
  /** 0 stored, 8 deflated. */
  method: number;
  compressedSize: number;
  size: number;
  /** Where the entry's local header starts. */
  offset: number;
  encrypted: boolean;
}

const MAX_ENTRIES = 5000;
/** A subtitle is text; this is far beyond any, and stops a small archive from unpacking into gigabytes. */
export const MAX_SUBTITLE_BYTES = 16 * 1024 * 1024;

export const isZip = (bytes: Uint8Array) => bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
/** RAR archives are not opened: ROVE has nothing to unpack them with. */
export const isRar = (bytes: Uint8Array) => bytes.length > 6 && bytes[0] === 0x52 && bytes[1] === 0x61 && bytes[2] === 0x72 && bytes[3] === 0x21;

const decoder = (utf8: boolean) => new TextDecoder(utf8 ? 'utf-8' : 'latin1');

/** The files in an archive, read from its central directory. Throws when the bytes are not a zip. */
export function listZip(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end record sits at the very end, before an optional comment of up to 65535 bytes.
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error('not a zip archive');
  const count = Math.min(view.getUint16(end + 10, true), MAX_ENTRIES);
  let at = view.getUint32(end + 16, true);
  const out: ZipEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) break;
    const flags = view.getUint16(at + 8, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const name = decoder((flags & 0x800) !== 0).decode(bytes.subarray(at + 46, at + 46 + nameLength));
    out.push({ name, method: view.getUint16(at + 10, true), compressedSize: view.getUint32(at + 20, true), size: view.getUint32(at + 24, true), offset: view.getUint32(at + 42, true), encrypted: (flags & 1) !== 0 });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return out;
}

async function inflateRaw(data: Uint8Array, limit: number): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      throw new Error('the file in the archive is too large to be a subtitle');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** One file's bytes out of the archive. */
export async function readZipEntry(bytes: Uint8Array, entry: ZipEntry): Promise<Uint8Array> {
  if (entry.encrypted) throw new Error('the archive is password-protected');
  if (entry.size > MAX_SUBTITLE_BYTES) throw new Error('the file in the archive is too large to be a subtitle');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (entry.offset + 30 > bytes.length || view.getUint32(entry.offset, true) !== 0x04034b50) throw new Error('the archive is damaged');
  const start = entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true);
  const data = bytes.subarray(start, start + entry.compressedSize);
  if (data.length !== entry.compressedSize) throw new Error('the archive is cut short');
  if (entry.method === 0) return data.slice();
  if (entry.method === 8) return inflateRaw(data, MAX_SUBTITLE_BYTES);
  throw new Error('the archive is packed in a way ROVE cannot open');
}

/** Formats in the order they are preferred when an archive has the same subtitle in several. */
const FORMATS = ['srt', 'ass', 'ssa', 'vtt', 'smi', 'sub'];
const formatOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? '';
const baseName = (name: string) => name.split('/').pop() ?? name;

/**
 * The subtitle to take from an archive: for an episode, the file whose name says that episode
 * (a pack holds the whole season); otherwise the first subtitle file. Mac resource files and
 * image subtitles that need a second file (`.sub` beside `.idx`) are passed over.
 */
export function pickSubtitleEntry(entries: ZipEntry[], want: { season?: number; episode?: number } = {}): ZipEntry | undefined {
  const hasIdx = entries.some((e) => /\.idx$/i.test(e.name));
  const subs = entries.filter((e) => {
    const base = baseName(e.name);
    const format = formatOf(base);
    if (e.name.endsWith('/') || e.name.startsWith('__MACOSX/') || base.startsWith('.') || e.encrypted || e.size === 0) return false;
    return FORMATS.includes(format) && !(format === 'sub' && hasIdx);
  });
  const byFormat = (list: ZipEntry[]) => [...list].sort((a, b) => FORMATS.indexOf(formatOf(a.name)) - FORMATS.indexOf(formatOf(b.name)))[0];
  if (want.episode !== undefined && subs.length > 1) {
    const named = subs.filter((e) => namesEpisode(baseName(e.name), want.season, want.episode!));
    if (named.length) return byFormat(named);
    // Several files and none says this episode: taking the first would show another episode's lines.
    const episodes = subs.filter((e) => /s\d+[ ._-]*e\d+|\d+x\d+/i.test(baseName(e.name)));
    if (episodes.length > 1) return undefined;
  }
  return byFormat(subs);
}

/** The extension the kept file gets, so mpv reads it as the right format. */
export function subtitleExtension(name: string | undefined, bytes: Uint8Array): string {
  const format = formatOf(name ?? '');
  if (FORMATS.includes(format)) return format;
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 64));
  if (/^﻿?\s*\[Script Info\]/i.test(head) || head.includes('[Script Info]')) return 'ass';
  if (/^﻿?\s*WEBVTT/.test(head)) return 'vtt';
  return 'srt';
}
