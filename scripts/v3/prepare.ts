import { randomBytes } from 'node:crypto';
import { api, check, type Repository } from '../github';
import { auth } from '../policy';
import { readPackage, sha256, validatePackage } from '../validate-package';
import { verifyCommit } from '../verify-signatures';
import { certificateBytes, type Certificate } from './certificate';

interface ReviewedSource {
  repositoryId: number;
  ownerId: number;
  authorSignerId: number;
  revision: string;
  packageRoot: string;
  issuer: string;
  decision: string;
  level: 'maintainer-self-approval' | 'human-reviewed';
}

/** Prepares a manual issuer's payload. Review and custody of the issuer key are separate operations. */
export async function prepareReviewedCertificate(input: ReviewedSource) {
  check(Number.isSafeInteger(input.repositoryId) && input.repositoryId > 0, 'Invalid repository ID');
  const repo = await api<Repository>(`/repositories/${input.repositoryId}`);
  check(repo.id === input.repositoryId && repo.owner.id === input.ownerId && !repo.private &&
    /^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/.test(repo.full_name), 'Repository identity mismatch');
  check(auth(repo.owner.id, repo.id, input.authorSignerId), 'Author signer is not authorized by the current policy');
  const repository = `/repos/${repo.full_name}`;
  const { commit } = await verifyCommit(repository, input.revision, input.authorSignerId);
  const pkg = validatePackage(await readPackage(repository, commit.tree.sha, input.packageRoot));
  const audience = pkg.manifest.audience ?? 'general';
  check(audience === 'general', 'Manual prototype requires general audience');
  check(input.level === 'human-reviewed' || input.level === 'maintainer-self-approval', 'Manual decision level required');
  const payload: Certificate = {
    version: 1, policyVersion: 1, issuer: input.issuer, repositoryId: repo.id, ownerId: repo.owner.id,
    id: `${repo.owner.id}/${pkg.manifest.id}`, packageRoot: input.packageRoot, revision: commit.sha,
    release: pkg.manifest.version, manifestVersion: pkg.manifest.schemaVersion,
    inventorySha256: sha256(JSON.stringify(pkg.inventory) + '\n'), delivery: 'github-commit-tree',
    audience, authorship: pkg.manifest.authorship ?? 'human', level: input.level,
    issuedAt: new Date().toISOString(), certificateId: randomBytes(16).toString('hex'), decision: input.decision,
  };
  certificateBytes(payload);
  return payload;
}
