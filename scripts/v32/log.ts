import { api, HttpFailure } from '../v31/http';
import { repositoryToken, type AppCredentials } from '../v31/deliver';
import { formatLogLine, logFile, parseLog, type LogEntry } from '../../src/v32/catalog-index';

/**
 * Appends one issuance to the public log in the index repository, through an
 * App token limited to that repository. Idempotent by certificate ID. Any
 * failure throws, so the caller stops before the certificate is delivered.
 */
export async function appendLog(app: AppCredentials, indexRepositoryId: number, entry: LogEntry, readToken?: string) {
  const repo = (await api(`/repositories/${indexRepositoryId}`, { token: readToken }))
    .json<{ full_name: string; default_branch: string; owner: { id: number } }>();
  const token = await repositoryToken(app, repo.full_name, indexRepositoryId, repo.owner.id, { contents: 'write', metadata: 'read' });
  if (!token) throw new Error('The EngiScrolls GitHub App is not installed for the issuance log repository');
  const path = logFile(entry.issuedAt);
  const location = `/repos/${repo.full_name}/contents/${path}`;
  const branch = encodeURIComponent(repo.default_branch);
  for (let attempt = 1; ; attempt++) {
    const current = await api(`${location}?ref=${branch}`, { token })
      .then(response => response.json<{ sha: string; content?: string; encoding?: string }>(), error => {
        if (error instanceof HttpFailure && error.kind === 'not-found') return undefined;
        throw error;
      });
    let text = '';
    if (current?.encoding === 'base64') text = Buffer.from(current.content ?? '', 'base64').toString('utf8');
    // Files over 1 MB come without inline content; read their raw bytes instead.
    else if (current) text = (await api(`${location}?ref=${branch}`, { token, accept: 'application/vnd.github.raw+json', max: 100_000_000 })).bytes.toString('utf8');
    if (parseLog(text).entries.some(item => item.certificateId === entry.certificateId)) return { state: 'exists' as const, path };
    const next = text + (text && !text.endsWith('\n') ? '\n' : '') + formatLogLine(entry);
    try {
      await api(location, { method: 'PUT', token, body: { message: `Log certificate ${entry.certificateId}`, branch: repo.default_branch,
        content: Buffer.from(next).toString('base64'), ...(current && { sha: current.sha }) } });
      return { state: 'appended' as const, path };
    } catch (error) {
      // Another writer changed the file in between: read it again.
      if (!(error instanceof HttpFailure && error.kind === 'conflict') || attempt >= 3) throw error;
    }
  }
}
