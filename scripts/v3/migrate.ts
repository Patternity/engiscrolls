import { randomBytes } from 'node:crypto';
import { verifyMain } from '../publication';
import { resolveScroll } from '../build-catalog';
import { check } from '../github';
import { git, manifestPath } from '../policy';
import { certificateBytes, type Certificate } from './certificate';
import { loadCertifiedFiles, resolvePublicRepository } from './source';
import { sha256, validatePackage } from '../validate-package';

/** `issues` maps each repository ID to the number of its certification Issue. */
export async function prepareMigration(head: string, issuer: string, issues: Record<string, number> = {}) {
  const historical = await verifyMain(head);
  // Like the legacy catalog, migrate history only for entries still registered at the verified head.
  const active = new Set(git('ls-tree', '-r', '-z', '--name-only', head, '--', 'manifest/').split('\0')
    .map(path => manifestPath.exec(path)).flatMap(match => match ? [`${match[1]}/${match[2]}`] : []));
  const items: Certificate[] = [];
  for (const { entry, evidence } of historical.revisions.values()) {
    if (entry.schemaVersion !== 2 || !active.has(entry.id)) continue;
    const source = entry.source;
    const repo = await resolvePublicRepository(source.repositoryId);
    check(repo.owner.id === entry.owner.githubId, 'Migration source ownership changed');
    const verified = await resolveScroll(entry);
    check(verified.metadata.audience !== 'agent-only' && evidence.kind !== 'agent-policy',
      'Agent Only legacy migration needs an independently reviewed delegation');
    check(verified.metadata.specVersion !== '1.0.0', 'Unsupported legacy package manifest');
    const payload: Certificate = {
      version: 1, issuer, repositoryId: repo.id, ownerId: repo.owner.id, id: entry.id,
      revision: source.revision, packageRoot: source.packageRoot, release: verified.metadata.version,
      manifestVersion: verified.metadata.specVersion, audience: 'general',
      authorship: verified.metadata.authorship ?? 'human', delivery: 'github-commit-tree',
      inventorySha256: '', level: evidence.kind === 'independent' ? 'human-reviewed' : 'maintainer-self-approval',
      policyVersion: 1, issuedAt: new Date().toISOString(), certificateId: randomBytes(16).toString('hex'),
      originalPublicationAt: new Date(evidence.publishedAt).toISOString(), decision: evidence.link,
      ...(issues[String(repo.id)] ? { certificationIssue: issues[String(repo.id)] } : {}),
    };
    const pkg = validatePackage(await loadCertifiedFiles(repo, payload), entry.id.split('/')[1]);
    payload.inventorySha256 = sha256(JSON.stringify(pkg.inventory) + '\n');
    certificateBytes(payload);
    items.push(payload);
  }
  return items;
}
