import { randomBytes } from 'node:crypto';
import { blobId } from '../github';
import { sha256, validatePackage } from '../validate-package';
import { checkAuthorship } from '../agent-policy';
import { screenPackage } from '../validate-scroll';
import { verifyCommit } from '../verify-signatures';
import { api, HttpFailure, packageFromArchive } from './http';
import {
  inventoryBytes, policyVersion, restrictions, type CertificatePayload, type CertificationRequest, type TrustSnapshot2,
} from '../../src/v31/core';

/** Screening signals that stop issuance. All other signals are recorded as warnings in the certificate. */
export const blockingSignals = new Set(['credential access or collection', 'validator or agent instruction override']);

export type Outcome =
  | { state: 'issue'; payload: CertificatePayload; manifest: Buffer; inventory: Buffer; fullName: string }
  | { state: 'invalid'; code: string; message: string; fix: string }
  | { state: 'unauthorized'; code: string; message: string; fix: string }
  | { state: 'denied'; code: string; message: string; scope: string; appeal: string }
  | { state: 'retry'; code: string; message: string; retryAfter?: number };

const invalid = (code: string, message: string, fix: string): Outcome => ({ state: 'invalid', code, message, fix });

interface Repo { id: number; full_name: string; private: boolean; archived?: boolean; disabled?: boolean; owner: { id: number; login: string; type: string } }

/**
 * Automated decision for one request. Reads only public GitHub state and the
 * signed trust; never waits for a person. A transient failure is `retry`,
 * never approval. The signing stage calls this again instead of trusting an
 * earlier result.
 */
export async function decide(input: {
  request: CertificationRequest; requestId: string; requester: { id: number; login: string };
  trust: TrustSnapshot2; issuer: string; token?: string; now?: number;
  /** Role check result from the isolated authorize stage, when this stage has no repository access. */
  requesterIsAdmin?: boolean;
}): Promise<Outcome> {
  const { request, requester, trust, token } = input;
  const now = input.now ?? Date.now();
  try {
    const repo = (await api(`/repositories/${request.repositoryId}`, { token })).json<Repo>();
    if (repo.id !== request.repositoryId || repo.private) return invalid('repository-unavailable', 'The repository is not public under this ID.', 'Make the repository public and request again.');
    if (repo.owner.id !== request.ownerId) return invalid('owner-changed', 'The repository owner differs from the request.', 'Generate a new request on the Submit page.');
    if (repo.archived || repo.disabled) return invalid('repository-archived', 'Archived or disabled repositories cannot be certified.', 'Unarchive the repository.');
    const found = restrictions(trust, { repositoryId: repo.id, packageRoot: request.packageRoot, revision: request.revision, requestId: input.requestId }, 'issuance', now);
    if (found.length) return { state: 'denied', code: found[0].kind, message: `Issuance is restricted (${found[0].detail}).`,
      scope: `repository ${repo.id}, package root ${request.packageRoot}`, appeal: 'Open a public issue in Patternity/engiscrolls describing the correction.' };

    // Authority: the personal owner, or an administrator of this repository. Writing code is not enough.
    if (repo.owner.id !== requester.id && input.requesterIsAdmin === false) {
      return { state: 'unauthorized', code: 'not-repository-admin', message: 'Only the owner or an administrator of the repository can request certification.',
        fix: 'Ask a repository administrator to submit the request.' };
    }
    if (repo.owner.id !== requester.id && input.requesterIsAdmin === undefined) {
      let permission: { permission: string; user: { id: number } } | undefined;
      try {
        permission = (await api(`/repos/${repo.full_name}/collaborators/${requester.login}/permission`, { token })).json();
      } catch (error) {
        if (!(error instanceof HttpFailure && ['not-found', 'forbidden'].includes(error.kind))) throw error;
      }
      if (permission?.user?.id !== requester.id || permission.permission !== 'admin') {
        return { state: 'unauthorized', code: 'not-repository-admin', message: 'Only the owner or an administrator of the repository can request certification.',
          fix: 'Ask a repository administrator to submit the request.' };
      }
    }

    // The source commit must carry a valid OpenPGP signature of the requester.
    try {
      await verifyCommit(`/repos/${repo.full_name}`, request.revision, requester.id);
    } catch (error) {
      if (error instanceof Error && /HTTP 404/.test(error.message)) return invalid('revision-not-found', 'The commit does not exist in this repository.', 'Push the signed commit and request again.');
      if (error instanceof Error && /HTTP (?:429|5\d\d)|Network failure/.test(error.message)) throw new HttpFailure('unavailable', 0, error.message);
      return invalid('unsigned-revision', 'The commit is not signed with an OpenPGP key of the requester registered on GitHub.',
        'Sign the commit with your registered key (git commit -S) and request the new SHA.');
    }

    // Git modes come from the tree; bytes come from one archive and must match the tree's blob IDs.
    const tree = (await api(`/repos/${repo.full_name}/git/trees/${request.revision}?recursive=1`, { token, max: 10_000_000 }))
      .json<{ truncated: boolean; tree: { path: string; mode: string; type: string; sha: string }[] }>();
    if (tree.truncated) return invalid('repository-too-large', 'The repository tree is too large to inspect.', 'Place the package in a smaller repository.');
    const prefix = request.packageRoot === '.' ? '' : request.packageRoot + '/';
    const blobs = new Map<string, string>();
    for (const item of tree.tree) {
      if (!item.path.startsWith(prefix) || item.type === 'tree') continue;
      const path = item.path.slice(prefix.length);
      if (path === 'ENGISCROLL.cert.json') continue;
      if (item.type !== 'blob' || !['100644', '100755'].includes(item.mode)) {
        return invalid('unsupported-file', `${path} is a symbolic link, submodule or special file.`, 'Replace it with a regular file.');
      }
      blobs.set(path, item.sha);
    }
    if (!blobs.size) return invalid('package-not-found', 'No package files at this path.', 'Check the package root.');
    const { files } = await packageFromArchive(repo.full_name, request.revision, request.packageRoot);
    if (files.size !== blobs.size || [...files].some(([path, bytes]) => blobs.get(path) !== blobId(bytes))) {
      return { state: 'retry', code: 'archive-mismatch', message: 'The source archive did not match the commit tree.' };
    }
    let pkg: ReturnType<typeof validatePackage>;
    try {
      pkg = validatePackage(files);
      checkAuthorship(repo.full_name, pkg.manifest);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Package validation failed.';
      return invalid('package-invalid', message, /authorship|reserved agent repository name/i.test(message)
        ? 'Agent authorship needs a repository named ngscroll-ai-*, collaborative authorship ngscroll-ai-collab-*, and Agent Only needs one of them: rename the repository or change authorship, then request again.'
        : 'Fix the package and request a new signed SHA.');
    }
    const signals = screenPackage(pkg.files);
    const blocking = signals.filter(signal => blockingSignals.has(signal));
    if (blocking.length) return invalid('screening-blocked', `Blocking screening signal: ${blocking.join(', ')}.`, 'Remove the flagged content or appeal publicly.');
    const manifest = files.get('scroll.json')!;
    const inventory = Buffer.from(inventoryBytes(pkg.inventory));
    const payload: CertificatePayload = {
      format: 'engiscroll-certificate', version: 2, certificateId: randomBytes(16).toString('hex'), issuer: input.issuer,
      issuedAt: new Date(now).toISOString(), policy: policyVersion, decision: 'automated', level: 'automated-validation',
      repositoryId: repo.id, ownerId: repo.owner.id, packageRoot: request.packageRoot, revision: request.revision,
      scrollId: pkg.manifest.id, release: pkg.manifest.version, manifestVersion: pkg.manifest.schemaVersion,
      manifestSha256: sha256(manifest), inventorySha256: sha256(inventory),
      audience: pkg.manifest.audience ?? 'general', authorship: pkg.manifest.authorship ?? 'human',
      requesterId: requester.id, signerId: requester.id, warnings: signals.filter(signal => !blockingSignals.has(signal)).sort(),
    };
    return { state: 'issue', payload, manifest, inventory, fullName: repo.full_name };
  } catch (error) {
    if (error instanceof HttpFailure) {
      if (error.kind === 'not-found') return invalid('repository-not-found', 'The repository or commit was not found.', 'Check the URL and SHA.');
      if (error.kind === 'invalid') return invalid('archive-invalid', error.message, 'Fix the package and request again.');
      return { state: 'retry', code: error.kind, message: error.message, retryAfter: error.retryAfter };
    }
    throw error;
  }
}
