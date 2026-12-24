import { catalogLimit, checkCatalog, staleAfter, type CatalogIndex, type IndexEntry } from './catalog-index';
import { SiteFailure, verifyAt, type CandidateFailure, type Card, type RepoItem } from '../v31/site';
import type { TrustSnapshot2 } from '../v31/core';

const buildEnv = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};
/** Base URL of the catalog API; a server can later answer at the same address. */
export const indexBase = { url: buildEnv.VITE_ENGISCROLLS_INDEX_URL ?? 'https://api.engiscrolls.dev/v1/' };

/**
 * The catalog index, accepted only when it is well formed and fresh. Any
 * failure means "no index": the site then falls back to GitHub Search.
 */
export async function loadIndex(signal?: AbortSignal, now = Date.now()): Promise<CatalogIndex> {
  let response: Response;
  try {
    response = await fetch(new URL('catalog.json', indexBase.url), { signal, credentials: 'omit' });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new SiteFailure('unavailable', 'The catalog index could not be reached');
  }
  if (!response.ok) throw new SiteFailure('unavailable', `The catalog index returned HTTP ${response.status}`);
  const body = await response.text();
  if (body.length > catalogLimit) throw new SiteFailure('invalid', 'The catalog index exceeds the size limit');
  let value: unknown;
  try {
    value = JSON.parse(body);
    checkCatalog(value);
  } catch {
    throw new SiteFailure('invalid', 'The catalog index is malformed');
  }
  if (now - Date.parse(value.generatedAt) > staleAfter) throw new SiteFailure('unavailable', 'The catalog index is out of date');
  return value;
}

/** Repository facts as the index states them; the certificate decides what the card says. */
export const entryItem = (entry: IndexEntry): RepoItem => ({ id: entry.repositoryId, full_name: entry.fullName,
  owner: { id: entry.ownerId, login: entry.meta.ownerLogin }, stargazers_count: entry.stars, default_branch: entry.defaultBranch,
  private: false, created_at: entry.meta.createdAt });

/**
 * Verifies one index entry: the certificate at the stated commit must have
 * the stated digest and verify against fresh trust for the stated repository
 * and owner IDs. The card is built from the certificate, never from the index.
 */
export async function verifyEntry(entry: IndexEntry, trust: TrustSnapshot2, signal?: AbortSignal): Promise<Card | CandidateFailure> {
  const result = await verifyAt(entryItem(entry), entry.packageRoot, entry.certificateCommit, trust, signal, entry.certificateSha256);
  if ('verified' in result) result.listedBy = 'index';
  return result;
}
