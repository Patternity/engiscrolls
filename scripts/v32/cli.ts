import { appendFile, mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acceptTrust } from '../v31/consume';
import { api, request } from '../v31/http';
import type { TrustRoot } from '../../src/v31/core';
import { searchPage, verifyAll, type Card } from '../../src/v31/site';
import { catalogLimit, checkCatalog, formatLogLine, logEntry, parseLog, type CatalogIndex, type LogEntry } from '../../src/v32/catalog-index';
import { graphqlReader, reconcile, shouldPublish } from './reconcile';

const env = (name: string) => { const value = process.env[name]; if (!value) throw new Error(`${name} is required`); return value; };
const pinnedRoot = async (): Promise<TrustRoot> => JSON.parse(await readFile(new URL('../trust/v31-root.json', import.meta.url), 'utf8'));
const freshTrust = async () => {
  const root = await pinnedRoot();
  const home = process.env.ENGISCROLLS_STATE ?? await mkdtemp(join(tmpdir(), 'engiscrolls-index-'));
  return (await acceptTrust(home, root, (await request(root.snapshotUrl, { max: 1024 * 1024 })).bytes.toString('utf8'))).snapshot;
};

/** Every `*.jsonl` file of the log directory; invalid lines are counted and left out. */
async function readLog(directory: string) {
  const entries: LogEntry[] = [];
  let invalid = 0;
  const names = await readdir(directory).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return []; throw error; });
  for (const name of names.filter(file => file.endsWith('.jsonl')).sort()) {
    const parsed = parseLog(await readFile(join(directory, name), 'utf8'));
    entries.push(...parsed.entries);
    invalid += parsed.invalid;
  }
  return { entries, invalid };
}

/** The published index, used only as a cache. Any failure means a full rebuild. */
async function previousIndex(url: string): Promise<CatalogIndex | undefined> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) return undefined;
    const body = await response.text();
    if (body.length > catalogLimit) return undefined;
    const value = JSON.parse(body);
    checkCatalog(value);
    return value;
  } catch {
    return undefined;
  }
}

const [command, ...args] = process.argv.slice(2);
async function run() {
  switch (command) {
    case 'reconcile': {
      // reconcile LOG_DIRECTORY PREVIOUS_INDEX_URL OUTPUT_DIRECTORY
      const [logDirectory, previousUrl, output] = args;
      if (!logDirectory || !previousUrl || !output) throw new Error('reconcile LOG_DIRECTORY PREVIOUS_INDEX_URL OUTPUT_DIRECTORY');
      const log = await readLog(logDirectory);
      const previous = await previousIndex(previousUrl);
      const { catalog, report } = await reconcile({ log: log.entries, previous, trust: await freshTrust(), read: graphqlReader(env('GITHUB_TOKEN')) });
      const publish = shouldPublish(previous, catalog);
      await mkdir(join(output, 'v1'), { recursive: true });
      await writeFile(join(output, 'v1', 'catalog.json'), JSON.stringify(catalog) + '\n');
      if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `publish=${publish}\n`);
      return { publish, previous: Boolean(previous), invalidLogLines: log.invalid, ...report };
    }
    case 'backfill': {
      // Log lines for certificates issued before the log existed, found through the 3.1 Search path.
      const trust = await freshTrust();
      const cards: Card[] = [];
      for (let page = 1; page <= 42; page++) {
        const result = await searchPage('', page);
        cards.push(...(await verifyAll(result.items, trust)).filter((item): item is Card => 'verified' in item));
        if (!result.items.length || page * 24 >= Math.min(result.total_count, 1000)) break;
      }
      const lines: string[] = [];
      for (const card of cards) {
        const repo = (await api(`/repositories/${card.repositoryId}`, { token: process.env.GITHUB_TOKEN })).json<{ node_id: string }>();
        lines.push(formatLogLine({ ...await logEntry(card.verified.payload, card.certificateText, repo.node_id), backfill: true }));
      }
      process.stdout.write(lines.sort((a, b) => JSON.parse(a).issuedAt.localeCompare(JSON.parse(b).issuedAt)).join(''));
      return undefined;
    }
    default: throw new Error('Expected reconcile or backfill');
  }
}

run().then(result => { if (result !== undefined) process.stdout.write(JSON.stringify(result, null, 2) + '\n'); }, error => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
