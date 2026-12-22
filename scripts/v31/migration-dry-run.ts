import { decide } from './decide';
import { sha256 } from '../validate-package';
import type { TrustSnapshot2 } from '../../src/v31/core';

/**
 * Read-only migration dry run. For every active legacy entry of the frozen
 * public catalog it runs the 3.1 decision without signing or writing, and
 * compares the package files from one source archive with the approved legacy
 * inventory. Requester: the personal owner, or the maintainer account that
 * signed the first-party sources (it must still be a repository administrator).
 */
const catalogUrl = 'https://patternity.github.io/engiscrolls/catalog.json';
const firstPartySigner = { id: 49353940, login: 'LexxXell' };
const noRestrictions: TrustSnapshot2 = { version: 2, sequence: 1, generatedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  keys: [], revokedCertificates: [], revokedRevisions: [], suspensions: [], rejections: [] };

// The frozen legacy catalog is read once; the 3.1 client itself never contacts this host.
const catalogBytes = Buffer.from(await (await fetch(catalogUrl)).arrayBuffer());
if (catalogBytes.length > 2_000_000) throw new Error('Legacy catalog exceeds 2 MB');
const catalog = JSON.parse(catalogBytes.toString('utf8')) as{ scrolls: { entry: { id: string; owner: { githubId: number; login: string };
  source: { repositoryId: number; revision: string; packageRoot: string; repository: string } }; package: { inventory: { path: string; sha256: string }[] } }[] };
const rows = [];
for (const { entry, package: pkg } of catalog.scrolls) {
  const started = performance.now();
  // All five published sources are first-party: personal repositories of LexxXell or Patternity repositories it administers.
  const requester = [firstPartySigner.id, 249921293].includes(entry.owner.githubId) ? firstPartySigner : { id: entry.owner.githubId, login: entry.owner.login };
  const outcome = await decide({ request: { fullName: entry.source.repository.slice(19), revision: entry.source.revision, packageRoot: entry.source.packageRoot,
    repositoryId: entry.source.repositoryId, ownerId: entry.owner.githubId }, requestId: '0', requester, trust: noRestrictions, issuer: 'dry-run', token: process.env.GITHUB_TOKEN });
  const legacy = new Map(pkg.inventory.map(item => [item.path, item.sha256]));
  let inventoryMatches: boolean | string = 'not compared';
  if (outcome.state === 'issue') {
    const signed = JSON.parse(outcome.inventory.toString('utf8')) as { path: string; sha256: string }[];
    inventoryMatches = signed.length === legacy.size && signed.every(item => legacy.get(item.path) === item.sha256);
  }
  rows.push({ id: entry.id, revision: entry.source.revision.slice(0, 12), state: outcome.state,
    detail: outcome.state === 'issue' ? `${outcome.payload.release} ${outcome.payload.audience} warnings=${outcome.payload.warnings.join("; ") || "none"}` : `${(outcome as { code: string }).code}: ${(outcome as { message: string }).message}`,
    files: legacy.size, inventoryMatchesLegacy: inventoryMatches, inventorySha256: outcome.state === 'issue' ? outcome.payload.inventorySha256.slice(0, 16) : undefined,
    milliseconds: Math.round(performance.now() - started) });
}
// Superseded legacy revisions: eligibility only. 3.1 migrates current revisions; history stays in the frozen archive.
const history = (JSON.parse(catalogBytes.toString('utf8')) as { history: { id: string; revision: string; release: string }[] }).history;
for (const item of history) {
  const current = catalog.scrolls.find(scroll => scroll.entry.id === item.id)!.entry;
  const started = performance.now();
  const outcome = await decide({ request: { fullName: current.source.repository.slice(19), revision: item.revision, packageRoot: current.source.packageRoot,
    repositoryId: current.source.repositoryId, ownerId: current.owner.githubId }, requestId: '0', requester: firstPartySigner, trust: noRestrictions,
    issuer: 'dry-run', token: process.env.GITHUB_TOKEN });
  rows.push({ id: item.id, revision: item.revision.slice(0, 12), state: outcome.state, superseded: true,
    detail: outcome.state === 'issue' ? `${outcome.payload.release} ${outcome.payload.audience} warnings=${outcome.payload.warnings.join("; ") || "none"}` : `${(outcome as { code: string }).code}: ${(outcome as { message: string }).message}`,
    milliseconds: Math.round(performance.now() - started) });
}
console.log(JSON.stringify({ catalogSha256: sha256(catalogBytes), rows }, null, 2));
