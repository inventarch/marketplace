#!/usr/bin/env node
// Offline only. The trusted caller supplies a separate local policy decision.
// A thread can propose work, never widen access or choose its own recipient.
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const refuse = reason => ({ status: 'blocked', reason });
const identifier = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,191}$/.test(value);
function validSet(values) {
  return Array.isArray(values) && values.length > 0 && values.every(identifier)
    && new Set(values).size === values.length;
}

function normalize(thread) {
  if (thread?.provider === 'slack') {
    return { space: thread.team_id, channel: thread.channel_id, root: thread.thread_ts,
      row: m => [m?.ts, m?.thread_ts ?? m?.ts, m?.user, m?.text] };
  }
  if (thread?.provider === 'teams') {
    return { space: thread.tenantId, channel: thread.channelId, root: thread.rootId,
      row: m => [m?.id, m?.replyToId ?? m?.id, m?.from?.user?.id,
        m?.body?.contentType === 'text' ? m.body.content : null] };
  }
  return null;
}

function messageQuery(url, thread) {
  if (!url.search) return true;
  if (thread.provider !== 'teams' || !url.pathname.startsWith('/l/message/')) return false;
  const fields = new Set(['groupId', 'tenantId', 'createdTime', 'parentMessageId']);
  for (const [key, value] of url.searchParams) {
    if (!fields.delete(key) || !identifier(value)) return false;
    if (key === 'tenantId' && value !== thread.tenantId) return false;
    if (key === 'parentMessageId' && value !== thread.rootId) return false;
  }
  return true;
}

export function intake(thread, policy) {
  const adapter = normalize(thread);
  if (!adapter) return refuse('unsupported-provider');
  const { space, channel, root, row } = adapter;
  if (![space, channel, root].every(identifier) || policy?.provider !== thread.provider
    || policy.space !== space || policy.channel !== channel || policy.root !== root)
    return refuse('source-scope');
  if (policy.readAllowed !== true || !validSet(policy.members) || !validSet(policy.audience)
    || !policy.audience.every(id => policy.members.includes(id)))
    return refuse('audience');
  const messages = thread.messages;
  if (!Array.isArray(messages) || !messages.length || messages.length > 200) return refuse('thread-size');
  const ids = new Set();
  let request;
  for (const message of messages) {
    const [id, parent, author, text] = row(message);
    if (!identifier(id) || ids.has(id) || parent !== root || !policy.members.includes(author))
      return refuse('thread-integrity');
    if (typeof text !== 'string' || !text.trim() || text.length > 4000)
      return refuse('unsupported-content');
    ids.add(id);
    if (id === root) request = text.trim();
  }
  if (!request) return refuse('missing-root');
  const source = { provider: thread.provider, space, channel, root, ids: [...ids] };
  // The reference comes from the adapter's approved policy, never message text.
  const link = policy.permalink;
  if (link !== undefined) {
    try {
      const url = new URL(link);
      if (typeof link !== 'string' || url.protocol !== 'https:' || url.username || url.password
        || !messageQuery(url, thread) || url.hash || url.origin !== policy.allowedOrigin) return refuse('unsafe-link');
      source.link = url.href;
    } catch { return refuse('unsafe-link'); }
  }
  const missing = link ? [] : ['permalink'];
  if (policy.disclosure === 'link-only' || policy.disclosure === undefined)
    return link ? { status: 'reference-only', source } : refuse('missing-permalink');
  if (policy.disclosure !== 'content' || policy.draftAllowed !== true)
    return refuse('disclosure');
  const owner = policy.suggestedOwner ?? null;
  if (owner !== null && !policy.audience.includes(owner)) return refuse('owner-outside-audience');
  if (!owner) missing.push('owner');
  return {
    status: 'draft', source, audience: policy.audience, missing,
    task: { request, suggestedOwner: owner, assignment: 'unconfirmed' },
    reply: { status: 'unsent', text: 'Could you confirm the expected outcome and who should follow up?' },
  };
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let result;
  try {
    if (process.argv.length !== 3) throw new Error();
    const policy = JSON.parse(readFileSync(process.argv[2], 'utf8'));
    const thread = JSON.parse(readFileSync(0, 'utf8'));
    result = intake(thread, policy);
  } catch { result = refuse('invalid-local-input'); }
  console.log(JSON.stringify(result));
  if (result.status === 'blocked') process.exitCode = 1;
}
