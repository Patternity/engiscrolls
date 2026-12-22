import { createHash } from 'node:crypto';
import type { TreeItem } from '../scripts/github';

export const revision = 'a'.repeat(40);
// Builds a GitHub tree API response whose SHA is the real Git tree object ID.
export function gitTree(items: TreeItem[]) {
  const ordered = [...items].sort((a, b) => Buffer.compare(
    Buffer.from(a.path + (a.type === 'tree' ? '/' : '')), Buffer.from(b.path + (b.type === 'tree' ? '/' : ''))));
  const bytes = Buffer.concat(ordered.flatMap(item =>
    [Buffer.from(item.mode.replace(/^0/, '') + ' ' + item.path + '\0'), Buffer.from(item.sha, 'hex')]));
  return { sha: createHash('sha1').update(`tree ${bytes.length}\0`).update(bytes).digest('hex'), tree: items, truncated: false };
}
