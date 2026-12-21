import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import Ajv2020 from 'ajv/dist/2020';
import legacyManifest from '../schemas/manifest/1.0.0/schema.json';
import legacyRegistry from '../schemas/registry/1/schema.json';
import executionSchema from '../schemas/execution/1.0.0/schema.json';
import { createHash } from 'node:crypto';
import { archivePackage } from '../scripts/distribute';
import { classifyApproval, pr13Attestation, pr13Recovery, type Comment, type MergedContribution } from '../scripts/approval';
import { canSelfPublish, parseEntry } from '../scripts/policy';
import { limits, readLocalPackage, readPackage, sha256, validatePackage, verifySvg } from '../scripts/validate-package';
import { localReference, schemaBase } from '../src/package-model';
import { blobId } from '../scripts/github';
import { entry, metadata, revision } from './fixtures';

const manifest = { $schema: schemaBase + 'manifest/2.0.0/schema.json', schemaVersion: '2.0.0',
  id: 'demo', title: 'Demonstration', version: '1.0.0', description: 'Validate test configuration',
  authors: ['Fixture Author'], license: 'MIT', type: 'Implementation', categories: ['Developer Tools'],
  entrypoints: { readme: 'README.md', scroll: 'SCROLL.md', skill: 'SKILL.md', agents: 'AGENTS.md' },
  requirements: 'requirements.json' };
const requirements = { $schema: schemaBase + 'requirements/1.0.0/schema.json', schemaVersion: '1.0.0',
  operatingSystems: ['any'], architectures: ['any'], agentCapabilities: ['Read files'], tools: [], network: 'none' };
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2"><path d="M0 0L2 2"/></svg>';
function fixture(extra: Record<string, string | Buffer> = {}) {
  const values = { 'scroll.json': JSON.stringify(manifest), 'requirements.json': JSON.stringify(requirements),
    'README.md': '# Demo\n\nUse the skill.\n', 'SKILL.md': '---\nname: demo\ndescription: Check test config.\n---\n\nRead [method](SCROLL.md).\n',
    'AGENTS.md': '# Scope\nUse authorized paths.', 'SCROLL.md': '# Method\nInspect sample files.',
    LICENSE: 'MIT text fixture', ...extra };
  return new Map(Object.entries(values).map(([path, value]) => [path, Buffer.from(value)]));
}
test('exact manifest version and strict package and registry schemas', () => {
  assert.equal(validatePackage(fixture(), 'demo').manifest.schemaVersion, '2.0.0');
  assert.throws(() => validatePackage(fixture(), 'different'), /identifier/);
  for (const change of [{ schemaVersion: '3.0.0' }, { $schema: 'https://other.invalid/schema' },
    { extra: 'unexpected' }, { entrypoints: {} }, { cover: '../cover.svg' }, { title: '' }]) {
    assert.throws(() => validatePackage(fixture({ 'scroll.json': JSON.stringify({ ...manifest, ...change }) })), /manifest/);
  }
  const registry = { ...entry, schemaVersion: 2, source: { repository: entry.source.repository,
    revision, repositoryId: entry.source.repositoryId, packageRoot: 'packages/demo' } };
  assert.deepEqual(parseEntry('manifest/123/demo.json', JSON.stringify(registry)), registry);
  for (const packageRoot of ['a/../demo', '/demo', 'a//b', 'CON']) {
    assert.throws(() => parseEntry('manifest/123/demo.json', JSON.stringify({ ...registry, source: { ...registry.source, packageRoot } })));
  }
});

test('mandatory files, Agent Skills, resource links and native package locks', () => {
  for (const name of fixture().keys()) {
    const files = fixture();
    files.delete(name);
    assert.throws(() => validatePackage(files), /mandatory/);
  }
  assert.throws(() => validatePackage(fixture({ 'SKILL.md': '---\nname: other\ndescription: A task\n---\nSteps.' })), /Skill name/);
  assert.throws(() => validatePackage(fixture({ 'README.md': '# Demo\n[missing](other.md)' })), /resource/);
  assert.throws(() => validatePackage(fixture({ 'README.md': '# Demo\n[bad](../README.md)' })), /resource/);
  assert.throws(() => validatePackage(fixture({ 'README.md': '# Demo\n![bad](https://example.invalid/a.svg)' })), /resource/);
  assert.throws(() => validatePackage(fixture({ 'package.json': '{"dependencies":{"demo":"1.0.0"}}' })), /lockfile/);
  const pkg = validatePackage(fixture({ 'src/main.py': 'print("ok")\n', 'assets/cover.svg': svg,
    'README.md': '# Demo\n![cover](assets/cover.svg)\n\n[code](src/main.py)' }));
  assert.equal(pkg.inventory.length, 9);
  assert.equal(localReference('../src/main.py', 'references/example.md'), 'src/main.py');
  assert.equal(localReference('%2e%2e/example.md', 'README.md'), undefined);
});

test('source-only file limits, invalid encoding, encoded data and unsafe SVG', () => {
  for (const extra of [{ 'bad.txt': Buffer.from([255, 254]) }, { 'bad.txt': Buffer.from([0]) }, { 'bad.txt': 'A'.repeat(540) },
    { 'bad.zip': 'text' }, { 'a/../outside': 'text' }, { 'file.txt': 'text', 'File.txt': 'text' },
    { 'big.txt': ' '.repeat(limits.file + 1) },
    Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`oversize-${i}.txt`, ' '.repeat(limits.file)])),
    Object.fromEntries(Array.from({ length: limits.count }, (_, i) => [`count-${i}.txt`, 'x']))]) {
    assert.throws(() => validatePackage(fixture(extra)));
  }
  verifySvg(svg);
  for (const active of ['<script/>', '<foreignObject/>', '<image href="https://example.invalid/a"/>',
    '<path onload="hello"/>', '<path fill="url(example)"/>', '<style/>']) {
    assert.throws(() => verifySvg(svg.replace('</svg>', active + '</svg>')));
  }
  assert.throws(() => verifySvg('<!DOCTYPE svg []>' + svg));
});

test('local source validation rejects symlinks and remote rejects gitlinks', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'engiscrolls-package-'));
  try {
    await mkdir(join(dir, 'src'));
    await writeFile(join(dir, 'src/demo.js'), 'export const ok = true;');
    await symlink('src/demo.js', join(dir, 'link.js'));
    await assert.rejects(readLocalPackage(dir), /Invalid local package file/);
  } finally { await rm(dir, { recursive: true, force: true }); }

  const outside = Buffer.from('outside');
  const inside = Buffer.from('inside');
  const makeTree = (items: { sha: string; mode: string; path: string; type: string; size?: number }[]) => {
    const bytes = Buffer.concat(items.flatMap(item => [Buffer.from(item.mode.replace(/^0/, '') + ' ' + item.path + '\0'), Buffer.from(item.sha, 'hex')]));
    return { sha: createHash('sha1').update(`tree ${bytes.length}\0`).update(bytes).digest('hex'), tree: items, truncated: false };
  };
  const clean = makeTree([{ path: 'README.md', type: 'blob', mode: '100644', sha: blobId(inside), size: inside.length }]);
  const dirty = makeTree([{ path: 'mod', type: 'commit', mode: '160000', sha: revision }]);
  const badLink = makeTree([{ path: 'link', type: 'blob', mode: '120000', sha: blobId(inside), size: inside.length }]);
  const root = makeTree([{ path: 'OUTSIDE.md', type: 'blob', mode: '100644', sha: blobId(outside), size: outside.length },
    { path: 'danger', type: 'tree', mode: '040000', sha: dirty.sha },
    { path: 'demo', type: 'tree', mode: '040000', sha: clean.sha },
    { path: 'link', type: 'tree', mode: '040000', sha: badLink.sha }]);
  const fetcher = globalThis.fetch;
  globalThis.fetch = async input => {
    const id = String(input).split('/').at(-1);
    const object = [root, clean, dirty, badLink].find(tree => tree.sha === id) ??
      (id === blobId(inside) ? { sha: id, size: inside.length, encoding: 'base64', content: inside.toString('base64') } : undefined);
    return object ? Response.json(object) : new Response(null, { status: 404 });
  };
  try {
    assert.deepEqual(await readPackage('/repositories/456', root.sha, 'demo'), new Map([['README.md', inside]]));
    await assert.rejects(readPackage('/repositories/456', root.sha, 'danger'), /regular file/);
    await assert.rejects(readPackage('/repositories/456', root.sha, 'link'), /regular file/);
    await assert.rejects(readPackage('/repositories/456', root.sha, '../demo'), /root/);
    await assert.rejects(readPackage('/repositories/456', revision, '.'), /404/);
  } finally { globalThis.fetch = fetcher; }
});

test('distribution exact bytes, file order, inventory and archive hash are deterministic', () => {
  const original = fixture({ 'src/demo.js': 'export const example = 1;\r\n' });
  const result = validatePackage(original);
  const reordered = validatePackage(new Map([...original].reverse()));
  assert.deepEqual(result.inventory, reordered.inventory);
  const archive = archivePackage(result);
  assert.equal(sha256(archive), sha256(archivePackage(reordered)));
  const extracted = unzipSync(archive);
  assert.equal(Object.keys(extracted).length, original.size);
  for (const item of result.inventory) {
    assert.deepEqual(Buffer.from(extracted[item.path]), original.get(item.path));
    assert.equal(sha256(extracted[item.path]), item.sha256);
  }
});

test('role-specific approval is exact-head, prior to merge and attributable', () => {
  const maintainer = { id: 49353940, login: 'maintainer', type: 'User' };
  const outsider = { id: 123, login: 'external', type: 'User' };
  const dates = { created_at: '2026-01-01', updated_at: '2026-01-01' };
  const merge = '2026-01-03';
  const self = { id: 1, user: maintainer, body: `EngiScrolls maintainer self-approval: ${revision}`, ...dates };
  const review = { user: maintainer, state: 'APPROVED', commit_id: revision, submitted_at: '2026-01-02' };
  assert.equal(classifyApproval(123, maintainer.id, revision, merge, [review], []), 'independent');
  assert.equal(classifyApproval(maintainer.id, maintainer.id, revision, merge, [], [self]), 'maintainer-self');
  assert.throws(() => classifyApproval(123, maintainer.id, revision, merge, [], [self]));
  assert.throws(() => classifyApproval(123, 123, revision, merge, [], [{ ...self, user: outsider }]));
  assert.throws(() => classifyApproval(maintainer.id, maintainer.id, 'b'.repeat(40), merge, [], [self]));
  assert.throws(() => classifyApproval(maintainer.id, maintainer.id, revision, merge, [], [{ ...self, updated_at: merge }]));
  assert.throws(() => classifyApproval(123, maintainer.id, revision, merge,
    [review, { ...review, state: 'CHANGES_REQUESTED', submitted_at: merge }], []));
});

test('frozen legacy contracts, requirements and optional execution have valid and invalid examples', () => {
  const ajv = new Ajv2020();
  const validLegacy = ajv.compile(legacyManifest);
  const registryV1 = ajv.compile(legacyRegistry);
  const execution = ajv.compile(executionSchema);
  assert(validLegacy(metadata));
  assert(!validLegacy({ ...metadata, specVersion: '2.0.0' }));
  assert(registryV1(entry));
  assert(!registryV1({ ...entry, schemaVersion: 2 }));
  const record = { $schema: schemaBase + 'execution/1.0.0/schema.json', schemaVersion: '1.0.0',
    scrollId: 'demo', scrollVersion: '1.0.0', revision, packageSha256: 'a'.repeat(64),
    status: 'in-progress', remaining: ['Verify the output'], updatedAt: '2026-01-02T03:04:05Z' };
  assert(execution(record));
  assert(!execution({ ...record, revision: 'main' }));
  assert(!execution({ ...record, evidence: ['../outside'], secret: 'example' }));
  assert.throws(() => validatePackage(fixture({
    'requirements.json': JSON.stringify({ ...requirements, schemaVersion: '2.0.0' }),
  })), /requirements/i);
  assert.throws(() => validatePackage(fixture({
    'requirements.json': JSON.stringify({ ...requirements, tools: [{ name: 'Git', necessity: 'conditional' }] }),
  })), /explicit condition/);
  assert.throws(() => validatePackage(fixture({
    'requirements.json': JSON.stringify({ ...requirements, network: 'required' }),
  })), /network scope/);
});

test('maintainers can publish only personal or first-party namespaces with self-approval', () => {
  const personal = 'manifest/49353940/personal-scroll.json';
  const firstParty = 'manifest/249921293/first-party.json';
  const unrelated = 'manifest/123/unrelated.json';
  assert(canSelfPublish(49353940, []));
  assert(canSelfPublish(49353940, [personal, firstParty]));
  assert(!canSelfPublish(49353940, [unrelated]));
  assert(!canSelfPublish(49353940, [personal, unrelated]));
  assert(!canSelfPublish(49353940, [personal + '/extra']));
  assert(!canSelfPublish(123, [unrelated]));
});

test('PR 13 requires the exact unedited post-merge recovery attestation', () => {
  const recovery = pr13Recovery;
  const maintainer = { id: recovery.maintainer, login: 'LexxXell', type: 'User' };
  const packageEntry = { schemaVersion: 2 as const, id: recovery.registryId,
    owner: { githubId: maintainer.id, login: maintainer.login },
    source: { repository: 'https://github.com/LexxXell/linecore-led-games-scroll',
      repositoryId: recovery.repositoryId, revision: recovery.source, packageRoot: '.' } };
  const contribution: MergedContribution = { number: 13, base: recovery.base, merge: recovery.merge,
    paths: [recovery.path], entries: [packageEntry] };
  const comment: Comment = { id: recovery.comment, user: maintainer, body: pr13Attestation,
    created_at: recovery.approvedAt, updated_at: recovery.approvedAt };
  const approve = (candidate: MergedContribution, comments: Comment[], head: string = recovery.head,
    merger: number = maintainer.id) =>
    classifyApproval(maintainer.id, merger, head, recovery.mergedAt, [], comments, candidate);

  assert.equal(approve(contribution, [comment]), 'maintainer-self');
  assert.throws(() => approve(contribution, []), /approval/);
  assert.throws(() => approve(contribution, [comment], 'b'.repeat(40)), /approval/);
  assert.throws(() => approve(contribution, [comment], recovery.head, 123), /approval/);
  for (const other of [
    { ...contribution, number: 14 },
    { ...contribution, base: 'c'.repeat(40) },
    { ...contribution, merge: 'd'.repeat(40) },
    { ...contribution, paths: [recovery.path, 'manifest/49353940/another.json'] },
    { ...contribution, entries: [{ ...packageEntry, source: { ...packageEntry.source, revision } }] },
  ]) assert.throws(() => approve(other, [comment]), /approval/);
  for (const invalid of [
    { ...comment, id: comment.id + 1 },
    { ...comment, body: 'EngiScrolls maintainer self-approval: ' + recovery.head },
    { ...comment, user: { ...maintainer, id: 123 } },
    { ...comment, updated_at: '2026-12-14T19:21:00Z' },
  ]) assert.throws(() => approve(contribution, [invalid]), /approval/);
});

test('the public schema index lists every published schema version', async () => {
  const { readdir, readFile } = await import('node:fs/promises');
  const index: Record<string, (string | number)[]> = JSON.parse(await readFile('schemas/index.json', 'utf8'));
  const families = (await readdir('schemas', { withFileTypes: true })).filter(item => item.isDirectory()).map(item => item.name).sort();
  assert.deepEqual(Object.keys(index).sort(), families);
  for (const family of families) {
    assert.deepEqual(index[family].map(String).sort(), (await readdir(join('schemas', family))).sort(), family);
  }
});

test('the submission assistant ignores hidden legacy paths for packages and rejects unsafe roots offline', async () => {
  const { makeEntry } = await import('../src/submit');
  const input = { repository: 'https://github.com/example/demo', revision, packageRoot: '.', slug: 'demo',
    metadataPath: 'edited.txt', contentPath: 'edited.txt' };
  const realFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    return Response.json({ id: 456, full_name: 'example/demo', private: false, owner: { id: 123, login: 'example' } });
  };
  try {
    const result = await makeEntry(input);
    assert.equal(result.schemaVersion, 2);
    assert.equal(result.id, '123/demo');
    await assert.rejects(makeEntry({ ...input, packageRoot: '' }), /JSON metadata path/);
    await assert.rejects(makeEntry({ ...input, packageRoot: '../outside' }), /package root/);
    assert.equal(requests, 1);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('every moderation path has one distinct public label', async () => {
  const { approvalLabel } = await import('../src/agent-catalog');
  const labels = (['independent', 'maintainer-self', 'agent-policy'] as const).map(kind => approvalLabel(kind));
  assert.deepEqual(labels, ['Independent maintainer approval', 'Maintainer self-approval', 'Automated Validation']);
  assert.equal(approvalLabel(undefined), 'Unclassified moderation');
});
