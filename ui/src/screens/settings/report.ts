// "Copy a report" (Settings → Data): what someone helping with a problem needs to see, with what
// they must not see taken out. The app's version, the Windows version, and the last lines of the
// log, scrubbed here before they go anywhere.
//
// The shell's log is already careful: it never writes an addon link, a key or a stream address
// itself (shell/src/main.rs logs the name of a refused command, never its arguments). What can
// still reach it are lines the player prints (mpv names the address it failed to open) and lines
// the page sends. So the scrubber assumes nothing about where a line came from.

import { inShell } from '../../bridge';

/** How many lines of the log a report carries. */
export const REPORT_LOG_LINES = 300;

const REMOVED = '[removed]';

/** Names that mark what follows as a secret, in a query string, a header or `name: value` text. */
const SECRET_NAME = '(?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|id[_-]?token|token|secret|client[_-]?secret|password|passwd|pwd|pass|auth|authorization|x-api-key|cookie|set-cookie|session(?:[_-]?id)?|sid|signature|sig|key|pin|device[_-]?code|user[_-]?code)';

/**
 * One line of log with anything that looks like a key, token, password or a whole address
 * taken out. What stays of an address is its scheme and host, enough to tell which service a
 * line is about; an address by number (a home server's) loses the number too.
 */
export function scrubLine(line: string): string {
  let out = line;

  // Whole addresses, sign-in included: `scheme://user:pass@host:port/path?query#part`.
  out = out.replace(/\b([a-z][a-z0-9+.-]{1,15}):\/\/([^\s"'<>)}]+)/gi, (_all, scheme: string, rest: string) => {
    const authority = rest.split(/[/?#]/)[0];
    const host = authority.slice(authority.lastIndexOf('@') + 1).replace(/:\d+$/, '');
    const numeric = /^\[?[0-9a-f:.]+\]?$/i.test(host);
    const more = rest.length > authority.length || authority.includes('@');
    return `${scheme.toLowerCase()}://${numeric ? '[address]' : host.toLowerCase()}${more ? `/${REMOVED}` : ''}`;
  });

  // `Authorization: Bearer abc`, `Basic abc`, and a bare "Bearer abc" anywhere.
  out = out.replace(/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, (_all, kind: string) => `${kind} ${REMOVED}`);

  // `name=value`, `name: value`, `"name":"value"`: the value goes, the name stays.
  out = out.replace(new RegExp(`(["']?\\b${SECRET_NAME}\\b["']?\\s*[:=]\\s*)("[^"]*"|'[^']*'|[^\\s,;&"'}\\])]+)`, 'gi'), (_all, name: string) => `${name}${REMOVED}`);

  // Things that are keys by their shape, whatever they are called.
  out = out
    // JSON Web Tokens.
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]{4,})?/g, REMOVED)
    // Keys with a telling prefix (PublicMetaDB `pm-`, `sk-`, `pk_`, GitHub and the like).
    .replace(/\b(?:pm|sk|pk|rk|ghp|gho|xox[abp])[-_][A-Za-z0-9_-]{12,}/g, REMOVED)
    // Long runs of hex (API keys, hashes of them) and of base64.
    .replace(/\b[0-9a-f]{32,}\b/gi, REMOVED)
    .replace(/(?<![A-Za-z0-9+/_-])(?=[A-Za-z0-9+/_-]*\d)(?=[A-Za-z0-9+/_-]*[A-Za-z])[A-Za-z0-9+/_-]{40,}={0,2}/g, REMOVED);

  // Who and where: an e-mail address, the Windows user's folder, an address by number.
  out = out
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
    // The name runs to the next separator: a Windows user name may have spaces in it.
    .replace(/\b([A-Za-z]):([\\/]+)Users\2([^\\/"'<>|:*?\r\n]+)/gi, (_all, drive: string, sep: string) => `${drive}:${sep}Users${sep}[user]`)
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{2,5})?\b/g, '[address]');
  return out;
}

/** A log with every line scrubbed. */
export function scrubLog(text: string): string {
  return text
    .split(/\r?\n/)
    .map(scrubLine)
    .join('\n');
}

/** The last `lines` lines of a log that have anything on them. */
export function lastLines(text: string, lines = REPORT_LOG_LINES): string {
  const all = text.split(/\r?\n/).filter((l) => l.trim());
  return all.slice(-lines).join('\n');
}

/** The log's own time (seconds since 1970, as the shell writes it) as a time of day a person can read, the rest of the line as it is. */
export function readableTimes(text: string): string {
  return text.replace(/^(\d{9,11})\.(\d{3})(?= )/gm, (_all, secs: string) => new Date(Number(secs) * 1000).toISOString().replace('T', ' ').slice(0, 19) + 'Z');
}

/**
 * "Windows 11 (10.0.26200)" from what the browser engine says about the system. `platformVersion`
 * is the engine's own number for Windows: 13 and up is Windows 11. Without it, the old user
 * agent text, which cannot tell 10 from 11.
 */
export function windowsName(platformVersion: string | undefined, userAgent: string): string {
  const major = Number(platformVersion?.split('.')[0]);
  if (platformVersion && Number.isFinite(major) && major > 0) return `Windows ${major >= 13 ? '11' : '10'} (platform version ${platformVersion})`;
  const nt = /Windows NT ([\d.]+)/.exec(userAgent)?.[1];
  if (nt) return nt === '10.0' ? 'Windows 10 or 11 (NT 10.0)' : `Windows NT ${nt}`;
  return 'not Windows, or not known';
}

interface UaData {
  getHighEntropyValues?: (hints: string[]) => Promise<{ platformVersion?: string }>;
}

/** The Windows version, asked of the browser engine. */
export async function windowsVersion(): Promise<string> {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  const data = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { userAgentData?: UaData }).userAgentData;
  const high = await data?.getHighEntropyValues?.(['platformVersion']).catch(() => undefined);
  return windowsName(high?.platformVersion, ua);
}

const failed = (status: number): never => {
  // 404 with anything else in it is an older build of the app, which has no such service.
  throw new Error(status === 404 ? 'this version of the app cannot hand over its log; use Open folder instead' : `the log could not be read (${status})`);
};

/**
 * The last lines of the log, from the shell. Null in a plain browser, where there is no log.
 * Throws when the log is there and could not be read.
 */
export async function readLogTail(lines = REPORT_LOG_LINES): Promise<string | null> {
  if (!inShell) return null;
  const res = await fetch(`/__api/log-tail?lines=${lines}`);
  // No log file yet (a first start): an empty log, not a fault.
  if (res.status === 404) return (await res.text()) === 'none' ? '' : failed(res.status);
  if (!res.ok) return failed(res.status);
  return res.text();
}

export interface ReportParts {
  appVersion: string;
  windows: string;
  at: number;
  /** The log's last lines as read, not yet scrubbed. Null when there is no log to read (not in the app). */
  log: string | null;
  /** Why the log is not in the report, when it could not be read. */
  logError?: string;
}

export const REPORT_NOTICE = 'Read this before you send it to anyone. Keys, tokens, passwords and stream addresses were taken out automatically, but it still names what was played and the services ROVE talked to.';

/** The whole report as text: a few lines about the app and the PC, then the scrubbed log. */
export function buildReport(p: ReportParts): string {
  const head = [`ROVE report, made ${new Date(p.at).toISOString().replace('T', ' ').slice(0, 19)}Z`, REPORT_NOTICE, '', `ROVE version: ${p.appVersion}`, `Windows: ${p.windows}`];
  if (p.log === null) return [...head, '', p.logError ? `Log: ${p.logError}` : 'Log: not available here (the log is only kept by the installed app).'].join('\n');
  const lines = lastLines(p.log);
  const count = lines ? lines.split('\n').length : 0;
  return [...head, '', `Log, last ${count} line${count === 1 ? '' : 's'} (times in UTC):`, readableTimes(scrubLog(lines)) || '(the log is empty)'].join('\n');
}

/** The report's file name. */
export const reportFileName = (now: number) => `ROVE report ${new Date(now).toISOString().slice(0, 10)}.txt`;
