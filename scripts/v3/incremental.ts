import { join } from 'node:path';
import { githubReader, starredScope, type EtagCache } from './certifier';
import { refreshCatalog } from './refresh';
import { privateDirectory, readPrivateFile, withLock, writePrivateFile } from './state';
import type { TrustSnapshot } from './certificate';

/** Lists the certification account's stars and refreshes the index with conditional requests. */
export async function incrementalCatalog(trust: TrustSnapshot, directory: string) {
  await privateDirectory(directory);
  return withLock(join(directory, 'index.lock'), async () => {
    const path = join(directory, 'etags.json');
    const cache: EtagCache = new Map(JSON.parse(await readPrivateFile(path, 64 * 1024 * 1024) ?? '[]'));
    const read = githubReader(process.env.GITHUB_TOKEN, cache);
    const scope = await starredScope(read, trust.certifierAccountId!);
    const result = await refreshCatalog({ scope, trust, directory, read });
    await writePrivateFile(path, JSON.stringify([...cache]));
    return result;
  });
}
