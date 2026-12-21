import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { TrustSnapshot } from './certificate';
import type { Candidate } from './discovery';
import { inspectCandidate, type RepositorySlice } from './index';
import type { CertifiedCatalog } from '../../src/certified-catalog';

interface RefreshState {
  version: 1;
  run: string;
  next: number;
  slices: Record<string, RepositorySlice>;
}

async function save(path: string, value: unknown) {
  const temp = path + '.' + randomUUID();
  try {
    await writeFile(temp, JSON.stringify(value) + '\n', { flag: 'wx', mode: 0o600 });
    await rename(temp, path);
  } finally { await rm(temp, { force: true }); }
}

async function read(path: string): Promise<RefreshState | undefined> {
  try {
    const state = JSON.parse(await readFile(path, 'utf8')) as RefreshState;
    if (state.version === 1 && state.slices && Number.isSafeInteger(state.next) && state.next >= 0) return state;
    throw new Error('Invalid index checkpoint');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
}

export async function refreshCatalog(input: {
  candidates: readonly Candidate[];
  complete: boolean;
  issues: string[];
  trust: TrustSnapshot;
  run: string;
  directory: string;
  inspect?: typeof inspectCandidate;
}) {
  if (!input.complete) throw new Error('Partial discovery; retain the previous published catalog: ' + input.issues.join('; '));
  await mkdir(input.directory, { recursive: true, mode: 0o700 });
  const pending = join(input.directory, 'pending.json');
  const previous = await read(join(input.directory, 'sources.json'));
  const progress = await read(pending);
  const state = progress?.run === input.run ? progress : { version: 1 as const, run: input.run, next: 0, slices: {} };
  const loader = input.inspect ?? inspectCandidate;
  const checkpointEvery = 64;
  let unavailable = false;
  for (let i = state.next; i < input.candidates.length; i++) {
    const candidate = input.candidates[i];
    const key = String(candidate.id);
    const slice = await loader(candidate, input.trust, previous?.slices[key]);
    if (slice.status === 'unavailable') {
      // Keep the checkpoint before this repository so a restart retries it.
      await save(pending, state);
      unavailable = true;
      break;
    }
    state.slices[key] = slice;
    state.next = i + 1;
    if (state.next % checkpointEvery === 0) await save(pending, state);
  }
  if (unavailable) throw new Error('A source is temporarily unavailable; retain the previous published catalog');
  const slices = Object.values(state.slices);
  const stars = new Map(input.candidates.map(candidate => [candidate.id, candidate.stargazers_count]));
  const index: CertifiedCatalog = {
    version: 1, generatedAt: new Date().toISOString(), expiresAt: input.trust.expiresAt, searchComplete: true,
    cards: slices.flatMap(slice => slice.cards).map(card => ({ ...card, stars: stars.get(card.repositoryId) ?? card.stars })).sort((a, b) => b.stars - a.stars || a.id.localeCompare(b.id, 'en')),
  };
  if (new Set(index.cards.map(card => card.id)).size !== index.cards.length)
    throw new Error('Ambiguous certificate IDs across repository slots');
  await save(join(input.directory, 'sources.json'), state);
  await rm(pending, { force: true });
  return { index, diagnostics: slices.flatMap(slice => slice.diagnostics) };
}
