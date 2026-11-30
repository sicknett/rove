// Bytes to text, a piece at a time. Playlists and guides are UTF-8 nearly always; the ones that
// are not are old lists in a Windows code page. So: UTF-8 while it holds; if the very first piece
// is not UTF-8, Windows-1252 from the start; if a later piece has a stray bad byte, UTF-8 goes on
// with that byte replaced.

export class TextStream {
  /** The encoding in use, for a line in the diagnostics. */
  encoding: string;
  private decoder: TextDecoder;
  private strict: boolean;
  private first = true;

  /** `charset` is what the server named in its Content-Type, if anything. */
  constructor(charset?: string) {
    let decoder: TextDecoder | null = null;
    const name = (charset ?? '').trim().toLowerCase();
    if (name && name !== 'utf-8' && name !== 'utf8') {
      try {
        decoder = new TextDecoder(name);
      } catch {
        decoder = null;
      }
    }
    this.strict = !decoder;
    this.decoder = decoder ?? new TextDecoder('utf-8', { fatal: true });
    this.encoding = this.decoder.encoding;
  }

  /** The text of the next piece. A character cut in two by the end of a piece waits for the rest. */
  push(bytes: Uint8Array): string {
    const first = this.first;
    this.first = false;
    if (!this.strict) return this.decoder.decode(bytes, { stream: true });
    try {
      return this.decoder.decode(bytes, { stream: true });
    } catch {
      this.strict = false;
      this.decoder = new TextDecoder(first ? 'windows-1252' : 'utf-8');
      this.encoding = this.decoder.encoding;
      return this.decoder.decode(bytes, { stream: true });
    }
  }

  end(): string {
    try {
      return this.decoder.decode();
    } catch {
      return '';
    }
  }
}

/** `charset=…` out of a Content-Type header. */
export function charsetOf(contentType: string | undefined): string | undefined {
  const m = /charset\s*=\s*"?([\w-]+)/i.exec(contentType ?? '');
  return m ? m[1] : undefined;
}
