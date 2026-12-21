import { join } from 'node:path';
import { check } from '../github';
import { verifyCertificate, type TrustSnapshot } from './certificate';
import type { Candidate } from './discovery';
import { inspectCandidate, type CertifiedRecord, type RepositorySlice } from './index';
import { privateDirectory, readPrivateFile, writePrivateFile } from './state';
import type { CertifiedCatalog } from '../../src/certified-catalog';

interface IndexState { version: 2; slices: Record<string, RepositorySlice>; floors: Record<string, number> }
export interface Scope { candidates: readonly Candidate[]; complete: boolean; issues: string[] }

function parseState(text: string): IndexState {
  const state = JSON.parse(text) as IndexState;
  // A damaged state file stops the run instead of being replaced by an empty one.
  check(state?.version === 2 && state.slices && typeof state.slices === 'object' && state.floors && typeof state.floors === 'object',
    'Invalid index state; restore or remove it deliberately');
  return state;
}

/**
 * Builds the certified index from the starred scope. One repository's failure
 * or an incomplete listing keeps the last verified state for the affected
 * repositories. Every record, including carried ones, is re-verified against
 * the current trust snapshot, so revocations always apply.
 */
export async function refreshCatalog(input: {
  scope: Scope; trust: TrustSnapshot; directory: string; inspect?: typeof inspectCandidate; read?: Parameters<typeof inspectCandidate>[3];
}) {
  const { scope, trust } = input;
  await privateDirectory(input.directory);
  const path = join(input.directory, 'sources.json');
  const stored = await readPrivateFile(path, 256 * 1024 * 1024);
  const state: IndexState = stored === undefined ? { version: 2, slices: {}, floors: {} } : parseState(stored);
  const inspect = input.inspect ?? inspectCandidate;
  const diagnostics = scope.issues.map(issue => `scope: ${issue}`);
  const slices: Record<string, RepositorySlice> = {};
  const stars = new Map(scope.candidates.map(candidate => [candidate.id, candidate.stargazers_count]));
  for (const candidate of scope.candidates) {
    const key = String(candidate.id);
    try {
      slices[key] = await inspect(candidate, trust, state.slices[key], input.read);
      diagnostics.push(...slices[key].diagnostics.map(item => `${candidate.full_name}: ${item}`));
    } catch (error) {
      diagnostics.push(`${candidate.full_name}: ${error instanceof Error ? error.message : 'unavailable'}; keeping the last verified state`);
      if (state.slices[key]) slices[key] = state.slices[key];
    }
  }
  for (const [key, slice] of Object.entries(state.slices)) {
    if (slices[key]) continue;
    // Only a complete listing can show that a repository left the scope.
    if (scope.complete) diagnostics.push(`${key}: no longer starred by the certification account`);
    else slices[key] = slice;
  }
  const selected = new Map<string, CertifiedRecord>();
  for (const slice of Object.values(slices)) {
    for (const record of slice.records) {
      const { id } = record.card;
      try {
        await verifyCertificate(record.envelope, { id: record.card.repositoryId, ownerId: slice.ownerId }, trust);
        check(record.confirmation.comment >= (state.floors[id] ?? 0), 'Certificate is older than the last indexed decision');
        const other = selected.get(id);
        if (other) diagnostics.push(`${id}: certified in several repositories; using the latest certification decision`);
        if (!other || record.confirmation.comment > other.confirmation.comment) selected.set(id, record);
      } catch (error) {
        diagnostics.push(`${id}: ${error instanceof Error ? error.message : 'rejected'}`);
      }
    }
  }
  const floors = { ...state.floors };
  for (const [id, record] of selected) floors[id] = Math.max(floors[id] ?? 0, record.confirmation.comment);
  const index: CertifiedCatalog = {
    version: 1, generatedAt: new Date().toISOString(), expiresAt: trust.expiresAt, discoveryComplete: scope.complete,
    cards: [...selected.values()].map(({ card }) => ({ ...card, stars: stars.get(card.repositoryId) ?? card.stars }))
      .sort((a, b) => b.stars - a.stars || a.id.localeCompare(b.id, 'en')),
  };
  await writePrivateFile(path, JSON.stringify({ version: 2, slices, floors } satisfies IndexState) + '\n');
  return { index, diagnostics };
}
