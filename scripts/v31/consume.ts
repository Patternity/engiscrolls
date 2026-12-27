import { join } from 'node:path';
import { PackageStore } from './store';
import { privateDirectory, readPrivateFile, withLock, writePrivateFile } from './state';
import { api, packageFromArchive, request } from './http';
import {
  certificatePath, checkTrustUpdate, sha256, snapshotUrls, timestamp, verifyCertificate, verifyTrust, type TrustRoot, type TrustSnapshot2,
} from '../../src/v31/core';

/** Stores the last authenticated Trust 2 snapshot; refuses rollback and dropped revocations. */
export async function acceptTrust(home: string, root: TrustRoot, proposed?: string, now = Date.now()) {
  const directory = join(home, 'trust-v31');
  await privateDirectory(directory);
  return withLock(join(directory, 'update.lock'), async () => {
    const path = join(directory, root.fingerprint + '.json');
    const cached = await readPrivateFile(path, 1024 * 1024);
    const previous = cached === undefined ? undefined : await verifyTrust(cached, root, now, true);
    if (proposed === undefined) {
      if (!previous) throw new Error('No authenticated trust snapshot for offline use');
      return { snapshot: previous.snapshot, freshness: 'offline' as const, expired: timestamp(previous.snapshot.expiresAt) <= now };
    }
    const next = await verifyTrust(proposed, root, now);
    checkTrustUpdate(previous?.snapshot, next.snapshot, previous?.digest, next.digest);
    await writePrivateFile(path, proposed);
    return { snapshot: next.snapshot, freshness: 'current' as const, expired: false };
  });
}

/**
 * Fresh trust from the first location that yields an acceptable snapshot.
 * Every candidate goes through acceptTrust, so a stale or foreign location can
 * neither roll back the stored sequence nor drop a revocation.
 */
export async function fetchTrust(home: string, root: TrustRoot, now = Date.now()) {
  let failure: unknown;
  for (const url of snapshotUrls(root)) {
    try {
      return await acceptTrust(home, root, (await request(url, { max: 1024 * 1024 })).bytes.toString('utf8'), now);
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}

const rootKey = async (packageRoot: string) => packageRoot === '.' ? 'root' : 'r' + (await sha256(packageRoot)).slice(0, 16);

/**
 * Verifies and installs one certified package without any catalog, search,
 * star list or Issue. Requests: trust snapshot, one repository lookup, the
 * certificate at commit B and one archive of revision A (zero when cached).
 */
export async function consume(input: {
  repositoryId: number; packageRoot: string; certificateCommit?: string; certificateSha256?: string;
  home: string; root: TrustRoot; offline?: boolean; token?: string; now?: number;
}) {
  const now = input.now ?? Date.now();
  const store = new PackageStore(input.home);
  const trust = input.offline ? await acceptTrust(input.home, input.root, undefined, now)
    : await fetchTrust(input.home, input.root, now);
  const key = await rootKey(input.packageRoot);
  const stateDirectory = join(input.home, 'state', 'v31', String(input.repositoryId), key);
  await privateDirectory(stateDirectory);
  const identityPath = join(stateDirectory, 'identity.json');
  let identity: { fullName: string; ownerId: number };
  if (input.offline) {
    const cached = await readPrivateFile(identityPath, 4096);
    if (!cached) throw new Error('This repository was never verified on this computer');
    identity = JSON.parse(cached);
  } else {
    const repo = (await api(`/repositories/${input.repositoryId}`, { token: input.token })).json<{ id: number; full_name: string; owner: { id: number }; private: boolean }>();
    if (repo.id !== input.repositoryId || repo.private) throw new Error('Repository unavailable under this ID');
    identity = { fullName: repo.full_name, ownerId: repo.owner.id };
    await writePrivateFile(identityPath, JSON.stringify(identity));
  }
  const explicit = Boolean(input.certificateCommit);
  let commit = input.certificateCommit;
  if (!commit) {
    if (input.offline) throw new Error('Offline use needs the exact certificate commit');
    commit = (await api(`/repos/${identity.fullName}/commits/HEAD`, { token: input.token })).json<{ sha: string }>().sha;
  }
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error('Invalid certificate commit');
  const certificateRecord = join(stateDirectory, commit + '.cert.json');
  let text = await readPrivateFile(certificateRecord, 256 * 1024);
  if (text === undefined) {
    if (input.offline) throw new Error('No cached certificate for this commit');
    text = (await request(`https://raw.githubusercontent.com/${identity.fullName}/${commit}/${certificatePath(input.packageRoot)}`, { max: 256 * 1024 })).bytes.toString('utf8');
  }
  if (input.certificateSha256 && await sha256(text) !== input.certificateSha256) throw new Error('Certificate differs from the pinned SHA-256');
  // An expired snapshot still verifies cached material offline, but never a new installation.
  const verified = await verifyCertificate(text, { id: input.repositoryId, ownerId: identity.ownerId }, trust.snapshot, input.packageRoot, 'display', trust.expired ? timestamp(trust.snapshot.generatedAt) : now);
  if (verified.restrictions.length) throw new Error(`Certificate is restricted: ${verified.restrictions.map(item => item.kind).join(', ')}`);
  await writePrivateFile(certificateRecord, text);
  // Rollback protection for the ordinary update path; an explicit pin is reported as historical.
  const latestPath = join(stateDirectory, 'latest.json');
  const latest = JSON.parse(await readPrivateFile(latestPath, 4096) ?? 'null') as { issuedAt: string; revision: string } | null;
  const older = latest && timestamp(verified.payload.issuedAt) < timestamp(latest.issuedAt);
  if (older && !explicit) throw new Error(`The published certificate is older than one already accepted (${latest!.revision}); refusing a silent rollback`);
  if (!older) await writePrivateFile(latestPath, JSON.stringify({ issuedAt: verified.payload.issuedAt, revision: verified.payload.revision }));
  let archiveBytes = 0;
  const installed = await store.acquireInventory(['v31', String(input.repositoryId), key, verified.payload.revision], verified.inventory, async () => {
    const archive = await packageFromArchive(identity.fullName, verified.payload.revision, input.packageRoot);
    archiveBytes = archive.archiveBytes;
    return archive.files;
  }, input.offline || trust.expired);
  return { id: `${input.repositoryId}/${input.packageRoot}`, title: verified.card.title, release: verified.payload.release, revision: verified.payload.revision,
    certificateCommit: commit, audience: verified.payload.audience, level: verified.payload.level, directory: installed.directory,
    skill: join(installed.directory, 'SKILL.md'), reused: installed.reused, archiveBytes, historical: Boolean(older),
    trust: trust.freshness === 'current' ? 'current' : trust.expired ? 'expired-offline' : 'offline-as-of-snapshot' };
}
