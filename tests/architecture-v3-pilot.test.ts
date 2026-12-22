import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createMessage, generateKey, readPrivateKey, sign } from 'openpgp';
import { gitTree } from './fixtures';
import { blobId, type TreeItem } from '../scripts/github';
import { certificateBytes, encodeCertificate, verifyCertificate, type TrustSnapshot } from '../scripts/v3/certificate';
import { prepareReviewedCertificate, prepareAutomatedCertificate, verifyPrepared } from '../scripts/v3/prepare';
import { issuanceText } from '../scripts/v3/certifier';
import { installCertificate } from '../scripts/v3/install';
import { acceptTrust, trustBytes, trustEnvelope } from '../scripts/v3/trust';
import { grantBytes, grantEnvelope } from '../scripts/v3/delegation';
import { refreshCatalog } from '../scripts/v3/refresh';
import { resolvePublicRepository, loadCertifiedFiles } from '../scripts/v3/source';
import { PackageStore } from '../scripts/local-packages';
import { mergeCertifiedCatalog } from '../src/certified-catalog';
import { agentPrompt } from '../src/resolution';

test('isolated Issue decision, source and issuer signatures, local placement, indexing and clean consumer', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'engiscroll-v3-pilot-'));
  const originalFetch = globalThis.fetch;
  try {
    async function key(name: string) {
      const pair = await generateKey({ type: 'ecc', curve: 'ed25519Legacy', userIDs: [{ name }] });
      const privateKey = await readPrivateKey({ armoredKey: pair.privateKey });
      return {
        publicKey: pair.publicKey, fingerprint: privateKey.getFingerprint().toUpperCase(),
        sign: async (bytes: Buffer) => sign({ message: await createMessage({ binary: bytes }), signingKeys: privateKey, detached: true }),
      };
    }
    const [author, issuer, root, delegated, automatic] = await Promise.all(['Author test', 'Issuer test', 'Root test', 'Delegate test', 'Automatic test'].map(key));
    const previous = new Date(Date.now() - 3_600_000).toISOString();
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const { sign: _, ...issuerPublic } = issuer;
    const { sign: __, ...delegatedPublic } = delegated;
    const { sign: ___, ...rootPublic } = root;
    const { sign: ____, ...automaticPublic } = automatic;
    const trust: TrustSnapshot = {
      version: 1, sequence: 10, generatedAt: previous, expiresAt: future,
      keys: [
        { ...issuerPublic, issuer: 'pilot', validFrom: previous, validUntil: future, levels: ['human-reviewed'] },
        { ...automaticPublic, issuer: 'automatic', validFrom: previous, validUntil: future, levels: ['automated-validation'], agentOnlyRepositoryIds: [321] },
        { ...delegatedPublic, issuer: 'delegator', validFrom: previous, validUntil: future, levels: [], grantAuthority: true },
      ], certificateRevocations: [], revisionRevocations: [], revokedGrants: [], certifierAccountId: 555,
    };
    const signedTrust = await root.sign(trustBytes(trust)).then(sig => trustEnvelope(trust, sig));
    const pinned = { ...rootPublic, minimumSequence: 10 };
    const home = join(temp, 'consumer');
    await acceptTrust(home, pinned, signedTrust);
    await assert.rejects(acceptTrust(home, { ...pinned, fingerprint: issuer.fingerprint }, signedTrust), /fingerprint/);
    const repository = { id: 321, full_name: 'fixture/demo', private: false, default_branch: 'main', owner: { id: 123, login: 'fixture', type: 'User' } };
    const bare = join(temp, 'author');
    await mkdir(bare);
    const git = (...args: string[]) => execFileSync('git', args, { cwd: bare, encoding: 'utf8' }).trim();
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Fixture author');
    git('config', 'user.email', 'fixture@example.invalid');
    git('config', 'commit.gpgsign', 'false');
    git('remote', 'add', 'origin', 'https://github.com/' + repository.full_name);
    const manifest = {
      $schema: 'https://patternity.github.io/engiscrolls/schemas/manifest/2.1.0/schema.json', schemaVersion: '2.1.0',
      id: 'demo', title: 'Certified pilot fixture', description: 'Inspect a fixture.', version: '1.0.0', license: 'MIT',
      authors: ['Fixture'], categories: ['Developer Tools'], type: 'Implementation', audience: 'general', authorship: 'human',
      entrypoints: { readme: 'README.md', scroll: 'SCROLL.md', skill: 'SKILL.md', agents: 'AGENTS.md' }, requirements: 'requirements.json',
    };
    const files = {
      'scroll.json': JSON.stringify(manifest),
      'requirements.json': JSON.stringify({
        $schema: 'https://patternity.github.io/engiscrolls/schemas/requirements/1.0.0/schema.json', schemaVersion: '1.0.0',
        operatingSystems: ['any'], architectures: ['any'], agentCapabilities: ['Inspect files'], tools: [], network: 'none',
      }),
      'README.md': '# Pilot fixture\n', 'SCROLL.md': '# Method\n', 'AGENTS.md': '# Scope\n', LICENSE: 'MIT',
      'SKILL.md': '---\nname: demo\ndescription: Inspect local fixture.\n---\n\nRead the method.\n',
    };
    for (const [file, content] of Object.entries(files)) await writeFile(join(bare, file), content);
    git('add', '.');
    git('commit', '-qm', 'Fixture source');
    const revision = git('rev-parse', 'HEAD');
    const checkedGitHub = new Map<string, () => unknown>();
    const tree = (items: TreeItem[]) => {
      const object = gitTree(items);
      checkedGitHub.set('trees/' + object.sha, () => object);
      return object.sha;
    };
    const blob = (path: string, value: string): TreeItem => {
      const bytes = Buffer.from(value);
      const sha = blobId(bytes);
      checkedGitHub.set('blobs/' + sha, () => ({ sha, size: bytes.length, encoding: 'base64', content: bytes.toString('base64') }));
      return { path, sha, type: 'blob', mode: '100644', size: bytes.length };
    };
    const gitTreeSha = tree(Object.entries(files).map(([path, value]) => blob(path, value)));
    assert.equal(gitTreeSha, git('rev-parse', 'HEAD^{tree}'));
    const payload = git('cat-file', 'commit', revision) + '\n';
    const signature = await author.sign(Buffer.from(payload));
    const verification = { verified: true, reason: 'valid', payload, signature };
    checkedGitHub.set('commits/' + revision, () => ({ sha: revision, tree: { sha: gitTreeSha }, verification }));
    const issue = {
      id: 17, issue_url: 'https://api.github.com/repos/Patternity/engiscrolls/issues/9',
      body: `EngiScrolls v3 decision: 321 123 123 ${revision} . human-reviewed`,
      user: { id: 49353940 }, created_at: previous, updated_at: previous,
    };
    let transfers = 0;
    const certificationIssue = { number: 9, title: 'EngiScrolls certification: 321', state: 'open' };
    const issuance: unknown[] = [];
    let automatedComment: unknown;
    const writes: { path: string; body: string }[] = [];
    globalThis.fetch = async (input, init) => {
      const { pathname } = new URL(String(input));
      if (init?.method) {
        writes.push({ path: init.method + ' ' + pathname, body: String(init.body ?? '') });
        return init.method === 'PUT' ? new Response(null, { status: 204 }) : Response.json({ number: 77, html_url: 'https://github.com/x#issuecomment-1' });
      }
      if (pathname === '/user') return Response.json({ id: 555 });
      if (pathname === '/repositories/321') return Response.json(repository);
      if (pathname === '/user/123' || pathname === '/users/fixture') return Response.json(repository.owner);
      if (pathname === '/users/fixture/gpg_keys') return Response.json([{ raw_key: author.publicKey }]);
      if (pathname === '/repos/Patternity/engiscrolls/issues/comments/17') return Response.json(issue);
      if (pathname === '/repos/Patternity/engiscrolls/issues/comments/2000') return Response.json({ ...issue, id: 2000,
        body: `EngiScrolls v3 decision: 321 123 123 ${revision} . human-reviewed` });
      if (pathname === '/repos/Patternity/engiscrolls/issues/9') return Response.json(certificationIssue);
      if (pathname === '/repos/Patternity/engiscrolls/issues/9/comments') return Response.json(issuance);
      if (pathname === '/user/555') return Response.json({ id: 555, login: 'patternity-certifier', type: 'User' });
      if (pathname === '/repos/Patternity/engiscrolls/issues') return Response.json([{ ...certificationIssue, user: { id: 555 } }]);
      if (pathname === '/repos/Patternity/engiscrolls/issues/comments/91') return Response.json(automatedComment);
      const gitPath = pathname.split('/git/')[1];
      if (gitPath && checkedGitHub.has(gitPath)) return Response.json(checkedGitHub.get(gitPath)!());
      return new Response('Not found', { status: 404 });
    };
    const prepared = await prepareReviewedCertificate({ repositoryId: 321, ownerId: 123, authorSignerId: 123,
      revision, packageRoot: '.', issuer: 'pilot', level: 'human-reviewed', decision: 'https://github.com/Patternity/engiscrolls/issues/9#issuecomment-17' });
    assert.equal(prepared.certificationIssue, 9);
    assert.equal(await verifyPrepared(prepared), prepared);
    await assert.rejects(verifyPrepared({ ...prepared, release: '9.9.9' }), /differs/);
    const envelope = await issuer.sign(certificateBytes(prepared)).then(sig => encodeCertificate(prepared, sig));
    // The certification account records issuance in the repository's Issue after placement.
    const recorded = new Date().toISOString();
    issuance.push({ id: 1000, user: { id: 555 }, body: issuanceText(prepared), created_at: recorded, updated_at: recorded },
      { id: 1001, user: { id: 42 }, body: issuanceText({ ...prepared, certificateId: 'f'.repeat(32) }), created_at: recorded, updated_at: recorded });
    await installCertificate(bare, 321, envelope, trust, true);
    git('add', '.engiscroll');
    git('commit', '-qm', 'Place certified records');
    const tip = git('rev-parse', 'HEAD');
    const directory = (path: string, sha: string): TreeItem => ({ path, sha, type: 'tree', mode: '040000' });
    const certs = tree([directory('demo', tree([blob('current.json', envelope), blob(revision + '.json', envelope)]))]);
    const tipTree = tree([...Object.entries(files).map(([path, value]) => blob(path, value)),
      directory('.engiscroll', tree([directory('certificates', certs)]))]);
    assert.equal(tipTree, git('rev-parse', 'HEAD^{tree}'));
    checkedGitHub.set('ref/heads/main', () => ({ object: { sha: tip, type: 'commit' } }));
    checkedGitHub.set('commits/' + tip, () => ({ sha: tip, tree: { sha: tipTree } }));

    const state = join(temp, 'index');
    const candidate = { id: 321, full_name: repository.full_name, created_at: previous, stargazers_count: 7 };
    const scope = (candidates: typeof candidate[], complete = true) => ({ candidates, complete, issues: complete ? [] : ['listing interrupted'] });
    const result = await refreshCatalog({ scope: scope([candidate]), trust, directory: state });
    assert.equal(result.index.cards.length, 1);
    // An interrupted starred listing keeps the last verified state; a complete one defines the scope.
    const partial = await refreshCatalog({ scope: scope([], false), trust, directory: state });
    assert.equal(partial.index.cards.length, 1);
    assert.equal(partial.index.discoveryComplete, false);
    const later = new Date().toISOString();
    issuance.push({ id: 1002, user: { id: 555 }, body: issuanceText({ ...prepared, certificateId: 'e'.repeat(32) }), created_at: later, updated_at: later });
    const rolledBack = await refreshCatalog({ scope: scope([candidate]), trust, directory: state });
    assert.equal(rolledBack.index.cards.length, 0);
    assert.ok(rolledBack.diagnostics.some(item => /superseded/.test(item)));
    issuance.pop();
    assert.equal((await refreshCatalog({ scope: scope([candidate]), trust, directory: state })).index.cards.length, 1);
    // Unattended certification: a maintainer decision comment is the only human step.
    const { certifyPending } = await import('../scripts/v3/certify');
    const { issuanceText: line } = await import('../scripts/v3/certifier');
    issuance.push({ ...issue, id: 2000, body: `EngiScrolls v3 decision: 321 123 123 ${revision} . human-reviewed` });
    const unattended = await certifyPending({ trust, token: 'certifier', issuer: 'pilot',
      sign: async payload => encodeCertificate(payload, await issuer.sign(certificateBytes(payload))) });
    assert.deepEqual(unattended.failed, []);
    assert.equal(unattended.certified.length, 1);
    const recordWrite = writes.find(item => item.path === 'POST /repos/Patternity/engiscrolls/issues/9/comments')!;
    const recordBody = JSON.parse(recordWrite.body).body as string;
    const issuedEnvelope = /```json\n(.*)\n```/.exec(recordBody)![1] + '\n';
    const issuedPayload = (await verifyCertificate(issuedEnvelope, { id: 321, ownerId: 123 }, trust)).payload;
    assert.equal(recordBody.split('\n')[0], line(issuedPayload));
    assert.equal(issuedPayload.decision, 'https://github.com/Patternity/engiscrolls/issues/9#issuecomment-2000');
    assert.ok(writes.some(item => item.path === 'PUT /user/starred/fixture/demo'));
    issuance.push({ id: 2001, user: { id: 555 }, body: recordBody, created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
    const writesBefore = writes.length;
    assert.deepEqual((await certifyPending({ trust, token: 'certifier', issuer: 'pilot', sign: async () => { throw new Error('unexpected'); } })).certified, []);
    assert.equal(writes.length, writesBefore, 'a recorded decision is not certified twice');
    // The index takes the Issue-delivered envelope even without repository placement.
    const issuedIndex = await refreshCatalog({ scope: scope([candidate]), trust, directory: join(temp, 'index-issued') });
    assert.deepEqual(issuedIndex.index.cards.map(card => card.inventorySha256), [issuedPayload.inventorySha256]);
    assert.equal(issuedIndex.index.cards[0].envelope, issuedEnvelope);
    issuance.splice(issuance.findIndex(item => (item as { id: number }).id === 2000), 2);
    // Regression: a transient outage of the issuance history keeps the last verified card.
    const outage = globalThis.fetch;
    globalThis.fetch = async (input, init) => new URL(String(input)).pathname.endsWith('/issues/9/comments')
      ? new Response('{}', { status: 503 }) : outage(input, init);
    const during = await refreshCatalog({ scope: scope([candidate]), trust, directory: state });
    globalThis.fetch = outage;
    assert.equal(during.index.cards.length, 1, 'transient failure must not erase the verified record');
    assert.ok(during.diagnostics.some(item => /keeping the last verified state/.test(item)));
    const unstarred = await refreshCatalog({ scope: scope([]), trust, directory: state });
    assert.equal(unstarred.index.cards.length, 0);
    assert.ok(unstarred.diagnostics.some(item => /no longer starred/.test(item)));
    const catalog = mergeCertifiedCatalog({ schemaVersion: 1, scrolls: [] }, result.index);
    const prompt = agentPrompt(catalog.scrolls[0], 'https://patternity.github.io/engiscrolls/');
    assert.match(prompt, /Inventory SHA-256:/);
    assert.ok(prompt.includes(prepared.revision) && prompt.includes(prepared.inventorySha256));
    const store = new PackageStore(home);
    const repo = await resolvePublicRepository(321);
    const afterPlacement = await loadCertifiedFiles(repo, { ...prepared, revision: tip });
    assert.equal(afterPlacement.has('.engiscroll/certificates/demo/current.json'), false);
    assert.deepEqual([...afterPlacement.keys()].sort(), Object.keys(files).sort());
    const installed = await store.acquireCertified(envelope, { id: 321, ownerId: 123 }, trust, async approved => {
      transfers++;
      return loadCertifiedFiles(repo, approved);
    });
    assert.equal(installed.reused, false);
    assert.equal((await store.acquireCertified(envelope, { id: 321, ownerId: 123 }, trust, async () => {
      throw new Error('Already cached');
    }, { offline: true })).reused, true);
    assert.equal(transfers, 1);

    const update = { ...trust, sequence: 11, certificateRevocations: [prepared.certificateId] };
    const signedUpdate = await root.sign(trustBytes(update)).then(sig => trustEnvelope(update, sig));
    await acceptTrust(home, pinned, signedUpdate);
    await assert.rejects(acceptTrust(home, pinned, signedTrust), /rollback/);
    await assert.rejects(store.acquireCertified(envelope, { id: 321, ownerId: 123 }, update, async () => new Map()), /revoked/);
    const equivocation = { ...update, certificateRevocations: [] };
    const reusedSequence = await root.sign(trustBytes(equivocation)).then(sig => trustEnvelope(equivocation, sig));
    await assert.rejects(acceptTrust(home, pinned, reusedSequence), /replacement/);
    const badRevocationUpdate = { ...equivocation, sequence: 12 };
    const dropped = await root.sign(trustBytes(badRevocationUpdate)).then(sig => trustEnvelope(badRevocationUpdate, sig));
    await assert.rejects(acceptTrust(home, pinned, dropped), /removed a revocation/);
    const rotated = { ...update, sequence: 12, keys: update.keys.map(key => key.issuer === 'pilot'
      ? { ...key, revoked: true } : key) };
    const rotation = await root.sign(trustBytes(rotated)).then(sig => trustEnvelope(rotated, sig));
    assert.equal((await acceptTrust(home, pinned, rotation)).snapshot.sequence, 12);
    assert.equal((await acceptTrust(home, pinned)).freshness, 'offline');
    const revoked = await refreshCatalog({ scope: scope([candidate]), trust: update, directory: state });
    assert.equal(revoked.index.cards.length, 0);
    assert.equal((await refreshCatalog({ scope: scope([], false), trust: update, directory: state })).index.cards.length, 0);

    const grant = { version: 1 as const, id: 'a'.repeat(32), scrollId: '123/demo', ownerId: 123,
      repositoryId: 321, contributorId: 123, issuer: 'delegator', authorship: 'agent' as const, validFrom: previous, validUntil: future };
    const delegation = await delegated.sign(grantBytes(grant)).then(sig => grantEnvelope(grant, sig));
    await assert.rejects(prepareAutomatedCertificate({ issue: 9, comment: 91, revision, packageRoot: '.', issuer: 'pilot', delegation },
      { ...trust, revokedGrants: [grant.id] }), /revoked/i);

    repository.full_name = 'fixture/ngscroll-ai-demo';
    const agentFiles = { ...files, 'scroll.json': JSON.stringify({ ...manifest, audience: 'agent-only', authorship: 'agent' }) };
    const agentTree = tree(Object.entries(agentFiles).map(([path, value]) => blob(path, value)));
    const agentRevision = 'a'.repeat(40);
    const agentPayload = `tree ${agentTree}\n\nFixture Agent Only source\n`;
    const agentSignature = await author.sign(Buffer.from(agentPayload));
    checkedGitHub.set('commits/' + agentRevision, () => ({ sha: agentRevision, tree: { sha: agentTree },
      verification: { verified: true, reason: 'valid', payload: agentPayload, signature: agentSignature } }));
    automatedComment = { id: 91, issue_url: 'https://api.github.com/repos/Patternity/engiscrolls/issues/9', user: { id: 123 },
      body: `EngiScrolls v3 automated request: 321 ${agentRevision} . ${grant.id}`, created_at: previous, updated_at: previous };
    const candidatePayload = await prepareAutomatedCertificate({ issue: 9, comment: 91, revision: agentRevision, packageRoot: '.',
      issuer: 'automatic', delegation }, trust);
    const agentEnvelope = await automatic.sign(certificateBytes(candidatePayload)).then(sig => encodeCertificate(candidatePayload, sig));
    assert.equal((await verifyCertificate(agentEnvelope, { id: 321, ownerId: 123 }, trust)).payload.level, 'automated-validation');
    const upgraded = { ...candidatePayload, level: 'human-reviewed' as const };
    const upgradedEnvelope = await automatic.sign(certificateBytes(upgraded)).then(sig => encodeCertificate(upgraded, sig));
    await assert.rejects(verifyCertificate(upgradedEnvelope, { id: 321, ownerId: 123 }, trust), /issuer/);
    await assert.rejects(verifyCertificate(agentEnvelope, { id: 321, ownerId: 123 },
      { ...trust, revokedGrants: [grant.id] }), /revoked/i);
    if (process.env.ENGISCROLLS_PILOT_CATALOG) {
      await writeFile(process.env.ENGISCROLLS_PILOT_CATALOG, JSON.stringify(result.index) + '\n');
    }
  } finally {
    globalThis.fetch = originalFetch;
    await rm(temp, { recursive: true, force: true });
  }
});
