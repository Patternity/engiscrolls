import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMessage, generateKey, readPrivateKey, sign } from 'openpgp';
import { certificateBytes, encodeCertificate, verifyCertificate, type Certificate, type TrustSnapshot } from '../scripts/v3/certificate';
import type { CertifiedCard } from '../src/certified-catalog';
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

async function issuerKey() {
  const pair = await generateKey({ type: 'ecc', curve: 'ed25519Legacy', userIDs: [{ name: 'Fixture key' }] });
  const privateKey = await readPrivateKey({ armoredKey: pair.privateKey });
  return { publicKey: pair.publicKey, fingerprint: privateKey.getFingerprint().toUpperCase(),
    sign: async (bytes: Buffer) => sign({ message: await createMessage({ binary: bytes }), signingKeys: privateKey, detached: true }) };
}

test('refresh isolates repository failures, keeps the last verified state and stops rollback', async () => {
  const { refreshCatalog } = await import('../scripts/v3/refresh');
  const key = await issuerKey();
  const home = await mkdtemp(join(tmpdir(), 'engiscroll-v3-index-'));
  const trust: TrustSnapshot = { version: 1, sequence: 1, generatedAt: certificate.issuedAt, expiresAt: '2099-01-03T00:00:00.000Z',
    keys: [{ issuer: 'test', fingerprint: key.fingerprint, publicKey: key.publicKey, validFrom: certificate.issuedAt,
      validUntil: '2099-01-01T00:00:00.000Z', levels: ['human-reviewed'] }], certificateRevocations: [], revisionRevocations: [] };
  const envelopeFor = async (repositoryId: number) => {
    const payload = { ...certificate, repositoryId, certificateId: repositoryId.toString(16).padStart(32, '0') };
    return encodeCertificate(payload, await key.sign(certificateBytes(payload)));
  };
  const envelopes = { 456: await envelopeFor(456), 458: await envelopeFor(458) };
  const candidate = (id: number) => ({ id, full_name: 'fixture/repo' + id, created_at: certificate.issuedAt, stargazers_count: id });
  const slice = (id: 456 | 458, comment: number) => ({ tip: 't'.repeat(40), ownerId: 123, diagnostics: [],
    envelopes: [{ slug: 'demo', envelope: envelopes[id] }],
    records: [{ slug: 'demo', envelope: envelopes[id], confirmation: { comment, confirmedAt: certificate.issuedAt },
      card: { id: '123/demo', repositoryId: id, stars: 0 } as CertifiedCard }] });
  const run = (candidates: number[], complete: boolean, inspect: (id: number) => ReturnType<typeof slice>) =>
    refreshCatalog({ scope: { candidates: candidates.map(candidate), complete, issues: complete ? [] : ['listing interrupted'] },
      trust, directory: home, inspect: async item => inspect(item.id) });
  const fail = (id: number): never => { throw new Error(`GitHub returned HTTP 409 for repository ${id}`); };
  try {
    let result = await run([456, 999], true, id => id === 456 ? slice(456, 10) : fail(id));
    assert.deepEqual(result.index.cards.map(card => card.repositoryId), [456]);
    assert.ok(result.diagnostics.some(item => /repo999: GitHub returned HTTP 409.*keeping the last verified state/.test(item)));
    result = await run([456], true, fail);
    assert.equal(result.index.cards.length, 1, 'a failing repository keeps its last verified slice');
    result = await run([], false, fail);
    assert.equal(result.index.cards.length, 1, 'an incomplete listing keeps unseen repositories');
    assert.equal(result.index.discoveryComplete, false);
    result = await run([456, 458], true, id => id === 456 ? slice(456, 10) : slice(458, 20));
    assert.deepEqual(result.index.cards.map(card => card.repositoryId), [458], 'the latest certification decision wins an ID conflict');
    assert.ok(result.diagnostics.some(item => /several repositories/.test(item)));
    result = await run([456], true, () => slice(456, 10));
    assert.equal(result.index.cards.length, 0, 'a certificate older than the indexed decision is a rollback');
    assert.ok(result.diagnostics.some(item => /older than the last indexed decision/.test(item)));
    result = await run([], true, fail);
    assert.ok(result.diagnostics.some(item => /no longer starred/.test(item)));
    await writeFile(join(home, 'sources.json'), '{"version":1}', { mode: 0o600 });
    await assert.rejects(run([456], true, () => slice(456, 30)), /Invalid index state/);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test('the certification account stars define scope and its Issue comments confirm the current certificate', async () => {
  const { starredScope, confirmIssuance, issuanceText, githubReader } = await import('../scripts/v3/certifier');
  const pages: Record<string, { body: unknown; link?: string }> = {
    '/user/555': { body: { id: 555, login: 'patternity-certifier', type: 'User' } },
    '/users/patternity-certifier/starred?per_page=100&page=1': { body: [{ id: 456, full_name: 'fixture/demo', stargazers_count: 3 }],
      link: '<https://api.github.com/user/555/starred?page=2>; rel="next"' },
    '/users/patternity-certifier/starred?per_page=100&page=2': { body: [{ id: 457, full_name: 'fixture/private', private: true }] },
  };
  const read = async (path: string) => { if (!pages[path]) throw new Error('GitHub returned HTTP 502'); return pages[path]; };
  const scope = await starredScope(read, 555);
  assert.deepEqual(scope.candidates.map(item => item.id), [456]);
  assert.equal(scope.complete, true);
  delete pages['/users/patternity-certifier/starred?per_page=100&page=2'];
  assert.equal((await starredScope(read, 555)).complete, false);
  await assert.rejects(starredScope(read, 0), /certification account/);

  const issued = { ...certificate, decision: 'https://github.com/Patternity/engiscrolls/issues/9#issuecomment-17' };
  const comment = (id: number, user: number, payload = issued, at = '2025-01-01T01:00:00Z') =>
    ({ id, user: { id: user }, body: issuanceText(payload), created_at: at, updated_at: at });
  const opened = '/repos/Patternity/engiscrolls/issues?creator=patternity-certifier&state=all&per_page=100&page=1';
  pages[opened] = { body: [{ number: 9, title: 'EngiScrolls certification: 456', user: { id: 555 } },
    { number: 12, title: 'EngiScrolls certification: 999', user: { id: 555 } }] };
  pages['/repos/Patternity/engiscrolls/issues/9/comments?per_page=100&page=1'] = { body: [comment(20, 555),
    comment(30, 42, { ...issued, certificateId: 'f'.repeat(32) })] };
  assert.deepEqual(await confirmIssuance(read, issued, 555), { comment: 20, confirmedAt: '2025-01-01T01:00:00Z' });
  pages['/repos/Patternity/engiscrolls/issues/9/comments?per_page=100&page=1'].body = [comment(20, 555),
    comment(31, 555, { ...issued, certificateId: 'f'.repeat(32) })];
  await assert.rejects(confirmIssuance(read, issued, 555), /superseded/);
  pages['/repos/Patternity/engiscrolls/issues/9/comments?per_page=100&page=1'].body = [comment(20, 555, issued, '2025-02-01T00:00:00Z')];
  await assert.rejects(confirmIssuance(read, issued, 555), /window/);
  await assert.rejects(confirmIssuance(async path => read(path), { ...issued, certificationIssue: 12 }, 555), /canonical/);
  pages[opened].body = [...(pages[opened].body as unknown[]), { number: 14, title: 'EngiScrolls certification: 456', user: { id: 555 } }];
  await assert.rejects(confirmIssuance(async path => read(path), issued, 555), /Several certification Issues/);

  const realFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async (_input, init) => {
    requests++;
    return (init?.headers as Record<string, string>)['if-none-match'] === '"v1"' ? new Response(null, { status: 304 })
      : Response.json([{ id: 1 }], { headers: { etag: '"v1"' } });
  };
  try {
    const cache = new Map();
    const reader = githubReader(undefined, cache);
    assert.deepEqual((await reader('/users/a/starred')).body, [{ id: 1 }]);
    assert.deepEqual((await reader('/users/a/starred')).body, [{ id: 1 }]);
    assert.equal(requests, 2);
  } finally { globalThis.fetch = realFetch; }
});

test('an offline root delegates weekly snapshots to an online key', async () => {
  const { verifyTrust, trustBytes, trustEnvelope, delegationBytes, delegationEnvelope } = await import('../scripts/v3/trust');
  const [root, online] = await Promise.all([issuerKey(), issuerKey()]);
  const pinned = { fingerprint: root.fingerprint, publicKey: root.publicKey, minimumSequence: 1 };
  const snapshot: TrustSnapshot = { version: 1, sequence: 2, generatedAt: '2025-01-01T00:00:00.000Z', expiresAt: '2025-01-08T00:00:00.000Z',
    keys: [], certificateRevocations: [], revisionRevocations: [], certifierAccountId: 555 };
  const grant = { version: 1 as const, generatedAt: '2024-12-01T00:00:00.000Z', expiresAt: '2025-12-01T00:00:00.000Z',
    keys: [{ fingerprint: online.fingerprint, publicKey: online.publicKey }] };
  const delegation = delegationEnvelope(grant, await root.sign(delegationBytes(grant)));
  const delegated = trustEnvelope(snapshot, await online.sign(trustBytes(snapshot)), delegation);
  assert.equal((await verifyTrust(delegated, pinned, now)).snapshot.certifierAccountId, 555);
  assert.equal((await verifyTrust(trustEnvelope(snapshot, await root.sign(trustBytes(snapshot))), pinned, now)).snapshot.sequence, 2);
  await assert.rejects(verifyTrust(trustEnvelope(snapshot, await online.sign(trustBytes(snapshot))), pinned, now), /signature|unauthorized|key/i);
  const forged = delegationEnvelope(grant, await online.sign(delegationBytes(grant)));
  await assert.rejects(verifyTrust(trustEnvelope(snapshot, await online.sign(trustBytes(snapshot)), forged), pinned, now), /signature|unauthorized|key/i);
  const { trustAuthority } = await import('../scripts/v3/trust');
  const pinnedAuthority = { ...grant, authority: trustAuthority(snapshot) };
  const bounded = delegationEnvelope(pinnedAuthority, await root.sign(delegationBytes(pinnedAuthority)));
  const renewed = { ...snapshot, sequence: 3, certificateRevocations: ['a'.repeat(32)] };
  assert.equal((await verifyTrust(trustEnvelope(renewed, await online.sign(trustBytes(renewed)), bounded), pinned, now)).snapshot.sequence, 3);
  const escalated = { ...snapshot, certifierAccountId: 666 };
  await assert.rejects(verifyTrust(trustEnvelope(escalated, await online.sign(trustBytes(escalated)), bounded), pinned, now), /issuer keys or the certification account/);
  const late = { ...snapshot, generatedAt: '2025-12-02T00:00:00.000Z', expiresAt: '2025-12-09T00:00:00.000Z' };
  await assert.rejects(verifyTrust(trustEnvelope(late, await online.sign(trustBytes(late)), delegation), pinned,
    Date.parse('2025-12-03T00:00:00Z'), true), /delegation/);
});

test('local state rejects unsafe directories and replaces only stale locks; expired indexes stay visible', async () => {
  const { privateDirectory, withLock } = await import('../scripts/v3/state');
  const { chmod } = await import('node:fs/promises');
  const { mergeCertifiedCatalog } = await import('../src/certified-catalog');
  const home = await mkdtemp(join(tmpdir(), 'engiscroll-v3-state-'));
  try {
    await chmod(home, 0o777);
    await assert.rejects(privateDirectory(home), /Unsafe state directory/);
    await chmod(home, 0o700);
    const lock = join(home, 'update.lock');
    await writeFile(lock, '2147483646');
    assert.equal(await withLock(lock, async () => 'ran'), 'ran');
    await writeFile(lock, String(process.pid));
    await assert.rejects(withLock(lock, async () => 'blocked'), /locked by running process/);
  } finally { await rm(home, { recursive: true, force: true }); }
  const expired = mergeCertifiedCatalog({ schemaVersion: 1, scrolls: [] },
    { version: 1, generatedAt: '2020-01-01T00:00:00.000Z', expiresAt: '2020-01-08T00:00:00.000Z', discoveryComplete: true, cards: [] });
  assert.equal(expired.certifiedExpiresAt, '2020-01-08T00:00:00.000Z');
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

test('announcement runs only as the certification account and records issuance before starring', async () => {
  const { announceIssuance, issuanceBody } = await import('../scripts/v3/certifier');
  const payload = { ...certificate, certificationIssue: 9 };
  const writes: string[] = [];
  let account = 555;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (init?.method) { writes.push(`${init.method} ${path} ${init.body ?? ''}`); return path.endsWith('/comments')
      ? Response.json({ html_url: 'https://github.com/Patternity/engiscrolls/issues/9#issuecomment-1' }) : new Response(null, { status: 204 }); }
    if (path === '/user') return Response.json({ id: account });
    if (path === '/user/555') return Response.json({ id: 555, login: 'patternity-certifier', type: 'User' });
    if (path === '/repos/Patternity/engiscrolls/issues') return Response.json([{ number: 9, title: 'EngiScrolls certification: 456', user: { id: 555 } }]);
    if (path === '/repositories/456') return Response.json({ id: 456, full_name: 'fixture/demo', private: false, owner: { id: 123 } });
    if (path === '/repos/Patternity/engiscrolls/issues/9') return Response.json({ number: 9, title: 'EngiScrolls certification: 456' });
    return new Response(null, { status: 404 });
  };
  try {
    account = 42;
    await assert.rejects(announceIssuance(payload, 555, 'token', '{"envelope":1}\n'), /certification account/);
    assert.deepEqual(writes, []);
    account = 555;
    assert.deepEqual(await announceIssuance(payload, 555, 'token', '{"envelope":1}\n'),
      { issuance: 'https://github.com/Patternity/engiscrolls/issues/9#issuecomment-1', starred: 'fixture/demo' });
    assert.deepEqual(writes, [`POST /repos/Patternity/engiscrolls/issues/9/comments ${JSON.stringify({ body: issuanceBody(payload, '{"envelope":1}\n') })}`,
      'PUT /user/starred/fixture/demo ']);
  } finally { globalThis.fetch = realFetch; }
});
