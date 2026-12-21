import { join, resolve } from 'node:path';
import { createMessage, readKey, readSignature, verify } from 'openpgp';
import Ajv2020 from 'ajv/dist/2020';
import { check, readBody } from '../github';
import { sha256 } from '../validate-package';
import schema from '../../schemas/trust/1/schema.json';
import type { TrustSnapshot } from './certificate';
import { privateDirectory, readPrivateFile, withLock, writePrivateFile } from './state';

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

export function trustEnvelope(snapshot: TrustSnapshot, signature: string, delegation?: string) {
  return JSON.stringify({ message: trustBytes(snapshot).toString('base64'), signature, ...(delegation && { delegation }) }) + '\n';
}

/**
 * The offline root signs a long-lived delegation to online snapshot keys, so
 * the weekly snapshot does not require the root key.
 */
export interface TrustDelegation {
  version: 1;
  generatedAt: string;
  expiresAt: string;
  keys: { fingerprint: string; publicKey: string }[];
  // SHA-256 of the authority fields the delegated keys may not change (issuer
  // keys and the certification account). An automated snapshot signer can then
  // only refresh time and sequence and add revocations.
  authority?: string;
}

export function trustAuthority(snapshot: Pick<TrustSnapshot, 'keys' | 'certifierAccountId'>) {
  return sha256(canonical({ certifierAccountId: snapshot.certifierAccountId ?? null, keys: snapshot.keys }));
}
const delegationDomain = 'EngiScroll Trust Delegation 1\n';

export function delegationBytes(delegation: TrustDelegation) {
  check(delegation?.version === 1 && ['expiresAt,generatedAt,keys,version', 'authority,expiresAt,generatedAt,keys,version']
    .includes(Object.keys(delegation).sort().join()) && (delegation.authority === undefined || /^[a-f0-9]{64}$/.test(delegation.authority)) &&
    Array.isArray(delegation.keys) && delegation.keys.length > 0 && delegation.keys.length <= 8 &&
    delegation.keys.every(key => Object.keys(key).sort().join() === 'fingerprint,publicKey' &&
      /^(?:[A-F0-9]{40}|[A-F0-9]{64})$/.test(key.fingerprint) && typeof key.publicKey === 'string' && key.publicKey.length <= 16_384),
  'Invalid trust delegation');
  return Buffer.from(delegationDomain + canonical(delegation) + '\n');
}

export function delegationEnvelope(delegation: TrustDelegation, signature: string) {
  return JSON.stringify({ message: delegationBytes(delegation).toString('base64'), signature }) + '\n';
}

async function signedBy(bytes: Buffer, armoredSignature: string, verificationKeys: Awaited<ReturnType<typeof readKey>>[]) {
  const result = await verify({ message: await createMessage({ binary: bytes }),
    signature: await readSignature({ armoredSignature }), verificationKeys, format: 'binary' });
  check(result.signatures.length === 1, 'Expected one trust signature');
  await result.signatures[0].verified;
}

async function readTrustKey(fingerprint: string, publicKey: string) {
  const key = await readKey({ armoredKey: publicKey });
  check(!key.isPrivate() && key.getFingerprint().toUpperCase() === fingerprint, 'Trust key fingerprint mismatch');
  return key;
}

async function delegatedKeys(text: string, root: TrustRoot, snapshotGenerated: number, now: number, offline: boolean) {
  const envelope = JSON.parse(text);
  check(typeof envelope?.message === 'string' && typeof envelope.signature === 'string', 'Invalid trust delegation envelope');
  const bytes = Buffer.from(envelope.message, 'base64');
  check(bytes.toString('utf8').startsWith(delegationDomain), 'Invalid trust delegation domain');
  const delegation = JSON.parse(bytes.toString('utf8').slice(delegationDomain.length)) as TrustDelegation;
  check(delegationEnvelope(delegation, envelope.signature) === text, 'Trust delegation is not canonical');
  const generated = timestamp(delegation.generatedAt);
  const expires = timestamp(delegation.expiresAt);
  // The delegation must cover the snapshot's creation; offline checks stay "as of" that snapshot.
  check(generated <= snapshotGenerated && snapshotGenerated < expires && expires - generated <= 400 * 86400_000 && (offline || now < expires),
    'Expired or inadmissible trust delegation');
  await signedBy(bytes, envelope.signature, [await readTrustKey(root.fingerprint, root.publicKey)]);
  return { keys: await Promise.all(delegation.keys.map(key => readTrustKey(key.fingerprint, key.publicKey))), authority: delegation.authority };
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
    envelope.signature.startsWith('-----BEGIN PGP SIGNATURE-----') &&
    (envelope.delegation === undefined || typeof envelope.delegation === 'string'), 'Invalid trust envelope');
  const bytes = Buffer.from(envelope.message, 'base64');
  const message = bytes.toString('utf8');
  check(message.startsWith(domain), 'Invalid trust domain');
  const snapshot = JSON.parse(message.slice(domain.length)) as TrustSnapshot;
  check(trustEnvelope(snapshot, envelope.signature, envelope.delegation) === text, 'Trust envelope is not canonical');
  check(new Set(snapshot.keys.map(key => key.fingerprint)).size === snapshot.keys.length, 'Duplicate trust key fingerprint');
  for (const key of snapshot.keys) check(timestamp(key.validFrom) < timestamp(key.validUntil), 'Invalid trust key interval');
  const generated = timestamp(snapshot.generatedAt);
  const expires = timestamp(snapshot.expiresAt);
  check(snapshot.sequence >= root.minimumSequence && generated <= now && generated < expires &&
    expires - generated <= 7 * 86400_000 && (offline || now < expires), 'Expired or inadmissible trust checkpoint');
  let keys;
  if (envelope.delegation === undefined) {
    keys = [await readTrustKey(root.fingerprint, root.publicKey).catch(() => { throw new Error('Trust root fingerprint mismatch'); })];
  } else {
    const delegated = await delegatedKeys(envelope.delegation, root, generated, now, offline);
    check(delegated.authority === undefined || delegated.authority === trustAuthority(snapshot),
      'Delegated snapshot changes issuer keys or the certification account');
    keys = delegated.keys;
  }
  await signedBy(bytes, envelope.signature, keys);
  return { snapshot, digest: sha256(bytes) };
}

/** Persist the exact authenticated checkpoint under a single-writer lock. */
export async function acceptTrust(home: string, root: TrustRoot, proposed?: string, now = Date.now()) {
  check(/^(?:[A-F0-9]{40}|[A-F0-9]{64})$/.test(root.fingerprint), 'Invalid trust root fingerprint');
  const directory = resolve(home, 'trust-v3');
  await privateDirectory(directory);
  return withLock(join(directory, 'update.lock'), async () => {
    const path = join(directory, root.fingerprint + '.json');
    const cached = await readPrivateFile(path, max);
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
    await writePrivateFile(path, proposed);
    return { snapshot: next.snapshot, freshness: 'current' as const };
  });
}
