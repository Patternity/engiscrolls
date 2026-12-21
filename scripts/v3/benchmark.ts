import { discoverRepositories } from './discovery';

for (const count of [100, 1000, 10000, 100000]) {
  const started = performance.now();
  const result = await discoverRepositories(async (from, through, page) => ({
    total_count: through - from + 1,
    incomplete_results: false,
    items: Array.from({ length: Math.max(0, Math.min(100, through - from + 1 - (page - 1) * 100)) }, (_, index) => {
      const second = from + (page - 1) * 100 + index;
      return { id: second + 1, full_name: 'fixture/repo-' + second,
        created_at: new Date(second * 1000).toISOString(), stargazers_count: second % 300 };
    }),
  }), 0, count - 1);
  console.log(JSON.stringify({
    repositories: result.candidates.length, complete: result.complete, requests: result.requests,
    milliseconds: Math.round(performance.now() - started), candidateJsonBytes: Buffer.byteLength(JSON.stringify(result.candidates)),
    processRssBytes: process.memoryUsage().rss,
  }));
}
