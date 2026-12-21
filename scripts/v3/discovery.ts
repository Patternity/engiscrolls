import { readBody } from '../github';

const limit = 1000;
const pageSize = 100;
export interface Candidate { id: number; full_name: string; created_at: string; stargazers_count: number }
export interface SearchPage { total_count: number; incomplete_results: boolean; items: Candidate[] }
type Search = (from: number, through: number, page: number) => Promise<SearchPage>;

export async function discoverRepositories(search: Search, from: number, through: number, requestBudget = 4096) {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(through) || from > through)
    throw new Error('Invalid search interval');
  const repositories = new Map<number, Candidate>();
  const issues: string[] = [];
  let requests = 0;
  let exhausted = false;
  async function fetchPage(start: number, end: number, page: number) {
    if (requests >= requestBudget) {
      exhausted = true;
      throw new Error('Search request budget exhausted');
    }
    requests++;
    return search(start, end, page);
  }
  async function visit(start: number, end: number) {
    if (exhausted) return;
    try {
      const first = await fetchPage(start, end, 1);
      if (first.total_count > limit || first.incomplete_results) {
        if (start === end) throw new Error('Search cannot split this timestamp further');
        const mid = start + Math.floor((end - start) / 2);
        await visit(start, mid);
        await visit(mid + 1, end);
        return;
      }
      if (!Number.isSafeInteger(first.total_count) || first.total_count < 0) throw new Error('Invalid search count');
      const unique = new Set<number>();
      function add(result: SearchPage) {
        if (result.incomplete_results || result.total_count !== first.total_count) throw new Error('Search changed during pagination');
        for (const repo of result.items) {
          const second = Date.parse(repo.created_at) / 1000;
          if (!Number.isSafeInteger(repo.id) || repo.id < 1 || !Number.isInteger(second) || second < start || second > end)
            throw new Error('Candidate mismatch');
          unique.add(repo.id);
          repositories.set(repo.id, repo);
        }
      }
      add(first);
      for (let page = 2; page <= Math.ceil(first.total_count / pageSize); page++) {
        add(await fetchPage(start, end, page));
      }
      if (unique.size !== first.total_count) throw new Error('Search did not return every reported candidate');
    } catch (error) {
      issues.push(`${start}..${end}: ${error instanceof Error ? error.message : 'unavailable'}`);
    }
  }
  await visit(from, through);
  return { candidates: [...repositories.values()].sort((a, b) => a.id - b.id), complete: issues.length === 0, issues, requests };
}

export interface CachedSearchPage { etag: string; page: SearchPage }

export function githubRepositorySearch(token?: string, cache?: Map<string, CachedSearchPage>): Search {
  const utc = (second: number) => new Date(second * 1000).toISOString().replace('.000Z', 'Z');
  return async (from, through, page) => {
    const url = new URL('https://api.github.com/search/repositories');
    url.search = new URLSearchParams({
      q: `topic:engiscroll is:public created:${utc(from)}..${utc(through)}`,
      sort: 'created', order: 'asc', per_page: String(pageSize), page: String(page),
    }).toString();
    const headers: Record<string, string> = { accept: 'application/vnd.github+json' };
    if (token) headers.authorization = `Bearer ${token}`;
    const cached = cache?.get(url.search);
    if (cached) headers['if-none-match'] = cached.etag;
    for (let attempt = 0; ; attempt++) {
      let result: Response;
      try {
        result = await fetch(url, { headers, signal: AbortSignal.timeout(20_000), redirect: 'error' });
      } catch (error) {
        if (attempt === 2) throw error;
        await new Promise(resolve => setTimeout(resolve, 1000 << attempt));
        continue;
      }
      if (result.status === 304 && cached) return cached.page;
      if (result.ok) {
        const document: SearchPage = JSON.parse((await readBody(result, 2_500_000, 'Search response exceeds size limit')).toString('utf8'));
        const etag = result.headers.get('etag');
        if (etag && !document.incomplete_results && (cache?.size ?? 0) < 2048) cache?.set(url.search, { etag, page: document });
        return document;
      }
      await result.body?.cancel();
      const rateLimited = result.status === 403 && (result.headers.has('retry-after') || result.headers.get('x-ratelimit-remaining') === '0');
      if (attempt === 2 || !(rateLimited || [429, 502, 503, 504].includes(result.status))) throw new Error(`GitHub Search HTTP ${result.status}`);
      const reset = result.headers.get('x-ratelimit-remaining') === '0'
        ? Math.max(0, Number(result.headers.get('x-ratelimit-reset')) - Date.now() / 1000) : 0;
      const delay = Math.max(2 ** attempt, reset, Number(result.headers.get('retry-after')) || 0);
      if (delay > 15) throw new Error('GitHub Search retry is outside the refresh budget');
      await new Promise(resolve => setTimeout(resolve, delay * 1000));
    }
  };
}
