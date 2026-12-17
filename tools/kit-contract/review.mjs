// Local development evaluator for the REQ-KACI-02 review provenance profile.
import { createHash, verify } from 'node:crypto';
import { isKeyObject, isUint8Array } from 'node:util/types';

const idFields = ['service', 'recordId', 'scope', 'author', 'authorRun', 'reviewer', 'reviewRun'];
const recordFields = [...idFields, 'profile', 'revision', 'contentSha256', 'decision', 'policies'];
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const identifier = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/@-]*$/.test(value);
const revision = value => typeof value === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value);
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function exactFields(value, fields) {
  return object(value) && Object.keys(value).length === fields.length &&
    fields.every(field => Object.hasOwn(value, field));
}

function readObject(bytes) {
  if (!isUint8Array(bytes)) return null;
  let text, parsed;
  try {
    text = decoder.decode(bytes);
    parsed = JSON.parse(text);
  } catch (error) {
    if (error instanceof TypeError || error instanceof SyntaxError) return null;
    throw error;
  }
  if (!object(parsed)) return null;

  // JSON.parse checks the grammar but discards duplicate members. Read each
  // key, including its escapes, in its own containing object.
  const objects = [];
  for (const [token, colon] of text.matchAll(/"(?:\\[\s\S]|[^"\\])*"(\s*:)?|[{}]/g)) {
    if (token === '{') objects.push(new Set());
    else if (token === '}') objects.pop();
    else if (colon) {
      const key = JSON.parse(token.slice(0, -colon.length));
      const keys = objects.at(-1);
      if (keys.has(key)) return null;
      keys.add(key);
    }
  }
  return parsed;
}

function identifiers(list) {
  if (!Array.isArray(list)) return null;
  const result = new Set();
  for (const item of list) {
    if (!identifier(item) || result.has(item)) return null;
    result.add(item);
  }
  return result;
}

function policyDigests(entries, field) {
  if (!Array.isArray(entries) || entries.length === 0) return null;
  const policies = new Map();
  for (const entry of entries) {
    if (!exactFields(entry, ['id', field]) || !identifier(entry.id) || policies.has(entry.id)) return null;
    let value = entry[field];
    if (field === 'bytes') {
      if (!isUint8Array(value)) return null;
      value = sha256(value);
    } else if (!digest(value)) return null;
    policies.set(entry.id, value);
  }
  return policies;
}

function samePolicies(left, right) {
  if (!left || left.size !== right.size) return false;
  for (const [id, hash] of left) {
    if (right.get(id) !== hash) return false;
  }
  return true;
}

function readJob(job) {
  if (!object(job)) return null;
  const { service, scope, revision: sourceRevision, author, authorRun, publicKey } = job;
  if (![service, scope, author, authorRun].every(identifier) || !revision(sourceRevision) ||
      !isKeyObject(publicKey) || publicKey.type !== 'public' || publicKey.asymmetricKeyType !== 'ed25519') return null;
  const candidateRuns = identifiers(job.candidateRuns);
  const reviewers = identifiers(job.reviewers);
  const policies = policyDigests(job.policies, 'bytes');
  if (!candidateRuns || !reviewers?.size || !policies) return null;
  return { service, scope, revision: sourceRevision, author, authorRun, publicKey, candidateRuns, reviewers, policies };
}

function claimMatches(bytes, record, policies) {
  const claim = readObject(bytes);
  if (!claim || Object.keys(claim).length === 0) return false;
  return Object.entries(claim).every(([field, value]) => field === 'policies'
    ? samePolicies(policyDigests(value, 'sha256'), policies)
    : Object.hasOwn(record, field) && record[field] === value);
}

export function verifyReviewProvenance(job, contentBytes, external, claim) {
  const selected = readJob(job);
  const result = (standing, reason, evidence = null) => ({
    context: 'review-provenance', scope: selected?.scope ?? null, standing, reason, evidence,
  });
  if (!selected || !isUint8Array(contentBytes)) return result('unresolved', 'input-unavailable');
  const contentSha256 = sha256(contentBytes);
  if (external == null) return claim == null
    ? result('unresolved', 'missing-record')
    : result('violated', 'self-asserted-review');

  // Keep exactly the authenticated bytes for both interpretation and evidence.
  const input = external.record;
  if (!isUint8Array(input)) return result('violated', 'unauthenticated-record');
  const bytes = Buffer.from(input);
  const signature = external.signature;
  if (!isUint8Array(signature) || signature.byteLength !== 64 ||
      !verify(null, bytes, selected.publicKey, signature)) return result('violated', 'unauthenticated-record');

  const record = readObject(bytes);
  if (!exactFields(record, recordFields) || record.profile !== 'kaci-02/v1' ||
      !idFields.every(field => identifier(record[field])) || !revision(record.revision) ||
      !digest(record.contentSha256) || !['approved', 'refused'].includes(record.decision)) {
    return result('violated', 'invalid-record');
  }
  const policies = policyDigests(record.policies, 'sha256');
  if (!policies) return result('violated', 'invalid-record');
  if (['service', 'scope', 'revision', 'author', 'authorRun'].some(field => record[field] !== selected[field]) ||
      record.contentSha256 !== contentSha256 || !samePolicies(policies, selected.policies)) {
    return result('violated', 'review-mismatch');
  }
  if (!selected.reviewers.has(record.reviewer)) return result('violated', 'unauthorized-reviewer');
  if (record.reviewRun === selected.authorRun || selected.candidateRuns.has(record.reviewRun)) {
    return result('violated', 'shared-run');
  }
  if (record.decision !== 'approved') return result('violated', 'review-refused');
  if (claim != null && !claimMatches(claim, record, policies)) return result('violated', 'conflicting-claim');

  const { service, recordId, reviewer, reviewRun } = record;
  return result('satisfied', 'approved', { service, recordId, reviewer, reviewRun, recordSha256: sha256(bytes) });
}
