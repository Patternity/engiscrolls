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
  for (const route of ['./', './#/catalog', './#/about']) {
    await page.goto(route);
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
