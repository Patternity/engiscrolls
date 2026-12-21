import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Catalog, LegacyEntry } from '../src/model';
import { scroll } from './fixtures';
import { canSelfPublish } from '../scripts/policy';
import { buildCommunity, discoverProjects } from '../scripts/community';
import { attributionReadme, projectTopics, publishProject, submitFeedback, type Feedback,
  type GitHubGateway, type ProjectPlan } from '../scripts/agent-actions';
import { parsePreferences, preferencesFor, preferencesHome, setPreference } from '../scripts/preferences';
import { projectResults, scrollTopic, type CommunityRepo } from '../src/community-model';

const ref = { id: '123/demo', repository: 'example/demo', repositoryId: 456, revision: 'a'.repeat(40) };
const identity = { id: 123, login: 'example' };
const report: Feedback = { scroll: ref, category: 'defect', title: 'Verifier misses invalid input',
  reproduction: 'Supply the invalid example file.', environment: 'Node.js 22 on Linux',
  expected: 'Exit with an error.', observed: 'Exit code zero.', fingerprint: 'invalid-input-accepted',
  workaround: 'Use the explicit strict option.', verified: true, sanitized: true };

function gateway(options: { duplicate?: boolean; incomplete?: boolean; switchAccount?: boolean } = {}) {
  const calls: string[] = [];
  let reads = 0;
  let issueBody = '';
  const token: GitHubGateway = {
    account: async () => ++reads === 2 && options.switchAccount ? { id: 999, login: 'other' } : identity,
    read: async <T>(path: string) => {
      calls.push(path);
      let value;
      if (path === '/repositories/456' || path === '/repos/example/project') {
        value = { id: 456, full_name: path.endsWith('project') ? 'example/project' : 'example/demo',
          private: false, owner: identity, has_issues: true, default_branch: 'main' };
      } else if (path.endsWith('/topics')) value = { names: ['existing'] };
      else if (path.includes('/search/issues')) {
        value = { items: [], total_count: 0, incomplete_results: options.incomplete ?? false };
      } else value = options.duplicate ? [{ number: 8, title: report.title, body: '', pull_request: undefined }] : [];
      return value as T;
    },
    write: async <T>(path: string, method: 'POST' | 'PUT', body: unknown) => {
      calls.push(method + ' ' + path);
      if (path.endsWith('/issues')) issueBody = (body as { body: string }).body;
      return { number: 5 } as T;
    },
  };
  return { token, calls, issue: () => issueBody };
}

test('preferences are strict, revocable and scoped independently by account', async () => {
  const home = await mkdtemp(join(tmpdir(), 'engiscrolls-preferences-'));
  try {
    assert.deepEqual(await preferencesFor(home, 123), { feedback: 'ask', publication: 'ask' });
    await setPreference(home, 123, 'feedback', 'automatic');
    await setPreference(home, 123, 'publication', 'disabled');
    assert.deepEqual(await preferencesFor(home, 123), { feedback: 'automatic', publication: 'disabled' });
    assert.deepEqual(await preferencesFor(home, 124), { feedback: 'ask', publication: 'ask' });
    await setPreference(home, 123, 'feedback');
    assert.deepEqual(await preferencesFor(home, 123), { feedback: 'ask', publication: 'disabled' });
    assert.equal(parsePreferences('{"version":1,"accounts":{"123":{"feedback":"disabled","feedback":"automatic"}}}'), undefined);
    await writeFile(join(home, 'preferences.json'), '{"version":2}');
    assert.deepEqual(await preferencesFor(home, 123), { feedback: 'ask', publication: 'ask' });
    assert.equal(preferencesHome({ ENGISCROLLS_HOME: home }, 'linux', home), home);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test('EngiScroll Feedback asks, offers to remember, and obeys runtime and account boundaries', async () => {
  const normal = gateway();
  let asked = 0;
  let remembered = 0;
  const options = { github: normal.token, identity, report, mode: 'ask' as const, runtimeAllowed: true,
    confirm: async () => { asked++; return true; }, remember: async () => { remembered++; } };
  assert.equal((await submitFeedback(options)).status, 'submitted');
  assert.equal(asked, 2);
  assert.equal(remembered, 1);
  assert.match(normal.issue(), /a{40}[\s\S]*Environment[\s\S]*Verified workaround/);
  const automatic = gateway();
  assert.equal((await submitFeedback({ ...options, github: automatic.token, mode: 'automatic' })).status, 'submitted');
  assert.equal(asked, 2);
  for (const [mode, runtimeAllowed] of [['disabled', true], ['automatic', false]] as const) {
    const local = gateway();
    assert.equal((await submitFeedback({ ...options, github: local.token, mode, runtimeAllowed })).status, 'local');
    assert.deepEqual(local.calls, []);
  }
  const changed = gateway({ switchAccount: true });
  await assert.rejects(submitFeedback({ ...options, github: changed.token }), /account changed/);
  assert(!changed.calls.some(path => path.startsWith('POST ')));
  await assert.rejects(submitFeedback({ ...options, report: { ...report, environment: '/home/privateuser/work' } }), /privacy/);
});

test('EngiScroll Feedback checks existing Issues and fails closed on incomplete search', async () => {
  const dupe = gateway({ duplicate: true });
  const blocked = gateway({ incomplete: true });
  const settings = { identity, report, mode: 'automatic' as const, runtimeAllowed: true,
    confirm: async () => { throw new Error('unexpected confirmation'); }, remember: async () => undefined };
  assert.equal((await submitFeedback({ ...settings, github: dupe.token })).status, 'duplicate');
  assert(dupe.calls.some(path => path.includes('/search/issues')));
  await assert.rejects(submitFeedback({ ...settings, github: blocked.token }), /search is incomplete/);
  assert([...dupe.calls, ...blocked.calls].every(path => !path.startsWith('POST ')));
});

test('multi-EngiScroll project attribution and topic limits are deterministic', async () => {
  const long = '123/' + 'a'.repeat(65);
  const different = '123/' + 'a'.repeat(64) + 'b';
  assert.equal(await scrollTopic(ref.id), 'engiscroll-123-demo');
  assert.match(await scrollTopic(long), /^engiscroll-h-[a-f0-9]{36}$/);
  assert.equal(await scrollTopic(long), await scrollTopic(long));
  assert.notEqual(await scrollTopic(long), await scrollTopic(different));
  assert.deepEqual(await projectTopics(['existing'], [ref.id, ref.id]), ['existing', 'engiscrolls', 'engiscroll-123-demo']);
  await assert.rejects(projectTopics(Array.from({ length: 20 }, (_, i) => 'existing-' + i), [ref.id]), /topic limits/);
  const result = attributionReadme('# Example\n', [ref, { ...ref, id: long, revision: 'b'.repeat(40) }]);
  assert.match(result, /Built with EngiScrolls/);
  assert.match(result, /Engineering provenance/);
  assert.match(result, /a{40}/);
  assert.match(result, /b{40}/);
});

test('simulated project publication requires separate confirmation and leaves existing topics', async () => {
  const api = gateway();
  const plan: ProjectPlan = { name: 'project', mode: 'update', visibility: 'public', license: 'MIT',
    rightsReviewed: true, privacyReviewed: true, scrolls: [ref] };
  let prepared = 0;
  let pushed = 0;
  const options = { github: api.token, identity, plan, preferences: 'ask' as const, runtimeAllowed: true,
    inspect: async () => ref.revision, prepare: async () => { prepared++; return ref.revision; }, push: async () => { pushed++; } };
  assert.equal((await publishProject({ ...options, confirm: async () => false })).status, 'local');
  assert.equal(prepared, 0);
  assert.equal(pushed, 0);
  await assert.rejects(publishProject({ ...options, preferences: 'disabled', confirm: async () => true }), /disabled/);
  assert(!api.calls.some(path => path.startsWith('PUT ')));
  assert.equal((await publishProject({ ...options, confirm: async () => true })).status, 'published');
  assert.equal(prepared, 1);
  assert.equal(pushed, 1);
  assert(api.calls.includes('PUT /repos/example/project/topics'));
});

test('public GitHub snapshots resolve stable identities, associate projects and isolate failures', async () => {
  const catalog: Catalog = { schemaVersion: 1, scrolls: [scroll] };
  const untouched = JSON.stringify(catalog);
  const raw = { id: 456, full_name: 'example/project', private: false, owner: { id: 123 }, description: 'Build tool',
    language: 'TypeScript', stargazers_count: 20, forks_count: 3, updated_at: '2026-01-03T00:00:00Z',
    license: { spdx_id: 'MIT' }, topics: ['engiscrolls', 'engiscroll-123-demo'], has_issues: true, has_discussions: true };
  const read = async <T>(path: string) => {
    if (path.startsWith('/search')) return { items: [raw, { ...raw, private: true, id: 777 }], total_count: 3,
      incomplete_results: false } as T;
    if (path.startsWith('/user')) return { id: 123, login: 'renamed', type: 'User', public_repos: 8, followers: 2 } as T;
    return raw as T;
  };
  const now = new Date('2026-01-04T00:00:00Z');
  const snapshot = await buildCommunity(catalog, read, now);
  assert.equal(snapshot.generatedAt, now.toISOString());
  assert.equal(snapshot.projects.status, 'partial');
  assert.equal(snapshot.byScroll['123/demo'].projects.length, 1);
  assert.equal(snapshot.authors[123].login, 'renamed');
  assert.equal(snapshot.repos[456].stars, 20);
  assert.equal(snapshot.repos[456].forks, 3);
  assert.equal(snapshot.repos[456].discussions, true);
  assert.equal(projectResults(snapshot.projects.projects, 'build', 'TypeScript', 'stars').length, 1);
  assert.equal(projectResults(snapshot.projects.projects, 'irrelevant', '', 'name').length, 0);
  const limited = await buildCommunity(catalog, async () => { throw new Error('GitHub returned HTTP 429'); }, now);
  assert.equal(limited.projects.status, 'unavailable');
  assert.equal(limited.byScroll['123/demo'].status, 'unavailable');
  assert.deepEqual(limited.repos, {});
  assert(JSON.stringify(catalog) === untouched);
  assert.equal(canSelfPublish(123, []), false);
  assert.equal((await discoverProjects('engiscrolls', async <T>() => ({ items: [], total_count: 0 } as T))).status, 'available');
});

test('a preference change never replaces an unreadable file or bypasses an existing lock', async () => {
  const home = await mkdtemp(join(tmpdir(), 'engiscrolls-preferences-guard-'));
  try {
    const { mkdir, readFile } = await import('node:fs/promises');
    const future = '{"version":2,"accounts":{"124":{"feedback":"automatic"}}}\n';
    await writeFile(join(home, 'preferences.json'), future, { mode: 0o600 });
    await assert.rejects(setPreference(home, 123, 'feedback', 'disabled'), /invalid or unsupported/);
    assert.equal(await readFile(join(home, 'preferences.json'), 'utf8'), future);
    await rm(join(home, 'preferences.json'));
    await mkdir(join(home, 'preferences.lock'));
    await assert.rejects(setPreference(home, 123, 'feedback', 'disabled'), /preferences\.lock/);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test('repository popularity and author profiles cover scrolls beyond the bounded topic searches', async () => {
  const legacy = scroll.entry as LegacyEntry;
  const scrolls = Array.from({ length: 20 }, (_, index) => ({ ...scroll,
    entry: { ...legacy, id: `${1000 + index}/demo`, owner: { githubId: 1000 + index, login: 'owner-' + index },
      source: { ...legacy.source, repositoryId: 2000 + index } } }));
  const searches: string[] = [];
  const read = async <T>(path: string) => {
    if (path.startsWith('/search')) { searches.push(path); return { items: [], total_count: 0, incomplete_results: false } as T; }
    const user = /^\/user\/([0-9]+)$/.exec(path);
    if (user) return { id: Number(user[1]), login: 'owner-' + (Number(user[1]) - 1000), type: 'User', public_repos: 1, followers: 0 } as T;
    const id = Number(/^\/repositories\/([0-9]+)$/.exec(path)![1]);
    return { id, full_name: 'owner/repo-' + id, private: false, owner: { id: id - 1000 }, description: null, language: null,
      stargazers_count: 1, forks_count: 0, updated_at: '2026-01-03T00:00:00Z', license: null, has_issues: true } as T;
  };
  const snapshot = await buildCommunity({ schemaVersion: 1, scrolls }, read);
  assert.equal(Object.keys(snapshot.repos).length, 20);
  assert.equal(Object.keys(snapshot.authors).length, 20);
  assert.equal(Object.keys(snapshot.byScroll).length, 16);
  assert.equal(searches.length, 17);
});
