import { check, type Repository } from '../github';
import { verifyCertificate, type Certificate, type TrustSnapshot } from './certificate';
import { readCertifiedPackage } from './source';
import { readRepositoryCertificates } from './repository-certificates';
import { confirmIssuance, githubReader, type Confirmation } from './certifier';
import type { Candidate } from './discovery';
import type { CertifiedCard } from '../../src/certified-catalog';
import { sha256 } from '../validate-package';

export interface CertifiedRecord { slug: string; envelope: string; card: CertifiedCard; confirmation: Confirmation }
export interface RepositorySlice {
  tip: string;
  ownerId: number;
  // Every envelope found at the tip, so a certificate rejected now (for example
  // before its issuance is recorded) is re-checked on the next run.
  envelopes: { slug: string; envelope: string }[];
  records: CertifiedRecord[];
  diagnostics: string[];
}
type Presentation = Pick<CertifiedCard, 'title' | 'summary' | 'tags' | 'categories' | 'cover' | 'readmeSha256'>;

function card(payload: Certificate, presentation: Presentation, repo: Repository, tip: string, slug: string, stars: number): CertifiedCard {
  const repository = `https://github.com/${repo.full_name}`;
  // Every trust-relevant field comes from the verified payload, never from cached state.
  return { ...presentation, id: payload.id, ownerId: repo.owner.id, repositoryId: repo.id, repository, revision: payload.revision,
    release: payload.release, audience: payload.audience, authorship: payload.authorship, level: payload.level, stars,
    certificate: `https://raw.githubusercontent.com/${repo.full_name}/${tip}/.engiscroll/certificates/${slug}/current.json`,
    manifestVersion: payload.manifestVersion, packageRoot: payload.packageRoot, inventorySha256: payload.inventorySha256,
    issuedAt: payload.issuedAt, decision: payload.decision, firstPublishedAt: payload.originalPublicationAt };
}

/**
 * Verifies one starred repository. A repository-level failure throws so the
 * caller can keep its last verified slice; a bad certificate only adds a diagnostic.
 */
export async function inspectCandidate(candidate: Candidate, trust: TrustSnapshot, previous?: RepositorySlice,
  read = githubReader(process.env.GITHUB_TOKEN)): Promise<RepositorySlice> {
  const listing = await readRepositoryCertificates(candidate.id, false, previous?.tip);
  const { repo, tip } = listing;
  check(!previous || previous.ownerId === repo.owner.id, 'Repository owner changed');
  const files = listing.unchanged ? previous!.envelopes : listing.certificates.map(({ slug, envelope }) => ({ slug, envelope }));
  const records: CertifiedRecord[] = [];
  const diagnostics: string[] = [];
  for (const { slug, envelope } of files) {
    try {
      const { payload } = await verifyCertificate(envelope, { id: repo.id, ownerId: repo.owner.id }, trust);
      check(payload.id === `${repo.owner.id}/${slug}`, 'Certificate slot ID mismatch');
      const confirmation = await confirmIssuance(read, payload, trust.certifierAccountId!);
      const known = previous?.records.find(record => record.envelope === envelope)?.card;
      let presentation: Presentation | undefined = known && { title: known.title, summary: known.summary, tags: known.tags,
        categories: known.categories, cover: known.cover, readmeSha256: known.readmeSha256 };
      if (!presentation) {
        const { package: pkg } = await readCertifiedPackage(repo.id, envelope, trust);
        const metadata = pkg.manifest;
        const root = payload.packageRoot === '.' ? '' : payload.packageRoot + '/';
        presentation = { title: metadata.title, summary: metadata.description, tags: metadata.tags ?? [], categories: metadata.categories,
          cover: metadata.cover ? `https://github.com/${repo.full_name}/blob/${payload.revision}/${root}${metadata.cover}` : undefined,
          readmeSha256: sha256(pkg.files.get('README.md')!) };
      }
      records.push({ slug, envelope, confirmation, card: card(payload, presentation, repo, tip, slug, candidate.stargazers_count) });
    } catch (error) {
      diagnostics.push(`${slug}: ${error instanceof Error ? error.message : 'Certificate unavailable'}`);
    }
  }
  return { tip, ownerId: repo.owner.id, envelopes: files, records, diagnostics };
}
