import { createMessage, generateKey, readPrivateKey, sign } from 'openpgp';
import { certificateBytes, encodeCertificate, verifyCertificate, type Certificate, type TrustSnapshot } from './certificate';
import { discoverRepositories } from './discovery';
import { mergeCertifiedCatalog, type CertifiedCard } from '../../src/certified-catalog';
import { defaults, filterScrolls } from '../../src/catalog';

const pair = await generateKey({ type: 'ecc', curve: 'ed25519Legacy', userIDs: [{ name: 'Isolated benchmark' }] });
const secret = await readPrivateKey({ armoredKey: pair.privateKey });
const issuedAt = new Date(Date.now() - 3_600_000).toISOString();
const expiresAt = new Date(Date.now() + 3_600_000).toISOString();
const trust: TrustSnapshot = { version: 1, sequence: 1, generatedAt: issuedAt, expiresAt,
  keys: [{ issuer: 'benchmark', fingerprint: secret.getFingerprint().toUpperCase(), publicKey: pair.publicKey,
    validFrom: issuedAt, validUntil: expiresAt, levels: ['human-reviewed'] }],
  certificateRevocations: [], revisionRevocations: [],
};
const sizes = process.argv.slice(2).map(Number);
const endpoints = sizes.length ? sizes : [100, 1000, 10000, 100000];
const stable: CertifiedCard[] = [];
let issuedMs = 0;
let verifiedMs = 0;
for (const size of endpoints) {
  const started = performance.now();
  const search = await discoverRepositories(async (from, through, page) => ({
    total_count: through - from + 1, incomplete_results: false,
    items: Array.from({ length: Math.max(0, Math.min(100, through - from + 1 - (page - 1) * 100)) }, (_, offset) => {
      const row = from + (page - 1) * 100 + offset;
      return { id: row + 1, full_name: 'fixture/repo-' + row, created_at: new Date(row * 1000).toISOString(), stargazers_count: row % 300 };
    }),
  }), 0, size - 1);
  if (!search.complete || search.candidates.length !== size) throw new Error('Unexpected simulated candidate count');
  for (const candidate of search.candidates.slice(stable.length)) {
    const id = '123/repo-' + candidate.id;
    const payload: Certificate = {
      version: 1, issuer: 'benchmark', repositoryId: candidate.id, ownerId: 123, id, packageRoot: '.',
      revision: 'a'.repeat(40), release: '1.0.0', manifestVersion: '2.1.0', inventorySha256: 'b'.repeat(64),
      delivery: 'github-commit-tree', audience: 'general', authorship: 'human', level: 'human-reviewed',
      policyVersion: 1, issuedAt, certificateId: candidate.id.toString(16).padStart(32, '0'),
      decision: 'https://github.com/Patternity/engiscrolls/issues/1',
    };
    let time = performance.now();
    const signature = await sign({ message: await createMessage({ binary: certificateBytes(payload) }), signingKeys: secret, detached: true });
    const envelope = encodeCertificate(payload, signature);
    issuedMs += performance.now() - time;
    time = performance.now();
    await verifyCertificate(envelope, { id: candidate.id, ownerId: 123 }, trust);
    verifiedMs += performance.now() - time;
    const repository = 'https://github.com/' + candidate.full_name;
    stable.push({ id, ownerId: 123, repositoryId: candidate.id, repository, revision: payload.revision,
      title: 'Fixture artifact ' + candidate.id, summary: 'Synthetic certified source', categories: ['Fixtures'], tags: [],
      release: payload.release, audience: payload.audience, authorship: payload.authorship,
      manifestVersion: payload.manifestVersion, packageRoot: payload.packageRoot, level: payload.level,
      certificate: `https://raw.githubusercontent.com/${candidate.full_name}/${payload.revision}/.engiscroll/certificates/repo-${candidate.id}/current.json`,
      inventorySha256: payload.inventorySha256, issuedAt, decision: payload.decision, stars: candidate.stargazers_count });
  }
  const time = performance.now();
  const index = { version: 1 as const, generatedAt: issuedAt, expiresAt, discoveryComplete: true, cards: stable };
  const catalog = mergeCertifiedCatalog({ schemaVersion: 1, scrolls: [] }, index);
  const items = filterScrolls(catalog.scrolls, { ...defaults, query: 'fixture' });
  if (items.length !== size || items[0].certified!.stars !== Math.min(size - 1, 299)) throw new Error('Unexpected search or sort result');
  console.log(JSON.stringify({ records: size, signatureIssueMs: Math.round(issuedMs), signatureVerifyMs: Math.round(verifiedMs),
    searchRequests: search.requests, iterationMs: Math.round(performance.now()-started),
    mergeFilterSortMs: Math.round(performance.now()-time), indexBytes: Buffer.byteLength(JSON.stringify(index)), rss: process.memoryUsage().rss }));
}
