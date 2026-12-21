import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

export const repo = '/repos/Patternity/engiscrolls';
export const shaPattern = /^[a-f0-9]{40}$/;
export function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

export async function bounded(url: URL, max: number, headers: HeadersInit = {}): Promise<string> {
  let response: Response | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(15000) });
      if (![429, 502, 503, 504].includes(response.status) || attempt === 2) break;
      await response.body?.cancel();
    } catch (error) {
      if (attempt === 2) throw new Error(`Network request failed for ${url.hostname}${url.pathname}`, { cause: error });
    }
    await delay(250 * 2 ** attempt);
  }
  check(response, `No response from ${url.hostname}${url.pathname}`);
  check(response.ok, `GitHub returned HTTP ${response.status} for ${url.pathname}`);
  return new TextDecoder('utf-8', { fatal: true }).decode(await readBody(response, max, 'GitHub response exceeds the byte limit'));
}

/** Reads a response body and stops as soon as it exceeds `max` bytes. */
export async function readBody(response: Response, max: number, message: string) {
  check(response.body, 'Empty response body');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      check(size <= max, message);
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  } finally {
    await reader.cancel();
  }
}

export async function api<T>(path: string, max = 2_500_000): Promise<T> {
  check(path.startsWith('/') && !path.startsWith('//'), 'Invalid GitHub API path');
  const headers: Record<string, string> = { accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  return JSON.parse(await bounded(new URL('https://api.github.com' + path), max, headers)) as T;
}

export function blobId(bytes: Buffer) {
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

export interface Account { id: number; login: string; type: string }
export interface Repository { id: number; full_name: string; private: boolean; owner: Account }
export interface Verification { verified: boolean; reason: string; signature: string | null; payload: string | null }
export interface Commit { sha: string; tree: { sha: string }; verification: Verification }
export interface TreeItem { path: string; mode: string; type: string; sha: string; size?: number }

const verifiedTrees = new Map<string, Promise<TreeItem[]>>();
const verifiedBlobs = new Map<string, Promise<Buffer>>();

function memo<T>(cache: Map<string, Promise<T>>, key: string, load: () => Promise<T>) {
  let pending = cache.get(key);
  if (!pending) {
    pending = load();
    cache.set(key, pending);
    pending.catch(() => cache.delete(key));
  }
  return pending;
}

// Git objects are content-addressed and both readers recompute the object ID
// from the returned data, so a verified object can be reused within one run.
export function readTree(repository: string, sha: string): Promise<TreeItem[]> {
  check(shaPattern.test(sha), 'Invalid Git tree ID');
  return memo(verifiedTrees, repository + ' ' + sha, async () => {
    const result = await api<{ sha: string; tree: TreeItem[]; truncated: boolean }>(`${repository}/git/trees/${sha}`);
    check(result.sha === sha && !result.truncated && Array.isArray(result.tree), 'Missing or truncated Git tree');
    const ordered = [...result.tree].sort((a, b) => Buffer.compare(
      Buffer.from(a.path + (a.type === 'tree' ? '/' : '')), Buffer.from(b.path + (b.type === 'tree' ? '/' : ''))));
    const parts: Buffer[] = [];
    const names = new Set<string>();
    for (const item of ordered) {
      check(item.path && !item.path.includes('/') && !item.path.includes('\0') && !names.has(item.path) &&
        /^(?:040000|100644|100755|120000|160000)$/.test(item.mode) && shaPattern.test(item.sha), 'Invalid Git tree object');
      names.add(item.path);
      parts.push(Buffer.from(item.mode.replace(/^0/, '') + ' ' + item.path + '\0'), Buffer.from(item.sha, 'hex'));
    }
    const bytes = Buffer.concat(parts);
    check(createHash('sha1').update(`tree ${bytes.length}\0`).update(bytes).digest('hex') === sha, 'Signed Git tree integrity mismatch');
    return result.tree;
  });
}

export async function readBlob(repository: string, sha: string, size: number): Promise<Buffer> {
  check(shaPattern.test(sha) && Number.isSafeInteger(size) && size >= 0, 'Invalid Git blob reference');
  const bytes = await memo(verifiedBlobs, repository + ' ' + sha, async () => {
    const blob = await api<{ sha: string; encoding: string; content: string; size: number }>(
      `${repository}/git/blobs/${sha}`, size * 2 + 4096);
    const content = Buffer.from(blob.content, 'base64');
    check(blob.encoding === 'base64' && blob.sha === sha && blob.size === content.length && blobId(content) === sha,
      'Source blob integrity mismatch');
    return content;
  });
  check(bytes.length === size, 'Source blob integrity mismatch');
  return bytes;
}

export async function readSource(repository: string, root: string, path: string, limit: number) {
  let tree = root;
  const segments = path.split('/');
  for (const [index, segment] of segments.entries()) {
    const item = (await readTree(repository, tree)).find(node => node.path === segment);
    check(item && shaPattern.test(item.sha), 'Source path missing from approved revision');
    if (index < segments.length - 1) {
      check(item.type === 'tree' && item.mode === '040000', 'Source path is not a directory');
      tree = item.sha;
      continue;
    }
    check(item.type === 'blob' && item.mode === '100644' && item.size !== undefined && item.size <= limit,
      'Source file must be regular, non-executable and within the byte limit');
    const bytes = await readBlob(repository, item.sha, item.size);
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  }
  throw new Error('Empty source path');
}
