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

const { handOver, ntfyMailbox, receiveWithCode, showCode, showShortCode, waitForReceiver } = await import('./setupCode');

const live = !!(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.ROVE_SHORT_CODE_LIVE;

describe.skipIf(!live)('the short code through ntfy.sh', () => {
  it('Create code on one side, typed on the other: the long code arrives and back comes received', async () => {
    const mailbox = ntfyMailbox();
    const longCode = '1A9F3-K2ABC-DEFGH-JKMNP-QRSTV-WXYZ0-12345-67890-ABCDE';
    const shown = await showCode('Test sender', mailbox);
    const sending = (async () => {
      const arrival = await waitForReceiver(shown, mailbox);
      return arrival?.kind === 'answer' ? handOver(shown, arrival, longCode, mailbox) : arrival;
    })();
    const take = vi.fn(async () => 'received' as const);
    expect(await receiveWithCode({ typed: showShortCode(shown.code), name: 'Test receiver', take, mailbox })).toEqual({ device: 'Test sender', result: 'received' });
    expect(take).toHaveBeenCalledWith(longCode, 'Test sender');
    expect(await sending).toEqual({ kind: 'received' });
  }, 60_000);
});
