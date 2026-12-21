import { api, check, readBlob, readTree, type Repository } from '../github';

interface SourceRepository extends Repository { default_branch: string }
interface GitRef { object: { sha: string; type: string } }

export async function readRepositoryCertificates(id: number, includeHistory = false, previousTip?: string) {
  check(Number.isSafeInteger(id) && id > 0, 'Invalid repository ID');
  const repo = await api<SourceRepository>(`/repositories/${id}`);
  check(repo.id === id && !repo.private && /^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/.test(repo.full_name), 'Repository unavailable');
  const endpoint = `/repos/${repo.full_name}`;
  const branch = repo.default_branch.split('/').map(encodeURIComponent).join('/');
  const ref = await api<GitRef>(`${endpoint}/git/ref/heads/${branch}`);
  check(ref.object.type === 'commit' && /^[a-f0-9]{40}$/.test(ref.object.sha), 'Invalid default branch tip');
  // An unchanged tip has the same certificate files; the caller re-verifies its stored envelopes.
  if (ref.object.sha === previousTip) return { repo, tip: ref.object.sha, certificates: [], unchanged: true };
  const commit = await api<{ sha: string; tree: { sha: string } }>(`${endpoint}/git/commits/${ref.object.sha}`);
  check(commit.sha === ref.object.sha, 'Unexpected discovery commit');
  let tree = commit.tree.sha;
  for (const component of ['.engiscroll', 'certificates']) {
    const child = (await readTree(endpoint, tree)).find(item => item.path === component && item.type === 'tree');
    if (!child) return { repo, tip: commit.sha, certificates: [], unchanged: false };
    tree = child.sha;
  }
  const slots = (await readTree(endpoint, tree)).filter(item => item.type === 'tree' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item.path));
  check(slots.length <= 100, 'Too many certificate slots');
  const certificates: { slug: string; file: string; envelope: string }[] = [];
  for (const slot of slots) {
    for (const file of await readTree(endpoint, slot.sha)) {
      if (file.path !== 'current.json' && !(includeHistory && /^[a-f0-9]{40}\.json$/.test(file.path))) continue;
      check(certificates.length < 500 && file.type === 'blob' && file.mode === '100644' &&
        file.size !== undefined && file.size <= 32_768, 'Invalid certificate file');
      const envelope = await readBlob(endpoint, file.sha, file.size);
      certificates.push({ slug: slot.path, file: file.path, envelope: envelope.toString('utf8') });
    }
  }
  return { repo, tip: commit.sha, certificates, unchanged: false };
}
