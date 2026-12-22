import rootConfig from '../../scripts/trust/v31-root.json';
import {
  agentInstructions, certificatePath, formatCommand, sha256, verifyCertificate, verifyTrust,
  type TrustRoot, type TrustSnapshot2, type VerifiedCertificate,
} from './core';

/** Public configuration of the 3.1 site; no tokens, nothing secret. */
const buildEnv = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};
export const site31 = {
  root: rootConfig as TrustRoot,
  intakeIssueUrl: `https://github.com/Patternity/engiscrolls/issues/${buildEnv.VITE_ENGISCROLLS_INTAKE_ISSUE ?? 'INTAKE'}`,
  appInstallUrl: `https://github.com/apps/${buildEnv.VITE_ENGISCROLLS_APP_SLUG ?? 'engiscrolls-certification'}/installations/new`,
  topic: 'engiscroll',
  pageSize: 24,
  concurrency: 4,
};

export type FailureKind = 'not-found' | 'rate-limited' | 'forbidden' | 'unavailable' | 'offline' | 'invalid';
export class SiteFailure extends Error {
  constructor(readonly kind: FailureKind, message: string, readonly retryAt?: number) { super(message); }
}

async function get(url: string, signal?: AbortSignal, accept = 'application/vnd.github+json') {
  let response: Response;
  try {
    response = await fetch(url, { headers: { accept }, signal, redirect: 'follow', credentials: 'omit' });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new SiteFailure(typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'unavailable', 'GitHub could not be reached');
  }
  if (response.ok) return response;
  const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000 || undefined;
  const retryAfter = Number(response.headers.get('retry-after')) || 0;
  if (response.status === 429 || (response.status === 403 && (response.headers.get('x-ratelimit-remaining') === '0' || retryAfter))) {
    throw new SiteFailure('rate-limited', 'GitHub rate limit reached', retryAfter ? Date.now() + retryAfter * 1000 : reset);
  }
  if (response.status === 404) throw new SiteFailure('not-found', 'Not found on GitHub');
  if (response.status === 401 || response.status === 403) throw new SiteFailure('forbidden', 'GitHub denied access');
  throw new SiteFailure('unavailable', `GitHub returned HTTP ${response.status}`);
}

const json = async <T>(url: string, signal?: AbortSignal) => (await get(url, signal)).json() as Promise<T>;
async function text(url: string, signal?: AbortSignal, max = 256 * 1024) {
  const response = await get(url, signal, '*/*');
  const body = await response.text();
  if (body.length > max) throw new SiteFailure('invalid', 'File exceeds the size limit');
  return body;
}

let trustCache: Promise<TrustSnapshot2> | undefined;
/** Forgets in-memory trust, as a new browser profile would. */
export function resetSiteCache() { trustCache = undefined; }
/** Authenticated trust for display. The highest accepted sequence is remembered to refuse rollback. */
export function loadTrust(signal?: AbortSignal) {
  trustCache ??= (async () => {
    const raw = await text(site31.root.snapshotUrl, signal, 1024 * 1024);
    const seen = Number(globalThis.localStorage?.getItem('engiscrolls-v31-trust-sequence') ?? 0);
    const { snapshot } = await verifyTrust(raw, { ...site31.root, minimumSequence: Math.max(site31.root.minimumSequence, seen) });
    globalThis.localStorage?.setItem('engiscrolls-v31-trust-sequence', String(snapshot.sequence));
    return snapshot;
  })();
  trustCache.catch(() => { trustCache = undefined; });
  return trustCache;
}

export interface Card {
  repositoryId: number; ownerId: number; fullName: string; packageRoot: string; stars: number; defaultBranch: string;
  verified: VerifiedCertificate; certificateText: string;
}

interface RepoItem { id: number; full_name: string; owner: { id: number; login: string }; stargazers_count: number; default_branch: string; private: boolean }

/** One GitHub Search request; candidates are only candidates until their certificate verifies. */
export async function searchPage(query: string, page: number, signal?: AbortSignal) {
  const terms = query.trim().replace(/\s+/g, ' ').slice(0, 120);
  const q = encodeURIComponent(`topic:${site31.topic} is:public${terms ? ' ' + terms : ''}`).replace(/%20/g, '+');
  const result = await json<{ total_count: number; incomplete_results: boolean; items: RepoItem[] }>(
    `https://api.github.com/search/repositories?q=${q}&sort=stars&order=desc&per_page=${site31.pageSize}&page=${page}`, signal);
  return { ...result, items: result.items.filter(item => !item.private) };
}

/** Reads the root certificate of a candidate over raw HTTPS and verifies it; failures stay isolated. */
export async function verifyCandidate(item: RepoItem, trust: TrustSnapshot2, signal?: AbortSignal): Promise<Card | { failed: string; fullName: string }> {
  try {
    const certificateText = await text(`https://raw.githubusercontent.com/${item.full_name}/HEAD/${certificatePath('.')}`, signal);
    const verified = await verifyCertificate(certificateText, { id: item.id, ownerId: item.owner.id }, trust, '.', 'display');
    if (verified.restrictions.length) return { failed: 'restricted', fullName: item.full_name };
    return { repositoryId: item.id, ownerId: item.owner.id, fullName: item.full_name, packageRoot: '.', stars: item.stargazers_count,
      defaultBranch: item.default_branch, verified, certificateText };
  } catch (error) {
    if (signal?.aborted) throw error;
    return { failed: error instanceof SiteFailure ? error.kind : 'invalid', fullName: item.full_name };
  }
}

/** Verifies candidates with bounded concurrency while keeping GitHub's order. */
export async function verifyAll(items: RepoItem[], trust: TrustSnapshot2, signal?: AbortSignal) {
  const results: (Card | { failed: string; fullName: string })[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(site31.concurrency, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await verifyCandidate(items[index], trust, signal);
    }
  }));
  return results;
}

/** Direct page: resolves only this repository, without any search or catalog. */
export async function resolveLocator(locator: { repositoryId: number; packageRoot: string; certificateCommit?: string }, signal?: AbortSignal): Promise<Card> {
  const [trust, repo] = await Promise.all([loadTrust(signal), json<RepoItem>(`https://api.github.com/repositories/${locator.repositoryId}`, signal)]);
  const ref = locator.certificateCommit ?? 'HEAD';
  const certificateText = await text(`https://raw.githubusercontent.com/${repo.full_name}/${ref}/${certificatePath(locator.packageRoot)}`, signal);
  const verified = await verifyCertificate(certificateText, { id: repo.id, ownerId: repo.owner.id }, trust, locator.packageRoot, 'display');
  return { repositoryId: repo.id, ownerId: repo.owner.id, fullName: repo.full_name, packageRoot: locator.packageRoot, stars: repo.stargazers_count,
    defaultBranch: repo.default_branch, verified, certificateText };
}

/** Pins the commit B that currently holds this exact certificate, then builds the agent text. */
export async function copyForAgent(card: Card, signal?: AbortSignal) {
  const head = await json<{ sha: string }>(`https://api.github.com/repos/${card.fullName}/commits/HEAD`, signal);
  const pinned = await text(`https://raw.githubusercontent.com/${card.fullName}/${head.sha}/${certificatePath(card.packageRoot)}`, signal);
  if (pinned !== card.certificateText) throw new SiteFailure('invalid', 'The certificate changed since this page was loaded; reload it');
  return agentInstructions({ title: card.verified.card.title, fullName: card.fullName, certificateCommit: head.sha,
    certificateSha256: await sha256(pinned), payload: card.verified.payload });
}

/** README of the certified revision A, accepted only if it matches the signed inventory. */
export async function certifiedReadme(card: Card, signal?: AbortSignal) {
  const item = card.verified.inventory.find(file => file.path === 'README.md');
  if (!item) throw new SiteFailure('not-found', 'No README in the package');
  const prefix = card.packageRoot === '.' ? '' : card.packageRoot + '/';
  const body = await text(`https://raw.githubusercontent.com/${card.fullName}/${card.verified.payload.revision}/${prefix}README.md`, signal, item.size + 1);
  if (await sha256(body) !== item.sha256) throw new SiteFailure('invalid', 'README differs from the certified revision');
  return body;
}

export interface Submission {
  fullName: string; repositoryId: number; ownerId: number; defaultBranch: string; revision: string; packageRoot: string;
  scroll?: { id: string; version: string; audience: string }; hasTopic: boolean; command: string; ghCommand: string; prSearchUrl: string;
  /** Set when the selected commit was made by GitHub or is unsigned, so certification would be refused. */
  unsignedHint?: string;
}

/** Resolves a public repository URL to canonical identity and the exact commit to certify. */
export async function resolveSubmission(url: string, packageRoot = '.', signal?: AbortSignal): Promise<Submission> {
  // A repository URL selects the default branch head; a commit or tree URL selects that exact signed commit.
  const match = /^https:\/\/github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9_.-]{1,100}?)(?:\.git)?(?:\/(?:commit|tree)\/([a-f0-9]{40}))?\/?$/.exec(url.trim());
  if (!match || /^\.{1,2}$/.test(match[2])) throw new SiteFailure('invalid', 'Enter a public GitHub repository URL such as https://github.com/owner/repository, or the URL of one of its commits');
  const repo = await json<RepoItem & { topics?: string[] }>(`https://api.github.com/repos/${match[1]}/${match[2]}`, signal);
  if (repo.private) throw new SiteFailure('invalid', 'Only public repositories can be certified');
  const head = await json<{ sha: string; committer?: { login?: string } | null; commit?: { verification?: { verified?: boolean } } }>(
    `https://api.github.com/repos/${repo.full_name}/commits/${match[3] ?? encodeURIComponent(repo.default_branch)}`, signal);
  const unsignedHint = head.committer?.login === 'web-flow'
    ? 'This commit was created by GitHub, for example by merging a pull request, so it cannot be certified. Enter the URL of your own signed commit instead: https://github.com/OWNER/REPO/commit/SHA.'
    : head.commit?.verification?.verified === false ? 'GitHub does not show this commit as signed. Sign it with the OpenPGP key registered on your account (git commit -S), push, and check again.' : undefined;
  const prefix = packageRoot === '.' ? '' : packageRoot + '/';
  let scroll: Submission['scroll'];
  try {
    const manifest = JSON.parse(await text(`https://raw.githubusercontent.com/${repo.full_name}/${head.sha}/${prefix}scroll.json`, signal, 32 * 1024));
    scroll = { id: String(manifest.id), version: String(manifest.version), audience: String(manifest.audience ?? 'general') };
  } catch (error) {
    if (!(error instanceof SiteFailure && error.kind === 'not-found') && !(error instanceof SyntaxError)) throw error;
  }
  const command = formatCommand({ fullName: repo.full_name, revision: head.sha, packageRoot, repositoryId: repo.id, ownerId: repo.owner.id });
  return { fullName: repo.full_name, repositoryId: repo.id, ownerId: repo.owner.id, defaultBranch: repo.default_branch, revision: head.sha, packageRoot,
    scroll, hasTopic: (repo.topics ?? []).includes(site31.topic), command, unsignedHint,
    ghCommand: `gh issue comment ${site31.intakeIssueUrl.split('/').pop()} --repo Patternity/engiscrolls --body '${command}'`,
    prSearchUrl: `https://github.com/${repo.full_name}/pulls?q=is%3Apr+head%3Aengiscroll%2Fcertify-${head.sha.slice(0, 12)}` };
}
