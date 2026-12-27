import rootConfig from '../../scripts/trust/v31-root.json';
import {
  agentInstructions, certificatePath, formatCommand, parseCertificate, sha256, snapshotUrls, verifyCertificate, verifyTrust,
  type TrustRoot, type TrustSnapshot2, type VerifiedCertificate,
} from './core';

/** Public configuration of the 3.1 site; no tokens, nothing secret. */
const buildEnv = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};
export const site31 = {
  root: rootConfig as TrustRoot,
  intakeIssueUrl: `https://github.com/Patternity/engiscrolls/issues/${buildEnv.VITE_ENGISCROLLS_INTAKE_ISSUE ?? '60'}`,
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
    const seen = Number(globalThis.localStorage?.getItem('engiscrolls-v31-trust-sequence') ?? 0);
    let failure: unknown;
    // The first location whose snapshot verifies wins; a missing or stale location never lowers the sequence.
    for (const url of snapshotUrls(site31.root)) {
      try {
        const raw = await text(url, signal, 1024 * 1024);
        const { snapshot } = await verifyTrust(raw, { ...site31.root, minimumSequence: Math.max(site31.root.minimumSequence, seen) });
        globalThis.localStorage?.setItem('engiscrolls-v31-trust-sequence', String(snapshot.sequence));
        return snapshot;
      } catch (error) {
        if (signal?.aborted) throw error;
        failure = error;
      }
    }
    throw failure;
  })();
  trustCache.catch(() => { trustCache = undefined; });
  return trustCache;
}

/** Catalog metadata of a verified card: the signed manifest, plus platforms from its hash-checked requirements. */
export interface CardMeta {
  id: string; title: string; summary: string; version: string; type: string; categories: string[]; tags: string[]; platforms: string[];
  difficulty?: string; audience: 'general' | 'agent-only'; authorship: string; authors: string[]; license: string;
  ownerLogin: string; createdAt?: string; issuedAt: string;
}

export interface Card {
  repositoryId: number; ownerId: number; fullName: string; packageRoot: string; stars: number; defaultBranch: string;
  verified: VerifiedCertificate; certificateText: string; meta: CardMeta; requirements?: Record<string, unknown>;
  /** Set when the repository name came from the catalog index rather than from GitHub; pages re-resolve it by ID. */
  listedBy?: 'index';
}

export interface RepoItem { id: number; full_name: string; owner: { id: number; login: string }; stargazers_count: number; default_branch: string; private: boolean; created_at?: string }

const strings = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').map(item => item.slice(0, 80)).slice(0, 32) : [];

/** Builds a card from a verified certificate; requirements are optional and only refine the platform facet. */
export async function cardFrom(item: RepoItem, packageRoot: string, verified: VerifiedCertificate, certificateText: string, signal?: AbortSignal): Promise<Card> {
  const manifest = verified.manifest;
  const draft: Card = { repositoryId: item.id, ownerId: item.owner.id, fullName: item.full_name, packageRoot, stars: item.stargazers_count,
    defaultBranch: item.default_branch, verified, certificateText, meta: {
      id: verified.payload.scrollId, title: verified.card.title, summary: verified.card.summary, version: verified.payload.release,
      type: verified.card.type, categories: verified.card.categories, tags: verified.card.tags, platforms: [],
      difficulty: typeof manifest.difficulty === 'string' ? manifest.difficulty.slice(0, 40) : undefined,
      audience: verified.payload.audience, authorship: verified.payload.authorship, authors: strings(manifest.authors),
      license: verified.card.license, ownerLogin: item.owner.login, createdAt: item.created_at, issuedAt: verified.payload.issuedAt } };
  try {
    const requirements = JSON.parse(await certifiedText(draft, 'requirements.json', signal)) as Record<string, unknown>;
    draft.requirements = requirements;
    draft.meta.platforms = strings(requirements.operatingSystems);
  } catch (error) {
    if (signal?.aborted) throw error;
  }
  return draft;
}

/** One GitHub Search request; candidates are only candidates until their certificate verifies. */
export async function searchPage(query: string, page: number, signal?: AbortSignal) {
  const terms = query.trim().replace(/\s+/g, ' ').slice(0, 120);
  const q = encodeURIComponent(`topic:${site31.topic} is:public${terms ? ' ' + terms : ''}`).replace(/%20/g, '+');
  const result = await json<{ total_count: number; incomplete_results: boolean; items: RepoItem[] }>(
    `https://api.github.com/search/repositories?q=${q}&sort=stars&order=desc&per_page=${site31.pageSize}&page=${page}`, signal);
  return { ...result, items: result.items.filter(item => !item.private) };
}

export type CandidateFailure = { failed: string; fullName: string };

/**
 * Reads the certificate of a package at `ref` over raw HTTPS and verifies it;
 * failures stay isolated. With `certificateSha256`, other bytes are refused.
 */
export async function verifyAt(item: RepoItem, packageRoot: string, ref: string, trust: TrustSnapshot2, signal?: AbortSignal,
  certificateSha256?: string): Promise<Card | CandidateFailure> {
  try {
    const certificateText = await text(`https://raw.githubusercontent.com/${item.full_name}/${ref}/${certificatePath(packageRoot)}`, signal);
    if (certificateSha256 && await sha256(certificateText) !== certificateSha256) return { failed: 'changed', fullName: item.full_name };
    const verified = await verifyCertificate(certificateText, { id: item.id, ownerId: item.owner.id }, trust, packageRoot, 'display');
    if (verified.restrictions.length) return { failed: 'restricted', fullName: item.full_name };
    return await cardFrom(item, packageRoot, verified, certificateText, signal);
  } catch (error) {
    if (signal?.aborted) throw error;
    return { failed: error instanceof SiteFailure ? error.kind : 'invalid', fullName: item.full_name };
  }
}

/** Reads the root certificate of a Search candidate at the default branch. */
export const verifyCandidate = (item: RepoItem, trust: TrustSnapshot2, signal?: AbortSignal) => verifyAt(item, '.', 'HEAD', trust, signal);

/** Verifies candidates with bounded concurrency while keeping GitHub's order. */
export async function verifyAll(items: RepoItem[], trust: TrustSnapshot2, signal?: AbortSignal) {
  const results: (Card | CandidateFailure)[] = new Array(items.length);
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
  return cardFrom(repo, locator.packageRoot, verified, certificateText, signal);
}

/**
 * Pins the commit B that currently holds this exact certificate, then builds
 * the agent text. B is read by repository ID, and the repository name GitHub
 * reports for it must match the card, whichever source listed the card.
 */
export async function copyForAgent(card: Card, signal?: AbortSignal) {
  const head = await json<{ sha: string; html_url?: string }>(`https://api.github.com/repositories/${card.repositoryId}/commits/HEAD`, signal);
  if (!head.html_url?.toLowerCase().startsWith(`https://github.com/${card.fullName}/commit/`.toLowerCase())) {
    throw new SiteFailure('invalid', 'The repository was renamed or moved since this page was loaded; reload it');
  }
  const pinned = await text(`https://raw.githubusercontent.com/${card.fullName}/${head.sha}/${certificatePath(card.packageRoot)}`, signal);
  if (pinned !== card.certificateText) throw new SiteFailure('invalid', 'The certificate changed since this page was loaded; reload it');
  return agentInstructions({ title: card.verified.card.title, fullName: card.fullName, certificateCommit: head.sha,
    certificateSha256: await sha256(pinned), payload: card.verified.payload });
}

const certifiedUrl = (card: Card, path: string) =>
  `https://raw.githubusercontent.com/${card.fullName}/${card.verified.payload.revision}/${card.packageRoot === '.' ? '' : card.packageRoot + '/'}${path}`;

function inventoryItem(card: Card, path: string) {
  const item = card.verified.inventory.find(file => file.path === path);
  if (!item) throw new SiteFailure('not-found', `${path} is not in the certified package`);
  return item;
}

/** A text file of the certified revision A, accepted only if its bytes match the signed inventory. */
export async function certifiedText(card: Card, path: string, signal?: AbortSignal) {
  const item = inventoryItem(card, path);
  const body = await text(certifiedUrl(card, path), signal, item.size + 1);
  if (await sha256(body) !== item.sha256) throw new SiteFailure('invalid', `${path} differs from the certified revision`);
  return body;
}

/** A binary file (such as an image) of revision A as an object URL, after the same inventory check. */
export async function certifiedObjectUrl(card: Card, path: string, signal?: AbortSignal) {
  const item = inventoryItem(card, path);
  const bytes = new Uint8Array(await (await get(certifiedUrl(card, path), signal, '*/*')).arrayBuffer());
  if (bytes.length !== item.size || await sha256(bytes) !== item.sha256) throw new SiteFailure('invalid', `${path} differs from the certified revision`);
  return URL.createObjectURL(new Blob([bytes]));
}

/** README of the certified revision A, accepted only if it matches the signed inventory. */
export const certifiedReadme = (card: Card, signal?: AbortSignal) => certifiedText(card, 'README.md', signal);

/** Source links of the certified revision A on GitHub. */
export const sourceLinks = (card: Card) => {
  const tree = `https://github.com/${card.fullName}/tree/${card.verified.payload.revision}/${card.packageRoot === '.' ? '' : card.packageRoot}`;
  return { tree, blob: (path: string) => `https://github.com/${card.fullName}/blob/${card.verified.payload.revision}/${card.packageRoot === '.' ? '' : card.packageRoot + '/'}${path}`,
    commit: `https://github.com/${card.fullName}/commit/${card.verified.payload.revision}`,
    archive: `https://codeload.github.com/${card.fullName}/zip/${card.verified.payload.revision}` };
};

export interface Submission {
  fullName: string; repositoryId: number; ownerId: number; defaultBranch: string; revision: string; packageRoot: string;
  scroll?: { id: string; version: string; audience: string }; hasTopic: boolean; command: string; ghCommand: string; prSearchUrl: string;
  /** Set when the selected commit already holds the certificate of this release, so a request would change nothing. */
  certifiedHint?: string;
}

/** Resolves a public repository URL to canonical identity and the exact commit to certify. */
export async function resolveSubmission(url: string, packageRoot = '.', signal?: AbortSignal): Promise<Submission> {
  // A repository URL selects the default branch head; a commit or tree URL selects that exact commit.
  const match = /^https:\/\/github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9_.-]{1,100}?)(?:\.git)?(?:\/(?:commit|tree)\/([a-f0-9]{40}))?\/?$/.exec(url.trim());
  if (!match || /^\.{1,2}$/.test(match[2])) throw new SiteFailure('invalid', 'Enter a public GitHub repository URL such as https://github.com/owner/repository, or the URL of one of its commits');
  const repo = await json<RepoItem & { topics?: string[] }>(`https://api.github.com/repos/${match[1]}/${match[2]}`, signal);
  if (repo.private) throw new SiteFailure('invalid', 'Only public repositories can be certified');
  const head = await json<{ sha: string }>(`https://api.github.com/repos/${repo.full_name}/commits/${match[3] ?? encodeURIComponent(repo.default_branch)}`, signal);
  const prefix = packageRoot === '.' ? '' : packageRoot + '/';
  let scroll: Submission['scroll'];
  try {
    const manifest = JSON.parse(await text(`https://raw.githubusercontent.com/${repo.full_name}/${head.sha}/${prefix}scroll.json`, signal, 32 * 1024));
    scroll = { id: String(manifest.id), version: String(manifest.version), audience: String(manifest.audience ?? 'general') };
  } catch (error) {
    if (!(error instanceof SiteFailure && error.kind === 'not-found') && !(error instanceof SyntaxError)) throw error;
  }
  // After a certificate pull request is merged, the head holds that certificate. Requesting the
  // head again changes nothing until the package and its version change.
  let certifiedHint: string | undefined;
  if (scroll) {
    const held = await text(`https://raw.githubusercontent.com/${repo.full_name}/${head.sha}/${certificatePath(packageRoot)}`, signal)
      .then(parseCertificate).catch(() => undefined);
    if (held && held.payload.scrollId === scroll.id && held.payload.release === scroll.version) {
      certifiedHint = `${scroll.id} ${scroll.version} is already certified at revision ${held.payload.revision}. Change the package and bump the version in scroll.json before requesting again.`;
    }
  }
  const command = formatCommand({ fullName: repo.full_name, revision: head.sha, packageRoot, repositoryId: repo.id, ownerId: repo.owner.id });
  return { fullName: repo.full_name, repositoryId: repo.id, ownerId: repo.owner.id, defaultBranch: repo.default_branch, revision: head.sha, packageRoot,
    scroll, hasTopic: (repo.topics ?? []).includes(site31.topic), command, certifiedHint,
    ghCommand: `gh issue comment ${site31.intakeIssueUrl.split('/').pop()} --repo Patternity/engiscrolls --body '${command}'`,
    prSearchUrl: `https://github.com/${repo.full_name}/pulls?q=is%3Apr+head%3Aengiscroll%2Fcertify-${head.sha.slice(0, 12)}` };
}
