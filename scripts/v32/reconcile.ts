import { api } from '../v31/http';
import { blobId } from '../github';
import { restrictions, sha256, trustAuthority, validRoot, type TrustSnapshot2 } from '../../src/v31/core';
import { verifyAt, type CandidateFailure, type Card, type RepoItem } from '../../src/v31/site';
import { catalogFormat, indexOrder, refreshAfter, type CatalogIndex, type IndexEntry, type LogEntry } from '../../src/v32/catalog-index';

/** What one GraphQL read reports about a repository and its certificate files. */
export interface RepositoryState {
  nodeId: string; repositoryId: number; ownerId?: number; ownerLogin: string; fullName: string; private: boolean; stars: number;
  createdAt: string; defaultBranch?: string; head?: string; topics: string[];
  /** Git blob ID of the certificate file at the default branch head, per package root. */
  certificates: Record<string, string | undefined>;
}
export interface RepositoryRequest { nodeId: string; roots: string[] }
export type ReadRepositories = (batch: RepositoryRequest[]) => Promise<(RepositoryState | undefined)[]>;

export const batchSize = 100;
const certificateFile = (root: string) => root === '.' ? 'ENGISCROLL.cert.json' : `${root}/ENGISCROLL.cert.json`;

/** One query for up to 100 repositories: aliased nodes, one certificate lookup per package root. */
export function repositoryQuery(batch: RepositoryRequest[]) {
  if (batch.length > batchSize) throw new Error('Too many repositories in one query');
  const variables: Record<string, string> = {};
  const selections = batch.map((item, index) => {
    variables[`r${index}`] = item.nodeId;
    const files = item.roots.map((root, file) => {
      if (!validRoot(root)) throw new Error('Invalid package root');
      return `r${index}c${file}: object(expression: ${JSON.stringify('HEAD:' + certificateFile(root))}) { ... on Blob { oid } }`;
    });
    return `r${index}: node(id: $r${index}) { ... on Repository { ...Facts ${files.join(' ')} } }`;
  });
  const query = `query(${batch.map((_, index) => `$r${index}: ID!`).join(', ')}) {\n${selections.join('\n')}\n}\n` +
    'fragment Facts on Repository { id databaseId nameWithOwner isPrivate stargazerCount createdAt ' +
    'owner { login ... on User { databaseId } ... on Organization { databaseId } } defaultBranchRef { name target { oid } } ' +
    'repositoryTopics(first: 20) { nodes { topic { name } } } }';
  return { query, variables };
}

interface RepositoryNode {
  id: string; databaseId: number; nameWithOwner: string; isPrivate: boolean; stargazerCount: number; createdAt: string;
  owner: { login: string; databaseId?: number }; defaultBranchRef: { name: string; target: { oid: string } } | null;
  repositoryTopics: { nodes: { topic: { name: string } }[] }; [alias: string]: unknown;
}

/** Maps a GraphQL response back to the requested repositories; a missing node means deleted, private or inaccessible. */
export function parseRepositories(batch: RepositoryRequest[], data: Record<string, RepositoryNode | null>): (RepositoryState | undefined)[] {
  return batch.map((item, index) => {
    const node = data[`r${index}`];
    if (!node || typeof node.databaseId !== 'number') return undefined;
    return { nodeId: node.id, repositoryId: node.databaseId, ownerId: node.owner.databaseId, ownerLogin: node.owner.login, fullName: node.nameWithOwner,
      private: node.isPrivate, stars: node.stargazerCount, createdAt: node.createdAt, defaultBranch: node.defaultBranchRef?.name,
      head: node.defaultBranchRef?.target.oid, topics: node.repositoryTopics.nodes.map(entry => entry.topic.name),
      certificates: Object.fromEntries(item.roots.map((root, file) => [root, (node[`r${index}c${file}`] as { oid?: string } | null)?.oid])) };
  });
}

/** GraphQL reader with a token; about 1 to 2 points per batch of 100. */
export const graphqlReader = (token: string): ReadRepositories => async batch => {
  const response = (await api('/graphql', { method: 'POST', token, body: repositoryQuery(batch) }))
    .json<{ data?: Record<string, RepositoryNode | null>; errors?: { type?: string; message: string; path?: (string | number)[] }[] }>();
  // An error tied to one repository (deleted, private, blocked) only leaves that node empty; any other error stops the run.
  const fatal = response.errors?.filter(error => error.type !== 'NOT_FOUND' && !error.path?.length) ?? [];
  if (!response.data || fatal.length) throw new Error(`GraphQL failed: ${fatal.map(error => error.message).join('; ') || 'no data'}`);
  return parseRepositories(batch, response.data);
};

export interface ReconcileReport {
  packages: number; listed: number; verified: number; reused: number;
  /** Reasons packages are not listed, with counts. `not-published` covers certificates not merged yet. */
  skipped: Record<string, number>;
  /** Valid listed certificates that the log does not contain. */
  unlogged: string[];
}

/**
 * Builds the catalog index from the issuance log and GitHub. The previous
 * index is only a cache: an entry is reused while its certificate blob and
 * the trust key set are unchanged, and restrictions are re-applied each run.
 */
export async function reconcile(options: {
  log: LogEntry[]; previous?: CatalogIndex; trust: TrustSnapshot2; read: ReadRepositories; now?: number;
  verify?: (item: RepoItem, packageRoot: string, ref: string, trust: TrustSnapshot2) => Promise<Card | CandidateFailure>;
}): Promise<{ catalog: CatalogIndex; report: ReconcileReport }> {
  const { log, trust, now = Date.now() } = options;
  const verify = options.verify ?? ((item, root, ref, snapshot) => verifyAt(item, root, ref, snapshot));
  const authority = await trustAuthority(trust);
  const cache = new Map(options.previous?.trustAuthority === authority ? options.previous.entries.map(entry => [`${entry.repositoryId}/${entry.packageRoot}`, entry]) : []);
  const logged = new Set(log.map(entry => entry.certificateId));
  // The newest logged certificate of each package decides which repository node and owner it belongs to.
  const packages = new Map<string, LogEntry>();
  for (const entry of [...log].sort((a, b) => Date.parse(a.issuedAt) - Date.parse(b.issuedAt))) packages.set(`${entry.repositoryId}/${entry.packageRoot}`, entry);
  const repositories = new Map<string, { nodeId: string; roots: Set<string> }>();
  for (const entry of packages.values()) {
    const repository = repositories.get(String(entry.repositoryId)) ?? { nodeId: entry.repositoryNodeId, roots: new Set<string>() };
    repository.roots.add(entry.packageRoot);
    repositories.set(String(entry.repositoryId), repository);
  }
  const requests = [...repositories.values()].map(item => ({ nodeId: item.nodeId, roots: [...item.roots].sort() }));
  const states = new Map<string, RepositoryState>();
  for (let start = 0; start < requests.length; start += batchSize) {
    const batch = requests.slice(start, start + batchSize);
    (await options.read(batch)).forEach((state, index) => { if (state) states.set(batch[index].nodeId, state); });
  }
  const report: ReconcileReport = { packages: packages.size, listed: 0, verified: 0, reused: 0, skipped: {}, unlogged: [] };
  const skip = (reason: string) => { report.skipped[reason] = (report.skipped[reason] ?? 0) + 1; };
  const entries: IndexEntry[] = [];
  for (const [key, latest] of packages) {
    const state = states.get(latest.repositoryNodeId);
    const root = latest.packageRoot;
    if (!state || state.private) { skip('unavailable'); continue; }
    if (state.repositoryId !== latest.repositoryId) { skip('identity-mismatch'); continue; }
    if (state.ownerId !== latest.ownerId) { skip('owner-changed'); continue; }
    if (!state.topics.includes('engiscroll')) { skip('no-topic'); continue; }
    const blob = state.certificates[root];
    if (!blob || !state.head || !state.defaultBranch) { skip('not-published'); continue; }
    const facts = { fullName: state.fullName, stars: state.stars, defaultBranch: state.defaultBranch };
    let entry: IndexEntry;
    const cached = cache.get(key);
    if (cached && cached.certificateBlob === blob) {
      if (restrictions(trust, { repositoryId: cached.repositoryId, packageRoot: root, revision: cached.revision, certificateId: cached.certificateId },
        'display', now).length) { skip('restricted'); continue; }
      entry = { ...cached, ...facts, meta: { ...cached.meta, ownerLogin: state.ownerLogin, createdAt: state.createdAt } };
      report.reused++;
    } else {
      const item: RepoItem = { id: state.repositoryId, full_name: state.fullName, owner: { id: state.ownerId!, login: state.ownerLogin },
        stargazers_count: state.stars, default_branch: state.defaultBranch, private: false, created_at: state.createdAt };
      const result = await verify(item, root, state.head, trust);
      if (!('verified' in result) && ['unavailable', 'rate-limited', 'offline'].includes(result.failed)) {
        // A transient read failure keeps the last verified entry until the next run instead of dropping it.
        if (cached && !restrictions(trust, { repositoryId: cached.repositoryId, packageRoot: root, revision: cached.revision,
          certificateId: cached.certificateId }, 'display', now).length) { entries.push(cached); skip('kept-after-read-failure'); continue; }
        skip('read-failure');
        continue;
      }
      if (!('verified' in result)) { skip(result.failed === 'not-found' ? 'not-published' : result.failed); continue; }
      const { meta, certificateText, verified } = result;
      entry = { repositoryId: state.repositoryId, ownerId: state.ownerId!, packageRoot: root, ...facts, certificateCommit: state.head,
        certificateSha256: await sha256(certificateText), certificateBlob: blobId(Buffer.from(certificateText)),
        certificateId: verified.payload.certificateId, revision: verified.payload.revision, meta };
      report.verified++;
    }
    if (!logged.has(entry.certificateId)) report.unlogged.push(entry.certificateId);
    entries.push(entry);
  }
  entries.sort(indexOrder);
  report.listed = entries.length;
  return { report, catalog: { format: catalogFormat, version: 1, generatedAt: new Date(now).toISOString(), trustSequence: trust.sequence,
    trustAuthority: authority, logEntries: log.length, entries } };
}

/** Publish when anything but the timestamp changed, or when the published index is getting old. */
export function shouldPublish(previous: CatalogIndex | undefined, next: CatalogIndex, now = Date.now()) {
  if (!previous) return true;
  const body = ({ generatedAt: _, ...rest }: CatalogIndex) => JSON.stringify(rest);
  return body(previous) !== body(next) || now - Date.parse(previous.generatedAt) > refreshAfter;
}
