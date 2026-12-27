import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMessage, generateKey, readPrivateKey, sign } from 'openpgp';
import { GitHubSim } from './v31/github-sim';
import { schemaBase } from '../src/package-model';
import { canonical, delegationDomain, toBase64, trustAuthority, trustBytes, trustEnvelope, type TrustSnapshot2 } from '../src/v31/core';
import { resetSiteCache, resolveSubmission, searchPage, site31, verifyAll, type Card } from '../src/v31/site';
import { decide } from '../scripts/v31/decide';
import { deliver, existingCertificate, issueCertificate } from '../scripts/v31/deliver';
import { moderate, screen, type IntakeConfig, type TrustContent } from '../scripts/v31/intake';
import { consume } from '../scripts/v31/consume';

const pgpKey = async (name: string) => {
  const pair = await generateKey({ type: 'ecc', curve: 'ed25519Legacy', userIDs: [{ name }] });
  const key = await readPrivateKey({ armoredKey: pair.privateKey });
  return { publicKey: pair.publicKey, fingerprint: key.getFingerprint().toUpperCase(),
    sign: async (bytes: Uint8Array) => sign({ message: await createMessage({ binary: bytes }), signingKeys: key, detached: true }) as Promise<string> };
};

const packageFiles = (version: string, notes = 'Inspect the input.') => ({
  'scroll.json': JSON.stringify({ $schema: schemaBase + 'manifest/2.1.0/schema.json', schemaVersion: '2.1.0', id: 'field-notes', version,
    title: 'Field notes', description: 'Record field observations.', authors: ['NATE'], license: 'MIT', type: 'Implementation',
    categories: ['Developer Tools'], audience: 'agent-only', authorship: 'agent',
    entrypoints: { readme: 'README.md', scroll: 'SCROLL.md', skill: 'SKILL.md', agents: 'AGENTS.md' }, requirements: 'requirements.json' }),
  'requirements.json': JSON.stringify({ $schema: schemaBase + 'requirements/1.0.0/schema.json', schemaVersion: '1.0.0', operatingSystems: ['any'],
    architectures: ['any'], agentCapabilities: ['Read files'], tools: [], network: 'none' }),
  'README.md': `# Field notes\n\nRelease ${version}.\n`, 'SCROLL.md': `# Method\n\n${notes}\n`, 'AGENTS.md': '# Scope\n\nRead only.\n', LICENSE: 'MIT',
  'SKILL.md': '---\nname: field-notes\ndescription: Record field observations.\n---\n\nFollow SCROLL.md.\n',
});

test('3.3: an author without any signing key publishes through API commits, as a cloud agent connector does', async () => {
  const sim = new GitHubSim();
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = sim.fetch as typeof fetch;
  const home = await mkdtemp(join(tmpdir(), 'engiscrolls-v33-'));
  try {
    const [root, snapshotKey, issuer] = await Promise.all([pgpKey('root'), pgpKey('snapshot'), pgpKey('issuer')]);
    const start = Date.now() - 60_000;
    let content: TrustContent = { version: 2, keys: [{ issuer: 'patternity-automated', fingerprint: issuer.fingerprint, publicKey: issuer.publicKey,
      validFrom: new Date(start).toISOString(), validUntil: new Date(start + 365 * 86400_000).toISOString(), levels: ['automated-validation'], formats: [2] }],
    revokedCertificates: [], revokedRevisions: [], suspensions: [], rejections: [] };
    const delegation = { version: 1, generatedAt: new Date(start).toISOString(), expiresAt: new Date(start + 300 * 86400_000).toISOString(),
      authority: await trustAuthority(content), keys: [{ fingerprint: snapshotKey.fingerprint, publicKey: snapshotKey.publicKey }] };
    const delegationBytes = new TextEncoder().encode(delegationDomain + canonical(delegation) + '\n');
    const delegationEnvelope = JSON.stringify({ message: toBase64(delegationBytes), signature: await root.sign(delegationBytes) }) + '\n';
    const snapshotUrl = 'https://raw.githubusercontent.com/Patternity/engiscrolls-trust/main/v31-snapshot.json';
    let sequence = 0;
    let trust!: TrustSnapshot2;
    const publishTrust = async () => {
      trust = { ...content, sequence: ++sequence, generatedAt: new Date(Date.now() - 1000).toISOString(), expiresAt: new Date(Date.now() + 6 * 86400_000).toISOString() } as TrustSnapshot2;
      sim.files.set(new URL(snapshotUrl).pathname, trustEnvelope(trust, await snapshotKey.sign(trustBytes(trust)), delegationEnvelope));
      resetSiteCache();
    };
    await publishTrust();
    const rootPin = { fingerprint: root.fingerprint, publicKey: root.publicKey, minimumSequence: 1, snapshotUrl };
    site31.root = rootPin;

    const app = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
    sim.appPublicKey = app.publicKey;
    sim.tokens.set('intake-token', { repositoryIds: [1], permissions: { issues: 'write' } });
    // No OpenPGP key on the account: a cloud agent writes through its GitHub connector.
    const nate = sim.user(9301, 'nate', 'User');
    const repo = sim.repo(5301, 9301, 'ngscroll-ai-field-notes', { installation: { id: 91, appId: 4242 } });
    const config: IntakeConfig = { repository: 'Patternity/engiscrolls', repositoryId: 1, issue: 100, deleteCommands: true, ttlHours: 24, perSenderPerHour: 20, perTargetPerHour: 20 };
    const appCredentials = { appId: 4242, privateKey: app.privateKey };

    /** The intake as the workflow runs it: screen, reuse or decide, sign, deliver. */
    const request = async (url: string) => {
      const submission = await resolveSubmission(url);
      const screened = await screen(sim.comment(nate, submission.command), config, 'intake-token');
      if (screened.state !== 'accepted') throw new Error(JSON.stringify(screened));
      const { accepted } = screened;
      const existing = await existingCertificate(accepted.request, submission.fullName, submission.ownerId, trust);
      if (existing) return { submission, outcome: undefined, existing };
      const outcome = await decide({ ...accepted, trust, issuer: 'patternity-automated' });
      if (outcome.state !== 'issue') return { submission, outcome };
      const envelope = await issueCertificate(outcome, issuer.sign, trust);
      const delivery = await deliver({ request: accepted.request, envelope, payload: outcome.payload, fullName: submission.fullName, app: appCredentials,
        freshTrust: async () => trust, requestId: accepted.requestId, requester: accepted.requester });
      return { submission, outcome, delivery };
    };
    const discover = async () => {
      resetSiteCache();
      return (await verifyAll((await searchPage('', 1)).items, trust)).filter((item): item is Card => 'verified' in item);
    };

    // 1. Files arrive as separate unsigned API commits; the head is certified under automated-v2.
    const files = packageFiles('0.1.0');
    const entries = Object.entries(files);
    let a1 = '';
    for (let count = 1; count <= entries.length; count++) a1 = await sim.commit(repo, Object.fromEntries(entries.slice(0, count)));
    const first = await request('https://github.com/nate/ngscroll-ai-field-notes');
    assert.equal(first.submission.revision, a1);
    assert.equal(first.submission.certifiedHint, undefined);
    assert.equal(first.delivery?.state, 'delivered');
    if (first.outcome?.state !== 'issue') throw new Error('not issued');
    assert.equal(first.outcome.payload.policy, 'automated-v2');
    assert.equal(first.outcome.payload.requesterId, 9301);
    assert.equal('signerId' in first.outcome.payload, false, 'no author signature is claimed');
    assert.match(repo.pulls[0].body, /authorized request/);

    // 2. After GitHub merges the pull request, the scroll is discoverable and installable.
    sim.merge(repo, 1);
    const [card] = await discover();
    assert.equal(card.verified.payload.policy, 'automated-v2');
    const installed = await consume({ repositoryId: 5301, packageRoot: '.', home, root: rootPin });
    assert.equal(installed.revision, a1);

    // 3. Requesting the merge commit again changes nothing: Submit says so and the intake issues nothing.
    const again = await request('https://github.com/nate/ngscroll-ai-field-notes');
    assert.match(again.submission.certifiedHint ?? '', /already certified/);
    assert.equal(again.outcome?.state, 'certified');
    assert.match(JSON.stringify(again.outcome), /already-certified/);
    assert.equal(repo.pulls.length, 1, 'no second pull request for the same files');

    // 4. A revoked certificate cannot be laundered by requesting the commit that holds it.
    content = moderate(content, { action: 'revoke', certificateId: first.outcome.payload.certificateId, reason: 'test' }, 49353940, [49353940]);
    await publishTrust();
    assert.equal((await request('https://github.com/nate/ngscroll-ai-field-notes')).outcome?.state, 'denied');

    // 5. An update made on a branch and merged by GitHub is certified from the merge commit.
    repo.branches.set('connector-update', repo.branches.get('main')!);
    await sim.commit(repo, { ...Object.fromEntries(sim.commits.get(repo.branches.get('main')!)!.files), ...packageFiles('0.2.0', 'Inspect and summarize the input.') },
      undefined, 'connector-update');
    repo.pulls.push({ number: 2, head: 'connector-update', base: 'main', state: 'open', merged_at: null, title: 'Update', body: '' });
    sim.merge(repo, 2);
    const update = await request('https://github.com/nate/ngscroll-ai-field-notes');
    assert.equal(update.delivery?.state, 'delivered');
    assert.equal(update.outcome?.state === 'issue' && update.outcome.payload.release, '0.2.0');
    sim.merge(repo, 3);
    assert.equal((await discover())[0].verified.payload.release, '0.2.0');
  } finally {
    globalThis.fetch = nativeFetch;
    resetSiteCache();
    await rm(home, { recursive: true, force: true });
  }
});

test('3.3: trust loads from the first location that yields an acceptable snapshot, never a stale one', async () => {
  const { fetchTrust } = await import('../scripts/v31/consume');
  const { loadTrust } = await import('../src/v31/site');
  const sim = new GitHubSim();
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = sim.fetch as typeof fetch;
  const home = await mkdtemp(join(tmpdir(), 'engiscrolls-v33-trust-'));
  try {
    const [root, snapshotKey] = await Promise.all([pgpKey('root'), pgpKey('snapshot')]);
    const now = Date.now();
    const content: TrustContent = { version: 2, keys: [], revokedCertificates: [], revokedRevisions: [], suspensions: [], rejections: [] };
    const delegation = { version: 1, generatedAt: new Date(now - 60_000).toISOString(), expiresAt: new Date(now + 86400_000).toISOString(),
      authority: await trustAuthority(content), keys: [{ fingerprint: snapshotKey.fingerprint, publicKey: snapshotKey.publicKey }] };
    const delegationBytes = new TextEncoder().encode(delegationDomain + canonical(delegation) + '\n');
    const delegated = JSON.stringify({ message: toBase64(delegationBytes), signature: await root.sign(delegationBytes) }) + '\n';
    const signed = async (sequence: number) => {
      const trust = { ...content, sequence, generatedAt: new Date(now - 1000).toISOString(), expiresAt: new Date(now + 3600_000).toISOString() } as TrustSnapshot2;
      return trustEnvelope(trust, await snapshotKey.sign(trustBytes(trust)), delegated);
    };
    const primary = 'https://raw.githubusercontent.com/Patternity/engiscrolls-trust/main/v31-snapshot.json';
    const fallback = 'https://raw.githubusercontent.com/old-owner/engiscrolls-trust/main/v31-snapshot.json';
    const pin = { fingerprint: root.fingerprint, publicKey: root.publicKey, minimumSequence: 1, snapshotUrl: primary, fallbackSnapshotUrls: [fallback] };
    const at = (url: string) => new URL(url).pathname;

    // Before the move: the primary does not exist yet, the fallback serves.
    sim.files.set(at(fallback), await signed(2));
    assert.equal((await fetchTrust(home, pin)).snapshot.sequence, 2);
    assert.ok(sim.calls.findIndex(call => call.includes('/Patternity/')) < sim.calls.findIndex(call => call.includes('/old-owner/')), 'primary first');
    site31.root = pin;
    resetSiteCache();
    assert.equal((await loadTrust()).sequence, 2, 'the site uses the same order');

    // A stale or broken primary never wins: the newer fallback is accepted, the stored sequence never drops.
    sim.files.set(at(primary), await signed(1));
    sim.files.set(at(fallback), await signed(3));
    assert.equal((await fetchTrust(home, pin)).snapshot.sequence, 3);
    sim.files.set(at(primary), 'not a snapshot');
    assert.equal((await fetchTrust(home, pin)).snapshot.sequence, 3);

    // After the move: the primary serves, and no location can roll back what was accepted.
    sim.files.set(at(primary), await signed(4));
    sim.files.delete(at(fallback));
    assert.equal((await fetchTrust(home, pin)).snapshot.sequence, 4);
    sim.files.set(at(primary), await signed(3));
    sim.files.set(at(fallback), await signed(2));
    await assert.rejects(fetchTrust(home, pin), /rollback/);
    sim.files.delete(at(primary));
    sim.files.delete(at(fallback));
    await assert.rejects(fetchTrust(home, pin));
  } finally {
    globalThis.fetch = nativeFetch;
    resetSiteCache();
    await rm(home, { recursive: true, force: true });
  }
});
