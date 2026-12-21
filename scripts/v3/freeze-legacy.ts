import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { Catalog } from '../../src/model';
import type { Resolution } from '../../src/resolution';
import { site } from '../../src/community-model';
import { readBody, check } from '../github';
import { sha256 } from '../validate-package';

const output = resolve(process.argv[2] ?? '');
check(process.argv[2] && output !== process.cwd(), 'Provide a separate legacy output directory');

async function asset(relative: string, maximum = 16 * 1024 * 1024) {
  const url = new URL(relative, site);
  check(url.href.startsWith(site) && !url.search && !url.hash &&
    url.href.slice(site.length) === relative && relative.split('/').every(part => /^[a-zA-Z0-9._-]+$/.test(part)),
  'Unexpected legacy asset path');
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000), redirect: 'error' });
  check(response.ok, `Could not freeze ${relative} (HTTP ${response.status})`);
  return readBody(response, maximum, 'Legacy asset exceeds size limit');
}
async function save(relative: string, bytes: Buffer) {
  const target = join(output, relative);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, bytes);
}
const data = await asset('catalog.json');
const catalog: Catalog = JSON.parse(data.toString('utf8'));
check(catalog.schemaVersion === 1 && Array.isArray(catalog.scrolls), 'Unknown legacy catalog');
const archives = [...catalog.scrolls.flatMap(item => item.package ? [{
  archive: item.package.archive, sha256: item.package.sha256, id: item.entry.id, revision: item.entry.source.revision,
}] : []), ...(catalog.history ?? [])];
for (const item of archives) {
  check(item.archive.startsWith(`packages/${item.id}/${item.revision}/${item.sha256}/`) &&
    item.archive.endsWith('/package.zip'), 'Legacy archive identity mismatch');
  const folder = item.archive.slice(0, -'package.zip'.length);
  const bytes = await asset(item.archive);
  check(sha256(bytes) === item.sha256, 'Legacy archive digest mismatch');
  const metadata = await asset(folder + 'resolution.json');
  const resolution: Resolution = JSON.parse(metadata.toString('utf8'));
  check(resolution.archive === site + item.archive && resolution.inventory === site + folder + 'inventory.json' &&
    resolution.id === item.id && resolution.revision === item.revision && resolution.sha256 === item.sha256, 'Legacy resolution mismatch');
  const inventory = await asset(folder + 'inventory.json', 64 * 1024);
  check(sha256(inventory) === resolution.inventorySha256, 'Legacy inventory mismatch');
  const sums = await asset(folder + 'SHA256SUMS', 1024);
  check(sums.toString('utf8') === item.sha256 + '  package.zip\n', 'Legacy checksum link mismatch');
  await save(item.archive, bytes);
  await save(folder + 'resolution.json', metadata);
  await save(folder + 'inventory.json', inventory);
  await save(folder + 'SHA256SUMS', sums);
}
for (const item of catalog.scrolls) {
  for (const image of Object.values(item.package?.images ?? {})) {
    check(/^packages\/[0-9]+\/[a-z0-9-]+\/[a-f0-9]{40}\/[a-f0-9]{64}\/image-[0-9]+\.svg$/.test(image), 'Invalid legacy image path');
    await save(image, await asset(image, 256 * 1024));
  }
}
for (const path of ['agent-only.json', 'community.json', 'onboarding.json', 'onboarding-history.json']) await save(path, await asset(path));
await save('catalog.json', data);
console.log(JSON.stringify({ active: catalog.scrolls.length, archives: archives.length, catalogSha256: sha256(data) }));
