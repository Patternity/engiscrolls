import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { githubFixture, manyScrolls, serveGitHub } from './v31/browser-fixture';
import { designCredit } from '../src/credits';

test('public navigation, catalog controls, unknown scroll and specification', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (response.status() >= 400 && response.url().startsWith(new URL(page.url()).origin)) errors.push(response.url());
  });
  await serveGitHub(page, await githubFixture());
  await page.goto('./');
  await expect(page.getByRole('heading', { name: /Engineering knowledge/ })).toBeVisible();
  await page.getByRole('link', { name: 'Explore EngiScrolls' }).click();
  await expect(page.getByRole('link', { name: 'config-check title' })).toBeVisible();
  await page.getByRole('searchbox').fill('network');
  await page.getByRole('checkbox', { name: 'Research' }).check();
  await page.getByRole('button', { name: 'Reset filters' }).click();
  await expect(page.getByRole('searchbox')).toHaveValue('');
  await page.goto('./#/s/9999');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'EngiScroll not found' })).toBeVisible();
  await page.goto('./#/scroll/123/unpublished');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await page.getByRole('link', { name: 'Specification', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Load EngiScroll Onboarding' })).toHaveAttribute('href', /specification\/2\.0\.0\/onboarding\.md$/);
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
  const fixtures = manyScrolls(10);
  await serveGitHub(page, await githubFixture(fixtures));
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

test('package Markdown highlights code and suppresses active or remote media', async ({ page }) => {
  const readme = [
    '# Versioned document', '', '| Column |', '| --- |', '| Value |', '',
    '```javascript', 'const value = 2;', '```', '',
    '<script>alert(1)</script>', '', '<video src="https://example.invalid/video.mp4"></video>', '',
    '<iframe src="https://example.invalid/unsafe"></iframe>', '', '![Tracking](https://example.invalid/tracking.svg)', '',
    '[Unsafe](javascript:alert%281%29)',
  ].join('\n');
  await serveGitHub(page, await githubFixture([{ id: 501, repo: 'config-check', name: 'config-check', files: { 'README.md': readme } }]));
  const external: string[] = [];
  page.on('request', request => { if (request.url().includes('example.invalid')) external.push(request.url()); });
  await page.goto('./#/s/501');
  await expect(page.getByRole('table')).toBeVisible();
  await expect(page.locator('.package-document .hljs-keyword')).toHaveText('const');
  await expect(page.locator('.package-document script, .package-document iframe, .package-document img, .package-document video')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Unsafe', exact: true })).toHaveCount(0);
  expect(external).toEqual([]);
});

test('relative links in the published specification documents resolve', async ({ request, baseURL }) => {
  const documents = ['specification/2.0.0/README.md', 'specification/2.0.0/onboarding.md', 'specification/2.1.0/README.md',
    'specification/2.1.0/community-trust.md'];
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
  await page.goto('./');
  await expect(page.locator('.diagram-caption')).toContainText(`Spec ${newest}`);
  // A specification release must also document itself first on the Specification page.
  await page.goto('./#/specification');
  await expect(page.locator('.panel h2').first()).toHaveText(`Version ${newest}`);
});

test('every page credits the design from credits.json', async ({ page }) => {
  await serveGitHub(page, await githubFixture());
  // Wait for each page's own content: lazy routes load chunks through the fixture, which must finish before the test ends.
  const pages: [string, RegExp][] = [['./', /Engineering knowledge/], ['./#/catalog', /EngiScroll catalog/], ['./#/s/9999', /EngiScroll not found/],
    ['./#/specification', /Specification/], ['./#/about', /About/], ['./#/submit', /Submit an EngiScroll/]];
  for (const [route, heading] of pages) {
    await page.goto(route);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    const footer = page.getByRole('contentinfo');
    if (designCredit) {
      await expect(footer.getByRole('link', { name: designCredit.author, exact: true })).toHaveAttribute('href', designCredit.url);
      await expect(footer).toContainText(`Design by ${designCredit.author}`);
    } else {
      await expect(footer).not.toContainText('Design by');
    }
  }
});
