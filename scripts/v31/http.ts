import { unzipSync } from 'fflate';
import { readBody } from '../github';
import { certificateFile, validRoot } from '../../src/v31/core';
import { limits as packageLimits } from '../validate-package';

/** Failure classes the intake and the client report differently. */
export type FailureKind = 'not-found' | 'forbidden' | 'rate-limited' | 'unavailable' | 'conflict' | 'invalid';
export class HttpFailure extends Error {
  constructor(readonly kind: FailureKind, readonly status: number, message: string, readonly retryAfter?: number) { super(message); }
}

const hosts = new Set(['api.github.com', 'raw.githubusercontent.com', 'codeload.github.com']);

/**
 * Bounded request to GitHub. Retries only rate limits and transient failures,
 * honoring Retry-After and the reset header, and never follows redirects to
 * other hosts with credentials.
 */
export async function request(url: string, options: { method?: string; token?: string; body?: unknown; max?: number; accept?: string; attempts?: number } = {}) {
  const target = new URL(url);
  if (target.protocol !== 'https:' || !hosts.has(target.hostname)) throw new HttpFailure('invalid', 0, `Untrusted host ${target.hostname}`);
  const headers: Record<string, string> = { accept: options.accept ?? 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  // Tokens are only ever sent to the REST API host.
  if (options.token && target.hostname === 'api.github.com') headers.authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  const attempts = options.attempts ?? 3;
  for (let attempt = 1; ; attempt++) {
    let response: Response;
    try {
      response = await fetch(target, { method: options.method ?? 'GET', headers, redirect: 'manual', signal: AbortSignal.timeout(30_000),
        body: options.body === undefined ? undefined : JSON.stringify(options.body) });
    } catch (error) {
      if (attempt >= attempts) throw new HttpFailure('unavailable', 0, `Network failure for ${target.hostname}${target.pathname}`);
      await new Promise(resolve => setTimeout(resolve, 250 * 2 ** attempt));
      continue;
    }
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      const location = response.headers.get('location');
      if (!location) throw new HttpFailure('invalid', response.status, 'Redirect without location');
      // A renamed repository redirects; follow only to an allowed host, without credentials elsewhere.
      return request(new URL(location, target).href, { ...options, token: new URL(location, target).hostname === 'api.github.com' ? options.token : undefined });
    }
    if (response.ok) {
      const bytes = response.status === 204 ? Buffer.alloc(0) : await readBody(response, options.max ?? 5_000_000, `Response from ${target.hostname} exceeds the size limit`);
      return { status: response.status, headers: response.headers, bytes, json: <T>() => JSON.parse(bytes.toString('utf8')) as T };
    }
    await response.body?.cancel();
    const remaining = response.headers.get('x-ratelimit-remaining');
    const retryAfter = Number(response.headers.get('retry-after')) || (remaining === '0'
      ? Math.max(0, Number(response.headers.get('x-ratelimit-reset')) - Date.now() / 1000) : 0);
    const limited = response.status === 429 || (response.status === 403 && (remaining === '0' || response.headers.has('retry-after')));
    const transient = limited || [500, 502, 503, 504].includes(response.status);
    if (transient && attempt < attempts && retryAfter <= 20) {
      await new Promise(resolve => setTimeout(resolve, Math.max(250 * 2 ** attempt, retryAfter * 1000)));
      continue;
    }
    const kind: FailureKind = limited ? 'rate-limited' : response.status === 404 ? 'not-found' : response.status === 403 || response.status === 401
      ? 'forbidden' : response.status === 409 || response.status === 422 ? 'conflict' : transient ? 'unavailable' : 'invalid';
    throw new HttpFailure(kind, response.status, `GitHub returned HTTP ${response.status} for ${target.pathname}`, retryAfter || undefined);
  }
}

export const api = (path: string, options: Parameters<typeof request>[1] = {}) => request('https://api.github.com' + path, options);

export const archiveLimit = 32 * 1024 * 1024;

/**
 * Package files of commit `revision` from one source archive download. Only
 * entries under the package root are decompressed; the reserved certificate
 * file at the package root is excluded, every other path must be plain.
 */
export async function packageFromArchive(fullName: string, revision: string, packageRoot: string) {
  if (!/^[a-f0-9]{40}$/.test(revision) || !validRoot(packageRoot)) throw new HttpFailure('invalid', 0, 'Invalid archive request');
  const response = await request(`https://codeload.github.com/${fullName}/zip/${revision}`, { accept: 'application/zip', max: archiveLimit });
  let top: string | undefined;
  let count = 0;
  let total = 0;
  const prefix = packageRoot === '.' ? '' : packageRoot + '/';
  const selected = new Set<string>();
  const entries = unzipSync(response.bytes, { filter: entry => {
    const slash = entry.name.indexOf('/');
    if (slash < 1) throw new HttpFailure('invalid', 0, 'Archive entry outside its top directory');
    top ??= entry.name.slice(0, slash + 1);
    if (!entry.name.startsWith(top)) throw new HttpFailure('invalid', 0, 'Archive has several top directories');
    const relative = entry.name.slice(top.length);
    if (relative === '' || relative.endsWith('/') || !relative.startsWith(prefix)) return false;
    const path = relative.slice(prefix.length);
    if (path === certificateFile) return false;
    if (path.split('/').some(part => part === '' || part === '.' || part === '..') || path.includes('\\') || selected.has(path)) {
      throw new HttpFailure('invalid', 0, `Unsafe archive path: ${path}`);
    }
    count++;
    total += entry.originalSize;
    if (count > packageLimits.count || entry.originalSize > packageLimits.file || total > packageLimits.total) {
      throw new HttpFailure('invalid', 0, 'Package exceeds file count or size limits');
    }
    selected.add(path);
    return true;
  } });
  const files = new Map<string, Buffer>();
  for (const [name, bytes] of Object.entries(entries)) files.set(name.slice(top!.length + prefix.length), Buffer.from(bytes));
  return { files, archiveBytes: response.bytes.length };
}
