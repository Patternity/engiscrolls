import { constants } from 'node:fs';
import { mkdir, mkdtemp, open, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createMessage, readKey, readSignature, verify } from 'openpgp';
import Ajv2020 from 'ajv/dist/2020';
import { check, readBody } from '../github';
import { sha256 } from '../validate-package';
import schema from '../../schemas/trust/1/schema.json';
import type { TrustSnapshot } from './certificate';

export interface TrustRoot { fingerprint: string; publicKey: string; minimumSequence: number; snapshotUrl?: string }
const domain = 'EngiScroll Trust Snapshot 1\n';
const max = 1024 * 1024;

export async function fetchTrust(root: TrustRoot) {
  check(root.snapshotUrl, 'No trust update URL was provisioned');
  const url = new URL(root.snapshotUrl);
  check(url.protocol === 'https:' && !url.username && !url.password && !url.hash && !url.search,
    'Invalid provisioned trust update URL');
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000), redirect: 'error' });
  check(response.ok, `Trust update unavailable (HTTP ${response.status})`);
  return new TextDecoder('utf-8', { fatal: true }).decode(await readBody(response, max, 'Trust update exceeds size limit'));
}
const validate = new Ajv2020().compile<TrustSnapshot>(schema);

function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    const fields = value as Record<string, unknown>;
    return '{' + Object.keys(fields).sort().map(key => JSON.stringify(key) + ':' + canonical(fields[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

export function trustBytes(snapshot: TrustSnapshot) {
  check(validate(snapshot), 'Invalid trust snapshot');
  return Buffer.from(domain + canonical(snapshot) + '\n');
}

export function trustEnvelope(snapshot: TrustSnapshot, signature: string) {
  return JSON.stringify({ message: trustBytes(snapshot).toString('base64'), signature }) + '\n';
}

function timestamp(date: string) {
  const ms = Date.parse(date);
  check(Number.isFinite(ms) && new Date(ms).toISOString() === date, 'Invalid trust timestamp');
  return ms;
}

export async function verifyTrust(text: string, root: TrustRoot, now = Date.now(), offline = false) {
  check(Buffer.byteLength(text) <= max, 'Trust envelope too large');
  check(Number.isSafeInteger(root.minimumSequence) && root.minimumSequence >= 1, 'Invalid trust root sequence');
  const envelope = JSON.parse(text);
  check(envelope && typeof envelope.message === 'string' && typeof envelope.signature === 'string' &&
    envelope.signature.startsWith('-----BEGIN PGP SIGNATURE-----'), 'Invalid trust envelope');
  const bytes = Buffer.from(envelope.message, 'base64');
  const message = bytes.toString('utf8');
  check(message.startsWith(domain), 'Invalid trust domain');
  const snapshot = JSON.parse(message.slice(domain.length)) as TrustSnapshot;
  check(trustEnvelope(snapshot, envelope.signature) === text, 'Trust envelope is not canonical');
  check(new Set(snapshot.keys.map(key => key.fingerprint)).size === snapshot.keys.length, 'Duplicate trust key fingerprint');
  for (const key of snapshot.keys) check(timestamp(key.validFrom) < timestamp(key.validUntil), 'Invalid trust key interval');
  const generated = timestamp(snapshot.generatedAt);
  const expires = timestamp(snapshot.expiresAt);
  check(snapshot.sequence >= root.minimumSequence && generated <= now && generated < expires &&
    expires - generated <= 7 * 86400_000 && (offline || now < expires), 'Expired or inadmissible trust checkpoint');
  const pinned = await readKey({ armoredKey: root.publicKey });
  check(!pinned.isPrivate() && pinned.getFingerprint().toUpperCase() === root.fingerprint, 'Trust root fingerprint mismatch');
  const signature = await readSignature({ armoredSignature: envelope.signature });
  const result = await verify({ message: await createMessage({ binary: bytes }), signature, verificationKeys: pinned, format: 'binary' });
  check(result.signatures.length === 1, 'Expected one trust signature');
  await result.signatures[0].verified;
  return { snapshot, digest: sha256(bytes) };
}

/** Persist the exact authenticated checkpoint under a single-writer lock. */
export async function acceptTrust(home: string, root: TrustRoot, proposed?: string, now = Date.now()) {
  const directory = resolve(home, 'trust-v3');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const lock = join(directory, 'update.lock');
  const handle = await open(lock, 'wx', 0o600);
  try {
    const path = join(directory, root.fingerprint + '.json');
    check(/^(?:[A-F0-9]{40}|[A-F0-9]{64})$/.test(root.fingerprint), 'Invalid trust root fingerprint');
    let cached: string | undefined;
    try {
      const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const stat = await file.stat();
        check(stat.isFile() && stat.nlink === 1 && stat.size <= max && !(stat.mode & 0o022), 'Unsafe trust cache');
        cached = await file.readFile('utf8');
      } finally { await file.close(); }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const previous = cached === undefined ? undefined : await verifyTrust(cached, root, now, true);
    if (proposed === undefined) {
      check(previous, 'No authenticated offline trust checkpoint');
      return { snapshot: previous.snapshot, freshness: 'offline' as const };
    }
    const next = await verifyTrust(proposed, root, now);
    if (previous) {
      check(next.snapshot.sequence >= previous.snapshot.sequence &&
        (next.snapshot.sequence !== previous.snapshot.sequence || next.digest === previous.digest), 'Trust checkpoint rollback or replacement');
      check(previous.snapshot.certificateRevocations.every(id => next.snapshot.certificateRevocations.includes(id)) &&
        previous.snapshot.revisionRevocations.every(rev => next.snapshot.revisionRevocations.some(item =>
          item.repositoryId === rev.repositoryId && item.revision === rev.revision)) &&
        previous.snapshot.keys.filter(key => key.revoked).every(key => next.snapshot.keys.some(item => item.fingerprint === key.fingerprint && item.revoked) &&
          !next.snapshot.keys.some(item => item.fingerprint === key.fingerprint && !item.revoked)) &&
        (previous.snapshot.revokedGrants ?? []).every(id => next.snapshot.revokedGrants?.includes(id)), 'Trust checkpoint removed a revocation');
    }
    const staging = await mkdtemp(join(directory, 'pending-'));
    try {
      const file = join(staging, 'checkpoint');
      await writeFile(file, proposed, { mode: 0o600 });
      await rename(file, path);
    } finally { await rm(staging, { recursive: true, force: true }); }
    return { snapshot: next.snapshot, freshness: 'current' as const };
  } finally {
    await handle.close();
    await rm(lock);
  }
}
