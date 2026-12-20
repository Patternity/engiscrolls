import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catalogForMode } from '../src/agent-catalog';
import { defaults, filterScrolls } from '../src/catalog';
import type { CommunitySnapshot } from '../src/community-model';
import { scroll } from './fixtures';

test('repository popularity is global, deterministic and distinguishes zero from unavailable', () => {
  const items = ['Zulu', 'Alpha', 'Echo', 'Uno', 'Beta'].map((title, index) => ({
    ...scroll, epoch: [3, 5, 1, 2, 4][index],
    firstPublishedAt: `2026-01-0${index + 1}T00:00:00Z`,
    updatedAt: `2026-01-0${5 - index}T00:00:00Z`,
    metadata: { ...scroll.metadata, title },
    entry: { schemaVersion: 1 as const, id: '123/' + index, owner: scroll.entry.owner, source: { repository: scroll.entry.source.repository, revision: scroll.entry.source.revision, repositoryId: index + 10, metadataPath: 'scroll.json', contentPath: 'SCROLL.md' } },
  }));
  const snapshot = { repos: { 10: { id: 10, stars: 4 }, 11: { id: 11, stars: 4 },
    12: { id: 12, stars: 8 }, 13: { id: 13, stars: 0 } } } as unknown as CommunitySnapshot;
  assert.equal(defaults.sort, 'popular');
  assert.deepEqual(filterScrolls(items, defaults, snapshot).map(s => s.metadata.title), ['Echo', 'Alpha', 'Zulu', 'Uno', 'Beta']);
  assert.deepEqual(filterScrolls(items, defaults).map(s => s.metadata.title), ['Alpha', 'Beta', 'Echo', 'Uno', 'Zulu']);
  assert.equal(filterScrolls(items, { ...defaults, sort: 'newest' })[0].metadata.title, 'Beta');
  assert.equal(filterScrolls(items, { ...defaults, sort: 'updated' })[0].metadata.title, 'Zulu');
});

test('audience selection precedes searching and handles 20,000 synthetic records', () => {
  const items = Array.from({ length: 20_000 }, (_, i) => ({ ...scroll,
    entry: { ...scroll.entry, id: '123/' + i },
    metadata: { ...scroll.metadata, title: 'Search fixture ' + i, authorship: 'agent' as const,
      audience: i % 2 ? 'agent-only' as const : 'general' as const } }));
  const catalog = { schemaVersion: 1 as const, scrolls: items };
  assert.equal(catalogForMode(catalog, 'human').scrolls.length, 10_000);
  assert.equal(catalogForMode(catalog, 'agent').scrolls.length, 20_000);
  const started = performance.now();
  assert.equal(filterScrolls(catalogForMode(catalog, 'agent', true).scrolls, { ...defaults, query: 'fixture' }).length, 10_000);
  console.log(`Filter and order 10,000 matching entries from 20,000 records: ${Math.round(performance.now() - started)} ms`);
});
