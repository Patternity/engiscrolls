import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import Ajv2020 from 'ajv/dist/2020';
import executionSchema from '../schemas/execution/1.0.0/schema.json';
import { createHash } from 'node:crypto';
import { limits, readLocalPackage, readPackage, sha256, validatePackage, verifySvg } from '../scripts/validate-package';
import { localReference, schemaBase } from '../src/package-model';
import { blobId } from '../scripts/github';
import { revision } from './fixtures';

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
test('exact manifest version and strict package schemas', () => {
  assert.equal(validatePackage(fixture(), 'demo').manifest.schemaVersion, '2.0.0');
  assert.throws(() => validatePackage(fixture(), 'different'), /identifier/);
  for (const change of [{ schemaVersion: '3.0.0' }, { $schema: 'https://other.invalid/schema' },
    { extra: 'unexpected' }, { entrypoints: {} }, { cover: '../cover.svg' }, { title: '' }]) {
    assert.throws(() => validatePackage(fixture({ 'scroll.json': JSON.stringify({ ...manifest, ...change }) })), /manifest/);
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

test('requirements and optional execution contracts have valid and invalid examples', () => {
  const ajv = new Ajv2020();
  const execution = ajv.compile(executionSchema);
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

test('the public schema index lists every published schema version', async () => {
  const { readdir, readFile } = await import('node:fs/promises');
  const index: Record<string, (string | number)[]> = JSON.parse(await readFile('schemas/index.json', 'utf8'));
  const families = (await readdir('schemas', { withFileTypes: true })).filter(item => item.isDirectory()).map(item => item.name).sort();
  assert.deepEqual(Object.keys(index).sort(), families);
  for (const family of families) {
    assert.deepEqual(index[family].map(String).sort(), (await readdir(join('schemas', family))).sort(), family);
  }
});

