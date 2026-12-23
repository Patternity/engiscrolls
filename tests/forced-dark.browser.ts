import { expect, test } from '@playwright/test';
import { inflateSync } from 'node:zlib';
import { githubFixture, serveGitHub } from './v31/browser-fixture';

// Chromium's automatic dark mode, as Android browsers and in-app browsers apply it.
test.use({ launchOptions: { args: ['--blink-settings=forceDarkModeEnabled=true'] } });

/** RGB of the first pixel of an 8-bit PNG; every filter type leaves it unchanged. */
function firstPixel(png: Buffer) {
  const data: Buffer[] = [];
  for (let offset = 8; offset < png.length;) {
    const length = png.readUInt32BE(offset);
    if (png.toString('ascii', offset + 4, offset + 8) === 'IDAT') data.push(png.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
  }
  return [...inflateSync(Buffer.concat(data)).subarray(1, 4)];
}

test('browsers that darken pages automatically leave the site light', async ({ page }) => {
  await serveGitHub(page, await githubFixture());
  // Wait for each page's own content before probing and before leaving it.
  for (const [route, heading] of [['./', /Engineering knowledge/], ['./#/catalog', /EngiScroll catalog/], ['./#/about', /About/]] as const) {
    await page.goto(route);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await page.evaluate(() => {
      const probe = document.createElement('div');
      probe.id = 'background-probe';
      probe.style.cssText = 'position:fixed;left:0;top:0;width:8px;height:8px;background:var(--bg);z-index:2147483647';
      document.body.append(probe);
    });
    const probe = page.locator('#background-probe');
    expect(firstPixel(await probe.screenshot())).toEqual([243, 243, 239]);
    // Hash routes keep the document: remove the probe before the next route.
    await probe.evaluate(node => node.remove());
  }
});
