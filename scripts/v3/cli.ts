import { readFile } from 'node:fs/promises';
import { loadCertifiedFiles, readCertifiedPackage, resolvePublicRepository } from './source';
import { discoverRepositories, githubRepositorySearch } from './discovery';
import { readRepositoryCertificates } from './repository-certificates';
import { signBytes, signCertificate, type Certificate, type TrustSnapshot } from './certificate';
import { prepareAutomatedCertificate, prepareReviewedCertificate, sameMigration, verifyPrepared } from './prepare';
import { announceIssuance, confirmIssuance, githubReader } from './certifier';
import { incrementalCatalog } from './incremental';
import { PackageStore } from '../local-packages';
import { acceptTrust, delegationBytes, delegationEnvelope, fetchTrust, trustBytes, trustEnvelope, type TrustRoot } from './trust';
import { grantBytes, grantEnvelope } from './delegation';

// The production root is pinned in this reviewed, signed repository, never in
// mutable settings. `pinned` selects it; another path is for isolated tests.
const pinnedRoot = new URL('../trust/v3-root.json', import.meta.url);

async function checkpoint(root: string, snapshot: string, home: string) {
  const pinned: TrustRoot = JSON.parse(await readFile(root === 'pinned' ? pinnedRoot : root, 'utf8'));
  const floor = Number(process.env.ENGISCROLLS_V3_MINIMUM_SEQUENCE ?? 0);
  if (Number.isSafeInteger(floor) && floor > pinned.minimumSequence) pinned.minimumSequence = floor;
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
      if (args.length !== 2 && args.length !== 3) throw new Error('prepare-migration VERIFIED_LEGACY_HEAD ISSUER [ISSUES_JSON]');
      const { prepareMigration } = await import('./migrate');
      return prepareMigration(args[0], args[1], args[2] ? JSON.parse(await readFile(args[2], 'utf8')) : {});
    }
    case 'sign-migration': {
      if (args.length !== 4) throw new Error('sign-migration PAYLOADS_JSON VERIFIED_LEGACY_HEAD ISSUES_JSON ISSUER_KEY_FINGERPRINT');
      const { prepareMigration } = await import('./migrate');
      const prepared: Certificate[] = JSON.parse(await readFile(args[0], 'utf8'));
      const fresh = await prepareMigration(args[1], prepared[0]?.issuer ?? '', JSON.parse(await readFile(args[2], 'utf8')));
      if (prepared.length !== fresh.length || !prepared.every(item => fresh.some(other => sameMigration(item, other))))
        throw new Error('Migration payloads differ from the verified legacy history');
      return prepared.map(payload => signCertificate(payload, args[3]));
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
      if (args.length !== 2 && args.length !== 5) throw new Error('sign PREPARED_PAYLOAD_JSON ISSUER_KEY_FINGERPRINT [PINNED_ROOT SIGNED_TRUST STATE_DIRECTORY]');
      const payload: Certificate = JSON.parse(await readFile(args[0], 'utf8'));
      const trust = args.length === 5 ? await checkpoint(args[2], args[3], args[4]) : undefined;
      if (trust && trust.freshness !== 'current') throw new Error('Signing requires fresh trust');
      await verifyPrepared(payload, trust?.snapshot);
      process.stdout.write(signCertificate(payload, args[1]));
      return;
    }
    case 'certify-pending': {
      if (args.length !== 3) throw new Error('certify-pending PINNED_ROOT SIGNED_TRUST STATE_DIRECTORY');
      const token = process.env.ENGISCROLLS_CERTIFIER_TOKEN;
      const fingerprint = process.env.ENGISCROLLS_ISSUER_FINGERPRINT;
      if (!token || !fingerprint) throw new Error('ENGISCROLLS_CERTIFIER_TOKEN and ENGISCROLLS_ISSUER_FINGERPRINT are required');
      const { snapshot, freshness } = await checkpoint(args[0], args[1], args[2]);
      if (freshness !== 'current') throw new Error('Certification requires fresh trust');
      const { certifyPending } = await import('./certify');
      return certifyPending({ trust: snapshot, token, issuer: process.env.ENGISCROLLS_ISSUER ?? 'patternity',
        sign: payload => signCertificate(payload, fingerprint) });
    }
    case 'announce': {
      if (args.length !== 4) throw new Error('announce CERTIFICATE PINNED_ROOT SIGNED_TRUST STATE_DIRECTORY');
      const token = process.env.ENGISCROLLS_CERTIFIER_TOKEN;
      if (!token) throw new Error('ENGISCROLLS_CERTIFIER_TOKEN must hold the certification account token');
      const { snapshot, freshness } = await checkpoint(args[1], args[2], args[3]);
      if (freshness !== 'current' || !snapshot.certifierAccountId) throw new Error('Announcement requires fresh trust naming the certification account');
      const envelope = await readFile(args[0], 'utf8');
      // Read the claimed repository, then verify the certificate against GitHub's current identity.
      const claimed = JSON.parse(Buffer.from(JSON.parse(envelope).message, 'base64').toString('utf8').split('\n')[1]) as Certificate;
      const repo = await resolvePublicRepository(claimed.repositoryId);
      const { verifyCertificate } = await import('./certificate');
      const verified = await verifyCertificate(envelope, { id: repo.id, ownerId: repo.owner.id }, snapshot);
      return announceIssuance(verified.payload, snapshot.certifierAccountId, token, envelope);
    }
    case 'sign-trust': {
      if (args.length !== 2 && args.length !== 3) throw new Error('sign-trust SNAPSHOT_JSON SIGNING_FINGERPRINT [DELEGATION_ENVELOPE]');
      const snapshot: TrustSnapshot = JSON.parse(await readFile(args[0], 'utf8'));
      const delegation = args[2] ? await readFile(args[2], 'utf8') : undefined;
      process.stdout.write(trustEnvelope(snapshot, signBytes(trustBytes(snapshot), args[1]), delegation));
      return;
    }
    case 'sign-trust-delegation': {
      if (args.length !== 2) throw new Error('sign-trust-delegation DELEGATION_JSON ROOT_FINGERPRINT');
      const delegation = JSON.parse(await readFile(args[0], 'utf8'));
      process.stdout.write(delegationEnvelope(delegation, signBytes(delegationBytes(delegation), args[1])));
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
      const envelope = await readFile(certificate, 'utf8');
      // Online consumers also confirm that the certificate is the current recorded issuance.
      const confirmation = repo && snapshot.certifierAccountId ? await confirmIssuance(githubReader(process.env.GITHUB_TOKEN),
        (await import('./certificate').then(module => module.verifyCertificate(envelope, { id: repo.id, ownerId: repo.owner.id }, snapshot))).payload,
        snapshot.certifierAccountId) : undefined;
      const acquired = await new PackageStore(home).acquireCertified(envelope,
        { id: Number(id), ownerId: repo?.owner.id ?? Number(ownerId) }, snapshot,
        payload => {
          if (!repo) throw new Error('Offline transfer unavailable');
          return loadCertifiedFiles(repo, payload);
        }, { offline });
      return { ...acquired, issuance: confirmation ?? (offline ? 'not checked offline' : 'no certification account in trust') };
    }
    case 'shadow-index': {
      if (args.length !== 3) throw new Error('shadow-index PINNED_ROOT SIGNED_TRUST STATE_DIRECTORY');
      const [root, signed, directory] = args;
      const { snapshot, freshness } = await checkpoint(root, signed, directory);
      if (freshness !== 'current') throw new Error('Index refresh requires fresh trust');
      const { index, diagnostics } = await incrementalCatalog(snapshot, directory);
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
      throw new Error('Expected discover, list, prepare, sign, announce, verify, consume or shadow-index');
  }
}
try {
  const result = await run();
  if (result !== undefined) console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Architecture v3 command failed');
  process.exitCode = 1;
}
