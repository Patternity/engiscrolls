import { expect, test, type Page } from '@playwright/test';
import { createMessage, generateKey, readPrivateKey, sign } from 'openpgp';
import { createHash } from 'node:crypto';
import {
  canonical, delegationDomain, encodeEnvelope, inventoryBytes, payloadBytes, toBase64, trustAuthority, trustBytes, trustEnvelope,
  type CertificatePayload, type TrustSnapshot2,
} from '../src/v31/core';
import { readFileSync } from 'node:fs';

const root31 = JSON.parse(readFileSync(new URL('../scripts/trust/v31-root.json', import.meta.url), 'utf8'));
// Runs against a build made with VITE_ENGISCROLLS_MODE=v31; see docs/v31/RESULTS.md.
test.skip(!process.env.ENGISCROLLS_V31, 'Requires the 3.1 build');

const hash = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const head = 'b'.repeat(40);

async function fixture() {
  const make = async () => {
    const pair = await generateKey({ type: 'ecc', curve: 'ed25519Legacy', userIDs: [{ name: 'browser fixture' }] });
    const key = await readPrivateKey({ armoredKey: pair.privateKey });
    return { publicKey: pair.publicKey, fingerprint: key.getFingerprint().toUpperCase(),
      sign: async (bytes: Uint8Array) => sign({ message: await createMessage({ binary: bytes }), signingKeys: key, detached: true }) as Promise<string> };
  };
  const [rootKey, online, issuer] = await Promise.all([make(), make(), make()]);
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
  const certificate = async (id: number, name: string, audience: 'general' | 'agent-only') => {
    const manifest = Buffer.from(JSON.stringify({ id: name, version: '1.0.0', schemaVersion: '2.1.0', audience, authorship: audience === 'general' ? 'human' : 'agent',
      title: `${name} title`, description: `Summary of ${name}`, type: 'Implementation', categories: ['Developer Tools'], tags: ['fixture'], license: 'MIT' }));
    const readme = `# ${name}\n\nCertified README for ${name}.\n`;
    const inventory = Buffer.from(inventoryBytes([{ path: 'README.md', size: Buffer.byteLength(readme), sha256: hash(readme) },
      { path: 'scroll.json', size: manifest.length, sha256: hash(manifest) }]));
    const payload: CertificatePayload = { format: 'engiscroll-certificate', version: 2, certificateId: hash(name).slice(0, 32), issuer: 'auto',
      issuedAt: new Date(now - 1000).toISOString(), policy: 'automated-v1', decision: 'automated', level: 'automated-validation', repositoryId: id, ownerId: 900,
      packageRoot: '.', revision: hash('rev' + name).slice(0, 40), scrollId: name, release: '1.0.0', manifestVersion: '2.1.0', manifestSha256: hash(manifest),
      inventorySha256: hash(inventory), audience, authorship: audience === 'general' ? 'human' : 'agent', requesterId: 900, signerId: 900, warnings: [] };
    return { text: encodeEnvelope(payload, await issuer.sign(payloadBytes(payload)), manifest, inventory), readme, payload };
  };
  return { root: { ...root31, fingerprint: rootKey.fingerprint, publicKey: rootKey.publicKey }, trustText,
    general: await certificate(501, 'config-check', 'general'), agent: await certificate(502, 'ngscroll-helper', 'agent-only') };
}

async function serve(page: Page, data: Awaited<ReturnType<typeof fixture>>, options: { searchStatus?: number } = {}) {
  const requests: string[] = [];
  page.on('request', request => requests.push(request.url()));
  const repo = (id: number, name: string, stars: number) => ({ id, full_name: `author/${name}`, owner: { id: 900, login: 'author' }, stargazers_count: stars,
    default_branch: 'main', private: false, topics: ['engiscroll'] });
  const repos = [repo(501, 'config-check', 40), repo(502, 'ngscroll-ai-helper', 20), repo(503, 'unrelated', 10)];
  await page.route('https://api.github.com/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/search/repositories') {
      if (options.searchStatus) return route.fulfill({ status: options.searchStatus, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.ceil(Date.now() / 1000) + 60), 'access-control-allow-origin': '*', 'access-control-expose-headers': 'X-RateLimit-Remaining, X-RateLimit-Reset, Retry-After' }, json: {} });
      return route.fulfill({ json: { total_count: repos.length, incomplete_results: false, items: repos }, headers: { 'access-control-allow-origin': '*' } });
    }
    const byId = /^\/repositories\/(\d+)$/.exec(url.pathname);
    if (byId) return route.fulfill({ json: repos.find(item => item.id === Number(byId[1])), headers: { 'access-control-allow-origin': '*' } });
    if (url.pathname === '/repos/author/config-check') return route.fulfill({ json: repos[0], headers: { 'access-control-allow-origin': '*' } });
    if (/\/commits\/(HEAD|main)$/.test(url.pathname)) return route.fulfill({ json: { sha: head }, headers: { 'access-control-allow-origin': '*' } });
    return route.fulfill({ status: 404, json: {}, headers: { 'access-control-allow-origin': '*' } });
  });
  await page.route('https://raw.githubusercontent.com/**', async route => {
    const path = new URL(route.request().url()).pathname;
    const body = path.endsWith('/v31-snapshot.json') ? data.trustText
      : path.includes('/config-check/') && path.endsWith('ENGISCROLL.cert.json') ? data.general.text
      : path.includes('/ngscroll-ai-helper/') && path.endsWith('ENGISCROLL.cert.json') ? data.agent.text
      : path.includes('/config-check/') && path.endsWith('README.md') ? data.general.readme
      : path.includes('/config-check/') && path.endsWith('scroll.json') ? JSON.stringify({ id: 'config-check', version: '1.0.0' }) : undefined;
    return body === undefined ? route.fulfill({ status: 404, body: '404', headers: { 'access-control-allow-origin': '*' } })
      : route.fulfill({ body, headers: { 'access-control-allow-origin': '*' } });
  });
  // The pinned root is part of the build; tests replace it with the fixture root before the app reads it.
  await page.route('**/assets/views-*.js', async route => {
    const response = await route.fetch();
    let text = await response.text();
    text = text.replaceAll(root31.fingerprint, data.root.fingerprint).replaceAll(root31.publicKey.trimEnd(), data.root.publicKey.trimEnd());
    return route.fulfill({ response, body: text });
  });
  return requests;
}

test('3.1 catalog, direct page and Copy for Agent work from GitHub alone, per audience', async ({ page, context }) => {
  const data = await fixture();
  const requests = await serve(page, data);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('./#/catalog');
  const results = page.getByRole('region', { name: 'Catalog results' });
  await expect(results.getByRole('heading', { name: 'config-check title' })).toBeVisible();
  await expect(results.getByRole('heading', { name: 'ngscroll-helper title' })).toHaveCount(0);
  await expect(results.getByText(/1 verified EngiScroll among 3 GitHub candidates/)).toBeVisible();
  await expect(results.getByText(/1 candidates without a valid certificate were skipped/)).toBeVisible();
  await results.getByRole('button', { name: 'Copy for Agent' }).click();
  await expect(results.getByText('Copied', { exact: true })).toBeVisible();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toContain(`cli.ts consume 501 . ${head} ${hash(data.general.text)}`);
  expect(text).toContain(data.general.payload.revision);
  expect(text).toContain('Automated Validation (general)');
  await page.getByRole('button', { name: 'Agent Mode', exact: true }).click();
  await page.goto('./#/catalog');
  await expect(page.getByRole('heading', { name: 'ngscroll-helper title' })).toBeVisible();
  await page.getByRole('checkbox', { name: 'Agent Only' }).check();
  await expect(page.getByRole('heading', { name: 'config-check title' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Human Mode', exact: true }).click();
  await page.goto('./#/s/501');
  await expect(page.getByRole('heading', { name: 'config-check title', level: 1 })).toBeVisible();
  await expect(page.getByText('Certified README for config-check.')).toBeVisible();
  await expect(page.getByText(data.general.payload.inventorySha256)).toBeVisible();
  expect(requests.filter(url => /catalog\.json|starred|\/issues|\/installations/.test(url))).toEqual([]);
  // Switching mode re-filters verified results; it never repeats the Search request.
  expect(requests.filter(url => url.includes('/search/repositories'))).toHaveLength(1);
});

test('3.1 Submit shows the exact commit and command, and Search limits degrade honestly', async ({ page, context }) => {
  const data = await fixture();
  await serve(page, data, { searchStatus: 403 });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('./#/catalog');
  await expect(page.getByRole('alert')).toContainText("GitHub's rate limit was reached");
  await page.getByRole('navigation').getByRole('link', { name: 'Specification' }).click();
  await expect(page.getByRole('heading', { name: 'EngiScroll Specification' })).toBeVisible();
  await page.goto('./#/submit');
  await page.getByLabel('GitHub repository').fill('https://github.com/author/config-check');
  await page.getByRole('button', { name: 'Check repository' }).click();
  await expect(page.locator('dd code', { hasText: head })).toBeVisible();
  await expect(page.locator('pre')).toHaveText(`/certify author/config-check ${head} . 501 900`);
  await expect(page.getByText('author/config-check (ID 501, owner ID 900)')).toBeVisible();
  await page.getByRole('button', { name: 'Copy command' }).click();
  await expect(page.getByText('Copied', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`/certify author/config-check ${head} . 501 900`);
  await expect(page.getByRole('link', { name: 'EngiScrolls Certification GitHub App' })).toHaveAttribute('href', /installations\/new$/);
  await page.getByLabel('GitHub repository').fill('https://gitlab.com/author/x');
  await page.getByRole('button', { name: 'Check repository' }).click();
  await expect(page.getByRole('alert')).toContainText('public GitHub repository URL');
});

test('3.1 pages carry no registry-era copy, and legacy addresses open certified pages', async ({ page, context }) => {
  const data = await fixture();
  await serve(page, data);
  await page.route('**/catalog.json', route => route.fulfill({ json: { schemaVersion: 1, scrolls: [{
    entry: { id: '9001/config-check', source: { repository: 'https://github.com/author/config-check', repositoryId: 501, revision: 'a'.repeat(40) } },
    metadata: { audience: 'agent-only' } }] } }));
  const legacy = /curated registry|maintainers review|registry pull request|Catalog metadata unavailable|public registry|Open registry/;
  for (const route of ['./', './#/about']) {
    await page.goto(route);
    await expect(page.locator('main h1').first()).toBeVisible();
    expect(await page.locator('main').innerText(), route).not.toMatch(legacy);
  }
  await page.goto('./#/scroll/9001/config-check');
  await expect(page).toHaveURL(/#\/s\/501$/);
  await page.goto('./#/authors/9001');
  await expect(page).toHaveURL(/#\/catalog$/);
  await context.addInitScript(() => localStorage.setItem('engiscrolls-mode', 'agent'));
  await page.goto('./');
  await expect(page.locator('.terminal-welcome h1')).toBeVisible();
  expect(await page.locator('main').innerText()).not.toMatch(legacy);
});
