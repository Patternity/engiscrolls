import { execFileSync } from 'node:child_process';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { check } from '../github';
import { verifyCertificate, type TrustSnapshot } from './certificate';
import { resolvePublicRepository } from './source';

function git(directory: string, ...args: string[]) {
  return execFileSync('git', args, { cwd: directory, encoding: 'utf8', timeout: 5000 }).trim();
}

export async function installCertificate(directory: string, repositoryId: number, envelope: string, trust: TrustSnapshot, current: boolean) {
  const local = resolve(directory);
  check(git(local, 'rev-parse', '--show-toplevel') === local, 'Choose the Git worktree root explicitly');
  const repo = await resolvePublicRepository(repositoryId);
  const remote = git(local, 'remote', 'get-url', 'origin');
  const expected = new Set([`https://github.com/${repo.full_name}`, `https://github.com/${repo.full_name}.git`,
    `git@github.com:${repo.full_name}.git`, `ssh://git@github.com/${repo.full_name}.git`].map(url => url.toLowerCase()));
  check(expected.has(remote.toLowerCase()), 'Worktree origin does not match certified repository');
  const { payload } = await verifyCertificate(envelope, { id: repo.id, ownerId: repo.owner.id }, trust);
  check(git(local, 'cat-file', '-t', payload.revision) === 'commit', 'Fetch the certified source commit first');
  let slot = local;
  for (const component of ['.engiscroll', 'certificates', payload.id.split('/')[1]]) {
    slot = join(slot, component);
    try { await mkdir(slot); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    check((await lstat(slot)).isDirectory(), 'Certificate directory is not a real directory');
  }
  const history = join(slot, payload.revision + '.json');
  try { await writeFile(history, envelope, { flag: 'wx' }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    check((await lstat(history)).isFile() && await readFile(history, 'utf8') === envelope, 'Existing historical envelope differs');
  }
  if (current) {
    const staging = join(slot, randomUUID() + '.tmp');
    try {
      await writeFile(staging, envelope, { flag: 'wx' });
      await rename(staging, join(slot, 'current.json'));
    } finally { await rm(staging, { force: true }); }
  }
  return { history, ...(current && { current: join(slot, 'current.json') }) };
}
