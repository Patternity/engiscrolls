import { constants } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { check } from '../github';
import { sha256 } from '../validate-package';
import { packagePath, type PackageFile } from '../../src/package-model';

function missing(error: unknown) {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

async function safeFile(path: string, limit: number) {
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = await file.stat();
    check(stat.isFile() && stat.nlink === 1 && stat.size <= limit &&
      (!process.getuid || (stat.uid === process.getuid() && !(stat.mode & 0o022))), 'Invalid local file or permissions');
    return await file.readFile();
  } finally { await file.close(); }
}

/**
 * Local package cache of the agent client. A package is installed atomically
 * and reused only while every file still matches its signed inventory.
 */
export class PackageStore {
  readonly home: string;

  constructor(home: string) {
    this.home = resolve(home);
  }

  private async directories(path: string, create: boolean) {
    const rest = relative(this.home, path);
    check(!rest.startsWith('..'), 'Local package path escapes ENGISCROLLS_HOME');
    if (create) await mkdir(this.home, { recursive: true, mode: 0o700 });
    let parent = this.home;
    for (const part of ['', ...rest.split(/[\\/]/).filter(Boolean)]) {
      if (part) {
        parent = join(parent, part);
        if (create) {
          try { await mkdir(parent, { mode: 0o700 }); }
          catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
        }
      }
      const stat = await lstat(parent);
      check(stat.isDirectory() && (!process.getuid || (stat.uid === process.getuid() && !(stat.mode & 0o022))),
        'Unsafe local directory or permissions');
    }
  }

  private async verifyDirectory(root: string, files: Map<string, PackageFile>) {
    const seen = new Set<string>();
    async function walk(prefix: string) {
      for (const name of await readdir(join(root, prefix))) {
        const path = prefix + name;
        check(packagePath(path), 'Unexpected local package path');
        const full = join(root, path);
        const stat = await lstat(full);
        if (stat.isDirectory()) {
          check([...files.keys()].some(file => file.startsWith(path + '/')) &&
            (!process.getuid || (stat.uid === process.getuid() && !(stat.mode & 0o022))), 'Unexpected local package directory');
          await walk(path + '/');
        } else {
          const item = files.get(path);
          check(item && stat.isFile(), 'Unexpected local package file');
          const data = await safeFile(full, item.size);
          check(data.length === item.size && sha256(data) === item.sha256, 'Local package integrity mismatch');
          seen.add(path);
        }
      }
    }
    await walk('');
    check(seen.size === files.size, 'Local package is incomplete');
  }

  async acquireInventory(segments: string[], inventory: readonly PackageFile[], load: () => Promise<ReadonlyMap<string, Buffer>>, offline = false) {
    check(segments.length > 0 && segments.every(part => /^[A-Za-z0-9_.-]{1,80}$/.test(part) && part !== '.' && part !== '..'), 'Invalid cache key');
    const expected = new Map(inventory.map(item => [item.path, item]));
    check(expected.size === inventory.length && inventory.every(item => packagePath(item.path)), 'Invalid package inventory');
    const directory = join(this.home, 'packages', ...segments);
    try {
      await this.directories(directory, false);
      await this.verifyDirectory(directory, expected);
      return { directory, reused: true };
    } catch (error) {
      if (!missing(error)) throw error;
      try { await lstat(directory); throw new Error('Local package is incomplete'); }
      catch (rootError) { if (!missing(rootError)) throw rootError; }
    }
    check(!offline, 'No cached package for this revision');
    const files = await load();
    check(files.size === expected.size, 'Downloaded package does not match the inventory');
    for (const [path, bytes] of files) {
      const item = expected.get(path);
      check(item && bytes.length === item.size && sha256(bytes) === item.sha256, `Downloaded file does not match the inventory: ${path}`);
    }
    await this.directories(dirname(directory), true);
    const staging = await mkdtemp(join(dirname(directory), '.staging-'));
    try {
      for (const [path, bytes] of files) {
        const output = join(staging, path);
        await mkdir(dirname(output), { recursive: true, mode: 0o700 });
        await writeFile(output, bytes, { flag: 'wx', mode: 0o600 });
      }
      await this.verifyDirectory(staging, expected);
      await rename(staging, directory);
    } finally { await rm(staging, { recursive: true, force: true }); }
    return { directory, reused: false };
  }
}
