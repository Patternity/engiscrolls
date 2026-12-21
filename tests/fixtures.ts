import { createHash } from 'node:crypto';
import type { Entry, Metadata, Scroll } from '../src/model';
import type { TreeItem } from '../scripts/github';

export const revision = 'a'.repeat(40);
export const entry: Entry = {
  schemaVersion: 1, id: '123/demo', owner: { githubId: 123, login: 'example' },
  source: { repository: 'https://github.com/example/demo', repositoryId: 456, revision,
    metadataPath: 'scroll.json', contentPath: 'SCROLL.md' },
};
export const metadata: Metadata = {
  specVersion: '1.0.0', id: 'demo', title: 'Demo Fixture', summary: 'Inspect a local worktree', version: '1.2.3',
  authors: ['Fixture Author'], categories: ['Developer Tools'], tags: ['local'], license: 'MIT',
  type: 'Investigation', difficulty: 'Beginner', platforms: ['Linux'],
};
export const markdown = [
  '## Objective', 'Inspect a worktree.', '## Authorized scope', 'Read only within the repository.',
  '## Methodology', 'Inspect the sample data.', '## Verification', 'Compare the expected and observed output.', '',
].join('\n');
export const scroll: Scroll = { entry, metadata, markdown, sha256: 'b'.repeat(64), signer: 'test-fixture' };

// Builds a GitHub tree API response whose SHA is the real Git tree object ID.
export function gitTree(items: TreeItem[]) {
  const ordered = [...items].sort((a, b) => Buffer.compare(
    Buffer.from(a.path + (a.type === 'tree' ? '/' : '')), Buffer.from(b.path + (b.type === 'tree' ? '/' : ''))));
  const bytes = Buffer.concat(ordered.flatMap(item =>
    [Buffer.from(item.mode.replace(/^0/, '') + ' ' + item.path + '\0'), Buffer.from(item.sha, 'hex')]));
  return { sha: createHash('sha1').update(`tree ${bytes.length}\0`).update(bytes).digest('hex'), tree: items, truncated: false };
}
