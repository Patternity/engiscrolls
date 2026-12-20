import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createMessage, generateKey, readPrivateKey, sign } from 'openpgp';
import { agentGrantsAt, checkAuthorship, eligibleAgentPublication } from '../scripts/agent-policy';
import { classifyApproval, verifyAgentPolicyJob, verifyTrustedRun } from '../scripts/approval';
import { resolveScroll, makeCatalog } from '../scripts/build-catalog';
import { contribution, git } from '../scripts/policy';
import { verifyCommit } from '../scripts/verify-signatures';
import { validatePackage } from '../scripts/validate-package';
import { PackageStore } from '../scripts/local-packages';
import { agentOnlyIndex, catalogForMode, publicationValidation } from '../src/agent-catalog';
import { schemaBase } from '../src/package-model';
import { site } from '../src/community-model';
import type { PackageEntry } from '../src/model';
import type { PackageManifest } from '../src/package-model';
import { registry } from '../src/model';
import { scroll } from './fixtures';

const owner = 850013;
const repositoryId = 850014;
const id = `${owner}/config-check`;
const source = 'https://github.com/synthetic-agent/ngscroll-ai-config-check';
const sourcePath = '/repositories/' + repositoryId;
const apiRepo = '/repos/Patternity/engiscrolls';
const actor = { id: owner, login: 'synthetic-agent', type: 'User' };
const maintainer = { id: 49353940, login: 'LexxXell', type: 'User' };
const canonicalRun = 850015;
const mergedAt = '2026-01-02T00:00:00Z';
const checkedAt = '2026-01-01T00:00:00Z';

const manifest = {
  $schema: schemaBase + 'manifest/2.1.0/schema.json', schemaVersion: '2.1.0',
  audience: 'agent-only', authorship: 'agent', id: 'config-check', title: 'Configuration Check',
  description: 'Validate a small structured configuration.', authors: ['Fixture agent'], license: 'MIT',
  type: 'Implementation', categories: ['Developer Tools'], version: '1.0.0',
  entrypoints: { readme: 'README.md', scroll: 'SCROLL.md', skill: 'SKILL.md', agents: 'AGENTS.md' },
  requirements: 'requirements.json',
} satisfies PackageManifest;

function files(release: string, change: Partial<PackageManifest> = {}) {
  return new Map(Object.entries({
    'scroll.json': JSON.stringify({ ...manifest, version: release, ...change }),
    'requirements.json': JSON.stringify({ $schema: schemaBase + 'requirements/1.0.0/schema.json',
      schemaVersion: '1.0.0', operatingSystems: ['any'], architectures: ['any'],
      agentCapabilities: ['Read files'], tools: [], network: 'none' }),
    'SKILL.md': '---\nname: config-check\ndescription: Check a configuration file.\n---\n\nRead [methodology](SCROLL.md).',
    'AGENTS.md': '# Scope\n\nRead only the supplied configuration. Report validation errors.',
    'README.md': '# Configuration Check\n\nCheck that `enabled` is a boolean.',
    'SCROLL.md': `# Configuration Check\n\nInspect the supplied JSON. Check that enabled is a boolean.\n\nRelease ${release}.\n`,
    'LICENSE': 'MIT synthetic test material',
    'example.json': '{"enabled":true}\n',
  }).map(([path, text]) => [path, Buffer.from(text)]));
}

test('the 2.1 schema and reserved names distinguish audience and authorship', () => {
  assert.equal(validatePackage(files('1.0.0')).manifest.audience, 'agent-only');
  for (const change of [{ audience: undefined }, { authorship: undefined }, { authorship: 'fake' }]) {
    assert.throws(() => validatePackage(files('1.0.0', change as Partial<PackageManifest>)), /manifest/);
  }
  assert.throws(() => validatePackage(files('1.0.0', { schemaVersion: '2.0.0' })), /manifest/);
  checkAuthorship(source, manifest);
  assert.throws(() => checkAuthorship(source, { authorship: 'human', audience: 'general' }), /authorship/);
  assert.throws(() => checkAuthorship(source, { authorship: 'collaborative', audience: 'agent-only' }), /authorship/);
  assert.throws(() => checkAuthorship('synthetic-agent/ngscroll-ai-collab-', {}), /reserved/);
  checkAuthorship('synthetic-agent/ngscroll-ai-collab-config-check', { authorship: 'collaborative', audience: 'general' });
  assert.throws(() => checkAuthorship('synthetic-agent/config-check', { authorship: 'human', audience: 'agent-only' }), /Agent Only/);
});

test('isolated signed agent registration, trusted decision, acquisition and retained upgrade', async () => {
  const working = await mkdtemp(join(tmpdir(), 'engiscrolls-agent-policy-'));
  const previous = process.cwd();
  const nativeFetch = globalThis.fetch;
  try {
    process.chdir(working);
    git('init', '-q', '-b', 'main');
    const signing = await generateKey({ type: 'ecc', curve: 'curve25519Legacy',
      userIDs: [{ name: 'Synthetic testing identity', email: 'fixture@example.invalid' }] });
    const signingKey = await readPrivateKey({ armoredKey: signing.privateKey });
    const responses = new Map<string, unknown>([
      [sourcePath, { id: repositoryId, full_name: source.slice(19), private: false, owner: actor }],
      [`/user/${owner}`, actor], [`/users/${actor.login}`, actor],
      [`/users/${actor.login}/gpg_keys`, [{ raw_key: signing.publicKey }]],
      [apiRepo + '/actions/workflows/validate.yml', { id: 99 }],
    ]);
    globalThis.fetch = async input => {
      const url = new URL(String(input));
      assert.equal(url.origin, 'https://api.github.com');
      return responses.has(url.pathname) ? Response.json(responses.get(url.pathname)) : new Response(null, { status: 404 });
    };

    const grantFile = 'scripts/trust/agent-publishers.json';
    const grant = { id, ownerId: owner, repositoryId, contributorId: owner, authorship: 'agent' as const };
    await mkdir('scripts/trust', { recursive: true });
    await writeFile(grantFile, JSON.stringify([grant]));
    await mkdir('manifest/' + owner, { recursive: true });
    const registration = `manifest/${id}.json`;

    async function signed(tree: string, parent: string | undefined, message: string, endpoint: string) {
      const identity = 'Fixture <fixture@example.invalid> 1767225600 +0000';
      const header = `tree ${tree}\n${parent ? 'parent ' + parent + '\n' : ''}author ${identity}\ncommitter ${identity}\n`;
      const payload = `${header}\n${message}\n`;
      const signature = await sign({ message: await createMessage({ binary: Buffer.from(payload) }), detached: true, signingKeys: signingKey });
      const wire = header + 'gpgsig ' + signature.trimEnd().split('\n').join('\n ') + '\n\n' + message + '\n';
      const sha = execFileSync('git', ['hash-object', '-t', 'commit', '-w', '--stdin'], { input: wire, encoding: 'utf8' }).trim();
      responses.set(`${endpoint}/git/commits/${sha}`, { sha, tree: { sha: tree }, verification: {
        verified: true, reason: 'valid', payload, signature,
      } });
      assert.match(git('cat-file', 'commit', sha), /gpgsig -----BEGIN PGP SIGNATURE-----/);
      return sha;
    }

    async function sourceCommit(release: string, parent?: string) {
      const items = [];
      for (const [path, bytes] of files(release)) {
        const sha = execFileSync('git', ['hash-object', '-w', '--stdin'], { input: bytes, encoding: 'utf8' }).trim();
        items.push({ path, sha, mode: '100644', type: 'blob', size: bytes.length });
        responses.set(`${sourcePath}/git/blobs/${sha}`, { sha, size: bytes.length, content: bytes.toString('base64'), encoding: 'base64' });
      }
      const tree = execFileSync('git', ['mktree'], {
        input: items.map(item => `${item.mode} blob ${item.sha}\t${item.path}\n`).join(''), encoding: 'utf8',
      }).trim();
      responses.set(`${sourcePath}/git/trees/${tree}`, { sha: tree, truncated: false, tree: items });
      return signed(tree, parent, 'Fixture release ' + release, sourcePath);
    }

    git('add', grantFile);
    let base = await signed(git('write-tree').trim(), undefined, 'Trusted fixture base', apiRepo);
    async function register(release: string, number: number, prev?: string) {
      const revision = await sourceCommit(release, prev);
      const entry: PackageEntry = { schemaVersion: 2, id, owner: { githubId: owner, login: actor.login },
        source: { repository: source, repositoryId, revision, packageRoot: '.' } };
      await writeFile(registration, JSON.stringify(entry));
      git('add', registration);
      const head = await signed(git('write-tree').trim(), base, 'Add immutable registry revision', apiRepo);
      const diff = contribution(base, head, owner);
      assert.throws(() => contribution(base, head, owner + 1), /authorization/);
      assert.deepEqual(diff.entries, [entry]);
      for (const commit of diff.commits) await verifyCommit(apiRepo, commit, owner);
      const candidate = await resolveScroll(entry, owner, true);
      const grants = agentGrantsAt(base);
      assert.equal(eligibleAgentPublication(candidate, owner, grants), true);
      assert.equal(eligibleAgentPublication(candidate, owner, []), false);
      assert.equal(eligibleAgentPublication(candidate, owner + 1, grants), false);
      assert.equal(eligibleAgentPublication({ ...candidate, screeningFlags: ['manual-review'] }, owner, grants), false);
      assert.equal(eligibleAgentPublication({ ...candidate, metadata: { ...candidate.metadata, audience: 'general' } }, owner, grants), false);
      assert.equal(eligibleAgentPublication({ ...candidate, metadata: { ...candidate.metadata, authorship: 'collaborative' } }, owner, grants), false);
      assert.equal(eligibleAgentPublication({ ...candidate, signerAccount: owner + 1 }, owner, grants), false);

      responses.set(`${apiRepo}/commits/${head}/statuses`, [{ context: 'engiscrolls/trusted-validation', state: 'success',
        target_url: `${registry}/actions/runs/${canonicalRun}`, creator: { login: 'github-actions[bot]' } }]);
      responses.set(`${apiRepo}/actions/runs/${canonicalRun}`, { id: canonicalRun, workflow_id: 99, head_sha: head,
        event: 'pull_request_target', conclusion: 'success', created_at: checkedAt, pull_requests: [{ number }] });
      responses.set(`${apiRepo}/actions/runs/${canonicalRun}/jobs`, { jobs: [
        { name: `Agent policy PR ${number}`, conclusion: 'success', completed_at: checkedAt },
      ] });
      const run = await verifyTrustedRun(number, head, mergedAt);
      assert.equal(await verifyAgentPolicyJob(run, number + 1, mergedAt), false);
      const policy = await verifyAgentPolicyJob(run, number, mergedAt);
      assert.throws(() => classifyApproval(owner, owner, head, mergedAt, [], [], undefined, policy), /approval/);
      assert.throws(() => classifyApproval(owner, maintainer.id, head, mergedAt, [
        { user: maintainer, state: 'CHANGES_REQUESTED', commit_id: head, submitted_at: checkedAt },
      ], [], undefined, policy), /approval/);
      const approvalType = classifyApproval(owner, maintainer.id, head, mergedAt, [], [], undefined, policy);
      assert.equal(approvalType, 'agent-policy');
      assert.deepEqual(publicationValidation(approvalType), { automated: true, humanReviewed: false, independentlyVerified: false });
      base = head;
      return { ...candidate, approvalType, validation: publicationValidation(approvalType), epoch: number };
    }

    const first = await register('1.0.0', 1);
    const second = await register('1.0.1', 2, first.entry.source.revision);
    const catalog = await makeCatalog([second.entry, scroll.entry], async entry => entry.id === id ? second : scroll);
    assert.deepEqual(catalogForMode(catalog, 'human').scrolls, [scroll]);
    assert.deepEqual(catalogForMode(catalog, 'agent', true).scrolls, [second]);
    const index = agentOnlyIndex(catalog, [first]);
    assert.equal(index.scrolls[0].revision, second.entry.source.revision);
    assert.equal(index.history[0].revision, first.entry.source.revision);
    const published = join(working, 'public');
    await writeFile(join(published, 'agent-only.json'), JSON.stringify(index));
    const store = new PackageStore(join(working, 'consumer'), async url => readFile(join(published, url.slice(site.length))));
    for (const record of [...index.scrolls, ...index.history]) {
      const target = await store.target(record.resolution, record.id, record.revision);
      assert.match(await readFile(join(target.directory, 'SCROLL.md'), 'utf8'), new RegExp(record.release.replaceAll('.', '\\.')));
    }
    const exportPath = process.env.ENGISCROLLS_ACCEPTANCE_ARTIFACTS;
    if (exportPath) {
      assert.equal((await readdir(exportPath)).length, 0, 'Use an empty fixture export directory');
      await cp(published, exportPath, { recursive: true });
    }
  } finally {
    globalThis.fetch = nativeFetch;
    process.chdir(previous);
    await rm(working, { recursive: true, force: true });
  }
});
