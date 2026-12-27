import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMessage, generateKey, readPrivateKey, sign } from 'openpgp';
import { GitHubSim } from './v31/github-sim';
import { schemaBase } from '../src/package-model';
import {
  canonical, delegationDomain, toBase64, trustAuthority, trustBytes, trustEnvelope, type TrustRoot, type TrustSnapshot2,
} from '../src/v31/core';
import { copyForAgent, resetSiteCache, resolveLocator, resolveSubmission, searchPage, site31, verifyAll, type Card } from '../src/v31/site';
import { decide } from '../scripts/v31/decide';
import { deliver, existingCertificate, issueCertificate } from '../scripts/v31/deliver';
import { cleanup, moderate, pending, reply, replyThrottled, screen, type IntakeConfig, type TrustContent } from '../scripts/v31/intake';
import { consume } from '../scripts/v31/consume';

const pgpKey = async (name: string) => {
  const pair = await generateKey({ type: 'ecc', curve: 'ed25519Legacy', userIDs: [{ name }] });
  const key = await readPrivateKey({ armoredKey: pair.privateKey });
  return { privateKey: pair.privateKey, publicKey: pair.publicKey, fingerprint: key.getFingerprint().toUpperCase(),
    sign: async (bytes: Uint8Array) => sign({ message: await createMessage({ binary: bytes }), signingKeys: key, detached: true }) as Promise<string> };
};

const manifest = (name: string, version: string, audience = 'general', authorship = 'human') => JSON.stringify({
  $schema: schemaBase + 'manifest/2.1.0/schema.json', schemaVersion: '2.1.0', id: name, version, title: `${name} scroll`,
  description: 'Inspect a configuration safely.', authors: ['Fixture'], license: 'MIT', type: 'Implementation', categories: ['Developer Tools'],
  audience, authorship, entrypoints: { readme: 'README.md', scroll: 'SCROLL.md', skill: 'SKILL.md', agents: 'AGENTS.md' }, requirements: 'requirements.json',
});
const packageFiles = (name: string, version: string, audience?: string, authorship?: string) => ({
  'scroll.json': manifest(name, version, audience, authorship),
  'requirements.json': JSON.stringify({ $schema: schemaBase + 'requirements/1.0.0/schema.json', schemaVersion: '1.0.0', operatingSystems: ['any'],
    architectures: ['any'], agentCapabilities: ['Read files'], tools: [], network: 'none' }),
  'README.md': `# ${name}\n\nRelease ${version}.\n`, 'SCROLL.md': '# Method\n\nInspect the input.\n', 'AGENTS.md': '# Scope\n\nRead only.\n', LICENSE: 'MIT',
  'SKILL.md': `---\nname: ${name}\ndescription: Inspect configuration.\n---\n\nFollow SCROLL.md.\n`,
});

test('3.1: external authors are certified, delivered, discovered and consumed without any maintainer', async () => {
  const sim = new GitHubSim();
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = sim.fetch as typeof fetch;
  const home = await mkdtemp(join(tmpdir(), 'engiscrolls-v31-'));
  try {
    // Trust: offline root, delegated snapshot key, automated issuer restricted to Automated Validation.
    const [root, snapshotKey, issuer] = await Promise.all([pgpKey('root'), pgpKey('snapshot'), pgpKey('issuer')]);
    const start = Date.now() - 60_000;
    let content: TrustContent = { version: 2, keys: [{ issuer: 'patternity-automated', fingerprint: issuer.fingerprint, publicKey: issuer.publicKey,
      validFrom: new Date(start).toISOString(), validUntil: new Date(start + 365 * 86400_000).toISOString(), levels: ['automated-validation'], formats: [2] }],
    revokedCertificates: [], revokedRevisions: [], suspensions: [], rejections: [] };
    const delegation = { version: 1, generatedAt: new Date(start).toISOString(), expiresAt: new Date(start + 300 * 86400_000).toISOString(),
      authority: await trustAuthority(content), keys: [{ fingerprint: snapshotKey.fingerprint, publicKey: snapshotKey.publicKey }] };
    const delegationBytes = new TextEncoder().encode(delegationDomain + canonical(delegation) + '\n');
    const delegationEnvelope = JSON.stringify({ message: toBase64(delegationBytes), signature: await root.sign(delegationBytes) }) + '\n';
    let sequence = 0;
    let trust!: TrustSnapshot2;
    const publishTrust = async () => {
      trust = { ...content, sequence: ++sequence, generatedAt: new Date(Date.now() - 1000).toISOString(), expiresAt: new Date(Date.now() + 6 * 86400_000).toISOString() } as TrustSnapshot2;
      sim.files.set('/patternity-certifier/engiscrolls-trust/main/v31-snapshot.json', trustEnvelope(trust, await snapshotKey.sign(trustBytes(trust)), delegationEnvelope));
      resetSiteCache();
    };
    await publishTrust();
    const rootPin: TrustRoot = { fingerprint: root.fingerprint, publicKey: root.publicKey, minimumSequence: 1,
      snapshotUrl: 'https://raw.githubusercontent.com/patternity-certifier/engiscrolls-trust/main/v31-snapshot.json' };
    site31.root = rootPin;

    // GitHub: the platform intake, an App, and authors who never interacted with Patternity before.
    const app = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
    sim.appPublicKey = app.publicKey;
    sim.tokens.set('intake-token', { repositoryIds: [1], permissions: { issues: 'write' } });
    const people = Object.fromEntries(await Promise.all(['alice', 'bob', 'carol', 'mallory'].map(async name => [name, await pgpKey(name)])));
    const alice = sim.user(9001, 'alice', 'User', [people.alice.publicKey], people.alice.privateKey);
    const bob = sim.user(9002, 'bob', 'User', [people.bob.publicKey], people.bob.privateKey);
    const carol = sim.user(9003, 'carol', 'User', [people.carol.publicKey], people.carol.privateKey);
    const mallory = sim.user(9004, 'mallory', 'User', [people.mallory.publicKey], people.mallory.privateKey);
    sim.user(9100, 'acme', 'Organization');
    const general = sim.repo(5001, 9001, 'config-check', { stars: 12, installation: { id: 81, appId: 4242 } });
    const agentOnly = sim.repo(5002, 9001, 'ngscroll-ai-helper', { stars: 3, installation: { id: 81, appId: 4242 } });
    const org = sim.repo(5003, 9100, 'tooling', { stars: 7, installation: { id: 82, appId: 4242 }, admins: new Set([9002]), writers: new Set([9003]) });
    for (let index = 0; index < 5; index++) sim.repo(6000 + index, 9004, `noise-${index}`, { stars: 100 - index }); // topic noise without certificates
    const config: IntakeConfig = { repository: 'Patternity/engiscrolls', repositoryId: 1, issue: 100, deleteCommands: true, ttlHours: 24, perSenderPerHour: 5, perTargetPerHour: 3 };
    const appCredentials = { appId: 4242, privateKey: app.privateKey };

    /** One request exactly as the site and the intake workflow perform it. */
    const request = async (user: typeof alice, url: string) => {
      const submission = await resolveSubmission(url);
      const event = sim.comment(user, submission.command);
      const screened = await screen(event, config, 'intake-token');
      assert.equal(screened.state, 'accepted', JSON.stringify(screened));
      if (screened.state !== 'accepted') throw new Error('not accepted');
      const accepted = screened.accepted;
      const existing = await existingCertificate(accepted.request, submission.fullName, submission.ownerId, trust);
      const outcome = existing ? undefined : await decide({ ...accepted, trust, issuer: 'patternity-automated' });
      if (outcome && outcome.state !== 'issue') { await reply(config, 'intake-token', accepted, outcome.state, outcome.message); return { submission, accepted, outcome }; }
      const envelope = existing?.envelope ?? await issueCertificate(outcome as Extract<typeof outcome, { state: 'issue' }>, issuer.sign, trust);
      const payload = existing?.payload ?? (outcome as Extract<typeof outcome, { state: 'issue' }>).payload;
      const delivery = await deliver({ request: accepted.request, envelope, payload, fullName: submission.fullName, app: appCredentials,
        freshTrust: async () => trust, requestId: accepted.requestId, requester: accepted.requester });
      await reply(config, 'intake-token', accepted, delivery.state, 'pullRequest' in delivery ? delivery.pullRequest : delivery.message);
      return { submission, accepted, outcome, delivery, payload, event };
    };
    const discover = async () => {
      const page = await searchPage('', 1);
      return (await verifyAll(page.items, trust)).filter((item): item is Card => 'verified' in item);
    };
    const agentCommand = (text: string) => {
      const match = /cli\.ts consume (\d+) (\S+) ([a-f0-9]{40}) ([a-f0-9]{64})/.exec(text)!;
      return { repositoryId: Number(match[1]), packageRoot: match[2], certificateCommit: match[3], certificateSha256: match[4], home, root: rootPin };
    };

    // 1. New external general scroll, first version.
    const a1 = await sim.commit(general, packageFiles('config-check', '1.0.0'), 9001);
    const first = await request(alice, 'https://github.com/alice/config-check');
    assert.equal(first.submission.revision, a1);
    assert.equal(first.delivery?.state, 'delivered');
    assert.deepEqual([first.payload!.policy, first.payload!.signerId], ['automated-v1', 9001], 'a signed request keeps the 3.1 certificate');
    assert.equal(general.pulls.length, 1);
    const diff = await (await sim.fetch(`https://api.github.com/repos/alice/config-check/compare/main...${general.pulls[0].head}`)).json() as { files: { filename: string }[] };
    assert.deepEqual(diff.files.map(file => file.filename), ['ENGISCROLL.cert.json']);
    assert.match(general.pulls[0].body, /Automated Validation[\s\S]*no EngiScrolls maintainer reviewed it/);
    // Redelivery of the same event yields the same single PR and no second certificate.
    const replayed = await screen(first.event!, config, 'intake-token');
    assert.equal(replayed.state, 'accepted');
    const again = await existingCertificate(first.accepted.request, 'alice/config-check', 9001, trust);
    assert.equal(again?.payload.certificateId, first.payload!.certificateId);
    assert.equal((await deliver({ request: first.accepted.request, envelope: again!.envelope, payload: again!.payload, fullName: 'alice/config-check',
      app: appCredentials, freshTrust: async () => trust, requestId: first.accepted.requestId })).state, 'exists');
    assert.equal(general.pulls.length, 1);
    // Before merge nothing is published; after the owner merges, search finds it in a fresh profile.
    assert.equal((await discover()).length, 0);
    sim.merge(general, 1);
    // Requesting the same revision again after the merge reports it as published, even though the branch remains.
    assert.equal((await deliver({ request: first.accepted.request, envelope: again!.envelope, payload: again!.payload, fullName: 'alice/config-check',
      app: appCredentials, freshTrust: async () => trust, requestId: first.accepted.requestId })).state, 'published', 'a merged certificate is not a conflict');
    resetSiteCache();
    const [card] = await discover();
    assert.equal(card.fullName, 'alice/config-check');
    assert.equal(card.verified.payload.level, 'automated-validation');
    const callsBefore = sim.calls.length;
    const text = await copyForAgent(card);
    assert.match(text, /Automated Validation \(general\)/);
    const pinned = agentCommand(text);
    assert.equal(sim.calls.slice(callsBefore).filter(call => call.includes('api.github.com')).length, 1, 'Copy for Agent uses one REST call');
    const consumeStart = sim.calls.length;
    const installed = await consume(pinned);
    assert.equal(installed.reused, false);
    const consumeCalls = sim.calls.slice(consumeStart);
    assert.equal(consumeCalls.filter(call => call.includes('codeload.github.com')).length, 1, 'one archive download');
    assert.ok(consumeCalls.filter(call => call.includes('api.github.com')).length <= 1, 'at most one REST call per consumption');
    assert.equal((await consume(pinned)).reused, true);
    assert.equal(sim.calls.slice(consumeStart).filter(call => call.includes('codeload')).length, 1, 'no second archive download');
    const offline = await consume({ ...pinned, offline: true });
    assert.equal(offline.trust, 'offline-as-of-snapshot');
    // A modified cached file is detected; offline use never trusts it.
    const { writeFile: write, readFile: read } = await import('node:fs/promises');
    const original = await read(join(installed.directory, 'README.md'));
    await write(join(installed.directory, 'README.md'), 'tampered');
    await assert.rejects(consume({ ...pinned, offline: true }), /integrity|Invalid local file/);
    await write(join(installed.directory, 'README.md'), original);
    assert.equal((await resolveLocator({ repositoryId: 5001, packageRoot: '.' })).verified.payload.revision, a1);

    // 2. Update: the previous scroll stays available until the new PR is merged; the copied command stays pinned.
    const a2 = await sim.commit(general, { ...Object.fromEntries(sim.commits.get(general.branches.get('main')!)!.files), ...packageFiles('config-check', '1.1.0') }, 9001);
    const second = await request(alice, 'https://github.com/alice/config-check');
    assert.equal(second.submission.revision, a2);
    assert.equal(second.delivery?.state, 'delivered');
    assert.equal((await discover())[0].verified.payload.revision, a1, 'old certificate until merge');
    sim.merge(general, 2);
    assert.equal((await discover())[0].verified.payload.revision, a2);
    assert.equal((await consume({ ...pinned, certificateCommit: undefined, certificateSha256: undefined })).revision, a2);
    const historical = await consume(pinned);
    assert.equal(historical.revision, a1);
    assert.equal(historical.historical, true, 'an explicit old pin is reported, never silently current');

    // 3. Agent Only without any grant from Patternity; Human Mode filtering is a display rule.
    await sim.commit(agentOnly, packageFiles('ngscroll-helper', '0.1.0', 'agent-only', 'agent'), 9001);
    const agent = await request(alice, 'https://github.com/alice/ngscroll-ai-helper');
    assert.equal(agent.delivery?.state, 'delivered');
    assert.equal(agent.payload!.audience, 'agent-only');

    // 4. Organization: an administrator succeeds, a writer does not, a stranger cannot even sign for it.
    await sim.commit(org, packageFiles('tooling', '2.0.0'), 9002);
    assert.equal((await request(bob, 'https://github.com/acme/tooling')).delivery?.state, 'delivered');
    // Role read by the isolated authorize stage, and lost between signing and writing.
    await sim.commit(org, packageFiles('tooling', '2.0.1'), 9002);
    const revokedRole = await resolveSubmission('https://github.com/acme/tooling');
    const roleScreen = await screen(sim.comment(bob, revokedRole.command), config, 'intake-token');
    if (roleScreen.state !== 'accepted') throw new Error('unexpected');
    assert.equal((await decide({ ...roleScreen.accepted, trust, issuer: 'patternity-automated', requesterIsAdmin: false })).state, 'unauthorized');
    const roleOutcome = await decide({ ...roleScreen.accepted, trust, issuer: 'patternity-automated', requesterIsAdmin: true });
    if (roleOutcome.state !== 'issue') throw new Error('unexpected');
    const roleEnvelope = await issueCertificate(roleOutcome, issuer.sign, trust);
    org.admins.delete(9002);
    assert.equal((await deliver({ request: roleScreen.accepted.request, envelope: roleEnvelope, payload: roleOutcome.payload, fullName: 'acme/tooling',
      app: appCredentials, freshTrust: async () => trust, requestId: roleScreen.accepted.requestId, requester: roleScreen.accepted.requester })).state, 'denied');
    assert.equal(org.pulls.length, 1, 'no write after the role was lost');
    org.admins.add(9002);
    await sim.commit(org, packageFiles('tooling', '2.0.1'), 9003);
    const writer = await request(carol, 'https://github.com/acme/tooling');
    assert.equal(writer.outcome?.state, 'unauthorized');
    await sim.commit(general, { ...Object.fromEntries(sim.commits.get(general.branches.get('main')!)!.files), 'README.md': '# changed\n' }, 9004);
    assert.equal((await request(mallory, 'https://github.com/alice/config-check')).outcome?.state, 'unauthorized');
    assert.equal(general.pulls.length, 2, 'no PR for an unauthorized request');

    // 5. Moderation by exception: revoke the old version, reject a pending request, suspend and unsuspend issuance.
    content = moderate(content, { action: 'revoke', certificateId: first.payload!.certificateId, reason: 'test revocation' }, 49353940, [49353940]);
    assert.throws(() => moderate(content, { action: 'unsuspend', id: 'x', reason: '' }, 1, [49353940]), /moderator/);
    await publishTrust();
    await assert.rejects(consume(pinned), /restricted: revoked-certificate/);
    assert.equal((await consume({ ...pinned, certificateCommit: undefined, certificateSha256: undefined })).revision, a2, 'the fixed version keeps working');
    await sim.commit(general, { ...Object.fromEntries(sim.commits.get(general.branches.get('main')!)!.files), 'README.md': '# 1.2\n' }, 9001);
    const submission = await resolveSubmission('https://github.com/alice/config-check');
    assert.equal((await screen(sim.comment(alice, submission.command), config, 'intake-token')).state, 'throttled', 'per-target rate limit');
    Object.assign(config, { perTargetPerHour: 20, perSenderPerHour: 20 });
    const rejected = await screen(sim.comment(alice, submission.command), config, 'intake-token');
    assert.equal(rejected.state, 'accepted');
    if (rejected.state !== 'accepted') throw new Error('unexpected');
    content = moderate(content, { action: 'reject', requestId: rejected.accepted.requestId, hours: 24, reason: 'test' }, 49353940, [49353940]);
    await publishTrust();
    assert.equal((await decide({ ...rejected.accepted, trust, issuer: 'patternity-automated' })).state, 'denied');
    content = moderate(content, { action: 'suspend', suspension: { id: 'case-1', repositoryId: 5003, issuance: true, display: false,
      until: new Date(Date.now() + 86400_000).toISOString(), reason: 'complaint under review' } }, 49353940, [49353940]);
    // Race: decided before the suspension, delivered after it. The re-check before the first write stops it.
    await sim.commit(org, packageFiles('tooling', '2.1.0'), 9002);
    const raced = await resolveSubmission('https://github.com/acme/tooling');
    const racedScreen = await screen(sim.comment(bob, raced.command), config, 'intake-token');
    if (racedScreen.state !== 'accepted') throw new Error('unexpected');
    const racedOutcome = await decide({ ...racedScreen.accepted, trust, issuer: 'patternity-automated' });
    assert.equal(racedOutcome.state, 'issue');
    const racedEnvelope = await issueCertificate(racedOutcome as Extract<typeof racedOutcome, { state: 'issue' }>, issuer.sign, trust);
    await publishTrust();
    const blocked = await deliver({ request: racedScreen.accepted.request, envelope: racedEnvelope, payload: (racedOutcome as any).payload,
      fullName: 'acme/tooling', app: appCredentials, freshTrust: async () => trust, requestId: racedScreen.accepted.requestId });
    assert.equal(blocked.state, 'denied');
    assert.equal(org.pulls.length, 1, 'nothing written after the suspension');
    assert.equal((await discover()).length, 1, 'display of other scrolls is unaffected');
    content = moderate(content, { action: 'unsuspend', id: 'case-1', reason: 'resolved' }, 49353940, [49353940]);
    await publishTrust();
    assert.equal((await decide({ ...racedScreen.accepted, trust, issuer: 'patternity-automated' })).state, 'issue');
    await assert.rejects(consume(pinned), /revoked/, 'unsuspend never restores a revoked certificate');

    // 6. Cleanup removes answered commands; nothing else at Patternity changed.
    // Unanswered: the role-lost, throttled, moderator-rejected and race-stopped commands.
    assert.equal((await pending(config, 'intake-token')).length, 4, 'only unanswered commands inside the TTL are recoverable');
    await cleanup(config, 'intake-token', 41898282);
    assert.ok(sim.intake.every(item => item.user.type === 'Bot' || !item.body.startsWith('/certify') ||
      !sim.intake.some(reply => reply.body.includes(`request ${item.id}:`))));
    // Limits survive cleanup: the answered commands are gone, but their status replies still count.
    assert.ok(!sim.intake.some(item => item.user.type === 'User' && item.body.includes('alice/config-check') &&
      sim.intake.some(answer => answer.body.includes(`request ${item.id}:`))), 'answered commands were deleted');
    Object.assign(config, { perTargetPerHour: 3, perSenderPerHour: 5 });
    const afterCleanup = await screen(sim.comment(alice, submission.command), config, 'intake-token');
    assert.equal(afterCleanup.state, 'throttled', 'status replies keep the hourly limit after cleanup');
    if (afterCleanup.state !== 'throttled') throw new Error('unexpected');
    assert.ok(Date.parse(afterCleanup.retryAt) > Date.now() && Date.parse(afterCleanup.retryAt) <= Date.now() + 3600_000);
    await replyThrottled(config, 'intake-token', afterCleanup);
    assert.ok(sim.intake.some(item => item.body.startsWith(`EngiScrolls certification request ${afterCleanup.throttled.requestId}: throttled. `) &&
      item.body.includes('Post the same command again after')));
    assert.ok(!(await pending(config, 'intake-token')).some(event => String(event.comment.id) === afterCleanup.throttled.requestId),
      'a throttled reply answers the command, so recovery leaves it alone');
    resetSiteCache();
    assert.equal((await discover()).length, 1, 'still discoverable after cleanup in a new profile');
    const platformWrites = sim.calls.filter(call => !call.startsWith('GET') && /Patternity\/engiscrolls/.test(call));
    assert.ok(platformWrites.every(call => /issues\/(?:100\/comments|comments\/\d+)$/.test(call)), platformWrites.join('\n'));
    const forbidden = sim.calls.filter(call => /starred|\/issues\?creator|catalog\.json|\/user\/installations|\/app\/installations(?:\?|$)|\/issues\/(?:49|5[0-3])\b|49353940/.test(call));
    assert.deepEqual(forbidden, [], 'no central registry, stars, installation enumeration, historical Issues or maintainer');
  } finally {
    globalThis.fetch = nativeFetch;
    await rm(home, { recursive: true, force: true });
  }
});
