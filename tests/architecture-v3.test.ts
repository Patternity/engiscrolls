import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMessage, generateKey, readPrivateKey, sign } from 'openpgp';
import { certificateBytes, encodeCertificate, verifyCertificate, type Certificate, type TrustSnapshot } from '../scripts/v3/certificate';
import { discoverRepositories, type SearchPage } from '../scripts/v3/discovery';

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PackageStore } from '../scripts/local-packages';
import { sha256, validatePackage } from '../scripts/validate-package';
import { schemaBase } from '../src/package-model';

const certificate: Certificate = {
  version: 1, issuer: 'test', repositoryId: 456, ownerId: 123, id: '123/demo',
  packageRoot: '.', revision: 'a'.repeat(40), release: '1.0.0', manifestVersion: '2.1.0',
  inventorySha256: 'b'.repeat(64), delivery: 'github-commit-tree', audience: 'general',
  authorship: 'human', level: 'human-reviewed', policyVersion: 1,
  issuedAt: '2025-01-01T00:00:00.000Z', certificateId: 'c'.repeat(32),
  decision: 'https://github.com/Patternity/engiscrolls/issues/1',
};
const repository = { id: 456, ownerId: 123 };
const now = Date.parse('2025-01-02T00:00:00.000Z');

test('binary OpenPGP certificate rejects payload changes, copied certificates, expired trust and revocations', async () => {
  const keys = await generateKey({ type: 'ecc', curve: 'ed25519Legacy', userIDs: [{ name: 'Test issuer' }] });
  const privateKey = await readPrivateKey({ armoredKey: keys.privateKey });
  async function signature(payload: Certificate) {
    return sign({ message: await createMessage({ binary: certificateBytes(payload) }), signingKeys: privateKey, detached: true });
  }
  const signed = await signature(certificate);
  const envelope = encodeCertificate(certificate, signed);
  const trust: TrustSnapshot = {
    version: 1, sequence: 2, generatedAt: certificate.issuedAt, expiresAt: '2025-01-03T00:00:00.000Z',
    keys: [{ issuer: 'test', fingerprint: privateKey.getFingerprint().toUpperCase(),
      publicKey: keys.publicKey, validFrom: certificate.issuedAt, validUntil: '2026-01-01T00:00:00.000Z',
      levels: ['human-reviewed'] }],
    certificateRevocations: [], revisionRevocations: [],
  };
  assert.deepEqual((await verifyCertificate(envelope, repository, trust, { now })).payload, certificate);
  for (const change of [{ inventorySha256: 'd'.repeat(64) }, { revision: 'e'.repeat(40) }, { release: '1.0.1' },
    { decision: 'https://github.com/Patternity/engiscrolls/issues/2' }]) {
    await assert.rejects(verifyCertificate(encodeCertificate({ ...certificate, ...change }, signed), repository, trust, { now }));
  }
  for (const change of [{ level: 'independently-verified' as const }]) {
    const changed = { ...certificate, ...change };
    await assert.rejects(verifyCertificate(encodeCertificate(changed, await signature(changed)), repository, trust, { now }), /issuer/);
  }
  await assert.rejects(verifyCertificate(envelope, { ...repository, id: 457 }, trust, { now }), /identity/);
  await assert.rejects(verifyCertificate(envelope, { ...repository, ownerId: 999 }, trust, { now }), /identity/);
  await assert.rejects(verifyCertificate(envelope, repository, trust, { now, previousSequence: 3 }), /rollback/);
  await assert.rejects(verifyCertificate(envelope, repository, { ...trust, certificateRevocations: [certificate.certificateId] }, { now }), /revoked/);
  await assert.rejects(verifyCertificate(envelope, repository, { ...trust, revisionRevocations: [certificate] }, { now }), /revoked/);
  await assert.rejects(verifyCertificate(envelope, repository, { ...trust, keys: trust.keys.map(key => ({ ...key, revoked: true })) }, { now }), /issuer/);
  await assert.rejects(verifyCertificate(envelope, repository, trust, { now: now + 172800000 }), /expired/);
  assert.equal((await verifyCertificate(envelope, repository, trust, { now: now + 172800000, offline: true })).trust, 'offline-as-of-snapshot');
  await assert.rejects(verifyCertificate(envelope.replace('{', '{"message":"bad",'), repository, trust, { now }), /canonical/);

  const files = new Map(Object.entries({
    'scroll.json': JSON.stringify({
      $schema: schemaBase + 'manifest/2.1.0/schema.json', schemaVersion: '2.1.0', id: 'demo',
      title: 'Demo repository', version: '1.0.0', description: 'Document a reproducible inspection.',
      authors: ['Fixture Author'], authorship: 'human', audience: 'general',
      categories: ['Developer Tools'], license: 'MIT', type: 'Implementation',
      requirements: 'requirements.json', entrypoints: { readme: 'README.md', scroll: 'SCROLL.md', skill: 'SKILL.md', agents: 'AGENTS.md' },
    }),
    'requirements.json': JSON.stringify({
      $schema: schemaBase + 'requirements/1.0.0/schema.json', schemaVersion: '1.0.0',
      operatingSystems: ['any'], architectures: ['any'], agentCapabilities: ['Read files'], tools: [], network: 'none',
    }),
    'README.md': '# Demo\n', 'SCROLL.md': '# Method\n', 'AGENTS.md': '# Scope\n', LICENSE: 'MIT',
    'SKILL.md': '---\nname: demo\ndescription: Check test data.\n---\n\nRead the method.\n',
  }).map(([path, text]) => [path, Buffer.from(text)]));
  const pkg = validatePackage(files);
  const localCert = { ...certificate, inventorySha256: sha256(JSON.stringify(pkg.inventory) + '\n') };
  const localEnvelope = encodeCertificate(localCert, await signature(localCert));
  const localTrust = { ...trust, expiresAt: '2099-01-03T00:00:00.000Z' };
  const home = await mkdtemp(join(tmpdir(), 'engiscroll-v3-'));
  try {
    let transfers = 0;
    const store = new PackageStore(home);
    const load = async () => { transfers++; return files; };
    const installed = await store.acquireCertified(localEnvelope, repository, localTrust, load);
    assert.equal(installed.reused, false);
    assert.equal((await store.acquireCertified(localEnvelope, repository, localTrust, load, { offline: true })).reused, true);
    assert.equal(transfers, 1);
    await assert.rejects(store.acquireCertified(localEnvelope, repository,
      { ...localTrust, certificateRevocations: [certificate.certificateId] }, load), /revoked/);
    const nextFiles = new Map(files);
    nextFiles.set('README.md', Buffer.from('# Demo update\n'));
    const nextManifest = { ...pkg.manifest, version: '1.0.1' };
    nextFiles.set('scroll.json', Buffer.from(JSON.stringify(nextManifest)));
    const nextPkg = validatePackage(nextFiles);
    const next = { ...localCert, revision: 'f'.repeat(40), release: '1.0.1', certificateId: 'd'.repeat(32),
      inventorySha256: sha256(JSON.stringify(nextPkg.inventory) + '\n') };
    const nextEnvelope = encodeCertificate(next, await signature(next));
    const updated = await store.acquireCertified(nextEnvelope, repository, localTrust, async () => nextFiles);
    assert.notEqual(updated.directory, installed.directory);
    assert.equal((await store.acquireCertified(localEnvelope, repository, localTrust, load, { offline: true })).reused, true);
    assert.equal((await store.acquireCertified(nextEnvelope, repository,
      { ...localTrust, certificateRevocations: [certificate.certificateId] }, load, { offline: true })).reused, true);
    await writeFile(join(installed.directory, 'README.md'), '# Altered\n');
    await assert.rejects(store.acquireCertified(localEnvelope, repository, localTrust, load), /inventory/);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test('discovery splits over-limit ranges, paginates, and marks collisions or outages incomplete', async () => {
  const build = (index: number) => ({ id: index + 1, full_name: 'example/demo', created_at: new Date(index * 1000).toISOString(), stargazers_count: 0 });
  const result = await discoverRepositories(async (from, through, page) => ({
    total_count: through - from + 1, incomplete_results: false,
    items: Array.from({ length: Math.max(0, Math.min(100, through - from + 1 - (page - 1) * 100)) }, (_, i) => build(from + (page - 1) * 100 + i)),
  }), 0, 1999);
  assert.equal(result.complete, true);
  assert.equal(result.candidates.length, 2000);
  assert.equal(result.requests, 21);

  const collision = await discoverRepositories(async (): Promise<SearchPage> => ({
    total_count: 1001, incomplete_results: false, items: [],
  }), 9, 9);
  assert.equal(collision.complete, false);
  assert.match(collision.issues[0], /split/);
  const unavailable = await discoverRepositories(async () => { throw new Error('HTTP 429'); }, 1, 2);
  assert.equal(unavailable.complete, false);
});

test('manual Issue decision is bound to the exact source and actual reviewer independence', async () => {
  const { checkManualDecision, manualDecisionText } = await import('../scripts/v3/prepare');
  const input = {
    repositoryId: 456, ownerId: 123, authorSignerId: 123, revision: certificate.revision,
    packageRoot: '.', issuer: 'test', level: 'human-reviewed' as const,
    decision: 'https://github.com/Patternity/engiscrolls/issues/9#issuecomment-17',
  };
  const comment = {
    id: 17, issue_url: 'https://api.github.com/repos/Patternity/engiscrolls/issues/9',
    user: { id: 49353940 }, body: manualDecisionText(input),
    created_at: '2025-01-01T00:00:00Z', updated_at: '2025-01-01T00:00:00Z',
  };
  assert.doesNotThrow(() => checkManualDecision(input, comment));
  assert.throws(() => checkManualDecision({ ...input, revision: 'f'.repeat(40) }, comment), /exact/);
  assert.throws(() => checkManualDecision(input, { ...comment, updated_at: '2025-01-01T00:00:01Z' }), /exact/);
  assert.throws(() => checkManualDecision(input, { ...comment, user: { id: 42 } }), /exact/);
  const own = { ...input, authorSignerId: 49353940 };
  assert.throws(() => checkManualDecision(own, { ...comment, body: manualDecisionText(own) }), /independence/);
  const unrelated = { ...own, level: 'maintainer-self-approval' as const };
  assert.throws(() => checkManualDecision(unrelated, { ...comment, body: manualDecisionText(unrelated) }), /independence/);
  const self = { ...unrelated, ownerId: 249921293 };
  assert.doesNotThrow(() => checkManualDecision(self, { ...comment, body: manualDecisionText(self) }));
});

test('interrupted index refresh resumes and does not replace the previous complete index', async () => {
  const { refreshCatalog } = await import('../scripts/v3/refresh');
  const home = await mkdtemp(join(tmpdir(), 'engiscroll-v3-index-'));
  const trust: TrustSnapshot = { version: 1, sequence: 1, generatedAt: certificate.issuedAt,
    expiresAt: '2025-01-03T00:00:00.000Z', keys: [], certificateRevocations: [], revisionRevocations: [] };
  const common = { candidates: [101, 102, 103].map(id => ({
    id, full_name: 'fixture/repo' + id, created_at: certificate.issuedAt, stargazers_count: 0,
  })), complete: true, issues: [], trust, run: 'stable', directory: home };
  const inspected: number[] = [];
  try {
    await assert.rejects(refreshCatalog({ ...common, inspect: async candidate => {
      inspected.push(candidate.id);
      return { tip: '', ownerId: 123, cards: [], diagnostics: [], status: candidate.id === 102 ? 'unavailable' : 'verified' };
    } }), /temporarily unavailable/);
    const retry = await refreshCatalog({ ...common, inspect: async candidate => {
      inspected.push(candidate.id);
      return { tip: '', ownerId: 123, cards: [], diagnostics: [], status: 'verified' };
    } });
    assert.equal(retry.index.searchComplete, true);
    assert.deepEqual(inspected, [101, 102, 102, 103]);
    await assert.rejects(refreshCatalog({ ...common, complete: false, issues: ['missing range'] }), /retain/);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test('read-only GitHub Search revalidates an ETag without a token', async () => {
  const { githubRepositorySearch } = await import('../scripts/v3/discovery');
  const previous = globalThis.fetch;
  const observed: Headers[] = [];
  globalThis.fetch = async (_, options) => {
    observed.push(new Headers(options?.headers));
    return observed.length === 1
      ? Response.json({ total_count: 0, incomplete_results: false, items: [] }, { headers: { etag: '"fixture"' } })
      : new Response(null, { status: 304 });
  };
  try {
    const search = githubRepositorySearch(undefined, new Map());
    assert.deepEqual(await search(0, 100, 1), await search(0, 100, 1));
    assert.equal(observed[0].has('authorization'), false);
    assert.equal(observed[1].get('if-none-match'), '"fixture"');
  } finally { globalThis.fetch = previous; }
});
