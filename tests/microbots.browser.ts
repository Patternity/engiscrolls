import { expect, test } from '@playwright/test';
import { githubFixture, serveGitHub } from './v31/browser-fixture';

test('MicroBots stay in registered Human Home habitats and clean up on transitions', async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => { Math.random = () => 0; });
  await page.goto('./?microbots=preview#/');
  const layers = page.locator('[data-micro-mascot-layer]');
  const robot = page.getByRole('button', { name: 'Agent Mode', exact: true });
  await expect(robot).toBeVisible();
  await expect(page.getByRole('region', { name: 'MicroBot development preview' })).toHaveCount(0);
  await expect(layers).toHaveCount(0);
  await page.clock.fastForward(36000);
  await expect(layers).toHaveCount(1);
  await expect(layers).toHaveAttribute('data-micro-mascot-layer', 'blueprint-rail');
  await expect(layers).toHaveCSS('pointer-events', 'none');
  await expect(layers).toHaveAttribute('aria-hidden', 'true');
  await robot.click();
  await expect(page.getByRole('button', { name: 'Human Mode', exact: true })).toBeVisible();
  await expect(layers).toHaveCount(0);
  await page.clock.fastForward(120000);
  await expect(layers).toHaveCount(0);
  await page.getByRole('button', { name: 'Human Mode', exact: true }).click();
  await page.mouse.move(700, 420);
  await page.clock.fastForward(36000);
  await expect(layers).toHaveCount(1);
  await page.getByRole('navigation').getByRole('link', { name: 'Catalog' }).click();
  await expect(layers).toHaveCount(0);
  await page.clock.fastForward(120000);
  await expect(layers).toHaveCount(0);
  await page.getByRole('navigation').getByRole('link', { name: 'Home' }).click();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.fastForward(120000);
  await expect(layers).toHaveCount(0);
  await expect(robot).toHaveCount(1);
});

test('mobile Human Home keeps visitors out of the content and respects viewport and scroll', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.clock.install();
  await page.addInitScript(() => {
    Math.random = () => 0;
    // Mascot layers live for milliseconds; record each appearance instead of racing the DOM.
    const seen: { layer: string; onBody: boolean }[] = [];
    (window as unknown as { mascots: typeof seen }).mascots = seen;
    new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node instanceof HTMLElement && node.dataset.microMascotLayer) {
          seen.push({ layer: node.dataset.microMascotLayer, onBody: record.target === document.body });
        }
      }
    }).observe(document, { subtree: true, childList: true });
  });
  await page.goto('./');
  await expect(page.getByRole('heading', { name: /Engineering knowledge/ })).toBeVisible();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  await page.clock.fastForward(36000);
  const seen = await page.evaluate(() => (window as unknown as { mascots: { layer: string; onBody: boolean }[] }).mascots);
  for (const mascot of seen) {
    expect(mascot.layer).toMatch(/^(blueprint-rail|hero-submit-edge|hero-heading)$/);
    expect(mascot.onBody).toBe(true);
  }
  const layers = page.locator('[data-micro-mascot-layer]');
  if (await layers.count()) {
    await page.evaluate(() => window.dispatchEvent(new Event('resize')));
    await page.evaluate(() => document.dispatchEvent(new Event('scroll')));
    await expect(layers).toHaveCount(0);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
});

test('compact catalog schedules a header runner and Submit peekaboo', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.clock.install();
  await page.addInitScript(() => {
    Math.random = () => 0;
    // Mascot layers live for milliseconds; record each appearance instead of racing the DOM.
    const seen: { layer: string; pointerEvents: string }[] = [];
    (window as unknown as { mascots: typeof seen }).mascots = seen;
    new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node instanceof HTMLElement && node.dataset.microMascotLayer) {
          seen.push({ layer: node.dataset.microMascotLayer, pointerEvents: getComputedStyle(node).pointerEvents });
        }
      }
    }).observe(document, { subtree: true, childList: true });
  });
  // An empty catalog keeps the layout fixed while the fake clock drives the mascots.
  await serveGitHub(page, await githubFixture([]));
  await page.goto('./#/catalog');
  const results = page.getByRole('region', { name: 'Catalog results' });
  await expect(results.getByRole('heading', { name: 'No certified EngiScrolls yet' })).toBeVisible();
  const mascots = () => page.evaluate(() => (window as unknown as { mascots: { layer: string; pointerEvents: string }[] }).mascots);
  await page.clock.fastForward(36000);
  expect(await mascots()).toEqual([]);

  await results.dispatchEvent('wheel', { deltaY: 100 });
  await expect(page.locator('.catalog-intro')).toHaveAttribute('data-compact', 'true');
  await page.clock.fastForward(36000);
  await expect.poll(async () => (await mascots()).map(item => item.layer)).toEqual(['catalog-header-path']);
  // The next mascot is scheduled only after the previous one leaves.
  await expect(page.locator('[data-micro-mascot-layer]')).toHaveCount(0);
  await page.clock.fastForward(36000);
  await expect.poll(async () => (await mascots()).map(item => item.layer)).toEqual(['catalog-header-path', 'catalog-submit-edge']);
  expect((await mascots()).every(item => item.pointerEvents === 'none')).toBe(true);

  await results.evaluate(el => { el.scrollTop = 0; });
  await results.dispatchEvent('wheel', { deltaY: -100 });
  await expect(page.locator('.catalog-intro')).toHaveAttribute('data-compact', 'false');
  await expect(page.locator('[data-micro-mascot-layer]')).toHaveCount(0);
  await page.clock.fastForward(120000);
  expect((await mascots()).length).toBe(2);
});
