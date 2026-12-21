import { randomBytes } from 'node:crypto';
import { api, check, type Repository } from '../github';
import { auth, firstPartyOwner, maintainers } from '../policy';
import { readPackage, sha256, validatePackage } from '../validate-package';
import { verifyCommit } from '../verify-signatures';
import { certificateBytes, type Certificate, type TrustSnapshot } from './certificate';
import { verifyGrant } from './delegation';
import { checkAuthorship } from '../agent-policy';
import { screenPackage } from '../validate-scroll';
import { certificationTitle } from './certifier';

const issues = '/repos/Patternity/engiscrolls/issues';

/** Every decision for a repository lives in its one open certification Issue. */
async function certificationIssue(number: number, repositoryId: number) {
  const issue = await api<{ number: number; title: string; state: string; pull_request?: unknown }>(`${issues}/${number}`);
  check(issue.number === number && !issue.pull_request && issue.state === 'open' && issue.title === certificationTitle(repositoryId),
    `Decision must be recorded in the open Issue titled "${certificationTitle(repositoryId)}"`);
  return number;
}

interface ReviewedSource {
  repositoryId: number;
  ownerId: number;
  authorSignerId: number;
  revision: string;
  packageRoot: string;
  issuer: string;
  decision: string;
  level: 'maintainer-self-approval' | 'human-reviewed';
  delegation?: string;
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
export async function prepareReviewedCertificate(input: ReviewedSource, trust?: TrustSnapshot) {
  check(Number.isSafeInteger(input.repositoryId) && input.repositoryId > 0, 'Invalid repository ID');
  const repo = await api<Repository>(`/repositories/${input.repositoryId}`);
  check(repo.id === input.repositoryId && repo.owner.id === input.ownerId && !repo.private &&
    /^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/.test(repo.full_name), 'Repository identity mismatch');
  const issuedAt = new Date().toISOString();
  const delegation = input.delegation && trust ? await verifyGrant(input.delegation, trust, issuedAt) : undefined;
  const scoped = delegation?.ownerId === repo.owner.id && delegation.repositoryId === repo.id &&
    delegation.contributorId === input.authorSignerId;
  check(auth(repo.owner.id, repo.id, input.authorSignerId) || scoped, 'Author signer is not authorized by the current policy');
  const repository = `/repos/${repo.full_name}`;
  const { commit } = await verifyCommit(repository, input.revision, input.authorSignerId);
  const pkg = validatePackage(await readPackage(repository, commit.tree.sha, input.packageRoot, true));
  checkAuthorship(repo.full_name, pkg.manifest);
  const audience = pkg.manifest.audience ?? 'general';
  if (audience === 'agent-only') check(scoped && delegation.scrollId === `${repo.owner.id}/${pkg.manifest.id}` &&
    delegation.authorship === pkg.manifest.authorship && input.level === 'human-reviewed', 'Agent Only manual review requires matching delegated authority and independent approval');
  else check(auth(repo.owner.id, repo.id, input.authorSignerId), 'General publication requires ordinary author authorization');
  check(input.level === 'human-reviewed' || input.level === 'maintainer-self-approval', 'Manual decision level required');
  const decision = /^https:\/\/github\.com\/Patternity\/engiscrolls\/issues\/[1-9][0-9]*#issuecomment-([1-9][0-9]*)$/.exec(input.decision);
  check(decision, 'Certification decision must link to an EngiScrolls Issue comment');
  checkManualDecision(input, await api<DecisionComment>(`${issues}/comments/${decision[1]}`));
  const issueNumber = await certificationIssue(Number(/\/issues\/([1-9][0-9]*)#/.exec(input.decision)![1]), repo.id);
  const payload: Certificate = {
    version: 1, policyVersion: 1, issuer: input.issuer, repositoryId: repo.id, ownerId: repo.owner.id,
    id: `${repo.owner.id}/${pkg.manifest.id}`, packageRoot: input.packageRoot, revision: commit.sha,
    release: pkg.manifest.version, manifestVersion: pkg.manifest.schemaVersion,
    inventorySha256: sha256(JSON.stringify(pkg.inventory) + '\n'), delivery: 'github-commit-tree',
    audience, authorship: pkg.manifest.authorship ?? 'human', level: input.level,
    issuedAt, certificateId: randomBytes(16).toString('hex'), decision: input.decision, certificationIssue: issueNumber,
    ...(audience === 'agent-only' ? { contributorId: input.authorSignerId, delegation: input.delegation } : {}),
  };
  certificateBytes(payload);
  return payload;
}

interface AutomatedRequest {
  issue: number;
  comment: number;
  revision: string;
  packageRoot: string;
  issuer: string;
  delegation: string;
}

export async function prepareAutomatedCertificate(input: AutomatedRequest, trust: TrustSnapshot) {
  check([input.issue, input.comment].every(value => Number.isSafeInteger(value) && value > 0), 'Invalid certification request reference');
  const issuedAt = new Date().toISOString();
  const grant = await verifyGrant(input.delegation, trust, issuedAt);
  await certificationIssue(input.issue, grant.repositoryId);
  const comment = await api<DecisionComment>(`${issues}/comments/${input.comment}`);
  const request = `EngiScrolls v3 automated request: ${grant.repositoryId} ${input.revision} ${input.packageRoot} ${grant.id}`;
  check(comment.id === input.comment && comment.issue_url === `https://api.github.com${issues}/${input.issue}` &&
    comment.user.id === grant.contributorId && comment.created_at === comment.updated_at && comment.body === request,
  'Comment is outside the authorized Agent Only request');
  const repo = await api<Repository>(`/repositories/${grant.repositoryId}`);
  check(repo.id === grant.repositoryId && repo.owner.id === grant.ownerId && !repo.private &&
    /^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/.test(repo.full_name), 'Repository identity mismatch');
  const repository = `/repos/${repo.full_name}`;
  const { commit } = await verifyCommit(repository, input.revision, grant.contributorId);
  const pkg = validatePackage(await readPackage(repository, commit.tree.sha, input.packageRoot, true));
  checkAuthorship(repo.full_name, pkg.manifest);
  check(pkg.manifest.schemaVersion === '2.1.0' && pkg.manifest.audience === 'agent-only' &&
    pkg.manifest.authorship === grant.authorship && `${repo.owner.id}/${pkg.manifest.id}` === grant.scrollId,
  'Source publication does not match the authorized Agent Only grant');
  check(!screenPackage(pkg.files).length, 'Agent Only source requires manual screening');
  const payload: Certificate = {
    version: 1, issuer: input.issuer, repositoryId: repo.id, ownerId: repo.owner.id,
    id: grant.scrollId, revision: commit.sha, packageRoot: input.packageRoot,
    release: pkg.manifest.version, manifestVersion: pkg.manifest.schemaVersion,
    inventorySha256: sha256(JSON.stringify(pkg.inventory) + '\n'), delivery: 'github-commit-tree',
    audience: 'agent-only', authorship: grant.authorship, level: 'automated-validation', policyVersion: 1,
    issuedAt, certificateId: randomBytes(16).toString('hex'),
    decision: `https://github.com/Patternity/engiscrolls/issues/${input.issue}#issuecomment-${input.comment}`,
    certificationIssue: input.issue, contributorId: grant.contributorId, delegation: input.delegation,
  };
  certificateBytes(payload);
  return payload;
}

const stable = (payload: Certificate) => JSON.stringify(Object.entries(payload)
  .filter(([key]) => key !== 'issuedAt' && key !== 'certificateId').sort(([a], [b]) => a < b ? -1 : 1));

/**
 * The signer never trusts a prepared file: it repeats the preparation checks
 * against GitHub and signs only if every certified field is reproduced.
 */
export async function verifyPrepared(payload: Certificate, trust?: TrustSnapshot, now = Date.now()) {
  certificateBytes(payload);
  const age = now - Date.parse(payload.issuedAt);
  check(age >= 0 && age <= 86400_000, 'Prepared payload must be signed within one day of preparation');
  const reference = /^https:\/\/github\.com\/Patternity\/engiscrolls\/issues\/([1-9][0-9]*)#issuecomment-([1-9][0-9]*)$/.exec(payload.decision);
  check(reference, 'Only Issue-bound decisions can be signed here; use the migration signer for legacy evidence');
  let fresh: Certificate;
  if (payload.level === 'automated-validation') {
    check(trust && payload.delegation, 'Automated payloads require fresh trust and a delegation');
    fresh = await prepareAutomatedCertificate({ issue: Number(reference[1]), comment: Number(reference[2]), revision: payload.revision,
      packageRoot: payload.packageRoot, issuer: payload.issuer, delegation: payload.delegation }, trust);
  } else {
    const comment = await api<DecisionComment>(`${issues}/comments/${reference[2]}`);
    const fields = /^EngiScrolls v3 decision: ([1-9][0-9]*) ([1-9][0-9]*) ([1-9][0-9]*) ([a-f0-9]{40}) (\S+) ([a-z-]+)$/.exec(comment.body);
    check(fields, 'Decision comment is not an EngiScrolls v3 decision');
    fresh = await prepareReviewedCertificate({ repositoryId: Number(fields[1]), ownerId: Number(fields[2]),
      authorSignerId: Number(fields[3]), revision: fields[4], packageRoot: fields[5], level: fields[6] as ReviewedSource['level'],
      issuer: payload.issuer, decision: payload.decision, delegation: payload.delegation }, trust);
  }
  check(stable(fresh) === stable(payload), 'Prepared payload differs from the verified source and decision');
  return payload;
}

/** Legacy migration payloads are re-derived from the protected main history before signing. */
export function sameMigration(prepared: Certificate, fresh: Certificate) {
  return stable(prepared) === stable(fresh);
}
