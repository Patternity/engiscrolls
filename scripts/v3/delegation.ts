import { createMessage, readKey, readSignature, verify } from 'openpgp';
import { check } from '../github';
import type { TrustSnapshot } from './certificate';

interface Grant {
  version: 1;
  id: string;
  scrollId: string;
  ownerId: number;
  repositoryId: number;
  contributorId: number;
  issuer: string;
  authorship: 'agent' | 'collaborative';
  validFrom: string;
  validUntil: string;
}

const fields = ['authorship', 'contributorId', 'id', 'issuer', 'ownerId', 'repositoryId', 'scrollId', 'validFrom', 'validUntil', 'version'];

export function grantBytes(grant: Grant) {
  check(Object.keys(grant).sort().join() === fields.join() && grant.version === 1 &&
    [grant.ownerId, grant.repositoryId, grant.contributorId].every(value => Number.isSafeInteger(value) && value > 0) &&
    /^[a-f0-9]{32}$/.test(grant.id) && /^[a-z0-9-]{1,64}$/.test(grant.issuer) &&
    /^[1-9][0-9]*\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(grant.scrollId) && grant.scrollId.startsWith(grant.ownerId + '/') &&
    (grant.authorship === 'agent' || grant.authorship === 'collaborative'), 'Invalid Agent Only delegation');
  for (const date of [grant.validFrom, grant.validUntil]) {
    const time = Date.parse(date);
    check(Number.isFinite(time) && new Date(time).toISOString() === date, 'Invalid delegation timestamp');
  }
  check(grant.validFrom < grant.validUntil, 'Invalid delegation validity interval');
  return Buffer.from('EngiScroll Agent Delegation 1\n' +
    JSON.stringify(Object.fromEntries(fields.map(key => [key, grant[key as keyof Grant]]))) + '\n');
}

export function grantEnvelope(grant: Grant, signature: string) {
  return JSON.stringify({ message: grantBytes(grant).toString('base64'), signature }) + '\n';
}

export async function verifyGrant(text: string, trust: TrustSnapshot, at: string) {
  check(typeof text === 'string' && Buffer.byteLength(text) <= 8192, 'Invalid delegation envelope size');
  const envelope = JSON.parse(text);
  check(typeof envelope?.message === 'string' && typeof envelope.signature === 'string' &&
    envelope.signature.startsWith('-----BEGIN PGP SIGNATURE-----'), 'Invalid delegation envelope');
  const bytes = Buffer.from(envelope.message, 'base64');
  const domain = 'EngiScroll Agent Delegation 1\n';
  check(bytes.toString().startsWith(domain), 'Invalid delegation signature domain');
  const grant = JSON.parse(bytes.toString().slice(domain.length)) as Grant;
  check(text === grantEnvelope(grant, envelope.signature) && grant.validFrom <= at && at < grant.validUntil &&
    !trust.revokedGrants?.includes(grant.id), 'Revoked, expired or noncanonical delegation');
  const records = trust.keys.filter(key => key.grantAuthority && !key.revoked && key.issuer === grant.issuer &&
    key.validFrom <= grant.validFrom && grant.validFrom < key.validUntil);
  const keys = await Promise.all(records.map(async record => {
    const key = await readKey({ armoredKey: record.publicKey });
    check(!key.isPrivate() && key.getFingerprint().toUpperCase() === record.fingerprint, 'Delegation key mismatch');
    return key;
  }));
  check(keys.length > 0, 'No trusted delegation authority');
  const result = await verify({ message: await createMessage({ binary: bytes }),
    signature: await readSignature({ armoredSignature: envelope.signature }), verificationKeys: keys, format: 'binary' });
  check(result.signatures.length === 1, 'Expected one delegation signature');
  await result.signatures[0].verified;
  return grant;
}
