/**
 * Request and time budgets of the 3.1 consumer and browser paths, measured on
 * the GitHub simulator. Run: npx tsx tests/v31/measure.ts
 */
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMessage, generateKey, readPrivateKey, sign } from 'openpgp';
import { GitHubSim } from './github-sim';
import { schemaBase } from '../../src/package-model';
import { canonical, certificateFile, delegationDomain, sha256, toBase64, trustAuthority, trustBytes, trustEnvelope, type TrustSnapshot2 } from '../../src/v31/core';
import { copyForAgent, resetSiteCache, searchPage, site31, verifyAll, type Card } from '../../src/v31/site';
import { decide } from '../../scripts/v31/decide';
import { issueCertificate } from '../../scripts/v31/deliver';
import { consume } from '../../scripts/v31/consume';

const key = async (name: string) => {
  const pair = await generateKey({ type: 'ecc', curve: 'ed25519Legacy', userIDs: [{ name }] });
  const k = await readPrivateKey({ armoredKey: pair.privateKey });
  return { ...pair, fingerprint: k.getFingerprint().toUpperCase(),
    sign: async (bytes: Uint8Array) => sign({ message: await createMessage({ binary: bytes }), signingKeys: k, detached: true }) as Promise<string> };
};
const files = (name: string, count: number) => {
  const base: Record<string, string> = {
    'scroll.json': JSON.stringify({ $schema: schemaBase + 'manifest/2.1.0/schema.json', schemaVersion: '2.1.0', id: name, version: '1.0.0', title: `${name} scroll`,
      description: 'Measure a package.', authors: ['Fixture'], license: 'MIT', type: 'Implementation', categories: ['Developer Tools'], audience: 'general', authorship: 'human',
      entrypoints: { readme: 'README.md', scroll: 'SCROLL.md', skill: 'SKILL.md', agents: 'AGENTS.md' }, requirements: 'requirements.json' }),
    'requirements.json': JSON.stringify({ $schema: schemaBase + 'requirements/1.0.0/schema.json', schemaVersion: '1.0.0', operatingSystems: ['any'], architectures: ['any'],
      agentCapabilities: ['Read files'], tools: [], network: 'none' }),
    'README.md': `# ${name}\n`, 'SCROLL.md': '# Method\n', 'AGENTS.md': '# Scope\n', LICENSE: 'MIT', 'SKILL.md': `---\nname: ${name}\ndescription: Measure.\n---\n\nFollow SCROLL.md.\n`,
  };
  for (let index = Object.keys(base).length; index < count; index++) base[`references/note-${index}.md`] = `# Note ${index}\n\n${'Reference text. '.repeat(200)}\n`;
  return base;
};

const sim = new GitHubSim();
globalThis.fetch = sim.fetch as typeof fetch;
const [root, snapshotKey, issuer, author] = await Promise.all([key('root'), key('snapshot'), key('issuer'), key('author')]);
const start = Date.now() - 60_000;
const content = { version: 2 as const, keys: [{ issuer: 'patternity-automated', fingerprint: issuer.fingerprint, publicKey: issuer.publicKey, validFrom: new Date(start).toISOString(),
  validUntil: new Date(start + 86400_000 * 30).toISOString(), levels: ['automated-validation'], formats: [2] }], revokedCertificates: [], revokedRevisions: [], suspensions: [], rejections: [] };
const delegation = { version: 1, generatedAt: new Date(start).toISOString(), expiresAt: new Date(start + 86400_000 * 300).toISOString(), authority: await trustAuthority(content),
  keys: [{ fingerprint: snapshotKey.fingerprint, publicKey: snapshotKey.publicKey }] };
const delegationBytes = new TextEncoder().encode(delegationDomain + canonical(delegation) + '\n');
const trust = { ...content, sequence: 1, generatedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 86400_000 * 6).toISOString() } as TrustSnapshot2;
const snapshotUrl = 'https://raw.githubusercontent.com/patternity-certifier/engiscrolls-trust/main/v31-snapshot.json';
sim.files.set(new URL(snapshotUrl).pathname, trustEnvelope(trust, await snapshotKey.sign(trustBytes(trust)),
  JSON.stringify({ message: toBase64(delegationBytes), signature: await root.sign(delegationBytes) }) + '\n'));
const rootPin = { fingerprint: root.fingerprint, publicKey: root.publicKey, minimumSequence: 1, snapshotUrl };
site31.root = rootPin;
sim.appPublicKey = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } }).publicKey;
const alice = sim.user(9001, 'alice', 'User', [author.publicKey], author.privateKey);

const hosts = (from: number) => {
  const counts: Record<string, number> = {};
  for (const call of sim.calls.slice(from)) { const host = call.replace(/^[A-Z]+ /, '').replace(/^https:\/\//, '').split(/[./]/)[0]; counts[host] = (counts[host] ?? 0) + 1; }
  return counts;
};
const rows: Record<string, unknown>[] = [];
const home = await mkdtemp(join(tmpdir(), 'engiscrolls-measure-'));
try {
  for (const [index, count] of [8, 37, 44].entries()) {
    const repo = sim.repo(7000 + index, 9001, `measure-${count}`, { stars: 50 - index, installation: { id: 90, appId: 4242 } });
    const a = await sim.commit(repo, files(`measure-${count}`, count), 9001);
    const outcome = await decide({ request: { fullName: `alice/measure-${count}`, revision: a, packageRoot: '.', repositoryId: repo.id, ownerId: 9001 }, requestId: String(index + 1),
      requester: { id: alice.id, login: alice.login }, trust, issuer: 'patternity-automated' });
    if (outcome.state !== 'issue') throw new Error(JSON.stringify(outcome));
    const envelope = await issueCertificate(outcome, issuer.sign, trust);
    const b = await sim.commit(repo, { ...Object.fromEntries(sim.commits.get(a)!.files), [certificateFile]: envelope });
    const pinned = { repositoryId: repo.id, packageRoot: '.', certificateCommit: b, certificateSha256: await sha256(new TextEncoder().encode(envelope)), home, root: rootPin };
    for (const phase of ['cold', 'warm', 'offline'] as const) {
      const from = sim.calls.length;
      const started = performance.now();
      const result = await consume({ ...pinned, offline: phase === 'offline' });
      rows.push({ files: count, phase, ...hosts(from), archiveBytes: result.archiveBytes ?? 0, reused: result.reused, ms: Math.round(performance.now() - started) });
    }
  }
  // Browser: one Search page of 24 candidates, 3 certified and 21 topic-only noise repositories.
  for (let index = 0; index < 21; index++) sim.repo(8000 + index, 9001, `noise-${index}`, { stars: 1 });
  resetSiteCache();
  let from = sim.calls.length;
  let started = performance.now();
  const page = await searchPage('', 1);
  const verified = (await verifyAll(page.items, trust)).filter((item): item is Card => 'verified' in item);
  rows.push({ browser: 'first page', candidates: page.items.length, verified: verified.length, ...hosts(from), ms: Math.round(performance.now() - started) });
  from = sim.calls.length; started = performance.now();
  await copyForAgent(verified[0]);
  rows.push({ browser: 'Copy for Agent', ...hosts(from), ms: Math.round(performance.now() - started) });
  console.table(rows);
} finally {
  await rm(home, { recursive: true, force: true });
}
