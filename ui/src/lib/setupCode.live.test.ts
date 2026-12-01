// The short code through the real mailbox (ntfy.sh), with a made-up long code. Skipped unless
// asked for, because it posts there:
//
//   ROVE_SHORT_CODE_LIVE=1 npx vitest run src/lib/setupCode.live.test.ts

import { describe, expect, it, vi } from 'vitest';

vi.mock('./native', () => ({
  // What the shell's fetch does for the page: text out, text back, with the answer's headers.
  nativeFetch: async (req: { url: string; method?: string; headers?: Record<string, string>; body?: string }) => {
    const res = await fetch(req.url, { method: req.method ?? 'GET', headers: req.headers, body: req.body });
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => (headers[k] = v));
    return { status: res.status, url: res.url, headers, body: await res.text() };
  },
}));

const { ntfyMailbox, postOffer, sendDone, sendWithCode, showShortCode, waitForAnswer } = await import('./setupCode');

const live = !!(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.ROVE_SHORT_CODE_LIVE;

describe.skipIf(!live)('the short code through ntfy.sh', () => {
  it('carries a long code from one side to the other and back comes received', async () => {
    const mailbox = ntfyMailbox();
    const longCode = '1A9F3-K2ABC-DEFGH-JKMNP-QRSTV-WXYZ0-12345-67890-ABCDE';
    const offer = await postOffer('Test receiver', mailbox);
    const answer = waitForAnswer(offer, mailbox);
    const discard = vi.fn(async () => undefined);
    const progress: string[] = [];
    const sent = sendWithCode({ typed: showShortCode(offer.code), name: 'Test sender', make: async () => ({ code: longCode }), discard, onProgress: (p) => progress.push(p.kind), mailbox });
    const got = await answer;
    expect(got).toMatchObject({ kind: 'answer', from: 'Test sender', longCode });
    if (got?.kind === 'answer') await sendDone(offer, got.keys, 'received', mailbox);
    expect(await sent).toMatchObject({ kind: 'received', device: 'Test receiver' });
    expect(progress).toEqual(['looking', 'found', 'sent']);
    expect(discard).toHaveBeenCalledOnce();
  }, 60_000);
});
