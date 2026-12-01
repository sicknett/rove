// Getting a setup with a short code: the receiving device shows 8 characters, the sending device
// types them, and the long code (shareCode.ts) travels between them sealed. The same protocol as
// ROVE on Apple devices (docs/apple/short-code.md), so a setup moves between Windows and Apple devices
// in both directions.
//
// The code is never sent anywhere. It is the password of a password-authenticated key exchange
// (CPace over X25519) and, stretched with PBKDF2, the name of a topic on ntfy.sh, the mailbox both
// devices post to. Everything posted is public by design (a share point, a device name, an
// exchange id) or sealed with AES-256-GCM under keys only the two devices have.

import { nativeFetch } from './native';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** Letters and digits in a short code. */
export const SHORT_CODE_LENGTH = 8;
/** How long a code is good for, from when its offer is posted. */
export const SHORT_CODE_SECONDS = 600;
/** How old an offer the sender still answers, by the mailbox's clock: the ten minutes and some slack. */
const OFFER_MAX_AGE = 630;
/** How long the sender waits for the receiving device to say it has the setup. */
const SENDER_WAIT_MS = 120_000;

export const MAILBOX_BASE = 'https://ntfy.sh/';
/** What this device is called to the other one. */
export const THIS_DEVICE = 'Windows PC';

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
    const bin = atob(s);
    const out = Uint8Array.from(bin, (c) => c.charCodeAt(0));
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
export async function mailboxTopic(code: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', ascii(code), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: ascii('rove setup mailbox v1'), iterations: 200_000, hash: 'SHA-256' }, key, 128);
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
export async function generator(code: string, sid: Uint8Array): Promise<Uint8Array> {
  const dsi = lv('CPace255');
  const prs = lv(code);
  const pad = new Uint8Array(Math.max(0, 128 - dsi.length - prs.length - 1));
  const h = await sha512(concat(dsi, prs, lv(pad), lv('ROVE setup code 1'), lv(sid)));
  const r = h.slice(0, 32);
  r[31] &= 0x7f;
  return toLe(elligator2(le(r) % P));
}

interface Keys {
  proveSender: Uint8Array;
  setup: Uint8Array;
  answer: Uint8Array;
  transcript: Uint8Array;
}

async function deriveKeys(k: Uint8Array, sid: Uint8Array, sender: { share: Uint8Array; name: string }, receiver: { share: Uint8Array; name: string }): Promise<Keys> {
  const transcript = concat(lv(sid), lv(sender.share), lv(sender.name), lv(receiver.share), lv(receiver.name));
  const isk = await sha512(concat(lv('CPace255_ISK'), lv(k), transcript));
  const ikm = await crypto.subtle.importKey('raw', isk, 'HKDF', false, ['deriveBits']);
  const okm = new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: sid, info: ascii('ROVE setup code keys 1') }, ikm, 1024));
  return { proveSender: okm.slice(0, 32), setup: okm.slice(64, 96), answer: okm.slice(96, 128), transcript };
}

async function senderProof(keys: Keys): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', keys.proveSender, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, concat(ascii('sender'), keys.transcript)));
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

const ANSWER_AD = 'ROVE setup code answer 1';
const DONE_AD = 'ROVE setup code done 1';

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

function readLines(text: string): MailMessage[] {
  const out: MailMessage[] = [];
  for (const line of text.split('\n')) {
    const m = readLine(line);
    if (m) out.push(m);
  }
  return out;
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

/** ntfy.sh (or a stand-in at `base`), as ROVE on Apple devices uses it. */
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
      return { messages: readLines(res.body), now: Number.isFinite(now) ? now : null };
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

// ---------- Messages ----------

type Step = 'offer' | 'answer' | 'done' | 'refused' | 'closed';
interface Msg {
  step: Step;
  sid: Uint8Array;
  share?: Uint8Array;
  name?: string;
  proof?: Uint8Array;
  sealed?: string;
}

const post = (mailbox: Mailbox, topic: string, step: Step, fields: Record<string, string>, signal?: AbortSignal) => mailbox.post(topic, JSON.stringify({ rove: 'setup-code', v: 1, step, ...fields }), signal);

function readMsg(text: string): Msg | null {
  let v: Record<string, unknown>;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!v || typeof v !== 'object' || v.rove !== 'setup-code' || v.v !== 1) return null;
  const step = v.step;
  if (step !== 'offer' && step !== 'answer' && step !== 'done' && step !== 'refused' && step !== 'closed') return null;
  const sid = fromB64(v.sid, 16);
  if (!sid) return null;
  const name = typeof v.name === 'string' && v.name.trim() && v.name.length <= 400 && !/[\u0000-\u001f\u007f]/.test(v.name) ? v.name : undefined;
  return { step, sid, share: fromB64(v.share, 32) ?? undefined, name, proof: fromB64(v.proof, 32) ?? undefined, sealed: typeof v.sealed === 'string' ? v.sealed : undefined };
}

// ---------- The receiving device ----------

export interface Offer {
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
export async function postOffer(name: string, mailbox: Mailbox = ntfyMailbox(), signal?: AbortSignal, code = makeShortCode()): Promise<Offer> {
  const topic = await mailboxTopic(code);
  const sid = random(16);
  const scalar = random(32);
  const share = x25519(scalar, await generator(code, sid));
  const me = cleanName(name);
  const m = await post(mailbox, topic, 'offer', { sid: toB64(sid), share: toB64(share), name: me }, signal);
  return { code, topic, sid, scalar, share, name: me, id: m.id, until: Date.now() + SHORT_CODE_SECONDS * 1000 };
}

export type Answer =
  | { kind: 'answer'; from: string; longCode: string; keys: Keys }
  /** The answer's proof did not pass: `refused` has been posted, and this code is finished. */
  | { kind: 'refused' }
  /** The proof passed but what was sealed is not a long code: `done` with the error has been posted. */
  | { kind: 'notASetup'; from: string }
  /** No answer in the code's ten minutes: `closed` has been posted. */
  | { kind: 'expired' };

/** Waits for the one answer a code takes, and checks it. */
export async function waitForAnswer(offer: Offer, mailbox: Mailbox = ntfyMailbox(), signal?: AbortSignal): Promise<Answer | null> {
  const stop = new AbortController();
  const onAbort = () => stop.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  let got: Msg | null = null;
  const timer = setTimeout(() => stop.abort(), Math.max(0, offer.until - Date.now()));
  try {
    await mailbox.listen(
      offer.topic,
      offer.id,
      (m) => {
        const msg = got ? null : readMsg(m.message);
        if (msg?.step === 'answer' && sameBytes(msg.sid, offer.sid) && msg.name && msg.share && msg.proof && msg.sealed) {
          got = msg;
          stop.abort();
        }
      },
      stop.signal,
    );
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
  if (signal?.aborted) return null;
  const answer = got as Msg | null;
  const sid = toB64(offer.sid);
  if (!answer) {
    await post(mailbox, offer.topic, 'closed', { sid }).catch(() => undefined);
    return { kind: 'expired' };
  }
  const k = x25519(offer.scalar, answer.share!);
  const keys = allZero(k) ? null : await deriveKeys(k, offer.sid, { share: answer.share!, name: answer.name! }, { share: offer.share, name: offer.name });
  if (!keys || !sameBytes(await senderProof(keys), answer.proof!)) {
    await post(mailbox, offer.topic, 'refused', { sid }).catch(() => undefined);
    return { kind: 'refused' };
  }
  const opened = await openJson(keys.setup, ANSWER_AD, answer.sealed);
  if (!opened || typeof opened.code !== 'string' || opened.code.length > 200) {
    await sendDone(offer, keys, 'notASetup', mailbox);
    return { kind: 'notASetup', from: answer.name! };
  }
  return { kind: 'answer', from: answer.name!, longCode: opened.code, keys };
}

export type DoneResult = 'received' | 'fetch' | 'notASetup';

/** Tells the sender how it went. Never throws: the sender gives up on its own after two minutes. */
export async function sendDone(offer: Offer, keys: Keys, result: DoneResult, mailbox: Mailbox = ntfyMailbox()): Promise<void> {
  const body = result === 'received' ? { received: true } : { error: result };
  await post(mailbox, offer.topic, 'done', { sid: toB64(offer.sid), sealed: await sealJson(keys.answer, DONE_AD, body) }).catch(() => undefined);
}

/** The code is no longer shown (New code, the window closed). Never throws. */
export async function closeOffer(offer: Offer, mailbox: Mailbox = ntfyMailbox()): Promise<void> {
  await post(mailbox, offer.topic, 'closed', { sid: toB64(offer.sid) }).catch(() => undefined);
}

// ---------- The sending device ----------

export class SendCodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SendCodeError';
  }
}

export type SendProgress = { kind: 'looking' } | { kind: 'found'; device: string } | { kind: 'sent'; device: string };

export type SendOutcome<T> =
  | { kind: 'received'; device: string; made: T }
  /** The receiving device answered with a problem; the copy has been deleted. */
  | { kind: 'failed'; device: string; message: string }
  /** No answer in two minutes; the copy is kept so the person can stop sharing it. */
  | { kind: 'noAnswer'; device: string; made: T };

/**
 * Sends a setup to the device showing `typed`. `make` makes the long code (createShare); `discard`
 * deletes its copy. Throws a SendCodeError, with a sentence for the person, when nothing was sent.
 */
export async function sendWithCode<T extends { code: string }>(opts: {
  typed: string;
  name: string;
  make: (signal?: AbortSignal) => Promise<T>;
  discard: (made: T) => Promise<void>;
  onProgress?: (p: SendProgress) => void;
  signal?: AbortSignal;
  mailbox?: Mailbox;
  /** Between looks at the mailbox, which writes its cache in batches. */
  retryMs?: number;
  waitMs?: number;
}): Promise<SendOutcome<T>> {
  const mailbox = opts.mailbox ?? ntfyMailbox();
  const code = readShortCode(opts.typed);
  if (!code) throw new SendCodeError(`A code has ${SHORT_CODE_LENGTH} letters and digits, like 7KQ2-M9XD.`);
  opts.onProgress?.({ kind: 'looking' });
  const topic = await mailboxTopic(code);

  let chosen: { msg: Msg; time: number } | null = null;
  let anyEnded = false;
  let now: number | null = null;
  for (let look = 0; look < 3 && !chosen; look++) {
    if (look) await wait(opts.retryMs ?? 1500, opts.signal);
    if (opts.signal?.aborted) throw new DOMException('aborted', 'AbortError');
    let polled;
    try {
      polled = await mailbox.poll(topic, opts.signal);
    } catch (e) {
      if (opts.signal?.aborted) throw e;
      throw new SendCodeError('The mailbox the code uses (ntfy.sh) could not be reached. Check the internet connection and try again.');
    }
    now = polled.now;
    const msgs = polled.messages.map((m) => ({ msg: readMsg(m.message), time: m.time })).filter((m): m is { msg: Msg; time: number } => !!m.msg);
    const ended = (sid: Uint8Array) => msgs.some((m) => m.msg.step !== 'offer' && m.msg.step !== 'answer' && sameBytes(m.msg.sid, sid));
    const offers = msgs.filter((m) => m.msg.step === 'offer' && m.msg.share && m.msg.name);
    anyEnded = offers.length > 0;
    chosen = offers.find((m) => !ended(m.msg.sid)) ?? null;
  }
  if (!chosen) throw new SendCodeError(anyEnded ? 'That device no longer shows that code. Ask for the new one.' : 'No device is showing that code. Check it, and that the other device is still showing it.');
  if ((now ?? Date.now() / 1000) - chosen.time > OFFER_MAX_AGE) throw new SendCodeError('That code has run out. Ask for a new one.');

  const offer = chosen.msg;
  const device = offer.name!;
  opts.onProgress?.({ kind: 'found', device });
  const sid = offer.sid;
  const scalar = random(32);
  const share = x25519(scalar, await generator(code, sid));
  const k = x25519(scalar, offer.share!);
  if (allZero(k)) throw new SendCodeError('That device’s offer could not be used. Ask for a new code.');
  const me = cleanName(opts.name);
  const keys = await deriveKeys(k, sid, { share, name: me }, { share: offer.share!, name: device });

  const made = await opts.make(opts.signal);
  const sealed = await sealJson(keys.setup, ANSWER_AD, { code: made.code });
  let answerId: string;
  try {
    answerId = (await post(mailbox, topic, 'answer', { sid: toB64(sid), share: toB64(share), name: me, proof: toB64(await senderProof(keys)), sealed }, opts.signal)).id;
  } catch (e) {
    await opts.discard(made).catch(() => undefined);
    if (opts.signal?.aborted) throw e;
    throw new SendCodeError('The setup could not be sent: the mailbox (ntfy.sh) did not take it. Try again.');
  }
  opts.onProgress?.({ kind: 'sent', device });

  // What the receiving device says, if it says anything this exchange can trust.
  const stop = new AbortController();
  const onAbort = () => stop.abort();
  opts.signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => stop.abort(), opts.waitMs ?? SENDER_WAIT_MS);
  type Reply = { step: 'done'; body: Record<string, unknown> } | { step: 'refused' | 'closed' };
  let reply: Reply | null = null;
  const pending: Promise<void>[] = [];
  try {
    await mailbox.listen(
      topic,
      answerId,
      (m) => {
        const msg = readMsg(m.message);
        if (!msg || reply || !sameBytes(msg.sid, sid)) return;
        if (msg.step === 'refused' || msg.step === 'closed') {
          reply = { step: msg.step };
          stop.abort();
        } else if (msg.step === 'done') {
          // A done that does not open is ignored: anyone could post one.
          pending.push(
            openJson(keys.answer, DONE_AD, msg.sealed).then((body) => {
              if (body && !reply) {
                reply = { step: 'done', body };
                stop.abort();
              }
            }),
          );
        }
      },
      stop.signal,
    );
    await Promise.all(pending);
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
  }
  const r = reply as Reply | null;
  if (!r) {
    if (opts.signal?.aborted) await opts.discard(made).catch(() => undefined);
    return { kind: 'noAnswer', device, made };
  }
  await opts.discard(made).catch(() => undefined);
  if (r.step === 'done' && r.body.received === true) return { kind: 'received', device, made };
  const message =
    r.step === 'refused'
      ? `${device} says the code didn’t match. Check it and try again.`
      : r.step === 'closed'
        ? `${device} no longer shows that code. Ask for the new one.`
        : r.step === 'done' && r.body.error === 'fetch'
          ? `${device} could not fetch the setup. Try again.`
          : `${device} could not open the setup. It may need updating.`;
  return { kind: 'failed', device, message };
}
