import { verifyCertificate, type Level, type TrustSnapshot } from './certificate';
import { readCertifiedPackage } from './source';
import { readRepositoryCertificates } from './repository-certificates';
import type { Candidate } from './discovery';

interface Card {
  id: string;
  repositoryId: number;
  repository: string;
  revision: string;
  title: string;
  summary: string;
  categories: string[];
  tags: string[];
  release: string;
  audience: 'general' | 'agent-only';
  authorship: 'human' | 'agent' | 'collaborative';
  level: Level;
  certificate: string;
  stars: number;
  cover?: string;
}
export interface RepositorySlice {
  tip: string;
  ownerId: number;
  cards: Card[];
  status: 'verified' | 'unavailable';
  diagnostics: string[];
}

export async function inspectCandidate(candidate: Candidate, trust: TrustSnapshot, previous?: RepositorySlice): Promise<RepositorySlice> {
  let records: Awaited<ReturnType<typeof readRepositoryCertificates>>;
  try {
    records = await readRepositoryCertificates(candidate.id);
  } catch (error) {
    return { tip: previous?.tip ?? '', ownerId: previous?.ownerId ?? 0, cards: [],
      status: 'unavailable', diagnostics: [error instanceof Error ? error.message : 'Repository unavailable'] };
  }
  const { repo, tip, certificates } = records;
  const diagnostics: string[] = [];
  const cards: Card[] = [];
  for (const certificate of certificates) {
    try {
      const current = await verifyCertificate(certificate.envelope, { id: repo.id, ownerId: repo.owner.id }, trust);
      const { payload } = current;
      if (payload.id !== `${repo.owner.id}/${certificate.slug}`) throw new Error('Certificate slot ID mismatch');
      const cached = previous?.status === 'verified' && previous.tip === tip && previous.ownerId === repo.owner.id
        ? previous.cards.find(card => card.id === payload.id && card.revision === payload.revision &&
          card.release === payload.release && card.level === payload.level) : undefined;
      const repository = `https://github.com/${repo.full_name}`;
      const certificateUrl = `${repository}/blob/${tip}/.engiscroll/certificates/${certificate.slug}/current.json`;
      if (cached) {
        cards.push({ ...cached, stars: candidate.stargazers_count, repository, certificate: certificateUrl });
        continue;
      }
      const { package: pkg } = await readCertifiedPackage(repo.id, certificate.envelope, trust);
      const metadata = pkg.manifest;
      const cover = metadata.cover
        ? `${repository}/blob/${payload.revision}/${payload.packageRoot === '.' ? '' : payload.packageRoot + '/'}${metadata.cover}` : undefined;
      cards.push({
        id: payload.id, repositoryId: repo.id, repository, revision: payload.revision, title: metadata.title,
        summary: metadata.description, tags: metadata.tags ?? [], categories: metadata.categories,
        release: payload.release, audience: payload.audience, authorship: payload.authorship,
        level: payload.level, stars: candidate.stargazers_count, certificate: certificateUrl, cover,
      });
    } catch (error) {
      diagnostics.push(`${certificate.slug}: ${error instanceof Error ? error.message : 'Certificate unavailable'}`);
    }
  }
  return { tip, ownerId: repo.owner.id, cards, status: 'verified', diagnostics };
}
