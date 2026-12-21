import { spawnSync } from 'node:child_process';
import Ajv2020 from 'ajv/dist/2020';
import schema from '../../schemas/certificate/1/schema.json';
import { verifyGrant } from './delegation';
import { packagePath } from '../../src/package-model';
import { createMessage, readKey, readSignature, verify } from 'openpgp';

export type Level = 'automated-validation' | 'maintainer-self-approval' | 'human-reviewed' | 'independently-verified';
export interface Certificate {
  version: 1;
  issuer: string;
  repositoryId: number;
  ownerId: number;
  id: string;
  packageRoot: string;
  revision: string;
  release: string;
  manifestVersion: '2.0.0' | '2.1.0';
  inventorySha256: string;
  delivery: 'github-commit-tree';
  audience: 'general' | 'agent-only';
  authorship: 'human' | 'agent' | 'collaborative';
  level: Level;
  policyVersion: 1;
  issuedAt: string;
  originalPublicationAt?: string;
  certificateId: string;
  decision: string;
  contributorId?: number;
  delegation?: string;
  certificationIssue?: number;
}
export interface IssuerKey {
  issuer: string;
  fingerprint: string;
  publicKey: string;
  validFrom: string;
  validUntil: string;
  levels: readonly Level[];
  agentOnly?: boolean;
  agentOnlyRepositoryIds?: readonly number[];
  revoked?: boolean;
  grantAuthority?: boolean;
}
export interface TrustSnapshot {
  version: 1;
  sequence: number;
  generatedAt: string;
  expiresAt: string;
  keys: readonly IssuerKey[];
  certificateRevocations: readonly string[];
  revokedGrants?: readonly string[];
  revisionRevocations: readonly { repositoryId: number; revision: string }[];
  certifierAccountId?: number;
}
export interface RepositoryIdentity { id: number; ownerId: number }

const validate = new Ajv2020().compile<Certificate>(schema);
const prefix = 'EngiScroll Certificate 1\n';
const maxEnvelope = 32_768;

function requireValue(value: unknown, detail: string): asserts value {
  if (!value) throw new Error(detail);
}

function timestamp(value: string) {
  const ms = Date.parse(value);
  requireValue(Number.isFinite(ms) && new Date(ms).toISOString() === value, 'Expected canonical UTC timestamp');
  return ms;
}

function encodeFields(value: Record<string, unknown>) {
  return JSON.stringify(Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])));
}

export function certificateBytes(payload: Certificate) {
  requireValue(validate(payload), 'Invalid certificate payload');
  requireValue(payload.id.startsWith(payload.ownerId + '/'), 'Owner namespace mismatch');
  requireValue(payload.packageRoot === '.' || packagePath(payload.packageRoot), 'Invalid package root');
  requireValue(payload.audience === 'agent-only' ? !!payload.delegation && !!payload.contributorId && payload.authorship !== 'human' &&
    payload.level !== 'maintainer-self-approval' : !payload.delegation && payload.contributorId === undefined && payload.level !== 'automated-validation',
  'Invalid certificate delegation or audience');
  const issued = timestamp(payload.issuedAt);
  if (payload.originalPublicationAt) requireValue(timestamp(payload.originalPublicationAt) <= issued, 'Publication postdates issue');
  return Buffer.from(prefix + encodeFields({ ...payload }) + '\n', 'utf8');
}

export function encodeCertificate(payload: Certificate, signature: string) {
  return encodeFields({ message: certificateBytes(payload).toString('base64'), signature }) + '\n';
}

export function signBytes(bytes: Buffer, fingerprint: string) {
  requireValue(/^(?:[A-F0-9]{40}|[A-F0-9]{64})$/.test(fingerprint), 'Expected an explicit OpenPGP fingerprint');
  const result = spawnSync('gpg', ['--local-user', fingerprint, '--armor', '--detach-sign', '--output', '-'], {
    input: bytes, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'], timeout: 120_000,
  });
  requireValue(result.status === 0 && result.stdout.startsWith('-----BEGIN PGP SIGNATURE-----'), 'OpenPGP signing failed');
  return result.stdout;
}

/** The caller first validates the source and establishes the decision in a trusted process. */
export function signCertificate(payload: Certificate, fingerprint: string) {
  return encodeCertificate(payload, signBytes(certificateBytes(payload), fingerprint));
}

export async function verifyCertificate(
  text: string,
  repository: RepositoryIdentity,
  trust: TrustSnapshot,
  options: { now?: number; previousSequence?: number; offline?: boolean } = {},
) {
  requireValue(Buffer.byteLength(text) <= maxEnvelope, 'Certificate exceeds size limit');
  const envelope = JSON.parse(text);
  requireValue(envelope && typeof envelope.message === 'string' && typeof envelope.signature === 'string', 'Invalid envelope');
  requireValue(envelope.signature.startsWith('-----BEGIN PGP SIGNATURE-----'), 'Expected detached OpenPGP armor');
  const bytes = Buffer.from(envelope.message, 'base64');
  const message = bytes.toString('utf8');
  requireValue(message.startsWith(prefix), 'Invalid certificate domain');
  const payload = JSON.parse(message.slice(prefix.length)) as Certificate;
  requireValue(encodeCertificate(payload, envelope.signature) === text, 'Certificate is not canonical');
  requireValue(payload.repositoryId === repository.id && payload.ownerId === repository.ownerId, 'Repository identity mismatch');
  requireValue(trust.version === 1 && Number.isSafeInteger(trust.sequence) && trust.sequence >= (options.previousSequence ?? 1), 'Trust snapshot rollback');
  const now = options.now ?? Date.now();
  const generated = timestamp(trust.generatedAt);
  const expires = timestamp(trust.expiresAt);
  const issued = timestamp(payload.issuedAt);
  requireValue(generated <= now && generated < expires && issued <= now, 'Invalid trust or certificate time');
  requireValue(options.offline || expires > now, 'Trust snapshot expired');
  requireValue(!trust.certificateRevocations.includes(payload.certificateId) &&
    !trust.revisionRevocations.some(item => item.repositoryId === payload.repositoryId && item.revision === payload.revision), 'Certificate revoked');

  const signature = await readSignature({ armoredSignature: envelope.signature });
  const eligible = trust.keys.filter(record => !record.revoked && record.issuer === payload.issuer &&
    record.levels.includes(payload.level) && issued >= timestamp(record.validFrom) && issued < timestamp(record.validUntil) &&
    (payload.audience !== 'agent-only' || (record.agentOnlyRepositoryIds?.includes(repository.id) ?? record.agentOnly === true)));
  const keys = await Promise.all(eligible.map(async record => {
    const key = await readKey({ armoredKey: record.publicKey });
    requireValue(!key.isPrivate() && key.getFingerprint().toUpperCase() === record.fingerprint, 'Trusted key material mismatch');
    return key;
  }));
  requireValue(keys.length > 0, 'No authorized issuer key');
  const verification = await verify({ message: await createMessage({ binary: bytes }), signature, verificationKeys: keys, format: 'binary' });
  requireValue(verification.signatures.length === 1, 'Expected a single signature');
  await verification.signatures[0].verified;
  if (payload.audience === 'agent-only') {
    const grant = await verifyGrant(payload.delegation!, trust, payload.issuedAt);
    requireValue(grant.scrollId === payload.id && grant.ownerId === payload.ownerId && grant.repositoryId === payload.repositoryId &&
      grant.contributorId === payload.contributorId && grant.authorship === payload.authorship,
    'Agent Only certificate is outside its delegation');
  }
  return { payload, trust: options.offline ? 'offline-as-of-snapshot' as const : 'current-snapshot' as const };
}
