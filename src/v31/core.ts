// EngiScrolls 3.1 portable core: Certificate 2, Trust 2, restrictions,
// request commands and locators. Runs unchanged in the browser, CI and the
// agent CLI. Only WebCrypto, TextEncoder and OpenPGP are required.

export const certificateFile = 'ENGISCROLL.cert.json';
export const certificateDomain = 'EngiScroll Certificate 2\n';
export const trustDomain = 'EngiScroll Trust Snapshot 2\n';
export const delegationDomain = 'EngiScroll Trust Delegation 1\n';
export const policyVersion = 'automated-v1';
/**
 * `automated-v1`: the source commit carries an OpenPGP signature of the
 * requester (`signerId`). `automated-v2` (3.3): the same checks without an
 * author signature; the authorized request names the exact commit, which must
 * be on the default branch. The intake labels each certificate with the policy
 * it met, so a signed request keeps producing a 3.1 certificate.
 */
export const policies = ['automated-v1', 'automated-v2'] as const;
export type Policy = typeof policies[number];
export const limits = { envelope: 128 * 1024, manifest: 32 * 1024, inventory: 64 * 1024, trust: 1024 * 1024 };

export type Audience = 'general' | 'agent-only';
export type Authorship = 'human' | 'agent' | 'collaborative';
export interface InventoryItem { path: string; size: number; sha256: string }

/** Signed fields of Certificate 2. The issuer pins the exact author commit A. */
export interface CertificatePayload {
  format: 'engiscroll-certificate';
  version: 2;
  certificateId: string;
  issuer: string;
  issuedAt: string;
  policy: Policy;
  decision: 'automated';
  level: 'automated-validation';
  repositoryId: number;
  ownerId: number;
  packageRoot: string;
  revision: string;
  scrollId: string;
  release: string;
  manifestVersion: '2.0.0' | '2.1.0';
  manifestSha256: string;
  inventorySha256: string;
  audience: Audience;
  authorship: Authorship;
  requesterId: number;
  /** OpenPGP signer of A, verified against the requester's registered keys. Present exactly under `automated-v1`. */
  signerId?: number;
  warnings: string[];
}

export interface TrustKey {
  issuer: string;
  fingerprint: string;
  publicKey: string;
  validFrom: string;
  validUntil: string;
  levels: string[];
  formats: number[];
  revoked?: boolean;
}

export interface Suspension {
  id: string;
  repositoryId: number;
  packageRoot?: string;
  revision?: string;
  issuance: boolean;
  display: boolean;
  until: string;
  reason: string;
}

/** Minimal signed trust state: keys and targeted restrictions only, never a list of grants. */
export interface TrustSnapshot2 {
  version: 2;
  sequence: number;
  generatedAt: string;
  expiresAt: string;
  keys: TrustKey[];
  revokedCertificates: string[];
  revokedRevisions: { repositoryId: number; packageRoot: string; revision: string }[];
  suspensions: Suspension[];
  rejections: { requestId: string; until: string }[];
}

export interface TrustRoot {
  fingerprint: string; publicKey: string; minimumSequence: number; snapshotUrl: string;
  /** Tried in order when `snapshotUrl` yields no acceptable snapshot; used while the trust repository moves. */
  fallbackSnapshotUrls?: string[];
}

/**
 * Snapshot locations in order. A location only adds availability: whatever
 * it serves must verify against the pinned root and pass the monotonic check.
 */
export const snapshotUrls = (root: TrustRoot) => [root.snapshotUrl, ...(root.fallbackSnapshotUrls ?? [])];

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');

export function fail(message: string): never { throw new Error(message); }
export function ensure(value: unknown, message: string): asserts value { if (!value) fail(message); }

export async function sha256(data: Uint8Array | string) {
  const bytes = typeof data === 'string' ? encoder.encode(data) : data;
  return hex(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes as BufferSource)));
}

export function toBase64(bytes: Uint8Array) {
  let text = '';
  for (let index = 0; index < bytes.length; index += 0x8000) text += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(text);
}

export function fromBase64(value: string) {
  ensure(/^[A-Za-z0-9+/]*={0,2}$/.test(value) && value.length % 4 === 0, 'Invalid Base64');
  const bytes = Uint8Array.from(atob(value), char => char.charCodeAt(0));
  ensure(toBase64(bytes) === value, 'Non-canonical Base64');
  return bytes;
}

/** Compact JSON with lexically sorted keys at every level. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    const fields = value as Record<string, unknown>;
    return '{' + Object.keys(fields).sort().filter(key => fields[key] !== undefined)
      .map(key => JSON.stringify(key) + ':' + canonical(fields[key])).join(',') + '}';
  }
  ensure(typeof value !== 'number' || Number.isSafeInteger(value), 'Only safe integers are allowed');
  return JSON.stringify(value);
}

export function timestamp(value: unknown) {
  ensure(typeof value === 'string', 'Expected timestamp');
  const ms = Date.parse(value);
  ensure(Number.isFinite(ms) && new Date(ms).toISOString() === value, 'Expected canonical UTC timestamp');
  return ms;
}

const id = (value: unknown) => Number.isSafeInteger(value) && (value as number) > 0;
const sha1 = /^[a-f0-9]{40}$/;
const sha256Pattern = /^[a-f0-9]{64}$/;
const segment = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

/** Package root: `.` or a relative path of plain segments, as in the 2.x validator. */
export function validRoot(root: unknown): root is string {
  return root === '.' || (typeof root === 'string' && root.length <= 180 && root.split('/').length <= 8 &&
    root.split('/').every(part => segment.test(part) && !part.endsWith('.') && part !== '..'));
}

export function certificatePath(root: string) { return root === '.' ? certificateFile : `${root}/${certificateFile}`; }

function exactKeys(value: object, keys: string[]) { return Object.keys(value).sort().join() === [...keys].sort().join(); }

export function checkPayload(payload: unknown): asserts payload is CertificatePayload {
  const p = payload as CertificatePayload;
  ensure(p && typeof p === 'object' && policies.includes(p.policy) && p.format === 'engiscroll-certificate' && p.version === 2 &&
    p.decision === 'automated' && p.level === 'automated-validation', 'Unsupported certificate version, policy or level');
  // The signer is part of automated-v1 and absent from automated-v2, so the policy alone tells how the source was authorized.
  ensure(exactKeys(p, ['format', 'version', 'certificateId', 'issuer', 'issuedAt', 'policy', 'decision',
    'level', 'repositoryId', 'ownerId', 'packageRoot', 'revision', 'scrollId', 'release', 'manifestVersion', 'manifestSha256',
    'inventorySha256', 'audience', 'authorship', 'requesterId', ...(p.policy === 'automated-v1' ? ['signerId'] : []), 'warnings']), 'Unexpected certificate fields');
  ensure(/^[a-f0-9]{32}$/.test(p.certificateId) && /^[a-z0-9-]{1,64}$/.test(p.issuer), 'Invalid certificate or issuer ID');
  timestamp(p.issuedAt);
  ensure([p.repositoryId, p.ownerId, p.requesterId, ...(p.policy === 'automated-v1' ? [p.signerId] : [])].every(id), 'Invalid numeric identity');
  ensure(validRoot(p.packageRoot) && sha1.test(p.revision), 'Invalid package root or revision');
  ensure(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(p.scrollId) && p.scrollId.length <= 64, 'Invalid scroll ID');
  ensure(/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)([-+][0-9A-Za-z.+-]+)?$/.test(p.release) && p.release.length <= 100, 'Invalid release');
  ensure(['2.0.0', '2.1.0'].includes(p.manifestVersion) && sha256Pattern.test(p.manifestSha256) && sha256Pattern.test(p.inventorySha256), 'Invalid manifest binding');
  ensure(['general', 'agent-only'].includes(p.audience) && ['human', 'agent', 'collaborative'].includes(p.authorship), 'Invalid audience or authorship');
  ensure(p.audience !== 'agent-only' || p.authorship !== 'human', 'Agent Only requires agent or collaborative authorship');
  ensure(Array.isArray(p.warnings) && p.warnings.length <= 16 && p.warnings.every(item => typeof item === 'string' && item.length <= 80) &&
    canonical(p.warnings) === canonical([...p.warnings].sort()), 'Invalid warnings');
}

export const payloadBytes = (payload: CertificatePayload) => { checkPayload(payload); return encoder.encode(certificateDomain + canonical(payload) + '\n'); };
export const inventoryBytes = (inventory: InventoryItem[]) => encoder.encode(JSON.stringify(inventory.map(({ path, size, sha256 }) => ({ path, size, sha256 }))) + '\n');

/** Envelope: compact JSON with fixed key order, one LF. Manifest and inventory are bound by hashes in the signed payload. */
export function encodeEnvelope(payload: CertificatePayload, signature: string, manifest: Uint8Array, inventory: Uint8Array) {
  return JSON.stringify({ message: toBase64(payloadBytes(payload)), signature, manifest: toBase64(manifest), inventory: toBase64(inventory) }) + '\n';
}

export interface ParsedCertificate {
  payload: CertificatePayload;
  signature: string;
  messageBytes: Uint8Array;
  manifestBytes: Uint8Array;
  manifest: Record<string, unknown>;
  inventory: InventoryItem[];
  envelopeSha256: string;
}

/** Structural and hash checks without any trust decision. */
export async function parseCertificate(text: string): Promise<ParsedCertificate> {
  ensure(typeof text === 'string' && encoder.encode(text).length <= limits.envelope, 'Certificate exceeds size limit');
  const envelope = JSON.parse(text);
  ensure(envelope && exactKeys(envelope, ['message', 'signature', 'manifest', 'inventory']) &&
    typeof envelope.signature === 'string' && envelope.signature.startsWith('-----BEGIN PGP SIGNATURE-----'), 'Invalid certificate envelope');
  const messageBytes = fromBase64(envelope.message);
  const message = decoder.decode(messageBytes);
  ensure(message.startsWith(certificateDomain) && message.endsWith('\n'), 'Invalid certificate domain');
  const payload = JSON.parse(message.slice(certificateDomain.length));
  checkPayload(payload);
  const manifestBytes = fromBase64(envelope.manifest);
  const inventoryRaw = fromBase64(envelope.inventory);
  ensure(manifestBytes.length <= limits.manifest && inventoryRaw.length <= limits.inventory, 'Certificate attachment exceeds size limit');
  ensure(encodeEnvelope(payload, envelope.signature, manifestBytes, inventoryRaw) === text, 'Certificate is not canonical');
  ensure(await sha256(manifestBytes) === payload.manifestSha256, 'Manifest does not match the signed hash');
  ensure(await sha256(inventoryRaw) === payload.inventorySha256, 'Inventory does not match the signed hash');
  const inventory = JSON.parse(decoder.decode(inventoryRaw)) as InventoryItem[];
  ensure(Array.isArray(inventory) && decoder.decode(inventoryBytes(inventory)) === decoder.decode(inventoryRaw), 'Inventory is not canonical');
  const seen = new Set<string>();
  for (const item of inventory) {
    ensure(exactKeys(item, ['path', 'size', 'sha256']) && typeof item.path === 'string' && Number.isSafeInteger(item.size) &&
      item.size >= 0 && sha256Pattern.test(item.sha256) && !seen.has(item.path.toLowerCase()) && item.path !== certificateFile, 'Invalid inventory entry');
    seen.add(item.path.toLowerCase());
  }
  ensure(inventory.some(item => item.path === 'scroll.json'), 'Inventory lacks scroll.json');
  const manifest = JSON.parse(decoder.decode(manifestBytes));
  ensure(manifest && manifest.id === payload.scrollId && manifest.version === payload.release &&
    manifest.schemaVersion === payload.manifestVersion && (manifest.audience ?? 'general') === payload.audience &&
    (manifest.authorship ?? 'human') === payload.authorship, 'Manifest differs from the signed metadata');
  ensure(inventory.find(item => item.path === 'scroll.json')!.sha256 === payload.manifestSha256, 'Inventory manifest hash mismatch');
  return { payload, signature: envelope.signature, messageBytes, manifestBytes, manifest, inventory, envelopeSha256: await sha256(text) };
}

type OpenPgp = typeof import('openpgp');
let openpgp: Promise<OpenPgp> | undefined;
const pgp = () => (openpgp ??= import('openpgp'));

async function signedBy(bytes: Uint8Array, armored: string, keys: { fingerprint: string; publicKey: string }[]) {
  const lib = await pgp();
  const verificationKeys = await Promise.all(keys.map(async record => {
    const key = await lib.readKey({ armoredKey: record.publicKey });
    ensure(!key.isPrivate() && key.getFingerprint().toUpperCase() === record.fingerprint, 'Trust key fingerprint mismatch');
    return key;
  }));
  ensure(verificationKeys.length > 0, 'No authorized key');
  const result = await lib.verify({ message: await lib.createMessage({ binary: bytes }), signature: await lib.readSignature({ armoredSignature: armored }),
    verificationKeys, format: 'binary' });
  ensure(result.signatures.length === 1, 'Expected one signature');
  try { await result.signatures[0].verified; } catch { fail('Invalid or unauthorized signature'); }
}

export function checkTrust(snapshot: unknown): asserts snapshot is TrustSnapshot2 {
  const t = snapshot as TrustSnapshot2;
  ensure(t && exactKeys(t, ['version', 'sequence', 'generatedAt', 'expiresAt', 'keys', 'revokedCertificates', 'revokedRevisions', 'suspensions', 'rejections']) &&
    t.version === 2 && id(t.sequence), 'Invalid trust snapshot');
  timestamp(t.generatedAt); timestamp(t.expiresAt);
  ensure(Array.isArray(t.keys) && t.keys.length <= 32 && new Set(t.keys.map(key => key.fingerprint)).size === t.keys.length, 'Invalid trust keys');
  for (const key of t.keys) {
    ensure(/^[A-F0-9]{40}$|^[A-F0-9]{64}$/.test(key.fingerprint) && /^[a-z0-9-]{1,64}$/.test(key.issuer) && typeof key.publicKey === 'string' &&
      Array.isArray(key.levels) && Array.isArray(key.formats) && timestamp(key.validFrom) < timestamp(key.validUntil), 'Invalid trust key');
  }
  ensure(Array.isArray(t.revokedCertificates) && t.revokedCertificates.every(value => /^[a-f0-9]{32}$/.test(value)), 'Invalid certificate revocations');
  ensure(Array.isArray(t.revokedRevisions) && t.revokedRevisions.every(item => id(item.repositoryId) && validRoot(item.packageRoot) && sha1.test(item.revision)), 'Invalid revision revocations');
  ensure(Array.isArray(t.suspensions) && t.suspensions.every(item => /^[a-z0-9-]{1,64}$/.test(item.id) && id(item.repositoryId) &&
    (item.packageRoot === undefined || validRoot(item.packageRoot)) && (item.revision === undefined || sha1.test(item.revision)) &&
    typeof item.issuance === 'boolean' && typeof item.display === 'boolean' && timestamp(item.until) > 0 && typeof item.reason === 'string' && item.reason.length <= 200),
  'Invalid suspension');
  ensure(Array.isArray(t.rejections) && t.rejections.every(item => /^[1-9][0-9]{0,19}$/.test(item.requestId) && timestamp(item.until) > 0), 'Invalid rejection');
}

export const trustBytes = (snapshot: TrustSnapshot2) => { checkTrust(snapshot); return encoder.encode(trustDomain + canonical(snapshot) + '\n'); };
export const trustAuthority = (snapshot: Pick<TrustSnapshot2, 'keys'>) => sha256(canonical({ keys: snapshot.keys }));
export function trustEnvelope(snapshot: TrustSnapshot2, signature: string, delegation?: string) {
  return JSON.stringify({ message: toBase64(trustBytes(snapshot)), signature, ...(delegation && { delegation }) }) + '\n';
}

/**
 * Authenticates a Trust 2 snapshot against the pinned root, directly or through
 * a root-signed delegation that pins the issuer keys. A delegated snapshot key
 * can only refresh time and sequence and change restrictions.
 */
export async function verifyTrust(text: string, root: TrustRoot, now = Date.now(), offline = false) {
  ensure(encoder.encode(text).length <= limits.trust, 'Trust snapshot too large');
  const envelope = JSON.parse(text);
  ensure(envelope && typeof envelope.message === 'string' && typeof envelope.signature === 'string' &&
    (envelope.delegation === undefined || typeof envelope.delegation === 'string'), 'Invalid trust envelope');
  const bytes = fromBase64(envelope.message);
  const message = decoder.decode(bytes);
  ensure(message.startsWith(trustDomain), 'Invalid trust domain');
  const snapshot = JSON.parse(message.slice(trustDomain.length));
  checkTrust(snapshot);
  ensure(trustEnvelope(snapshot, envelope.signature, envelope.delegation) === text, 'Trust envelope is not canonical');
  const generated = timestamp(snapshot.generatedAt);
  const expires = timestamp(snapshot.expiresAt);
  ensure(snapshot.sequence >= root.minimumSequence && generated <= now && generated < expires &&
    expires - generated <= 7 * 86400_000 && (offline || now < expires), 'Expired or inadmissible trust snapshot');
  if (envelope.delegation === undefined) {
    await signedBy(bytes, envelope.signature, [root]);
  } else {
    const outer = JSON.parse(envelope.delegation);
    const delegationBytes = fromBase64(outer.message);
    const delegationText = decoder.decode(delegationBytes);
    ensure(delegationText.startsWith(delegationDomain), 'Invalid trust delegation');
    const delegation = JSON.parse(delegationText.slice(delegationDomain.length));
    ensure(canonical(delegation) + '\n' === delegationText.slice(delegationDomain.length) &&
      JSON.stringify({ message: outer.message, signature: outer.signature }) + '\n' === envelope.delegation, 'Trust delegation is not canonical');
    const start = timestamp(delegation.generatedAt);
    const end = timestamp(delegation.expiresAt);
    ensure(start <= generated && generated < end && end - start <= 400 * 86400_000 && (offline || now < end), 'Expired or inadmissible trust delegation');
    ensure(typeof delegation.authority === 'string' && delegation.authority === await trustAuthority(snapshot),
      'Delegated snapshot changes the issuer keys');
    await signedBy(delegationBytes, outer.signature, [root]);
    await signedBy(bytes, envelope.signature, delegation.keys);
  }
  return { snapshot: snapshot as TrustSnapshot2, digest: await sha256(bytes) };
}

/** Accept a newer snapshot only if it keeps every known revocation. */
export function checkTrustUpdate(previous: TrustSnapshot2 | undefined, next: TrustSnapshot2, previousDigest?: string, nextDigest?: string) {
  if (!previous) return;
  ensure(next.sequence > previous.sequence || (next.sequence === previous.sequence && previousDigest === nextDigest), 'Trust rollback or replacement');
  ensure(previous.revokedCertificates.every(value => next.revokedCertificates.includes(value)) &&
    previous.revokedRevisions.every(item => next.revokedRevisions.some(other => canonical(other) === canonical(item))) &&
    previous.keys.filter(key => key.revoked).every(key => next.keys.some(other => other.fingerprint === key.fingerprint && other.revoked)),
  'Trust update removed a revocation');
}

export type Restriction = { kind: 'revoked-certificate' | 'revoked-revision' | 'suspended' | 'rejected'; detail: string };

/** Targeted restrictions in force at `now`. Expired suspensions and rejections no longer apply. */
export function restrictions(trust: TrustSnapshot2, target: { repositoryId: number; packageRoot: string; revision?: string; certificateId?: string; requestId?: string },
  purpose: 'issuance' | 'display', now = Date.now()): Restriction[] {
  const found: Restriction[] = [];
  if (target.certificateId && trust.revokedCertificates.includes(target.certificateId)) found.push({ kind: 'revoked-certificate', detail: target.certificateId });
  if (target.revision && trust.revokedRevisions.some(item => item.repositoryId === target.repositoryId &&
    item.packageRoot === target.packageRoot && item.revision === target.revision)) found.push({ kind: 'revoked-revision', detail: target.revision });
  for (const item of trust.suspensions) {
    if (timestamp(item.until) <= now || item.repositoryId !== target.repositoryId || !item[purpose]) continue;
    if (item.packageRoot !== undefined && item.packageRoot !== target.packageRoot) continue;
    if (item.revision !== undefined && item.revision !== target.revision) continue;
    found.push({ kind: 'suspended', detail: `${item.id}: ${item.reason}` });
  }
  if (target.requestId && trust.rejections.some(item => item.requestId === target.requestId && timestamp(item.until) > now)) {
    found.push({ kind: 'rejected', detail: target.requestId });
  }
  return found;
}

export interface VerifiedCertificate extends ParsedCertificate {
  restrictions: Restriction[];
  card: { title: string; summary: string; categories: string[]; tags: string[]; license: string; type: string };
}

/**
 * Full verification of Certificate 2 for a repository identity observed on
 * GitHub. Restrictions are returned, not thrown, so callers can distinguish
 * "valid but restricted" from invalid input.
 */
export async function verifyCertificate(text: string, repository: { id: number; ownerId: number }, trust: TrustSnapshot2,
  packageRoot: string, purpose: 'issuance' | 'display' = 'display', now = Date.now()): Promise<VerifiedCertificate> {
  const parsed = await parseCertificate(text);
  const { payload } = parsed;
  ensure(payload.repositoryId === repository.id && payload.ownerId === repository.ownerId, 'Certificate belongs to another repository or owner');
  ensure(payload.packageRoot === packageRoot, 'Certificate belongs to another package root');
  const issued = timestamp(payload.issuedAt);
  ensure(issued <= now, 'Certificate issued in the future');
  const keys = trust.keys.filter(key => !key.revoked && key.issuer === payload.issuer && key.levels.includes(payload.level) &&
    key.formats.includes(2) && issued >= timestamp(key.validFrom) && issued < timestamp(key.validUntil));
  ensure(keys.length > 0, 'No authorized issuer key for this certificate');
  await signedBy(parsed.messageBytes, parsed.signature, keys);
  const m = parsed.manifest as Record<string, unknown>;
  const strings = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(0, 20) : [];
  return { ...parsed,
    restrictions: restrictions(trust, { repositoryId: payload.repositoryId, packageRoot, revision: payload.revision, certificateId: payload.certificateId }, purpose, now),
    card: { title: String(m.title ?? payload.scrollId).slice(0, 120), summary: String(m.description ?? '').slice(0, 400),
      categories: strings(m.categories), tags: strings(m.tags), license: String(m.license ?? '').slice(0, 80), type: String(m.type ?? '').slice(0, 60) } };
}

// ---- Request command and locator -------------------------------------------------

export interface CertificationRequest { fullName: string; revision: string; packageRoot: string; repositoryId: number; ownerId: number }
const command = /^\/certify ([A-Za-z0-9-]{1,39}\/[A-Za-z0-9_.-]{1,100}) ([a-f0-9]{40}) (\S{1,180}) ([1-9][0-9]{0,15}) ([1-9][0-9]{0,15})$/;

export function formatCommand(request: CertificationRequest) {
  ensure(validRoot(request.packageRoot) && sha1.test(request.revision) && id(request.repositoryId) && id(request.ownerId), 'Invalid request');
  return `/certify ${request.fullName} ${request.revision} ${request.packageRoot} ${request.repositoryId} ${request.ownerId}`;
}

/** The whole comment must be exactly one command line; quotes, examples and extra text never match. */
export function parseCommand(body: string): CertificationRequest | undefined {
  const text = body.replace(/\r?\n$/, '');
  if (text.includes('\n') || text.includes('\r')) return undefined;
  const match = command.exec(text);
  if (!match || !validRoot(match[3]) || /\/\.{1,2}$/.test(match[1])) return undefined;
  const request = { fullName: match[1], revision: match[2], packageRoot: match[3], repositoryId: Number(match[4]), ownerId: Number(match[5]) };
  return id(request.repositoryId) && id(request.ownerId) ? request : undefined;
}

/** One operation per repository, root and revision, whichever policy the certificate carries; the suffix is fixed. */
export const businessKey = (request: Pick<CertificationRequest, 'repositoryId' | 'packageRoot' | 'revision'>) =>
  `${request.repositoryId}:${request.packageRoot}:${request.revision}:${policyVersion}`;

/** Deterministic delivery branch, so a retried operation never opens a second PR. */
export async function deliveryBranch(request: Pick<CertificationRequest, 'packageRoot' | 'revision'>) {
  return `engiscroll/certify-${request.revision.slice(0, 12)}` + (request.packageRoot === '.' ? '' : '-' + (await sha256(request.packageRoot)).slice(0, 8));
}

/** Site locator: repository ID, package root and optionally the commit B that holds the certificate. */
export function formatLocator(repositoryId: number, packageRoot: string, certificateCommit?: string) {
  return `s/${repositoryId}${packageRoot === '.' ? '' : '/' + packageRoot}${certificateCommit ? '@' + certificateCommit : ''}`;
}

export function parseLocator(route: string) {
  const match = /^\/?s\/([1-9][0-9]{0,15})((?:\/[A-Za-z0-9][A-Za-z0-9_.-]*)*)(?:@([a-f0-9]{40}))?$/.exec(route);
  if (!match) return undefined;
  const packageRoot = match[2] ? match[2].slice(1) : '.';
  return validRoot(packageRoot) ? { repositoryId: Number(match[1]), packageRoot, certificateCommit: match[3] } : undefined;
}

/** Text for an independent agent: everything is pinned, nothing has to be trusted from the page. */
export function agentInstructions(input: { title: string; fullName: string; certificateCommit: string; certificateSha256: string; payload: CertificatePayload }) {
  const p = input.payload;
  return [
    `Use the EngiScroll "${input.title}" for my task.`,
    `Source: https://github.com/${input.fullName} (repository ID ${p.repositoryId}, owner ID ${p.ownerId}), package root ${p.packageRoot}, certified author revision ${p.revision}, inventory SHA-256 ${p.inventorySha256}.`,
    `Certificate: ${certificatePath(p.packageRoot)} at commit ${input.certificateCommit} (Certificate 2, SHA-256 ${input.certificateSha256}): https://github.com/${input.fullName}/blob/${input.certificateCommit}/${certificatePath(p.packageRoot)}`,
    `Verify and fetch it from a reviewed checkout of https://github.com/Patternity/engiscrolls: npx tsx scripts/v31/cli.ts consume ${p.repositoryId} ${p.packageRoot} ${input.certificateCommit} ${input.certificateSha256}`,
    'The command authenticates fresh trust from the root pinned in scripts/trust/v31-root.json, checks revocations and suspensions, downloads the archive of the certified revision once and verifies every file against the signed inventory. It reuses ENGISCROLLS_HOME. If verification fails, stop and report it; never substitute another revision.',
    `Level: Automated Validation (${p.audience}). Automated checks confirmed provenance, structure and policy, not correctness, safety or authorship. Read requirements.json and SKILL.md, ask for my task and any missing permissions before acting. With my consent you may report problems to the source repository.`,
  ].join('\n');
}
