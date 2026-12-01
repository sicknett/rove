// The short code (setupCode.ts): the vectors ROVE on Apple devices checks against, and both sides
// of the exchange against each other through a stand-in mailbox.

import { describe, expect, it, vi } from 'vitest';

vi.mock('./native', () => ({ nativeFetch: async () => ({ status: 500, url: '', headers: {}, body: '' }) }));

const { cleanName, closeOffer, fromHex, generator, lv, mailboxTopic, makeShortCode, postOffer, readShortCode, sendDone, sendWithCode, showShortCode, toB64, toHex, waitForAnswer, x25519 } = await import('./setupCode');
const filled = (n: number, v = 0) => toB64(new Uint8Array(n).fill(v));
type Mailbox = import('./setupCode').Mailbox;
type MailMessage = import('./setupCode').MailMessage;

/** From the Apple app's checks (docs/apple/short-code.md). */
const VECTORS = [
  { code: '7KQ2M9XD', topic: 'rove-2d3e815002f69a59d788a9fbf881412e', sid: '50fd9a063c1abff00e30d91bf5f9a084', g: 'f72c96669d07a645c7b1f4eed890195f7df07e680c228ea95050e0cff214d376' },
  { code: '00000000', topic: 'rove-0672b773294fea3d9ecc959098cc1b99', sid: 'ab737d51acc5fe65b3214cde4acc7b95', g: 'f3059455cf625add3478e583868de9a6caffe33ab910ca17ce23955ea13f9e5f' },
  { code: 'ZZZZZZZZ', topic: 'rove-47a55aa4488fc63fbc7db2ab8f1ee741', sid: '5bb377b09cd0604e6ec63a0288d3150e', g: '3994ac70b22ccb8e20ec0b5e393c0f4462d60cbd9f6ccfc55dfa5cdece46bf38' },
  { code: '7KQ2M9XE', topic: 'rove-8444e510a7e59db591ab5e945ff0c199', sid: '270e87afb7f946d51b4e342ecd1c325f', g: 'eee6d10809c4272ca2dd340ec0311de998755ec2b4286672086ede9d3ca5eb68' },
];

/** An in-memory ntfy topic store, with the same reads as ntfy.sh. */
function memoryMailbox() {
  const topics = new Map<string, MailMessage[]>();
  const listeners = new Set<{ topic: string; on: (m: MailMessage) => void }>();
  let n = 0;
  const mailbox: Mailbox = {
    async post(topic, text) {
      const m = { id: `m${++n}`, time: Math.floor(Date.now() / 1000), message: text };
      topics.set(topic, [...(topics.get(topic) ?? []), m]);
      for (const l of [...listeners]) if (l.topic === topic) queueMicrotask(() => l.on(m));
      return m;
    },
    async poll(topic) {
      return { messages: topics.get(topic) ?? [], now: Date.now() / 1000 };
    },
    listen(topic, since, onMessage, signal) {
      return new Promise((resolve) => {
        const list = topics.get(topic) ?? [];
        const from = list.findIndex((m) => m.id === since);
        for (const m of list.slice(from + 1)) onMessage(m);
        const l = { topic, on: onMessage };
        listeners.add(l);
        const end = () => (listeners.delete(l), resolve());
        if (signal.aborted) end();
        else signal.addEventListener('abort', end, { once: true });
      });
    },
  };
  return { mailbox, topics, steps: (topic: string) => (topics.get(topic) ?? []).map((m) => JSON.parse(m.message).step as string) };
}

const longCode = '1A9F3-K2ABC-DEFGH-JKMNP-QRSTV-WXYZ0-12345-67890-ABCDE';

describe('the short code', () => {
  it('is 8 characters of the long code’s alphabet, shown with a hyphen in the middle', () => {
    expect(makeShortCode(new Uint8Array([0, 0, 0, 0, 0]))).toBe('00000000');
    expect(makeShortCode(new Uint8Array([255, 255, 255, 255, 255]))).toBe('ZZZZZZZZ');
    expect(makeShortCode()).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
    expect(showShortCode('7KQ2M9XD')).toBe('7KQ2-M9XD');
  });

  it('reads what was typed the way the Apple app does', () => {
    expect(readShortCode(' 7kq2-m9xd ')).toBe('7KQ2M9XD');
    expect(readShortCode('7KQ2—M9XD')).toBe('7KQ2M9XD');
    expect(readShortCode('o0il-IL00')).toBe('00111100');
    expect(readShortCode('7KQ2M9X')).toBeNull();
    expect(readShortCode('7KQ2M9XU')).toBeNull();
    expect(readShortCode('7KQ2M9XDD')).toBeNull();
  });

  it('names the same mailbox topic and makes the same generator as the Apple app', async () => {
    for (const v of VECTORS) {
      expect(await mailboxTopic(v.code)).toBe(v.topic);
      expect(toHex(await generator(v.code, fromHex(v.sid)))).toBe(v.g);
    }
  });

  it('X25519 agrees with the platform’s own', async () => {
    const der = (prefix: string, b: Uint8Array) => new Uint8Array([...fromHex(prefix), ...b]);
    for (let i = 0; i < 8; i++) {
      const s = crypto.getRandomValues(new Uint8Array(32));
      const u = crypto.getRandomValues(new Uint8Array(32));
      u[31] &= 127;
      const priv = await crypto.subtle.importKey('pkcs8', der('302e020100300506032b656e04220420', s), { name: 'X25519' }, false, ['deriveBits']);
      const pub = await crypto.subtle.importKey('raw', u, { name: 'X25519' }, false, []);
      const theirs = new Uint8Array(await crypto.subtle.deriveBits({ name: 'X25519', public: pub } as unknown as AlgorithmIdentifier, priv, 256));
      expect(toHex(x25519(s, u))).toBe(toHex(theirs));
    }
  });

  it('writes lengths as LEB128', () => {
    expect(toHex(lv('ab'))).toBe('026162');
    expect(toHex(lv(new Uint8Array(200)).slice(0, 3))).toBe('c80100');
  });

  it('cleans a device name the same way on both sides', () => {
    expect(cleanName('  Living room\u0007 PC \n')).toBe('Living room PC');
    expect(cleanName('x'.repeat(100))).toHaveLength(80);
    expect(cleanName(' \t ')).toBe('Device');
  });
});

describe('sending and receiving', () => {
  const sendFrom = (mailbox: Mailbox, typed: string, over: Partial<Parameters<typeof sendWithCode>[0]> = {}) => {
    const discard = vi.fn(async () => undefined);
    const progress: string[] = [];
    const out = sendWithCode({ typed, name: 'Windows PC', make: async () => ({ code: longCode }), discard, onProgress: (p) => progress.push(p.kind), mailbox, retryMs: 1, waitMs: 2000, ...over });
    return { out, discard, progress };
  };

  it('carries the long code across, and the sender hears it arrived and deletes the copy', async () => {
    const { mailbox, steps } = memoryMailbox();
    const offer = await postOffer('Living room Apple TV', mailbox);
    const answer = waitForAnswer(offer, mailbox);
    const { out, discard, progress } = sendFrom(mailbox, showShortCode(offer.code).toLowerCase());
    const got = await answer;
    expect(got).toMatchObject({ kind: 'answer', from: 'Windows PC', longCode });
    if (got?.kind !== 'answer') return;
    await sendDone(offer, got.keys, 'received', mailbox);
    expect(await out).toMatchObject({ kind: 'received', device: 'Living room Apple TV' });
    expect(progress).toEqual(['looking', 'found', 'sent']);
    expect(discard).toHaveBeenCalledOnce();
    expect(steps(offer.topic)).toEqual(['offer', 'answer', 'done']);
  });

  it('tells the sender when the receiving device could not fetch it', async () => {
    const { mailbox } = memoryMailbox();
    const offer = await postOffer('iPhone', mailbox);
    const answer = waitForAnswer(offer, mailbox);
    const { out } = sendFrom(mailbox, offer.code);
    const got = await answer;
    if (got?.kind === 'answer') await sendDone(offer, got.keys, 'fetch', mailbox);
    expect(await out).toMatchObject({ kind: 'failed', message: 'iPhone could not fetch the setup. Try again.' });
  });

  it('a wrong guess at the topic (the code known, the exchange not) is refused and ends the code', async () => {
    const { mailbox, steps } = memoryMailbox();
    const offer = await postOffer('iPad', mailbox);
    const answer = waitForAnswer(offer, mailbox);
    // Someone with the topic but a different password for the exchange: their proof cannot pass.
    const [{ message }] = (await mailbox.poll(offer.topic)).messages;
    const forged = { ...JSON.parse(message), step: 'answer', name: 'Mallory', proof: filled(32, 1), sealed: filled(40) };
    await mailbox.post(offer.topic, JSON.stringify(forged));
    expect(await answer).toEqual({ kind: 'refused' });
    expect(steps(offer.topic)).toEqual(['offer', 'answer', 'refused']);
  });

  it('the sender ignores a done it cannot open, and keeps the copy when nothing answers', async () => {
    const { mailbox } = memoryMailbox();
    const offer = await postOffer('Apple TV', mailbox);
    const { out, discard, progress } = sendFrom(mailbox, offer.code, { waitMs: 600 });
    await vi.waitFor(() => expect(progress).toContain('sent'));
    await mailbox.post(offer.topic, JSON.stringify({ rove: 'setup-code', v: 1, step: 'done', sid: toB64(offer.sid), sealed: filled(40) }));
    expect(await out).toMatchObject({ kind: 'noAnswer', device: 'Apple TV' });
    expect(discard).not.toHaveBeenCalled();
  });

  it('a code nobody shows, or one that was closed, says so before anything is made', async () => {
    const { mailbox } = memoryMailbox();
    const make = vi.fn(async () => ({ code: longCode }));
    await expect(sendFrom(mailbox, '7KQ2-M9XD', { make }).out).rejects.toThrow('No device is showing that code');
    const offer = await postOffer('Apple TV', mailbox);
    await closeOffer(offer, mailbox);
    await expect(sendFrom(mailbox, offer.code, { make }).out).rejects.toThrow('no longer shows that code');
    await expect(sendFrom(mailbox, '7KQ2', { make }).out).rejects.toThrow('8 letters and digits');
    expect(make).not.toHaveBeenCalled();
  });

  it('a code that ran out posts closed', async () => {
    const { mailbox, steps } = memoryMailbox();
    const offer = await postOffer('Apple TV', mailbox);
    expect(await waitForAnswer({ ...offer, until: Date.now() + 20 }, mailbox)).toEqual({ kind: 'expired' });
    expect(steps(offer.topic)).toEqual(['offer', 'closed']);
  });
});
