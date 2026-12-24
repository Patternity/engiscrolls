import { ensure, sha256, timestamp, validRoot, type CertificatePayload } from '../v31/core';
import type { CardMeta } from '../v31/site';

/**
 * EngiScrolls 3.2 discovery formats, shared by the intake, the reconciler and
 * the site. The issuance log and the catalog index only help to find
 * certificates; every displayed certificate is still verified on its own.
 */

/** One issued certificate. Only identifiers that are public in the author's pull request. */
export interface LogEntry {
  certificateId: string;
  certificateSha256: string;
  repositoryId: number;
  repositoryNodeId: string;
  ownerId: number;
  packageRoot: string;
  revision: string;
  scrollId: string;
  release: string;
  audience: 'general' | 'agent-only';
  issuedAt: string;
  /** Set on entries seeded from certificates issued before the log existed. */
  backfill?: true;
}

/** One listed package. Names and stars come from GitHub; everything a card says is re-verified by the browser. */
export interface IndexEntry {
  repositoryId: number;
  ownerId: number;
  fullName: string;
  packageRoot: string;
  defaultBranch: string;
  stars: number;
  /** Commit of the default branch at which the certificate was read and verified. */
  certificateCommit: string;
  certificateSha256: string;
  /** Git blob ID of the certificate file, used to skip unchanged certificates. */
  certificateBlob: string;
  certificateId: string;
  revision: string;
  meta: CardMeta;
}

export interface CatalogIndex {
  format: 'engiscrolls-catalog';
  version: 1;
  generatedAt: string;
  trustSequence: number;
  /** SHA-256 of the trust snapshot's key set; a change means every certificate is verified again. */
  trustAuthority: string;
  logEntries: number;
  entries: IndexEntry[];
}

export const catalogFormat = 'engiscrolls-catalog';
/** Largest catalog document the site accepts; stage 1 stays far below it. */
export const catalogLimit = 16 * 1024 * 1024;
/** The site falls back to GitHub Search when the index is older than this. */
export const staleAfter = 6 * 3600_000;
/** The reconciler republishes an unchanged index after this, so it never looks stale. */
export const refreshAfter = 2 * 3600_000;

const hex = (length: number) => new RegExp(`^[a-f0-9]{${length}}$`);
const positive = (value: unknown) => Number.isSafeInteger(value) && (value as number) > 0;
const text = (value: unknown, max: number) => typeof value === 'string' && value.length <= max;
const texts = (value: unknown) => Array.isArray(value) && value.length <= 32 && value.every(item => text(item, 80));
const audience = (value: unknown) => value === 'general' || value === 'agent-only';

/** Log file of an issuance month: one JSON object per line. */
export const logFile = (issuedAt: string) => `log/${issuedAt.slice(0, 7)}.jsonl`;

export async function logEntry(payload: CertificatePayload, envelope: string, repositoryNodeId: string): Promise<LogEntry> {
  const entry: LogEntry = { certificateId: payload.certificateId, certificateSha256: await sha256(envelope), repositoryId: payload.repositoryId,
    repositoryNodeId, ownerId: payload.ownerId, packageRoot: payload.packageRoot, revision: payload.revision, scrollId: payload.scrollId,
    release: payload.release, audience: payload.audience, issuedAt: payload.issuedAt };
  checkLogEntry(entry);
  return entry;
}

export function checkLogEntry(value: unknown): asserts value is LogEntry {
  const e = value as LogEntry;
  ensure(e && typeof e === 'object' && !Array.isArray(e), 'Log entry must be an object');
  const keys = ['certificateId', 'certificateSha256', 'repositoryId', 'repositoryNodeId', 'ownerId', 'packageRoot', 'revision', 'scrollId',
    'release', 'audience', 'issuedAt', 'backfill'];
  ensure(Object.keys(e).every(key => keys.includes(key)), 'Unexpected log entry field');
  ensure(hex(32).test(e.certificateId) && hex(64).test(e.certificateSha256) && hex(40).test(e.revision), 'Invalid log entry digest');
  ensure(positive(e.repositoryId) && positive(e.ownerId) && /^[A-Za-z0-9_=-]{1,100}$/.test(e.repositoryNodeId), 'Invalid log entry identity');
  ensure(validRoot(e.packageRoot) && text(e.scrollId, 64) && text(e.release, 100) && audience(e.audience), 'Invalid log entry package');
  ensure(e.backfill === undefined || e.backfill === true, 'Invalid backfill flag');
  timestamp(e.issuedAt);
}

/** Parses one log file. Invalid lines are counted, never trusted. */
export function parseLog(content: string) {
  const entries: LogEntry[] = [];
  let invalid = 0;
  for (const line of content.split('\n')) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line);
      checkLogEntry(entry);
      entries.push(entry);
    } catch {
      invalid++;
    }
  }
  return { entries, invalid };
}

export const formatLogLine = (entry: LogEntry) => JSON.stringify(entry) + '\n';

function checkMeta(meta: unknown): asserts meta is CardMeta {
  const m = meta as CardMeta;
  ensure(m && typeof m === 'object' && !Array.isArray(m), 'Invalid index metadata');
  ensure(text(m.id, 64) && text(m.title, 120) && text(m.summary, 400) && text(m.version, 100) && text(m.type, 60) && text(m.license, 80) &&
    text(m.authorship, 20) && text(m.ownerLogin, 39) && audience(m.audience), 'Invalid index metadata text');
  ensure(texts(m.categories) && texts(m.tags) && texts(m.platforms) && texts(m.authors), 'Invalid index metadata lists');
  ensure(m.difficulty === undefined || text(m.difficulty, 40), 'Invalid index difficulty');
  ensure(m.createdAt === undefined || text(m.createdAt, 40), 'Invalid index creation date');
  timestamp(m.issuedAt);
}

/** Structural check of the catalog document before the site uses any of it. */
export function checkCatalog(value: unknown): asserts value is CatalogIndex {
  const c = value as CatalogIndex;
  ensure(c && typeof c === 'object' && c.format === catalogFormat && c.version === 1, 'Unsupported catalog index');
  timestamp(c.generatedAt);
  ensure(Number.isSafeInteger(c.trustSequence) && c.trustSequence >= 0 && hex(64).test(c.trustAuthority) &&
    Number.isSafeInteger(c.logEntries) && c.logEntries >= 0 && Array.isArray(c.entries), 'Invalid catalog index header');
  const seen = new Set<string>();
  for (const e of c.entries) {
    ensure(e && typeof e === 'object' && positive(e.repositoryId) && positive(e.ownerId) && validRoot(e.packageRoot), 'Invalid index entry identity');
    ensure(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9_.-]{1,100}$/.test(e.fullName) && text(e.defaultBranch, 255) &&
      Number.isSafeInteger(e.stars) && e.stars >= 0, 'Invalid index entry repository');
    ensure(hex(40).test(e.certificateCommit) && hex(64).test(e.certificateSha256) && hex(40).test(e.certificateBlob) &&
      hex(32).test(e.certificateId) && hex(40).test(e.revision), 'Invalid index entry certificate');
    checkMeta(e.meta);
    const key = `${e.repositoryId}/${e.packageRoot}`;
    ensure(!seen.has(key), 'Duplicate index entry');
    seen.add(key);
  }
}

/** Index order: stars, then the newest certificate, then repository ID. */
export const indexOrder = (a: IndexEntry, b: IndexEntry) =>
  b.stars - a.stars || Date.parse(b.meta.issuedAt) - Date.parse(a.meta.issuedAt) || a.repositoryId - b.repositoryId ||
  (a.packageRoot < b.packageRoot ? -1 : a.packageRoot > b.packageRoot ? 1 : 0);
