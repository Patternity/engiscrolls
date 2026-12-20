import { expect, test } from '@playwright/test';
import type { Catalog, PackageEntry, Scroll } from '../src/model';
import type { CommunitySnapshot } from '../src/community-model';
import { agentPrompt } from '../src/resolution';
import { schemaBase } from '../src/package-model';
import { scroll } from './fixtures';
import { scrollPage } from '../scripts/scroll-pages';

const repository = 'https://github.com/fixture/ngscroll-ai-configuration';
const entry: PackageEntry = { schemaVersion: 2, id: '123/agent-fixture', owner: { githubId: 123, login: 'fixture' },
  source: { packageRoot: '.', repository, repositoryId: 701, revision: 'd'.repeat(40) } };
const agentFixture: Scroll = { ...scroll, entry, epoch: 7, approvalType: 'agent-policy',
  approval: 'https://github.com/fixture/registry/pull/7',
  validation: { automated: true, humanReviewed: false, independentlyVerified: false },
  metadata: { ...scroll.metadata, title: 'Configuration inspection', id: 'agent-fixture',
    authorship: 'agent', audience: 'agent-only', specVersion: '2.1.0', categories: ['Agent Fixture'], version: '1.1.0' },
  package: { manifest: { $schema: schemaBase + 'manifest/2.1.0/schema.json', schemaVersion: '2.1.0',
    audience: 'agent-only', authorship: 'agent', id: 'agent-fixture', title: 'Configuration inspection',
    description: 'Inspect fixture configuration.', license: 'MIT', authors: ['Fixture Author'],
    type: 'Investigation', categories: ['Agent Fixture'], version: '1.1.0', requirements: 'requirements.json',
    entrypoints: { readme: 'README.md', agents: 'AGENTS.md', scroll: 'SCROLL.md', skill: 'SKILL.md' } },
  requirements: { operatingSystems: ['any'], architectures: ['any'], agentCapabilities: ['Inspect files'], tools: [], network: 'none' },
  readme: '# Configuration inspection\n\nInspect the supplied configuration file.', skill: '# Inspection skill', inventory: [],
  archive: 'packages/fixture/package.zip', sha256: 'e'.repeat(64), images: {} }
};
const generalFixture: Scroll = { ...scroll, epoch: 3, metadata: { ...scroll.metadata, audience: 'general',
  authorship: 'agent', title: 'General inspection' } };
const catalog: Catalog = { schemaVersion: 1, scrolls: [agentFixture, generalFixture], history: [{
  id: entry.id, revision: 'c'.repeat(40), release: '1.0.0', epoch: 2, audience: 'agent-only',
  archive: 'packages/fixture-old/package.zip', sha256: 'f'.repeat(64), source: repository,
}] };
const community: CommunitySnapshot = { version: 1, generatedAt: '2026-01-03T00:00:00Z',
  projects: { status: 'unavailable', projects: [] }, repos: { 701: {
    id: 701, ownerId: 123, name: 'fixture/ngscroll-ai-configuration', stars: 17, forks: 0,
    issues: true, discussions: false, topics: [], description: null, language: null, updated: '', license: null,
  } }, authors: {}, byScroll: {} };

test('audience isolation, shared controls, terminal filters and persistence', async ({ page }) => {
  await page.route('**/catalog.json', route => route.fulfill({ json: catalog }));
  await page.route('**/community.json', route => route.fulfill({ json: community }));
  await page.goto('./#/catalog');
  const results = page.getByRole('region', { name: 'Catalog results' });
  await expect(results.getByText('General inspection')).toBeVisible();
  await expect(results.getByText('Configuration inspection')).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: 'Agent Only' })).toHaveCount(0);
  await expect(page.getByText('Agent Fixture', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Sort' })).toHaveValue('popular');
  await page.getByRole('searchbox').fill('inspection');
  await page.getByRole('combobox', { name: 'Sort' }).selectOption('updated');
  const modeEntry = page.getByRole('button', { name: 'Agent Mode', exact: true });
  await expect(modeEntry).toHaveText('');
  await expect(modeEntry.locator('svg')).toBeVisible();
  await expect(page.getByRole('link', { name: 'EngiScrolls', exact: true })).toHaveAttribute('href', '#/');
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const bounds = await page.locator('.brand-lockup').evaluate(lockup => {
    const range = document.createRange();
    const text = lockup.querySelector('.brand-wordmark')!.firstChild!;
    range.setStart(text, 8);
    range.setEnd(text, 10);
    const letters = range.getBoundingClientRect();
    const icon = lockup.querySelector('svg')!.getBoundingClientRect();
    return { left: letters.left, right: letters.right, top: letters.top,
      iconCenter: icon.left + icon.width / 2, iconBottom: icon.bottom };
  });
  expect(bounds.iconCenter).toBeGreaterThan(bounds.left);
  expect(bounds.iconCenter).toBeLessThan(bounds.right);
  expect(Math.abs(bounds.iconBottom - bounds.top)).toBeLessThanOrEqual(6);
  await modeEntry.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Human Mode', exact: true })).toBeFocused();
  await expect(page).toHaveURL(/#\/catalog$/);
  await expect(page.getByRole('searchbox')).toHaveValue('inspection');
  await expect(page.getByRole('combobox', { name: 'Sort' })).toHaveValue('updated');
  await expect(results.getByText('General inspection')).toBeVisible();
  await expect(results.getByText('Configuration inspection')).toBeVisible();
  await expect(results.getByText('17 repository stars')).toBeVisible();
  await expect(results.getByText('Repository stars unavailable')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /Agent Fixture/ })).toBeVisible();
  await page.getByRole('checkbox', { name: 'Agent Only', exact: true }).check();
  await expect(results.getByText('General inspection')).toHaveCount(0);
  await page.getByRole('button', { name: 'Human Mode', exact: true }).click();
  await page.getByRole('button', { name: 'Agent Mode', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'Agent Only', exact: true })).not.toBeChecked();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Human Mode', exact: true })).toBeVisible();
  await page.getByRole('region', { name: 'Catalog results' }).focus();
  await page.keyboard.press('/');
  await expect(page.getByRole('searchbox')).toBeFocused();
  await page.getByRole('navigation').getByRole('link', { name: 'Home', exact: true }).click();
  await page.goBack();
  await expect(page.locator('.terminal-directory')).toBeVisible();
  await page.goForward();
  await expect(page.locator('.terminal-welcome')).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('.terminal-cursor')).toHaveCSS('animation-name', 'none');
});

test('direct Agent Only links open the invitation and reveal pinned package evidence only after switching', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.route('**/catalog.json', route => route.fulfill({ json: catalog }));
  await page.route('**/community.json', route => route.fulfill({ json: community }));
  const template = await (await page.request.get('./')).text();
  const fallback = (await scrollPage(template, agentFixture))!;
  expect(fallback).not.toContain(agentFixture.metadata.title);
  await page.route('**/scroll/123/agent-fixture/', route => route.fulfill({ contentType: 'text/html', body: fallback }));
  await page.goto('./scroll/123/agent-fixture/');
  await expect(page.getByRole('heading', { name: 'Agent Only EngiScroll' })).toBeVisible();
  await expect(page.getByText('Configuration inspection', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Switch to Agent Mode' }).click();
  await expect(page.getByRole('heading', { name: 'Configuration inspection', exact: true }).first()).toBeVisible();
  await expect(page.getByText('Automated Validation', { exact: false }).first()).toBeVisible();
  await expect(page.getByText('Human Reviewed', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Independently Verified', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Community trust policy' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Repository Issues' })).toHaveAttribute('href', repository + '/issues');
  await page.getByText('Retained revisions (1)').click();
  await expect(page.getByRole('link', { name: 'Download ZIP' })).toHaveAttribute('href', /fixture-old\/package\.zip$/);
  await expect(page.getByRole('link', { name: 'Download Package' })).toHaveAttribute('href', /fixture\/package\.zip$/);
  await expect(page.getByRole('link', { name: 'View Source', exact: true })).toHaveAttribute('href', repository + '/commit/' + entry.source.revision);
  await page.getByRole('button', { name: 'Copy for Agent' }).click();
  const base = await page.evaluate(() => document.baseURI);
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(agentPrompt(agentFixture, base));
  await page.getByRole('button', { name: 'Copy Link' }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('/scroll/123/agent-fixture/');
  await page.getByRole('button', { name: 'Human Mode', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Agent Only EngiScroll' })).toBeVisible();
});

test('Agent Only empty state and both mobile interfaces fit a 360px viewport', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.route('**/catalog.json', route => route.fulfill({ json: { ...catalog, scrolls: [generalFixture] } }));
  await page.goto('./#/submit');
  const robot = page.getByRole('button', { name: 'Agent Mode', exact: true }).locator('svg');
  await expect(robot).toBeInViewport({ ratio: 1 });
  await page.goto('./#/catalog');
  await expect(page.getByText('General inspection')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.getByRole('button', { name: 'Agent Mode', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Agent Only', exact: true }).check();
  await expect(page.getByRole('heading', { name: 'No Agent Only publications' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test('robot gestures pause near the pointer and respect reduced motion', async ({ browser, baseURL }) => {
  for (const [gesture, random] of [['hop', .1], ['wave', .5], ['step', .9]] as const) {
    const page = await browser.newPage({ baseURL, viewport: { width: 1200, height: 900 } });
    try {
      await page.clock.install();
      await page.addInitScript(value => { Math.random = () => value; }, random);
      await page.goto('./#/about');
      const robot = page.getByRole('button', { name: 'Agent Mode', exact: true });
      const bounds = (await robot.boundingBox())!;
      const near = { x: bounds.x + bounds.width + 20, y: bounds.y + bounds.height / 2 };
      await page.mouse.move(near.x, near.y);
      await expect(robot).toHaveAttribute('data-pointer-near', '');
      await page.clock.fastForward(31000);
      await expect(robot).not.toHaveAttribute('data-gesture');
      await page.mouse.move(700, 500);
      await page.clock.fastForward(31000);
      await expect(robot).toHaveAttribute('data-gesture', gesture);
      await page.mouse.move(near.x, near.y);
      const movingPart = robot.locator(gesture === 'wave' ? '.robot-arm' : 'svg');
      await expect(movingPart).toHaveCSS('animation-play-state', 'paused');
      const frame = await movingPart.evaluate(el => getComputedStyle(el).transform);
      await page.clock.runFor(100);
      expect(await movingPart.evaluate(el => getComputedStyle(el).transform)).toBe(frame);
      await page.mouse.move(700, 500);
      await expect(movingPart).toHaveCSS('animation-play-state', 'running');
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await expect(robot).not.toHaveAttribute('data-gesture');
      await expect(movingPart).toHaveCSS('animation-name', 'none');
    } finally { await page.close(); }
  }
});
