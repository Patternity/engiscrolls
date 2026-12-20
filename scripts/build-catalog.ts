import { createHash } from 'node:crypto';
import type { Catalog, Entry, Scroll } from '../src/model';
import { api, check, readSource, type Repository } from './github';
import { delegations } from './policy';
import { checkAuthorship } from './agent-policy';
import { verifyCommit } from './verify-signatures';
import { publishPackage } from './distribute';
import { readPackage, validatePackage, sha256 } from './validate-package';
import { markdownLimit, metadataLimit, parseScroll, screenScroll } from './validate-scroll';

export async function resolveScroll(entry: Entry, expectedSigner?: number, distribute = false): Promise<Scroll & { signerAccount: number; screeningFlags: string[] }> {
  const repositoryPath = '/repositories/' + entry.source.repositoryId;
  const repository = await api<Repository>(repositoryPath);
  check(!repository.private && repository.id === entry.source.repositoryId &&
    repository.owner.id === entry.owner.githubId, 'Source repository identity or ownership mismatch');
  check(`https://github.com/${repository.full_name}`.toLowerCase() === entry.source.repository.toLowerCase(), 'Repository name changed; review a canonical source update');
  check(repository.owner.login.toLowerCase() === entry.owner.login.toLowerCase(), 'Owner login differs from GitHub');
  const delegated = delegations.filter(grant => grant.ownerId === repository.owner.id &&
    grant.repositoryId === repository.id).map(grant => grant.contributorId);
  const signers = repository.owner.type === 'User' ? [repository.owner.id, ...delegated] : delegated;
  if (expectedSigner !== undefined) check(signers.includes(expectedSigner), 'PR author is not authorized by the source repository');
  let signerAccount = 0;
  let verified: Awaited<ReturnType<typeof verifyCommit>> | undefined;
  for (const signer of signers) {
    try {
      verified = await verifyCommit(repositoryPath, entry.source.revision, signer);
      signerAccount = signer;
      break;
    } catch (error) {
      if (signer === signers.at(-1)) throw error;
    }
  }
  check(verified, 'Organization sources require a maintainer-reviewed signing delegation');
  if (entry.schemaVersion === 2) {
    const pkg = validatePackage(await readPackage(repositoryPath, verified.commit.tree.sha, entry.source.packageRoot), entry.id.split('/')[1]);
    const m = pkg.manifest;
    checkAuthorship(repository.full_name, m);
    const markdown = pkg.files.get('SCROLL.md')!;
    // Exact schema declarations have already been validated and do not request network access.
    const flags = new Set([...pkg.files].flatMap(([path, text]) => {
      if (path === 'scroll.json' || path === 'requirements.json') {
        const { $schema: _schema, ...fields } = JSON.parse(text);
        return screenScroll(JSON.stringify(fields));
      }
      return screenScroll(text);
    }));
    console.log(`Screening ${entry.id}: ${flags.size ? [...flags].join(', ') : 'no configured signals matched'}`);
    return { entry, signerAccount, screeningFlags: [...flags], metadata: { specVersion: m.schemaVersion,
      audience: m.audience ?? 'general', authorship: m.authorship, id: m.id, title: m.title, summary: m.description,
      authors: m.authors, version: m.version, categories: m.categories, tags: m.tags, license: m.license,
      type: m.type, difficulty: m.difficulty, maturity: m.maturity, agentEnvironments: m.compatibility,
      platforms: pkg.requirements.operatingSystems },
    markdown, sha256: sha256(markdown), signer: verified.signer,
    package: distribute ? await publishPackage(pkg, entry.id, entry.source.revision) : undefined };
  }
  checkAuthorship(repository.full_name, {});
  const [raw, markdown] = await Promise.all([
    readSource(repositoryPath, verified.commit.tree.sha, entry.source.metadataPath, metadataLimit),
    readSource(repositoryPath, verified.commit.tree.sha, entry.source.contentPath, markdownLimit),
  ]);
  const metadata = parseScroll(raw, markdown, entry.id.split('/')[1]);
  const signals = screenScroll(raw + '\n' + markdown);
  console.log(`Screening ${entry.id}: ${signals.length ? signals.join(', ') : 'no configured signals matched'}`);
  return { entry, metadata, markdown, signerAccount, screeningFlags: signals, signer: verified.signer, sha256: createHash('sha256').update(markdown).digest('hex') };
}

export async function makeCatalog(entries: Entry[], load: (entry: Entry) => Promise<Scroll> = resolveScroll): Promise<Catalog> {
  const seen = new Set<string>();
  for (const entry of entries) {
    check(!seen.has(entry.id), 'Duplicate registry identifier');
    seen.add(entry.id);
  }
  const scrolls: Scroll[] = [];
  for (const entry of [...entries].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) {
    scrolls.push(await load(entry));
  }
  return { schemaVersion: 1, scrolls };
}
