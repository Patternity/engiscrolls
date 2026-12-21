import { api, check, repo, type Account } from './github';
import { maintainers } from './policy';
import type { Entry } from '../src/model';

export interface Review { user: Account; state: string; commit_id: string; submitted_at: string }
export interface Comment { id: number; user: Account; body: string; created_at: string; updated_at: string }
export type Approval = 'independent' | 'maintainer-self' | 'agent-policy';

export interface MergedContribution {
  number: number;
  base: string;
  merge: string;
  paths: readonly string[];
  entries: readonly Entry[];
}

// PR #13 merged without approval. The later attestation is valid only for
// these exact Git objects and this signed personal package.
export const pr13Recovery = {
  number: 13,
  maintainer: 49353940,
  base: 'eb82d466f605a6a4283974ab5701ba4f01bb9d89',
  head: 'd0a1f6ae496dddb72cd68f7b5448f442313e37c6',
  merge: '24b84486df614536647df293bf83aafd1ddc8c79',
  path: 'manifest/49353940/linecore-led-games-scroll.json',
  registryId: '49353940/linecore-led-games-scroll',
  repositoryId: 1496556157,
  source: '633ba56c9729ba1b066ee823509d57f062f14acf',
  mergedAt: '2026-12-14T16:17:36Z',
  comment: 7711037175,
  approvedAt: '2026-12-14T19:20:33Z',
} as const;

export const pr13Attestation = `EngiScrolls post-merge recovery self-approval for PR #13: head ${pr13Recovery.head}; merge ${pr13Recovery.merge}; source ${pr13Recovery.source}. I approve publication now after rechecking the signed personal package and the canonical validation run. This approval was given after merge.`;

function matchesPr13Recovery(actor: number, head: string, mergedAt: string, comments: Comment[],
  contribution?: MergedContribution) {
  const expected = pr13Recovery;
  if (!contribution || contribution.number !== expected.number || contribution.base !== expected.base ||
    contribution.merge !== expected.merge || head !== expected.head || mergedAt !== expected.mergedAt ||
    actor !== expected.maintainer || contribution.paths.length !== 1 || contribution.paths[0] !== expected.path ||
    contribution.entries.length !== 1) return false;

  const [entry] = contribution.entries;
  return entry.schemaVersion === 2 && entry.id === expected.registryId && entry.owner.githubId === actor &&
    entry.source.repositoryId === expected.repositoryId && entry.source.revision === expected.source &&
    entry.source.packageRoot === '.' && comments.some(comment =>
      comment.id === expected.comment && comment.user.id === actor &&
      comment.created_at === expected.approvedAt && comment.created_at > mergedAt &&
      comment.updated_at === comment.created_at && comment.body === pr13Attestation);
}

export function classifyApproval(actor: number, merger: number, head: string, mergedAt: string,
  reviews: Review[], comments: Comment[], contribution?: MergedContribution, agentPolicy = false): Approval {
  const decisions = new Map<number, Review>();
  for (const review of [...reviews].sort((a, b) => a.submitted_at.localeCompare(b.submitted_at))) {
    if (review.submitted_at <= mergedAt && ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(review.state)) {
      decisions.set(review.user.id, review);
    }
  }
  if ([...decisions.values()].some(review => review.state === 'APPROVED' && review.commit_id === head &&
    review.user.id !== actor && maintainers.has(review.user.id))) return 'independent';
  if (agentPolicy && maintainers.has(merger) && ![...decisions.values()].some(review =>
    review.state === 'CHANGES_REQUESTED' && maintainers.has(review.user.id))) return 'agent-policy';
  check(maintainers.has(actor) && actor === merger && (comments.some(comment =>
    comment.user.id === actor && comment.created_at === comment.updated_at && comment.created_at <= mergedAt &&
    comment.body.trim() === `EngiScrolls maintainer self-approval: ${head}`) ||
    matchesPr13Recovery(actor, head, mergedAt, comments, contribution)),
  'No independent approval or exact-head maintainer self-approval');
  return 'maintainer-self';
}

interface Run { id: number; workflow_id: number; head_sha: string; event: string; conclusion: string; created_at: string;
  pull_requests: { number: number }[] }
interface Job { name: string; conclusion: string; completed_at: string | null }

// History replay checks one run per merged PR. The canonical workflow ID does
// not change during a build, so read it once.
let canonicalWorkflow: Promise<number> | undefined;

function validationWorkflow() {
  canonicalWorkflow ??= api<{ id: number }>(`${repo}/actions/workflows/validate.yml`).then(workflow => {
    check(Number.isSafeInteger(workflow.id) && workflow.id > 0, 'Invalid canonical validation workflow');
    return workflow.id;
  });
  canonicalWorkflow.catch(() => { canonicalWorkflow = undefined; });
  return canonicalWorkflow;
}

async function jobsFor(run: number) {
  const result = await api<{ jobs: Job[] }>(`${repo}/actions/runs/${run}/jobs?per_page=100`);
  check(Array.isArray(result.jobs) && result.jobs.length < 100, 'Incomplete validation job list');
  return result.jobs;
}

export async function verifyTrustedRun(number: number, head: string, mergedAt: string) {
  const statuses = await api<{ context: string; state: string; target_url: string; creator: { login: string } }[]>(
    `${repo}/commits/${head}/statuses?per_page=100`);
  const result = statuses.find(status => status.context === 'engiscrolls/trusted-validation');
  check(result?.state === 'success' && result.creator.login === 'github-actions[bot]', 'Missing trusted validation status');
  const match = /^https:\/\/github\.com\/Patternity\/engiscrolls\/actions\/runs\/([1-9][0-9]*)$/.exec(result.target_url);
  check(match, 'Untrusted validation run URL');
  const [workflow, run] = await Promise.all([
    validationWorkflow(),
    api<Run>(`${repo}/actions/runs/${match[1]}`),
  ]);
  // GitHub removes some run-to-PR associations after merge. The Phase 1
  // workflow predates PR-numbered jobs, so preserve its observed binding.
  const legacyBootstrapRun = number === 2 && head === '252e055af5ee648d3c75d38f8ab75614f0e1a063' &&
    run.id === 49313904293;
  check(run.id === Number(match[1]) && run.workflow_id === workflow && run.event === 'pull_request_target' && run.head_sha === head &&
    run.conclusion === 'success' && run.created_at <= mergedAt &&
    (legacyBootstrapRun || run.pull_requests.some(pull => pull.number === number) || await verifyRunPr(run.id, number)),
  'GitHub run does not match the canonical validator, PR and head');
  return run.id;
}

async function verifyRunPr(id: number, number: number) {
  // Cross-repository event runs can omit pull_requests. The trusted job binds
  // its numeric PR in its job name and validates the fetched event head.
  return (await jobsFor(id)).some(job => job.name === `Review PR ${number}` && job.conclusion === 'success');
}

export async function verifyAgentPolicyJob(run: number, number: number, mergedAt: string) {
  return (await jobsFor(run)).some(job => job.name === `Agent policy PR ${number}` &&
    job.conclusion === 'success' && Boolean(job.completed_at) && job.completed_at! <= mergedAt);
}
