import { api, check, type Commit, type Repository } from '../github';
import { readPackage, sha256, validatePackage } from '../validate-package';
import { verifyCertificate, type Certificate, type TrustSnapshot } from './certificate';

export function verifyPackageInventory(certificate: Certificate, files: ReadonlyMap<string, Buffer>) {
  const pkg = validatePackage(files, certificate.id.split('/')[1]);
  check(sha256(JSON.stringify(pkg.inventory) + '\n') === certificate.inventorySha256, 'Certified inventory mismatch');
  const manifest = pkg.manifest;
  check(manifest.version === certificate.release && manifest.schemaVersion === certificate.manifestVersion &&
    (manifest.audience ?? 'general') === certificate.audience && (manifest.authorship ?? 'human') === certificate.authorship,
  'Certified manifest metadata mismatch');
  return pkg;
}

export async function resolvePublicRepository(repositoryId: number) {
  check(Number.isSafeInteger(repositoryId) && repositoryId > 0, 'Invalid repository ID');
  const repo = await api<Repository>(`/repositories/${repositoryId}`);
  check(repo.id === repositoryId && !repo.private &&
    /^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/.test(repo.full_name), 'Repository unavailable or identity mismatch');
  return repo;
}

export async function loadCertifiedFiles(repo: Repository, payload: Certificate) {
  check(repo.id === payload.repositoryId && repo.owner.id === payload.ownerId, 'Repository identity mismatch');
  const repository = `/repos/${repo.full_name}`;
  const commit = await api<Commit>(`${repository}/git/commits/${payload.revision}`);
  check(commit.sha === payload.revision, 'Certified Git revision mismatch');
  return readPackage(repository, commit.tree.sha, payload.packageRoot, true);
}

export async function readCertifiedPackage(repositoryId: number, certificate: string, trust: TrustSnapshot, previousSequence?: number) {
  const repo = await resolvePublicRepository(repositoryId);
  const result = await verifyCertificate(certificate, { id: repo.id, ownerId: repo.owner.id }, trust, { previousSequence });
  const files = await loadCertifiedFiles(repo, result.payload);
  return { ...result, repository: repo, package: verifyPackageInventory(result.payload, files) };
}
