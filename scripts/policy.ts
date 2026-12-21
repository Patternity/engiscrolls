import { execFileSync } from 'node:child_process';
import Ajv from 'ajv';
import schema from '../schemas/registry-entry.schema.json';
import Ajv2020 from 'ajv/dist/2020';
import packageSchema from '../schemas/registry/2/schema.json';
import { packagePath } from '../src/package-model';
import type { Entry, LegacyEntry, PackageEntry } from '../src/model';
import { check, shaPattern } from './github';

export const entrySchema = new Ajv().compile<LegacyEntry>(schema);
export const packageEntrySchema = new Ajv2020().compile<PackageEntry>(packageSchema);
export const manifestPath = /^manifest\/([1-9][0-9]*)\/([a-z0-9]+(?:-[a-z0-9]+)*)\.json$/;
export const maintainers = new Set([49353940]);

export interface Delegation { ownerId: number; repositoryId: number; contributorId: number }
export const delegations: readonly Delegation[] = [
  { ownerId: 249921293, repositoryId: 1496461643, contributorId: 49353940 },
  { ownerId: 249921293, repositoryId: 1505437416, contributorId: 49353940 },
];
export const firstPartyOwner = 249921293;

export function canSelfPublish(actor: number, paths: readonly string[]) {
  return maintainers.has(actor) && paths.every(path => {
    const owner = manifestPath.exec(path)?.[1];
    return owner === String(actor) || owner === String(firstPartyOwner);
  });
}

export function auth(ownerId: number, repositoryId: number, actor: number, grants = delegations) {
  return ownerId === actor || grants.some(grant =>
    grant.ownerId === ownerId && grant.repositoryId === repositoryId && grant.contributorId === actor);
}

export function parseEntry(path: string, raw: string): Entry {
  check(Buffer.byteLength(raw) <= 16_384, 'Registry entry exceeds size limit');
  const match = manifestPath.exec(path);
  check(match, 'Invalid registry entry path');
  const data: unknown = JSON.parse(raw);
  check(entrySchema(data) || packageEntrySchema(data), `Invalid registry entry schema in ${path}`);
  check(data.id === `${match[1]}/${match[2]}` && String(data.owner.githubId) === match[1], 'Registry namespace mismatch');
  if (data.schemaVersion === 1) {
    check(data.source.metadataPath.endsWith('.json') && data.source.contentPath.endsWith('.md'), 'Expected JSON and Markdown source paths');
  } else {
    check(data.source.packageRoot === '.' || packagePath(data.source.packageRoot), 'Invalid package root');
  }
  check(!data.source.repository.endsWith('/.') && !data.source.repository.endsWith('/..'), 'Invalid repository name');
  return data;
}

export function git(...args: string[]) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout: 30_000 });
}

/** True when `ancestor` is reachable from `descendant`; unknown objects throw. */
export function isAncestor(ancestor: string, descendant: string) {
  check(shaPattern.test(ancestor) && shaPattern.test(descendant), 'Invalid ancestry revisions');
  try {
    git('merge-base', '--is-ancestor', ancestor, descendant);
    return true;
  } catch (error) {
    if ((error as { status?: number }).status === 1) return false;
    throw error;
  }
}

export function readEntry(revision: string, path: string): Entry {
  check(shaPattern.test(revision) && manifestPath.test(path), 'Invalid manifest lookup');
  const [file] = git('ls-tree', revision, '--', path).split('\n');
  const match = /^100644 blob ([a-f0-9]{40})\t/.exec(file);
  check(match, 'Manifest entry must be a regular, non-executable file');
  check(Number(git('cat-file', '-s', match[1])) <= 16_384, 'Registry entry exceeds size limit');
  return parseEntry(path, git('cat-file', 'blob', match[1]));
}

export function contribution(base: string, head: string, actor: number) {
  check(shaPattern.test(base) && shaPattern.test(head), 'Invalid contribution revisions');
  const ancestor = git('merge-base', base, head).trim();
  const changes = git('diff', '--name-status', '-z', '--no-renames', ancestor, head).split('\0');
  changes.pop();
  check(changes.length > 0 && changes.length % 2 === 0 && changes.length <= 100, 'Invalid or oversized contribution diff');
  const paths = changes.filter((_, index) => index % 2 === 1);
  const registryOnly = paths.every(path => manifestPath.test(path));
  if (!registryOnly) {
    check(maintainers.has(actor) && paths.every(path => !path.startsWith('manifest/')), 'Infrastructure and registry changes require separate PRs');
  }
  const entries: Entry[] = [];
  if (registryOnly) {
    for (let index = 0; index < changes.length; index += 2) {
      const [status, path] = changes.slice(index, index + 2);
      if (status === 'D' && maintainers.has(actor)) {
        readEntry(ancestor, path);
        continue;
      }
      check(status === 'A' || status === 'M', 'Unsupported registry change: deletions and renames require a maintainer and files must be regular');
      const entry = readEntry(head, path);
      check(auth(entry.owner.githubId, entry.source.repositoryId, actor), 'Contributor lacks namespace or repository authorization');
      if (status === 'M') {
        const previous = readEntry(ancestor, path);
        check(previous.owner.githubId === entry.owner.githubId && previous.source.repositoryId === entry.source.repositoryId, 'Ownership and repository ID are immutable');
        check(previous.source.revision !== entry.source.revision, 'Updates require a new signed source revision');
      }
      entries.push(entry);
    }
  }
  const commits = git('rev-list', '--max-count=51', `${base}..${head}`).trim().split('\n');
  check(commits.length <= 50 && commits.every(sha => shaPattern.test(sha)), 'Pull request must introduce 1–50 commits');
  return { entries, commits, paths };
}
