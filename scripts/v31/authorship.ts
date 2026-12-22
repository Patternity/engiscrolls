import type { Audience, Authorship } from '../../src/package-model';
import { check } from '../github';

/** Repository names reserve agent and collaborative authorship; Agent Only needs one of them. */
export function checkAuthorship(repository: string, metadata: { audience?: Audience; authorship?: Authorship }) {
  const name = repository.split('/').at(-1)?.toLowerCase() ?? '';
  const collaborative = /^ngscroll-ai-collab-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name);
  const agent = /^ngscroll-ai-(?!collab(?:-|$))[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name);
  check(!name.startsWith('ngscroll-ai-') || collaborative || agent, 'Invalid reserved agent repository name');
  const required = collaborative ? 'collaborative' : agent ? 'agent' : 'human';
  check((metadata.authorship ?? 'human') === required, 'Source repository name does not match declared authorship');
  check(metadata.audience !== 'agent-only' || required !== 'human', 'Agent Only requires agent or collaborative authorship');
}
