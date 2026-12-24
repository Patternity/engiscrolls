import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { signBytes } from './sign';
import { preferencesHome } from '../preferences';
import { decide } from './decide';
import { deliver, existingCertificate, issueCertificate, repositoryToken, requesterIsAdmin } from './deliver';
import { cleanup, moderate, pending, reply, replyThrottled, screen, type Accepted, type IntakeConfig, type TrustContent } from './intake';
import { consume, acceptTrust } from './consume';
import { request } from './http';
import { appendLog } from '../v32/log';
import { logEntry } from '../../src/v32/catalog-index';
import { canonical, delegationDomain, trustAuthority, trustBytes, trustEnvelope, type TrustRoot, type TrustSnapshot2 } from '../../src/v31/core';

const env = (name: string) => { const value = process.env[name]; if (!value) throw new Error(`${name} is required`); return value; };
const json = async <T>(path: string) => JSON.parse(await readFile(path, 'utf8')) as T;
const pinnedRoot = async (): Promise<TrustRoot> => json(new URL('../trust/v31-root.json', import.meta.url).pathname);
const intake = (): IntakeConfig => ({ repository: env('ENGISCROLLS_INTAKE_REPOSITORY'), repositoryId: Number(env('ENGISCROLLS_INTAKE_REPOSITORY_ID')),
  issue: Number(env('ENGISCROLLS_INTAKE_ISSUE')), deleteCommands: process.env.ENGISCROLLS_INTAKE_DELETE_COMMANDS === 'true', ttlHours: 24,
  perSenderPerHour: 5, perTargetPerHour: 3 });
// CI keeps no state between runs; each stage authenticates fresh trust in a private temporary home.
const freshTrust = async (): Promise<TrustSnapshot2> => {
  const root = await pinnedRoot();
  return (await acceptTrust(env('ENGISCROLLS_STATE'), root, (await request(root.snapshotUrl, { max: 1024 * 1024 })).bytes.toString('utf8'))).snapshot;
};

const [command, ...args] = process.argv.slice(2);
async function run(): Promise<unknown> {
  switch (command) {
    case 'screen': return screen(await json(args[0]), intake(), env('GITHUB_TOKEN'));
    case 'recover': return pending(intake(), env('GITHUB_TOKEN'));
    case 'cleanup': return cleanup(intake(), env('GITHUB_TOKEN'), Number(env('ENGISCROLLS_BOT_ID')));
    case 'notify-throttled': {
      const items = await json<{ throttled: Accepted; retryAt: string }[]>(args[0]);
      for (const item of items.slice(0, 20)) await replyThrottled(intake(), env('GITHUB_TOKEN'), item);
      return { notified: items.length };
    }
    case 'authorize': {
      // Holds only the App key: mints a metadata-read token for the target and reads the requester's role.
      const accepted = await json<Accepted>(args[0]);
      const app = { appId: Number(env('ENGISCROLLS_APP_ID')), privateKey: await readFile(env('ENGISCROLLS_APP_KEY_FILE'), 'utf8') };
      // A read-only workflow token avoids the shared anonymous limit of hosted runners.
      const repo = (await (await import('./http')).api(`/repositories/${accepted.request.repositoryId}`, { token: process.env.GITHUB_TOKEN }))
        .json<{ full_name: string; owner: { id: number } }>();
      const token = await repositoryToken(app, repo.full_name, accepted.request.repositoryId, repo.owner.id, { metadata: 'read' });
      return { requestId: accepted.requestId, repositoryId: accepted.request.repositoryId, requesterId: accepted.requester.id,
        installed: Boolean(token), admin: token ? await requesterIsAdmin(token, repo.full_name, repo.owner.id, accepted.requester) : false };
    }
    case 'decide-sign': {
      // The signing stage repeats the whole decision; it never signs prepared JSON from elsewhere.
      const accepted = await json<Accepted>(args[0]);
      const authority = args[1] ? await json<{ requestId: string; repositoryId: number; requesterId: number; installed: boolean; admin: boolean; failed?: boolean }>(args[1]) : undefined;
      if (authority && (authority.requestId !== accepted.requestId || authority.repositoryId !== accepted.request.repositoryId || authority.requesterId !== accepted.requester.id)) {
        throw new Error('Authorization result belongs to another request');
      }
      if (authority?.failed) return { state: 'retry', code: 'authorization-unavailable', message: 'GitHub was temporarily unavailable while the requester role was checked.', fix: 'Post the same command again later.' };
      if (authority && !authority.installed) return { state: 'invalid', code: 'app-missing', message: 'The EngiScrolls GitHub App is not installed for this repository.', fix: 'Install the App for this repository and request again.' };
      const trust = await freshTrust();
      const repo = (await (await import('./http')).api(`/repositories/${accepted.request.repositoryId}`, { token: process.env.GITHUB_TOKEN }))
        .json<{ full_name: string; owner: { id: number } }>();
      const existing = await existingCertificate(accepted.request, repo.full_name, repo.owner.id, trust);
      if (existing) return { state: 'signed', envelope: existing.envelope, payload: existing.payload, fullName: repo.full_name, reused: existing.ref };
      const outcome = await decide({ ...accepted, trust, issuer: env('ENGISCROLLS_V31_ISSUER'), token: process.env.GITHUB_TOKEN, requesterIsAdmin: authority?.admin });
      if (outcome.state !== 'issue') return outcome;
      const fingerprint = env('ENGISCROLLS_V31_ISSUER_FINGERPRINT');
      const envelope = await issueCertificate(outcome, async bytes => signBytes(Buffer.from(bytes), fingerprint), trust);
      return { state: 'signed', envelope, payload: outcome.payload, fullName: outcome.fullName };
    }
    case 'deliver': {
      const accepted = await json<Accepted>(args[0]);
      const signed = await json<{ state: string; envelope: string; payload: any; fullName: string; code?: string; message?: string; fix?: string }>(args[1]);
      const config = intake();
      if (signed.state !== 'signed') {
        await reply(config, env('GITHUB_TOKEN'), accepted, signed.state, `${signed.code}: ${signed.message} ${signed.fix ?? ''}`.trim());
        return signed;
      }
      const app = { appId: Number(env('ENGISCROLLS_APP_ID')), privateKey: await readFile(env('ENGISCROLLS_APP_KEY_FILE'), 'utf8') };
      // 3.2: with an index repository configured, every certificate is logged before it reaches the author.
      const indexRepository = Number(process.env.ENGISCROLLS_INDEX_REPOSITORY_ID) || undefined;
      const recordIssuance = indexRepository ? async ({ nodeId }: { nodeId: string }) =>
        appendLog(app, indexRepository, await logEntry(signed.payload, signed.envelope, nodeId), process.env.GITHUB_TOKEN) : undefined;
      const result = await deliver({ request: accepted.request, envelope: signed.envelope, payload: signed.payload, fullName: signed.fullName,
        requestId: accepted.requestId, requester: accepted.requester, freshTrust, app, recordIssuance });
      await reply(config, env('GITHUB_TOKEN'), accepted, result.state, 'pullRequest' in result ? result.pullRequest : result.message);
      return result;
    }
    case 'moderate': {
      const content = await json<any>(args[0]);
      const change = await json<any>(args[1]);
      const moderators = env('ENGISCROLLS_MODERATORS').split(',').map(Number);
      return moderate(content, change, Number(env('ENGISCROLLS_ACTOR_ID')), moderators);
    }
    case 'prepare-delegation': {
      // Unsigned delegation for the offline root; the owner signs it with sign-delegation.
      const [contentPath, snapshotFingerprint, snapshotKeyPath, days] = args;
      const content = await json<TrustContent>(contentPath);
      const now = Math.floor(Date.now() / 1000) * 1000;
      if (!/^[A-F0-9]{40}$/.test(snapshotFingerprint) || !(Number(days) > 0 && Number(days) <= 400)) throw new Error('prepare-delegation CONTENT SNAPSHOT_FINGERPRINT SNAPSHOT_PUBLIC_KEY DAYS(1-400)');
      return { version: 1, generatedAt: new Date(now).toISOString(), expiresAt: new Date(now + Number(days) * 86400_000).toISOString(),
        authority: await trustAuthority(content), keys: [{ fingerprint: snapshotFingerprint, publicKey: await readFile(snapshotKeyPath, 'utf8') }] };
    }
    case 'sign-delegation': {
      // Run by the owner with the offline root keyring; signs exactly the prepared delegation.
      const [delegationPath, rootFingerprint] = args;
      const delegation = await json<Record<string, unknown>>(delegationPath);
      const bytes = Buffer.from(delegationDomain + canonical(delegation) + '\n');
      process.stdout.write(JSON.stringify({ message: bytes.toString('base64'), signature: signBytes(bytes, rootFingerprint) }) + '\n');
      return;
    }
    case 'sign-trust': {
      const [contentPath, sequence, fingerprint, delegationPath] = args;
      const now = Math.floor(Date.now() / 1000) * 1000;
      const snapshot: TrustSnapshot2 = { ...(await json<any>(contentPath)), version: 2, sequence: Number(sequence),
        generatedAt: new Date(now).toISOString(), expiresAt: new Date(now + 7 * 86400_000).toISOString() };
      const delegation = delegationPath ? await readFile(delegationPath, 'utf8') : undefined;
      process.stdout.write(trustEnvelope(snapshot, signBytes(Buffer.from(trustBytes(snapshot)), fingerprint), delegation));
      return;
    }
    case 'consume': {
      // consume REPOSITORY_ID PACKAGE_ROOT (CERTIFICATE_COMMIT CERTIFICATE_SHA256 | latest) [--offline]
      const offline = args.includes('--offline');
      const [repositoryId, packageRoot, commit, digest] = args.filter(arg => arg !== '--offline');
      return consume({ repositoryId: Number(repositoryId), packageRoot, certificateCommit: commit === 'latest' ? undefined : commit,
        certificateSha256: commit === 'latest' ? undefined : digest, home: preferencesHome(process.env, process.platform, homedir()),
        root: await pinnedRoot(), offline, token: process.env.GITHUB_TOKEN });
    }
    default: throw new Error('Expected screen, recover, cleanup, decide-sign, deliver, moderate, sign-trust or consume');
  }
}
run().then(result => { if (result !== undefined) console.log(JSON.stringify(result, null, 2)); })
  .catch(error => { console.error(error instanceof Error ? error.message : 'EngiScrolls 3.1 command failed'); process.exitCode = 1; });
