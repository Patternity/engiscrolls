import { readFile } from 'node:fs/promises';
import { loadCertifiedFiles, readCertifiedPackage, resolvePublicRepository } from './source';
import { discoverRepositories, githubRepositorySearch } from './discovery';
import { readRepositoryCertificates } from './repository-certificates';
import { signCertificate, type Certificate, type TrustSnapshot } from './certificate';
import { prepareReviewedCertificate } from './prepare';
import { inspectCandidate } from './index';
import { PackageStore } from '../local-packages';

const [command, ...args] = process.argv.slice(2);
async function run() {
  switch (command) {
    case 'discover': {
      if (args.length !== 2) throw new Error('discover FROM_UTC THROUGH_UTC');
      const [from, through] = args.map(value => Date.parse(value) / 1000);
      return discoverRepositories(githubRepositorySearch(process.env.GITHUB_TOKEN), from, through);
    }
    case 'list':
      if (args.length !== 1) throw new Error('list REPOSITORY_ID');
      return readRepositoryCertificates(Number(args[0]), true);
    case 'prepare':
      if (args.length !== 1) throw new Error('prepare REVIEWED_SOURCE_JSON');
      return prepareReviewedCertificate(JSON.parse(await readFile(args[0], 'utf8')));
    case 'sign': {
      if (args.length !== 2) throw new Error('sign PREPARED_PAYLOAD_JSON ISSUER_KEY_FINGERPRINT');
      const payload: Certificate = JSON.parse(await readFile(args[0], 'utf8'));
      process.stdout.write(signCertificate(payload, args[1]));
      return;
    }
    case 'consume': {
      if (args.length !== 5) throw new Error('consume REPOSITORY_ID CERTIFICATE TRUST_SNAPSHOT CACHE_DIRECTORY TRUST_SEQUENCE_FLOOR');
      const [id, certificate, trust, home, floor] = args;
      const snapshot: TrustSnapshot = JSON.parse(await readFile(trust, 'utf8'));
      const repo = await resolvePublicRepository(Number(id));
      const previousSequence = Number(floor);
      if (!Number.isSafeInteger(previousSequence) || previousSequence < 1) throw new Error('Invalid trust sequence floor');
      return new PackageStore(home).acquireCertified(await readFile(certificate, 'utf8'), { id: repo.id, ownerId: repo.owner.id },
        snapshot, payload => loadCertifiedFiles(repo, payload), { previousSequence });
    }
    case 'shadow-index': {
      if (args.length !== 3) throw new Error('shadow-index FROM_UTC THROUGH_UTC TRUST_SNAPSHOT');
      const scan = await discoverRepositories(githubRepositorySearch(process.env.GITHUB_TOKEN),
        Date.parse(args[0]) / 1000, Date.parse(args[1]) / 1000);
      const trust: TrustSnapshot = JSON.parse(await readFile(args[2], 'utf8'));
      const slices = [];
      for (const candidate of scan.candidates) slices.push(await inspectCandidate(candidate, trust));
      return {
        version: 1, generatedAt: new Date().toISOString(), searchComplete: scan.complete,
        searchIssues: scan.issues, repositoryIssues: slices.flatMap(slice => slice.diagnostics),
        cards: slices.flatMap(slice => slice.cards).sort((a, b) => b.stars - a.stars || a.id.localeCompare(b.id, 'en')),
      };
    }
    case 'verify': {
      if (args.length !== 3) throw new Error('verify REPOSITORY_ID CERTIFICATE TRUST_SNAPSHOT');
      const [id, certificate, trust] = args;
      const snapshot: TrustSnapshot = JSON.parse(await readFile(trust, 'utf8'));
      const result = await readCertifiedPackage(Number(id), await readFile(certificate, 'utf8'), snapshot);
      return { payload: result.payload, trust: result.trust, inventory: result.package.inventory };
    }
    default:
      throw new Error('Expected discover, list, prepare, sign, verify, consume or shadow-index');
  }
}
try {
  const result = await run();
  if (result !== undefined) console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Architecture v3 command failed');
  process.exitCode = 1;
}
