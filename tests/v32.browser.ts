import { expect, test } from '@playwright/test';
import { defaultScrolls, fixtureIndex, githubFixture, hash, head, manyScrolls, serveGitHub } from './v31/browser-fixture';

test('with the catalog index, every listed scroll is searchable and only cards on screen are verified', async ({ page, context }) => {
  const data = await githubFixture([...defaultScrolls, ...manyScrolls(80)]);
  const requests = await serveGitHub(page, data, { index: fixtureIndex(data) });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('./#/catalog');
  const results = page.getByRole('region', { name: 'Catalog results' });
  await expect(results.getByRole('heading', { name: 'scroll-00 title' })).toBeVisible();
  await expect(results.getByText(/verified so far of 82 listed in the catalog index; 0 that failed verification skipped/)).toBeVisible();
  // 60 results are shown at first, so the remaining entries are not fetched until they are needed.
  await expect(results.locator('.result:not(.result-pending)')).toHaveCount(60);
  const certificates = () => requests.filter(url => url.endsWith('/ENGISCROLL.cert.json')).length;
  expect(certificates()).toBe(60);
  // Search covers the whole index, including an entry that was never on screen; it is verified once shown.
  await page.getByRole('searchbox').fill('scroll-79');
  await expect(results.getByRole('heading', { name: 'scroll-79 title' })).toBeVisible();
  await expect(results.getByText('1 EngiScroll', { exact: true })).toBeVisible();
  expect(certificates()).toBe(61);
  await page.getByRole('button', { name: 'Reset filters' }).click();
  await page.getByRole('checkbox', { name: 'Linux' }).check();
  await expect(results.getByRole('heading', { name: 'config-check title' })).toBeVisible();
  await expect(results.locator('.result')).toHaveCount(1);
  await results.getByRole('button', { name: 'Copy for Agent' }).click();
  await expect(results.getByText('Copied', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(`cli.ts consume 501 . ${head} ${hash(data.certified[0].text)}`);
  // Agent Mode reads the same index, including Agent Only entries.
  await page.getByRole('button', { name: 'Agent Mode', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Agent Only' }).check();
  await expect(page.getByRole('heading', { name: 'ngscroll-helper title' })).toBeVisible();
  await page.getByRole('button', { name: 'Human Mode', exact: true }).click();
  expect(requests.filter(url => url.includes('/search/repositories'))).toEqual([]);
  expect(requests.filter(url => url.includes('api.engiscrolls.dev'))).toHaveLength(1);
});

test('the index cannot change what a card says or add a scroll the certificate does not prove', async ({ page }) => {
  const data = await githubFixture();
  const index = fixtureIndex(data, (entry, position) => position === 0
    ? { ...entry, meta: { ...entry.meta, title: 'Forged title' } }
    : { ...entry, meta: { ...entry.meta, audience: 'general' }, certificateSha256: '0'.repeat(64) });
  await serveGitHub(page, data, { index });
  await page.goto('./#/catalog');
  const results = page.getByRole('region', { name: 'Catalog results' });
  // The card is rebuilt from the certificate: the forged title never appears, the certified one does.
  await expect(results.getByRole('heading', { name: 'config-check title' })).toBeVisible();
  await expect(page.getByText('Forged title')).toHaveCount(0);
  // An entry whose certificate differs from the index is dropped and counted.
  await expect(results.getByText(/1 verified so far of 2 listed in the catalog index; 1 that failed verification skipped/)).toBeVisible();
  await expect(results.locator('.result')).toHaveCount(1);
});

test('a stale or missing index falls back to GitHub Search and says so', async ({ page }) => {
  const data = await githubFixture();
  const requests = await serveGitHub(page, data, { index: fixtureIndex(data, entry => entry, new Date(Date.now() - 7 * 3600_000).toISOString()) });
  await page.goto('./#/catalog');
  const results = page.getByRole('region', { name: 'Catalog results' });
  await expect(results.getByRole('heading', { name: 'config-check title' })).toBeVisible();
  await expect(results.getByText(/The catalog index is unavailable, so GitHub Search was used\. 2 verified among 3 GitHub candidates/)).toBeVisible();
  expect(requests.filter(url => url.includes('/search/repositories'))).toHaveLength(1);
});

test('a scroll page opened from the index resolves the repository by ID again', async ({ page }) => {
  const data = await githubFixture();
  const requests = await serveGitHub(page, data, { index: fixtureIndex(data) });
  await page.goto('./#/catalog');
  await page.getByRole('region', { name: 'Catalog results' }).getByRole('link', { name: 'config-check title' }).click();
  await expect(page.getByRole('heading', { name: 'config-check title', level: 1 })).toBeVisible();
  expect(requests.some(url => url.endsWith('api.github.com/repositories/501'))).toBe(true);
});
