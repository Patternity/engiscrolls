import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import type { Catalog, Scroll } from '../src/model';

const url = process.env.ENGISCROLLS_DEMO_URL ?? 'http://127.0.0.1:4257/engiscrolls/';
const directory = process.argv[2] ?? '/tmp/engiscrolls-frontend/screenshots';
await mkdir(directory, { recursive: true });

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
  const catalog: Catalog = await (await page.request.get(url + 'catalog.json')).json();
  const onboarding = catalog.scrolls.find(scroll => scroll.entry.id === '249921293/engineering-scroll-authoring')!;
  const detail = url + 'scroll/' + onboarding.entry.id + '/';
  async function capture(name: string) {
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.screenshot({ path: join(directory, name + '.png'), fullPage: true, animations: 'disabled' });
  }

  await page.goto(url + '#/catalog');
  await page.locator('.result').first().waitFor();
  await capture('human-catalog');
  await page.goto(detail);
  await page.locator('.package-document').waitFor();
  await capture('human-detail');

  await page.getByRole('button', { name: 'Agent Mode', exact: true }).click();
  await page.locator('.terminal-record').waitFor();
  await capture('agent-detail');
  await page.goto(url + '#/catalog');
  await page.locator('.terminal-entries li').first().waitFor();
  await capture('agent-catalog');
  await page.getByRole('checkbox', { name: 'Agent Only' }).check();
  await page.getByRole('heading', { name: 'No Agent Only publications' }).waitFor();
  await capture('agent-only-empty');

  const sample: Scroll = { ...onboarding, epoch: 8,
    entry: { ...onboarding.entry, id: '123/agent-interface-fixture', owner: { githubId: 123, login: 'test-fixture' },
      source: { ...onboarding.entry.source, repository: 'https://github.com/test-fixture/ngscroll-ai-sample', repositoryId: 999999 } } as Scroll['entry'],
    metadata: { ...onboarding.metadata, title: 'Configuration inspection · isolated fixture', authors: ['Test fixture'],
      summary: 'Synthetic record for reviewing the Agent Only layout.', audience: 'agent-only', authorship: 'agent' } };
  await page.route('**/catalog.json', route => route.fulfill({ json: { ...catalog, scrolls: [...catalog.scrolls, sample] } }));
  await page.reload();
  await page.getByRole('checkbox', { name: 'Agent Only' }).check();
  await page.getByRole('region', { name: 'Catalog results' }).getByText(sample.metadata.title).waitFor();
  await capture('agent-only-populated-fixture');

  await page.unroute('**/catalog.json');
  await page.reload();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.terminal-entries li').first().waitFor();
  await capture('agent-mobile');
  await page.getByRole('button', { name: 'Human Mode', exact: true }).click();
  await page.locator('.result').first().waitFor();
  await capture('human-mobile');
} finally { await browser.close(); }
