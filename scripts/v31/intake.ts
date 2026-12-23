import { api, HttpFailure } from './http';
import { parseCommand, timestamp, validRoot, type CertificationRequest, type Suspension, type TrustSnapshot2 } from '../../src/v31/core';

/** The single temporary intake: one dedicated Issue of the platform repository. */
export interface IntakeConfig {
  repository: string;
  repositoryId: number;
  issue: number;
  deleteCommands: boolean;
  ttlHours: number;
  perSenderPerHour: number;
  perTargetPerHour: number;
}

export interface Accepted { requestId: string; requester: { id: number; login: string }; request: CertificationRequest }
export type Screened = { state: 'accepted'; accepted: Accepted }
  | { state: 'throttled'; reason: string; retryAt: string; throttled: Accepted }
  | { state: 'ignored' | 'cancelled'; reason: string };

interface Comment { id: number; body: string; user: { id: number; login: string; type: string }; created_at: string; updated_at: string; issue_url: string }

const statusPrefix = 'EngiScrolls certification request ';
// Each status reply names its requester and target, so rate limits survive the deletion of answered commands.
const replyTrailer = /\nRequester ([1-9][0-9]{0,15}) · repository ([1-9][0-9]{0,15})$/;

/**
 * Requests counted against the hourly limits: commands still present and status
 * replies of processed requests, one entry per request ID. Throttled requests
 * consumed nothing and are not counted.
 */
function countedRequests(comments: Comment[], upTo: number, now: number) {
  const counted = new Map<string, { sender: number; repositoryId: number; at: number }>();
  for (const item of comments) {
    const at = Date.parse(item.created_at);
    if (at < now - 3600_000) continue;
    const command = item.user.type === 'User' ? parseCommand(item.body) : undefined;
    if (command && item.id <= upTo) counted.set(String(item.id), { sender: item.user.id, repositoryId: command.repositoryId, at });
    if (item.user.type !== 'Bot' || !item.body.startsWith(statusPrefix)) continue;
    const [id, rest = ''] = item.body.slice(statusPrefix.length).split(/:(.*)/s);
    const trailer = replyTrailer.exec(item.body);
    if (!trailer || !/^[1-9][0-9]*$/.test(id) || Number(id) > upTo || rest.trimStart().startsWith('throttled')) continue;
    if (!counted.has(id)) counted.set(id, { sender: Number(trailer[1]), repositoryId: Number(trailer[2]), at });
  }
  return [...counted.values()];
}

/**
 * Screens an `issue_comment` event. Only an unedited, single-line command by a
 * user in the dedicated intake Issue is accepted, and only after GitHub
 * confirms the same comment still exists unchanged.
 */
export async function screen(event: any, config: IntakeConfig, token: string, now = Date.now()): Promise<Screened> {
  if (event?.action !== 'created' || event.repository?.id !== config.repositoryId || event.issue?.number !== config.issue ||
    event.issue?.pull_request || event.comment?.user?.type !== 'User' || event.sender?.id !== event.comment?.user?.id) {
    return { state: 'ignored', reason: 'Not a user comment in the intake Issue' };
  }
  const request = parseCommand(String(event.comment.body ?? ''));
  if (!request) return { state: 'ignored', reason: 'Not a certification command' };
  let fresh: Comment;
  try {
    fresh = (await api(`/repos/${config.repository}/issues/comments/${event.comment.id}`, { token })).json<Comment>();
  } catch (error) {
    if (error instanceof HttpFailure && error.kind === 'not-found') return { state: 'cancelled', reason: 'The command was deleted' };
    throw error;
  }
  if (fresh.body !== event.comment.body || fresh.user.id !== event.comment.user.id || fresh.created_at !== fresh.updated_at ||
    !fresh.issue_url.endsWith(`/repos/${config.repository}/issues/${config.issue}`)) {
    return { state: 'cancelled', reason: 'The command was edited or moved' };
  }
  const since = new Date(now - 3600_000).toISOString();
  const recent = (await api(`/repos/${config.repository}/issues/${config.issue}/comments?since=${since}&per_page=100`, { token })).json<Comment[]>();
  const accepted: Accepted = { requestId: String(fresh.id), requester: { id: fresh.user.id, login: fresh.user.login }, request };
  const counted = countedRequests([...recent.filter(item => item.id !== fresh.id), fresh], fresh.id, now);
  const bySender = counted.filter(item => item.sender === fresh.user.id);
  const byTarget = counted.filter(item => item.repositoryId === request.repositoryId);
  const over = [bySender.length > config.perSenderPerHour && bySender, byTarget.length > config.perTargetPerHour && byTarget].filter(Boolean) as typeof counted[];
  if (over.length) {
    // The window frees when the oldest counted request of every exceeded limit is an hour old.
    const retryAt = new Date(Math.max(...over.map(list => Math.min(...list.map(item => item.at)))) + 3600_000).toISOString();
    return { state: 'throttled', reason: 'Too many requests in the last hour', retryAt, throttled: accepted };
  }
  return { state: 'accepted', accepted };
}

/** Time-limited public status for the requester. No lists of URLs are kept. */
export async function reply(config: IntakeConfig, token: string, accepted: Accepted, state: string, message: string) {
  await api(`/repos/${config.repository}/issues/${config.issue}/comments`, { method: 'POST', token,
    body: { body: `${statusPrefix}${accepted.requestId}: ${state}. ${message.slice(0, 600)}\nRequester ${accepted.requester.id} · repository ${accepted.request.repositoryId}` } });
}

/** Tells a throttled requester when the same command can be posted again. */
export async function replyThrottled(config: IntakeConfig, token: string, item: { throttled: Accepted; retryAt: string }) {
  const at = item.retryAt.slice(11, 16);
  await reply(config, token, item.throttled, 'throttled', `Too many requests in the last hour. Post the same command again after ${at} UTC.`);
}

/**
 * Recovers missed deliveries: commands inside the TTL without a status reply.
 * Bounded to the recent window of the intake; old releases are never scanned.
 */
export async function pending(config: IntakeConfig, token: string, now = Date.now()) {
  const since = new Date(now - config.ttlHours * 3600_000).toISOString();
  const comments = (await api(`/repos/${config.repository}/issues/${config.issue}/comments?since=${since}&per_page=100`, { token })).json<Comment[]>();
  const answered = new Set(comments.filter(item => item.user.type === 'Bot' && item.body.startsWith(statusPrefix))
    .map(item => item.body.slice(statusPrefix.length).split(':')[0]));
  return comments.filter(item => item.user.type === 'User' && item.created_at === item.updated_at && parseCommand(item.body) && !answered.has(String(item.id)))
    .slice(0, 20).map(item => ({ action: 'created', repository: { id: config.repositoryId }, issue: { number: config.issue },
      comment: item, sender: { id: item.user.id } }));
}

/**
 * Removes answered commands (when the policy allows) and expired status
 * replies. Every deletion re-checks location, author and exact body.
 */
export async function cleanup(config: IntakeConfig, token: string, botId: number, now = Date.now()) {
  const comments = (await api(`/repos/${config.repository}/issues/${config.issue}/comments?per_page=100`, { token })).json<Comment[]>();
  const answered = new Map(comments.filter(item => item.user.id === botId && item.body.startsWith(statusPrefix))
    .map(item => [item.body.slice(statusPrefix.length).split(':')[0], item]));
  const removed: number[] = [];
  for (const item of comments) {
    const expiredReply = item.user.id === botId && item.body.startsWith(statusPrefix) && Date.parse(item.created_at) < now - config.ttlHours * 3600_000;
    const answeredCommand = config.deleteCommands && item.user.type === 'User' && parseCommand(item.body) && answered.has(String(item.id));
    if (!expiredReply && !answeredCommand) continue;
    const fresh = await api(`/repos/${config.repository}/issues/comments/${item.id}`, { token }).then(response => response.json<Comment>(), () => undefined);
    if (!fresh || fresh.body !== item.body || fresh.user.id !== item.user.id || !fresh.issue_url.endsWith(`/issues/${config.issue}`)) continue;
    await api(`/repos/${config.repository}/issues/comments/${item.id}`, { method: 'DELETE', token });
    removed.push(item.id);
  }
  return removed;
}

// ---- Moderation by exception -----------------------------------------------------

export type TrustContent = Omit<TrustSnapshot2, 'sequence' | 'generatedAt' | 'expiresAt'>;
export type Moderation =
  | { action: 'reject'; requestId: string; hours: number; reason: string }
  | { action: 'revoke'; certificateId?: string; repositoryId?: number; packageRoot?: string; revision?: string; reason: string }
  | { action: 'suspend'; suspension: Suspension }
  | { action: 'unsuspend'; id: string; reason: string };

/**
 * Applies one targeted moderation action to the signed trust content. Only a
 * listed numeric moderator can act; the narrowest scope is the default.
 * Revocations are permanent; unsuspend never restores a revoked certificate.
 */
export function moderate(content: TrustContent, change: Moderation, actorId: number, moderators: readonly number[], now = Date.now()) {
  if (!moderators.includes(actorId)) throw new Error('Actor is not an EngiScrolls moderator');
  const next: TrustContent = structuredClone(content);
  next.rejections = next.rejections.filter(item => timestamp(item.until) > now);
  next.suspensions = next.suspensions.filter(item => timestamp(item.until) > now);
  switch (change.action) {
    case 'reject':
      if (!/^[1-9][0-9]{0,19}$/.test(change.requestId) || !(change.hours > 0 && change.hours <= 720)) throw new Error('Invalid rejection');
      next.rejections.push({ requestId: change.requestId, until: new Date(now + change.hours * 3600_000).toISOString() });
      break;
    case 'revoke':
      if (change.certificateId) {
        if (!/^[a-f0-9]{32}$/.test(change.certificateId)) throw new Error('Invalid certificate ID');
        if (!next.revokedCertificates.includes(change.certificateId)) next.revokedCertificates.push(change.certificateId);
      } else {
        if (!Number.isSafeInteger(change.repositoryId) || !validRoot(change.packageRoot) || !/^[a-f0-9]{40}$/.test(change.revision ?? '')) {
          throw new Error('A revision revocation needs repository ID, package root and full SHA');
        }
        const item = { repositoryId: change.repositoryId!, packageRoot: change.packageRoot!, revision: change.revision! };
        if (!next.revokedRevisions.some(other => JSON.stringify(other) === JSON.stringify(item))) next.revokedRevisions.push(item);
      }
      break;
    case 'suspend':
      if (next.suspensions.some(item => item.id === change.suspension.id)) throw new Error('Suspension ID already in use');
      if (!(timestamp(change.suspension.until) > now) || !(change.suspension.issuance || change.suspension.display)) throw new Error('Invalid suspension');
      next.suspensions.push(change.suspension);
      break;
    case 'unsuspend':
      if (!next.suspensions.some(item => item.id === change.id)) throw new Error('Unknown suspension');
      next.suspensions = next.suspensions.filter(item => item.id !== change.id);
      break;
  }
  return next;
}
