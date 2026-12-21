import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMessage, generateKey, readPrivateKey, sign, type PrivateKey } from 'openpgp';
import { git } from '../scripts/policy';
import { approval, verifyMain, type PublicationTrust } from '../scripts/publication';
import type { PackageEntry } from '../src/model';

const apiRepo = '/repos/Patternity/engiscrolls';
const maintainer = { id: 49353940, login: 'maintainer-fixture', type: 'User' };
const external = { id: 123, login: 'external-fixture', type: 'User' };
const workflowId = 99;
const validatedAt = '2026-01-31T00:00:00Z';
const approvedAt = '2026-01-31T12:00:00Z';
const mergedAt = '2026-02-01T00:00:00Z';

function entry(owner: typeof maintainer, slug: string): PackageEntry {
  return { schemaVersion: 2, id: `${owner.id}/${slug}`, owner: { githubId: owner.id, login: owner.login },
    source: { repository: `https://github.com/${owner.login}/${slug}`, repositoryId: 777, revision: 'c'.repeat(40), packageRoot: '.' } };
}

// Account keys are cached per process by the verifier, so every test signs
// with the same synthetic key.
const key = await generateKey({ type: 'ecc', curve: 'curve25519Legacy', userIDs: [{ name: 'Synthetic signer' }] });
const signingKey: PrivateKey = await readPrivateKey({ armoredKey: key.privateKey });

// A synthetic registry with real signed Git objects and a simulated GitHub API.
async function registry() {
  const responses = new Map<string, unknown>();
  for (const account of [maintainer, external]) {
    responses.set(`/user/${account.id}`, account);
    responses.set(`/users/${account.login}`, account);
    responses.set(`/users/${account.login}/gpg_keys`, [{ raw_key: key.publicKey }]);
  }
  responses.set(`${apiRepo}/actions/workflows/validate.yml`, { id: workflowId });
  let runs = 500;
  let pulls = 0;

  async function commit(tree: string, parents: string[], message: string) {
    const identity = 'Fixture <fixture@example.invalid> 1767225600 +0000';
    const header = `tree ${tree}\n${parents.map(parent => `parent ${parent}\n`).join('')}author ${identity}\ncommitter ${identity}\n`;
    const payload = `${header}\n${message}\n`;
    const signature = await sign({ message: await createMessage({ binary: Buffer.from(payload) }), detached: true, signingKeys: signingKey });
    const wire = header + 'gpgsig ' + signature.trimEnd().split('\n').join('\n ') + '\n\n' + message + '\n';
    const sha = execFileSync('git', ['hash-object', '-t', 'commit', '-w', '--stdin'], { input: wire, encoding: 'utf8' }).trim();
    responses.set(`${apiRepo}/git/commits/${sha}`, { sha, tree: { sha: tree }, verification: { verified: true, reason: 'valid', payload, signature } });
    return sha;
  }

  async function tree(files: Record<string, string>) {
    git('read-tree', '--empty');
    for (const [path, text] of Object.entries(files)) {
      await mkdir(join(process.cwd(), path, '..'), { recursive: true });
      await writeFile(path, text);
      git('add', '--', path);
    }
    return git('write-tree').trim();
  }

  // Records the GitHub evidence for a merged PR. Options remove or alter one piece.
  function merged(merge: string, base: string, head: string, author: typeof maintainer, options: {
    comment?: Partial<{ body: string; created_at: string; updated_at: string }>; reviews?: unknown[]; status?: boolean;
  } = {}) {
    const number = ++pulls;
    const run = ++runs;
    const pull = { number, user: author, base: { sha: base, ref: 'main', repo: { full_name: 'Patternity/engiscrolls' } },
      head: { sha: head }, merge_commit_sha: merge, merged_at: mergedAt, merged_by: maintainer };
    responses.set(`${apiRepo}/commits/${merge}/pulls`, [pull]);
    responses.set(`${apiRepo}/pulls/${number}`, pull);
    responses.set(`${apiRepo}/pulls/${number}/reviews`, options.reviews ?? []);
    responses.set(`${apiRepo}/issues/${number}/comments`, author.id === maintainer.id ? [{
      id: number, user: maintainer, body: `EngiScrolls maintainer self-approval: ${head}`,
      created_at: approvedAt, updated_at: approvedAt, ...options.comment,
    }] : []);
    responses.set(`${apiRepo}/commits/${head}/statuses`, options.status === false ? [] : [{
      context: 'engiscrolls/trusted-validation', state: 'success', creator: { login: 'github-actions[bot]' },
      target_url: `https://github.com/Patternity/engiscrolls/actions/runs/${run}`,
    }]);
    responses.set(`${apiRepo}/actions/runs/${run}`, { id: run, workflow_id: workflowId, head_sha: head,
      event: 'pull_request_target', conclusion: 'success', created_at: validatedAt, pull_requests: [{ number }] });
    return number;
  }

  return { responses, commit, tree, merged };
}

async function withRegistry(run: (fixture: Awaited<ReturnType<typeof registry>>) => Promise<void>) {
  const working = await mkdtemp(join(tmpdir(), 'engiscrolls-publication-'));
  const previous = process.cwd();
  const nativeFetch = globalThis.fetch;
  try {
    process.chdir(working);
    git('init', '-q', '-b', 'main');
    const fixture = await registry();
    globalThis.fetch = async input => {
      const url = new URL(String(input));
      assert.equal(url.origin, 'https://api.github.com');
      return fixture.responses.has(url.pathname) ? Response.json(fixture.responses.get(url.pathname)) : new Response(null, { status: 404 });
    };
    await run(fixture);
  } finally {
    globalThis.fetch = nativeFetch;
    process.chdir(previous);
    await rm(working, { recursive: true, force: true });
  }
}

test('history replay assigns evidence and epochs and rejects direct changes and octopus merges', async () => {
  await withRegistry(async ({ commit, tree, merged }) => {
    const own = entry(maintainer, 'demo');
    const baseTree = await tree({ 'README.md': 'Registry' });
    const bootstrap = await commit(baseTree, [], 'Bootstrap');
    const trust: PublicationTrust = { bootstrap, initialDirectCommits: new Set(), founder: maintainer.id, mergeSigner: maintainer.id };
    const headTree = await tree({ 'README.md': 'Registry', 'manifest/49353940/demo.json': JSON.stringify(own) });
    const head = await commit(headTree, [bootstrap], 'Register demo');
    const merge = await commit(headTree, [bootstrap, head], 'Merge pull request #1');
    merged(merge, bootstrap, head, maintainer);
    const infrastructure = await commit(await tree({ 'README.md': 'Registry v2', 'manifest/49353940/demo.json': JSON.stringify(own) }), [merge], 'Infrastructure');
    const infrastructureMerge = await commit(git('rev-parse', `${infrastructure}^{tree}`).trim(), [merge, infrastructure], 'Merge pull request #2');
    merged(infrastructureMerge, merge, infrastructure, maintainer);

    const result = await verifyMain(infrastructureMerge, trust);
    const proof = result.evidence.get('manifest/49353940/demo.json');
    assert.equal(proof?.kind, 'maintainer-self');
    assert.equal(proof?.epoch, 1);
    assert.equal(proof?.link, 'https://github.com/Patternity/engiscrolls/pull/1');
    assert.equal(result.firstDates.get(own.id), mergedAt);
    assert.deepEqual([...result.revisions.keys()], [own.id + '@' + own.source.revision]);

    const direct = await commit(headTree, [infrastructureMerge], 'Direct push');
    await assert.rejects(verifyMain(direct, trust), /Direct changes/);
    // A pinned bootstrap commit may change infrastructure but never the registry.
    await verifyMain(direct, { ...trust, initialDirectCommits: new Set([direct]) });
    const removal = await commit(await tree({ 'README.md': 'Registry v2' }), [infrastructureMerge], 'Direct removal');
    await assert.rejects(verifyMain(removal, { ...trust, initialDirectCommits: new Set([removal]) }), /Direct changes/);
    const octopus = await commit(headTree, [infrastructureMerge, head, infrastructure], 'Octopus');
    await assert.rejects(verifyMain(octopus, trust), /Octopus/);
    await assert.rejects(verifyMain(bootstrap, { ...trust, bootstrap: head }), /bootstrap/);
  });
});

test('each merge needs the exact reviewed head, an unchanged tree and trusted pre-merge evidence', async () => {
  await withRegistry(async ({ commit, tree, merged }) => {
    const baseTree = await tree({ 'README.md': 'Registry' });
    const base = await commit(baseTree, [], 'Base');
    const own = entry(maintainer, 'demo');
    const headTree = await tree({ 'README.md': 'Registry', 'manifest/49353940/demo.json': JSON.stringify(own) });
    const head = await commit(headTree, [base], 'Register demo');
    const path = ['manifest/49353940/demo.json'];

    const good = await commit(headTree, [base, head], 'Merge');
    merged(good, base, head, maintainer);
    assert.equal((await approval(good, base, head, path)).kind, 'maintainer-self');
    await assert.rejects(approval(good, base, head, [...path, 'manifest/49353940/other.json']), /outside the reviewed diff/);

    const altered = await commit(await tree({ 'README.md': 'Changed during merge', 'manifest/49353940/demo.json': JSON.stringify(own) }), [base, head], 'Merge');
    merged(altered, base, head, maintainer);
    await assert.rejects(approval(altered, base, head, path), /Merged tree differs/);

    const unvalidated = await commit(headTree, [base, head], 'Merge without status');
    merged(unvalidated, base, head, maintainer, { status: false });
    await assert.rejects(approval(unvalidated, base, head, path), /trusted validation status/);

    const edited = await commit(headTree, [base, head], 'Merge with edited approval');
    merged(edited, base, head, maintainer, { comment: { updated_at: mergedAt } });
    await assert.rejects(approval(edited, base, head, path), /self-approval/);

    const late = await commit(headTree, [base, head], 'Merge with late approval');
    merged(late, base, head, maintainer, { comment: { created_at: '2026-02-02T00:00:00Z', updated_at: '2026-02-02T00:00:00Z' } });
    await assert.rejects(approval(late, base, head, path), /self-approval/);

    const advanced = await commit(baseTree, [base], 'Unrelated main change');
    const stale = await commit(headTree, [advanced, head], 'Merge of an outdated head');
    merged(stale, advanced, head, maintainer);
    await assert.rejects(approval(stale, advanced, head, path), /contain the previous main revision/);
  });
});

test('an external contribution needs an independent maintainer approval of its exact head', async () => {
  await withRegistry(async ({ commit, tree, merged }) => {
    const base = await commit(await tree({ 'README.md': 'Registry' }), [], 'Base');
    const contributed = entry(external, 'contributed');
    const headTree = await tree({ 'README.md': 'Registry', 'manifest/123/contributed.json': JSON.stringify(contributed) });
    const head = await commit(headTree, [base], 'Register contributed');
    const path = ['manifest/123/contributed.json'];
    const review = { user: maintainer, state: 'APPROVED', commit_id: head, submitted_at: approvedAt };

    const approved = await commit(headTree, [base, head], 'Merge');
    merged(approved, base, head, external, { reviews: [review] });
    assert.equal((await approval(approved, base, head, path)).kind, 'independent');

    const outdated = await commit(headTree, [base, head], 'Merge with an outdated review');
    merged(outdated, base, head, external, { reviews: [{ ...review, commit_id: base }] });
    await assert.rejects(approval(outdated, base, head, path), /approval/);

    const unreviewed = await commit(headTree, [base, head], 'Merge without review');
    merged(unreviewed, base, head, external);
    await assert.rejects(approval(unreviewed, base, head, path), /approval/);
  });
});
