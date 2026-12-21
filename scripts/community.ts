import { api } from './github';
import type { Catalog } from '../src/model';
import {
  communityTopic, githubLogin, githubRepository, scrollTopic, type CommunityAuthor,
  type CommunityRepo, type CommunitySnapshot, type ProjectIndex,
} from '../src/community-model';

interface RepoResponse {
  id: number; full_name: string; private: boolean; owner: { id: number };
  description: string | null; language: string | null; stargazers_count: number;
  forks_count: number; updated_at: string; license: { spdx_id?: string } | null;
  topics?: string[]; has_issues: boolean; has_discussions?: boolean;
}
interface AuthorResponse {
  id: number; login: string; type: string; name: string | null; bio: string | null;
  description?: string | null; public_repos: number; followers: number;
}
interface SearchResponse { items: RepoResponse[]; total_count: number; incomplete_results: boolean }
type Read = typeof api;
const maximum = 16;
const count = (value: number) => Number.isSafeInteger(value) && value >= 0 ? value : null;
const short = (value: unknown) => typeof value === 'string' ? value.slice(0, 400) : null;

function repoRecord(value: RepoResponse): CommunityRepo | undefined {
  if (value.private !== false || !githubRepository.test(value.full_name) ||
    !Number.isSafeInteger(value.id) || !Number.isSafeInteger(value.owner?.id)) return;
  return { id: value.id, ownerId: value.owner.id, name: value.full_name, description: short(value.description),
    language: short(value.language), stars: count(value.stargazers_count), forks: count(value.forks_count),
    updated: Number.isFinite(Date.parse(value.updated_at)) ? new Date(value.updated_at).toISOString() : '',
    license: value.license?.spdx_id && value.license.spdx_id !== 'NOASSERTION' ? short(value.license.spdx_id) : null,
    topics: (value.topics ?? []).filter(topic => /^[a-z0-9-]{1,50}$/.test(topic)).slice(0, 20),
    issues: value.has_issues === true, discussions: value.has_discussions ?? null };
}

export async function discoverProjects(topic: string, read: Read = api): Promise<ProjectIndex> {
  const projects = new Map<number, CommunityRepo>();
  try {
    const query = encodeURIComponent(`topic:${topic} is:public fork:true`);
    const result = await read<SearchResponse>(`/search/repositories?q=${query}&sort=updated&per_page=50`);
    for (const raw of result.items) {
      const record = repoRecord(raw);
      if (record?.topics.includes(topic)) projects.set(record.id, record);
    }
    return { status: result.incomplete_results || result.total_count > projects.size ? 'partial' : 'available',
      projects: [...projects.values()] };
  } catch {
    return { status: 'unavailable', projects: [] };
  }
}

export async function buildCommunity(catalog: Catalog, read: Read = api, now = new Date()): Promise<CommunitySnapshot> {
  const snapshot: CommunitySnapshot = { version: 1, generatedAt: now.toISOString(),
    projects: await discoverProjects(communityTopic, read), byScroll: {}, authors: {}, repos: {} };
  // Repository and profile reads are one request per distinct identity and
  // feed the default popularity sort, so they cover the whole catalog. Topic
  // searches use GitHub's stricter search quota and stay bounded; scrolls
  // beyond the bound show their project index as unavailable.
  const owners = new Set(catalog.scrolls.map(({ entry }) => entry.owner.githubId));
  const repos = new Set(catalog.scrolls.map(({ entry }) => entry.source.repositoryId));
  for (const { entry } of catalog.scrolls.slice(0, maximum)) {
    snapshot.byScroll[entry.id] = await discoverProjects(await scrollTopic(entry.id), read);
  }
  await Promise.all([
    (async () => {
      for (const id of owners) {
        try {
          const value = await read<AuthorResponse>(`/user/${id}`);
          if (value.id !== id || !githubLogin.test(value.login) || !['User', 'Organization'].includes(value.type)) continue;
          snapshot.authors[id] = { id, login: value.login, kind: value.type as CommunityAuthor['kind'],
            name: short(value.name), bio: short(value.bio ?? value.description),
            followers: count(value.followers), publicRepos: count(value.public_repos) };
        } catch { /* Missing profile data leaves the registry identity usable. */ }
      }
    })(),
    (async () => {
      for (const id of repos) {
        try {
          const value = repoRecord(await read<RepoResponse>(`/repositories/${id}`));
          if (value?.id === id && catalog.scrolls.some(({ entry }) => entry.source.repositoryId === id && entry.owner.githubId === value.ownerId)) {
            snapshot.repos[id] = value;
          }
        } catch { /* Missing repository data leaves source links usable. */ }
      }
    })(),
  ]);
  return snapshot;
}
