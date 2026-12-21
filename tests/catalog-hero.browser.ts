import { expect, test } from '@playwright/test';
import { scroll } from './fixtures';

test('results intent changes hero state independently of filters, focus and geometry', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const items = Array.from({ length: 12 }, (_, i) => ({ ...scroll, entry: { ...scroll.entry, id: `123/item-${i}` } }));
  await page.route('**/catalog.json', route => route.fulfill({ json: { schemaVersion: 1, scrolls: items } }));
  await page.goto('./#/catalog');
  const hero = page.locator('.catalog-intro');
  const pane = page.getByRole('region', { name: 'Catalog results' });
  const sidebar = page.getByRole('complementary', { name: 'Catalog filters' });
  const search = page.getByRole('searchbox');
  await expect(hero).toHaveAttribute('data-compact', 'false');
  const expandedHeight = (await pane.boundingBox())!.height;
  await sidebar.getByRole('group', { name: 'Category' }).getByRole('button', { name: /more/ }).click();
  for (const compact of [false, true]) {
    await sidebar.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await pane.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await sidebar.evaluate(el => { el.scrollTop = 0; });
    await expect(pane.locator('.result').last()).toBeInViewport();
    await expect(hero).toHaveAttribute('data-compact', String(compact));
    await pane.evaluate(el => { el.scrollTop = 0; });
    if (!compact) {
      await pane.focus();
      await page.keyboard.press('PageDown');
      await expect(hero).toHaveAttribute('data-compact', 'true');
      expect((await pane.boundingBox())!.height).toBeGreaterThan(expandedHeight + 80);
    }
  }
  await search.fill('no such publication');
  await pane.hover();
  await page.mouse.wheel(0, -40);
  await expect(hero).toHaveAttribute('data-compact', 'false');
  await page.mouse.wheel(0, 5);
  await expect(hero).toHaveAttribute('data-compact', 'false');
  await page.mouse.wheel(0, 50);
  await expect(hero).toHaveAttribute('data-compact', 'true');
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('no such publication');
  await expect(page.locator('[data-micro-mascot-layer]')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(hero).toHaveAttribute('data-compact', 'false');
  await expect(pane).toHaveCSS('overflow-y', 'visible');
  await page.setViewportSize({ width: 980, height: 550 });
  await expect(hero).toHaveAttribute('data-compact', 'true');
});

test('changes of direction, sorting and viewport size preserve browsing mode', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const items = Array.from({ length: 10 }, (_, i) => ({ ...scroll, entry: { ...scroll.entry, id: `123/item-${i}` } }));
  await page.route('**/catalog.json', route => route.fulfill({ json: { schemaVersion: 1, scrolls: items } }));
  await page.goto('./#/catalog');
  const results = page.locator('.catalog-content');
  const hero = page.locator('.catalog-intro');
  await results.hover();
  await page.mouse.wheel(0, 800);
  await expect(hero).toHaveAttribute('data-compact', 'true');
  await expect.poll(() => results.evaluate(el => el.scrollTop)).toBeGreaterThan(300);
  const beforeUp = await results.evaluate(el => el.scrollTop);
  await page.mouse.wheel(0, -60);
  await expect.poll(() => results.evaluate(el => el.scrollTop)).toBeLessThan(beforeUp);
  await expect(hero).toHaveAttribute('data-compact', 'true');
  const sort = page.getByRole('combobox', { name: 'Sort' });
  await sort.selectOption('updated');
  await results.evaluate(el => { el.scrollTop = 0; });
  await page.setViewportSize({ width: 1180, height: 880 });
  await expect(hero).toHaveAttribute('data-compact', 'true');
  await results.focus();
  await page.keyboard.press('ArrowUp');
  await expect(hero).toHaveAttribute('data-compact', 'false');
  await expect(sort).toHaveValue('updated');
});
