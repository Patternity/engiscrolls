import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { certifiedShardPaths, mergeCertifiedCatalog, type CertifiedCatalog } from '../src/certified-catalog';
import { buildCommunity } from './community';
import type { Catalog } from '../src/model';
import type { CommunitySnapshot } from '../src/community-model';

let catalog: Catalog = JSON.parse(await readFile('public/catalog.json', 'utf8'));
// After cutover the certified index lists the current entries; merge it so new sources get community data.
if (existsSync('public/certified-catalog.json')) {
  const certified: CertifiedCatalog & { shards?: unknown } = JSON.parse(await readFile('public/certified-catalog.json', 'utf8'));
  const shards = certifiedShardPaths(certified.shards);
  if (shards.length) certified.cards = (await Promise.all(shards.map(async shard => JSON.parse(await readFile('public/' + shard, 'utf8'))))).flat();
  catalog = mergeCertifiedCatalog(catalog, certified);
}
const fallback: CommunitySnapshot = { version: 1, generatedAt: new Date().toISOString(),
  projects: { status: 'unavailable', projects: [] }, repos: {}, authors: {}, byScroll: {} };
const snapshot = await buildCommunity(catalog).catch(() => fallback);
await writeFile('public/community.json', JSON.stringify(snapshot) + '\n');
console.log(`Community projects: ${snapshot.projects.status} (${snapshot.projects.projects.length}); source repositories: ${Object.keys(snapshot.repos).length}`);
