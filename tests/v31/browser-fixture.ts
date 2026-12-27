import type { Page } from '@playwright/test';
import { createMessage, generateKey, readPrivateKey, sign } from 'openpgp';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  canonical, delegationDomain, encodeEnvelope, inventoryBytes, payloadBytes, toBase64, trustAuthority, trustBytes, trustEnvelope,
  type CertificatePayload, type TrustSnapshot2,
} from '../../src/v31/core';
import { schemaBase } from '../../src/package-model';
import type { CatalogIndex, IndexEntry } from '../../src/v32/catalog-index';

/** The site's pinned root; tests swap it for a throwaway root inside the served JavaScript. */
const pinnedRoot = JSON.parse(readFileSync(new URL('../../scripts/trust/v31-root.json', import.meta.url), 'utf8'));
export const hash = (data: string | Buffer | Uint8Array) => createHash('sha256').update(data).digest('hex');
/** Commit B that holds every fixture certificate. */
export const head = 'b'.repeat(40);

export interface FixtureScroll {
  id: number; repo: string; name: string; audience?: 'general' | 'agent-only'; stars?: number; createdAt?: string;
  manifest?: Record<string, unknown>; files?: Record<string, string>; operatingSystems?: string[]; warnings?: string[];
  /** 3.3: certify without an author signature. */
  policy?: 'automated-v2';
}

export const defaultScrolls: FixtureScroll[] = [
  { id: 501, repo: 'config-check', name: 'config-check', stars: 40, operatingSystems: ['Linux'], manifest: { difficulty: 'Beginner', tags: ['fixture'] } },
  { id: 502, repo: 'ngscroll-ai-helper', name: 'ngscroll-helper', audience: 'agent-only', stars: 20 },
];

const signer = async (name: string) => {
  const pair = await generateKey({ type: 'ecc', curve: 'ed25519Legacy', userIDs: [{ name }] });
  const key = await readPrivateKey({ armoredKey: pair.privateKey });
  return { publicKey: pair.publicKey, fingerprint: key.getFingerprint().toUpperCase(),
    sign: async (bytes: Uint8Array) => sign({ message: await createMessage({ binary: bytes }), signingKeys: key, detached: true }) as Promise<string> };
};

/** Signs trust and one Certificate 2 per scroll with throwaway keys. */
export async function githubFixture(scrolls: FixtureScroll[] = defaultScrolls) {
  const [rootKey, online, issuer] = await Promise.all([signer('root'), signer('snapshot'), signer('issuer')]);
  const now = Date.now();
  const content = { version: 2 as const, keys: [{ issuer: 'auto', fingerprint: issuer.fingerprint, publicKey: issuer.publicKey,
    validFrom: new Date(now - 3600_000).toISOString(), validUntil: new Date(now + 86400_000).toISOString(), levels: ['automated-validation'], formats: [2] }],
  revokedCertificates: [], revokedRevisions: [], suspensions: [], rejections: [] };
  const delegation = { version: 1, generatedAt: new Date(now - 3600_000).toISOString(), expiresAt: new Date(now + 86400_000).toISOString(),
    authority: await trustAuthority(content), keys: [{ fingerprint: online.fingerprint, publicKey: online.publicKey }] };
  const delegationBytes = new TextEncoder().encode(delegationDomain + canonical(delegation) + '\n');
  const trust: TrustSnapshot2 = { ...content, sequence: 1, generatedAt: new Date(now - 60_000).toISOString(), expiresAt: new Date(now + 3600_000).toISOString() };
  const trustText = trustEnvelope(trust, await online.sign(trustBytes(trust)),
    JSON.stringify({ message: toBase64(delegationBytes), signature: await rootKey.sign(delegationBytes) }) + '\n');
  const certified = await Promise.all(scrolls.map(async (scroll, index) => {
    const audience = scroll.audience ?? 'general';
    const authorship = audience === 'general' ? 'human' : 'agent';
    const manifest = JSON.stringify({ $schema: schemaBase + 'manifest/2.1.0/schema.json', schemaVersion: '2.1.0', id: scroll.name, version: '1.0.0',
      title: `${scroll.name} title`, description: `Summary of ${scroll.name}`, authors: ['Fixture Author'], license: 'MIT', type: 'Implementation',
      categories: ['Developer Tools'], audience, authorship, entrypoints: { readme: 'README.md', scroll: 'SCROLL.md', skill: 'SKILL.md', agents: 'AGENTS.md' },
      requirements: 'requirements.json', ...scroll.manifest });
    const files: Record<string, string> = {
      'scroll.json': manifest,
      'requirements.json': JSON.stringify({ schemaVersion: '1.0.0', operatingSystems: scroll.operatingSystems ?? ['any'], architectures: ['any'], network: 'none' }),
      'README.md': `# ${scroll.name}\n\nCertified README for ${scroll.name}.\n`,
      'SCROLL.md': `# Method\n\nInspect the input of ${scroll.name}.\n`,
      'SKILL.md': `---\nname: ${scroll.name}\ndescription: Fixture skill.\n---\n\nFollow SCROLL.md.\n`,
      'AGENTS.md': '# Scope\n\nRead only.\n',
      ...scroll.files,
    };
    const inventory = Buffer.from(inventoryBytes(Object.entries(files).map(([path, text]) => ({ path, size: Buffer.byteLength(text), sha256: hash(text) }))
      .sort((a, b) => a.path < b.path ? -1 : 1)));
    const revision = hash('revision ' + scroll.name).slice(0, 40);
    const payload: CertificatePayload = { format: 'engiscroll-certificate', version: 2, certificateId: hash(scroll.name).slice(0, 32), issuer: 'auto',
      issuedAt: new Date(now - 1000 - index * 10_000).toISOString(), policy: scroll.policy ?? 'automated-v1', decision: 'automated', level: 'automated-validation',
      repositoryId: scroll.id, ownerId: 900, packageRoot: '.', revision, scrollId: scroll.name, release: '1.0.0', manifestVersion: '2.1.0',
      manifestSha256: hash(manifest), inventorySha256: hash(inventory), audience, authorship, requesterId: 900, ...(!scroll.policy && { signerId: 900 }),
      warnings: scroll.warnings ?? [] };
    const text = encodeEnvelope(payload, await issuer.sign(payloadBytes(payload)), Buffer.from(manifest), inventory);
    return { scroll, payload, text, files, revision };
  }));
  return { root: { ...pinnedRoot, fingerprint: rootKey.fingerprint, publicKey: rootKey.publicKey }, trustText, certified };
}

export type GitHubFixture = Awaited<ReturnType<typeof githubFixture>>;

/** A 3.2 catalog index for the fixture, listing every certified scroll at commit B. */
export function fixtureIndex(data: GitHubFixture, change: (entry: IndexEntry, index: number) => IndexEntry = entry => entry,
  generatedAt = new Date().toISOString()): CatalogIndex {
  const entries = data.certified.map(({ scroll, payload, text, files }, index) => change({ repositoryId: scroll.id, ownerId: 900,
    fullName: `author/${scroll.repo}`, packageRoot: '.', defaultBranch: 'main', stars: scroll.stars ?? 1, certificateCommit: head,
    certificateSha256: hash(text), certificateBlob: hash('blob ' + text).slice(0, 40), certificateId: payload.certificateId, revision: payload.revision,
    meta: { id: payload.scrollId, title: `${scroll.name} title`, summary: `Summary of ${scroll.name}`, version: payload.release, type: 'Implementation',
      categories: ['Developer Tools'], tags: [], platforms: JSON.parse(files['requirements.json']).operatingSystems, audience: payload.audience,
      authorship: payload.authorship, authors: ['Fixture Author'], license: 'MIT', ownerLogin: 'author', createdAt: scroll.createdAt ?? '2026-01-01T00:00:00Z',
      issuedAt: payload.issuedAt } }, index));
  return { format: 'engiscrolls-catalog', version: 1, generatedAt, trustSequence: 1, trustAuthority: 'a'.repeat(64), logEntries: entries.length,
    entries: entries.sort((a, b) => b.stars - a.stars) };
}
const cors = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'X-RateLimit-Remaining, X-RateLimit-Reset, Retry-After' };

/** Serves GitHub Search, REST and raw content for the fixture, plus one candidate without a certificate. */
export async function serveGitHub(page: Page, data: GitHubFixture, options: { searchStatus?: number; tamper?: string; index?: CatalogIndex;
  /** Owner of a trust location that does not exist (yet), so the next pinned location must serve. */
  missingTrustOwner?: string } = {}) {
  const requests: string[] = [];
  page.on('request', request => requests.push(request.url()));
  const repo = (id: number, name: string, stars: number, createdAt = '2026-01-01T00:00:00Z') => ({ id, full_name: `author/${name}`,
    owner: { id: 900, login: 'author' }, stargazers_count: stars, default_branch: 'main', private: false, topics: ['engiscroll'], created_at: createdAt });
  const repos = [...data.certified.map(({ scroll }) => repo(scroll.id, scroll.repo, scroll.stars ?? 1, scroll.createdAt)), repo(9999, 'unrelated', 0)]
    .sort((a, b) => b.stargazers_count - a.stargazers_count);
  // The 3.2 catalog index; without one the site falls back to GitHub Search, as 3.1 tests expect.
  await page.route('https://api.engiscrolls.dev/**', route => options.index && new URL(route.request().url()).pathname === '/v1/catalog.json'
    ? route.fulfill({ json: options.index, headers: cors }) : route.fulfill({ status: 404, body: 'Not Found', headers: cors }));
  await page.route('https://api.github.com/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/search/repositories') {
      if (options.searchStatus) return route.fulfill({ status: options.searchStatus, json: { message: 'rate limit' },
        headers: { ...cors, 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.ceil(Date.now() / 1000) + 60) } });
      const page = Number(url.searchParams.get('page') ?? 1);
      const size = Number(url.searchParams.get('per_page') ?? 24);
      return route.fulfill({ json: { total_count: repos.length, incomplete_results: false, items: repos.slice((page - 1) * size, page * size) }, headers: cors });
    }
    const byId = /^\/repositories\/(\d+)$/.exec(url.pathname);
    const byName = /^\/repos\/author\/([^/]+)$/.exec(url.pathname);
    const found = byId ? repos.find(item => item.id === Number(byId[1])) : byName ? repos.find(item => item.full_name === 'author/' + byName[1]) : undefined;
    if (found) return route.fulfill({ json: found, headers: cors });
    const commit = /^\/(?:repositories\/(\d+)|repos\/author\/([^/]+))\/commits\/[^/]+$/.exec(url.pathname);
    if (commit) {
      const owner = commit[1] ? repos.find(item => item.id === Number(commit[1])) : repos.find(item => item.full_name === 'author/' + commit[2]);
      return route.fulfill({ json: { sha: head, html_url: `https://github.com/${owner?.full_name ?? 'author/unknown'}/commit/${head}`, committer: { login: 'author' },
        commit: { verification: { verified: true } } }, headers: cors });
    }
    return route.fulfill({ status: 404, json: {}, headers: cors });
  });
  await page.route('https://raw.githubusercontent.com/**', async route => {
    const path = new URL(route.request().url()).pathname;
    let body: string | undefined;
    if (path.endsWith('/v31-snapshot.json') && !(options.missingTrustOwner && path.startsWith(`/${options.missingTrustOwner}/`))) body = data.trustText;
    for (const item of data.certified) {
      const prefix = `/author/${item.scroll.repo}/`;
      if (!path.startsWith(prefix)) continue;
      const [ref, ...rest] = path.slice(prefix.length).split('/');
      const file = rest.join('/');
      if (file === 'ENGISCROLL.cert.json' && (ref === 'HEAD' || ref === head)) body = item.text;
      else if (ref === item.revision && file in item.files) body = options.tamper === file ? item.files[file] + 'tampered' : item.files[file];
    }
    return body === undefined ? route.fulfill({ status: 404, body: '404: Not Found', headers: cors }) : route.fulfill({ body, headers: cors });
  });
  await page.route(/\/assets\/[^/]+\.js$/, async route => {
    const response = await route.fetch();
    const text = await response.text();
    if (!text.includes(pinnedRoot.fingerprint)) return route.fulfill({ response, body: text });
    return route.fulfill({ response, body: text.replaceAll(pinnedRoot.fingerprint, data.root.fingerprint).replaceAll(pinnedRoot.publicKey.trimEnd(), data.root.publicKey.trimEnd()) });
  });
  return requests;
}

/** Many general scrolls, for layouts that need a long result list. */
export const manyScrolls = (count: number): FixtureScroll[] => Array.from({ length: count }, (_, index) =>
  ({ id: 7000 + index, repo: `scroll-${index}`, name: `scroll-${String(index).padStart(2, '0')}`, stars: count - index }));
