// For this folder's tests: a stand-in for the shell (lib/native) whose requests are answered by
// routes the test lays out, with every request kept for the test to look at.
//
//   vi.mock('../lib/native', async () => (await import('./testkit')).nativeMock);

export interface Call {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  /** The body, read as JSON when it is JSON. */
  body?: unknown;
}

/**
 * What a route answers: a response, or one of the ways a request gets none (in the words the
 * shell reports them in).
 */
export type Answer = { status?: number; body?: unknown } | 'refused' | 'timeout' | 'dns' | 'tls';

export const calls: Call[] = [];
export const routes: [RegExp, (call: Call) => Answer | Promise<Answer>][] = [];
/** Documents and secrets, by `doc:<name>` and `secret:<name>`. */
export const saved = new Map<string, unknown>();

export class NetworkError extends Error {
  constructor(
    message: string,
    readonly url = '',
  ) {
    super(message);
    this.name = 'NetworkError';
  }
}

const TRANSPORT: Record<string, string> = {
  refused: 'Connection Failed: Connect error: connection refused',
  timeout: 'Network Error: timed out reading response',
  dns: 'Dns Failed: resolve dns name: no such host is known',
  tls: 'Connection Failed: tls connection init failed: invalid peer certificate',
};

const kept = (kind: string) => ({
  read: async (name: string) => (name === 'device' && kind === 'doc' ? { id: 'rove-test-device' } : (saved.get(`${kind}:${name}`) ?? null)),
  write: async (name: string, value: unknown) => void saved.set(`${kind}:${name}`, JSON.parse(JSON.stringify(value))),
  remove: async (name: string) => void saved.delete(`${kind}:${name}`),
});

export const nativeMock = {
  NetworkError,
  docs: kept('doc'),
  secrets: kept('secret'),
  debouncedWriter: (write: (v: unknown) => Promise<void>) => ({ save: (v: unknown) => void write(v), flush: async () => undefined }),
  freezeWrites: () => undefined,
  nativeFetch: async (req: { url: string; method?: string; headers?: Record<string, string>; body?: string }) => {
    let body: unknown = req.body;
    try {
      if (req.body) body = JSON.parse(req.body);
    } catch {
      /* a form, kept as it was sent */
    }
    const call: Call = { url: req.url, method: req.method, headers: req.headers, body };
    calls.push(call);
    const hit = routes.find(([re]) => re.test(req.url));
    const answer = hit ? await hit[1](call) : { status: 404, body: {} };
    if (typeof answer === 'string') throw new NetworkError(TRANSPORT[answer], req.url);
    return { status: answer.status ?? 200, url: req.url, headers: {}, body: typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body ?? '') };
  },
};

export function resetKit() {
  calls.length = 0;
  routes.length = 0;
  saved.clear();
}

/** The requests that went to addresses matching `re`. */
export const callsTo = (re: RegExp) => calls.filter((c) => re.test(c.url));
