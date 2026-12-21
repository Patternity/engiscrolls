import { api, check } from '../github';
import { maintainers } from '../policy';
import { verifyCertificate, type Certificate, type TrustSnapshot } from './certificate';
import { prepareReviewedCertificate } from './prepare';
import { announceIssuance, canonicalIssue, certificationTitle, githubReader, issuanceRecords } from './certifier';

const issues = '/repos/Patternity/engiscrolls/issues';
const decisionText = /^EngiScrolls v3 decision: ([1-9][0-9]*) ([1-9][0-9]*) ([1-9][0-9]*) ([a-f0-9]{40}) (\S+) (maintainer-self-approval|human-reviewed)$/;
const requestTitle = /^Certification request: https:\/\/github\.com\/([A-Za-z0-9-]+\/[A-Za-z0-9_.-]+?)\/?$/;
const failure = 'EngiScrolls v3 certification failed: ';
interface Comment { id: number; user: { id: number }; body: string; created_at: string; updated_at: string }
interface Issue { number: number; title: string; user: { id: number }; state: string; pull_request?: unknown }

async function list<T>(read: ReturnType<typeof githubReader>, path: string) {
  const items: T[] = [];
  for (let page = 1; page <= 100; page++) {
    const { body, link } = await read(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    check(Array.isArray(body), 'Invalid GitHub list');
    items.push(...body as T[]);
    if (!/<[^>]+>;\s*rel="next"/.test(link ?? '')) return items;
  }
  throw new Error('GitHub list exceeds the page limit');
}

/**
 * Unattended certification run of the certification account. It opens a
 * canonical Issue for each request and certifies every maintainer decision
 * that has no issuance yet. The decision is the only human step; preparation
 * re-verifies the source signature, package and decision before signing.
 */
export async function certifyPending(options: {
  trust: TrustSnapshot; token: string; issuer: string; sign: (payload: Certificate) => Promise<string> | string;
}) {
  const { trust, token } = options;
  const account = trust.certifierAccountId!;
  check(Number.isSafeInteger(account) && account > 0, 'No certification account in the trust snapshot');
  const post = async (path: string, body: unknown) => {
    const response = await fetch('https://api.github.com' + path, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20_000),
      headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    check(response.ok, `GitHub returned HTTP ${response.status} for ${path}`);
    return response.json() as Promise<{ number?: number }>;
  };
  const summary = { opened: [] as number[], certified: [] as string[], failed: [] as string[] };
  const read = githubReader(token);
  const open = await list<Issue>(read, `${issues}?state=open`);
  for (const request of open.filter(issue => !issue.pull_request && issue.user?.id !== account && requestTitle.test(issue.title))) {
    try {
      const repo = await api<{ id: number; private: boolean }>(`/repos/${requestTitle.exec(request.title)![1]}`);
      check(!repo.private, 'Repository must be public');
      try { await canonicalIssue(githubReader(token), account, repo.id); continue; }
      catch (error) { if (!/No certification Issue/.test((error as Error).message)) throw error; }
      const created = await post(issues, { title: certificationTitle(repo.id),
        body: `Canonical EngiScrolls 3.0 certification Issue for repository ID ${repo.id}, requested in #${request.number}. Maintainer decisions and issuance records for this repository are comments here.` });
      await post(`${issues}/${request.number}/comments`, { body: `Canonical certification Issue: #${created.number}` });
      summary.opened.push(created.number!);
    } catch (error) {
      summary.failed.push(`request #${request.number}: ${(error as Error).message}`);
    }
  }
  const canonical = open.filter(issue => !issue.pull_request && issue.user?.id === account && /^EngiScrolls certification: [1-9][0-9]*$/.test(issue.title));
  for (const issue of canonical) {
    const repositoryId = Number(issue.title.split(': ')[1]);
    const comments = await list<Comment>(read, `${issues}/${issue.number}/comments`);
    const done = new Set<string>();
    for (const record of await issuanceRecords(read, account, issue.number)) {
      if (record.envelope) done.add((JSON.parse(Buffer.from(JSON.parse(record.envelope).message, 'base64').toString('utf8').split('\n')[1]) as Certificate).decision);
    }
    // A reported failure is retried on later runs (it may be transient) but reported only once.
    const reported = new Set(comments.filter(comment => comment.user?.id === account && comment.body?.startsWith(failure))
      .map(comment => comment.body.slice(failure.length).split('\n')[0]));
    for (const comment of comments) {
      const fields = decisionText.exec(comment.body ?? '');
      const decision = `https://github.com/Patternity/engiscrolls/issues/${issue.number}#issuecomment-${comment.id}`;
      if (!fields || !maintainers.has(comment.user?.id) || comment.created_at !== comment.updated_at ||
        Number(fields[1]) !== repositoryId || done.has(decision)) continue;
      try {
        const payload = await prepareReviewedCertificate({ repositoryId, ownerId: Number(fields[2]), authorSignerId: Number(fields[3]),
          revision: fields[4], packageRoot: fields[5], level: fields[6] as 'human-reviewed', issuer: options.issuer, decision }, trust);
        const envelope = await options.sign(payload);
        await verifyCertificate(envelope, { id: payload.repositoryId, ownerId: payload.ownerId }, trust);
        await announceIssuance(payload, account, token, envelope);
        summary.certified.push(`${payload.id}@${payload.revision}`);
      } catch (error) {
        const reason = (error as Error).message.slice(0, 500);
        if (!reported.has(decision)) await post(`${issues}/${issue.number}/comments`, { body: `${failure}${decision}\n\n${reason}` }).catch(() => undefined);
        summary.failed.push(`${decision}: ${reason}`);
      }
    }
  }
  return summary;
}
