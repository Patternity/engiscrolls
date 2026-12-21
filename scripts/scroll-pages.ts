import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { certifiedShardPaths, mergeCertifiedCatalog, type CertifiedCatalog } from '../src/certified-catalog';
import type { Catalog, Scroll } from '../src/model';
import { scrollPath } from '../src/catalog';
import { onboardingId, type Resolution } from '../src/resolution';
import { githubDiscovery, scrollTopic } from '../src/community-model';

function escape(value: string) {
  return value.replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]!);
}

export async function scrollPage(template: string, scroll: Scroll) {
  if (scroll.entry.schemaVersion !== 2 || !scroll.package) return;
  const { entry, metadata, package: pkg } = scroll;
  const parent = pkg.archive.slice(0, -'package.zip'.length);
  const restricted = metadata.audience === 'agent-only';
  const title = restricted ? 'Agent Only EngiScroll' : escape(metadata.title);
  const href = (path: string) => escape(path);
  const content = `<main class="shell main"><header class="page-heading engineering-grid"><p class="eyebrow">EngiScroll · v${escape(metadata.version)}</p>
<h1>${title}</h1><p class="lead">${escape(metadata.summary)}</p></header>
<section class="panel" aria-label="Approved package"><dl><dt>EngiScroll version</dt><dd>${escape(metadata.version)}</dd>
<dt>Approved Git revision</dt><dd><a href="${href(entry.source.repository + '/commit/' + entry.source.revision)}">${entry.source.revision}</a></dd>
<dt>Archive SHA-256</dt><dd><code>${pkg.sha256}</code></dd>
<dt>Skill entrypoint inside the archive</dt><dd><code>${pkg.manifest.entrypoints.skill}</code></dd></dl>
<ul><li><a href="${href(pkg.archive)}">Approved package ZIP</a></li>
<li><a href="${href(parent + 'SHA256SUMS')}">Archive checksum</a></li>
<li><a href="${href(parent + 'inventory.json')}">Inventory JSON</a></li>
<li><a href="catalog.json">Catalog JSON</a></li>
<li><a href="agent-instructions.json">Agent instructions JSON</a></li>
<li><a href="${href(parent + 'resolution.json')}">Approved package metadata JSON</a></li>
<li><a href="onboarding.json">EngiScroll Onboarding metadata</a></li>
<li><a href="${href(githubDiscovery(await scrollTopic(entry.id)))}">Discover projects for this EngiScroll on GitHub</a></li></ul></section></main>`;
  return template.replace('<head>', '<head><base href="../../../">')
    .replace('<title>EngiScrolls</title>', () => `<title>${title} · EngiScrolls</title>`)
    .replace('<div id="root"></div>', () => `<div id="root">${content}</div>`);
}

export async function writeScrollPages(directory: string) {
  const template = readFileSync(join(directory, 'index.html'), 'utf8');
  const catalog: Catalog = JSON.parse(readFileSync(join(directory, 'catalog.json'), 'utf8'));
  for (const scroll of catalog.scrolls) {
    const page = await scrollPage(template, scroll);
    if (!page) continue;
    const target = join(directory, scrollPath(scroll.entry.id));
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, 'index.html'), page);
    const resolution = readFileSync(join(directory, scroll.package!.archive.replace(/package\.zip$/, 'resolution.json')), 'utf8');
    writeFileSync(join(target, 'package.json'), resolution);
    if (scroll.entry.id === onboardingId) writeFileSync(join(directory, 'onboarding.json'), resolution);
  }
  const certifiedFile = join(directory, 'certified-catalog.json');
  if (existsSync(certifiedFile)) {
    const certified: CertifiedCatalog & { shards?: unknown } = JSON.parse(readFileSync(certifiedFile, 'utf8'));
    const shards = certifiedShardPaths(certified.shards);
    if (shards.length) certified.cards = shards.flatMap(shard => JSON.parse(readFileSync(join(directory, shard), 'utf8')));
    for (const { certified: card } of mergeCertifiedCatalog(catalog, certified).scrolls) {
      if (!card) continue;
      const target = join(directory, scrollPath(card.id));
      mkdirSync(target, { recursive: true });
      writeFileSync(join(target, 'certificate-resolution.json'), JSON.stringify(card) + '\n');
      if (card.id === onboardingId) writeFileSync(join(directory, 'certified-onboarding.json'), JSON.stringify(card) + '\n');
      const path = join(target, 'index.html');
      if (existsSync(path)) continue;
      const title = card.audience === 'agent-only' ? 'Agent Only EngiScroll' : escape(card.title);
      const html = `<main class="shell main"><header class="page-heading"><h1>${title}</h1></header>
<p><a href="${escape(scrollPath(card.id) + 'certificate-resolution.json')}">Certified package metadata JSON</a></p>
<p><a href="${escape(card.certificate)}">Pinned certificate</a></p>
<p>Approved Git revision: <code>${escape(card.revision)}</code></p></main>`;
      writeFileSync(path, template.replace('<head>', '<head><base href="../../../">')
        .replace('<title>EngiScrolls</title>', () => `<title>${title} · EngiScrolls</title>`)
        .replace('<div id="root"></div>', () => `<div id="root">${html}</div>`));
    }
  }
  const packages = join(directory, 'packages', onboardingId);
  if (!existsSync(packages)) return;
  const releases: Resolution[] = [];
  for (const revision of readdirSync(packages).sort()) {
    if (!/^[a-f0-9]{40}$/.test(revision)) continue;
    for (const digest of readdirSync(join(packages, revision)).sort()) {
      if (!/^[a-f0-9]{64}$/.test(digest)) continue;
      const path = join(packages, revision, digest, 'resolution.json');
      if (existsSync(path)) releases.push(JSON.parse(readFileSync(path, 'utf8')));
    }
  }
  writeFileSync(join(directory, 'onboarding-history.json'), JSON.stringify({ version: 1, releases }) + '\n');
}
