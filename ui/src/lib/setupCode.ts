// Sharing a setup with a short code (protocol version 2, docs/apple/short-code.md): the sending
// device presses Create code and shows 8 characters; the receiving device types them; the setup
// travels between them sealed. Underneath, it is still a long code (shareCode.ts) pointing at an
// encrypted copy (share.ts), but nobody sees or types that any more.
//
// The code is never sent anywhere. It is the password of a password-authenticated key exchange
// (CPace over X25519) and, stretched with PBKDF2, the name of a topic on ntfy.sh, the mailbox both
// devices post to. Everything posted is public by design (a share point, a device name, an
// exchange id) or sealed with AES-256-GCM under keys only the two devices have.
//
// Version 1 (ROVE on Apple devices before this) had the roles the other way round: the receiver
// showed the code and the sender typed it. Its labels are kept below for the checks against the
// Apple app's test vectors, which prove the shared construction.

import { nativeFetch } from './native';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** Letters and digits in a short code. */
export const SHORT_CODE_LENGTH = 8;
/** How long a code is good for, from when its offer is posted. */
export const SHORT_CODE_SECONDS = 600;
/** How old an offer the receiver still answers, by the mailbox's clock: the ten minutes and some slack. */
const OFFER_MAX_AGE = 630;
/** How long either side waits for the other's next message once the exchange has begun. */
const STEP_WAIT_MS = 120_000;

export const MAILBOX_BASE = 'https://ntfy.sh/';
/** What this device is called to the other one. */
export const THIS_DEVICE = 'Windows PC';

/** The labels that keep one version's messages and keys from ever fitting another's. */
export const LABELS = {
  1: { salt: 'rove setup mailbox v1', channel: 'ROVE setup code 1' },
  2: { salt: 'rove setup mailbox v2', channel: 'ROVE setup code 2', keys: 'ROVE setup code keys 2', setupAd: 'ROVE setup code setup 2', doneAd: 'ROVE setup code done 2' },
} as const;
const V2 = LABELS[2];

const enc = new TextEncoder();
const dec = new TextDecoder();
const ascii = (s: string) => enc.encode(s);

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
export const fromHex = (h: string) => new Uint8Array((h.match(/../g) ?? []).map((x) => parseInt(x, 16)));
export const toB64 = (b: Uint8Array) => btoa(Array.from(b, (x) => String.fromCharCode(x)).join(''));
function fromB64(s: unknown, length?: number): Uint8Array | null {
  if (typeof s !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(s) || s.length % 4) return null;
  try {
    const out = Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
    return length === undefined || out.length === length ? out : null;
  } catch {
    return null;
  }
}
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

// ---------- The code ----------

/** A new code: 40 random bits in the long code's alphabet, normalised (no hyphen). */
export function makeShortCode(bytes: Uint8Array = random(5)): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = '';
  for (let i = 7; i >= 0; i--) out += ALPHABET[Number((n >> BigInt(i * 5)) & 31n)];
  return out;
}

/** "7KQ2M9XD" as it is shown: "7KQ2-M9XD". */
export const showShortCode = (code: string) => (code.length > 4 ? `${code.slice(0, 4)}-${code.slice(4)}` : code);

/** What was typed, normalised, or null when it is not a short code. */
export function readShortCode(text: string): string | null {
  const code = text
    .toUpperCase()
    .replace(/[\s\-–—_.:]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  return code.length === SHORT_CODE_LENGTH && [...code].every((c) => ALPHABET.includes(c)) ? code : null;
}

/** The mailbox topic for a code: "rove-" and 16 bytes of PBKDF2 in hex. */
export async function mailboxTopic(code: string, salt: string = V2.salt): Promise<string> {
  const key = await crypto.subtle.importKey('raw', ascii(code), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: ascii(salt), iterations: 200_000, hash: 'SHA-256' }, key, 128);
  return `rove-${toHex(new Uint8Array(bits))}`;
}

/** A device name as both sides put it in the proofs: trimmed, no control characters, at most 80 characters, never empty. */
export function cleanName(name: string): string {
  // eslint-disable-next-line no-control-regex
  const tidy = name.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim();
  const chars = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? Array.from(new Intl.Segmenter().segment(tidy), (s) => s.segment) : Array.from(tidy);
  return chars.slice(0, 80).join('').trim() || 'Device';
}

// ---------- CPace over X25519 ----------

const P = 2n ** 255n - 19n;
const J = 486662n;
const mod = (a: bigint) => ((a % P) + P) % P;
function pow(b: bigint, e: bigint): bigint {
  let r = 1n;
  b = mod(b);
  while (e > 0n) {
    if (e & 1n) r = (r * b) % P;
    b = (b * b) % P;
    e >>= 1n;
  }
  return r;
}
const inv0 = (a: bigint) => pow(a, P - 2n);
const isSquare = (a: bigint) => pow(a, (P - 1n) / 2n) !== P - 1n;
const le = (b: Uint8Array) => b.reduceRight((n, x) => (n << 8n) | BigInt(x), 0n);
function toLe(n: bigint): Uint8Array {
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = Number((n >> BigInt(8 * i)) & 255n);
  return out;
}

/** RFC 9380 §6.7.1 map_to_curve_elligator2 for Curve25519 (Z = 2), u-coordinate only. */
function elligator2(u: bigint): bigint {
  let x1 = mod(-J * inv0(1n + 2n * u * u));
  if (x1 === 0n) x1 = mod(-J);
  const gx1 = mod(x1 * x1 * x1 + J * x1 * x1 + x1);
  return isSquare(gx1) ? x1 : mod(-x1 - J);
}

/** RFC 7748 X25519. */
export function x25519(scalar: Uint8Array, u: Uint8Array): Uint8Array {
  const k = scalar.slice();
  k[0] &= 248;
  k[31] &= 127;
  k[31] |= 64;
  const s = le(k);
  const ub = u.slice();
  ub[31] &= 127;
  const x1 = le(ub) % P;
  let [x2, z2, x3, z3] = [1n, 0n, x1, 1n];
  let swap = 0n;
  for (let t = 254; t >= 0; t--) {
    const bit = (s >> BigInt(t)) & 1n;
    if (swap ^ bit) [x2, x3, z2, z3] = [x3, x2, z3, z2];
    swap = bit;
    const A = mod(x2 + z2);
    const AA = (A * A) % P;
    const B = mod(x2 - z2);
    const BB = (B * B) % P;
    const E = mod(AA - BB);
    const C = mod(x3 + z3);
    const D = mod(x3 - z3);
    const DA = (D * A) % P;
    const CB = (C * B) % P;
    x3 = pow(DA + CB, 2n);
    z3 = (x1 * pow(DA - CB, 2n)) % P;
    x2 = (AA * BB) % P;
    z2 = (E * mod(AA + 121665n * E)) % P;
  }
  if (swap) [x2, z2] = [x3, z3];
  return toLe((x2 * inv0(z2)) % P);
}

/** LEB128 length, then the bytes. */
export function lv(x: Uint8Array | string): Uint8Array {
  const b = typeof x === 'string' ? enc.encode(x) : x;
  const len: number[] = [];
  let n = b.length;
  do {
    let byte = n & 0x7f;
    n >>>= 7;
    if (n) byte |= 0x80;
    len.push(byte);
  } while (n);
  return concat(Uint8Array.from(len), b);
}

const sha512 = async (b: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-512', b));

/** The exchange's generator for a code and an exchange id. */
export async function generator(code: string, sid: Uint8Array, channel: string = V2.channel): Promise<Uint8Array> {
  const dsi = lv('CPace255');
  const prs = lv(code);
  const pad = new Uint8Array(Math.max(0, 128 - dsi.length - prs.length - 1));
  const h = await sha512(concat(dsi, prs, lv(pad), lv(channel), lv(sid)));
  const r = h.slice(0, 32);
  r[31] &= 0x7f;
  return toLe(elligator2(le(r) % P));
}

export interface Keys {
  proveReceiver: Uint8Array;
  setup: Uint8Array;
  done: Uint8Array;
  transcript: Uint8Array;
}

/** Sender is the device that has the setup and shows the code; receiver types it. */
async function deriveKeys(k: Uint8Array, sid: Uint8Array, sender: { share: Uint8Array; name: string }, receiver: { share: Uint8Array; name: string }): Promise<Keys> {
  const transcript = concat(lv(sid), lv(sender.share), lv(sender.name), lv(receiver.share), lv(receiver.name));
  const isk = await sha512(concat(lv('CPace255_ISK'), lv(k), transcript));
  const ikm = await crypto.subtle.importKey('raw', isk, 'HKDF', false, ['deriveBits']);
  const okm = new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: sid, info: ascii(V2.keys) }, ikm, 768));
  return { proveReceiver: okm.slice(0, 32), setup: okm.slice(32, 64), done: okm.slice(64, 96), transcript };
}

async function receiverProof(keys: Keys): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', keys.proveReceiver, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, concat(ascii('receiver'), keys.transcript)));
}

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.reduce((d, x, i) => d | (x ^ b[i]), 0) === 0;
const allZero = (a: Uint8Array) => a.every((x) => x === 0);

async function sealJson(key: Uint8Array, ad: string, value: unknown): Promise<string> {
  const k = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt']);
  const nonce = random(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: ascii(ad) }, k, enc.encode(JSON.stringify(value))));
  return toB64(concat(nonce, ct));
}

async function openJson(key: Uint8Array, ad: string, sealed: unknown): Promise<Record<string, unknown> | null> {
  const b = fromB64(sealed);
  if (!b || b.length < 12 + 16) return null;
  try {
    const k = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['decrypt']);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12), additionalData: ascii(ad) }, k, b.slice(12));
    const v: unknown = JSON.parse(dec.decode(plain));
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

// ---------- The mailbox ----------

export interface MailMessage {
  id: string;
  /** The mailbox's clock, in seconds. */
  time: number;
  message: string;
}

export interface Mailbox {
  post(topic: string, text: string, signal?: AbortSignal): Promise<MailMessage>;
  /** The last 15 minutes of the topic, and the mailbox's clock (seconds) when it is known. */
  poll(topic: string, signal?: AbortSignal): Promise<{ messages: MailMessage[]; now: number | null }>;
  /** Calls `onMessage` with each message after `since` until `signal` ends; reconnects when the connection drops. */
  listen(topic: string, since: string, onMessage: (m: MailMessage) => void, signal: AbortSignal): Promise<void>;
}

function readLine(line: string): MailMessage | null {
  if (!line.trim()) return null;
  try {
    const v = JSON.parse(line) as Record<string, unknown>;
    if (v.event !== 'message' || typeof v.id !== 'string' || typeof v.message !== 'string') return null;
    return { id: v.id, time: typeof v.time === 'number' ? v.time : 0, message: v.message };
  } catch {
    return null;
  }
}

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true });
  });

/** ntfy.sh (or a stand-in at `base`). */
export function ntfyMailbox(base = MAILBOX_BASE): Mailbox {
  const at = (topic: string) => base + encodeURIComponent(topic);
  return {
    async post(topic, text, signal) {
      if (enc.encode(text).length > 4096) throw new Error('message too long');
      const res = await nativeFetch({ url: at(topic), method: 'POST', body: text, timeoutMs: 20_000 }, signal);
      const m = res.status >= 200 && res.status < 300 ? readLine(res.body.trim()) : null;
      if (!m) throw new Error(`mailbox answered ${res.status}`);
      return m;
    },
    async poll(topic, signal) {
      const res = await nativeFetch({ url: `${at(topic)}/json?poll=1&since=15m`, timeoutMs: 20_000 }, signal);
      if (res.status < 200 || res.status > 299) throw new Error(`mailbox answered ${res.status}`);
      const date = Object.entries(res.headers).find(([k]) => k.toLowerCase() === 'date')?.[1];
      const now = date ? Date.parse(date) / 1000 : NaN;
      return { messages: res.body.split('\n').map(readLine).filter((m): m is MailMessage => !!m), now: Number.isFinite(now) ? now : null };
    },
    async listen(topic, since, onMessage, signal) {
      let last = since;
      let delay = 2000;
      while (!signal.aborted) {
        try {
          // One connection held open (ntfy.sh limits how often an address may ask): the page's own
          // fetch, which reads the answer as it arrives. ntfy.sh allows any origin.
          const res = await fetch(`${at(topic)}/json?since=${encodeURIComponent(last)}`, { signal });
          if (!res.ok || !res.body) throw new Error(`mailbox answered ${res.status}`);
          delay = 2000;
          const reader = res.body.getReader();
          let held = '';
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            held += dec.decode(value, { stream: true });
            let nl;
            while ((nl = held.indexOf('\n')) >= 0) {
              const m = readLine(held.slice(0, nl));
              held = held.slice(nl + 1);
              if (m) {
                last = m.id;
                onMessage(m);
              }
            }
          }
        } catch {
          if (signal.aborted) return;
        }
        await wait(delay, signal);
        delay = Math.min(20_000, delay * 2);
      }
    },
  };
}

/**
 * Listens on a topic from `since` until `pick` returns something or `ms` pass. `pick` may be
 * async (a sealed message has to be opened to know whether it counts). Null on timeout or abort.
 */
async function listenFor<T>(mailbox: Mailbox, topic: string, since: string, ms: number, pick: (m: Msg) => Promise<T | null> | T | null, signal?: AbortSignal): Promise<T | null> {
  const stop = new AbortController();
  const onAbort = () => stop.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => stop.abort(), Math.max(0, ms));
  let found: T | null = null;
  let chain = Promise.resolve();
  try {
    await mailbox.listen(
      topic,
      since,
      (m) => {
        const msg = readMsg(m.message);
        if (!msg) return;
        // In order, one at a time: the first message that counts wins.
        chain = chain.then(async () => {
          if (found !== null) return;
          const got = await pick(msg);
          if (got !== null && found === null) {
            found = got;
            stop.abort();
          }
        });
      },
      stop.signal,
    );
    await chain;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
  return found;
}

// ---------- Messages ----------

type Step = 'offer' | 'answer' | 'setup' | 'done' | 'refused' | 'closed';
const STEPS: Step[] = ['offer', 'answer', 'setup', 'done', 'refused', 'closed'];
interface Msg {
  step: Step;
  sid: Uint8Array;
  share?: Uint8Array;
  name?: string;
  proof?: Uint8Array;
  sealed?: string;
}

const post = (mailbox: Mailbox, topic: string, step: Step, fields: Record<string, string>, signal?: AbortSignal) => mailbox.post(topic, JSON.stringify({ rove: 'setup-code', v: 2, step, ...fields }), signal);

function readMsg(text: string): Msg | null {
  let v: Record<string, unknown>;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!v || typeof v !== 'object' || v.rove !== 'setup-code' || v.v !== 2 || !STEPS.includes(v.step as Step)) return null;
  const sid = fromB64(v.sid, 16);
  if (!sid) return null;
  // eslint-disable-next-line no-control-regex
  const name = typeof v.name === 'string' && v.name.trim() && v.name.length <= 400 && !/[\u0000-\u001f\u007f]/.test(v.name) ? v.name : undefined;
  return { step: v.step as Step, sid, share: fromB64(v.share, 32) ?? undefined, name, proof: fromB64(v.proof, 32) ?? undefined, sealed: typeof v.sealed === 'string' ? v.sealed : undefined };
}

export type DoneResult = 'received' | 'fetch' | 'notASetup';

// ---------- The sending device: Create code ----------

export interface Shown {
  /** Normalised, without the hyphen. */
  code: string;
  topic: string;
  sid: Uint8Array;
  scalar: Uint8Array;
  share: Uint8Array;
  name: string;
  /** The offer's id in the mailbox. */
  id: string;
  /** When the code runs out on this device's clock (ms). */
  until: number;
}

/** Makes a code and posts its offer. Throws when the mailbox cannot be reached. */
export async function showCode(name: string, mailbox: Mailbox = ntfyMailbox(), signal?: AbortSignal, code = makeShortCode()): Promise<Shown> {
  const topic = await mailboxTopic(code);
  const sid = random(16);
  const scalar = random(32);
  const share = x25519(scalar, await generator(code, sid));
  const me = cleanName(name);
  const m = await post(mailbox, topic, 'offer', { sid: toB64(sid), share: toB64(share), name: me }, signal);
  return { code, topic, sid, scalar, share, name: me, id: m.id, until: Date.now() + SHORT_CODE_SECONDS * 1000 };
}

export type Arrival =
  | { kind: 'answer'; device: string; keys: Keys }
  /** The answer's proof did not pass: `refused` has been posted, and this code is finished. */
  | { kind: 'refused' }
  /** Nobody answered in the code's ten minutes: `closed` has been posted. */
  | { kind: 'expired' };

/** Waits for the one answer a code takes, and checks it. Null when `signal` ended it. */
export async function waitForReceiver(shown: Shown, mailbox: Mailbox = ntfyMailbox(), signal?: AbortSignal): Promise<Arrival | null> {
  const answer = await listenFor(mailbox, shown.topic, shown.id, shown.until - Date.now(), (msg) => (msg.step === 'answer' && sameBytes(msg.sid, shown.sid) && msg.name && msg.share && msg.proof ? msg : null), signal);
  if (signal?.aborted) return null;
  const sid = toB64(shown.sid);
  if (!answer) {
    await post(mailbox, shown.topic, 'closed', { sid }).catch(() => undefined);
    return { kind: 'expired' };
  }
  const k = x25519(shown.scalar, answer.share!);
  const keys = allZero(k) ? null : await deriveKeys(k, shown.sid, { share: shown.share, name: shown.name }, { share: answer.share!, name: answer.name! });
  if (!keys || !sameBytes(await receiverProof(keys), answer.proof!)) {
    await post(mailbox, shown.topic, 'refused', { sid }).catch(() => undefined);
    return { kind: 'refused' };
  }
  return { kind: 'answer', device: answer.name!, keys };
}

export type HandOver = { kind: 'received' } | { kind: 'failed'; message: string } | { kind: 'noAnswer' };

/** Sends the long code to the device that answered, and waits for it to say how it went. */
export async function handOver(shown: Shown, arrival: Extract<Arrival, { kind: 'answer' }>, longCode: string, mailbox: Mailbox = ntfyMailbox(), signal?: AbortSignal, waitMs = STEP_WAIT_MS): Promise<HandOver> {
  const sealed = await sealJson(arrival.keys.setup, V2.setupAd, { code: longCode });
  const sent = await post(mailbox, shown.topic, 'setup', { sid: toB64(shown.sid), sealed }, signal);
  const device = arrival.device;
  const reply = await listenFor(
    mailbox,
    shown.topic,
    sent.id,
    waitMs,
    async (msg) => {
      if (!sameBytes(msg.sid, shown.sid)) return null;
      if (msg.step === 'closed') return { closed: true } as const;
      // A done that does not open is ignored: anyone with the topic could post one.
      if (msg.step === 'done') return await openJson(arrival.keys.done, V2.doneAd, msg.sealed);
      return null;
    },
    signal,
  );
  if (!reply) return { kind: 'noAnswer' };
  if ('closed' in reply) return { kind: 'failed', message: `${device} stopped before it took the setup.` };
  if (reply.received === true) return { kind: 'received' };
  return { kind: 'failed', message: reply.error === 'fetch' ? `${device} could not fetch the setup. Make a new code and try again.` : `${device} could not open the setup. It may need updating.` };
}

/** The code is no longer shown (New code, the window closed). Never throws. */
export async function closeCode(shown: Shown, mailbox: Mailbox = ntfyMailbox()): Promise<void> {
  await post(mailbox, shown.topic, 'closed', { sid: toB64(shown.sid) }).catch(() => undefined);
}

// ---------- The receiving device: Use a code ----------

export class CodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CodeError';
  }
}

export type ReceiveProgress = { kind: 'looking' } | { kind: 'found'; device: string } | { kind: 'opening'; device: string };

/**
 * Takes the setup from the device showing `typed`. `take` fetches and opens the long code that
 * arrives (as share.ts's fetchShare) and says how that went; the sender is told. Throws a
 * CodeError, with a sentence for the person, when nothing arrived.
 */
export async function receiveWithCode(opts: {
  typed: string;
  name: string;
  take: (longCode: string, device: string) => Promise<DoneResult>;
  onProgress?: (p: ReceiveProgress) => void;
  signal?: AbortSignal;
  mailbox?: Mailbox;
  /** Between looks at the mailbox, which writes its cache in batches. */
  retryMs?: number;
  waitMs?: number;
}): Promise<{ device: string; result: DoneResult }> {
  const mailbox = opts.mailbox ?? ntfyMailbox();
  const code = readShortCode(opts.typed);
  if (!code) throw new CodeError(`A code has ${SHORT_CODE_LENGTH} letters and digits, like 7KQ2-M9XD.`);
  opts.onProgress?.({ kind: 'looking' });
  const topic = await mailboxTopic(code);
  const aborted = () => new DOMException('aborted', 'AbortError');

  let chosen: { msg: Msg; time: number } | null = null;
  let anyEnded = false;
  let now: number | null = null;
  for (let look = 0; look < 3 && !chosen; look++) {
    if (look) await wait(opts.retryMs ?? 1500, opts.signal);
    if (opts.signal?.aborted) throw aborted();
    let polled;
    try {
      polled = await mailbox.poll(topic, opts.signal);
    } catch (e) {
      if (opts.signal?.aborted) throw e;
      throw new CodeError('The code could not be checked: ntfy.sh, which carries it, could not be reached. Check the internet connection and try again.');
    }
    now = polled.now;
    const msgs = polled.messages.map((m) => ({ msg: readMsg(m.message), time: m.time })).filter((m): m is { msg: Msg; time: number } => !!m.msg);
    const ended = (sid: Uint8Array) => msgs.some((m) => (m.msg.step === 'answer' || m.msg.step === 'refused' || m.msg.step === 'closed') && sameBytes(m.msg.sid, sid));
    // The earliest offer: the real sender posts first, before anyone else could know the topic.
    const offers = msgs.filter((m) => m.msg.step === 'offer' && m.msg.share && m.msg.name);
    anyEnded = offers.length > 0;
    chosen = offers.find((m) => !ended(m.msg.sid)) ?? null;
  }
  if (!chosen) throw new CodeError(anyEnded ? 'That code was already used, or the other device closed it. Ask for a new one.' : 'No device is showing that code. Check it, and that the other device still shows it.');
  if ((now ?? Date.now() / 1000) - chosen.time > OFFER_MAX_AGE) throw new CodeError('That code has run out. Ask for a new one.');

  const offer = chosen.msg;
  const device = offer.name!;
  const sid = offer.sid;
  const scalar = random(32);
  const share = x25519(scalar, await generator(code, sid));
  const k = x25519(scalar, offer.share!);
  if (allZero(k)) throw new CodeError('That device’s code could not be used. Ask for a new one.');
  const me = cleanName(opts.name);
  const keys = await deriveKeys(k, sid, { share: offer.share!, name: device }, { share, name: me });
  opts.onProgress?.({ kind: 'found', device });

  let answered: MailMessage;
  try {
    answered = await post(mailbox, topic, 'answer', { sid: toB64(sid), share: toB64(share), name: me, proof: toB64(await receiverProof(keys)) }, opts.signal);
  } catch (e) {
    if (opts.signal?.aborted) throw e;
    throw new CodeError('The code could not be answered: ntfy.sh did not take it. Try again.');
  }

  const reply = await listenFor(
    mailbox,
    topic,
    answered.id,
    opts.waitMs ?? STEP_WAIT_MS,
    async (msg) => {
      if (!sameBytes(msg.sid, sid)) return null;
      if (msg.step === 'refused') return { refused: true } as const;
      if (msg.step === 'closed') return { closed: true } as const;
      if (msg.step === 'setup') {
        // A setup that does not open under this exchange's key is not from the sender.
        const body = await openJson(keys.setup, V2.setupAd, msg.sealed);
        return body && typeof body.code === 'string' && body.code.length <= 200 ? { code: body.code } : null;
      }
      return null;
    },
    opts.signal,
  );
  if (opts.signal?.aborted) throw aborted();
  if (!reply) throw new CodeError(`${device} did not send the setup. Ask for a new code and try again.`);
  if ('refused' in reply) throw new CodeError(`That code did not match on ${device}. Check it and ask for a new one.`);
  if ('closed' in reply) throw new CodeError(`${device} closed the code. Ask for a new one.`);

  opts.onProgress?.({ kind: 'opening', device });
  const result = await opts.take(reply.code, device);
  await post(mailbox, topic, 'done', { sid: toB64(sid), sealed: await sealJson(keys.done, V2.doneAd, result === 'received' ? { received: true } : { error: result }) }).catch(() => undefined);
  return { device, result };
}
