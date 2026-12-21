import { readFile } from 'node:fs/promises';
import { loadCertifiedFiles, readCertifiedPackage, resolvePublicRepository } from './source';
import { discoverRepositories, githubRepositorySearch } from './discovery';
import { readRepositoryCertificates } from './repository-certificates';
import { signBytes, signCertificate, type Certificate, type TrustSnapshot } from './certificate';
import { prepareAutomatedCertificate, prepareReviewedCertificate } from './prepare';
import { incrementalCatalog } from './incremental';
import { PackageStore } from '../local-packages';
import { acceptTrust, fetchTrust, trustBytes, trustEnvelope, type TrustRoot } from './trust';
import { grantBytes, grantEnvelope } from './delegation';

async function checkpoint(root: string, snapshot: string, home: string) {
  const pinned: TrustRoot = JSON.parse(await readFile(root, 'utf8'));
  return acceptTrust(home, pinned, snapshot === '-' ? undefined : snapshot === 'online' ? await fetchTrust(pinned) : await readFile(snapshot, 'utf8'));
}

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
    case 'prepare-migration': {
      if (args.length !== 2) throw new Error('prepare-migration VERIFIED_LEGACY_HEAD ISSUER');
      const { prepareMigration } = await import('./migrate');
      return prepareMigration(args[0], args[1]);
    }
    case 'prepare': {
      if (args.length !== 1 && args.length !== 4)
        throw new Error('prepare REVIEWED_SOURCE_JSON [PINNED_ROOT SIGNED_TRUST STATE_DIRECTORY]');
      const input = JSON.parse(await readFile(args[0], 'utf8'));
      if (args.length === 1) return prepareReviewedCertificate(input);
      const { snapshot, freshness } = await checkpoint(args[1], args[2], args[3]);
      if (freshness !== 'current') throw new Error('Delegated preparation requires fresh trust');
      return prepareReviewedCertificate(input, snapshot);
    }
    case 'sign': {
      if (args.length !== 2) throw new Error('sign PREPARED_PAYLOAD_JSON ISSUER_KEY_FINGERPRINT');
      const payload: Certificate = JSON.parse(await readFile(args[0], 'utf8'));
      process.stdout.write(signCertificate(payload, args[1]));
      return;
    }
    case 'sign-trust': {
      if (args.length !== 2) throw new Error('sign-trust SNAPSHOT_JSON ROOT_FINGERPRINT');
      const snapshot: TrustSnapshot = JSON.parse(await readFile(args[0], 'utf8'));
      process.stdout.write(trustEnvelope(snapshot, signBytes(trustBytes(snapshot), args[1])));
      return;
    }
    case 'sign-grant': {
      if (args.length !== 2) throw new Error('sign-grant GRANT_JSON DELEGATION_KEY_FINGERPRINT');
      const grant = JSON.parse(await readFile(args[0], 'utf8'));
      process.stdout.write(grantEnvelope(grant, signBytes(grantBytes(grant), args[1])));
      return;
    }
    case 'prepare-automatic': {
      if (args.length !== 4) throw new Error('prepare-automatic REQUEST_JSON PINNED_ROOT SIGNED_TRUST STATE_DIRECTORY');
      const { snapshot, freshness } = await checkpoint(args[1], args[2], args[3]);
      if (freshness !== 'current') throw new Error('Automated issuance requires fresh trust');
      return prepareAutomatedCertificate(JSON.parse(await readFile(args[0], 'utf8')), snapshot);
    }
    case 'install': {
      if (args.length !== 7 || !['current', 'history'].includes(args[6]))
        throw new Error('install AUTHOR_WORKTREE REPOSITORY_ID CERTIFICATE PINNED_ROOT SIGNED_TRUST STATE_DIRECTORY current|history');
      const [worktree, id, certificate, root, signed, directory, mode] = args;
      const { snapshot, freshness } = await checkpoint(root, signed, directory);
      if (freshness !== 'current') throw new Error('Certificate placement requires fresh trust');
      const { installCertificate } = await import('./install');
      return installCertificate(worktree, Number(id), await readFile(certificate, 'utf8'), snapshot, mode === 'current');
    }
    case 'consume': {
      if (args.length !== 6) throw new Error('consume REPOSITORY_ID OWNER_ID CERTIFICATE PINNED_ROOT SIGNED_TRUST CACHE_DIRECTORY');
      const [id, ownerId, certificate, root, trust, home] = args;
      const { snapshot, freshness } = await checkpoint(root, trust, home);
      const offline = freshness === 'offline';
      const repo = offline ? undefined : await resolvePublicRepository(Number(id));
      if (repo && repo.owner.id !== Number(ownerId)) throw new Error('Current repository ownership differs from the requested identity');
      return new PackageStore(home).acquireCertified(await readFile(certificate, 'utf8'),
        { id: Number(id), ownerId: repo?.owner.id ?? Number(ownerId) }, snapshot,
        payload => {
          if (!repo) throw new Error('Offline transfer unavailable');
          return loadCertifiedFiles(repo, payload);
        }, { offline });
    }
    case 'shadow-index': {
      if (args.length !== 5) throw new Error('shadow-index FROM_UTC THROUGH_UTC PINNED_ROOT SIGNED_TRUST STATE_DIRECTORY');
      const [from, through, root, signed, directory] = args;
      const { snapshot, freshness } = await checkpoint(root, signed, directory);
      if (freshness !== 'current') throw new Error('Index refresh requires fresh trust');
      const { index, diagnostics } = await incrementalCatalog(Date.parse(from) / 1000, Date.parse(through) / 1000, snapshot, directory);
      for (const diagnostic of diagnostics) console.error(diagnostic);
      return index;
    }
    case 'verify': {
      if (args.length !== 5) throw new Error('verify REPOSITORY_ID CERTIFICATE PINNED_ROOT SIGNED_TRUST STATE_DIRECTORY');
      const [id, certificate, root, trust, home] = args;
      const { snapshot, freshness } = await checkpoint(root, trust, home);
      if (freshness !== 'current') throw new Error('Online verification requires fresh trust');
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
