import { createHash, createVerify } from 'node:crypto';
import { zipSync } from 'fflate';
import { createMessage, readPrivateKey, sign } from 'openpgp';
import { blobId } from '../../scripts/github';

/**
 * Deterministic in-memory GitHub for EngiScrolls tests: REST, raw, codeload
 * archives, Search, the GraphQL repository reads of the 3.2 reconciler,
 * GitHub App installation tokens and one intake Issue. Every request is
 * recorded with its method and URL.
 */
interface Commit { sha: string; tree: string; files: Map<string, Buffer>; modes: Map<string, string>; payload: string; signature: string | null; parents: string[] }
interface Repo {
  id: number; name: string; ownerId: number; private: boolean; defaultBranch: string; topics: string[]; stars: number;
  branches: Map<string, string>; admins: Set<number>; writers: Set<number>; installation?: { id: number; appId: number };
  pulls: { number: number; head: string; base: string; state: 'open' | 'closed'; merged_at: string | null; title: string; body: string }[];
}
interface User { id: number; login: string; type: 'User' | 'Organization' | 'Bot'; keys: string[]; privateKey?: string }
interface IssueComment { id: number; body: string; user: User; created_at: string; updated_at: string }

const sha1 = (text: string) => createHash('sha1').update(text).digest('hex');

export class GitHubSim {
  users = new Map<number, User>();
  repos = new Map<number, Repo>();
  commits = new Map<string, Commit>();
  intake: IssueComment[] = [];
  calls: string[] = [];
  tokens = new Map<string, { repositoryIds: number[]; permissions: Record<string, string> }>();
  files = new Map<string, string>();
  appPublicKey?: string;
  failures = new Map<string, number>();
  private counter = 7000;
  constructor(readonly intakeRepositoryId = 1, readonly intakeIssue = 100) {}

  user(id: number, login: string, type: User['type'] = 'User', keys: string[] = [], privateKey?: string) {
    this.users.set(id, { id, login, type, keys, privateKey });
    return this.users.get(id)!;
  }
  owner(repo: Repo) { return this.users.get(repo.ownerId)!; }
  fullName(repo: Repo) { return `${this.owner(repo).login}/${repo.name}`; }
  byName(fullName: string) { return [...this.repos.values()].find(repo => this.fullName(repo).toLowerCase() === fullName.toLowerCase()); }

  repo(id: number, ownerId: number, name: string, options: Partial<Repo> = {}) {
    const repo: Repo = { id, name, ownerId, private: false, defaultBranch: 'main', topics: ['engiscroll'], stars: 0, branches: new Map(),
      admins: new Set(), writers: new Set(), pulls: [], ...options };
    this.repos.set(id, repo);
    return repo;
  }

  /** Creates a commit on a branch; `signer` signs it with a real OpenPGP key registered for that user. */
  async commit(repo: Repo, files: Record<string, string | Buffer>, signer?: number, branch = repo.defaultBranch, modes: Record<string, string> = {}) {
    const map = new Map(Object.entries(files).map(([path, value]) => [path, Buffer.isBuffer(value) ? value : Buffer.from(value)]));
    const tree = sha1([...map].map(([path, bytes]) => path + ':' + blobId(bytes)).sort().join('\n'));
    const parent = repo.branches.get(branch);
    const payload = `tree ${tree}\n${parent ? 'parent ' + parent + '\n' : ''}author fixture\n\ncommit ${++this.counter}\n`;
    let signature: string | null = null;
    if (signer) {
      const key = await readPrivateKey({ armoredKey: this.users.get(signer)!.privateKey! });
      signature = await sign({ message: await createMessage({ binary: Buffer.from(payload) }), signingKeys: key, detached: true }) as string;
    }
    const sha = sha1(payload + (signature ?? ''));
    this.commits.set(sha, { sha, tree, files: map, modes: new Map(Object.entries(modes)), payload, signature, parents: parent ? [parent] : [] });
    repo.branches.set(branch, sha);
    return sha;
  }

  /** Every commit reachable from `sha`, including itself. */
  history(sha: string) {
    const seen = new Set<string>();
    const queue = [sha];
    while (queue.length) {
      const next = queue.pop()!;
      if (seen.has(next) || !this.commits.has(next)) continue;
      seen.add(next);
      queue.push(...this.commits.get(next)!.parents);
    }
    return seen;
  }

  merge(repo: Repo, number: number) {
    const pull = repo.pulls.find(item => item.number === number)!;
    const head = this.commits.get(repo.branches.get(pull.head)!)!;
    const sha = sha1(head.sha + 'merge');
    // A merge commit made by GitHub: the head's files, both parents, no author signature.
    this.commits.set(sha, { ...head, sha, signature: null, parents: [repo.branches.get(pull.base)!, head.sha] });
    repo.branches.set(pull.base, sha);
    Object.assign(pull, { state: 'closed', merged_at: new Date().toISOString() });
  }

  comment(user: User, body: string) {
    const now = new Date().toISOString();
    const item = { id: ++this.counter, body, user, created_at: now, updated_at: now };
    this.intake.push(item);
    return { action: 'created', repository: { id: this.intakeRepositoryId }, issue: { number: this.intakeIssue },
      comment: { ...item, user: { id: user.id, login: user.login, type: user.type } }, sender: { id: user.id } };
  }

  private apiRepo(repo: Repo) {
    return { id: repo.id, node_id: `R_sim${repo.id}`, name: repo.name, full_name: this.fullName(repo), private: repo.private, default_branch: repo.defaultBranch,
      stargazers_count: repo.stars, topics: repo.topics, owner: { id: repo.ownerId, login: this.owner(repo).login, type: this.owner(repo).type } };
  }

  private commentJson(item: IssueComment) {
    return { id: item.id, body: item.body, created_at: item.created_at, updated_at: item.updated_at,
      issue_url: `https://api.github.com/repos/Patternity/engiscrolls/issues/${this.intakeIssue}`, user: { id: item.user.id, login: item.user.login, type: item.user.type } };
  }

  private auth(headers: Headers) {
    const value = headers.get('authorization')?.replace(/^Bearer /, '');
    if (!value) return undefined;
    if (value.split('.').length === 3) {
      const [head, body, signature] = value.split('.');
      const ok = this.appPublicKey && createVerify('RSA-SHA256').update(`${head}.${body}`).verify(this.appPublicKey, Buffer.from(signature, 'base64url'));
      return ok ? { app: true as const } : { invalid: true as const };
    }
    return this.tokens.has(value) ? { token: this.tokens.get(value)! } : { invalid: true as const };
  }

  /**
   * The reconciler's repository query: aliased `node(id:)` reads with one
   * `object(expression: "HEAD:<path>")` per package root. Unknown and private
   * nodes resolve to null with a NOT_FOUND error, as on GitHub.
   */
  graphql(body: { query: string; variables: Record<string, string> }) {
    const data: Record<string, unknown> = {};
    const errors: { type: string; message: string }[] = [];
    for (const [, alias, variable] of body.query.matchAll(/(r\d+): node\(id: \$(r\d+)\)/g)) {
      const id = /^R_sim(\d+)$/.exec(body.variables[variable] ?? '');
      const repo = id ? this.repos.get(Number(id[1])) : undefined;
      if (!repo || repo.private) { data[alias] = null; errors.push({ type: 'NOT_FOUND', message: `Could not resolve ${body.variables[variable]}` }); continue; }
      const head = repo.branches.get(repo.defaultBranch);
      const files = head ? this.commits.get(head)?.files : undefined;
      const owner = this.owner(repo);
      const node: Record<string, unknown> = { id: `R_sim${repo.id}`, databaseId: repo.id, nameWithOwner: this.fullName(repo), isPrivate: repo.private,
        stargazerCount: repo.stars, createdAt: '2026-01-01T00:00:00Z', owner: { login: owner.login, databaseId: owner.id },
        defaultBranchRef: head ? { name: repo.defaultBranch, target: { oid: head } } : null,
        repositoryTopics: { nodes: repo.topics.map(name => ({ topic: { name } })) } };
      for (const [, file, expression] of body.query.matchAll(new RegExp(`(${alias}c\\d+): object\\(expression: "HEAD:([^"]+)"\\)`, 'g'))) {
        const bytes = files?.get(expression);
        node[file] = bytes ? { oid: blobId(bytes) } : null;
      }
      data[alias] = node;
    }
    return errors.length ? { data, errors } : { data };
  }

  fetch = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const method = (init.method ?? 'GET').toUpperCase();
    this.calls.push(`${method} ${url.hostname}${url.pathname}${url.search}`);
    const failure = this.failures.get(url.hostname + url.pathname);
    if (failure) return new Response('{}', { status: failure, headers: failure === 403 ? { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.ceil(Date.now() / 1000) + 30) } : {} });
    const headers = new Headers(init.headers);
    const ok = (value: unknown, status = 200) => Response.json(value, { status });
    const missing = () => new Response('{"message":"Not Found"}', { status: 404 });
    if (url.hostname === 'raw.githubusercontent.com') {
      if (this.files.has(url.pathname)) return new Response(this.files.get(url.pathname));
      const [, owner, name, ...parts] = url.pathname.split('/');
      const repo = this.byName(`${owner}/${name}`);
      let ref = parts[0];
      let rest = parts.slice(1);
      if (ref === 'refs' && parts[1] === 'heads' && repo) {
        const tail = parts.slice(2).join('/');
        const branch = [...repo.branches.keys()].sort((a, b) => b.length - a.length).find(item => tail.startsWith(item + '/'));
        ref = branch ?? '';
        rest = branch ? tail.slice(branch.length + 1).split('/') : [];
      }
      const sha = repo && (ref === 'HEAD' ? repo.branches.get(repo.defaultBranch) : repo.branches.get(ref) ?? ref);
      const file = sha && this.commits.get(sha)?.files.get(rest.join('/'));
      return file ? new Response(new Uint8Array(file)) : missing();
    }
    if (url.hostname === 'codeload.github.com') {
      const [, owner, name, kind, sha] = url.pathname.split('/');
      const repo = this.byName(`${owner}/${name}`);
      const commit = this.commits.get(sha);
      if (!repo || kind !== 'zip' || !commit) return missing();
      return new Response(zipSync(Object.fromEntries([...commit.files].map(([path, bytes]) => [`${repo.name}-${sha}/${path}`, bytes]))));
    }
    let path = url.pathname;
    const auth = this.auth(headers);
    if (path === '/graphql' && method === 'POST') return ok(this.graphql(JSON.parse(String(init.body))));
    if (auth && 'invalid' in auth) return ok({ message: 'Bad credentials' }, 401);
    let m: RegExpExecArray | null;
    if ((m = /^\/repositories\/(\d+)$/.exec(path))) { const repo = this.repos.get(Number(m[1])); return repo && !repo.private ? ok(this.apiRepo(repo)) : missing(); }
    // GitHub serves every repository route by numeric ID as well.
    if ((m = /^\/repositories\/(\d+)(\/.+)$/.exec(path))) {
      const repo = this.repos.get(Number(m[1]));
      if (!repo) return missing();
      path = `/repos/${this.fullName(repo)}${m[2]}`;
    }
    if ((m = /^\/user\/(\d+)$/.exec(path))) { const user = this.users.get(Number(m[1])); return user ? ok({ id: user.id, login: user.login, type: user.type }) : missing(); }
    if ((m = /^\/users\/([^/]+)(\/gpg_keys)?$/.exec(path))) {
      const user = [...this.users.values()].find(item => item.login === m![1]);
      if (!user) return missing();
      return ok(m[2] ? user.keys.map(raw_key => ({ raw_key })) : { id: user.id, login: user.login, type: user.type });
    }
    if (path === '/search/repositories') {
      const q = url.searchParams.get('q') ?? '';
      const words = q.split(' ').filter(word => !word.includes(':')).map(word => word.toLowerCase());
      const items = [...this.repos.values()].filter(repo => !repo.private && q.includes('topic:engiscroll') && repo.topics.includes('engiscroll') &&
        words.every(word => this.fullName(repo).toLowerCase().includes(word))).sort((a, b) => b.stars - a.stars || a.id - b.id);
      const size = Number(url.searchParams.get('per_page') ?? 30);
      const page = Number(url.searchParams.get('page') ?? 1);
      return ok({ total_count: items.length, incomplete_results: false, items: items.slice((page - 1) * size, page * size).map(repo => this.apiRepo(repo)) });
    }
    if ((m = /^\/app\/installations\/(\d+)\/access_tokens$/.exec(path)) && method === 'POST' && auth && 'app' in auth) {
      const covered = new Set([...this.repos.values()].filter(item => item.installation?.id === Number(m![1])).map(item => item.id));
      const body = JSON.parse(String(init.body));
      if (!covered.size || !body.repository_ids?.length || body.repository_ids.some((id: number) => !covered.has(id))) return ok({ message: 'Repository not in installation' }, 422);
      const token = `ghs_sim_${++this.counter}`;
      this.tokens.set(token, { repositoryIds: body.repository_ids, permissions: body.permissions });
      return ok({ token, repositories: body.repository_ids.map((id: number) => ({ id })), permissions: body.permissions }, 201);
    }
    if ((m = /^\/repos\/Patternity\/engiscrolls\/issues\/comments\/(\d+)$/.exec(path))) {
      const item = this.intake.find(entry => entry.id === Number(m![1]));
      if (!item) return missing();
      if (method === 'DELETE') { this.intake = this.intake.filter(entry => entry !== item); return new Response(null, { status: 204 }); }
      return ok(this.commentJson(item));
    }
    if (path === `/repos/Patternity/engiscrolls/issues/${this.intakeIssue}/comments`) {
      if (method === 'POST') {
        const bot = this.users.get(41898282) ?? this.user(41898282, 'github-actions[bot]', 'Bot');
        const now = new Date().toISOString();
        const item = { id: ++this.counter, body: JSON.parse(String(init.body)).body, user: bot, created_at: now, updated_at: now };
        this.intake.push(item);
        return ok(this.commentJson(item), 201);
      }
      const since = Date.parse(url.searchParams.get('since') ?? '1970-01-01T00:00:00Z');
      return ok(this.intake.filter(item => Date.parse(item.created_at) >= since).map(item => this.commentJson(item)));
    }
    const repoMatch = /^\/repos\/([^/]+\/[^/]+)(\/.*)?$/.exec(path);
    const repo = repoMatch && this.byName(repoMatch[1]);
    if (!repo || repo.private) return missing();
    const rest = repoMatch![2] ?? '';
    const scoped = auth && 'token' in auth ? auth.token : undefined;
    if (scoped && !scoped.repositoryIds.includes(repo.id)) return ok({ message: 'Resource not accessible by integration' }, 403);
    const write = method !== 'GET';
    if (write && !(scoped && ((rest.startsWith('/pulls') ? scoped.permissions.pull_requests : scoped.permissions.contents) === 'write'))) {
      return ok({ message: 'Write requires the installation token' }, 403);
    }
    if (rest === '') return ok(this.apiRepo(repo));
    if (rest === '/installation') return auth && 'app' in auth && repo.installation
      ? ok({ id: repo.installation.id, app_id: repo.installation.appId, account: { id: repo.ownerId } }) : missing();
    if ((m = /^\/collaborators\/([^/]+)\/permission$/.exec(rest))) {
      const user = [...this.users.values()].find(item => item.login === m![1]);
      if (!user) return missing();
      const permission = repo.admins.has(user.id) || repo.ownerId === user.id ? 'admin' : repo.writers.has(user.id) ? 'write' : 'read';
      return ok({ permission, user: { id: user.id, login: user.login } });
    }
    if ((m = /^\/git\/commits\/([a-f0-9]{40})$/.exec(rest))) {
      const commit = this.commits.get(m[1]);
      return commit ? ok({ sha: commit.sha, tree: { sha: commit.tree }, verification: { verified: Boolean(commit.signature),
        reason: commit.signature ? 'valid' : 'unsigned', payload: commit.payload, signature: commit.signature } }) : missing();
    }
    if ((m = /^\/git\/trees\/([a-f0-9]{40})$/.exec(rest))) {
      const commit = this.commits.get(m[1]);
      if (!commit) return missing();
      return ok({ sha: commit.tree, truncated: false, tree: [...commit.files].map(([file, bytes]) => ({ path: file, type: 'blob',
        mode: commit.modes.get(file) ?? '100644', sha: blobId(bytes), size: bytes.length })) });
    }
    if ((m = /^\/commits\/(.+)$/.exec(rest))) {
      const ref = decodeURIComponent(m[1]);
      const sha = ref === 'HEAD' ? repo.branches.get(repo.defaultBranch) : repo.branches.get(ref) ?? (this.commits.has(ref) ? ref : undefined);
      return sha ? ok({ sha, html_url: `https://github.com/${this.fullName(repo)}/commit/${sha}` }) : missing();
    }
    if ((m = /^\/git\/ref\/heads\/(.+)$/.exec(rest))) {
      const sha = repo.branches.get(decodeURIComponent(m[1]));
      return sha ? ok({ object: { sha, type: 'commit' } }) : missing();
    }
    if (rest === '/git/refs' && method === 'POST') {
      const body = JSON.parse(String(init.body));
      const name = body.ref.replace('refs/heads/', '');
      if (repo.branches.has(name)) return ok({ message: 'Reference already exists' }, 422);
      repo.branches.set(name, body.sha);
      return ok({ ref: body.ref }, 201);
    }
    if ((m = /^\/contents\/(.+)$/.exec(rest))) {
      const file = decodeURIComponent(m[1]);
      if (method === 'PUT') {
        const body = JSON.parse(String(init.body));
        const base = this.commits.get(repo.branches.get(body.branch)!)!;
        if (base.files.has(file) && body.sha !== blobId(base.files.get(file)!)) return ok({ message: 'sha mismatch' }, 409);
        const files = Object.fromEntries(base.files);
        files[file] = Buffer.from(body.content, 'base64');
        const sha = await this.commit(repo, files, undefined, body.branch);
        return ok({ commit: { sha } }, 201);
      }
      const ref = url.searchParams.get('ref') ?? repo.defaultBranch;
      const commit = this.commits.get(repo.branches.get(ref) ?? ref);
      const bytes = commit?.files.get(file);
      return bytes ? ok({ sha: blobId(bytes), content: bytes.toString('base64'), encoding: 'base64' }) : missing();
    }
    if ((m = /^\/compare\/(.+?)\.\.\.(.+)$/.exec(rest))) {
      const [baseRef, headRef] = [decodeURIComponent(m[1]), decodeURIComponent(m[2])];
      const base = this.commits.get(repo.branches.get(baseRef) ?? baseRef);
      const head = this.commits.get(repo.branches.get(headRef) ?? headRef);
      if (!base || !head) return missing();
      const names = new Set([...base.files.keys(), ...head.files.keys()]);
      const status = base.sha === head.sha ? 'identical' : this.history(base.sha).has(head.sha) ? 'behind'
        : this.history(head.sha).has(base.sha) ? 'ahead' : 'diverged';
      return ok({ status, files: [...names].filter(name => !base.files.get(name)?.equals(head.files.get(name) ?? Buffer.alloc(0)) ||
        !head.files.has(name)).map(filename => ({ filename })) });
    }
    if (rest === '/pulls' && method === 'POST') {
      const body = JSON.parse(String(init.body));
      const pull = { number: repo.pulls.length + 1, head: body.head, base: body.base, state: 'open' as const, merged_at: null, title: body.title, body: body.body };
      repo.pulls.push(pull);
      return ok({ number: pull.number, html_url: `https://github.com/${this.fullName(repo)}/pull/${pull.number}` }, 201);
    }
    if (rest === '/pulls') {
      const head = url.searchParams.get('head')?.split(':')[1];
      return ok(repo.pulls.filter(item => !head || item.head === head).map(item => ({ number: item.number, state: item.state, merged_at: item.merged_at,
        html_url: `https://github.com/${this.fullName(repo)}/pull/${item.number}`, head: { ref: item.head } })));
    }
    return missing();
  };
}
