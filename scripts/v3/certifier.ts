import { check, readBody } from '../github';
import type { Certificate } from './certificate';
import type { Candidate } from './discovery';

/**
 * The Patternity certification service account is identified by its numeric
 * GitHub ID from the signed trust snapshot. Its stars define which
 * repositories the indexer inspects; its comments in each repository's
 * certification Issue record issuance. Neither replaces certificate
 * verification, and removing a star is not a revocation.
 */
const registryIssues = '/repos/Patternity/engiscrolls/issues';
export const certificationTitle = (repositoryId: number) => `EngiScrolls certification: ${repositoryId}`;
export const issuanceText = (payload: Certificate) =>
  `EngiScrolls v3 issued: ${payload.certificateId} ${payload.repositoryId} ${payload.revision} ${payload.packageRoot} ${payload.level}`;
const issuance = /^EngiScrolls v3 issued: ([a-f0-9]{32}) ([1-9][0-9]*) ([a-f0-9]{40}) (\S+) ([a-z-]+)$/;
// The issuance comment carries the signed envelope, so certificates need no
// placement in the author repository.
export const issuanceBody = (payload: Certificate, envelope: string) => `${issuanceText(payload)}\n\n\`\`\`json\n${envelope}\`\`\`\n`;
const embedded = /\n```json\r?\n(\{[^\n]*\})\r?\n```/;
interface Issuance { id: number; certificateId: string; repositoryId: number; revision: string; packageRoot: string; created_at: string; envelope?: string }

/** Unedited issuance records by the certification account in one Issue, oldest first. */
export async function issuanceRecords(read: Read, accountId: number, number: number) {
  const records: Issuance[] = [];
  for (let page = 1; ; page++) {
    check(page <= maxPages, 'Certification Issue history exceeds the page limit');
    const { body, link } = await read(`${registryIssues}/${number}/comments?per_page=100&page=${page}`);
    check(Array.isArray(body), 'Invalid certification Issue history');
    for (const comment of body as { id: number; user: { id: number }; body: string; created_at: string; updated_at: string }[]) {
      const match = issuance.exec((comment.body ?? '').split('\n', 1)[0]);
      if (!match || comment.user?.id !== accountId || comment.created_at !== comment.updated_at) continue;
      const envelope = embedded.exec(comment.body)?.[1];
      records.push({ id: comment.id, certificateId: match[1], repositoryId: Number(match[2]), revision: match[3], packageRoot: match[4],
        created_at: comment.created_at, envelope: envelope && envelope + '\n' });
    }
    if (!/<[^>]+>;\s*rel="next"/.test(link ?? '')) break;
  }
  return records.sort((a, b) => a.id - b.id);
}

/** The latest issued envelope for each package root of a repository. */
export async function currentEnvelopes(read: Read, accountId: number, repositoryId: number) {
  const latest = new Map<string, Issuance>();
  for (const record of await issuanceRecords(read, accountId, await canonicalIssue(read, accountId, repositoryId))) {
    if (record.repositoryId === repositoryId) latest.set(record.packageRoot, record);
  }
  return [...latest.values()].flatMap(record => record.envelope ? [record.envelope] : []);
}
const confirmationWindow = 7 * 86400_000;
const maxPages = 100;

export type EtagCache = Map<string, { etag: string; body: unknown; link?: string }>;
type Read = (path: string) => Promise<{ body: unknown; link?: string }>;

/** Conditional GitHub REST reader. Unchanged pages cost a 304 and reuse the cached body. */
export function githubReader(token?: string, cache: EtagCache = new Map()): Read {
  return async path => {
    check(path.startsWith('/') && !path.startsWith('//'), 'Invalid GitHub API path');
    const url = new URL('https://api.github.com' + path);
    const cached = cache.get(path);
    const headers: Record<string, string> = { accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    if (token) headers.authorization = `Bearer ${token}`;
    if (cached) headers['if-none-match'] = cached.etag;
    for (let attempt = 0; ; attempt++) {
      let response: Response | undefined;
      try { response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(20_000) }); }
      catch (error) { if (attempt === 2) throw error; }
      if (response?.status === 304 && cached) return { body: cached.body, link: cached.link };
      if (response?.ok) {
        const body: unknown = JSON.parse((await readBody(response, 5_000_000, 'GitHub response exceeds the byte limit')).toString('utf8'));
        const etag = response.headers.get('etag');
        const link = response.headers.get('link') ?? undefined;
        if (etag && cache.size < 20_000) cache.set(path, { etag, body, link });
        return { body, link };
      }
      await response?.body?.cancel();
      if (response && (attempt === 2 || ![429, 502, 503, 504].includes(response.status))) throw new Error(`GitHub returned HTTP ${response.status} for ${url.pathname}`);
      await new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt));
    }
  };
}

async function certifierLogin(read: Read, accountId: number) {
  const { body } = await read(`/user/${accountId}`);
  const account = body as { id: number; login: string; type: string };
  check(account?.id === accountId && account.type === 'User' && /^[A-Za-z0-9-]{1,39}$/.test(account.login), 'Unexpected certification account');
  return account.login;
}

/** Repositories starred by the certification account, using standard Link pagination. */
export async function starredScope(read: Read, accountId: number) {
  check(Number.isSafeInteger(accountId) && accountId > 0, 'No certification account in the trust snapshot');
  const candidates = new Map<number, Candidate>();
  const issues: string[] = [];
  try {
    const login = await certifierLogin(read, accountId);
    let page = 1;
    for (;;) {
      check(page <= maxPages, 'Starred list exceeds the page limit');
      const { body, link } = await read(`/users/${login}/starred?per_page=100&page=${page}`);
      check(Array.isArray(body), 'Invalid starred list');
      for (const repo of body as (Candidate & { private?: boolean })[]) {
        if (!Number.isSafeInteger(repo?.id) || repo.id < 1 || repo.private) continue;
        candidates.set(repo.id, { id: repo.id, full_name: repo.full_name, created_at: repo.created_at, stargazers_count: repo.stargazers_count });
      }
      if (!/<[^>]+>;\s*rel="next"/.test(link ?? '')) break;
      page++;
    }
    check(await certifierLogin(read, accountId) === login, 'Certification account changed during listing');
  } catch (error) {
    issues.push(error instanceof Error ? error.message : 'Starred list unavailable');
  }
  return { candidates: [...candidates.values()].sort((a, b) => a.id - b.id), complete: issues.length === 0, issues };
}

export function certificationIssueOf(payload: Certificate) {
  const fromDecision = /^https:\/\/github\.com\/Patternity\/engiscrolls\/issues\/([1-9][0-9]*)(?:#issuecomment-[1-9][0-9]*)?$/.exec(payload.decision)?.[1];
  const issue = payload.certificationIssue ?? (fromDecision ? Number(fromDecision) : undefined);
  check(issue, 'Certificate does not name its certification Issue');
  return issue;
}

export interface Confirmation { comment: number; confirmedAt: string }

// Issues opened by the certification account, read once per reader (run).
const openedIssues = new WeakMap<Read, Promise<{ number: number; title: string }[]>>();

/**
 * The canonical certification Issue of a repository is the only Issue with its
 * title that the certification account opened. Nobody else can create a
 * competing history, so a certificate cannot be rolled back through another Issue.
 */
export async function canonicalIssue(read: Read, accountId: number, repositoryId: number) {
  let pending = openedIssues.get(read);
  if (!pending) {
    pending = (async () => {
      const login = await certifierLogin(read, accountId);
      const issues: { number: number; title: string }[] = [];
      for (let page = 1; ; page++) {
        check(page <= maxPages, 'Certification Issue list exceeds the page limit');
        const { body, link } = await read(`${registryIssues}?creator=${login}&state=all&per_page=100&page=${page}`);
        check(Array.isArray(body), 'Invalid certification Issue list');
        for (const issue of body as { number: number; title: string; user: { id: number }; pull_request?: unknown }[]) {
          if (issue.user?.id === accountId && !issue.pull_request) issues.push({ number: issue.number, title: issue.title });
        }
        if (!/<[^>]+>;\s*rel="next"/.test(link ?? '')) break;
      }
      return issues;
    })();
    openedIssues.set(read, pending);
    pending.catch(() => openedIssues.delete(read));
  }
  const matches = (await pending).filter(issue => issue.title === certificationTitle(repositoryId));
  check(matches.length === 1, matches.length ? 'Several certification Issues exist for this repository' : 'No certification Issue opened by the certification account');
  return matches[0].number;
}

/**
 * The latest issuance comment by the certification account for this
 * repository and package root defines the current certificate. An older
 * certificate is rejected as a rollback even when its signature is valid.
 */
export async function confirmIssuance(read: Read, payload: Certificate, accountId: number): Promise<Confirmation> {
  check(Number.isSafeInteger(accountId) && accountId > 0, 'No certification account in the trust snapshot');
  const number = certificationIssueOf(payload);
  check(await canonicalIssue(read, accountId, payload.repositoryId) === number, 'Certificate is not bound to the canonical certification Issue');
  const latest = (await issuanceRecords(read, accountId, number))
    .filter(record => record.repositoryId === payload.repositoryId && record.packageRoot === payload.packageRoot).at(-1);
  check(latest, 'Certificate issuance is not recorded in its certification Issue');
  check(latest.certificateId === payload.certificateId && latest.revision === payload.revision,
    'Certificate is superseded by a later certification decision');
  const delay = Date.parse(latest.created_at) - Date.parse(payload.issuedAt);
  check(delay >= 0 && delay <= confirmationWindow, 'Issuance record is outside the certificate issue window');
  return { comment: latest.id, confirmedAt: latest.created_at };
}

/** Records issuance and adds the repository to the indexing scope as the certification account. */
export async function announceIssuance(payload: Certificate, accountId: number, token: string, envelope: string) {
  const write = async (method: 'POST' | 'PUT', path: string, body?: unknown) => {
    const response = await fetch('https://api.github.com' + path, { method, redirect: 'error', signal: AbortSignal.timeout(20_000),
      headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body) });
    check(response.ok, `GitHub returned HTTP ${response.status} for ${path}`);
    return response.status === 204 ? undefined : response.json();
  };
  const read = githubReader(token);
  const { body: self } = await (async () => {
    const response = await fetch('https://api.github.com/user', { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
    check(response.ok, 'Certification account token is invalid');
    return { body: await response.json() as { id: number } };
  })();
  check(self.id === accountId, 'Token does not belong to the certification account');
  const { body: repo } = await read(`/repositories/${payload.repositoryId}`);
  const source = repo as { id: number; full_name: string; private: boolean; owner: { id: number } };
  check(source.id === payload.repositoryId && source.owner.id === payload.ownerId && !source.private, 'Repository identity mismatch');
  const number = certificationIssueOf(payload);
  check(await canonicalIssue(read, accountId, payload.repositoryId) === number, 'Certificate is not bound to the canonical certification Issue');
  const comment = await write('POST', `${registryIssues}/${number}/comments`, { body: issuanceBody(payload, envelope) }) as { html_url: string };
  await write('PUT', `/user/starred/${source.full_name}`);
  return { issuance: comment.html_url, starred: source.full_name };
}
