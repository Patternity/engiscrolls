import { expect, test } from '@playwright/test';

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
  await page.addInitScript(() => { Math.random = () => 0; });
  await page.goto('./');
  await expect(page.getByRole('heading', { name: /Engineering knowledge/ })).toBeVisible();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  await page.clock.fastForward(36000);
  const layers = page.locator('[data-micro-mascot-layer]');
  const active = layers.first();
  if (await layers.count()) {
    await expect(active).toHaveAttribute('data-micro-mascot-layer', /^(blueprint-rail|hero-submit-edge|hero-heading)$/);
    expect(await active.evaluate(node => node.parentElement === document.body)).toBe(true);
    await page.evaluate(() => window.dispatchEvent(new Event('resize')));
    await page.evaluate(() => document.dispatchEvent(new Event('scroll')));
    await expect(layers).toHaveCount(0);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
});

test('compact catalog schedules a header runner and Submit peekaboo', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.clock.install();
  await page.addInitScript(() => { Math.random = () => 0; });
  await page.goto('./#/catalog');
  const results = page.getByRole('region', { name: 'Catalog results' });
  const layers = page.locator('[data-micro-mascot-layer]');
  await page.clock.fastForward(36000);
  await expect(layers).toHaveCount(0);

  await results.dispatchEvent('wheel', { deltaY: 100 });
  await expect(page.locator('.catalog-intro')).toHaveAttribute('data-compact', 'true');
  await page.clock.fastForward(36000);
  await expect(layers).toHaveAttribute('data-micro-mascot-layer', 'catalog-header-path');
  await expect(layers).toHaveCSS('pointer-events', 'none');
  await expect(layers).toHaveCount(0);
  await page.clock.fastForward(36000);
  await expect(layers).toHaveAttribute('data-micro-mascot-layer', 'catalog-submit-edge');

  await results.evaluate(el => { el.scrollTop = 0; });
  await results.dispatchEvent('wheel', { deltaY: -100 });
  await expect(page.locator('.catalog-intro')).toHaveAttribute('data-compact', 'false');
  await expect(layers).toHaveCount(0);
  await page.clock.fastForward(120000);
  await expect(layers).toHaveCount(0);
});
