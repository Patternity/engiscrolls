import { constants } from 'node:fs';
import { lstat, mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { check } from '../github';

// Local trust and index state is an authorization input. It must belong to
// the current user and must not be writable by group or others.
function private_(stat: { uid: number; mode: number }) {
  return !process.getuid || (stat.uid === process.getuid() && !(stat.mode & 0o022));
}

export async function privateDirectory(path: string) {
  await mkdir(path, { recursive: true, mode: 0o700 });
  const stat = await lstat(path);
  check(stat.isDirectory() && private_(stat), `Unsafe state directory: ${path}`);
}

/** Reads a private regular file, or returns undefined when it does not exist. */
export async function readPrivateFile(path: string, max: number) {
  let file;
  try { file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  try {
    const stat = await file.stat();
    check(stat.isFile() && stat.nlink === 1 && stat.size <= max && private_(stat), `Unsafe state file: ${path}`);
    return await readFile(file, 'utf8');
  } finally { await file.close(); }
}

export async function writePrivateFile(path: string, data: string) {
  const temporary = path + '.' + randomUUID();
  try {
    await writeFile(temporary, data, { flag: 'wx', mode: 0o600 });
    await rename(temporary, path);
  } finally { await rm(temporary, { force: true }); }
}

/** Single-writer lock. A lock left by a process that no longer exists is replaced. */
export async function withLock<T>(path: string, run: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      const handle = await open(path, 'wx', 0o600);
      await handle.writeFile(String(process.pid));
      await handle.close();
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || attempt) throw error;
      const owner = Number(await readFile(path, 'utf8').catch(() => ''));
      let alive = false;
      try { alive = Number.isSafeInteger(owner) && owner > 0 && process.kill(owner, 0); }
      catch (probe) { alive = (probe as NodeJS.ErrnoException).code === 'EPERM'; }
      check(!alive, `State is locked by running process ${owner}: ${path}`);
      await rm(path, { force: true });
    }
  }
  try { return await run(); }
  finally { await rm(path, { force: true }); }
}
