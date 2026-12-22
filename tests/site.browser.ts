import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { unzipSync } from 'fflate';
import { readFile } from 'node:fs/promises';
import { promptBootstrap, onboardingId } from '../src/resolution';
import { schemaBase, type PackageManifest } from '../src/package-model';
import { markdown, revision, scroll } from './fixtures';

const realPublished = Boolean(process.env.ENGISCROLLS_EXPECT_AUTHORING);

test('public navigation, catalog controls, empty detail refresh and templates', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (response.status() >= 400 && response.url().startsWith(new URL(page.url()).origin)) errors.push(response.url());
  });
  if (!realPublished) await page.route('**/catalog.json', route => route.fulfill({ json: { schemaVersion: 1, scrolls: [] } }));
  await page.goto('./');
  await expect(page.getByRole('heading', { name: /Engineering knowledge/ })).toBeVisible();
  await page.getByRole('link', { name: 'Explore EngiScrolls' }).click();
  if (realPublished) await expect(page.getByRole('link', { name: 'EngiScroll Onboarding', exact: true })).toBeVisible();
  else await expect(page.getByRole('heading', { name: 'The registry is open' })).toBeVisible();
  await page.getByRole('searchbox').fill('network');
  await page.getByRole('checkbox', { name: 'Research' }).check();
  await page.getByRole('button', { name: 'Reset filters' }).click();
  await expect(page.getByRole('searchbox')).toHaveValue('');
  await page.goto('./#/scroll/123/unpublished');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'EngiScroll not found' })).toBeVisible();
  await page.getByRole('link', { name: 'Specification', exact: true }).click();
  const file = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download Markdown template' }).click();
  expect((await file).suggestedFilename()).toBe('SCROLL.md');
  await page.getByRole('link', { name: 'About', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Patternity meta repository' })).toHaveAttribute('href', 'https://github.com/Patternity/meta');
  expect(errors).toEqual([]);
});

test('new routes start at the top and browser history restores each scroll position', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 500 });
  await page.goto('./#/specification');
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  async function expectScroll(y: number) {
    await expect(page.getByRole('main')).toBeFocused();
    expect(await page.evaluate(() => new Promise<number>(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(window.scrollY)))))).toBe(y);
  }
  await page.evaluate(() => window.scrollTo(0, 250));
  expect(await page.evaluate(() => window.scrollY)).toBe(250);
  await nav.getByRole('link', { name: 'About' }).evaluate(link => (link as HTMLAnchorElement).click());
  await expect(page.getByRole('heading', { name: 'About EngiScrolls' })).toBeVisible();
  await expectScroll(0);
  await page.evaluate(() => window.scrollTo(0, 140));
  expect(await page.evaluate(() => window.scrollY)).toBe(140);
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'EngiScroll Specification' })).toBeVisible();
  await expectScroll(250);
  await page.goForward();
  await expect(page.getByRole('heading', { name: 'About EngiScrolls' })).toBeVisible();
  await expectScroll(140);
  await nav.getByRole('link', { name: 'Specification' }).evaluate(link => (link as HTMLAnchorElement).click());
  await expect(page.getByRole('heading', { name: 'EngiScroll Specification' })).toBeVisible();
  await expectScroll(0);
});

test('returning to the catalog restores the results pane position', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1100, height: 900 });
  const fixtures = Array.from({ length: 10 }, (_, index) => ({
    ...scroll,
    entry: { ...scroll.entry, id: `123/item-${index}` },
    metadata: { ...scroll.metadata, title: `Fixture ${index}` },
  }));
  await page.route('**/catalog.json', route => route.fulfill({ json: { schemaVersion: 1, scrolls: fixtures } }));
  await page.goto('./#/catalog');
  const results = page.getByRole('region', { name: 'Catalog results' });
  await expect(results.locator('.result')).toHaveCount(fixtures.length);
  const sidebar = page.getByRole('complementary', { name: 'Catalog filters' });
  const sidebarTop = (await sidebar.boundingBox())!.y;
  const pane = (await results.boundingBox())!;
  expect(pane.y + pane.height).toBeLessThan(900);
  await page.mouse.move(pane.x + pane.width / 2, pane.y + pane.height - 20);
  await page.mouse.wheel(0, 320);
  await expect.poll(() => results.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await expect.poll(async () => (await sidebar.boundingBox())!.y).toBeLessThan(sidebarTop);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await results.evaluate(el => { el.scrollTop = 320; });
  expect(await results.evaluate(el => el.scrollTop)).toBe(320);
  await page.getByRole('navigation').getByRole('link', { name: 'About' }).evaluate(link => (link as HTMLAnchorElement).click());
  await expect(page.getByRole('heading', { name: 'About EngiScrolls' })).toBeVisible();
  await page.goBack();
  await expect(results.locator('.result')).toHaveCount(fixtures.length);
  expect(await results.evaluate(el => el.scrollTop)).toBe(320);
  const category = sidebar.getByRole('group', { name: 'Category' });
  await page.setViewportSize({ width: 1100, height: 1200 });
  expect(await sidebar.evaluate(el => el.scrollHeight - el.clientHeight)).toBe(0);
  await page.setViewportSize({ width: 1100, height: 900 });
  await category.getByRole('button', { name: /Show .* more/ }).click();
  const filtersBox = (await sidebar.boundingBox())!;
  const resultsBox = (await results.boundingBox())!;
  expect(filtersBox.y).toBe(resultsBox.y);
  expect(filtersBox.height).toBe(resultsBox.height);
  await page.mouse.move(filtersBox.x + filtersBox.width / 2, filtersBox.y + filtersBox.height - 20);
  await page.mouse.wheel(0, 2000);
  await expect(category.getByRole('button', { name: 'Show fewer' })).toBeInViewport();
  await expect.poll(() => sidebar.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  expect(await results.evaluate(el => el.scrollTop)).toBe(320);
  const filtersScroll = await sidebar.evaluate(el => el.scrollTop);
  await page.mouse.move(resultsBox.x + resultsBox.width / 2, resultsBox.y + resultsBox.height - 20);
  await page.mouse.wheel(0, 2000);
  await expect.poll(() => results.evaluate(el => el.scrollTop)).toBeGreaterThan(320);
  expect(await sidebar.evaluate(el => el.scrollTop)).toBe(
    Math.min(filtersScroll, await sidebar.evaluate(el => el.scrollHeight - el.clientHeight)),
  );
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  await page.setViewportSize({ width: 390, height: 800 });
  expect(await sidebar.evaluate(el => getComputedStyle(el).overflowY)).toBe('visible');
  expect(await results.evaluate(el => getComputedStyle(el).overflowY)).toBe('visible');
  await results.locator('.result').last().scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
});

test('approved detail via isolated fixture, search, filters, sorting, exact copy/download and safe Markdown', async ({ page, context }) => {
  const content = markdown + '\n<script>alert(1)</script>\n\n[Unsafe](javascript:alert%281%29)\n\n![tracking](https://example.invalid/x.png)\n';
  const another = { ...scroll, entry: { ...scroll.entry, id: '123/other' }, metadata: { ...scroll.metadata, title: 'Another fixture', platforms: ['Windows'] } };
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.route('**/catalog.json', route => route.fulfill({ json: { schemaVersion: 1, scrolls: [{ ...scroll, markdown: content }, another] } }));
  await page.goto('./#/catalog');
  await expect(page.getByRole('link', { name: 'Another fixture' })).toBeVisible();
  await expect(page.locator('.result').first().getByRole('link', { name: /Fixture Author/ })).toHaveAttribute('href', '#/authors/123');
  await page.getByLabel('Sort').selectOption('title-desc');
  await expect(page.locator('.result h2').first()).toHaveText('Demo Fixture');
  await page.getByRole('checkbox', { name: 'Linux' }).check();
  await expect(page.getByRole('link', { name: 'Another fixture' })).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'Windows' }).check();
  await expect(page.getByRole('link', { name: 'Another fixture' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Demo Fixture' })).toBeVisible();
  const typeFilters = page.getByRole('group', { name: 'EngiScroll type' });
  await typeFilters.getByRole('button', { name: 'Show 4 more' }).click();
  await expect(typeFilters.getByRole('checkbox', { name: 'Auditing' })).toBeVisible();
  await typeFilters.getByRole('button', { name: 'Show fewer' }).click();
  await expect(typeFilters.getByRole('checkbox', { name: 'Auditing' })).toHaveCount(0);
  await page.getByRole('searchbox').fill('xyz');
  await expect(page.getByRole('heading', { name: 'No matching EngiScrolls' })).toBeVisible();
  await page.getByRole('button', { name: 'Reset filters' }).click();
  await page.getByRole('link', { name: 'Demo Fixture' }).click();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Demo Fixture' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'View Approved Revision' })).toHaveAttribute('href', 'https://github.com/example/demo/commit/' + revision);
  await expect(page.getByRole('link', { name: 'Unsafe' })).toHaveCount(0);
  await expect(page.locator('.document script, .document img')).toHaveCount(0);
  await page.getByRole('button', { name: 'Copy EngiScroll' }).click();
  await expect(page.getByRole('status')).toHaveText('Copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(content);
  const file = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download EngiScroll' }).click();
  const artifact = await file;
  expect(await readFile((await artifact.path())!, 'utf8')).toBe(content);
});

test('mobile layout, manifest generation and catalog retry', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('https://api.github.com/repos/example/demo', route => route.fulfill({
    json: { id: 456, full_name: 'example/demo', private: false, owner: { id: 123, login: 'example' } },
  }));
  await page.goto('./#/catalog');
  const submitLink = page.getByRole('banner').getByRole('link', { name: 'Submit', exact: true });
  await expect(submitLink).toHaveAttribute('href', '#/submit');
  await submitLink.click();
  await expect(page.getByRole('heading', { name: 'Submit an EngiScroll' })).toBeVisible();
  await expect(submitLink).toHaveCount(0);
  await page.getByLabel('GitHub repository').fill('https://github.com/example/demo');
  const commit = page.getByLabel('Source commit SHA');
  await commit.fill('main');
  await page.getByLabel('Proposed identifier slug').fill('demo');
  await page.getByRole('button', { name: 'Generate manifest' }).click();
  await expect(page.getByRole('alert')).toHaveText('Enter a full lowercase commit SHA.');
  await commit.fill(revision);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByLabel('Package root')).toHaveValue('.');
  await expect(page.getByLabel('Metadata path')).toHaveCount(0);
  await page.getByRole('button', { name: 'Generate manifest' }).click();
  await expect(page.getByRole('heading', { name: 'Generated manifest' })).toBeVisible();
  await expect(page.locator('pre')).toContainText('"id": "123/demo"');
  await expect(page.locator('pre')).toContainText('"packageRoot": "."');
  await page.getByLabel('Package root').clear();
  await expect(page.getByLabel('Metadata path')).toHaveValue('scroll.json');
  await expect(page.getByRole('heading', { name: 'Generated manifest' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Generate manifest' }).click();
  await expect(page.locator('pre')).toContainText('"metadataPath": "scroll.json"');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.route('**/catalog.json', route => route.fulfill({ status: 503 }));
  await page.goto('./#/catalog');
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('could not be loaded');
  await page.unroute('**/catalog.json');
  if (!realPublished) await page.route('**/catalog.json', route => route.fulfill({ json: { schemaVersion: 1, scrolls: [] } }));
  await page.getByRole('button', { name: 'Try again' }).click();
  if (realPublished) await expect(page.getByRole('link', { name: 'EngiScroll Onboarding', exact: true })).toBeVisible();
  else await expect(page.getByRole('heading', { name: 'The registry is open' })).toBeVisible();
});

test('real package distribution, versioned schemas, human documentation and approved skill', async ({ page, context, request }) => {
  test.skip(!realPublished, 'Requires the approved first-party package on the target deployment');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  for (const [family, version] of [['manifest', '1.0.0'], ['manifest', '2.0.0'], ['manifest', '2.1.0'], ['registry', '2'], ['execution', '1.0.0'], ['requirements', '1.0.0']]) {
    const response = await request.get(`./schemas/${family}/${version}/schema.json`);
    expect(response.ok()).toBeTruthy();
    expect((await response.json()).$id).toBe(`${schemaBase}${family}/${version}/schema.json`);
  }
  await page.goto('./scroll/249921293/engineering-scroll-authoring/');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'EngiScroll Onboarding' }).first()).toBeVisible();
  await expect(page.getByRole('table')).toBeVisible();
  await expect(page.getByRole('img', { name: 'From engineering evidence to a validated package' })).toBeVisible();
  const picture = page.getByRole('img', { name: 'From engineering evidence to a validated package' });
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  await expect(page.getByRole('link', { name: 'Maintainer self-approval' })).toBeVisible();
  const actions = page.getByRole('group', { name: 'EngiScroll actions' });
  await expect(actions.locator('button, a')).toHaveText(['Copy for Agent', 'Copy Link', 'Download Package', 'View Source']);
  await expect(actions.locator('.primary')).toHaveText('Copy for Agent');
  await expect(actions.getByRole('button', { name: 'Copy for Agent' }))
    .toHaveAccessibleDescription('Paste into your AI agent and describe your task.');
  await expect(page.getByRole('link', { name: 'View Source', exact: true })).toHaveAttribute('href', /github\.com\/Patternity\/engineering-scroll-authoring\/commit\/[a-f0-9]{40}$/i);
  await page.getByRole('button', { name: 'Agent Skill', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Download SKILL.md' })).toBeVisible();
  await page.getByRole('button', { name: 'Methodology', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Acceptance criteria' })).toBeVisible();
  await page.getByRole('button', { name: 'Files and checksums' }).click();
  const inventory = await request.get((await page.getByRole('link', { name: 'Inventory JSON' }).getAttribute('href'))!);
  expect(inventory.ok()).toBeTruthy();
  const approved: { path: string; size: number; sha256: string }[] = await inventory.json();
  const sum = await request.get((await page.getByRole('link', { name: 'Archive checksum' }).getAttribute('href'))!);
  const event = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download Package', exact: true }).click();
  const zip = await readFile((await (await event).path())!);
  const hash = createHash('sha256').update(zip).digest('hex');
  expect(await sum.text()).toBe(hash + '  package.zip\n');
  const contents = unzipSync(zip);
  expect(Object.keys(contents).sort()).toEqual(approved.map(file => file.path).sort());
  expect(contents['SKILL.md']).toBeDefined();
  for (const file of approved) {
    expect(contents[file.path].length).toBe(file.size);
    expect(createHash('sha256').update(contents[file.path]).digest('hex')).toBe(file.sha256);
  }
  await page.getByRole('button', { name: 'Copy Link' }).click();
  await expect(page.getByRole('status')).toHaveText('Copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url());
  const archive = await page.getByRole('link', { name: 'Download Package', exact: true })
    .evaluate((link: HTMLAnchorElement) => link.href);
  const approvedRevision = new URL(await page.getByRole('link', { name: 'View Source', exact: true }).getAttribute('href') ?? '')
    .pathname.split('/').at(-1);
  const inventoryUrl = new URL('inventory.json', archive).href;
  await page.getByRole('button', { name: 'Copy for Agent' }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(
    `${promptBootstrap(onboardingId)}\n\nUse EngiScroll Onboarding for my task. Retrieve or inspect the approved package at ${archive} (Git revision ${approvedRevision}). Verify its ZIP SHA-256 ${hash} and the extracted files against ${inventoryUrl}. Inspect requirements.json, establish the scope I authorize, and follow SKILL.md. Ask for my task or missing authorization before proceeding. Target EngiScroll ID: ${onboardingId}. Approved metadata with inventory SHA-256: ${new URL('resolution.json', archive).href}. Apply the official EngiScroll Feedback and project attribution instructions at https://patternity.github.io/engiscrolls/agent-instructions.json within my permissions.`,
  );
  expect(errors).toEqual([]);
});

test('version 2 Markdown highlights code and suppresses active or remote media', async ({ page }) => {
  const manifest: PackageManifest = {
    $schema: schemaBase + 'manifest/2.0.0/schema.json', schemaVersion: '2.0.0', id: 'demo',
    version: '1.0.0', title: 'Versioned Markdown Fixture', description: 'Check the Markdown renderer.',
    authors: ['Fixture Author'], license: 'MIT', type: 'Investigation', categories: ['Developer Tools'],
    entrypoints: { readme: 'README.md', agents: 'AGENTS.md', skill: 'SKILL.md', scroll: 'SCROLL.md' },
    requirements: 'requirements.json',
  };
  const entry = { ...scroll.entry, schemaVersion: 2,
    source: { repository: scroll.entry.source.repository, repositoryId: scroll.entry.source.repositoryId, revision, packageRoot: '.' } };
  const readme = [
    '# Versioned document', '', '| Column |', '| --- |', '| Value |', '',
    '```javascript', 'const value = 2;', '```', '',
    '<script>alert(1)</script>', '', '<video src="https://example.invalid/video.mp4"></video>', '',
    '<iframe src="https://example.invalid/unsafe"></iframe>', '', '![Tracking](https://example.invalid/tracking.svg)', '',
    '[Unsafe](javascript:alert%281%29)',
  ].join('\n');
  await page.route('**/catalog.json', route => route.fulfill({ json: { schemaVersion: 1, scrolls: [{
    ...scroll, entry, package: { manifest, readme, requirements: { operatingSystems: ['any'], architectures: ['any'],
      agentCapabilities: [], tools: [], network: 'none' }, skill: '# Skill', inventory: [], archive: 'packages/demo.zip',
      sha256: 'a'.repeat(64), images: {} },
  }] } }));
  const external: string[] = [];
  page.on('request', request => { if (request.url().includes('example.invalid')) external.push(request.url()); });
  await page.goto('./#/scroll/123/demo');
  await expect(page.getByRole('table')).toBeVisible();
  await expect(page.locator('.package-document .hljs-keyword')).toHaveText('const');
  await expect(page.locator('.package-document script, .package-document iframe, .package-document img, .package-document video')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Unsafe', exact: true })).toHaveCount(0);
  expect(external).toEqual([]);
});

test('shareable Scroll reveals approved assets with JavaScript disabled', async ({ browser, baseURL }) => {
  test.skip(!realPublished, 'Requires the approved first-party package on the target deployment');
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  try {
    const page = await context.newPage();
    await page.goto('./scroll/249921293/engineering-scroll-authoring/');
    await expect(page.getByRole('heading', { name: 'EngiScroll Onboarding' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Approved package ZIP' })).toHaveAttribute('href', /^packages\/.+\/package\.zip$/);
    const revision = page.getByRole('link', { name: /^[0-9a-f]{40}$/ });
    const sha = await revision.textContent();
    await expect(revision).toHaveAttribute('href', new RegExp('/commit/' + sha + '$'));
    await expect(page.getByText('SKILL.md', { exact: true })).toBeVisible();
    const checksum = await context.request.get(new URL((await page.getByRole('link', { name: 'Archive checksum' }).getAttribute('href'))!, baseURL).href);
    expect(checksum.ok()).toBeTruthy();
    await expect(page.getByText((await checksum.text()).split(' ')[0], { exact: true })).toBeVisible();
  } finally {
    await context.close();
  }
});

test('community discovery, stale data and stable numeric author profiles', async ({ page }) => {
  const author = { id: 123, login: 'public-author', kind: 'User', name: 'Public Author', bio: 'A project maintainer.',
    followers: 7, publicRepos: 3 };
  const linked = { id: 702, ownerId: 456, name: 'builder/example', description: 'Community-built utility',
    language: 'TypeScript', stars: 4, forks: 2, updated: '2025-01-03T00:00:00Z', license: 'MIT',
    topics: ['engiscrolls', 'engiscroll-123-demo'], issues: true, discussions: false };
  const source = { ...linked, id: scroll.entry.source.repositoryId, ownerId: 123,
    name: 'public-author/demo', stars: 100, discussions: true };
  await page.route('**/catalog.json', route => route.fulfill({ json: { schemaVersion: 1, scrolls: [scroll] } }));
  await page.route('**/community.json', route => route.fulfill({ json: {
    version: 1, generatedAt: '2025-01-03T00:00:00Z', projects: { status: 'partial', projects: [linked] },
    byScroll: { '123/demo': { status: 'available', projects: [linked] } },
    authors: { 123: author }, repos: { [scroll.entry.source.repositoryId]: source },
  } }));
  await page.goto('./#/community');
  await expect(page.getByRole('heading', { name: 'Community Projects' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'builder/example', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'builder', exact: true }).click();
  await expect(page).toHaveURL(/#\/authors\/456$/);
  await expect(page.getByRole('link', { name: 'builder/example' })).toHaveAttribute('href', 'https://github.com/builder/example');
  await page.goBack();
  await expect(page.getByText('GitHub results are incomplete.', { exact: false })).toBeVisible();
  await expect(page.getByText('Stale snapshot from', { exact: false })).toBeVisible();
  await page.getByRole('searchbox').fill('unrelated');
  await expect(page.getByText('No matching projects.')).toBeVisible();
  await page.getByRole('searchbox').clear();
  await page.getByRole('link', { name: scroll.metadata.title, exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Projects built with this EngiScroll' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Discussions', exact: true })).toHaveAttribute('href', 'https://github.com/public-author/demo/discussions');
  await expect(page.getByText('Source repository metrics · 100 stars · 2 forks')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Report a Problem' })).toHaveAttribute('href', /github\.com\/public-author\/demo\/issues\/new\?body=/);
  await expect(page.getByRole('link', { name: 'Author profile · @public-author' })).toHaveAttribute('href', '#/authors/123');
  await page.getByRole('link', { name: /Fixture Author/ }).click();
  await expect(page).toHaveURL(/#\/authors\/123$/);
  await expect(page.getByRole('heading', { name: 'Public Author' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'public-author/demo' })).toHaveAttribute('href', 'https://github.com/public-author/demo');
  await expect(page.getByRole('link', { name: scroll.metadata.title, exact: true })).toBeVisible();
});

test('public community surfaces link to GitHub without inventing results', async ({ page }) => {
  await page.goto('./#/community');
  await expect(page.getByRole('heading', { name: 'Community Projects' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Discover projects on GitHub' })).toHaveAttribute('href', /github\.com\/search\?.*topic%3Aengiscrolls/);
  test.skip(!realPublished, 'Requires the approved first-party package on the target deployment');
  await page.goto('./scroll/249921293/engineering-scroll-authoring/');
  await expect(page.getByRole('link', { name: 'Discover projects for this EngiScroll on GitHub' })).toHaveAttribute('href', /topic%3Aengiscroll-249921293-engineering-scroll-authoring/);
  await expect(page.getByRole('link', { name: 'Star on GitHub' })).toHaveAttribute('href', 'https://github.com/Patternity/engineering-scroll-authoring');
  await expect(page.getByRole('link', { name: 'Report a Problem' })).toHaveAttribute('href', /github\.com\/Patternity\/engineering-scroll-authoring\/issues\/new\?body=/);
  await expect(page.getByRole('link', { name: /Author profile/ })).toHaveAttribute('href', '#/authors/249921293');
  await page.locator('.page-heading').getByRole('link', { name: 'Patternity', exact: true }).click();
  await expect(page).toHaveURL(/#\/authors\/249921293$/);
  await expect(page.getByRole('link', { name: 'EngiScroll Onboarding', exact: true })).toBeVisible();
});

test('approved Onboarding metadata and a pinned target prompt are publicly discoverable', async ({ page, context, request }) => {
  test.skip(!realPublished, 'Requires the released Onboarding package');
  const current = await request.get('./onboarding.json');
  expect(current.ok()).toBe(true);
  const metadata = await current.json();
  expect(metadata.id).toBe(onboardingId);
  const catalog = await request.get('./catalog.json');
  expect(catalog.ok()).toBe(true);
  const approved = (await catalog.json()).scrolls.find((scroll: { entry: { id: string } }) => scroll.entry.id === onboardingId);
  expect(metadata.release).toBe(approved.metadata.version);
  expect(metadata.revision).toBe(approved.entry.source.revision);
  expect(metadata.skill).toBe('SKILL.md');
  expect(metadata.inventorySha256).toMatch(/^[a-f0-9]{64}$/);
  const inventory = await request.get(metadata.inventory);
  expect(inventory.ok()).toBe(true);
  expect(createHash('sha256').update(await inventory.body()).digest('hex')).toBe(metadata.inventorySha256);
  const history = await request.get('./onboarding-history.json');
  expect(history.ok()).toBe(true);
  expect((await history.json()).releases.some((item: { release: string }) => item.release === '1.0.2')).toBe(true);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('./scroll/49353940/linecore-led-games-scroll/');
  await page.getByRole('button', { name: 'Copy for Agent' }).click();
  const prompt = await page.evaluate(() => navigator.clipboard.readText());
  expect(prompt).toContain('https://patternity.github.io/engiscrolls/onboarding.json');
  expect(prompt).toContain('633ba56c9729ba1b066ee823509d57f062f14acf');
  expect(prompt).toContain('Target EngiScroll ID: 49353940/linecore-led-games-scroll');
  expect(prompt).toContain('Approved metadata with inventory SHA-256');
});

test('public Agent Only index and community policy are discoverable', async ({ request }) => {
  test.skip(!realPublished, 'Requires the public Agent Only index');
  const index = await request.get('./agent-only.json');
  expect(index.ok()).toBe(true);
  const records = await index.json();
  expect(records.version).toBe(1);
  expect(Array.isArray(records.history)).toBe(true);
  for (const record of [...records.scrolls, ...records.history]) {
    expect(record.audience).toBe('agent-only');
    expect(record.resolution).toContain(record.revision);
  }
  const policy = await request.get('./specification/2.1.0/community-trust.md');
  expect(policy.ok()).toBe(true);
  expect(await policy.text()).toContain('Automated validation confirms compliance');
});

test('relative links in the published specification documents resolve', async ({ request, baseURL }) => {
  const documents = ['specification/1.0.0.md', 'specification/2.0.0/README.md', 'specification/2.0.0/community.md',
    'specification/2.0.0/onboarding.md', 'specification/2.1.0/README.md', 'specification/2.1.0/community-trust.md'];
  const broken: string[] = [];
  for (const document of documents) {
    const url = new URL(document, baseURL);
    const response = await request.get(url.href);
    expect(response.ok(), document).toBe(true);
    for (const [, target] of (await response.text()).matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^(?:[a-z]+:|#)/i.test(target)) continue;
      const linked = new URL(target.split('#')[0], url);
      const resolved = await request.get(linked.href);
      // The preview server answers unknown paths with the SPA page, so an HTML
      // response for a non-HTML file is a missing file as well.
      const fallback = (resolved.headers()['content-type'] ?? '').includes('text/html') && !/(?:\.html|\/)$/.test(linked.pathname);
      if (!resolved.ok() || fallback) broken.push(`${document} → ${target}`);
    }
  }
  expect(broken).toEqual([]);
});

test('home caption and specification page follow the newest published specification', async ({ page }) => {
  const index = JSON.parse(await readFile('schemas/index.json', 'utf8')) as { manifest: string[] };
  const newest = [...index.manifest].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1)!;
  await page.route('**/catalog.json', route => route.fulfill({ json: { schemaVersion: 1, scrolls: [] } }));
  await page.goto('./');
  await expect(page.locator('.diagram-caption')).toContainText(`Spec ${newest}`);
  // A specification release must also document itself first on the Specification page.
  await page.goto('./#/specification');
  await expect(page.locator('.panel h2').first()).toHaveText(`Version ${newest}`);
});
