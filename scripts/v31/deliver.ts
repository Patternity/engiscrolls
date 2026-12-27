import { createSign } from 'node:crypto';
import { api, HttpFailure } from './http';
import {
  businessKey, certificatePath, deliveryBranch, encodeEnvelope, payloadBytes, restrictions, toBase64, verifyCertificate,
  type CertificatePayload, type CertificationRequest, type TrustSnapshot2,
} from '../../src/v31/core';

export interface AppCredentials { appId: number; privateKey: string }
export type Delivery =
  | { state: 'delivered' | 'exists'; pullRequest: string; number: number; branch: string }
  | { state: 'published'; pullRequest: string; number: number; branch: string }
  | { state: 'certified'; message: string }
  | { state: 'closed'; pullRequest: string; number: number; branch: string }
  | { state: 'denied' | 'app-missing' | 'conflict'; message: string };

/** Signs the decided payload and checks the result through the public verification path. */
export async function issueCertificate(outcome: { payload: CertificatePayload; manifest: Uint8Array; inventory: Uint8Array },
  sign: (bytes: Uint8Array) => Promise<string>, trust: TrustSnapshot2) {
  const envelope = encodeEnvelope(outcome.payload, await sign(payloadBytes(outcome.payload)), outcome.manifest, outcome.inventory);
  const verified = await verifyCertificate(envelope, { id: outcome.payload.repositoryId, ownerId: outcome.payload.ownerId }, trust,
    outcome.payload.packageRoot, 'issuance');
  if (verified.restrictions.length) throw new Error('Issued certificate is restricted');
  return envelope;
}

function appJwt(app: AppCredentials, now = Math.floor(Date.now() / 1000)) {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const body = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({ iat: now - 60, exp: now + 540, iss: String(app.appId) })}`;
  return `${body}.${createSign('RSA-SHA256').update(body).sign(app.privateKey).toString('base64url')}`;
}

/** A short-lived installation token limited to one repository and the three delivery permissions. */
export async function repositoryToken(app: AppCredentials, fullName: string, repositoryId: number, ownerId: number,
  permissions: Record<string, 'read' | 'write'> = { contents: 'write', pull_requests: 'write', metadata: 'read' }) {
  const jwt = appJwt(app);
  let installation: { id: number; app_id: number; account: { id: number } };
  try {
    installation = (await api(`/repos/${fullName}/installation`, { token: jwt })).json();
  } catch (error) {
    if (error instanceof HttpFailure && error.kind === 'not-found') return undefined;
    throw error;
  }
  if (installation.app_id !== app.appId || installation.account.id !== ownerId) throw new Error('Installation belongs to another app or account');
  const grant = (await api(`/app/installations/${installation.id}/access_tokens`, { method: 'POST', token: jwt,
    body: { repository_ids: [repositoryId], permissions } }))
    .json<{ token: string; repositories?: { id: number }[]; permissions: Record<string, string> }>();
  if (grant.repositories?.length !== 1 || grant.repositories[0].id !== repositoryId ||
    Object.keys(grant.permissions).sort().join() !== Object.keys(permissions).sort().join()) throw new Error('Installation token scope differs from the request');
  return grant.token;
}

const prBody = (payload: CertificatePayload, fullName: string) => [
  `This pull request adds the EngiScrolls certificate for **${payload.scrollId} ${payload.release}** (${payload.audience}).`,
  '',
  `- Certified author revision: \`${payload.revision}\``,
  `- Package root: \`${payload.packageRoot}\``,
  `- Inventory SHA-256: \`${payload.inventorySha256}\``,
  `- Source authorization: ${payload.signerId ? 'the revision is signed with an OpenPGP key registered on the requester\'s GitHub account' : 'an authorized request named this exact revision on the default branch; no author signature is recorded'}`,
  `- Level: **Automated Validation** (policy ${payload.policy})${payload.warnings.length ? `; screening notes: ${payload.warnings.join(', ')}` : ''}`,
  '',
  'Automated Validation confirms the source revision, required files, schemas, limits and policy. It does not establish correctness, safety or authorship, and no EngiScrolls maintainer reviewed it.',
  '',
  `The certificate becomes discoverable after you merge this pull request into the default branch of ${fullName} and the repository has the \`engiscroll\` topic. Merging follows your repository's own rules. Clients always fetch the files of the certified revision, not of this branch.`,
].join('\n');

/**
 * Writes the certificate as one file on a deterministic branch and opens one
 * pull request. Restrictions are re-read before the first write: that write is
 * the point of issuance, after which a revocation is required to withdraw it.
 */
/** Repository role of the requester, read with a metadata-only installation token. Owner or admin only. */
export async function requesterIsAdmin(token: string, fullName: string, ownerId: number, requester: { id: number; login: string }) {
  if (requester.id === ownerId) return true;
  const found = await api(`/repos/${fullName}/collaborators/${requester.login}/permission`, { token })
    .then(response => response.json<{ permission: string; user: { id: number } }>(), error => {
      if (error instanceof HttpFailure && ['not-found', 'forbidden'].includes(error.kind)) return undefined;
      throw error;
    });
  return found?.user?.id === requester.id && found.permission === 'admin';
}

export async function deliver(input: {
  request: CertificationRequest; envelope: string; payload: CertificatePayload; app: AppCredentials; fullName: string;
  freshTrust: () => Promise<TrustSnapshot2>; requestId: string; requester?: { id: number; login: string };
  /** Records the issuance (3.2 issuance log) after every check and before the author's repository is written; a failure stops delivery. */
  recordIssuance?: (repository: { nodeId: string }) => Promise<unknown>;
}): Promise<Delivery> {
  const { payload, request, fullName } = input;
  const token = await repositoryToken(input.app, fullName, payload.repositoryId, payload.ownerId);
  if (!token) return { state: 'app-missing', message: 'The EngiScrolls GitHub App is not installed for this repository.' };
  // Authority is checked again with the delivery token, immediately before the first write.
  if (input.requester && !await requesterIsAdmin(token, fullName, payload.ownerId, input.requester)) {
    return { state: 'denied', message: 'The requester is no longer the owner or an administrator of the repository.' };
  }
  const path = certificatePath(payload.packageRoot);
  const branch = await deliveryBranch(request);
  const repo = (await api(`/repositories/${payload.repositoryId}`, { token })).json<{ default_branch: string; full_name: string; node_id: string }>();
  const base = (await api(`/repos/${repo.full_name}/git/ref/heads/${encodeURIComponent(repo.default_branch)}`, { token })).json<{ object: { sha: string } }>().object.sha;
  const exact = async (head: string) => {
    const compare = (await api(`/repos/${repo.full_name}/compare/${base}...${head}`, { token })).json<{ files?: { filename: string }[] }>();
    return compare.files?.length === 1 && compare.files[0].filename === path;
  };
  const pulls = (await api(`/repos/${repo.full_name}/pulls?state=all&head=${encodeURIComponent(repo.full_name.split('/')[0] + ':' + branch)}`, { token }))
    .json<{ number: number; html_url: string; state: string; merged_at: string | null; head: { ref: string } }[]>();
  // An operation that already reached the default branch is complete; a leftover delivery branch is not a conflict.
  const merged = pulls.find(item => item.head.ref === branch && item.merged_at);
  if (merged) return { state: 'published', pullRequest: merged.html_url, number: merged.number, branch };
  const atBase = await api(`/repos/${repo.full_name}/contents/${path}?ref=${base}`, { token })
    .then(response => Buffer.from(response.json<{ content: string }>().content, 'base64').toString('utf8'), () => undefined);
  const published = atBase && await verifyCertificate(atBase, { id: payload.repositoryId, ownerId: payload.ownerId }, await input.freshTrust(), payload.packageRoot)
    .then(found => businessKey(found.payload) === businessKey(payload), () => false);
  if (published) return { state: 'certified', message: 'This revision is already certified on the default branch.' };
  const existingBranch = await api(`/repos/${repo.full_name}/git/ref/heads/${branch}`, { token }).then(response => response.json<{ object: { sha: string } }>(), error => {
    if (error instanceof HttpFailure && error.kind === 'not-found') return undefined;
    throw error;
  });
  if (existingBranch) {
    // Resume only our own single-file change for the same operation; never overwrite other work.
    const content = await api(`/repos/${repo.full_name}/contents/${path}?ref=${existingBranch.object.sha}`, { token }).then(response => response.json<{ content: string }>(), () => undefined);
    const text = content && Buffer.from(content.content, 'base64').toString('utf8');
    const same = text && await verifyCertificate(text, { id: payload.repositoryId, ownerId: payload.ownerId }, await input.freshTrust(), payload.packageRoot)
      .then(found => businessKey(found.payload) === businessKey(payload), () => false);
    if (!same || !await exact(existingBranch.object.sha)) return { state: 'conflict', message: `Branch ${branch} exists with other content; delete it or request again.` };
    // Written by an earlier run; recording again is idempotent and heals a run that stopped in between.
    await input.recordIssuance?.({ nodeId: repo.node_id });
  } else {
    const banned = restrictions(await input.freshTrust(), { repositoryId: payload.repositoryId, packageRoot: payload.packageRoot,
      revision: payload.revision, certificateId: payload.certificateId, requestId: input.requestId }, 'issuance');
    if (banned.length) return { state: 'denied', message: `Issuance was restricted before publication (${banned[0].detail}).` };
    await input.recordIssuance?.({ nodeId: repo.node_id });
    await api(`/repos/${repo.full_name}/git/refs`, { method: 'POST', token, body: { ref: `refs/heads/${branch}`, sha: base } });
    const previous = await api(`/repos/${repo.full_name}/contents/${path}?ref=${base}`, { token }).then(response => response.json<{ sha: string }>().sha, error => {
      if (error instanceof HttpFailure && error.kind === 'not-found') return undefined;
      throw error;
    });
    await api(`/repos/${repo.full_name}/contents/${path}`, { method: 'PUT', token, body: {
      message: `Add EngiScrolls certificate for ${payload.scrollId} ${payload.release}`, branch,
      content: toBase64(new TextEncoder().encode(input.envelope)), ...(previous && { sha: previous }) } });
    if (!await exact(branch)) throw new Error('Unexpected changes on the delivery branch; stopping');
  }
  const pull = pulls.find(item => item.head.ref === branch);
  if (pull?.merged_at) return { state: 'published', pullRequest: pull.html_url, number: pull.number, branch };
  if (pull?.state === 'closed') return { state: 'closed', pullRequest: pull.html_url, number: pull.number, branch };
  if (pull) return { state: 'exists', pullRequest: pull.html_url, number: pull.number, branch };
  const created = (await api(`/repos/${repo.full_name}/pulls`, { method: 'POST', token, body: {
    title: `Add EngiScrolls certificate for ${payload.scrollId} ${payload.release}`, head: branch, base: repo.default_branch, body: prBody(payload, repo.full_name) } }))
    .json<{ number: number; html_url: string }>();
  return { state: 'delivered', pullRequest: created.html_url, number: created.number, branch };
}

/**
 * Read-only check before signing: if the deterministic branch or the default
 * branch already holds a valid certificate for the same operation, the
 * existing result is reused and nothing is signed again.
 */
export async function existingCertificate(request: CertificationRequest, fullName: string, ownerId: number, trust: TrustSnapshot2) {
  const branch = await deliveryBranch(request);
  // Branch names contain slashes; the refs/heads form keeps the raw URL unambiguous.
  for (const ref of [`refs/heads/${branch}`, 'HEAD']) {
    const text = await (await import('./http')).request(`https://raw.githubusercontent.com/${fullName}/${ref}/${certificatePath(request.packageRoot)}`, { max: 256 * 1024 })
      .then(response => response.bytes.toString('utf8'), () => undefined);
    if (!text) continue;
    const found = await verifyCertificate(text, { id: request.repositoryId, ownerId }, trust, request.packageRoot).catch(() => undefined);
    if (found && businessKey(found.payload) === businessKey(request) && !found.restrictions.length) return { ref, envelope: text, payload: found.payload };
  }
  return undefined;
}
