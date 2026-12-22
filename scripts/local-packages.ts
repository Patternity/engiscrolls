import { constants } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { unzipSync } from 'fflate';
import { check, readBody, shaPattern } from './github';
import { limits, readLocalPackage, sha256 } from './validate-package';
import { packagePath, type PackageFile } from '../src/package-model';
import { scrollIdentifier, site } from '../src/community-model';
import { onboardingDiscovery, onboardingId, resolutionDirectory, type Resolution } from '../src/resolution';

import { verifyCertificate, type Certificate, type RepositoryIdentity, type TrustSnapshot } from './v3/certificate';
import { verifyPackageInventory } from './v3/source';

type Read = (url: string, limit: number) => Promise<Buffer>;
interface CachedRecord { resolution: Resolution; inventory: string }
interface State { version: 1; revision: string }
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const hex = /^[a-f0-9]{64}$/;
const inventoryLimit = 64 * 1024;

export function decodeResolution(text: string): Resolution {
  const value: Resolution = JSON.parse(text);
  check(value?.version === 1 && scrollIdentifier.test(value.id) && value.id.length <= 100 &&
    typeof value.release === 'string' && value.release.length <= 80 && shaPattern.test(value.revision) &&
    hex.test(value.sha256) && hex.test(value.inventorySha256) && value.skill === 'SKILL.md', 'Invalid approved resolution record');
  const root = site + resolutionDirectory(value.id, value.revision, value.sha256);
  check(value.archive === root + 'package.zip' && value.inventory === root + 'inventory.json', 'Approved package URLs do not match the pinned identity');
  return value;
}

function readInventory(record: Resolution, text: string) {
  check(Buffer.byteLength(text) <= inventoryLimit && sha256(text) === record.inventorySha256, 'Inventory SHA-256 mismatch');
  const list: PackageFile[] = JSON.parse(text);
  check(Array.isArray(list) && list.length <= limits.count, 'Invalid package inventory');
  const files = new Map<string, PackageFile>();
  const names = new Set<string>();
  let total = 0;
  for (const item of list) {
    check(item && typeof item.path === 'string' && packagePath(item.path) &&
      !names.has(item.path.toLowerCase()) && Number.isSafeInteger(item.size) && item.size >= 0 &&
      item.size <= limits.file && hex.test(item.sha256), 'Unsafe package inventory entry');
    names.add(item.path.toLowerCase());
    files.set(item.path, item);
    total += item.size;
  }
  check(total <= limits.total && files.has(record.skill), 'Invalid package size or skill entrypoint');
  return files;
}

export async function readApproved(url: string, limit: number) {
  check(url.startsWith(site) && new URL(url).href === url && !/[?#]/.test(url), 'Untrusted package URL');
  const response = await fetch(url, { signal: AbortSignal.timeout(20000), redirect: 'error' });
  check(response.ok, `Approved metadata or package unavailable (HTTP ${response.status})`);
  return readBody(response, limit, 'Approved response exceeds byte limit');
}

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

function equalResolutions(a: Resolution, b: Resolution) {
  return a.id === b.id && a.revision === b.revision && a.release === b.release && a.sha256 === b.sha256 &&
    a.inventorySha256 === b.inventorySha256 && a.skill === b.skill && a.archive === b.archive && a.inventory === b.inventory;
}

export function targetPinnedRevision(url: string) {
  const relative = url.startsWith(site) ? url.slice(site.length) : '';
  return /^packages\/[1-9][0-9]*\/[a-z0-9-]+\/([a-f0-9]{40})\/[a-f0-9]{64}\/resolution\.json$/.exec(relative)?.[1];
}

export class PackageStore {
  readonly home: string;

  constructor(home: string, readonly read: Read = readApproved) {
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

  private async writeState(path: string, value: unknown) {
    await this.directories(dirname(path), true);
    const temporary = join(dirname(path), randomUUID() + '.tmp');
    try {
      await writeFile(temporary, JSON.stringify(value) + '\n', { flag: 'wx', mode: 0o600 });
      await rename(temporary, path);
    } finally { await rm(temporary, { force: true }); }
  }

  private recordPath(id: string, revision: string) {
    check(scrollIdentifier.test(id) && id.length <= 100 && shaPattern.test(revision), 'Invalid local EngiScroll identity');
    return join(this.home, 'state', 'resolutions', ...id.split('/'), revision + '.json');
  }

  private async cachedRecord(id: string, revision: string): Promise<CachedRecord | undefined> {
    const path = this.recordPath(id, revision);
    try {
      await this.directories(dirname(path), false);
      const value: CachedRecord = JSON.parse(decoder.decode(await safeFile(path, 2 * inventoryLimit)));
      const resolution = decodeResolution(JSON.stringify(value.resolution));
      check(resolution.id === id && resolution.revision === revision, 'Cached EngiScroll has a different identity');
      readInventory(resolution, value.inventory);
      return value;
    } catch (error) {
      if (!missing(error)) throw error;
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

  async acquire(input: Resolution, offline = false) {
    const record = decodeResolution(JSON.stringify(input));
    const local = await this.cachedRecord(record.id, record.revision);
    check(!local || equalResolutions(local.resolution, record), 'Approved metadata differs for the same immutable revision');
    check(!offline || local, 'No trusted cached inventory for offline use');
    const text = local?.inventory ?? decoder.decode(await this.read(record.inventory, inventoryLimit));
    const files = readInventory(record, text);
    const root = join(this.home, 'packages', ...record.id.split('/'), record.revision);
    try {
      await this.directories(root, false);
      await this.verifyDirectory(root, files);
      if (!local) await this.writeState(this.recordPath(record.id, record.revision), { resolution: record, inventory: text });
      return { id: record.id, revision: record.revision, directory: root, skill: join(root, record.skill), reused: true };
    } catch (error) {
      if (!missing(error)) throw error;
      // A file missing inside an existing directory is tampering or an
      // incomplete cache. It must not be overwritten as a side effect.
      try { await lstat(root); throw new Error('Local package is incomplete'); }
      catch (rootError) { if (!missing(rootError)) throw rootError; }
    }
    check(!offline, 'Approved package is unavailable in the local cache');
    const archive = await this.read(record.archive, limits.total * 2);
    check(sha256(archive) === record.sha256, 'Archive SHA-256 mismatch');
    const seen = new Set<string>();
    const extracted = unzipSync(archive, { filter: item => {
      const entry = files.get(item.name);
      check(entry && !seen.has(item.name) && entry.size === item.originalSize, 'Unexpected archive entry');
      seen.add(item.name);
      return true;
    } });
    check(seen.size === files.size, 'Archive is missing approved files');
    await this.directories(dirname(root), true);
    const temporary = await mkdtemp(join(dirname(root), '.staging-'));
    try {
      for (const [path, item] of files) {
        const bytes = extracted[path];
        check(bytes && bytes.length === item.size && sha256(bytes) === item.sha256, 'Extracted file integrity mismatch');
        const output = join(temporary, path);
        await mkdir(dirname(output), { recursive: true, mode: 0o700 });
        await writeFile(output, bytes, { flag: 'wx', mode: 0o600 });
      }
      await this.verifyDirectory(temporary, files);
      await rename(temporary, root);
      await this.writeState(this.recordPath(record.id, record.revision), { resolution: record, inventory: text });
    } finally { await rm(temporary, { recursive: true, force: true }); }
    return { id: record.id, revision: record.revision, directory: root, skill: join(root, record.skill), reused: false };
  }

  async acquireCertified(
    certificate: string,
    repository: RepositoryIdentity,
    trust: TrustSnapshot,
    load: (approved: Certificate) => Promise<ReadonlyMap<string, Buffer>>,
    options: { previousSequence?: number; offline?: boolean } = {},
  ) {
    const approval = await verifyCertificate(certificate, repository, trust, options);
    const { payload } = approval;
    const directory = join(this.home, 'packages', ...payload.id.split('/'), payload.revision);
    const result = { ...approval, directory, skill: join(directory, 'SKILL.md') };
    try {
      await this.directories(directory, false);
      const pkg = verifyPackageInventory(payload, await readLocalPackage(directory));
      await this.verifyDirectory(directory, new Map(pkg.inventory.map(item => [item.path, item])));
      return { ...result, reused: true };
    } catch (error) {
      if (!missing(error)) throw error;
      try { await lstat(directory); throw new Error('Local certified package is incomplete'); }
      catch (rootError) { if (!missing(rootError)) throw rootError; }
    }
    check(!options.offline, 'No cached certified package for this revision');
    const pkg = verifyPackageInventory(payload, await load(payload));
    await this.directories(dirname(directory), true);
    const staging = await mkdtemp(join(dirname(directory), '.staging-'));
    try {
      for (const [path, bytes] of pkg.ordered) {
        const output = join(staging, path);
        await mkdir(dirname(output), { recursive: true, mode: 0o700 });
        await writeFile(output, bytes, { flag: 'wx', mode: 0o600 });
      }
      await this.verifyDirectory(staging, new Map(pkg.inventory.map(item => [item.path, item])));
      await rename(staging, directory);
    } finally { await rm(staging, { recursive: true, force: true }); }
    return { ...result, reused: false };
  }

  /**
   * Reuses or atomically installs a package whose exact file list is known
   * from a verified inventory. `load` is called only when no complete verified
   * copy exists; the loaded bytes must match the inventory exactly.
   */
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

  async cached(id: string, revision: string) {
    const local = await this.cachedRecord(id, revision);
    check(local, 'No previously approved local metadata for this exact revision');
    return this.acquire(local.resolution, true);
  }

  async onboarding(options: { offline?: boolean; revision?: string } = {}) {
    const statePath = join(this.home, 'state', 'onboarding.json');
    let fresh: Resolution | undefined;
    if (!options.offline && !options.revision) {
      let raw: Buffer | undefined;
      try { raw = await this.read(onboardingDiscovery, 8192); } catch { /* An offline run may use the last approved revision. */ }
      if (raw) fresh = decodeResolution(decoder.decode(raw));
    }
    if (fresh) {
      check(fresh.id === onboardingId, 'Unexpected Onboarding identity');
      const result = await this.acquire(fresh);
      await this.writeState(statePath, { version: 1, revision: fresh.revision });
      return { ...result, freshness: 'current' as const };
    }
    await this.directories(dirname(statePath), false);
    const state: State | undefined = options.revision ? undefined :
      JSON.parse(decoder.decode(await safeFile(statePath, 8192)));
    check(options.revision || state?.version === 1, 'No previous Onboarding state');
    const result = await this.cached(onboardingId, options.revision ?? state!.revision);
    return { ...result, freshness: options.revision ? 'pinned' as const : 'unknown' as const };
  }

  async target(url: string, id: string, revision: string, offline = false) {
    check(scrollIdentifier.test(id) && shaPattern.test(revision), 'Target requires its exact EngiScroll ID and Git revision');
    if (offline) return this.cached(id, revision);
    const pinned = targetPinnedRevision(url);
    check(pinned === revision && url.startsWith(site + 'packages/' + id + '/'), 'Target metadata URL is not pinned to the requested identity');
    const record = decodeResolution(decoder.decode(await this.read(url, 8192)));
    check(record.id === id && record.revision === revision, 'Target resolution does not match the requested revision');
    return this.acquire(record);
  }
}
