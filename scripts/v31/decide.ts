import { randomBytes } from 'node:crypto';
import { blobId } from '../github';
import { sha256, validatePackage } from '../validate-package';
import { checkAuthorship } from './authorship';
import { screenPackage } from './screening';
import { verifyCommit } from '../verify-signatures';
import { api, HttpFailure, packageFromArchive, request as fetchRaw } from './http';
import {
  certificateFile, certificatePath, inventoryBytes, restrictions, verifyCertificate,
  type CertificatePayload, type CertificationRequest, type TrustSnapshot2,
} from '../../src/v31/core';

/** Screening signals that stop issuance. All other signals are recorded as warnings in the certificate. */
export const blockingSignals = new Set(['credential access or collection', 'validator or agent instruction override']);

export type Outcome =
  | { state: 'issue'; payload: CertificatePayload; manifest: Buffer; inventory: Buffer; fullName: string }
  | { state: 'invalid'; code: string; message: string; fix: string }
  | { state: 'unauthorized'; code: string; message: string; fix: string }
  | { state: 'denied'; code: string; message: string; scope: string; appeal: string }
  | { state: 'certified'; code: string; message: string; fix: string }
  | { state: 'retry'; code: string; message: string; retryAfter?: number };

const invalid = (code: string, message: string, fix: string): Outcome => ({ state: 'invalid', code, message, fix });

interface Repo {
  id: number; full_name: string; private: boolean; archived?: boolean; disabled?: boolean; default_branch: string;
  owner: { id: number; login: string; type: string };
}

// GitHub failures that must not turn a signed commit into an unsigned one.
const transientSignatureFailure = /HTTP (?:403|429|5\d\d)|Network request failed|No response from/;

/**
 * Automated decision for one request. Reads only public GitHub state and the
 * signed trust; never waits for a person. A transient failure is `retry`,
 * never approval. The signing stage calls this again instead of trusting an
 * earlier result.
 *
 * Authority comes from the request: an owner or administrator names the exact
 * commit, which must be on the default branch. An OpenPGP signature of the
 * requester is optional; when it verifies, the certificate records it under
 * policy automated-v1, otherwise the certificate uses automated-v2.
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

    // The commit must be part of the default branch history. GitHub also serves
    // commits of other repositories in the fork network under this name.
    const offBranch = invalid('revision-not-on-default-branch', `The commit does not exist or is not part of the history of ${repo.default_branch}.`,
      `Push or merge the commit into ${repo.default_branch} and request again.`);
    const branch = encodeURIComponent(repo.default_branch).replace(/%2F/g, '/');
    let comparison: { status: string };
    try {
      comparison = (await api(`/repos/${repo.full_name}/compare/${branch}...${request.revision}`, { token, max: 10_000_000 })).json();
    } catch (error) {
      if (error instanceof HttpFailure && error.kind === 'not-found') return offBranch;
      throw error;
    }
    if (!['behind', 'identical'].includes(comparison.status)) return offBranch;

    // Optional provenance: an OpenPGP signature of the requester. Its absence is not a failure.
    let signed = true;
    try {
      await verifyCommit(`/repos/${repo.full_name}`, request.revision, requester.id);
    } catch (error) {
      if (error instanceof Error && transientSignatureFailure.test(error.message)) throw new HttpFailure('unavailable', 0, error.message);
      signed = false;
    }

    // Git modes come from the tree; bytes come from one archive and must match the tree's blob IDs.
    const tree = (await api(`/repos/${repo.full_name}/git/trees/${request.revision}?recursive=1`, { token, max: 10_000_000 }))
      .json<{ truncated: boolean; tree: { path: string; mode: string; type: string; sha: string }[] }>();
    if (tree.truncated) return invalid('repository-too-large', 'The repository tree is too large to inspect.', 'Place the package in a smaller repository.');
    const prefix = request.packageRoot === '.' ? '' : request.packageRoot + '/';
    const blobs = new Map<string, string>();
    let heldCertificate = false;
    for (const item of tree.tree) {
      if (!item.path.startsWith(prefix) || item.type === 'tree') continue;
      const path = item.path.slice(prefix.length);
      if (path === certificateFile) { heldCertificate = true; continue; }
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
    // A commit that already holds the certificate for exactly these files, such as the
    // merge of a certificate pull request, needs no second certificate.
    if (heldCertificate) {
      // A transient read failure is retried; an unreadable or invalid file is simply replaced by the new certificate.
      const text = await fetchRaw(`https://raw.githubusercontent.com/${repo.full_name}/${request.revision}/${certificatePath(request.packageRoot)}`, { max: 256 * 1024 })
        .then(response => response.bytes.toString('utf8'), error => {
          if (error instanceof HttpFailure && !['not-found', 'invalid'].includes(error.kind)) throw error;
          return undefined;
        });
      const held = text === undefined ? undefined
        : await verifyCertificate(text, { id: repo.id, ownerId: repo.owner.id }, trust, request.packageRoot, 'issuance', now).catch(() => undefined);
      if (held && held.payload.inventorySha256 === sha256(inventory)) {
        if (held.restrictions.length) return { state: 'denied', code: held.restrictions[0].kind, message: `These package files are covered by a restricted certificate (${held.restrictions[0].detail}).`,
          scope: `repository ${repo.id}, package root ${request.packageRoot}`, appeal: 'Open a public issue in Patternity/engiscrolls describing the correction.' };
        return { state: 'certified', code: 'already-certified', message: `These package files are already certified as ${held.payload.scrollId} ${held.payload.release} (revision ${held.payload.revision}).`,
          fix: 'Change the package and bump the version in scroll.json before requesting again.' };
      }
    }
    const payload: CertificatePayload = {
      format: 'engiscroll-certificate', version: 2, certificateId: randomBytes(16).toString('hex'), issuer: input.issuer,
      issuedAt: new Date(now).toISOString(), policy: signed ? 'automated-v1' : 'automated-v2', decision: 'automated', level: 'automated-validation',
      repositoryId: repo.id, ownerId: repo.owner.id, packageRoot: request.packageRoot, revision: request.revision,
      scrollId: pkg.manifest.id, release: pkg.manifest.version, manifestVersion: pkg.manifest.schemaVersion,
      manifestSha256: sha256(manifest), inventorySha256: sha256(inventory),
      audience: pkg.manifest.audience ?? 'general', authorship: pkg.manifest.authorship ?? 'human',
      requesterId: requester.id, ...(signed && { signerId: requester.id }), warnings: signals.filter(signal => !blockingSignals.has(signal)).sort(),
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
