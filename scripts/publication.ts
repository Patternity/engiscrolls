import { appendFile, readFile, mkdir, writeFile, rename, rm } from 'node:fs/promises';
import { api, check, repo, shaPattern, type Account } from './github';
import { canSelfPublish, contribution, git, isAncestor, manifestPath, readEntry } from './policy';
import type { Entry, Scroll } from '../src/model';
import { makeCatalog, resolveScroll } from './build-catalog';
import { verifyCommit } from './verify-signatures';
import { classifyApproval, verifyAgentPolicyJob, verifyTrustedRun, type Approval, type Comment, type Review } from './approval';
import { agentGrant, agentGrantsAt, eligibleAgentPublication } from './agent-policy';
import { agentOnlyIndex, publicationValidation } from '../src/agent-catalog';

export type PublicationEvidence = { kind: Approval; link: string; actor: number; base: string; epoch: number; publishedAt: string };

/**
 * Pinned starting point of main's verified history. The bootstrap commit and
 * the two initial direct commits predate the protected pull request workflow
 * and are signed by the founding maintainer. Every later first-parent commit
 * must be a GitHub merge of an approved pull request.
 */
export interface PublicationTrust {
  bootstrap: string;
  initialDirectCommits: ReadonlySet<string>;
  founder: number;
  mergeSigner: number | 'github-merge';
}

export const publicationTrust: PublicationTrust = {
  bootstrap: '24ece30a0db05dd4fea28de8c9d44c369924520e',
  initialDirectCommits: new Set(['40e3025c68936fcd3387f46c7fa1e441c64cf402', '438aa137ab3ed22ef09d77588202a6bd0177821a']),
  founder: 49353940,
  mergeSigner: 'github-merge',
};

interface Pull {
  number: number;
  user: Account;
  base: { sha: string; ref: string; repo: { full_name: string } };
  head: { sha: string };
  merge_commit_sha: string | null;
  merged_at: string | null;
  merged_by?: Account;
}

async function validatePull(base: string, head: string, actor: number, sources = true) {
  const result = contribution(base, head, actor);
  for (const commit of result.commits) await verifyCommit(repo, commit, actor);
  const candidates: Awaited<ReturnType<typeof resolveScroll>>[] = [];
  if (sources) {
    for (const entry of result.entries) candidates.push(await resolveScroll(entry, actor));
  }
  return { ...result, candidates };
}

/** Trusted pull_request_target validation of the exact PR head. */
export async function validateEvent() {
  check(process.env.GITHUB_EVENT_PATH && process.env.GITHUB_EVENT_NAME === 'pull_request_target', 'A trusted pull_request_target event is required');
  const event: { pull_request: Pull } = JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const pull = event.pull_request;
  check(Number.isSafeInteger(pull.number) && pull.number > 0 && shaPattern.test(pull.head.sha) &&
    shaPattern.test(pull.base.sha) && git('rev-parse', 'HEAD').trim() === pull.base.sha, 'Invalid pull request event revisions');
  check(pull.base.ref === 'main' && pull.base.repo.full_name.toLowerCase() === 'patternity/engiscrolls', 'Unexpected target');
  git('fetch', '--no-tags', '--filter=blob:limit=17k', 'origin', `refs/pull/${pull.number}/head`);
  check(git('rev-parse', 'FETCH_HEAD').trim() === pull.head.sha, 'Pull request changed during validation');
  const validated = await validatePull(pull.base.sha, pull.head.sha, pull.user.id);
  const fresh = await api<Pull>(`${repo}/pulls/${pull.number}`);
  check(fresh.head.sha === pull.head.sha && fresh.base.sha === pull.base.sha, 'Pull request moved during validation');
  const [candidate] = validated.candidates;
  const eligible = validated.paths.length === 1 && validated.candidates.length === 1 &&
    eligibleAgentPublication(candidate, pull.user.id, agentGrantsAt(pull.base.sha));
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `agent_eligible=${eligible}\n`);
}

/**
 * Reconstructs the moderation decision for one merge commit on main: the
 * merged PR, the canonical pre-merge validation run on its exact head, an
 * unchanged merge tree, the PR's signed commits and the approval kind.
 */
export async function approval(merged: string, base: string, head: string, paths: string[]) {
  const pulls = await api<Pull[]>(`${repo}/commits/${merged}/pulls?per_page=100`);
  const pull = pulls.find(item => item.merge_commit_sha === merged && item.head.sha === head &&
    item.base.ref === 'main' && item.base.repo.full_name.toLowerCase() === 'patternity/engiscrolls' && item.merged_at);
  check(pull, 'Merge must correspond to a reviewed registry pull request');
  const [detail, reviews, comments] = await Promise.all([
    api<Pull>(`${repo}/pulls/${pull.number}`),
    api<Review[]>(`${repo}/pulls/${pull.number}/reviews?per_page=100`),
    api<Comment[]>(`${repo}/issues/${pull.number}/comments?per_page=100`),
  ]);
  check(detail.merged_by && detail.merged_at && reviews.length < 100 && comments.length < 100, 'Incomplete merge evidence');
  const run = await verifyTrustedRun(pull.number, head, detail.merged_at);
  check(isAncestor(base, head), 'Merged pull request head must contain the previous main revision');
  check(git('rev-parse', `${head}^{tree}`).trim() === git('rev-parse', `${merged}^{tree}`).trim(), 'Merged tree differs from validated head');
  const validated = await validatePull(base, head, pull.user.id, false);
  for (const path of paths) {
    check(validated.paths.includes(path), 'Merge introduced a manifest change outside the reviewed diff');
  }
  const agentPolicy = validated.paths.length === 1 && validated.entries.length === 1 &&
    Boolean(agentGrant(validated.entries[0], pull.user.id, agentGrantsAt(base))) &&
    await verifyAgentPolicyJob(run, pull.number, detail.merged_at);
  const kind = classifyApproval(pull.user.id, detail.merged_by.id, head, detail.merged_at, reviews, comments,
    { number: pull.number, base, merge: merged, paths, entries: validated.entries }, agentPolicy);
  if (kind === 'maintainer-self') {
    check(canSelfPublish(pull.user.id, paths), 'Self-publication is limited to the maintainer’s personal namespace and first-party registry entries');
  }
  return { kind, actor: pull.user.id, base, publishedAt: detail.merged_at, link: `https://github.com/Patternity/engiscrolls/pull/${pull.number}` };
}

/** Replays main's first-parent history and returns the evidence for each manifest path. */
export async function verifyMain(head: string, trust: PublicationTrust = publicationTrust) {
  check(shaPattern.test(head), 'Invalid publication SHA');
  check(isAncestor(trust.bootstrap, head), 'Publication head must descend from the pinned bootstrap commit');
  const history = git('rev-list', '--first-parent', '--parents', '--reverse', `${trust.bootstrap}..${head}`).trim();
  const evidence = new Map<string, PublicationEvidence>();
  const revisions = new Map<string, { entry: Entry; evidence: PublicationEvidence }>();
  const firstDates = new Map<string, string>();
  let epoch = 0;
  await verifyCommit(repo, trust.bootstrap, trust.founder);
  if (!history) return { evidence, revisions, firstDates };
  for (const row of history.split('\n')) {
    const [merged, base, second, ...other] = row.split(' ');
    check(!other.length, 'Octopus merges are forbidden');
    const paths = git('diff', '--name-only', '--no-renames', '-z', base, merged, '--', 'manifest/').split('\0').filter(Boolean);
    if (!second) {
      check(paths.length === 0 && trust.initialDirectCommits.has(merged), 'Direct changes after the initial bootstrap are forbidden');
      await verifyCommit(repo, merged, trust.founder);
      continue;
    }
    await verifyCommit(repo, merged, trust.mergeSigner);
    const link = { ...await approval(merged, base, second, paths), epoch: paths.length ? ++epoch : epoch };
    for (const path of paths) {
      evidence.set(path, link);
      if (git('ls-tree', merged, '--', path).trim()) {
        const entry = readEntry(merged, path);
        if (!firstDates.has(entry.id)) firstDates.set(entry.id, link.publishedAt);
        if (entry.schemaVersion === 2) revisions.set(entry.id + '@' + entry.source.revision, { entry, evidence: link });
      }
    }
  }
  return { evidence, revisions, firstDates };
}

/** Builds public/catalog.json and public/agent-only.json from the checked-out main revision. */
export async function writeCatalog() {
  const head = git('rev-parse', 'HEAD').trim();
  const files = git('ls-tree', '-r', '-z', '--name-only', head, '--', 'manifest/').split('\0')
    .filter(path => path && path !== 'manifest/.gitkeep');
  const entries = files.map(path => {
    check(manifestPath.test(path), 'Unexpected file in manifest tree');
    return readEntry(head, path);
  });
  const publishing = process.env.ENGISCROLLS_PUBLISH === 'true';
  const verified = publishing ? await verifyMain(head) : undefined;
  await rm('public/packages', { recursive: true, force: true });
  async function load(entry: Entry, proof?: PublicationEvidence): Promise<Scroll> {
    const { signerAccount, screeningFlags, ...scroll } = await resolveScroll(entry, undefined, true);
    if (proof?.kind === 'agent-policy') {
      check(eligibleAgentPublication({ ...scroll, signerAccount, screeningFlags }, proof.actor, agentGrantsAt(proof.base)),
        'Independent publication-time agent policy verification failed');
    }
    return { ...scroll, approval: proof?.link, approvalType: proof?.kind, epoch: proof?.epoch,
      firstPublishedAt: verified?.firstDates.get(entry.id), updatedAt: proof?.publishedAt,
      validation: publicationValidation(proof?.kind) };
  }
  const result = await makeCatalog(entries, async entry => {
    const proof = verified?.evidence.get(`manifest/${entry.id}.json`);
    check(!publishing || proof, 'Missing publication evidence for registry entry');
    return load(entry, proof);
  });
  const active = new Map(entries.map(entry => [entry.id, entry.source.revision]));
  const historical: Scroll[] = [];
  for (const { entry, evidence } of verified?.revisions.values() ?? []) {
    if (!active.has(entry.id) || active.get(entry.id) === entry.source.revision) continue;
    try {
      historical.push(await load(entry, evidence));
    } catch (error) {
      if (evidence.kind === 'agent-policy') throw error;
      console.warn(`Historical package unavailable: ${entry.id} @ ${entry.source.revision}`);
    }
  }
  result.history = historical.flatMap(scroll => scroll.package ? [{
    id: scroll.entry.id, revision: scroll.entry.source.revision, release: scroll.metadata.version,
    audience: scroll.metadata.audience ?? 'general', epoch: scroll.epoch, publishedAt: scroll.updatedAt,
    archive: scroll.package.archive, sha256: scroll.package.sha256, source: scroll.entry.source.repository,
  }] : []);
  await mkdir('public', { recursive: true });
  await writeFile('public/catalog.json.tmp', JSON.stringify(result) + '\n');
  await rename('public/catalog.json.tmp', 'public/catalog.json');
  await writeFile('public/agent-only.json', JSON.stringify(agentOnlyIndex(result, historical)) + '\n');
}
