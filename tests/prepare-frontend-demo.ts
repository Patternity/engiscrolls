import { cp, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Catalog } from '../src/model';
import type { Resolution } from '../src/resolution';
import { site } from '../src/community-model';
import { writeScrollPages } from '../scripts/scroll-pages';

const directory = join(resolve(process.argv[2] ?? '/tmp/engiscrolls-frontend/demo'), 'engiscrolls');
await mkdir(directory, { recursive: true });
await cp('dist', directory, { recursive: true });

async function mirror(path: string) {
  const url = new URL(path, site);
  if (!url.href.startsWith(site) || url.search || url.hash) throw new Error('Invalid fixture asset path');
  const response = await fetch(url, { signal: AbortSignal.timeout(20000), redirect: 'error' });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  const data = Buffer.from(await response.arrayBuffer());
  const name = join(directory, url.href.slice(site.length));
  await mkdir(resolve(name, '..'), { recursive: true });
  await writeFile(name, data);
  return data;
}

const catalog: Catalog = JSON.parse((await mirror('catalog.json')).toString());
const history: { releases: Resolution[] } = JSON.parse((await mirror('onboarding-history.json')).toString());
await Promise.all([mirror('community.json'), mirror('agent-only.json')]);
const current = new Set(catalog.scrolls.map(scroll => scroll.entry.source.revision));
catalog.history ??= history.releases.filter(item => !current.has(item.revision)).map(item => ({
  id: item.id, revision: item.revision, release: item.release, audience: 'general',
  archive: item.archive.slice(site.length), sha256: item.sha256,
  source: 'https://github.com/Patternity/engineering-scroll-authoring',
}));
const files = new Set(history.releases.map(item => item.archive.replace(/package\.zip$/, 'resolution.json')));
for (const scroll of catalog.scrolls) {
  if (!scroll.package) continue;
  const { archive, images } = scroll.package;
  for (const file of ['package.zip', 'resolution.json', 'inventory.json', 'SHA256SUMS']) files.add(archive.replace(/package\.zip$/, file));
  for (const image of Object.values(images)) files.add(image);
}
await Promise.all([...files].map(mirror));
await writeFile(join(directory, 'catalog.json'), JSON.stringify(catalog));
await writeScrollPages(directory);
console.log(directory);
