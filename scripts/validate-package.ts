import { createHash } from 'node:crypto';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020';
import { SaxesParser } from 'saxes';
import { parseDocument } from 'yaml';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import manifestV2 from '../schemas/manifest/2.0.0/schema.json';
import manifestV21 from '../schemas/manifest/2.1.0/schema.json';
import requirementsSchema from '../schemas/requirements/1.0.0/schema.json';
import { api, blobId, check, shaPattern, type TreeItem } from './github';
import { localReference, packagePath, type PackageManifest, type Requirements } from '../src/package-model';

const ajv = new Ajv2020({ strict: true, validateFormats: false });
const validManifestV2 = ajv.compile<PackageManifest>(manifestV2);
const validManifestV21 = ajv.compile<PackageManifest>(manifestV21);
const validRequirements = ajv.compile<Requirements>(requirementsSchema);
export const limits = { file: 256 * 1024, total: 2 * 1024 * 1024, count: 96 };
const mandatory = ['scroll.json', 'SKILL.md', 'SCROLL.md', 'AGENTS.md', 'README.md', 'LICENSE', 'requirements.json'];
const binaryExtension = /\.(?:a|apk|bin|bmp|class|dll|dylib|elf|exe|firmware|gif|gz|hex|ico|jar|jpe?g|lib|o|obj|pdf|png|pyc|rar|so|tar|tiff?|uf2|wasm|webp|xz|zip|7z)$/i;
const badCodepoints = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u;
const svgNamespace = 'http://www.w3.org/2000/svg';
const svgElements = new Set('svg g title desc path circle ellipse line polyline polygon rect text tspan'.split(' '));
const svgAttributes = new Set('xmlns viewBox width height x y x1 y1 x2 y2 cx cy r rx ry d points fill fill-opacity fill-rule stroke stroke-width stroke-linecap stroke-linejoin stroke-opacity opacity transform font-family font-size font-weight text-anchor dominant-baseline role aria-label'.split(' '));

export function verifySvg(text: string) {
  const parser = new SaxesParser({ xmlns: true });
  let root = false;
  parser.on('doctype', () => { throw new Error('SVG doctype is forbidden'); });
  parser.on('processinginstruction', () => { throw new Error('SVG processing instruction is forbidden'); });
  parser.on('opentag', tag => {
    check(svgElements.has(tag.local) && tag.uri === svgNamespace && !tag.prefix, 'Forbidden SVG element or namespace');
    if (!root) {
      check(tag.local === 'svg' && tag.attributes.viewBox, 'SVG root and viewBox required');
      root = true;
    }
    for (const attribute of Object.values(tag.attributes)) {
      check(svgAttributes.has(attribute.name) &&
        (attribute.name === 'xmlns' ? attribute.value === svgNamespace : !attribute.uri) &&
        !/(?:url\s*\(|https?:|data:|javascript:|\\)/i.test(attribute.name === 'xmlns' ? '' : attribute.value), 'Forbidden SVG attribute');
    }
  });
  parser.write(text).close();
  check(root, 'Empty SVG');
}

function inspectText(path: string, bytes: Buffer) {
  check(!binaryExtension.test(path), 'Binary or archive filename is forbidden');
  check(!['7f454c46', '0061736d', '504b0304', '89504e47', 'cafebabe', 'feedfacf', 'cffaedfe'].includes(bytes.subarray(0, 4).toString('hex')),
    'Binary file signature is forbidden');
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  check(!badCodepoints.test(text), 'Control characters or binary content are forbidden');
  check(!/[A-Za-z0-9+/=_-]{512}|(?:^[A-Za-z0-9+/=]{64,100}\r?\n){8}|data:[^\s,]{0,80};base64,/m.test(text), 'Opaque encoded payload is forbidden');
  if (/\.svg$/i.test(path)) verifySvg(text);
  return text;
}

function verifySkill(text: string, id: string) {
  const match = /^---\r?\n([\s\S]+?)\r?\n---\r?\n([\s\S]+)/.exec(text);
  check(match && match[2].trim(), 'SKILL.md requires YAML frontmatter and instructions');
  const doc = parseDocument(match[1], { uniqueKeys: true });
  check(!doc.errors.length && !doc.warnings.length, 'Invalid Agent Skills YAML frontmatter');
  const fields: Record<string, unknown> | null = doc.toJS({ maxAliasCount: 0 });
  check(fields && !Array.isArray(fields) && typeof fields === 'object' &&
    Object.keys(fields).every(key => ['name', 'description', 'license', 'compatibility', 'metadata', 'allowed-tools'].includes(key)), 'Unsupported Agent Skills field');
  check(fields.name === id && typeof fields.description === 'string' && fields.description.trim() && fields.description.length <= 1024, 'Skill name or description is invalid');
  for (const field of ['license', 'allowed-tools']) {
    check(fields[field] === undefined || typeof fields[field] === 'string', 'Invalid optional Agent Skills field');
  }
  check(fields.compatibility === undefined || typeof fields.compatibility === 'string' &&
    fields.compatibility.length > 0 && fields.compatibility.length <= 500, 'Invalid Agent Skills compatibility');
  const metadata = fields.metadata;
  check(metadata === undefined || (metadata !== null && typeof metadata === 'object' && !Array.isArray(metadata) &&
    Object.values(metadata).every(value => typeof value === 'string')), 'Invalid Agent Skills metadata');
}

interface Node { type: string; url?: string; children?: Node[] }
const parser = unified().use(remarkParse);
function verifyLinks(node: Node, from: string, files: Map<string, string>) {
  if (node.url && ['link', 'image', 'definition'].includes(node.type)) {
    if (node.type !== 'image' && /^https:\/\//i.test(node.url)) {
      const external = new URL(node.url);
      check(!external.username && !external.password, 'Credential-bearing link is forbidden');
    } else {
      const target = localReference(node.url, from);
      check(target && files.has(target), 'Markdown references a missing or unsafe package resource');
      if (node.type === 'image') check(/\.svg$/i.test(target), 'Only package-local SVG images are supported');
    }
  }
  for (const child of node.children ?? []) verifyLinks(child, from, files);
}

export function sha256(data: string | Buffer | Uint8Array) {
  return createHash('sha256').update(data).digest('hex');
}

export function validatePackage(input: ReadonlyMap<string, Buffer>, expectedId?: string) {
  check(input.size <= limits.count, 'Package file count exceeds limit');
  let total = 0;
  const seen = new Set<string>();
  const files = new Map<string, string>();
  const ordered = [...input].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const inventory = ordered.map(([path, bytes]) => {
    try {
      check(packagePath(path) && !seen.has(path.toLowerCase()), 'Invalid or ambiguous package path');
      seen.add(path.toLowerCase());
      total += bytes.length;
      check(bytes.length <= limits.file && total <= limits.total, 'Package byte limit exceeded');
      files.set(path, inspectText(path, bytes));
      return { path, size: bytes.length, sha256: sha256(bytes) };
    } catch (error) {
      throw new Error(`${path}: ${error instanceof Error ? error.message : 'File validation failed'}`);
    }
  });
  for (const path of mandatory) check(files.get(path)?.trim(), `Missing or empty mandatory file: ${path}`);
  const manifest: unknown = JSON.parse(files.get('scroll.json')!);
  const validManifest = (manifest as { schemaVersion?: string } | null)?.schemaVersion === '2.1.0' ? validManifestV21 : validManifestV2;
  check(validManifest(manifest), `Invalid or unsupported package manifest: ${ajv.errorsText(validManifest.errors)}`);
  check(expectedId === undefined || manifest.id === expectedId, 'Package identifier differs from registry slug');
  const requirements: unknown = JSON.parse(files.get('requirements.json')!);
  check(validRequirements(requirements), `Invalid requirements: ${ajv.errorsText(validRequirements.errors)}`);
  for (const tool of requirements.tools) check((tool.necessity === 'conditional') === Boolean(tool.condition), 'Conditional tools need an explicit condition');
  check(requirements.network === 'none' || requirements.networkNotes?.trim(), 'Document required or optional network scope');
  const declared = [manifest.cover, manifest.inputs, ...(manifest.resources ?? []), ...(manifest.evidence ?? []).map(item => item.path)];
  for (const path of declared) if (path !== undefined) check(packagePath(path) && files.has(path), `Missing or invalid package resource: ${path}`);
  if (manifest.inputs) {
    const schema = JSON.parse(files.get(manifest.inputs)!);
    check(schema && typeof schema === 'object' && schema.$schema === 'https://json-schema.org/draft/2020-12/schema' &&
      ajv.validateSchema(schema), 'Invalid inputs schema');
  }
  for (const [path, content] of files) {
    if (!/(^|\/)package\.json$/.test(path)) continue;
    const project = JSON.parse(content);
    check(project && !Array.isArray(project) && typeof project === 'object', 'Invalid native npm manifest');
    const hasDependencies = ['dependencies', 'devDependencies', 'optionalDependencies'].some(key =>
      project[key] && typeof project[key] === 'object' && Object.keys(project[key]).length);
    if (hasDependencies) {
      const prefix = path.slice(0, -'package.json'.length);
      check(['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock']
        .some(lock => files.has(prefix + lock)), 'Native npm dependencies require a lockfile');
    }
  }
  verifySkill(files.get('SKILL.md')!, manifest.id);
  for (const path of mandatory.filter(path => path.endsWith('.md') && path !== 'SKILL.md')) {
    check(/^(?:#|[^\n]+\n[=-])/.test(files.get(path)!.trim()), `Expected a Markdown heading in ${path}`);
  }
  for (const [path, content] of files) {
    if (/\.md$/i.test(path)) {
      try { verifyLinks(parser.parse(content), path, files); }
      catch (error) { throw new Error(`${path}: ${error instanceof Error ? error.message : 'Invalid Markdown resource'}`); }
    }
  }
  return { manifest, requirements, files, inventory, ordered };
}

async function tree(repository: string, sha: string) {
  check(shaPattern.test(sha), 'Invalid Git tree ID');
  const result = await api<{ sha: string; tree: TreeItem[]; truncated: boolean }>(`${repository}/git/trees/${sha}`);
  check(result.sha === sha && !result.truncated, 'Missing or truncated Git tree');
  const ordered = [...result.tree].sort((a, b) => Buffer.compare(
    Buffer.from(a.path + (a.type === 'tree' ? '/' : '')), Buffer.from(b.path + (b.type === 'tree' ? '/' : ''))));
  const parts: Buffer[] = [];
  const names = new Set<string>();
  for (const item of ordered) {
    check(item.path && !item.path.includes('/') && !item.path.includes('\0') && !names.has(item.path) &&
      /^(?:040000|100644|100755|120000|160000)$/.test(item.mode) && shaPattern.test(item.sha), 'Invalid Git tree object');
    names.add(item.path);
    parts.push(Buffer.from(item.mode.replace(/^0/, '') + ' ' + item.path + '\0'), Buffer.from(item.sha, 'hex'));
  }
  const bytes = Buffer.concat(parts);
  check(createHash('sha1').update(`tree ${bytes.length}\0`).update(bytes).digest('hex') === sha, 'Signed Git tree integrity mismatch');
  return result.tree;
}

export async function readPackage(repository: string, root: string, directory: string) {
  check(directory === '.' || packagePath(directory), 'Invalid package root');
  for (const part of directory === '.' ? [] : directory.split('/')) {
    const item = (await tree(repository, root)).find(node => node.path === part);
    check(item?.type === 'tree' && item.mode === '040000', 'Package root is not a Git directory');
    root = item.sha;
  }
  const files = new Map<string, Buffer>();
  const items = new Map<string, TreeItem>();
  let total = 0;
  let directories = 0;
  async function walk(sha: string, prefix: string) {
    check(++directories <= limits.count, 'Package directory count exceeds limit');
    for (const item of await tree(repository, sha)) {
      const path = prefix + item.path;
      check(!item.path.includes('/') && packagePath(path), 'Invalid package path in Git tree');
      if (item.type === 'tree' && item.mode === '040000') {
        await walk(item.sha, path + '/');
      } else {
        check(item.type === 'blob' && ['100644', '100755'].includes(item.mode), 'Package Git object must be a regular file');
        check(Number.isSafeInteger(item.size) && item.size! >= 0 && item.size! <= limits.file &&
          shaPattern.test(item.sha) && !items.has(path) && items.size < limits.count, 'Invalid package blob or size');
        total += item.size!;
        check(total <= limits.total, 'Package byte limit exceeded');
        items.set(path, item);
      }
    }
  }
  await walk(root, '');
  for (const [path, item] of items) {
    const blob = await api<{ sha: string; content: string; encoding: string; size: number }>(
      `${repository}/git/blobs/${item.sha}`, item.size! * 2 + 4096);
    const bytes = Buffer.from(blob.content, 'base64');
    check(blob.encoding === 'base64' && blob.sha === item.sha && blob.size === item.size &&
      bytes.length === item.size && blobId(bytes) === item.sha, 'Package blob integrity mismatch');
    files.set(path, bytes);
  }
  return files;
}

export async function readLocalPackage(root: string) {
  check((await lstat(root)).isDirectory(), 'Local package root must be a directory');
  const files = new Map<string, Buffer>();
  let total = 0;
  let directories = 0;
  async function walk(prefix: string) {
    check(++directories <= limits.count, 'Package directory count exceeds limit');
    for (const name of await readdir(join(root, prefix))) {
      if (!prefix && name === '.git') continue;
      const path = prefix + name;
      check(packagePath(path), `Invalid package path: ${path}`);
      const file = join(root, path);
      const stat = await lstat(file);
      if (stat.isDirectory()) await walk(path + '/');
      else {
        check(stat.isFile() && stat.size <= limits.file && files.size < limits.count, `Invalid local package file: ${path}`);
        total += stat.size;
        check(total <= limits.total, 'Package byte limit exceeded');
        files.set(path, await readFile(file));
      }
    }
  }
  await walk('');
  return files;
}
