import { expect, test } from '@playwright/test';

test('pilot certified card resolves its pinned README and copies agent verification instructions', async ({ context, page }) => {
  test.skip(process.env.ENGISCROLLS_CERTIFIED_PREVIEW !== '1', 'Requires the isolated certification preview');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.route('https://raw.githubusercontent.com/fixture/demo/**/README.md', route =>
    route.fulfill({ contentType: 'text/plain', body: '# Pilot fixture\n' }));
  const metadata = await page.request.get('./scroll/123/demo/certificate-resolution.json');
  expect(metadata.ok()).toBe(true);
  expect((await metadata.json()).repositoryId).toBe(321);
  await page.goto('./#/catalog');
  const link = page.getByRole('link', { name: 'Certified pilot fixture', exact: true });
  await expect(link).toBeVisible();
  await link.click();
  await expect(page.getByRole('heading', { name: 'Pilot fixture', exact: true })).toBeVisible();
  await expect(page.getByText('Certification: human-reviewed.')).toBeVisible();
  await page.getByRole('button', { name: 'Copy for Agent' }).click();
  const prompt = await page.evaluate(() => navigator.clipboard.readText());
  expect(prompt).toContain('Repository ID: 321');
  expect(prompt).toContain('Inventory SHA-256:');
  expect(prompt).toContain('/.engiscroll/certificates/demo/current.json');
  expect(prompt).toContain('SKILL.md');
});
