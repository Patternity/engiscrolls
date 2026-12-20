import { execFileSync } from 'node:child_process';
import { readFile, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { check, bounded } from './github';
import { assertPreferenceLocation, preferencesFor, preferencesHome, setPreference, type Preferences, type FeedbackMode } from './preferences';
import { publishProject, submitFeedback, type Feedback, type GitHubGateway, type Identity, type ProjectPlan } from './agent-actions';
import { inspectProject, prepareProject, projectGit, pushProject } from './project-source';
import type { Catalog } from '../src/model';
import { PackageStore } from './local-packages';
import { onboardingId } from '../src/resolution';
import { site } from '../src/community-model';

function gh<T>(args: string[], input?: unknown): T {
  return JSON.parse(execFileSync('gh', ['api', '--hostname', 'github.com', ...args], {
    input: input === undefined ? undefined : JSON.stringify(input), encoding: 'utf8',
    timeout: 30_000, maxBuffer: 3 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'],
  }));
}
const github: GitHubGateway = {
  read: async path => gh([path]),
  write: async (path, method, data) => gh([path, '--method', method, '--input', '-'], data),
  account: async () => gh<Identity>(['/user']),
};
async function confirm(message: string) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return false;
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try { return (await prompt.question(message + '\nType yes to confirm: ')).trim().toLowerCase() === 'yes'; }
  finally { prompt.close(); }
}

function option(args: string[], name: string) {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  check(args[index + 1] && !args[index + 1].startsWith('--'), `Missing ${name} value`);
  return args[index + 1];
}

async function verifiedReferences(refs: Feedback['scroll'][], localCatalog?: string) {
  const raw = localCatalog ? await readFile(localCatalog, 'utf8') : await bounded(new URL('catalog.json', site), 12 * 1024 * 1024);
  const catalog: Catalog = JSON.parse(raw);
  check(catalog.schemaVersion === 1 && Array.isArray(catalog.scrolls), 'Invalid trusted catalog');
  let history: { id: string; revision: string; approval?: string; source: { repositoryId: number; repository: string } }[] | undefined;
  for (const ref of refs) {
    const matches = (source: { repositoryId: number; repository: string }) =>
      source.repositoryId === ref.repositoryId &&
      source.repository.toLowerCase() === ('https://github.com/' + ref.repository).toLowerCase();
    const approved = catalog.scrolls.some(({ entry, approval }) =>
      approval && entry.id === ref.id && entry.source.revision === ref.revision && matches(entry.source));
    if (approved) continue;
    if (!localCatalog && !history) {
      const index = JSON.parse(await bounded(new URL('agent-only.json', site), 12 * 1024 * 1024));
      check(index.version === 1 && Array.isArray(index.history), 'Invalid trusted Agent Only index');
      history = index.history;
    }
    check(history?.some(record => record.approval && record.id === ref.id &&
      record.revision === ref.revision && matches(record.source)),
    'EngiScroll revision must match the published catalog, Agent Only history or a trusted retained catalog');
  }
}

async function main(args: string[]) {
  const [action, ...rest] = args;
  const home = preferencesHome();
  const project = realpath(resolve(option(rest, '--project') || process.cwd()));
  const workspace = await project;
  let workspaceRoot = workspace;
  try { workspaceRoot = projectGit(workspace, ['rev-parse', '--show-toplevel']).trim(); } catch { /* Outside a Git repository. */ }
  await assertPreferenceLocation(home, workspaceRoot);
  if (action === 'bootstrap') {
    const store = new PackageStore(home);
    const offline = rest.includes('--offline');
    const pinned = option(rest, '--onboarding-revision');
    const onboardingUrl = option(rest, '--onboarding-metadata');
    check(!onboardingUrl || pinned, 'An explicit Onboarding metadata URL needs its exact revision');
    const onboarding = onboardingUrl && !offline
      ? { ...await store.target(onboardingUrl, onboardingId, pinned!), freshness: 'pinned' }
      : await store.onboarding({ offline, revision: pinned });
    const targetUrl = option(rest, '--target');
    const id = option(rest, '--id');
    const revision = option(rest, '--revision');
    check(!id && !revision && !targetUrl || id && revision && (offline || targetUrl), 'Target resolution requires its EngiScroll ID and Git revision');
    const target = id && revision
      ? id === onboarding.id && revision === onboarding.revision ? onboarding : await store.target(targetUrl ?? '', id, revision, offline)
      : undefined;
    return { onboarding, target };
  }
  if (action === 'feedback' && !rest.includes('--allow-issues')) {
    const file = rest[0];
    check(file, 'Provide a feedback JSON draft');
    const report: Feedback = JSON.parse(await readFile(file, 'utf8'));
    return submitFeedback({ github, identity: { id: 0, login: '' }, mode: 'disabled', runtimeAllowed: false,
      report, confirm, remember: async () => undefined });
  }
  const identity = await github.account();
  const modes = await preferencesFor(home, identity.id);
  if (action === 'preferences') {
    const [operation, scope, value] = rest;
    if (operation === 'show' && rest.length === 1) return { account: identity, ...modes };
    check(scope === 'feedback' || scope === 'publication', 'Supply feedback or publication');
    check(operation === 'set' && rest.length === 3 || operation === 'revoke' && rest.length === 2, 'Use preferences show, set or revoke');
    check(await confirm(`Change ${scope} permission for @${identity.login} (GitHub ID ${identity.id}) to ${value ?? 'ask (revoke)'}?`), 'Preference change was declined');
    const current = await github.account();
    check(current.id === identity.id, 'Authenticated GitHub account changed');
    await setPreference(home, identity.id, scope as keyof Preferences, value as FeedbackMode | undefined);
    return { account: identity, ...await preferencesFor(home, identity.id) };
  }
  const file = rest[0];
  check(file && !file.startsWith('--'), 'Provide a JSON draft for feedback or publish');
  const raw = await readFile(file, 'utf8');
  check(Buffer.byteLength(raw) <= 64 * 1024, 'Agent draft exceeds size limit');
  if (action === 'feedback') {
    const report: Feedback = JSON.parse(raw);
    if (modes.feedback !== 'disabled') await verifiedReferences([report.scroll], option(rest, '--catalog'));
    return submitFeedback({ github, identity, mode: modes.feedback, runtimeAllowed: true, report, confirm,
      remember: () => setPreference(home, identity.id, 'feedback', 'automatic') });
  }
  check(action === 'publish' && rest.includes('--allow-publication'), 'Project publication needs the --allow-publication runtime option');
  const plan: ProjectPlan = JSON.parse(raw);
  check(Array.isArray(plan.scrolls), 'Provide EngiScroll references');
  await verifiedReferences(plan.scrolls, option(rest, '--catalog'));
  return publishProject({ github, identity, plan, preferences: modes.publication, runtimeAllowed: true, confirm,
    inspect: async () => inspectProject(workspaceRoot),
    prepare: head => prepareProject(workspaceRoot, head, plan),
    push: async (target, branch, head) => pushProject(workspaceRoot, target, branch, head) });
}

main(process.argv.slice(2)).then(result => console.log(JSON.stringify(result, null, 2))).catch(error => {
  // Child-process errors can include credentials or unreviewed output.
  console.error(error instanceof Error && !('stderr' in error) ? error.message : 'Git or GitHub operation failed; inspect local state before retrying.');
  process.exitCode = 1;
});
