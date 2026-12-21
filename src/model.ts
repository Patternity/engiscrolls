import type { CertifiedCard } from './certified-catalog';
import type { Audience, Authorship, Distribution } from './package-model';

interface RegistrySource { repository: string; repositoryId: number; revision: string }
interface RegistryIdentity { id: string; owner: { githubId: number; login: string } }
export interface LegacyEntry extends RegistryIdentity {
  schemaVersion: 1;
  source: RegistrySource & { metadataPath: string; contentPath: string };
}
export interface PackageEntry extends RegistryIdentity {
  schemaVersion: 2;
  source: RegistrySource & { packageRoot: string };
}
export type Entry = LegacyEntry | PackageEntry;

export interface Metadata {
  specVersion: '1.0.0' | '2.0.0' | '2.1.0';
  audience?: Audience;
  authorship?: Authorship;
  id: string;
  title: string;
  summary: string;
  description?: string;
  version: string;
  authors: string[];
  categories: string[];
  tags?: string[];
  license: string;
  type: string;
  difficulty?: string;
  platforms?: string[];
  prerequisites?: string[];
  hardware?: string[];
  software?: string[];
  agentEnvironments?: string[];
  permissions?: string[];
  deliverables?: string[];
  limitations?: string[];
  links?: { label: string; url: string }[];
  maturity?: string;
  validationClaims?: string[];
}

export interface Scroll {
  entry: Entry;
  metadata: Metadata;
  markdown: string;
  sha256: string;
  signer: string;
  approval?: string;
  approvalType?: 'independent' | 'maintainer-self' | 'agent-policy';
  validation?: { automated: boolean; humanReviewed: boolean; independentlyVerified: boolean };
  epoch?: number;
  firstPublishedAt?: string;
  updatedAt?: string;
  package?: Distribution;
  certified?: CertifiedCard;
}

export interface ScrollRevision {
  id: string;
  revision: string;
  release: string;
  audience: 'general' | 'agent-only';
  epoch?: number;
  publishedAt?: string;
  archive: string;
  sha256: string;
  source: string;
}

export interface Catalog {
  schemaVersion: 1;
  scrolls: Scroll[];
  history?: ScrollRevision[];
  certifiedExpiresAt?: string;
}

export const registry = 'https://github.com/Patternity/engiscrolls';

export const initialCategories = [
  'Software Engineering', 'Hardware Engineering', 'Networking', 'System Administration',
  'Smart Home', 'Embedded Systems', 'Game Development', 'Game Integration',
  'Artificial Intelligence', 'Research', 'Developer Tools', 'Security', 'Troubleshooting',
];
