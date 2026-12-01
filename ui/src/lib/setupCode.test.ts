// The short code (setupCode.ts): the construction against the Apple app's test vectors, and both
// sides of the exchange against each other through a stand-in mailbox.

import { describe, expect, it, vi } from 'vitest';

vi.mock('./native', () => ({ nativeFetch: async () => ({ status: 500, url: '', headers: {}, body: '' }) }));

const { cleanName, closeCode, fromHex, generator, handOver, LABELS, lv, mailboxTopic, makeShortCode, readShortCode, receiveWithCode, showCode, showShortCode, toB64, toHex, waitForReceiver, x25519 } = await import('./setupCode');
type Mailbox = import('./setupCode').Mailbox;
type MailMessage = import('./setupCode').MailMessage;
const filled = (n: number, v = 0) => toB64(new Uint8Array(n).fill(v));

/** From the Apple app's checks (version 1 labels; version 2 uses the same construction with its own). */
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
  return { mailbox, steps: (topic: string) => (topics.get(topic) ?? []).map((m) => JSON.parse(m.message).step as string) };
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

  it('builds topics and generators exactly as the Apple app (its version 1 vectors)', async () => {
    for (const v of VECTORS) {
      expect(await mailboxTopic(v.code, LABELS[1].salt)).toBe(v.topic);
      expect(toHex(await generator(v.code, fromHex(v.sid), LABELS[1].channel))).toBe(v.g);
    }
  });

  it('version 2 uses its own topic and generator, so the versions never meet (the vectors in docs/apple/short-code.md)', async () => {
    const V2 = [
      ['rove-abfb62d39ddde79d75a03f2206c0ad6a', '324ecd07fd322b18886c75d55b68f9d058164ba2a14b7b504751cb7ed1ee145b'],
      ['rove-71f3f468b6417217b8ac12ad8268dc59', '6c175fe8e3b222f2095be354bd2f2dea29f759526c5f717d2c09c74a752dee09'],
      ['rove-ec0254e730667f57a53350de4c3e2533', 'aa8818280338861bba8660020ee82867ab9cc0ec0045dbad05fba11b9b73df2c'],
      ['rove-7a1affcdf756ebebe2d3add9673ccde4', 'b4ed8d6c7187c7280600b61c5e8173202d9535cbde3f5a09ea1b768b959b2f6b'],
    ];
    for (const [i, v] of VECTORS.entries()) {
      expect(await mailboxTopic(v.code)).toBe(V2[i][0]);
      expect(toHex(await generator(v.code, fromHex(v.sid)))).toBe(V2[i][1]);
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

describe('Create code on one device, the code typed on the other', () => {
  /** The sending side, as the Create code window runs it. */
  async function sender(mailbox: Mailbox, name = 'Windows PC') {
    const shown = await showCode(name, mailbox);
    const done = (async () => {
      const arrival = await waitForReceiver(shown, mailbox);
      if (arrival?.kind !== 'answer') return arrival;
      return { device: arrival.device, ...(await handOver(shown, arrival, longCode, mailbox, undefined, 2000)) };
    })();
    return { shown, done };
  }
  const receiver = (mailbox: Mailbox, typed: string, result: 'received' | 'fetch' | 'notASetup' = 'received', over = {}) => {
    const take = vi.fn(async () => result);
    const progress: string[] = [];
    const out = receiveWithCode({ typed, name: 'iPhone', take, onProgress: (p) => progress.push(p.kind), mailbox, retryMs: 1, waitMs: 2000, ...over });
    return { out, take, progress };
  };

  it('carries the setup across, and the sender hears it arrived', async () => {
    const { mailbox, steps } = memoryMailbox();
    const { shown, done } = await sender(mailbox);
    const { out, take, progress } = receiver(mailbox, showShortCode(shown.code).toLowerCase());
    expect(await out).toEqual({ device: 'Windows PC', result: 'received' });
    expect(take).toHaveBeenCalledWith(longCode, 'Windows PC');
    expect(progress).toEqual(['looking', 'found', 'opening']);
    expect(await done).toEqual({ device: 'iPhone', kind: 'received' });
    expect(steps(shown.topic)).toEqual(['offer', 'answer', 'setup', 'done']);
  });

  it('tells the sender when the setup could not be fetched', async () => {
    const { mailbox } = memoryMailbox();
    const { shown, done } = await sender(mailbox);
    await receiver(mailbox, shown.code, 'fetch').out;
    expect(await done).toMatchObject({ kind: 'failed', message: 'iPhone could not fetch the setup. Make a new code and try again.' });
  });

  it('an answer without the code (the topic known, the exchange not) is refused and ends the code', async () => {
    const { mailbox, steps } = memoryMailbox();
    const { shown, done } = await sender(mailbox);
    const [{ message }] = (await mailbox.poll(shown.topic)).messages;
    await mailbox.post(shown.topic, JSON.stringify({ ...JSON.parse(message), step: 'answer', name: 'Mallory', share: filled(32, 9), proof: filled(32, 1) }));
    expect(await done).toEqual({ kind: 'refused' });
    expect(steps(shown.topic)).toEqual(['offer', 'answer', 'refused']);
    // And the real receiver, coming after, is told the code is used up.
    await expect(receiver(mailbox, shown.code).out).rejects.toThrow('already used');
  });

  it('the receiver ignores a setup it cannot open', async () => {
    const { mailbox } = memoryMailbox();
    const shown = await showCode('Windows PC', mailbox);
    const { out, progress } = receiver(mailbox, shown.code, 'received', { waitMs: 400 });
    await vi.waitFor(() => expect(progress).toContain('found'));
    await mailbox.post(shown.topic, JSON.stringify({ rove: 'setup-code', v: 2, step: 'setup', sid: toB64(shown.sid), sealed: filled(40) }));
    await expect(out).rejects.toThrow('did not send the setup');
  });

  it('a code nobody shows, one that was closed, or a mistyped one says so', async () => {
    const { mailbox } = memoryMailbox();
    await expect(receiver(mailbox, '7KQ2-M9XD').out).rejects.toThrow('No device is showing that code');
    const shown = await showCode('Windows PC', mailbox);
    await closeCode(shown, mailbox);
    await expect(receiver(mailbox, shown.code).out).rejects.toThrow('already used, or the other device closed it');
    await expect(receiver(mailbox, '7KQ2').out).rejects.toThrow('8 letters and digits');
  });

  it('a code that ran out posts closed', async () => {
    const { mailbox, steps } = memoryMailbox();
    const shown = await showCode('Windows PC', mailbox);
    expect(await waitForReceiver({ ...shown, until: Date.now() + 20 }, mailbox)).toEqual({ kind: 'expired' });
    expect(steps(shown.topic)).toEqual(['offer', 'closed']);
  });
});
