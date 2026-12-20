import type { Audience, Authorship } from '../src/package-model';
import type { Entry, Scroll } from '../src/model';
import { check, shaPattern } from './github';
import { auth, git } from './policy';

const grantsPath = 'scripts/trust/agent-publishers.json';

export interface AgentGrant {
  id: string;
  ownerId: number;
  repositoryId: number;
  contributorId: number;
  authorship: 'agent' | 'collaborative';
}

export function checkAuthorship(repository: string, metadata: { audience?: Audience; authorship?: Authorship }) {
  const name = repository.split('/').at(-1)?.toLowerCase() ?? '';
  const collaborative = /^ngscroll-ai-collab-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name);
  const agent = /^ngscroll-ai-(?!collab(?:-|$))[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name);
  check(!name.startsWith('ngscroll-ai-') || collaborative || agent, 'Invalid reserved agent repository name');
  const required = collaborative ? 'collaborative' : agent ? 'agent' : 'human';
  check((metadata.authorship ?? 'human') === required, 'Source repository name does not match declared authorship');
  check(metadata.audience !== 'agent-only' || required !== 'human', 'Agent Only requires agent or collaborative authorship');
}

export function agentGrantsAt(base: string): AgentGrant[] {
  check(shaPattern.test(base), 'Invalid agent policy base');
  if (!git('ls-tree', base, '--', grantsPath).trim()) return [];
  const data: unknown = JSON.parse(git('show', `${base}:${grantsPath}`));
  check(Array.isArray(data) && data.length <= 1000, 'Invalid agent publisher allowlist');
  const seen = new Set<string>();
  for (const grant of data) {
    check(grant && Object.keys(grant).sort().join(',') === 'authorship,contributorId,id,ownerId,repositoryId' &&
      [grant.ownerId, grant.repositoryId, grant.contributorId].every(value => Number.isSafeInteger(value) && value > 0) &&
      typeof grant.id === 'string' && grant.id.startsWith(grant.ownerId + '/') &&
      (grant.authorship === 'agent' || grant.authorship === 'collaborative'), 'Invalid agent publisher grant');
    const key = `${grant.id}:${grant.contributorId}`;
    check(!seen.has(key), 'Duplicate agent publisher grant');
    seen.add(key);
  }
  return data;
}

export function agentGrant(entry: Entry, actor: number, grants: readonly AgentGrant[]) {
  if (entry.schemaVersion !== 2 || !auth(entry.owner.githubId, entry.source.repositoryId, actor)) return;
  return grants.find(grant => grant.id === entry.id && grant.ownerId === entry.owner.githubId &&
    grant.repositoryId === entry.source.repositoryId && grant.contributorId === actor);
}

export function eligibleAgentPublication(candidate: Scroll & { signerAccount: number; screeningFlags: string[] },
  actor: number, grants: readonly AgentGrant[]) {
  const grant = agentGrant(candidate.entry, actor, grants);
  return Boolean(grant && candidate.metadata.specVersion === '2.1.0' && candidate.metadata.audience === 'agent-only' &&
    candidate.metadata.authorship === grant.authorship && candidate.signerAccount === actor &&
    !candidate.screeningFlags.length);
}
