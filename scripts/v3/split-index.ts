import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CertifiedCatalog } from '../../src/certified-catalog';

const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('Provide verified index input and public output directory');
const catalog: CertifiedCatalog = JSON.parse(await readFile(input, 'utf8'));
// Publish each verified envelope beside its EngiScroll page and keep cards small.
for (const card of catalog.cards) {
  if (!card.envelope) continue;
  await mkdir(join(output, 'scroll', ...card.id.split('/')), { recursive: true });
  await writeFile(join(output, 'scroll', ...card.id.split('/'), 'certificate.json'), card.envelope);
  delete card.envelope;
}
if (catalog.cards.length <= 1000) {
  await writeFile(join(output, 'certified-catalog.json'), JSON.stringify(catalog) + '\n');
} else {
  const shards: string[] = [];
  await mkdir(join(output, 'certified-catalog'), { recursive: true });
  for (let offset = 0; offset < catalog.cards.length; offset += 1000) {
    const shard = `certified-catalog/${shards.length}.json`;
    await writeFile(join(output, shard), JSON.stringify(catalog.cards.slice(offset, offset + 1000)) + '\n');
    shards.push(shard);
  }
  const { cards: _, ...metadata } = catalog;
  await writeFile(join(output, 'certified-catalog.json'), JSON.stringify({ ...metadata, shards }) + '\n');
}
