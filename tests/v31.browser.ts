import { expect, test } from '@playwright/test';
import { githubFixture, hash, head, serveGitHub } from './v31/browser-fixture';

test('catalog, filters and Copy for Agent work from GitHub alone, per audience', async ({ page, context }) => {
  const data = await githubFixture();
  const requests = await serveGitHub(page, data);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('./#/catalog');
  const results = page.getByRole('region', { name: 'Catalog results' });
  await expect(results.getByRole('heading', { name: 'config-check title' })).toBeVisible();
  await expect(results.getByRole('heading', { name: 'ngscroll-helper title' })).toHaveCount(0);
  await expect(results.getByText(/2 verified among 3 GitHub candidates with the engiscroll topic checked; 1 without a valid certificate skipped/)).toBeVisible();
  // Facets come from the signed manifest and the hash-checked requirements.
  await expect(page.getByRole('checkbox', { name: 'Linux' })).toBeVisible();
  await expect(results.locator('.result .platform', { hasText: 'Linux' })).toBeVisible();
  await page.getByRole('checkbox', { name: 'Linux' }).check();
  await expect(results.getByRole('heading', { name: 'config-check title' })).toBeVisible();
  await page.getByRole('searchbox').fill('no such scroll');
  await expect(results.getByRole('heading', { name: 'No matching EngiScrolls' })).toBeVisible();
  await page.getByRole('button', { name: 'Reset filters' }).click();
  await results.getByRole('button', { name: 'Copy for Agent' }).click();
  await expect(results.getByText('Copied', { exact: true })).toBeVisible();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toContain(`cli.ts consume 501 . ${head} ${hash(data.certified[0].text)}`);
  expect(text).toContain(data.certified[0].revision);
  expect(text).toContain('Automated Validation (general)');
  await page.getByRole('button', { name: 'Agent Mode', exact: true }).click();
  await page.goto('./#/catalog');
  await expect(page.getByRole('heading', { name: 'ngscroll-helper title' })).toBeVisible();
  await page.getByRole('checkbox', { name: 'Agent Only' }).check();
  await expect(page.getByRole('heading', { name: 'config-check title' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Human Mode', exact: true }).click();
  expect(requests.filter(url => /\/engiscrolls\/catalog\.json|community\.json|starred|\/issues|\/installations/.test(url))).toEqual([]);
  // Mode switches and filters work on verified results; the Search request is never repeated.
  expect(requests.filter(url => url.includes('/search/repositories'))).toHaveLength(1);
});

test('scroll page reads every document from the certified revision and refuses altered bytes', async ({ page }) => {
  const data = await githubFixture();
  await serveGitHub(page, data, { tamper: 'SKILL.md' });
  await page.goto('./#/s/501');
  await expect(page.getByRole('heading', { name: 'config-check title', level: 1 })).toBeVisible();
  await expect(page.getByText('Certified README for config-check.')).toBeVisible();
  await page.getByRole('button', { name: 'Methodology', exact: true }).click();
  await expect(page.getByText('Inspect the input of config-check.')).toBeVisible();
  await page.getByRole('button', { name: 'Agent Skill', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('SKILL.md did not match the certificate');
  await page.getByRole('button', { name: 'Requirements', exact: true }).click();
  await expect(page.locator('.package-document pre')).toContainText('Linux');
  await page.getByRole('button', { name: 'Files and checksums', exact: true }).click();
  await expect(page.locator('.package-document')).toContainText(data.certified[0].payload.inventorySha256);
  const certificate = page.getByRole('region', { name: 'Certificate' });
  await expect(certificate).toContainText(data.certified[0].revision);
  await expect(certificate).toContainText('Automated Validation');
  await expect(certificate).toContainText('Revision signed by the requester');
  await expect(page.getByRole('link', { name: 'Download Source' })).toHaveAttribute('href', `https://codeload.github.com/author/config-check/zip/${data.certified[0].revision}`);
  // Agent Only scrolls open in Agent Mode only.
  await page.goto('./#/s/502');
  await expect(page.getByRole('button', { name: 'Switch to Agent Mode' })).toBeVisible();
  await page.getByRole('button', { name: 'Switch to Agent Mode' }).click();
  await expect(page.getByRole('heading', { name: 'ngscroll-helper title' })).toBeVisible();
  await page.goto('./#/s/9999');
  await expect(page.getByRole('heading', { name: 'EngiScroll not found' })).toBeVisible();
});

test('the site falls back to the next pinned trust location while the first does not exist (3.3)', async ({ page }) => {
  const data = await githubFixture();
  const requests = await serveGitHub(page, data, { missingTrustOwner: 'Patternity' });
  await page.goto('./#/s/501');
  await expect(page.getByRole('heading', { name: 'config-check title', level: 1 })).toBeVisible();
  const trust = requests.filter(url => url.endsWith('/v31-snapshot.json'));
  expect(trust[0]).toContain('/Patternity/engiscrolls-trust/');
  expect(trust.length).toBe(2);
});

test('a certificate without an author signature says what authorized the source (3.3)', async ({ page }) => {
  const data = await githubFixture([{ id: 503, repo: 'field-notes', name: 'field-notes', stars: 1, policy: 'automated-v2' }]);
  await serveGitHub(page, data);
  await page.goto('./#/s/503');
  const certificate = page.getByRole('region', { name: 'Certificate' });
  await expect(certificate).toContainText('Exact revision named in an authorized request (no author signature)');
  await expect(certificate).toContainText('policy automated-v2');
  await expect(certificate).not.toContainText('signed by the requester');
});

test('Submit shows the exact commit and command, and Search limits degrade honestly', async ({ page, context }) => {
  const data = await githubFixture();
  await serveGitHub(page, data, { searchStatus: 403 });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('./#/catalog');
  await expect(page.getByRole('alert')).toContainText("GitHub's request limit for this network is reached");
  await page.goto('./#/submit');
  await page.getByLabel('GitHub repository').fill('https://github.com/author/config-check');
  await page.getByRole('button', { name: 'Check repository' }).click();
  await expect(page.locator('dd code', { hasText: head })).toBeVisible();
  await expect(page.locator('pre')).toHaveText(`/certify author/config-check ${head} . 501 900`);
  await page.getByRole('button', { name: 'Copy command' }).click();
  await expect(page.getByText('Copied', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`/certify author/config-check ${head} . 501 900`);
  await expect(page.getByRole('link', { name: 'EngiScrolls Certification GitHub App' })).toHaveAttribute('href', /installations\/new$/);
  await page.getByLabel('GitHub repository').fill('https://gitlab.com/author/x');
  await page.getByRole('button', { name: 'Check repository' }).click();
  await expect(page.getByRole('alert')).toContainText('public GitHub repository URL');
});

test('pages carry no registry-era copy, and retired addresses open certified pages', async ({ page, context }) => {
  const data = await githubFixture();
  await serveGitHub(page, data);
  const legacy = /curated registry|maintainers review|registry pull request|Catalog metadata unavailable|public registry|Open registry|Community Projects/;
  for (const route of ['./', './#/about', './#/catalog']) {
    await page.goto(route);
    await expect(page.locator('main h1').first()).toBeVisible();
    expect(await page.locator('body').innerText(), route).not.toMatch(legacy);
  }
  await page.goto('./#/scroll/249921293/engineering-scroll-authoring');
  await expect(page).toHaveURL(/#\/s\/1496461643$/);
  await page.goto('./scroll/49353940/linecore-led-games-scroll/');
  await expect(page).toHaveURL(/#\/s\/1496556157$/);
  for (const route of ['./#/community', './#/authors/9001']) {
    await page.goto(route);
    await expect(page).toHaveURL(/#\/catalog$/);
  }
  await context.addInitScript(() => localStorage.setItem('engiscrolls-mode', 'agent'));
  await page.goto('./');
  await expect(page.locator('.terminal-welcome h1')).toBeVisible();
  expect(await page.locator('main').innerText()).not.toMatch(legacy);
});
