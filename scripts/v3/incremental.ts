import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { discoverRepositories, githubRepositorySearch, type CachedSearchPage } from './discovery';
import { refreshCatalog } from './refresh';
import { sha256 } from '../validate-package';
import type { TrustSnapshot } from './certificate';

export async function incrementalCatalog(from: number, through: number, trust: TrustSnapshot, directory: string) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const lock = join(directory, 'index.lock');
  const handle = await open(lock, 'wx', 0o600);
  try {
    const path = join(directory, 'search-etags.json');
    let cache = new Map<string, CachedSearchPage>();
    try {
      const file = await open(path, 'r');
      try {
        if ((await file.stat()).size <= 32 * 1024 * 1024) cache = new Map(JSON.parse(await readFile(file, 'utf8')));
      } finally { await file.close(); }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const scan = await discoverRepositories(githubRepositorySearch(process.env.GITHUB_TOKEN, cache), from, through);
    const temporary = path + '.' + randomUUID();
    try {
      await writeFile(temporary, JSON.stringify([...cache]), { mode: 0o600, flag: 'wx' });
      await rename(temporary, path);
    } finally { await rm(temporary, { force: true }); }
    const run = sha256(JSON.stringify([trust, scan.candidates.map(item => item.id)]));
    return await refreshCatalog({
      candidates: scan.candidates, complete: scan.complete, issues: scan.issues, trust, run, directory,
    });
  } finally {
    await handle.close();
    await rm(lock);
  }
}
