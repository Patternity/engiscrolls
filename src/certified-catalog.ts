import type { Catalog, Scroll } from './model';
import { packagePath, type Audience, type Authorship } from './package-model';

export interface CertifiedCard {
  id: string;
  ownerId: number;
  repositoryId: number;
  repository: string;
  revision: string;
  title: string;
  summary: string;
  categories: string[];
  tags: string[];
  release: string;
  audience: Audience;
  authorship: Authorship;
  manifestVersion: '1.0.0' | '2.0.0' | '2.1.0';
  packageRoot: string;
  level: 'automated-validation' | 'maintainer-self-approval' | 'human-reviewed' | 'independently-verified';
  certificate: string;
  inventorySha256: string;
  readmeSha256?: string;
  issuedAt: string;
  decision: string;
  stars: number;
  cover?: string;
  firstPublishedAt?: string;
  // Present only in the build-time index; published as certificate.json.
  envelope?: string;
}

export interface CertifiedCatalog {
  version: 1;
  generatedAt: string;
  expiresAt: string;
  discoveryComplete: boolean;
  replaceLegacy?: boolean;
  cards: CertifiedCard[];
}

export function mergeCertifiedCatalog(legacy: Catalog, certified: CertifiedCatalog): Catalog {
  // Expiry is shown to readers but never hides the catalog: cards are not
  // trust proofs, and agents verify fresh trust themselves.
  if (certified.version !== 1 || !Array.isArray(certified.cards) || !Number.isFinite(Date.parse(certified.expiresAt)))
    throw new Error('Invalid certified catalog');
  const current = new Map(legacy.scrolls.map(scroll => [scroll.entry.id, scroll]));
  for (const card of certified.cards) {
    const [ownerId, slug] = card.id.split('/');
    const name = /^https:\/\/github\.com\/([A-Za-z0-9-]+)\/[A-Za-z0-9_.-]+$/.exec(card.repository);
    if (!name || !/^[1-9][0-9]*\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(card.id) || String(card.ownerId) !== ownerId ||
      !(card.packageRoot === '.' || packagePath(card.packageRoot)) ||
      !(card.audience === 'general' || card.audience === 'agent-only') ||
      !(/^https:\/\/raw\.githubusercontent\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+\/[a-f0-9]{40}\/\.engiscroll\/certificates\/[a-z0-9-]+\/current\.json$/.test(card.certificate) ||
        card.certificate === `https://patternity.github.io/engiscrolls/scroll/${card.id}/certificate.json`) ||
      !/^[a-f0-9]{40}$/.test(card.revision) || !/^[a-f0-9]{64}$/.test(card.inventorySha256)) throw new Error('Invalid certified catalog card');
    const old = current.get(card.id);
    if (old && old.entry.source.repositoryId !== card.repositoryId) throw new Error('Legacy repository identity mismatch');
    // Keep published ZIP URLs and other metadata for the exact legacy revision.
    if (old?.entry.source.revision === card.revision) {
      current.set(card.id, { ...old, certified: card });
      continue;
    }
    const row: Scroll = {
      entry: { schemaVersion: 2, id: card.id, owner: { githubId: card.ownerId, login: name[1] },
        source: { repository: card.repository, repositoryId: card.repositoryId, revision: card.revision, packageRoot: card.packageRoot } },
      metadata: { id: slug, version: card.release, title: card.title, summary: card.summary,
        categories: card.categories, tags: card.tags, specVersion: card.manifestVersion,
        authors: [name[1]], license: '', type: 'Certified EngiScroll', audience: card.audience, authorship: card.authorship },
      markdown: '', sha256: card.inventorySha256, signer: '', certified: card,
      firstPublishedAt: old?.firstPublishedAt ?? card.firstPublishedAt ?? card.issuedAt, updatedAt: card.issuedAt,
    };
    current.set(card.id, row);
  }
  return { ...legacy, certifiedExpiresAt: certified.expiresAt,
    scrolls: [...current.values()].filter(scroll => !certified.replaceLegacy || scroll.certified) };
}

export function certifiedSource(card: CertifiedCard) {
  const repository = new URL(card.repository);
  const root = card.packageRoot === '.' ? '' : card.packageRoot.split('/').map(encodeURIComponent).join('/') + '/';
  return 'https://raw.githubusercontent.com' + repository.pathname + '/' + card.revision + '/' + root;
}

export function certifiedShardPaths(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length < 1 || value.length > 512 ||
    value.some((path, index) => path !== `certified-catalog/${index}.json`)) throw new Error('Invalid certified catalog shards');
  return value;
}

export async function fetchCertifiedCatalog(base: string, signal: AbortSignal): Promise<CertifiedCatalog> {
  const request = async (path: string) => {
    const response = await fetch(base + path, { signal, redirect: 'error' });
    if (!response.ok) throw new Error('Certified catalog unavailable');
    return await response.json();
  };
  const manifest: CertifiedCatalog & { shards?: unknown } = await request('certified-catalog.json');
  const shards = certifiedShardPaths(manifest.shards);
  if (!shards.length) return manifest;
  if (manifest.cards) throw new Error('Ambiguous catalog manifest');
  const cards: CertifiedCard[] = [];
  for (let offset = 0; offset < shards.length; offset += 4) {
    for (const part of await Promise.all(shards.slice(offset, offset + 4).map(request))) {
      if (!Array.isArray(part) || part.length > 1000) throw new Error('Invalid certified catalog shard');
      cards.push(...part);
    }
  }
  return { ...manifest, cards };
}
