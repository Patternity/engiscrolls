import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('the page declares a complete link preview with a 1200×630 image', () => {
  const html = readFileSync('index.html', 'utf8');
  const meta = Object.fromEntries([...html.matchAll(/<meta (?:property|name)="([^"]+)" content="([^"]*)">/g)].map(match => [match[1], match[2]]));
  for (const key of ['og:title', 'og:description', 'og:site_name', 'og:image:alt']) assert.ok(meta[key], key);
  assert.match(meta['og:url'], /^https:\/\//);
  assert.match(meta['og:image'], /^https:\/\/.+\/og\.png$/);
  // VK reads vk:image before og:image; both must name the same picture.
  assert.equal(meta['vk:image'], meta['og:image']);
  assert.equal(meta['twitter:card'], 'summary_large_image');
  const png = readFileSync('public/og.png');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630]);
  assert.deepEqual([meta['og:image:width'], meta['og:image:height']], ['1200', '630']);
});
