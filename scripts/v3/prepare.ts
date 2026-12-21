import { randomBytes } from 'node:crypto';
import { api, check, type Repository } from '../github';
import { auth, firstPartyOwner, maintainers } from '../policy';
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

interface DecisionComment {
  id: number;
  issue_url: string;
  body: string;
  user: { id: number };
  created_at: string;
  updated_at: string;
}

export function manualDecisionText(input: ReviewedSource) {
  return `EngiScrolls v3 decision: ${input.repositoryId} ${input.ownerId} ${input.authorSignerId} ${input.revision} ${input.packageRoot} ${input.level}`;
}

export function checkManualDecision(input: ReviewedSource, comment: DecisionComment) {
  const match = /^https:\/\/github\.com\/Patternity\/engiscrolls\/issues\/([1-9][0-9]*)#issuecomment-([1-9][0-9]*)$/.exec(input.decision);
  check(match && comment.id === Number(match[2]) &&
    comment.issue_url === `https://api.github.com/repos/Patternity/engiscrolls/issues/${match[1]}` &&
    comment.created_at === comment.updated_at && maintainers.has(comment.user.id) &&
    comment.body === manualDecisionText(input), 'No exact authorized certification decision');
  check(input.level === 'human-reviewed' ? comment.user.id !== input.authorSignerId
    : comment.user.id === input.authorSignerId && (input.ownerId === input.authorSignerId || input.ownerId === firstPartyOwner), 'Certification level does not match reviewer independence');
}

/** Prepares a manual issuer's payload. Custody of the issuer key is a separate operation. */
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
  const decision = /^https:\/\/github\.com\/Patternity\/engiscrolls\/issues\/[1-9][0-9]*#issuecomment-([1-9][0-9]*)$/.exec(input.decision);
  check(decision, 'Certification decision must link to an EngiScrolls Issue comment');
  checkManualDecision(input, await api<DecisionComment>(`/repos/Patternity/engiscrolls/issues/comments/${decision[1]}`));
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
