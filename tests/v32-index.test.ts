import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { createMessage, generateKey, readPrivateKey, sign } from 'openpgp';
import { GitHubSim } from './v31/github-sim';
import { schemaBase } from '../src/package-model';
import { canonical, delegationDomain, toBase64, trustAuthority, trustBytes, trustEnvelope, type TrustSnapshot2 } from '../src/v31/core';
import { copyForAgent, resetSiteCache, site31, type Card } from '../src/v31/site';
import { decide } from '../scripts/v31/decide';
import { deliver, issueCertificate } from '../scripts/v31/deliver';
import { moderate, type TrustContent } from '../scripts/v31/intake';
import { appendLog } from '../scripts/v32/log';
import { graphqlReader, reconcile, repositoryQuery, shouldPublish } from '../scripts/v32/reconcile';
import { checkCatalog, checkLogEntry, logEntry, parseLog, staleAfter, type CatalogIndex, type IndexEntry, type LogEntry } from '../src/v32/catalog-index';
import { indexBase, loadIndex, verifyEntry } from '../src/v32/site-index';

const pgpKey = async (name: string) => {
  const pair = await generateKey({ type: 'ecc', curve: 'ed25519Legacy', userIDs: [{ name }] });
  const key = await readPrivateKey({ armoredKey: pair.privateKey });
  return { privateKey: pair.privateKey, publicKey: pair.publicKey, fingerprint: key.getFingerprint().toUpperCase(),
    sign: async (bytes: Uint8Array) => sign({ message: await createMessage({ binary: bytes }), signingKeys: key, detached: true }) as Promise<string> };
};

const packageFiles = (name: string, version: string, prefix = '') => Object.fromEntries(Object.entries({
  'scroll.json': JSON.stringify({ $schema: schemaBase + 'manifest/2.1.0/schema.json', schemaVersion: '2.1.0', id: name, version, title: `${name} scroll`,
    description: 'Inspect a configuration safely.', authors: ['Fixture'], license: 'MIT', type: 'Implementation', categories: ['Developer Tools'],
    audience: 'general', authorship: 'human', entrypoints: { readme: 'README.md', scroll: 'SCROLL.md', skill: 'SKILL.md', agents: 'AGENTS.md' }, requirements: 'requirements.json' }),
  'requirements.json': JSON.stringify({ $schema: schemaBase + 'requirements/1.0.0/schema.json', schemaVersion: '1.0.0', operatingSystems: ['Linux'],
    architectures: ['any'], agentCapabilities: ['Read files'], tools: [], network: 'none' }),
  'README.md': `# ${name}\n\nRelease ${version}.\n`, 'SCROLL.md': '# Method\n\nInspect the input.\n', 'AGENTS.md': '# Scope\n\nRead only.\n', LICENSE: 'MIT',
  'SKILL.md': `---\nname: ${name}\ndescription: Inspect configuration.\n---\n\nFollow SCROLL.md.\n`,
}).map(([path, value]) => [prefix + path, value]));

/** One author key for the whole file: signer keys are cached per account ID for the life of the process. */
const authorKey = pgpKey('alice');

/** Signed trust, an App, an index repository and two authors on the simulated GitHub. */
async function world() {
  const sim = new GitHubSim();
  const [root, snapshotKey, issuer] = await Promise.all([pgpKey('root'), pgpKey('snapshot'), pgpKey('issuer')]);
  const start = Date.now() - 60_000;
  let content: TrustContent = { version: 2, keys: [{ issuer: 'patternity-automated', fingerprint: issuer.fingerprint, publicKey: issuer.publicKey,
    validFrom: new Date(start).toISOString(), validUntil: new Date(start + 365 * 86400_000).toISOString(), levels: ['automated-validation'], formats: [2] }],
  revokedCertificates: [], revokedRevisions: [], suspensions: [], rejections: [] };
  const delegation = { version: 1, generatedAt: new Date(start).toISOString(), expiresAt: new Date(start + 300 * 86400_000).toISOString(),
    authority: await trustAuthority(content), keys: [{ fingerprint: snapshotKey.fingerprint, publicKey: snapshotKey.publicKey }] };
  const delegationBytes = new TextEncoder().encode(delegationDomain + canonical(delegation) + '\n');
  const delegationEnvelope = JSON.stringify({ message: toBase64(delegationBytes), signature: await root.sign(delegationBytes) }) + '\n';
  const state = { trust: undefined as unknown as TrustSnapshot2, sequence: 0 };
  const publishTrust = async () => {
    state.trust = { ...content, sequence: ++state.sequence, generatedAt: new Date(Date.now() - 1000).toISOString(),
      expiresAt: new Date(Date.now() + 6 * 86400_000).toISOString() } as TrustSnapshot2;
    sim.files.set('/patternity-certifier/engiscrolls-trust/main/v31-snapshot.json', trustEnvelope(state.trust, await snapshotKey.sign(trustBytes(state.trust)), delegationEnvelope));
    resetSiteCache();
  };
  await publishTrust();
  site31.root = { fingerprint: root.fingerprint, publicKey: root.publicKey, minimumSequence: 1,
    snapshotUrl: 'https://raw.githubusercontent.com/patternity-certifier/engiscrolls-trust/main/v31-snapshot.json' };
  const app = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  sim.appPublicKey = app.publicKey;
  const alice = await authorKey;
  sim.user(9001, 'alice', 'User', [alice.publicKey], alice.privateKey);
  sim.user(9004, 'mallory', 'User');
  sim.user(249921293, 'Patternity', 'Organization');
  const index = sim.repo(7001, 249921293, 'engiscrolls-index', { defaultBranch: 'master', topics: [], installation: { id: 90, appId: 4242 } });
  await sim.commit(index, { 'README.md': '# Issuance log\n' });
  const appCredentials = { appId: 4242, privateKey: app.privateKey };

  /** Decide, sign and deliver one request exactly as the intake does, logging through the App. */
  const certify = async (repo: ReturnType<typeof sim.repo>, revision: string, packageRoot = '.', record: 'log' | 'none' | 'fail' = 'log') => {
    const fullName = sim.fullName(repo);
    const request = { fullName, revision, packageRoot, repositoryId: repo.id, ownerId: repo.ownerId };
    const outcome = await decide({ request, requestId: String(Math.floor(Math.random() * 1e9)), requester: { id: 9001, login: 'alice' }, trust: state.trust,
      issuer: 'patternity-automated' });
    if (outcome.state !== 'issue') throw new Error(JSON.stringify(outcome));
    const envelope = await issueCertificate(outcome, issuer.sign, state.trust);
    const delivery = await deliver({ request, envelope, payload: outcome.payload, fullName, app: appCredentials, freshTrust: async () => state.trust,
      requestId: '1', requester: { id: 9001, login: 'alice' },
      recordIssuance: record === 'none' ? undefined : async ({ nodeId }) => {
        if (record === 'fail') throw new Error('log unavailable');
        return appendLog(appCredentials, 7001, await logEntry(outcome.payload, envelope, nodeId));
      } });
    return { delivery, payload: outcome.payload, envelope };
  };
  const readLog = () => {
    const files = sim.commits.get(index.branches.get('master')!)!.files;
    return [...files].filter(([path]) => path.startsWith('log/')).flatMap(([, bytes]) => parseLog(bytes.toString('utf8')).entries);
  };
  return { sim, state, publishTrust, certify, readLog, appCredentials, index,
    setContent: (next: (current: TrustContent) => TrustContent) => { content = next(content); } };
}

test('3.2: issuance is logged before delivery, and the index lists exactly the published, consenting, valid packages', async () => {
  const w = await world();
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = w.sim.fetch as typeof fetch;
  try {
    const general = w.sim.repo(5001, 9001, 'config-check', { stars: 12, installation: { id: 81, appId: 4242 } });
    const monorepo = w.sim.repo(5002, 9001, 'toolbox', { stars: 30, installation: { id: 81, appId: 4242 } });
    const read = graphqlReader('reader-token');
    const run = (previous?: CatalogIndex) => reconcile({ log: w.readLog(), previous, trust: w.state.trust, read });

    // 1. Issued and logged; the App wrote the log line before the author's pull request.
    const a1 = await w.sim.commit(general, packageFiles('config-check', '1.0.0'), 9001);
    const first = await w.certify(general, a1);
    assert.equal(first.delivery.state, 'delivered');
    const calls = w.sim.calls.filter(call => call.startsWith('PUT') || call.startsWith('POST api.github.com/repos'));
    assert.ok(calls.findIndex(call => call.includes('engiscrolls-index/contents/log/')) < calls.findIndex(call => call.includes('config-check/git/refs')),
      calls.join('\n'));
    const [line] = w.readLog();
    assert.deepEqual({ ...line }, await logEntry(first.payload, first.envelope, 'R_sim5001'));
    assert.equal((await appendLog(w.appCredentials, 7001, line)).state, 'exists', 'appending is idempotent');
    assert.equal(w.readLog().length, 1);

    // 2. Not listed before the author merges; listed after, with facts from GitHub and text from the certificate.
    let { catalog, report } = await run();
    assert.deepEqual(report.skipped, { 'not-published': 1 });
    assert.equal(catalog.entries.length, 0);
    w.sim.merge(general, 1);
    ({ catalog, report } = await run());
    checkCatalog(catalog);
    assert.equal(report.verified, 1);
    const [entry] = catalog.entries;
    assert.equal(entry.fullName, 'alice/config-check');
    assert.equal(entry.meta.title, 'config-check scroll');
    assert.deepEqual(entry.meta.platforms, ['Linux']);
    assert.equal(entry.certificateId, first.payload.certificateId);
    assert.deepEqual(report.unlogged, []);

    // 3. The next run reuses the verified entry and has nothing to publish; a star change is published.
    const again = await run(catalog);
    assert.equal(again.report.reused, 1);
    assert.equal(shouldPublish(catalog, again.catalog), false);
    general.stars = 13;
    assert.equal(shouldPublish(catalog, (await run(catalog)).catalog), true);

    // 4. A package below the repository root is listed too, and ordered by stars.
    const m1 = await w.sim.commit(monorepo, packageFiles('demo-tool', '0.2.0', 'packages/demo/'), 9001);
    assert.equal((await w.certify(monorepo, m1, 'packages/demo')).delivery.state, 'delivered');
    w.sim.merge(monorepo, 1);
    ({ catalog } = await run(catalog));
    assert.deepEqual(catalog.entries.map(item => `${item.fullName}:${item.packageRoot}`), ['alice/toolbox:packages/demo', 'alice/config-check:.']);

    // 5. Without the topic the author withdraws consent to listing; with it back, the package returns.
    general.topics = [];
    assert.deepEqual((await run(catalog)).report.skipped, { 'no-topic': 1 });
    general.topics = ['engiscroll'];

    // 6. A certificate issued without a log line is still valid and listed, but reported.
    const a2 = await w.sim.commit(general, { ...Object.fromEntries(w.sim.commits.get(general.branches.get('main')!)!.files), ...packageFiles('config-check', '1.1.0') }, 9001);
    const unlogged = await w.certify(general, a2, '.', 'none');
    w.sim.merge(general, 2);
    ({ catalog, report } = await run(catalog));
    assert.deepEqual(report.unlogged, [unlogged.payload.certificateId]);
    assert.equal(catalog.entries.find(item => item.repositoryId === 5001)?.meta.version, '1.1.0');

    // 7. A failed log append stops delivery before anything is written to the author's repository.
    const a3 = await w.sim.commit(general, { ...Object.fromEntries(w.sim.commits.get(general.branches.get('main')!)!.files), ...packageFiles('config-check', '1.2.0') }, 9001);
    const branches = general.branches.size;
    await assert.rejects(w.certify(general, a3, '.', 'fail'), /log unavailable/);
    assert.equal(general.pulls.length, 2);
    assert.equal(general.branches.size, branches, 'no delivery branch');
    // Without the App on the index repository, logging fails the same way.
    w.index.installation = undefined;
    await assert.rejects(w.certify(general, a3), /not installed for the issuance log repository/);
    assert.equal(general.pulls.length, 2);
    w.index.installation = { id: 90, appId: 4242 };

    // 8. A revocation removes the cached entry at the next run, without fetching the certificate again.
    w.setContent(current => moderate(current, { action: 'revoke', certificateId: unlogged.payload.certificateId, reason: 'test' }, 1, [1]));
    await w.publishTrust();
    const before = w.sim.calls.length;
    ({ catalog, report } = await run(catalog));
    assert.deepEqual(report.skipped, { restricted: 1 });
    assert.ok(!w.sim.calls.slice(before).some(call => call.includes('raw.githubusercontent.com/alice/config-check')));

    // 9. A repository that becomes private or is deleted drops out.
    monorepo.private = true;
    assert.deepEqual((await run(catalog)).report.skipped, { restricted: 1, unavailable: 1 });
  } finally {
    globalThis.fetch = nativeFetch;
  }
});

test('3.2: the browser shows only what a certificate proves, whatever the index says', async () => {
  const w = await world();
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = w.sim.fetch as typeof fetch;
  try {
    const general = w.sim.repo(5001, 9001, 'config-check', { stars: 12, installation: { id: 81, appId: 4242 } });
    const other = w.sim.repo(5003, 9001, 'other', { stars: 1, installation: { id: 81, appId: 4242 } });
    for (const [repo, name] of [[general, 'config-check'], [other, 'other-scroll']] as const) {
      await w.certify(repo, await w.sim.commit(repo, packageFiles(name, '1.0.0'), 9001));
      w.sim.merge(repo, 1);
    }
    const { catalog } = await reconcile({ log: w.readLog(), trust: w.state.trust, read: graphqlReader('reader-token') });
    const entry = catalog.entries.find(item => item.repositoryId === 5001)!;
    const otherEntry = catalog.entries.find(item => item.repositoryId === 5003)!;
    const check = (forged: IndexEntry) => verifyEntry(forged, w.state.trust);

    const card = await check(entry) as Card;
    assert.equal(card.listedBy, 'index');
    assert.equal(card.meta.title, 'config-check scroll');
    // Edited text in the index never reaches the card: it is rebuilt from the certificate.
    const edited = await check({ ...entry, meta: { ...entry.meta, title: 'Forged title', summary: 'Forged' } }) as Card;
    assert.equal(edited.meta.title, 'config-check scroll');
    assert.equal(edited.meta.summary, 'Inspect a configuration safely.');
    // Another digest, another repository's identity or another commit is refused.
    assert.deepEqual(await check({ ...entry, certificateSha256: '0'.repeat(64) }), { failed: 'changed', fullName: 'alice/config-check' });
    assert.equal((await check({ ...otherEntry, repositoryId: 5001, certificateSha256: otherEntry.certificateSha256 }) as { failed: string }).failed, 'invalid');
    assert.equal((await check({ ...entry, certificateCommit: 'f'.repeat(40) }) as { failed: string }).failed, 'not-found');
    // Revocation applies in the browser even while the index still lists the certificate.
    w.setContent(current => moderate(current, { action: 'revoke', certificateId: entry.certificateId, reason: 'test' }, 1, [1]));
    await w.publishTrust();
    assert.equal((await check(entry) as { failed: string }).failed, 'restricted');
    // A repository name that does not belong to the repository ID stops Copy for Agent.
    await assert.rejects(copyForAgent({ ...card, fullName: 'mallory/config-check' }), /renamed or moved/);
    assert.match(await copyForAgent(card), /consume 5001 \. [a-f0-9]{40} [a-f0-9]{64}/);
  } finally {
    globalThis.fetch = nativeFetch;
  }
});

test('3.2: the site accepts only a well-formed, fresh index', async () => {
  const nativeFetch = globalThis.fetch;
  const valid: CatalogIndex = { format: 'engiscrolls-catalog', version: 1, generatedAt: new Date().toISOString(), trustSequence: 3,
    trustAuthority: 'a'.repeat(64), logEntries: 0, entries: [] };
  let served: unknown = valid;
  let status = 200;
  const requested: string[] = [];
  globalThis.fetch = (async (input: string | URL) => {
    requested.push(String(input));
    return new Response(typeof served === 'string' ? served : JSON.stringify(served), { status });
  }) as typeof fetch;
  try {
    assert.deepEqual(await loadIndex(), valid);
    assert.deepEqual(requested, [new URL('catalog.json', indexBase.url).href]);
    assert.equal(indexBase.url, 'https://api.engiscrolls.dev/v1/');
    served = { ...valid, generatedAt: new Date(Date.now() - staleAfter - 60_000).toISOString() };
    await assert.rejects(loadIndex(), /out of date/);
    served = { ...valid, format: 'other' };
    await assert.rejects(loadIndex(), /malformed/);
    served = '{';
    await assert.rejects(loadIndex(), /malformed/);
    served = valid;
    status = 404;
    await assert.rejects(loadIndex(), /HTTP 404/);
  } finally {
    globalThis.fetch = nativeFetch;
  }
});

test('3.2 JSON Schemas agree with the parsers, and the query stays within one batch', async () => {
  const { default: Ajv2020 } = await import('ajv/dist/2020');
  const ajv = new Ajv2020({ strict: false, validateFormats: false });
  const catalogSchema = ajv.compile(JSON.parse(await readFile('schemas/catalog/1/schema.json', 'utf8')));
  const logSchema = ajv.compile(JSON.parse(await readFile('schemas/issuance-log/1/schema.json', 'utf8')));
  const accepts = (check: (value: unknown) => unknown, value: unknown) => { try { check(value); return true; } catch { return false; } };
  const line: LogEntry = { certificateId: 'c'.repeat(32), certificateSha256: 'd'.repeat(64), repositoryId: 5, repositoryNodeId: 'R_kgDOWTIxSw', ownerId: 9,
    packageRoot: '.', revision: 'a'.repeat(40), scrollId: 'demo', release: '1.0.0', audience: 'general', issuedAt: '2026-12-24T10:00:00.000Z' };
  const entry: IndexEntry = { repositoryId: 5, ownerId: 9, fullName: 'alice/demo', packageRoot: 'packages/demo', defaultBranch: 'main', stars: 0,
    certificateCommit: 'b'.repeat(40), certificateSha256: 'd'.repeat(64), certificateBlob: 'e'.repeat(40), certificateId: 'c'.repeat(32), revision: 'a'.repeat(40),
    meta: { id: 'demo', title: 'Demo', summary: 'A demo.', version: '1.0.0', type: 'Implementation', categories: ['Developer Tools'], tags: [], platforms: ['Linux'],
      audience: 'general', authorship: 'human', authors: ['A'], license: 'MIT', ownerLogin: 'alice', createdAt: '2026-01-01T00:00:00Z', issuedAt: line.issuedAt } };
  const catalog: CatalogIndex = { format: 'engiscrolls-catalog', version: 1, generatedAt: line.issuedAt, trustSequence: 1, trustAuthority: 'f'.repeat(64), logEntries: 1, entries: [entry] };
  for (const [value, ok] of [[line, true], [{ ...line, backfill: true }, true], [{ ...line, requester: 'alice' }, false], [{ ...line, revision: 'x' }, false],
    [{ ...line, packageRoot: '../x' }, false], [{ ...line, issuedAt: '2026-12-24' }, false]] as const) {
    assert.equal(logSchema(value), ok, JSON.stringify(value));
    assert.equal(accepts(checkLogEntry, value), ok, JSON.stringify(value));
  }
  for (const [value, ok] of [[catalog, true], [{ ...catalog, entries: [{ ...entry, stars: -1 }] }, false], [{ ...catalog, version: 2 }, false],
    [{ ...catalog, entries: [{ ...entry, fullName: 'not a name' }] }, false], [{ ...catalog, entries: [{ ...entry, meta: { ...entry.meta, title: 'x'.repeat(121) } }] }, false]] as const) {
    assert.equal(catalogSchema(value), ok, JSON.stringify(value).slice(0, 120));
    assert.equal(accepts(checkCatalog, value), ok);
  }
  assert.equal(accepts(checkCatalog, { ...catalog, entries: [entry, entry] }), false, 'one entry per package');
  const query = repositoryQuery(Array.from({ length: 100 }, (_, index) => ({ nodeId: `R_${index}`, roots: ['.', 'packages/demo'] })));
  assert.equal(Object.keys(query.variables).length, 100);
  assert.match(query.query, /r99c1: object\(expression: "HEAD:packages\/demo\/ENGISCROLL\.cert\.json"\)/);
  assert.throws(() => repositoryQuery(Array.from({ length: 101 }, (_, index) => ({ nodeId: `R_${index}`, roots: ['.'] }))), /Too many/);
  assert.throws(() => repositoryQuery([{ nodeId: 'R_1', roots: ['../x'] }]), /Invalid package root/);
});

test('3.2 discovery never enumerates installations, starred lists or Issues', async () => {
  const files = [...(await readdir('scripts/v32')).map(name => 'scripts/v32/' + name), ...(await readdir('src/v32')).map(name => 'src/v32/' + name)];
  const forbidden = /\/starred|\/user\/installations|\/app\/installations['"`?]|\/issues|search\/repositories/;
  for (const file of files.filter(name => !name.endsWith('cli.ts'))) assert.equal(forbidden.exec(await readFile(file, 'utf8'))?.[0], undefined, file);
});
