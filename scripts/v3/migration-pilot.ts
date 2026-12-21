import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createMessage, generateKey, readPrivateKey, sign } from 'openpgp';
import { unzipSync } from 'fflate';
import { check } from '../github';
import type { Catalog } from '../../src/model';
import { sha256 } from '../validate-package';
import { certificateBytes, encodeCertificate, verifyCertificate, type Certificate, type TrustSnapshot } from './certificate';
import { verifyPackageInventory } from './source';
import { trustBytes, trustEnvelope } from './trust';

const [payloads, frozen, output] = process.argv.slice(2);
check(payloads && frozen && output, 'migration-pilot PREPARED_JSON FROZEN_LEGACY_DIRECTORY OUTPUT_DIRECTORY');
const records: Certificate[] = JSON.parse(await readFile(payloads, 'utf8'));
const legacy: Catalog = JSON.parse(await readFile(join(frozen, 'catalog.json'), 'utf8'));
const archives = [...legacy.scrolls.flatMap(item => item.package ? [{
  archive: item.package.archive, sha256: item.package.sha256, id: item.entry.id, revision: item.entry.source.revision,
}] : []), ...(legacy.history ?? [])];
check(records.length === archives.length && records.every(record => record.issuer === 'migration-pilot') &&
  new Set(records.map(record => `${record.id}@${record.revision}`)).size === records.length, 'Unexpected migration inputs');
async function key(name: string) {
  const pair = await generateKey({ type: 'ecc', curve: 'ed25519Legacy', userIDs: [{ name }] });
  const privateKey = await readPrivateKey({ armoredKey: pair.privateKey });
  return { publicKey: pair.publicKey, fingerprint: privateKey.getFingerprint().toUpperCase(),
    sign: async (bytes: Buffer) => sign({ message: await createMessage({ binary: bytes }), signingKeys: privateKey, detached: true }) };
}
const [issuer, root] = await Promise.all([key('Migration pilot issuer'), key('Migration pilot root')]);
const validFrom = new Date(Date.now() - 3_600_000).toISOString();
const expiresAt = new Date(Date.now() + 86_400_000).toISOString();
const trust: TrustSnapshot = { version: 1, sequence: 1, generatedAt: validFrom, expiresAt,
  keys: [{ issuer: 'migration-pilot', fingerprint: issuer.fingerprint, publicKey: issuer.publicKey, validFrom,
    validUntil: expiresAt, levels: ['maintainer-self-approval', 'human-reviewed'] }],
  certificateRevocations: [], revisionRevocations: [],
};
await mkdir(output, { recursive: true, mode: 0o700 });
await writeFile(join(output, 'root.json'), JSON.stringify({ publicKey: root.publicKey, fingerprint: root.fingerprint, minimumSequence: 1 }));
await writeFile(join(output, 'trust.json'), trustEnvelope(trust, await root.sign(trustBytes(trust))));
const proof = [];
for (const record of records) {
  const archive = archives.find(item => item.id === record.id && item.revision === record.revision);
  check(archive, 'No matching frozen archive');
  const bytes = await readFile(join(frozen, archive.archive));
  check(sha256(bytes) === archive.sha256, 'Migration ZIP mismatch');
  const inventory = JSON.parse(await readFile(join(frozen, archive.archive.replace(/package.zip$/, 'inventory.json')), 'utf8')) as
    { path: string; size: number; sha256: string }[];
  check(sha256(JSON.stringify(inventory) + '\n') === record.inventorySha256, 'Migration inventory differs from approved source');
  const bounds = new Map(inventory.map(file => [file.path, file.size]));
  const contents = unzipSync(bytes, { filter: item => {
    check(bounds.get(item.name) === item.originalSize, 'Unexpected archived package member');
    return true;
  } });
  verifyPackageInventory(record, new Map(Object.entries(contents).map(([name, value]) => [name, Buffer.from(value)])));
  const envelope = encodeCertificate(record, await issuer.sign(certificateBytes(record)));
  await verifyCertificate(envelope, { id: record.repositoryId, ownerId: record.ownerId }, trust);
  const slot = join(output, String(record.repositoryId), '.engiscroll', 'certificates', record.id.split('/')[1]);
  await mkdir(slot, { recursive: true });
  await writeFile(join(slot, record.revision + '.json'), envelope);
  const current = legacy.scrolls.some(item => item.entry.id === record.id && item.entry.source.revision === record.revision);
  if (current) await writeFile(join(slot, 'current.json'), envelope);
  proof.push({ id: record.id, release: record.release, revision: record.revision, current,
    inventorySha256: record.inventorySha256, originalPublicationAt: record.originalPublicationAt, level: record.level });
}
console.log(JSON.stringify({ isolated: true, total: proof.length, revisions: proof }, null, 2));
